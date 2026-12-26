// Let It Ride VR: a play-chips-only Let It Ride poker table for the Meta Quest browser (WebXR) and phones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Game, parseCard, money, START_BANKROLL, type Card } from './rules';
import { cardAtlas, cardBackTexture, feltTexture, Board, buttonTexture, shadowTexture, stoneTexture, loungeEnvironment, type ButtonStyle } from './textures';
import { Sfx } from './audio';

const BASE = import.meta.env.BASE_URL;
const $ = (id: string) => document.getElementById(id)!;
const SAVE_KEY = 'lir-bankroll-v1';

// ---------- layout (metres, world) ----------
// Table is rotated so the straight player edge faces +z. Felt: z +0.44 (player edge) .. -0.20 (dealer curve), top y 0.766.
const FELT_Y = 0.766;
const CIRCLES = [
  { x: -0.19, z: 0.29, label: '1' },
  { x: 0.0, z: 0.29, label: '2' },
  { x: 0.19, z: 0.29, label: '$' },
];
const CARD_W = 0.088, CARD_H = 0.123;
const PLAYER_SLOTS = [-0.125, 0, 0.125].map((x) => ({ x, z: 0.105 }));
const COMM_SLOTS = [-0.064, 0.064].map((x) => ({ x, z: -0.04 }));
const SHOE_POS = new THREE.Vector3(0.5, FELT_Y + 0.06, -0.1);

// ---------- renderer / scene ----------
const canvas = $('scene') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.xr.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x120e0b);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(loungeEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.9;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 40);
const rig = new THREE.Group(); // desktop/phone look rig; in VR the headset drives the camera
rig.add(camera);
scene.add(rig);
let yaw = 0, pitch = -0.42;
function placeCamera() {
  const portrait = innerHeight > innerWidth;
  rig.position.set(0, portrait ? 1.5 : 1.42, portrait ? 1.42 : 1.12);
  const target = new THREE.Vector3(0, portrait ? 0.8 : 0.86, portrait ? -0.02 : -0.04);
  pitch = Math.atan2(target.y - rig.position.y, rig.position.z - target.z);
  camera.fov = portrait ? 64 : 46;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  applyLook();
}
function applyLook() {
  rig.rotation.set(0, yaw, 0);
  camera.rotation.set(pitch, 0, 0);
}

scene.add(new THREE.HemisphereLight(0xffe2c0, 0x1a1410, 0.55));
const key = new THREE.DirectionalLight(0xffd9a8, 1.6);
key.position.set(0.6, 3, 1.2);
scene.add(key);
const rim = new THREE.DirectionalLight(0x8fa8ff, 0.35);
rim.position.set(-2, 2, -2);
scene.add(rim);

// ---------- lounge room ----------
function buildRoom() {
  const room = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ map: stoneTexture(), color: 0x2e2a27, roughness: 0.45, metalness: 0.05 }));
  floor.rotation.x = -Math.PI / 2;
  room.add(floor);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x7d5638, roughness: 0.85 });
  const wall = (w: number, x: number, z: number, ry: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 3.4), wallMat);
    m.position.set(x, 1.7, z); m.rotation.y = ry;
    room.add(m);
  };
  wall(14, 0, -5, 0); wall(14, 0, 5, Math.PI); wall(14, -5, 0, Math.PI / 2); wall(14, 5, 0, -Math.PI / 2);
  // wainscot band in darker walnut, merged into one mesh
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x3a261a, roughness: 0.6 });
  const bands: THREE.BufferGeometry[] = [];
  const band = (x: number, z: number, ry: number) => {
    const g = new THREE.PlaneGeometry(14, 0.9); g.rotateY(ry); g.translate(x, 0.45, z); bands.push(g);
  };
  band(0, -4.99, 0); band(0, 4.99, Math.PI); band(-4.99, 0, Math.PI / 2); band(4.99, 0, -Math.PI / 2);
  room.add(new THREE.Mesh(mergeGeometries(bands)!, bandMat));
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ color: 0x141110, roughness: 0.9 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 3.4;
  room.add(ceil);
  // recessed warm light cove: glowing strips around the ceiling edge + a pendant disc over the table
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(2.2) });
  const strips: THREE.BufferGeometry[] = [];
  const strip = (w: number, d: number, x: number, z: number) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(Math.PI / 2); g.translate(x, 3.36, z); strips.push(g); };
  strip(9, 0.12, 0, -4.4); strip(9, 0.12, 0, 4.4); strip(0.12, 9, -4.4, 0); strip(0.12, 9, 4.4, 0);
  const disc = new THREE.CircleGeometry(0.42, 32); disc.rotateX(Math.PI / 2); disc.translate(0, 3.35, -0.05); strips.push(disc);
  room.add(new THREE.Mesh(mergeGeometries(strips)!, glow));
  // pendant shade over the table
  const pend = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.18, 32, 1, true), new THREE.MeshStandardMaterial({ color: 0x2a1c12, roughness: 0.5, side: THREE.DoubleSide }));
  pend.position.set(0, 2.55, -0.05);
  room.add(pend);
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.75, 6), new THREE.MeshStandardMaterial({ color: 0x0c0a08 }));
  cord.position.set(0, 3.0, -0.05);
  room.add(cord);
  const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.8, 0.5).multiplyScalar(2) }));
  bulb.rotation.x = Math.PI / 2; bulb.position.set(0, 2.47, -0.05);
  room.add(bulb);
  scene.add(room);
}
buildRoom();

// soft contact shadow under the pedestal
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTexture(), transparent: true, opacity: 0.7, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2;
shadow.position.set(0, 0.003, 0.05);
scene.add(shadow);

// ---------- models ----------
const loader = new GLTFLoader();
const loadGlb = (url: string) => new Promise<THREE.Group>((res, rej) => loader.load(url, (g) => res(g.scene), undefined, rej));
const modelsLoaded: Record<string, boolean> = {};

function tuneMaterials(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (mat.name === 'felt') { mat.roughness = 0.95; mat.envMapIntensity = 0.35; }
    if (mat.name === 'leather') { mat.roughness = 0.5; }
    if (mat.name === 'shade') { mat.emissiveIntensity = 1.4; }
  });
}

async function loadModels() {
  const [table, props] = await Promise.all([loadGlb(BASE + 'models/poker-table.glb'), loadGlb(BASE + 'models/casino-props.glb')]);
  modelsLoaded['poker-table.glb'] = true;
  modelsLoaded['casino-props.glb'] = true;
  tuneMaterials(table); tuneMaterials(props);
  table.rotation.y = Math.PI; // straight edge toward the player (+z)
  scene.add(table);

  const tray = props.getObjectByName('tray')!;
  const shoe = props.getObjectByName('shoe')!;
  const lamp = props.getObjectByName('lamp')!;
  // tray + shoe sit on the felt near the dealer curve
  tray.position.set(-0.5, FELT_Y, -0.06);
  tray.rotation.y = 0.35;
  tray.scale.setScalar(0.62);
  shoe.position.set(0.5, FELT_Y, -0.1);
  shoe.rotation.y = Math.PI + 0.3; // mouth toward the player
  scene.add(tray, shoe);
  for (const x of [-2.3, 2.3]) {
    const l = lamp.clone(true);
    l.position.set(x + 1.2, 0, -1.9); // lamp modelled at x=-1.2
    scene.add(l);
  }
}

// felt markings overlay
const feltMarks = new THREE.Mesh(
  new THREE.PlaneGeometry(1.8, 0.92),
  new THREE.MeshBasicMaterial({
    map: feltTexture(CIRCLES, [
      ...PLAYER_SLOTS.map((s) => ({ ...s, w: CARD_W + 0.012, h: CARD_H + 0.012 })),
      ...COMM_SLOTS.map((s) => ({ ...s, w: CARD_W + 0.012, h: CARD_H + 0.012 })),
    ]),
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }),
);
feltMarks.rotation.x = -Math.PI / 2;
feltMarks.position.set(0, FELT_Y + 0.0012, 0);
feltMarks.renderOrder = 1;
scene.add(feltMarks);

// ---------- cards ----------
const atlas = cardAtlas();
const backTex = cardBackTexture();
const frontMat = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.55 });
const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.55 });
const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.6 });

class CardView {
  root = new THREE.Group();   // position on table
  flip = new THREE.Group();   // rotation for flipping
  front: THREE.Mesh;
  lift = 0;
  faceUp = false;
  card: Card | null = null;
  constructor() {
    const geo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    this.front = new THREE.Mesh(geo, frontMat);
    this.front.rotation.x = -Math.PI / 2;
    this.front.position.y = 0.0008;
    const back = new THREE.Mesh(geo, backMat);
    back.rotation.x = Math.PI / 2;
    back.position.y = -0.0008;
    const edge = new THREE.Mesh(new THREE.BoxGeometry(CARD_W - 0.001, 0.0012, CARD_H - 0.001), edgeMat);
    this.flip.add(this.front, back, edge);
    this.root.add(this.flip);
    this.root.visible = false;
    scene.add(this.root);
  }
  setCard(card: Card) {
    this.card = card;
    const [u, v] = atlas.uv(card);
    const g = this.front.geometry;
    if (!g.userData.own) { this.front.geometry = g.clone(); this.front.geometry.userData.own = true; }
    const uv = this.front.geometry.attributes.uv as THREE.BufferAttribute;
    // PlaneGeometry uv order: (0,1) (1,1) (0,0) (1,0)
    const corners = [[0, 1], [1, 1], [0, 0], [1, 0]];
    corners.forEach(([cu, cv], i) => uv.setXY(i, u + cu / 13, v + cv / 4));
    uv.needsUpdate = true;
  }
  setFaceUp(up: boolean) { this.faceUp = up; this.flip.rotation.z = up ? 0 : Math.PI; }
}

// ---------- chips (instanced) ----------
const CHIP_COLORS: Record<number, number> = { 5: 0xc8202a, 25: 0x1f8f4e, 100: 0x1b1b20 };
const MAX_CHIPS = 24;
const chipMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.0034, 24), new THREE.MeshStandardMaterial({ roughness: 0.4 }), MAX_CHIPS);
const chipStripe = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0205, 0.0205, 0.0012, 24), new THREE.MeshStandardMaterial({ color: 0xf3efe4, roughness: 0.5 }), MAX_CHIPS);
chipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
chipStripe.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
chipMesh.frustumCulled = false; chipStripe.frustumCulled = false;
scene.add(chipMesh, chipStripe);
const chipLabels: THREE.Sprite[] = [];
function labelSprite(): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(0.06, 0.03, 1);
  s.userData.canvas = c;
  s.renderOrder = 5;
  scene.add(s);
  return s;
}
function setLabel(s: THREE.Sprite, text: string) {
  const c = s.userData.canvas as HTMLCanvasElement;
  if (s.userData.text === text) return;
  s.userData.text = text;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 64);
  ctx.fillStyle = 'rgba(10,8,6,0.85)';
  ctx.beginPath(); ctx.roundRect(2, 2, 124, 60, 14); ctx.fill();
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 40px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  (s.material.map as THREE.Texture).needsUpdate = true;
}
for (let i = 0; i < 3; i++) chipLabels.push(labelSprite());

// chip animation state: per circle, 0 hidden, 1 shown; slide back toward player when pulled
const chipAnim = [0, 0, 0];
const chipTarget = [0, 0, 0];

function updateChips() {
  const m = new THREE.Matrix4();
  const col = new THREE.Color();
  let n = 0;
  const perStack = game.unit === 5 ? 2 : game.unit === 25 ? 3 : 4;
  for (let i = 0; i < 3; i++) {
    const a = chipAnim[i];
    const c = CIRCLES[i];
    const lbl = chipLabels[i];
    if (a <= 0.001) { lbl.visible = false; continue; }
    // pulled-back stacks slide toward the player and shrink away
    const pulled = game.phase !== 'betting' && !game.bets[i];
    const z = c.z + (pulled ? (1 - a) * 0.25 : 0);
    for (let k = 0; k < perStack; k++) {
      const y = FELT_Y + 0.0018 + k * 0.0036;
      m.makeTranslation(c.x, y, z);
      chipMesh.setMatrixAt(n, m);
      chipMesh.setColorAt(n, col.setHex(CHIP_COLORS[game.unit]));
      m.makeTranslation(c.x, y + 0.0006, z);
      chipStripe.setMatrixAt(n, m);
      n++;
    }
    lbl.visible = true;
    lbl.position.set(c.x, FELT_Y + 0.035 + perStack * 0.0036, z);
    setLabel(lbl, pulled ? 'back' : money(game.unit));
  }
  chipMesh.count = n; chipStripe.count = n;
  chipMesh.instanceMatrix.needsUpdate = true; chipStripe.instanceMatrix.needsUpdate = true;
  if (chipMesh.instanceColor) chipMesh.instanceColor.needsUpdate = true;
}

// ---------- board + 3D buttons ----------
const board = new Board();
const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.8), new THREE.MeshBasicMaterial({ map: board.texture }));
boardMesh.position.set(0, 0.95, -1.25);
boardMesh.scale.setScalar(0.74);
scene.add(boardMesh);
const frame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.88, 0.03), new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.45 }));
frame.position.set(0, 0.95, -1.27);
frame.scale.setScalar(0.74);
scene.add(frame);

type Action = 'deal' | 'pull' | 'ride' | 'next' | 'rebuy' | 'unit5' | 'unit25' | 'unit100' | 'mute';
interface Btn3D { action: Action; mesh: THREE.Mesh; label: string; style: ButtonStyle; active: boolean; enabled: boolean }
const buttons: Btn3D[] = [];
const buttonRoot = new THREE.Group();
scene.add(buttonRoot);
function makeButton(action: Action, label: string, style: ButtonStyle, x: number, y: number, z: number, w = 0.2, h = 0.075) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: buttonTexture(label, style), transparent: true }));
  mesh.position.set(x, y, z);
  mesh.rotation.x = -0.62; // angled up toward the seated player
  mesh.userData.button = true;
  buttonRoot.add(mesh);
  const b: Btn3D = { action, mesh, label, style, active: false, enabled: true };
  buttons.push(b);
  return b;
}
// chip selector row (further from player, higher) and action row (closer)
makeButton('unit5', '$5', 'chip', -0.66, 1.02, 0.02, 0.12, 0.07);
makeButton('unit25', '$25', 'chip', -0.66, 0.93, 0.02, 0.12, 0.07);
makeButton('unit100', '$100', 'chip', -0.66, 0.84, 0.02, 0.12, 0.07);
makeButton('mute', 'SOUND', 'dark', 0.66, 1.02, 0.02, 0.14, 0.07);
makeButton('deal', 'DEAL', 'gold', 0, 0.99, 0.2, 0.24, 0.08);
makeButton('pull', 'PULL BACK', 'red', -0.45, 0.83, 0.3, 0.25, 0.08);
makeButton('ride', 'LET IT RIDE', 'green', 0.45, 0.83, 0.3, 0.25, 0.08);
makeButton('next', 'NEXT HAND', 'gold', 0, 0.99, 0.2, 0.24, 0.08);
makeButton('rebuy', 'REBUY $1,000', 'gold', 0, 0.99, 0.2, 0.28, 0.08);

function refreshButton(b: Btn3D, label: string, visible: boolean, enabled = true, active = false) {
  b.mesh.visible = visible;
  b.enabled = enabled && visible;
  if (b.label !== label || b.active !== active) {
    const mat = b.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.map = buttonTexture(label, b.style, active);
    mat.needsUpdate = true;
    b.label = label; b.active = active;
  }
  (b.mesh.material as THREE.MeshBasicMaterial).opacity = enabled ? 1 : 0.45;
  (b.mesh.material as THREE.MeshBasicMaterial).color.setScalar(hoverBtn === b ? 1.0 : 0.92);
}

// ---------- game ----------
const game = new Game();
try {
  const saved = Number(localStorage.getItem(SAVE_KEY));
  if (Number.isFinite(saved) && saved >= 0 && localStorage.getItem(SAVE_KEY) !== null) game.bankroll = saved;
} catch { /* ignore */ }
const sfx = new Sfx();
const cards = [new CardView(), new CardView(), new CardView(), new CardView(), new CardView()];

interface Tween { start: number; t: number; dur: number; delay: number; update: (k: number) => void; done?: () => void }
let tweens: Tween[] = [];
let busy = false;
function tween(dur: number, update: (k: number) => void, delay = 0, done?: () => void) { tweens.push({ start: performance.now() / 1000, t: 0, dur, delay, update, done }); }
const ease = (k: number) => 1 - Math.pow(1 - k, 3);

function save() { try { localStorage.setItem(SAVE_KEY, String(game.bankroll)); } catch { /* ignore */ } }

function slotFor(i: number) { return i < 3 ? PLAYER_SLOTS[i] : COMM_SLOTS[i - 3]; }

function clearTable() {
  cards.forEach((c) => { c.root.visible = false; c.lift = 0; });
  for (let i = 0; i < 3; i++) { chipTarget[i] = 0; }
}

function dealHand() {
  if (busy) return;
  if (game.phase === 'showdown') game.nextHand();
  if (!game.deal()) { refresh(); return; }
  sfx.chip();
  busy = true;
  save();
  cards.forEach((c, i) => {
    const card = i < 3 ? game.player[i] : game.community[i - 3];
    c.setCard(card);
    c.setFaceUp(false);
    c.lift = 0;
    c.root.visible = true;
    c.root.position.copy(SHOE_POS);
    c.root.rotation.y = 0.4;
    const s = slotFor(i);
    const from = SHOE_POS.clone();
    tween(0.38, (k) => {
      const e = ease(k);
      c.root.position.lerpVectors(from, new THREE.Vector3(s.x, FELT_Y + 0.002 + (i >= 3 ? (i - 3) * 0 : 0), s.z), e);
      c.root.position.y += Math.sin(e * Math.PI) * 0.08;
      c.root.rotation.y = 0.4 * (1 - e);
    }, i * 0.16, () => sfx.card());
    if (i < 3) {
      tween(0.3, (k) => { c.flip.rotation.z = Math.PI * (1 - ease(k)); }, i * 0.16 + 0.4, () => { c.faceUp = true; if (i === 2) sfx.flip(); });
    }
  });
  for (let i = 0; i < 3; i++) chipTarget[i] = 1;
  tween(0.01, () => {}, 1.35, () => { busy = false; refresh(); });
  refresh();
}

function flipCommunity(idx: number, after: () => void) {
  const c = cards[3 + idx];
  busy = true;
  tween(0.45, (k) => {
    c.flip.rotation.z = Math.PI * (1 - ease(k));
    c.root.position.y = FELT_Y + 0.002 + Math.sin(k * Math.PI) * 0.05;
  }, 0, () => { c.faceUp = true; c.root.position.y = FELT_Y + 0.002; sfx.flip(); after(); });
}

function decide(pull: boolean) {
  if (busy || (game.phase !== 'decision1' && game.phase !== 'decision2')) return;
  const first = game.phase === 'decision1';
  const idx = first ? 0 : 1;
  if (pull) game.pullBack(); else game.letItRide();
  if (pull) { chipTarget[idx] = 0; sfx.pull(); } else sfx.click();
  save();
  refresh();
  if (first) {
    flipCommunity(0, () => { busy = false; refresh(); });
  } else {
    flipCommunity(1, () => { busy = false; showResult(); });
  }
}

function showResult() {
  const r = game.result;
  if (!r) return;
  save();
  if (r.hand.odds > 0) {
    sfx.win(r.hand.odds >= 11);
    for (const i of r.hand.winning) {
      const c = cards[i];
      tween(0.35, (k) => { c.lift = ease(k) * 0.012; c.root.position.y = FELT_Y + 0.002 + c.lift; });
    }
  } else sfx.lose();
  refresh();
}

function nextHand() {
  if (busy || game.phase !== 'showdown') return;
  game.nextHand();
  clearTable();
  sfx.click();
  refresh();
}

function rebuy() {
  game.rebuy();
  clearTable();
  save();
  sfx.chip();
  refresh();
}

function resetBankroll() {
  game.bankroll = START_BANKROLL;
  if (game.phase === 'showdown') game.nextHand();
  if (game.phase === 'betting') clearTable();
  save();
  refresh();
}

function setUnit(u: number) {
  if (busy) return;
  if (game.setUnit(u)) { sfx.chip(); refresh(); }
}

function act(a: Action) {
  sfx.unlock();
  switch (a) {
    case 'deal': dealHand(); break;
    case 'pull': decide(true); break;
    case 'ride': decide(false); break;
    case 'next': nextHand(); break;
    case 'rebuy': rebuy(); break;
    case 'unit5': setUnit(5); break;
    case 'unit25': setUnit(25); break;
    case 'unit100': setUnit(100); break;
    case 'mute': sfx.toggle(); refresh(); break;
  }
}

// ---------- UI sync ----------
const banner = $('banner');
function refresh() {
  const p = game.phase;
  const betting = p === 'betting';
  const deciding = p === 'decision1' || p === 'decision2';
  const show = p === 'showdown';
  const rebuyNeeded = game.needsRebuy;
  const total = 3 * game.unit;

  $('bankroll').textContent = money(game.bankroll);
  $('stake').textContent = money(betting ? 0 : game.activeStake);
  let status = game.message;
  if (busy && p === 'decision1' && cards[0].root.visible) status = 'dealing…';
  if (busy && p === 'showdown') status = 'flipping the last card…';
  $('status').textContent = status;

  for (const b of document.querySelectorAll<HTMLButtonElement>('#chips .chip')) {
    const u = Number(b.dataset.unit);
    b.classList.toggle('sel', u === game.unit);
    b.disabled = !betting || busy;
  }
  const dealBtn = $('deal') as HTMLButtonElement;
  dealBtn.hidden = !betting || rebuyNeeded;
  dealBtn.textContent = 'deal ' + money(total);
  dealBtn.disabled = busy || !game.canDeal;
  const pullBtn = $('pull') as HTMLButtonElement, rideBtn = $('ride') as HTMLButtonElement;
  pullBtn.hidden = !deciding; rideBtn.hidden = !deciding;
  pullBtn.disabled = busy; rideBtn.disabled = busy;
  pullBtn.textContent = p === 'decision2' ? 'pull back bet 2' : 'pull back bet 1';
  const nextBtn = $('next') as HTMLButtonElement, rebuyBtn = $('rebuy') as HTMLButtonElement;
  nextBtn.hidden = !show || rebuyNeeded || busy;
  rebuyBtn.hidden = !(rebuyNeeded && !busy);
  ($('mute') as HTMLButtonElement).textContent = sfx.muted ? 'sound off' : 'sound on';

  // 3D buttons
  for (const b of buttons) {
    switch (b.action) {
      case 'unit5': case 'unit25': case 'unit100': {
        const u = Number(b.action.slice(4));
        refreshButton(b, '$' + u, true, betting && !busy, u === game.unit);
        break;
      }
      case 'mute': refreshButton(b, sfx.muted ? 'MUTED' : 'SOUND', true, true); break;
      case 'deal': refreshButton(b, 'DEAL ' + money(total), betting && !rebuyNeeded, game.canDeal); break;
      case 'pull': refreshButton(b, p === 'decision2' ? 'PULL BACK 2' : 'PULL BACK 1', deciding, !busy); break;
      case 'ride': refreshButton(b, 'LET IT RIDE', deciding, !busy); break;
      case 'next': refreshButton(b, 'NEXT HAND', show && !rebuyNeeded && !busy); break;
      case 'rebuy': refreshButton(b, 'REBUY $1,000', rebuyNeeded && !busy); break;
    }
  }

  // board
  let head = 'PLACE 3 EQUAL BETS, THEN DEAL';
  let detail = 'bankroll ' + money(game.bankroll) + '  ·  ' + money(game.unit) + ' per circle';
  let highlight: string | null = null;
  if (p === 'decision1') { head = 'YOUR 3 CARDS: PULL BACK BET 1 OR LET IT RIDE'; detail = 'on table ' + money(game.activeStake) + '  ·  bankroll ' + money(game.bankroll); }
  if (p === 'decision2') { head = 'FIRST COMMUNITY CARD: PULL BACK BET 2 OR LET IT RIDE'; detail = 'on table ' + money(game.activeStake) + '  ·  bankroll ' + money(game.bankroll); }
  if (show && game.result && !busy) {
    head = game.result.text.toUpperCase();
    detail = 'bankroll ' + money(game.bankroll) + (rebuyNeeded ? '  ·  rebuy $1,000 to keep playing' : '  ·  press next hand');
    highlight = game.result.hand.name;
  }
  if (rebuyNeeded && betting) { head = 'OUT OF CHIPS'; detail = 'press rebuy $1,000'; }
  board.draw(head, detail, highlight);

  // banner (phone/desktop)
  if (show && game.result && !busy) {
    banner.hidden = true; // result is shown on the 3D board + status bar
    banner.textContent = game.result.text;
    banner.classList.toggle('lose', game.result.hand.odds === 0);
  } else banner.hidden = true;
}

// ---------- pointer input (mouse / touch) ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let hoverBtn: Btn3D | null = null;
function pickButton(clientX: number, clientY: number): Btn3D | null {
  ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(buttons.filter((b) => b.mesh.visible).map((b) => b.mesh), false);
  if (!hits.length) return null;
  const b = buttons.find((x) => x.mesh === hits[0].object) ?? null;
  return b && b.enabled ? b : null;
}
let down: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  down = { x: e.clientX, y: e.clientY, yaw, pitch, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (down && !renderer.xr.isPresenting) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.hypot(dx, dy) > 6) down.moved = true;
    if (down.moved) {
      yaw = THREE.MathUtils.clamp(down.yaw + dx * 0.004, -1.2, 1.2);
      pitch = THREE.MathUtils.clamp(down.pitch - dy * 0.003, -1.1, 0.3);
      applyLook();
    }
  } else if (!renderer.xr.isPresenting) {
    const b = pickButton(e.clientX, e.clientY);
    if (b !== hoverBtn) { hoverBtn = b; canvas.style.cursor = b ? 'pointer' : 'grab'; refresh(); }
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (down && !down.moved && !renderer.xr.isPresenting) {
    const b = pickButton(e.clientX, e.clientY);
    if (b) act(b.action);
  }
  down = null;
});

// ---------- HUD ----------
$('deal').addEventListener('click', () => act('deal'));
$('pull').addEventListener('click', () => act('pull'));
$('ride').addEventListener('click', () => act('ride'));
$('next').addEventListener('click', () => act('next'));
$('rebuy').addEventListener('click', () => act('rebuy'));
$('reset').addEventListener('click', () => { sfx.unlock(); resetBankroll(); });
$('mute').addEventListener('click', () => act('mute'));
for (const b of document.querySelectorAll<HTMLButtonElement>('#chips .chip')) b.addEventListener('click', () => setUnit(Number(b.dataset.unit)));
$('paytable-btn').addEventListener('click', () => { $('paytable').hidden = false; });
$('paytable-close').addEventListener('click', () => { $('paytable').hidden = true; });
$('paytable').addEventListener('click', (e) => { if (e.target === $('paytable')) $('paytable').hidden = true; });

// ---------- WebXR ----------
const vrBtn = $('vr-btn') as HTMLButtonElement;
let vrSupported = false;
if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    vrSupported = ok;
    vrBtn.textContent = ok ? 'enter VR' : 'VR not available on this device';
    vrBtn.disabled = !ok;
  }).catch(() => { vrBtn.textContent = 'VR not available'; vrBtn.disabled = true; });
} else { vrBtn.textContent = 'VR not available on this device'; vrBtn.disabled = true; }

vrBtn.addEventListener('click', async () => {
  sfx.unlock();
  if (!navigator.xr || !vrSupported) return;
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    await renderer.xr.setSession(session);
  } catch (e) {
    vrBtn.textContent = 'could not start VR, try again';
    console.warn(e);
  }
});

// controllers + hands: ray + trigger / pinch (both fire 'select')
const xrRays: THREE.Line[] = [];
const hoveredXr: (Btn3D | null)[] = [null, null];
for (let i = 0; i < 2; i++) {
  const ctrl = renderer.xr.getController(i);
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.8 }));
  line.scale.z = 2;
  ctrl.add(line);
  xrRays.push(line);
  ctrl.addEventListener('selectstart', () => {
    sfx.unlock();
    const b = hoveredXr[i];
    if (b && b.enabled) act(b.action);
  });
  rig.add(ctrl);
  const hand = renderer.xr.getHand(i);
  const hg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  const hline = new THREE.Line(hg, new THREE.LineBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.7 }));
  hline.scale.z = 2;
  hand.add(hline);
  hand.addEventListener('selectstart', () => {
    sfx.unlock();
    const b = hoveredXr[i];
    if (b && b.enabled) act(b.action);
  });
  rig.add(hand);
}

const tmpM = new THREE.Matrix4();
const xrRay = new THREE.Raycaster();
function updateXrPointers() {
  for (let i = 0; i < 2; i++) {
    const ctrl = renderer.xr.getController(i);
    const hand = renderer.xr.getHand(i) as THREE.XRHandSpace;
    let source: THREE.Object3D | null = null;
    let line: THREE.Line | null = null;
    if (hand.visible && hand.joints['index-finger-tip']) {
      // hand ray from the index fingertip along the pointing direction (wrist -> tip)
      const tip = hand.joints['index-finger-tip'];
      const wrist = hand.joints['wrist'];
      source = tip;
      line = hand.children.find((c) => (c as THREE.Line).isLine) as THREE.Line;
      tmpM.copy(tip.matrixWorld);
      const origin = new THREE.Vector3().setFromMatrixPosition(tmpM);
      const dir = wrist ? origin.clone().sub(new THREE.Vector3().setFromMatrixPosition(wrist.matrixWorld)).normalize() : new THREE.Vector3(0, 0, -1).transformDirection(tmpM);
      xrRay.set(origin, dir);
    } else if (ctrl.visible || (ctrl as any).targetRayVisible !== false) {
      source = ctrl;
      line = xrRays[i];
      tmpM.identity().extractRotation(ctrl.matrixWorld);
      xrRay.set(new THREE.Vector3().setFromMatrixPosition(ctrl.matrixWorld), new THREE.Vector3(0, 0, -1).applyMatrix4(tmpM));
    }
    if (!source) { hoveredXr[i] = null; continue; }
    const hits = xrRay.intersectObjects(buttons.filter((b) => b.mesh.visible).map((b) => b.mesh), false);
    const b = hits.length ? buttons.find((x) => x.mesh === hits[0].object) ?? null : null;
    hoveredXr[i] = b && b.enabled ? b : null;
    if (line) {
      line.scale.z = hits.length ? hits[0].distance : 2;
      (line.material as THREE.LineBasicMaterial).color.setHex(hoveredXr[i] ? 0x7dff9a : 0xffd98a);
    }
  }
  const h = hoveredXr[0] ?? hoveredXr[1];
  if (h !== hoverBtn) { hoverBtn = h; refresh(); }
}

renderer.xr.addEventListener('sessionstart', () => {
  document.body.classList.add('xr');
  rig.position.set(0, 0, 0.62); // seated player just behind the straight edge
  rig.rotation.set(0, 0, 0);
  camera.rotation.set(0, 0, 0);
});
renderer.xr.addEventListener('sessionend', () => {
  document.body.classList.remove('xr');
  placeCamera();
  refresh();
});

// ---------- resize / loop ----------
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  if (!renderer.xr.isPresenting) placeCamera();
});
placeCamera();

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (tweens.length) {
    const keep: Tween[] = [];
    const now = performance.now() / 1000;
    for (const tw of tweens) {
      // wall-clock timing so slow frames never stretch the deal animation
      const k = Math.min(1, Math.max(0, (now - tw.start - tw.delay) / tw.dur));
      if (now - tw.start < tw.delay) { keep.push(tw); continue; }
      tw.update(k);
      if (k < 1) keep.push(tw); else tw.done?.();
    }
    tweens = keep;
  }
  for (let i = 0; i < 3; i++) {
    const t = chipTarget[i];
    chipAnim[i] += (t - chipAnim[i]) * Math.min(1, dt * 8);
    if (Math.abs(t - chipAnim[i]) < 0.002) chipAnim[i] = t;
  }
  updateChips();
  if (renderer.xr.isPresenting) updateXrPointers();
  renderer.render(scene, camera);
});

// ---------- boot ----------
loadModels().then(() => {
  refresh();
  $('loading').hidden = true;
  (window as any).__LIR__ = {
    state: () => ({ ...game.snapshot(), busy, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, models: { ...modelsLoaded }, muted: sfx.muted, chipsVisible: chipMesh.count }),
    rig: (cards5: string[]) => { game.rigged = cards5.map(parseCard); },
    act,
    reset: resetBankroll,
    buttons: () => buttons.filter((b) => b.mesh.visible).map((b) => {
      const v = b.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
      return { action: b.action, enabled: b.enabled, x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
    }),
    xrPresenting: () => renderer.xr.isPresenting,
  };
}).catch((e) => {
  console.error('failed to load models', e);
  $('loading').textContent = 'could not load the table: ' + (e?.message ?? e);
});
