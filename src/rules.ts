// Let It Ride poker rules: pure logic, no rendering. Shared by the app and scripts/test-rules.mjs.

export type Suit = 'S' | 'H' | 'D' | 'C';
export interface Card { rank: number; suit: Suit } // rank 2..14 (11=J, 12=Q, 13=K, 14=A)
export type Phase = 'betting' | 'decision1' | 'decision2' | 'showdown';

export const SUITS: Suit[] = ['S', 'H', 'D', 'C'];
export const UNITS = [5, 25, 100] as const;
export const START_BANKROLL = 1000;
export const MIN_WAGER = 15; // 3 x $5

export const PAYTABLE: { name: string; odds: number }[] = [
  { name: 'Royal Flush', odds: 1000 },
  { name: 'Straight Flush', odds: 200 },
  { name: 'Four of a Kind', odds: 50 },
  { name: 'Full House', odds: 11 },
  { name: 'Flush', odds: 8 },
  { name: 'Straight', odds: 5 },
  { name: 'Three of a Kind', odds: 3 },
  { name: 'Two Pair', odds: 2 },
  { name: 'Pair of 10s or Better', odds: 1 },
];

export const RANK_LABEL: Record<number, string> = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
export function rankLabel(r: number): string { return RANK_LABEL[r] ?? String(r); }
export function rankShort(r: number): string { return r === 14 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : String(r); }

export function parseCard(s: string): Card {
  const suit = s.slice(-1).toUpperCase() as Suit;
  const r = s.slice(0, -1).toUpperCase();
  const rank = r === 'A' ? 14 : r === 'K' ? 13 : r === 'Q' ? 12 : r === 'J' ? 11 : r === 'T' ? 10 : Number(r);
  if (!SUITS.includes(suit) || !(rank >= 2 && rank <= 14)) throw new Error('bad card ' + s);
  return { rank, suit };
}

export function newDeck(): Card[] {
  const d: Card[] = [];
  for (const suit of SUITS) for (let rank = 2; rank <= 14; rank++) d.push({ rank, suit });
  return d;
}

// Fisher-Yates with crypto randomness when available.
export function shuffle(deck: Card[], rnd: () => number = cryptoRandom): Card[] {
  const d = deck.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}
function cryptoRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

export interface HandResult { name: string; odds: number; winning: number[] } // winning = indexes into the 5 cards

// Evaluate exactly 5 cards with the Let It Ride paytable.
export function evaluateHand(cards: Card[]): HandResult {
  if (cards.length !== 5) throw new Error('need 5 cards');
  const ranks = cards.map((c) => c.rank);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const uniq = [...new Set(ranks)].sort((a, b) => a - b);
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[4] - uniq[0] === 4) straightHigh = uniq[4];
    else if (uniq[0] === 2 && uniq[1] === 3 && uniq[2] === 4 && uniq[3] === 5 && uniq[4] === 14) straightHigh = 5; // wheel
  }
  const straight = straightHigh > 0;
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]); // [rank, count]
  const all = [0, 1, 2, 3, 4];
  const idxOf = (pred: (c: Card) => boolean) => all.filter((i) => pred(cards[i]));

  if (straight && flush) {
    if (straightHigh === 14) return { name: 'Royal Flush', odds: 1000, winning: all };
    return { name: straightHigh === 5 ? 'Straight Flush (Steel Wheel)' : 'Straight Flush', odds: 200, winning: all };
  }
  if (groups[0][1] === 4) return { name: 'Four of a Kind', odds: 50, winning: idxOf((c) => c.rank === groups[0][0]) };
  if (groups[0][1] === 3 && groups[1][1] === 2) return { name: 'Full House', odds: 11, winning: all };
  if (flush) return { name: 'Flush', odds: 8, winning: all };
  if (straight) return { name: straightHigh === 5 ? 'Straight (Wheel)' : 'Straight', odds: 5, winning: all };
  if (groups[0][1] === 3) return { name: 'Three of a Kind', odds: 3, winning: idxOf((c) => c.rank === groups[0][0]) };
  if (groups[0][1] === 2 && groups[1][1] === 2) return { name: 'Two Pair', odds: 2, winning: idxOf((c) => counts.get(c.rank) === 2) };
  if (groups[0][1] === 2) {
    const pr = groups[0][0];
    const winning = idxOf((c) => c.rank === pr);
    if (pr >= 10) return { name: 'Pair of ' + plural(pr), odds: 1, winning };
    return { name: 'Pair of ' + plural(pr), odds: 0, winning: [] };
  }
  return { name: 'High Card', odds: 0, winning: [] };
}
function plural(r: number): string {
  if (r === 6) return '6s';
  return rankLabel(r) + 's';
}

export interface Payout {
  activeBets: number;
  stake: number;     // active stake still on the felt
  winnings: number;  // odds x unit per active bet
  returned: number;  // credited back to bankroll = stake + winnings (0 on a loss)
}

// Each active bet pays odds:1 and its stake comes back. Losing hands forfeit every active bet.
export function payoutFor(odds: number, unit: number, activeBets: number): Payout {
  const stake = unit * activeBets;
  if (odds <= 0) return { activeBets, stake, winnings: 0, returned: 0 };
  const winnings = odds * unit * activeBets;
  return { activeBets, stake, winnings, returned: stake + winnings };
}

export function money(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US');
}

export interface Showdown extends Payout { hand: HandResult; text: string }

export class Game {
  bankroll = START_BANKROLL;
  unit = 25;
  phase: Phase = 'betting';
  bets: [boolean, boolean, boolean] = [false, false, false]; // circles 1, 2, $ still in play
  player: Card[] = [];
  community: Card[] = [];
  revealed: [boolean, boolean] = [false, false];
  result: Showdown | null = null;
  deck: Card[] = [];
  rigged: Card[] | null = null; // test hook: next 5 cards [p1, p2, p3, c1, c2]
  message = 'pick a chip and press deal';

  get activeBets(): number { return this.bets.filter(Boolean).length; }
  get activeStake(): number { return this.activeBets * this.unit; }
  get canDeal(): boolean { return this.phase === 'betting' && this.bankroll >= 3 * this.unit; }
  get needsRebuy(): boolean { return this.phase !== 'decision1' && this.phase !== 'decision2' && this.bankroll < MIN_WAGER; }

  setUnit(u: number): boolean {
    if (this.phase !== 'betting' || !(UNITS as readonly number[]).includes(u)) return false;
    this.unit = u;
    return true;
  }

  deal(): boolean {
    if (this.phase === 'showdown') this.nextHand();
    if (!this.canDeal) return false;
    this.bankroll -= 3 * this.unit;
    this.bets = [true, true, true];
    const deck = this.rigged ? this.riggedFrom(this.rigged) : shuffle(newDeck());
    this.rigged = null;
    this.player = deck.slice(0, 3);
    this.community = deck.slice(3, 5);
    this.revealed = [false, false];
    this.result = null;
    this.phase = 'decision1';
    this.message = 'pull back bet 1 or let it ride';
    return true;
  }
  private riggedFrom(first: Card[]): Card[] {
    const key = (c: Card) => c.rank + c.suit;
    const used = new Set(first.map(key));
    return [...first, ...shuffle(newDeck().filter((c) => !used.has(key(c))))];
  }

  pullBack(): boolean {
    if (this.phase === 'decision1') {
      this.bets[0] = false;
      this.bankroll += this.unit;
      this.afterDecision1();
      return true;
    }
    if (this.phase === 'decision2') {
      this.bets[1] = false;
      this.bankroll += this.unit;
      this.showdown();
      return true;
    }
    return false;
  }

  letItRide(): boolean {
    if (this.phase === 'decision1') { this.afterDecision1(); return true; }
    if (this.phase === 'decision2') { this.showdown(); return true; }
    return false;
  }

  private afterDecision1() {
    this.revealed[0] = true;
    this.phase = 'decision2';
    this.message = 'pull back bet 2 or let it ride';
  }

  private showdown() {
    this.revealed[1] = true;
    this.phase = 'showdown';
    const hand = evaluateHand([...this.player, ...this.community]);
    const p = payoutFor(hand.odds, this.unit, this.activeBets);
    this.bankroll += p.returned;
    const tail = hand.odds > 0
      ? hand.odds + ':1 · ' + p.activeBets + (p.activeBets === 1 ? ' bet' : ' bets') + ' active → +' + money(p.returned)
      : 'no payout · ' + p.activeBets + (p.activeBets === 1 ? ' bet' : ' bets') + ' lost → −' + money(p.stake);
    this.result = { ...p, hand, text: hand.name + ' · ' + tail };
    this.message = this.result.text;
  }

  nextHand(): boolean {
    if (this.phase !== 'showdown') return false;
    this.phase = 'betting';
    this.bets = [false, false, false];
    this.player = [];
    this.community = [];
    this.revealed = [false, false];
    this.result = null;
    this.message = this.needsRebuy ? 'out of chips: rebuy $1,000' : 'pick a chip and press deal';
    return true;
  }

  rebuy(): void {
    this.bankroll = START_BANKROLL;
    if (this.phase === 'showdown') this.nextHand();
    this.message = 'pick a chip and press deal';
  }

  snapshot() {
    return {
      bankroll: this.bankroll, unit: this.unit, phase: this.phase, bets: [...this.bets],
      activeBets: this.activeBets, player: this.player.map((c) => rankShort(c.rank) + c.suit),
      community: this.community.map((c) => rankShort(c.rank) + c.suit), revealed: [...this.revealed],
      result: this.result ? { name: this.result.hand.name, odds: this.result.hand.odds, returned: this.result.returned, text: this.result.text, winning: this.result.hand.winning } : null,
      message: this.message, needsRebuy: this.needsRebuy,
    };
  }
}
