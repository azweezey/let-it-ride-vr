# Let It Ride VR

A standalone Let It Ride poker table for the Meta Quest browser (and phones/desktop). **Play chips only**: virtual $1,000 bankroll, free reset/rebuy, no real money.

**Live:** https://azweezey.github.io/let-it-ride-vr/

## Controls
- **Quest 2 (VR):** open the link in the Quest Browser, press **enter VR**. Point with controllers (trigger) or hands (pinch) at the 3D buttons: `$5 / $25 / $100` chip stack on the left, `SOUND` on the right, `DEAL`, `PULL BACK`, `LET IT RIDE`, `NEXT HAND` on the felt edge. The paytable + status board is across the table.
- **Phone / desktop:** HUD buttons mirror the 3D buttons. `paytable`, `sound on/off`, `reset $1,000`.
  - **Seats:** the `left` / `center` / `right` pills (top on phones, left side on desktop) glide you (~450 ms) to one of 3 seated spots along the player side of the table.
  - **Look:** drag with one finger (or the left mouse button) to look around. The view is damped and clamped so the camera never goes under the floor or into the table. A press that moves less than ~10 px counts as a tap, so dragging never presses a 3D felt button by accident.
  - **Zoom:** pinch with two fingers (or scroll the mouse wheel) to move closer to the cards or back out for a wider view of the table.
  - **Stand / walk:** tap `stand / walk` to rise to standing height behind the table. Walk with the translucent thumbstick (bottom-left, above the chips) or `WASD / arrow keys`, and drag to look around, even from behind the dealer. You stay inside the room and can't walk through the table. Tap `sit` (or any seat pill) to glide back into your seat.
  - These controls are for phone/desktop only. They are hidden and ignored while you're in VR.
- You sit facing the table (straight edge toward you). Bankroll is saved in localStorage.

## Playing 1, 2, or 3 hands at once
- Default is **3 hands**. Pick `1h` / `2h` / `3h` in the HUD (or the `1H / 2H / 3H` buttons on the right side of the table in VR) while betting.
  - `1h`: center spot only. `2h`: left + right spots. `3h`: left + center + right spots.
- One shuffled 52-card deck per round. Each active spot gets 3 equal bets (circles `1`, `2`, `$`) at the chosen chip, and 3 face-up cards. The 2 community cards in the middle are shared by every hand.
  - Example: 3 hands at $25 = $75 per hand = **$225** on the table.
- If the bankroll is less than hands x 3 x chip, DEAL is disabled and the status says to lower the bet, pick fewer hands, or reset $1,000. The bankroll never goes negative.
- Decisions go **left -> center -> right** for bet 1, then community card 1 flips, then left -> center -> right for bet 2, then community card 2 flips and every hand is scored on its own 3 cards + the 2 shared cards.
  - The hand being decided gets a glowing gold frame, and the status bar + board say e.g. `hand 1/3 (left): pull back bet 1 or let it ride`.
- Showdown: a result badge above each spot (e.g. `WIN · Flush 8:1 · +$450` or `NO WIN`), and all hands + the round net in the status bar and on the board.
- Phone portrait: while seated, the camera glides to the seat of the hand being decided, and returns to the center overview at showdown. Tap a seat pill to look somewhere else. Desktop keeps the wide overview.

## Card readability
- **Card tray (phone/desktop HUD, hidden in VR):** during decisions a tray above the bottom buttons shows the active hand label (e.g. `LEFT · HAND 1/3`), its 3 big cards (50x70 px on a 390 px phone) and the 2 shared cards (crimson backs until they flip). At showdown it lists the 2 shared cards and every hand with its 3 cards and result badge. Hidden while betting.
- **3D cards** use casino jumbo-index faces (huge corner rank + suit, giant center rank + suit, bold dark border) and are ~15-20% bigger, so they read at table distance on desktop and Quest 2/3.
- The card shoe sits at the left dealer corner, clear of the left spot's BET 1 circle.

## Rules
1. Pick a chip ($5 / $25 / $100) and press DEAL: three equal bets go into circles 1, 2 and $.
2. You get 3 cards face up, 2 community cards face down. Pull back bet 1 or let it ride.
3. Community card 1 flips. Pull back bet 2 or let it ride. The $ bet always stays.
4. Community card 2 flips. Your 3 cards + 2 community cards make a 5-card hand; every bet still up pays:

| Hand | Pays |
|---|---|
| Royal Flush | 1000:1 |
| Straight Flush | 200:1 |
| Four of a Kind | 50:1 |
| Full House | 11:1 |
| Flush | 8:1 |
| Straight | 5:1 |
| Three of a Kind | 3:1 |
| Two Pair | 2:1 |
| Pair of 10s or Better | 1:1 |
| Anything else | lose |

## Build
- `npm install`, `npm run build` (output `dist-local/`, base `/let-it-ride-vr/`)
- `node scripts/test-rules.mjs` rules + payout unit tests
- `node scripts/verify.mjs [url]` headless browser checks + proof screenshots in `proof/`
- Props: `props-src/*.sculta` built with Sculta 0.5.1 into `public/models/*.glb`

## What's next
- Josh's Quest 2 headset check: comfort, readability, frame rate, hand tracking.
- Optional: side bonus bet, hand history, seated height tweak.
- Phone/desktop movement added: seats, look/zoom, stand + walk. Needs Josh's phone check.
- 3-hand play added. Needs Josh's check on phone and Quest 2 (readability of 3 spots, VR buttons).
