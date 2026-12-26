// Headless checks for Let It Ride VR. Usage: node scripts/verify.mjs [url]
// Default url: local preview http://localhost:4350/let-it-ride-vr/
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] || 'http://localhost:4350/let-it-ride-vr/';
const proofDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'proof');
fs.mkdirSync(proofDir, { recursive: true });
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  (' + detail + ')' : '')); ok ? passed++ : failed++; };

function watch(page, errors) {
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text() + ' ' + (m.location()?.url || '')); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
  page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
}
const state = (page) => page.evaluate(() => window.__LIR__.state());
async function waitIdle(page, phase) {
  await page.waitForFunction((ph) => { const s = window.__LIR__?.state(); return s && !s.busy && (!ph || s.phase === ph); }, phase ?? null, { timeout: 30000 });
}
async function boot(page) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__LIR__), null, { timeout: 90000 });
  await page.evaluate(() => window.__LIR__.reset());
  await page.waitForTimeout(600);
}

// HTTP checks on the page and models
for (const rel of ['', 'models/poker-table.glb', 'models/casino-props.glb']) {
  const u = new URL(rel, url).href;
  const res = await fetch(u, { redirect: 'manual' });
  const bytes = (await res.arrayBuffer()).byteLength;
  check('HTTP 200 ' + u, res.status === 200, 'status=' + res.status + ', bytes=' + bytes + ', type=' + res.headers.get('content-type'));
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  // ---------- desktop: full hand ----------
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, errors);
  await boot(page);
  let s = await state(page);
  check('boots: betting phase, bankroll $1,000, unit $25', s.phase === 'betting' && s.bankroll === 1000 && s.unit === 25, JSON.stringify({ phase: s.phase, bankroll: s.bankroll }));
  check('both Sculta .glb models loaded', s.models['poker-table.glb'] && s.models['casino-props.glb'], JSON.stringify(s.models));
  check('draw calls <= 150', s.drawCalls <= 150, 'drawCalls=' + s.drawCalls + ', triangles=' + s.triangles);

  // rig a flush: 2D 5D 9D + JD KD
  await page.evaluate(() => window.__LIR__.rig(['2D', '5D', '9D', 'JD', 'KD']));
  await page.click('#deal');
  await waitIdle(page, 'decision1');
  s = await state(page);
  check('deal → decision1, 3 x $25 deducted (bankroll $925)', s.phase === 'decision1' && s.bankroll === 925 && s.activeBets === 3, 'bankroll=' + s.bankroll);
  check('decision1: 3 player cards dealt, community face-down', s.player.join(' ') === '2D 5D 9D' && s.revealed[0] === false && s.revealed[1] === false, s.player.join(' '));
  check('decision1: pull back + let it ride buttons shown', await page.isVisible('#pull') && await page.isVisible('#ride') && !(await page.isVisible('#deal')));
  check('chips on felt after deal', s.chipsVisible === 9, 'chip instances=' + s.chipsVisible);

  await page.click('#ride'); // let bet 1 ride
  await waitIdle(page, 'decision2');
  s = await state(page);
  check('let it ride → decision2, community card 1 revealed, bet 1 stays', s.phase === 'decision2' && s.revealed[0] === true && s.revealed[1] === false && s.bets[0] === true && s.bankroll === 925);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(proofDir, 'desktop-table.png') });

  await page.click('#pull'); // pull back bet 2
  await waitIdle(page, 'showdown');
  await page.waitForTimeout(600);
  s = await state(page);
  check('pull back bet 2 → showdown, $25 returned, bet 2 removed', s.phase === 'showdown' && s.bets[1] === false && s.activeBets === 2, 'bets=' + s.bets.join(','));
  check('showdown: both community cards revealed', s.revealed[0] && s.revealed[1]);
  check('flush 8:1 with 2 active bets → +$450 (bankroll $1,400)', s.result?.name === 'Flush' && s.result.returned === 450 && s.bankroll === 1400, s.result?.text + ' bankroll=' + s.bankroll);
  check('showdown: next hand button shown', await page.isVisible('#next'));
  const stored = await page.evaluate(() => localStorage.getItem('lir-bankroll-v1'));
  check('bankroll saved to localStorage', stored === '1400', 'stored=' + stored);
  await page.screenshot({ path: path.join(proofDir, 'showdown.png') });

  await page.click('#next');
  await waitIdle(page, 'betting');
  s = await state(page);
  check('next hand → betting, bankroll kept $1,400', s.phase === 'betting' && s.bankroll === 1400 && s.player.length === 0);

  // second hand: pull back both, losing pair of 9s
  await page.click('#chips [data-unit="5"]');
  s = await state(page);
  check('chip selector switches unit to $5', s.unit === 5);
  await page.evaluate(() => window.__LIR__.rig(['9C', '9D', '3H', '8S', 'KC']));
  await page.click('#deal');
  await waitIdle(page, 'decision1');
  s = await state(page);
  check('deal at $5 deducts $15 (bankroll $1,385)', s.bankroll === 1385, 'bankroll=' + s.bankroll);
  await page.click('#pull');
  await waitIdle(page, 'decision2');
  await page.click('#pull');
  await waitIdle(page, 'showdown');
  s = await state(page);
  check('pair of 9s loses; both pulled bets kept (bankroll $1,395)', s.result?.odds === 0 && s.bankroll === 1395 && s.activeBets === 1, s.result?.text + ' bankroll=' + s.bankroll);
  await page.click('#next');
  await waitIdle(page, 'betting');

  // 3D button raycast: click the 3D DEAL button on the canvas
  const btns = await page.evaluate(() => window.__LIR__.buttons());
  const deal3d = btns.find((b) => b.action === 'deal');
  if (deal3d) { await page.mouse.click(deal3d.x, deal3d.y); await page.waitForTimeout(300); }
  s = await state(page);
  check('3D DEAL button on the felt starts a hand (mouse raycast)', Boolean(deal3d) && s.phase === 'decision1', deal3d ? 'at ' + Math.round(deal3d.x) + ',' + Math.round(deal3d.y) : 'no deal button');

  await page.click('#reset');
  s = await state(page);
  check('reset $1,000 restores bankroll', s.bankroll === 1000, 'bankroll=' + s.bankroll);
  await page.click('#mute');
  check('mute toggle works', (await state(page)).muted === true);
  await page.click('#mute');
  await page.click('#paytable-btn');
  check('paytable opens', await page.isVisible('#paytable'));
  await page.click('#paytable-close');

  // reload keeps saved bankroll
  await page.evaluate(() => localStorage.setItem('lir-bankroll-v1', '1234'));
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__LIR__), null, { timeout: 90000 });
  check('bankroll persists across reloads', (await state(page)).bankroll === 1234);
  await page.evaluate(() => localStorage.removeItem('lir-bankroll-v1'));
  check('desktop: 0 console errors, page errors, failed requests', errors.length === 0, errors.join(' | '));
  await ctx.close();

  // ---------- phone 390x844 ----------
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const mp = await mctx.newPage();
  const merrors = [];
  watch(mp, merrors);
  await boot(mp);
  await mp.evaluate(() => window.__LIR__.rig(['2D', '5D', '9D', 'JD', 'KD']));
  await mp.tap('#deal');
  await waitIdle(mp, 'decision1');
  await mp.tap('#ride');
  await waitIdle(mp, 'decision2');
  s = await state(mp);
  check('phone: touch controls play through to decision2', s.phase === 'decision2' && s.bankroll === 925);
  const layout = await mp.evaluate(() => {
    const els = [...document.querySelectorAll('#top button, #top .stat, #bottom button')].filter((e) => e.getBoundingClientRect().width > 0 && !e.hidden);
    const rects = els.map((e) => ({ id: e.id || e.textContent.trim(), r: e.getBoundingClientRect() }));
    const off = rects.filter(({ r }) => r.left < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map((x) => x.id);
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].r, b = rects[j].r;
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(rects[i].id + '/' + rects[j].id);
    }
    return { off, overlaps, scrollW: document.documentElement.scrollWidth, iw: innerWidth };
  });
  check('phone: no HUD controls off-screen', layout.off.length === 0 && layout.scrollW <= layout.iw, JSON.stringify(layout));
  check('phone: no overlapping HUD controls', layout.overlaps.length === 0, layout.overlaps.join(', '));
  await mp.screenshot({ path: path.join(proofDir, 'phone.png') });
  check('phone: 0 console errors, page errors, failed requests', merrors.length === 0, merrors.join(' | '));
  await mctx.close();

  // ---------- WebXR session request ----------
  const xctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await xctx.addInitScript(() => {
    window.__XR_REQUESTS__ = [];
    Object.defineProperty(navigator, 'xr', { configurable: true, value: {
      isSessionSupported: async (mode) => mode === 'immersive-vr',
      requestSession: async (mode, init) => { window.__XR_REQUESTS__.push({ mode, init }); throw new Error('mock-xr-captured'); },
    } });
  });
  const xp = await xctx.newPage();
  await xp.goto(url, { waitUntil: 'load' });
  await xp.waitForFunction(() => Boolean(window.__LIR__), null, { timeout: 90000 });
  await xp.waitForTimeout(400);
  check('enter VR button enabled when immersive-vr is supported', await xp.isEnabled('#vr-btn'));
  await xp.click('#vr-btn');
  await xp.waitForTimeout(300);
  const req = (await xp.evaluate(() => window.__XR_REQUESTS__))[0];
  const opt = req?.init?.optionalFeatures ?? [];
  check('enter VR requests immersive-vr with local-floor, bounded-floor, hand-tracking', Boolean(req && req.mode === 'immersive-vr' && opt.includes('local-floor') && opt.includes('bounded-floor') && opt.includes('hand-tracking')), JSON.stringify(req));
  await xctx.close();
} finally {
  await browser.close();
}
console.log('\nSummary: ' + passed + ' passed, ' + failed + ' failed.');
if (failed) process.exit(1);
