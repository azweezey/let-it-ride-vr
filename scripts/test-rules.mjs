// Standalone rules test: node scripts/test-rules.mjs
import { evaluateHand, payoutFor, parseCard, Game, newDeck, shuffle } from '../src/rules.ts';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  (' + detail + ')' : '')); ok ? passed++ : failed++; };
const hand = (s) => evaluateHand(s.split(' ').map(parseCard));

const cases = [
  ['Royal Flush', 'AS KS QS JS TS', 'Royal Flush', 1000],
  ['Royal Flush (hearts)', 'TH JH QH KH AH', 'Royal Flush', 1000],
  ['Straight Flush', '9S 8S 7S 6S 5S', 'Straight Flush', 200],
  ['Steel Wheel A-2-3-4-5 suited', 'AH 2H 3H 4H 5H', 'Straight Flush (Steel Wheel)', 200],
  ['Four of a Kind', 'QC QH QD QS 3C', 'Four of a Kind', 50],
  ['Full House', 'KC KH KD 4S 4C', 'Full House', 11],
  ['Flush', '2D 5D 9D JD KD', 'Flush', 8],
  ['Straight', '4C 5D 6H 7S 8C', 'Straight', 5],
  ['Broadway Straight', 'TS JH QD KC AH', 'Straight', 5],
  ['Wheel Straight', 'AS 2D 3H 4S 5C', 'Straight (Wheel)', 5],
  ['Three of a Kind', '7C 7D 7H KS 2C', 'Three of a Kind', 3],
  ['Two Pair', 'JC JD 4H 4S 9C', 'Two Pair', 2],
  ['Pair of 10s', 'TC TD 3H 8S KC', 'Pair of 10s', 1],
  ['Pair of Jacks', 'JC JD 3H 8S KC', 'Pair of Jacks', 1],
  ['Pair of Queens', 'QC QD 3H 8S KC', 'Pair of Queens', 1],
  ['Pair of Kings', 'KC KD 3H 8S 2C', 'Pair of Kings', 1],
  ['Pair of Aces', 'AC AD 3H 8S KC', 'Pair of Aces', 1],
  ['Pair of 9s = loss', '9C 9D 3H 8S KC', 'Pair of 9s', 0],
  ['Pair of 2s = loss', '2C 2D 3H 8S KC', 'Pair of 2s', 0],
  ['High Card = loss', '2C 5D 9H JS KC', 'High Card', 0],
  ['Ace-high near straight is not a straight', 'AS 2D 3H 4S 6C', 'High Card', 0],
  ['K-A-2-3-4 does not wrap', 'KS AD 2H 3S 4C', 'High Card', 0],
];
for (const [label, cards, name, odds] of cases) {
  const r = hand(cards);
  check(label, r.name === name && r.odds === odds, r.name + ' ' + r.odds + ':1');
}
check('four of a kind highlights 4 cards', hand('QC QH QD QS 3C').winning.length === 4);
check('pair highlights 2 cards', hand('TC TD 3H 8S KC').winning.length === 2);
check('losing pair highlights nothing', hand('9C 9D 3H 8S KC').winning.length === 0);

// payout math for 1, 2, 3 active bets at each unit
const oddsList = [1000, 200, 50, 11, 8, 5, 3, 2, 1, 0];
for (const unit of [5, 25, 100]) {
  for (const active of [1, 2, 3]) {
    for (const odds of oddsList) {
      const p = payoutFor(odds, unit, active);
      const expWin = odds * unit * active;
      const expRet = odds > 0 ? unit * active * (odds + 1) : 0;
      check('payout unit $' + unit + ', ' + active + ' active, ' + odds + ':1', p.winnings === expWin && p.returned === expRet && p.stake === unit * active, 'returned=' + p.returned);
    }
  }
}
check('brief example: flush 8:1, 2 bets of $25 → +$450', payoutFor(8, 25, 2).returned === 450);

// full lifecycle + bankroll math
{
  const g = new Game();
  check('start bankroll $1,000, unit $25', g.bankroll === 1000 && g.unit === 25 && g.phase === 'betting');
  g.rigged = ['2D', '5D', '9D', 'JD', 'KD'].map(parseCard); // flush
  check('deal ok', g.deal() && g.phase === 'decision1');
  check('deal deducts 3 x $25 = $75', g.bankroll === 925, 'bankroll=' + g.bankroll);
  check('all 3 bets placed', g.activeBets === 3);
  check('community hidden at decision1', !g.revealed[0] && !g.revealed[1]);
  check('pull back bet 1 returns $25', g.pullBack() && g.bankroll === 950 && !g.bets[0] && g.phase === 'decision2');
  check('community 1 revealed at decision2', g.revealed[0] && !g.revealed[1]);
  check('let it ride keeps bet 2 (stake stays, payout credited at showdown)', g.letItRide() && g.bankroll === 1400 && g.bets[1] && g.phase === 'showdown');
  check('showdown reveals both community cards', g.revealed[0] && g.revealed[1]);
  check('flush, 2 active → +$450 credited', g.bankroll === 1400 && g.result.returned === 450, g.result.text + ' bankroll=' + g.bankroll);
  check('breakdown text matches brief', g.result.text === 'Flush · 8:1 · 2 bets active → +$450', g.result.text);
  check('actions ignored at showdown', !g.pullBack() && !g.letItRide());
  check('next hand → betting, cards cleared', g.nextHand() && g.phase === 'betting' && g.player.length === 0 && g.bankroll === 1400);
}
{
  const g = new Game();
  g.setUnit(5);
  g.rigged = ['9C', '9D', '3H', '8S', 'KC'].map(parseCard); // pair of 9s = loss
  g.deal();
  g.letItRide(); g.letItRide();
  check('pair of 9s loses all 3 bets of $5', g.bankroll === 985 && g.result.returned === 0, g.result.text + ' bankroll=' + g.bankroll);
  g.nextHand();
  g.rigged = ['9C', '9D', '3H', '8S', 'KC'].map(parseCard);
  g.deal(); g.pullBack(); g.pullBack();
  check('pulled bets are kept even on a loss', g.bankroll === 980 && g.activeBets === 1, 'bankroll=' + g.bankroll);
}
{
  const g = new Game();
  g.setUnit(100);
  g.rigged = ['AS', 'KS', 'QS', 'JS', 'TS'].map(parseCard);
  g.deal(); g.letItRide(); g.letItRide();
  check('royal flush 1000:1, 3 bets of $100 → +$300,300', g.bankroll === 700 + 300300 && g.result.returned === 300300, 'bankroll=' + g.bankroll);
}
{
  const g = new Game();
  g.bankroll = 10;
  check('cannot deal with less than 3 x unit', !g.deal() && g.needsRebuy);
  g.rebuy();
  check('rebuy restores $1,000', g.bankroll === 1000 && !g.needsRebuy);
  check('unit only changes while betting', g.setUnit(100) && !g.setUnit(7));
}
{
  const d = shuffle(newDeck(), () => 0.42);
  check('deck has 52 unique cards', d.length === 52 && new Set(d.map((c) => c.rank + c.suit)).size === 52);
}

console.log('\nRules summary: ' + passed + ' passed, ' + failed + ' failed.');
if (failed) process.exit(1);
