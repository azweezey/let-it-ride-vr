// Let It Ride VR: a play-chips-only Let It Ride poker table for the Meta Quest browser (WebXR) and phones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Game, parseCard, money, START_BANKROLL, rankShort, type Card } from './rules';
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

// ---------- multi-hand spot layout ----------
// 1 hand keeps the classic single-spot layout. 2 hands = left + right, 3 hands = left + center + right,
// each spot a compact copy of the 3 cards + 3 bet circles, angled to follow the curved player edge.
type SpotId = 'left' | 'center' | 'right';
interface SpotLayout { spot: SpotId; x: number; z: number; rot: number; scale: number }
function spotLayouts(n: number): SpotLayout[] {
  if (n === 1) return [{ spot: 'center', x: 0, z: 0, rot: 0, scale: 1.15 }];
  const side = (spot: SpotId, sgn: number): SpotLayout => ({ spot, x: sgn * 0.5, z: 0.035, rot: -sgn * 0.2, scale: 0.76 });
  if (n === 2) return [side('left', -1), side('right', 1)];
  return [side('left', -1), { spot: 'center', x: 0, z: -0.005, rot: 0, scale: 0.76 }, side('right', 1)];
}
// local spot coordinates (relative to the classic single layout) -> world
function spotPoint(L: SpotLayout, lx: number, lz: number) {
  const x = lx * L.scale, z = lz * L.scale;
  const c = Math.cos(L.rot), s = Math.sin(L.rot);
  return { x: L.x + x * c + z * s, z: L.z - x * s + z * c };
}
function layoutFor(spot: SpotId): SpotLayout {
  return spotLayouts(game.handCount).find((l) => l.spot === spot) ?? spotLayouts(game.handCount)[0];
}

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

// ---------- phone / desktop camera: seats, look, zoom, stand + walk (never used while presenting in WebXR) ----------
type SeatId = 'left' | 'center' | 'right';
type ViewMode = 'sit' | 'walk';
const FOCUS = new THREE.Vector3(0, 0.8, 0.04);      // point on the felt the seated views look at
const TABLE_LOOK = new THREE.Vector3(0, 0.85, 0.0); // what the standing view looks at
const STAND_Y = 1.68;
const STAND_POS = new THREE.Vector3(0, STAND_Y, 2.35); // standing behind the player side
const ROOM_LIMIT = 4.4;                              // walls are at +/-5
const ZOOM_MIN = -0.42, ZOOM_MAX = 1.1;              // seated dolly, metres (+ = further back)
const WALK_SPEED = 1.7;                              // m/s
const MOVE_MS = 450;

let viewMode: ViewMode = 'sit';
let seat: SeatId = 'center';
let yaw = 0, pitch = -0.42;          // rendered look
let yawT = 0, pitchT = -0.42;       // look target (damped toward)
let zoom = 0, zoomT = 0;            // seated dolly
let fov = 46, fovT = 46;            // walk zoom uses fov
const walkPos = STAND_POS.clone();
const curPos = new THREE.Vector3();  // rendered camera position

interface CamTween { t0: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromYaw: number; toYaw: number; fromPitch: number; toPitch: number }
let camTween: CamTween | null = null;

const isPortrait = () => innerHeight > innerWidth;
const baseFov = () => (isPortrait() ? 64 : 46);
const clamp = THREE.MathUtils.clamp;
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

function lookAngles(pos: THREE.Vector3, target: THREE.Vector3) {
  const dx = target.x - pos.x, dy = target.y - pos.y, dz = target.z - pos.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

// 3 seated viewpoints along the straight player edge (+z), each looking at the cards
function seatBase(id: SeatId) {
  const p = isPortrait();
  const multi = game.handCount > 1;
  const side = multi ? 0.42 : 0.7;
  const x = id === 'left' ? -side : id === 'right' ? side : 0;
  // portrait + multi-hand: center seat steps back so all 3 spots fit the narrow view;
  // left/right seats move closer so the focused hand's 3D cards read bigger
  const back = p && multi && id === 'center' ? 0.8 : 0;
  const closer = p && multi && id !== 'center' ? 0.32 : 0;
  return new THREE.Vector3(x, 1.5 + back * 0.25 - closer * 0.3, 1.5 + back - closer);
}
function seatedPos(id: SeatId, z: number) {
  const base = seatBase(id);
  const dir = base.clone().sub(FOCUS);
  const dist = dir.length();
  const d = clamp(dist + z, dist + ZOOM_MIN, dist + ZOOM_MAX);
  const pos = FOCUS.clone().add(dir.multiplyScalar(d / dist));
  pos.y = Math.max(pos.y, 1.08);
  if (pos.z < 0.8) pos.z = 0.8; // never slide into the table
  return pos;
}
// where each seat looks: with 2/3 hands, left/right seats look at their own spot; center sees the whole table
function seatTarget(id: SeatId) {
  if (game.handCount === 1 || id === 'center') return FOCUS;
  const L = spotLayouts(game.handCount).find((l) => l.spot === id);
  return L ? new THREE.Vector3(L.x * 0.8, 0.8, 0.02) : FOCUS;
}
function seatAngles(id: SeatId) {
  const pos = seatedPos(id, 0);
  const a = lookAngles(pos, seatTarget(id));
  // portrait: aim a touch lower so the cards + bet circles sit in the open band between the HUD bars
  if (isPortrait()) a.pitch -= 0.005; // portrait: keep the board just under the seat pills
  if (isPortrait() && game.handCount > 1 && seat !== 'center') a.pitch += 0.2; // side seats sit closer: tilt up so the board drops below the seat pills
  else a.pitch += 0.035; // desktop: drop the board below the top HUD so its title is fully visible
  return a;
}

function applyCamera() {
  rig.position.copy(curPos);
  rig.rotation.set(0, yaw, 0);
  camera.rotation.set(pitch, 0, 0);
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

// glide smoothly (ease-in-out, ~450 ms) to a pose
function glideTo(toPos: THREE.Vector3, toYaw: number, toPitch: number) {
  camTween = { t0: performance.now(), fromPos: curPos.clone(), toPos: toPos.clone(), fromYaw: yaw, toYaw: yaw + wrapPi(toYaw - yaw), fromPitch: pitch, toPitch };
  yawT = toYaw; pitchT = toPitch;
}

function updateViewHud() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#viewbar [data-seat]')) {
    const on = viewMode === 'sit' && b.dataset.seat === seat;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-pressed', String(on));
  }
  $('stand').hidden = viewMode === 'walk';
  $('sit').hidden = viewMode !== 'walk';
  $('stick').hidden = viewMode !== 'walk' || renderer.xr.isPresenting;
  document.body.classList.toggle('walk', viewMode === 'walk');
}

function sitAt(id: SeatId, instant = false) {
  viewMode = 'sit';
  seat = id;
  zoom = zoomT = 0;
  fov = fovT = baseFov();
  const a = seatAngles(id);
  const pos = seatedPos(id, 0);
  if (instant) { camTween = null; curPos.copy(pos); yaw = yawT = a.yaw; pitch = pitchT = a.pitch; applyCamera(); }
  else glideTo(pos, a.yaw, a.pitch);
  updateViewHud();
}

function standUp() {
  if (viewMode === 'walk') return;
  viewMode = 'walk';
  zoom = zoomT = 0;
  fov = fovT = baseFov();
  walkPos.copy(STAND_POS);
  const a = lookAngles(STAND_POS, TABLE_LOOK);
  glideTo(STAND_POS, a.yaw, a.pitch);
  updateViewHud();
}

// keep the walker inside the room and outside the table (half-moon footprint + margin)
function constrainWalk(p: THREE.Vector3) {
  p.x = clamp(p.x, -ROOM_LIMIT, ROOM_LIMIT);
  p.z = clamp(p.z, -ROOM_LIMIT, ROOM_LIMIT);
  const cz = -0.02, rx = 1.42, rz = 0.92;
  const nx = p.x / rx, nz = (p.z - cz) / rz;
  const d = Math.hypot(nx, nz);
  if (d < 1) {
    if (d < 1e-4) { p.z = cz + rz; return; }
    p.x = (nx / d) * rx;
    p.z = cz + (nz / d) * rz;
  }
}

const keys = new Set<string>();
const stick = { x: 0, y: 0 }; // x: right+, y: forward+
function walkInput() {
  let f = stick.y, s = stick.x;
  if (keys.has('w') || keys.has('arrowup')) f += 1;
  if (keys.has('s') || keys.has('arrowdown')) f -= 1;
  if (keys.has('d') || keys.has('arrowright')) s += 1;
  if (keys.has('a') || keys.has('arrowleft')) s -= 1;
  const len = Math.hypot(f, s);
  if (len > 1) { f /= len; s /= len; }
  return { f, s };
}

function updateView(dt: number) {
  if (renderer.xr.isPresenting) return;
  const now = performance.now();
  if (camTween) {
    const k = Math.min(1, (now - camTween.t0) / MOVE_MS);
    const e = easeInOut(k);
    curPos.lerpVectors(camTween.fromPos, camTween.toPos, e);
    yaw = camTween.fromYaw + (camTween.toYaw - camTween.fromYaw) * e;
    pitch = camTween.fromPitch + (camTween.toPitch - camTween.fromPitch) * e;
    if (k >= 1) { camTween = null; yaw = yawT; pitch = pitchT; }
  } else {
    const damp = 1 - Math.exp(-dt * 16);
    yaw += wrapPi(yawT - yaw) * damp;
    pitch += (pitchT - pitch) * damp;
    if (viewMode === 'walk') {
      const { f, s } = walkInput();
      if (f || s) {
        const sy = Math.sin(yaw), cy = Math.cos(yaw);
        // forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
        walkPos.x += (-sy * f + cy * s) * WALK_SPEED * dt;
        walkPos.z += (-cy * f - sy * s) * WALK_SPEED * dt;
        constrainWalk(walkPos);
      }
      walkPos.y = STAND_Y;
      curPos.copy(walkPos);
    } else {
      zoom += (zoomT - zoom) * damp;
      curPos.copy(seatedPos(seat, zoom));
    }
  }
  fov += (fovT - fov) * (1 - Math.exp(-dt * 12));
  if (Math.abs(fovT - fov) < 0.01) fov = fovT;
  curPos.y = Math.max(curPos.y, 0.6); // never under the floor
  applyCamera();
}


// seated phone/desktop: glide to the seat of the hand being decided; showdown returns to the center overview
function followDecision() {
  if (renderer.xr.isPresenting || viewMode !== 'sit') return;
  if (!isPortrait()) return; // desktop is wide enough to keep the overview; phone portrait follows the active hand
  const deciding = game.phase === 'decision1' || game.phase === 'decision2';
  if (deciding && game.current && !manualSeat) {
    const target = game.current.spot as SeatId;
    if (seat !== target || zoom !== 0) sitAt(target);
  } else if (game.phase === 'showdown' && game.spots.length > 1 && seat !== 'center') {
    sitAt('center');
  }
}

// resize / orientation change: keep the current seat or walking spot, just refit fov + framing
function placeCamera() {
  camera.aspect = innerWidth / innerHeight;
  if (renderer.xr.isPresenting) { camera.updateProjectionMatrix(); return; }
  fov = fovT = baseFov();
  camera.updateProjectionMatrix();
  if (viewMode === 'sit') sitAt(seat, true); else { camTween = null; curPos.copy(walkPos); applyCamera(); }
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
  shoe.position.set(0.37, FELT_Y, -0.24); // pushed toward the left dealer corner (table is rotated), clear of the left spot's BET 1
  shoe.rotation.y = Math.PI + 0.3; // mouth toward the player
  scene.add(tray, shoe);
  for (const x of [-2.3, 2.3]) {
    const l = lamp.clone(true);
    l.position.set(x + 1.2, 0, -1.9); // lamp modelled at x=-1.2
    scene.add(l);
  }
}

// felt markings overlay (redrawn when the hand count changes)
const feltMarks = new THREE.Mesh(
  new THREE.PlaneGeometry(1.8, 0.92),
  new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
);
feltMarks.rotation.x = -Math.PI / 2;
feltMarks.position.set(0, FELT_Y + 0.0012, 0);
feltMarks.renderOrder = 1;
scene.add(feltMarks);
let feltCount = 0;
function drawFeltMarks(n: number) {
  if (feltCount === n) return;
  feltCount = n;
  const circles: { x: number; z: number; label: string }[] = [];
  const slots: { x: number; z: number; w: number; h: number }[] = [];
  for (const L of spotLayouts(n)) {
    for (const c of CIRCLES) circles.push({ ...spotPoint(L, c.x, c.z), label: c.label });
    for (const p of PLAYER_SLOTS) slots.push({ ...spotPoint(L, p.x, p.z), w: (CARD_W + 0.012) * L.scale, h: (CARD_H + 0.012) * L.scale });
  }
  const cs = n === 1 ? 1.1 : 0.95;
  for (const p of COMM_SLOTS) slots.push({ x: p.x * cs, z: p.z, w: (CARD_W + 0.012) * cs, h: (CARD_H + 0.012) * cs });
  const mat = feltMarks.material as THREE.MeshBasicMaterial;
  mat.map?.dispose();
  mat.map = feltTexture(circles, slots);
  mat.needsUpdate = true;
}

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


// ---------- chips (instanced, shared by all spots) ----------
const CHIP_COLORS: Record<number, number> = { 5: 0xc8202a, 25: 0x1f8f4e, 100: 0x1b1b20 };
const MAX_CHIPS = 40;
const chipMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.0034, 24), new THREE.MeshStandardMaterial({ roughness: 0.4 }), MAX_CHIPS);
const chipStripe = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0205, 0.0205, 0.0012, 24), new THREE.MeshStandardMaterial({ color: 0xf3efe4, roughness: 0.5 }), MAX_CHIPS);
chipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
chipStripe.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
chipMesh.frustumCulled = false; chipStripe.frustumCulled = false;
scene.add(chipMesh, chipStripe);
const chipLabels: THREE.Sprite[] = [];
function labelSprite(w = 128, h = 64): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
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
const SPOTS: SpotId[] = ['left', 'center', 'right'];
for (let i = 0; i < 9; i++) chipLabels.push(labelSprite());

// chip animation state: per spot x circle, 0 hidden, 1 shown; slide back toward player when pulled
const chipAnim: Record<string, number[]> = { left: [0, 0, 0], center: [0, 0, 0], right: [0, 0, 0] };
const chipTarget: Record<string, number[]> = { left: [0, 0, 0], center: [0, 0, 0], right: [0, 0, 0] };

function updateChips() {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const col = new THREE.Color();
  let n = 0;
  const perStack = game.unit === 5 ? 2 : game.unit === 25 ? 3 : 4;
  let li = 0;
  for (const spot of SPOTS) {
    const st = game.spots.find((s) => s.spot === spot);
    const L = layoutFor(spot);
    for (let i = 0; i < 3; i++) {
      const lbl = chipLabels[li++];
      const a = chipAnim[spot][i];
      if (a <= 0.001 || !st) { lbl.visible = false; continue; }
      const pulled = game.phase !== 'betting' && !st.bets[i];
      const c = CIRCLES[i];
      const p = spotPoint(L, c.x, c.z + (pulled ? (1 - a) * 0.25 : 0));
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), L.rot);
      sc.setScalar(L.scale);
      for (let k = 0; k < perStack; k++) {
        const y = FELT_Y + 0.0018 + k * 0.0036 * L.scale;
        m.compose(pos.set(p.x, y, p.z), q, sc);
        chipMesh.setMatrixAt(n, m);
        chipMesh.setColorAt(n, col.setHex(CHIP_COLORS[game.unit]));
        m.compose(pos.set(p.x, y + 0.0006, p.z), q, sc);
        chipStripe.setMatrixAt(n, m);
        n++;
      }
      lbl.visible = true;
      lbl.scale.set(0.06 * L.scale, 0.03 * L.scale, 1);
      lbl.position.set(p.x, FELT_Y + (0.035 + perStack * 0.0036) * L.scale, p.z);
      setLabel(lbl, pulled ? 'back' : money(game.unit));
    }
  }
  chipMesh.count = n; chipStripe.count = n;
  chipMesh.instanceMatrix.needsUpdate = true; chipStripe.instanceMatrix.needsUpdate = true;
  if (chipMesh.instanceColor) chipMesh.instanceColor.needsUpdate = true;
}

// ---------- active-hand highlight + result badges ----------
function ringTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255, 214, 110, 0.95)'; ctx.lineWidth = 12;
  ctx.shadowColor = '#ffcf5a'; ctx.shadowBlur = 22;
  ctx.beginPath(); ctx.roundRect(18, 18, 220, 220, 40); ctx.stroke();
  ctx.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const highlightRings: Record<string, THREE.Mesh> = {};
const ringTex = ringTexture();
for (const spot of SPOTS) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.56), new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.visible = false;
  m.renderOrder = 2;
  scene.add(m);
  highlightRings[spot] = m;
}
const badges: Record<string, THREE.Sprite> = {};
function setBadge(s: THREE.Sprite, text: string, win: boolean) {
  const c = s.userData.canvas as HTMLCanvasElement;
  const key = text + win;
  if (s.userData.key === key) return;
  s.userData.key = key;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = win ? 'rgba(18, 70, 36, 0.92)' : 'rgba(60, 18, 16, 0.92)';
  ctx.beginPath(); ctx.roundRect(4, 4, c.width - 8, c.height - 8, 26); ctx.fill();
  ctx.strokeStyle = win ? '#ffe08a' : '#d98a80'; ctx.lineWidth = 6; ctx.stroke();
  ctx.fillStyle = '#fff8e6'; ctx.font = 'bold 44px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - 30);
  (s.material.map as THREE.Texture).needsUpdate = true;
}
for (const spot of SPOTS) {
  const b = labelSprite(512, 96);
  b.scale.set(0.34, 0.064, 1);
  b.visible = false;
  badges[spot] = b;
}

function updateSpotMarkers() {
  const deciding = (game.phase === 'decision1' || game.phase === 'decision2') && !busy;
  const show = game.phase === 'showdown' && !busy;
  for (const spot of SPOTS) {
    const L = spotLayouts(game.handCount).find((l) => l.spot === spot);
    const st = game.spots.find((s) => s.spot === spot);
    const ring = highlightRings[spot];
    const badge = badges[spot];
    if (!L) { ring.visible = false; badge.visible = false; continue; }
    const ctr = spotPoint(L, 0, 0.19);
    ring.visible = Boolean(deciding && st && game.current?.spot === spot);
    ring.position.set(ctr.x, FELT_Y + 0.0025, ctr.z);
    ring.rotation.set(-Math.PI / 2, 0, -L.rot);
    ring.scale.setScalar(L.scale * (game.handCount === 1 ? 1.15 : 1.0));
    if (ring.visible) (ring.material as THREE.MeshBasicMaterial).opacity = 0.75 + 0.25 * Math.sin(performance.now() / 220);
    badge.visible = Boolean(show && st?.result);
    if (badge.visible && st?.result) {
      const bp = spotPoint(L, 0, -0.1);
      badge.position.set(bp.x, FELT_Y + 0.15, bp.z - 0.02);
      const k = game.handCount === 1 ? 1.25 : 0.95;
      badge.scale.set(0.34 * k, 0.064 * k, 1);
      setBadge(badge, st.result.text, st.result.hand.odds > 0);
    }
  }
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

type Action = 'deal' | 'pull' | 'ride' | 'next' | 'rebuy' | 'unit5' | 'unit25' | 'unit100' | 'hands1' | 'hands2' | 'hands3' | 'mute';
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
// hand-count toggle for VR (betting only)
makeButton('hands1', '1H', 'dark', 0.585, 0.92, 0.02, 0.085, 0.065);
makeButton('hands2', '2H', 'dark', 0.68, 0.92, 0.02, 0.085, 0.065);
makeButton('hands3', '3H', 'dark', 0.775, 0.92, 0.02, 0.085, 0.065);
makeButton('deal', 'DEAL', 'gold', 0, 0.99, 0.2, 0.24, 0.08);
makeButton('pull', 'PULL BACK', 'red', -0.8, 0.93, 0.2, 0.22, 0.075); // floating over the side rail, clear of the side spots
makeButton('ride', 'LET IT RIDE', 'green', 0.8, 0.93, 0.2, 0.22, 0.075);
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
drawFeltMarks(game.handCount);
const sfx = new Sfx();
const hole: Record<string, CardView[]> = { left: [new CardView(), new CardView(), new CardView()], center: [new CardView(), new CardView(), new CardView()], right: [new CardView(), new CardView(), new CardView()] };
const communityViews = [new CardView(), new CardView()];
let manualSeat = false; // user picked a seat during a decision: don't auto-follow until the next decision

interface Tween { start: number; t: number; dur: number; delay: number; update: (k: number) => void; done?: () => void }
let tweens: Tween[] = [];
let busy = false;
function tween(dur: number, update: (k: number) => void, delay = 0, done?: () => void) { tweens.push({ start: performance.now() / 1000, t: 0, dur, delay, update, done }); }
const ease = (k: number) => 1 - Math.pow(1 - k, 3);

function save() { try { localStorage.setItem(SAVE_KEY, String(game.bankroll)); } catch { /* ignore */ } }



function clearTable() {
  for (const spot of SPOTS) {
    hole[spot].forEach((c) => { c.root.visible = false; c.lift = 0; });
    for (let i = 0; i < 3; i++) chipTarget[spot][i] = 0;
  }
  communityViews.forEach((c) => { c.root.visible = false; c.lift = 0; });
}

function holePose(L: SpotLayout, i: number) {
  const p = spotPoint(L, PLAYER_SLOTS[i].x, PLAYER_SLOTS[i].z);
  return { x: p.x, z: p.z, rot: L.rot, scale: L.scale };
}
function commPose(i: number) {
  const cs = game.handCount === 1 ? 1.1 : 0.95;
  return { x: COMM_SLOTS[i].x * cs, z: COMM_SLOTS[i].z, rot: 0, scale: cs };
}

function dealHand() {
  if (busy) return;
  if (game.phase === 'showdown') game.nextHand();
  if (!game.deal()) { refresh(); return; }
  sfx.chip();
  busy = true;
  save();
  clearTable();
  drawFeltMarks(game.handCount);
  let order = 0;
  const fly = (c: CardView, card: Card, pose: { x: number; z: number; rot: number; scale: number }, faceUp: boolean, last: boolean) => {
    c.setCard(card);
    c.setFaceUp(false);
    c.lift = 0;
    c.root.visible = true;
    c.root.position.copy(SHOE_POS);
    c.root.rotation.y = 0.4;
    c.root.scale.setScalar(pose.scale);
    const from = SHOE_POS.clone();
    const delay = order * 0.11;
    tween(0.36, (k) => {
      const e = ease(k);
      c.root.position.lerpVectors(from, new THREE.Vector3(pose.x, FELT_Y + 0.002, pose.z), e);
      c.root.position.y += Math.sin(e * Math.PI) * 0.08;
      c.root.rotation.y = 0.4 + (pose.rot - 0.4) * e;
    }, delay, () => sfx.card());
    if (faceUp) tween(0.28, (k) => { c.flip.rotation.z = Math.PI * (1 - ease(k)); }, delay + 0.38, () => { c.faceUp = true; if (last) sfx.flip(); });
    order++;
  };
  // deal left -> center -> right, 3 cards each, then the 2 shared community cards face down
  const total = game.spots.length * 3;
  let dealt = 0;
  for (const st of game.spots) {
    const L = layoutFor(st.spot);
    st.cards.forEach((card, i) => { dealt++; fly(hole[st.spot][i], card, holePose(L, i), true, dealt === total); });
    for (let i = 0; i < 3; i++) chipTarget[st.spot][i] = 1;
  }
  game.community.forEach((card, i) => fly(communityViews[i], card, commPose(i), false, false));
  tween(0.01, () => {}, order * 0.11 + 0.75, () => { busy = false; refresh(); followDecision(); });
  refresh();
}

function flipCommunity(idx: number, after: () => void) {
  const c = communityViews[idx];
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
  const spot = game.current?.spot;
  if (!spot) return;
  if (pull) game.pullBack(); else game.letItRide();
  const kind = game.decideKind;
  if (pull) { chipTarget[spot][idx] = 0; sfx.pull(); } else sfx.click();
  save();
  manualSeat = false;
  refresh();
  if (kind === 'flip1') {
    flipCommunity(0, () => { busy = false; refresh(); followDecision(); });
  } else if (kind === 'flip2') {
    flipCommunity(1, () => { busy = false; showResult(); });
  } else {
    followDecision();
  }
}

function showResult() {
  if (game.phase !== 'showdown') return;
  save();
  let anyWin = false, big = false;
  for (const st of game.spots) {
    const r = st.result;
    if (!r || r.hand.odds <= 0) continue;
    anyWin = true;
    if (r.hand.odds >= 11) big = true;
    const L = layoutFor(st.spot);
    for (const i of r.hand.winning) {
      const c = i < 3 ? hole[st.spot][i] : communityViews[i - 3];
      const base = c.root.scale.x;
      tween(0.35, (k) => { c.lift = ease(k) * 0.012; c.root.position.y = FELT_Y + 0.002 + c.lift; });
      void base; void L;
    }
  }
  if (anyWin) sfx.win(big); else sfx.lose();
  refresh();
  followDecision();
}

function nextHand() {
  if (busy || game.phase !== 'showdown') return;
  game.nextHand();
  clearTable();
  manualSeat = false;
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

function setHands(n: number) {
  if (busy) return;
  if (game.setHandCount(n)) { sfx.chip(); drawFeltMarks(game.handCount); refresh(); }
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
    case 'hands1': setHands(1); break;
    case 'hands2': setHands(2); break;
    case 'hands3': setHands(3); break;
    case 'mute': sfx.toggle(); refresh(); break;
  }
}


// ---------- HUD card tray (phone/desktop readability; hidden in VR) ----------
const SUIT_GLYPH: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
function pcHtml(key: string | null, win = false) {
  if (!key) return '<div class="pc back" data-card="back" aria-label="face-down card"></div>';
  const suit = key.slice(-1), rank = key.slice(0, -1);
  const red = suit === 'H' || suit === 'D';
  return '<div class="pc' + (red ? ' red' : '') + (win ? ' win' : '') + '" data-card="' + key + '"><b>' + rank + '</b><i>' + SUIT_GLYPH[suit] + '</i></div>';
}
let traySig = '';
function updateTray() {
  const tray = $('tray');
  const p = game.phase;
  const showIt = !busy && game.spots.length > 0 && (p === 'decision1' || p === 'decision2' || p === 'showdown');
  tray.hidden = !showIt;
  if (!showIt) { traySig = ''; positionTray(); return; }
  const comm = game.community.map((c, i) => (game.revealed[i] ? rankKey(c) : null));
  let html = '';
  if (p === 'showdown') {
    html = '<div class="traybox show"><div class="srow comm"><span class="sname">SHARED</span><div class="grp">' + comm.map((k) => pcHtml(k)).join('') + '</div></div>';
    for (const st of game.spots) {
      const r = st.result;
      const win = Boolean(r && r.hand.odds > 0);
      const winning = new Set(win && r ? r.hand.winning : []);
      const cards = st.cards.map((c, i) => pcHtml(rankKey(c), winning.has(i))).join('');
      const badge = win && r ? r.hand.name + ' +' + money(r.returned) : 'No win';
      html += '<div class="srow" data-spot="' + st.spot + '"><span class="sname">' + st.spot.toUpperCase() + '</span><div class="grp">' + cards + '</div><span class="badge ' + (win ? 'win' : 'lose') + '">' + badge + '</span></div>';
    }
    html += '</div>';
  } else {
    const cur = game.current ?? game.spots[0];
    const idx = game.spots.indexOf(cur);
    const label = game.spots.length > 1 ? cur.spot.toUpperCase() + '<small>HAND ' + (idx + 1) + '/' + game.spots.length + '</small>' : 'YOUR<small>CARDS</small>';
    html = '<div class="traybox"><div class="tlabel" data-spot="' + cur.spot + '">' + label + '</div><div class="grp">' + cur.cards.map((c) => pcHtml(rankKey(c))).join('') + '</div>' +
      '<div class="div"></div><div class="col"><div class="grp">' + comm.map((k) => pcHtml(k)).join('') + '</div><div class="clbl">SHARED</div></div></div>';
  }
  const sig = p + html;
  if (sig !== traySig) { traySig = sig; tray.innerHTML = html; }
  tray.classList.toggle('show', p === 'showdown');
  positionTray();
}
function positionTray() {
  const bottom = $('bottom').getBoundingClientRect();
  document.documentElement.style.setProperty('--tray-bottom', Math.round(innerHeight - bottom.top + 6) + 'px');
}
function rankKey(c: Card) { return rankShort(c.rank) + c.suit; }

// ---------- UI sync ----------
const banner = $('banner');
function refresh() {
  const p = game.phase;
  const betting = p === 'betting';
  const deciding = p === 'decision1' || p === 'decision2';
  const show = p === 'showdown';
  const rebuyNeeded = game.needsRebuy;
  const total = game.dealCost;

  $('bankroll').textContent = money(game.bankroll);
  $('stake').textContent = money(betting ? 0 : game.activeStake);
  let status = game.message;
  if (busy && p === 'decision1' && SPOTS.some((sp) => hole[sp][0].root.visible)) status = 'dealing…';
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
  for (const b of document.querySelectorAll<HTMLButtonElement>('#hands button')) {
    const n = Number(b.dataset.hands);
    b.classList.toggle('sel', n === game.handCount);
    b.disabled = !betting || busy;
    b.hidden = !betting;
  }
  ($('hands') as HTMLElement).hidden = !betting;

  // 3D buttons
  for (const b of buttons) {
    switch (b.action) {
      case 'unit5': case 'unit25': case 'unit100': {
        const u = Number(b.action.slice(4));
        refreshButton(b, '$' + u, true, betting && !busy, u === game.unit);
        break;
      }
      case 'mute': refreshButton(b, sfx.muted ? 'MUTED' : 'SOUND', true, true); break;
      case 'hands1': case 'hands2': case 'hands3': {
        const n = Number(b.action.slice(5));
        refreshButton(b, n + 'H', betting, !busy, n === game.handCount);
        break;
      }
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
  const multi = game.spots.length > 1;
  const cur = game.current;
  const handTag = multi && cur ? 'HAND ' + (game.activeIndex + 1) + '/' + game.spots.length + ' (' + cur.spot.toUpperCase() + '): ' : '';
  if (p === 'decision1') { head = handTag + (multi ? '' : 'YOUR 3 CARDS: ') + 'PULL BACK BET 1 OR LET IT RIDE'; detail = 'on table ' + money(game.activeStake) + '  ·  bankroll ' + money(game.bankroll); }
  if (p === 'decision2') { head = handTag + (multi ? '' : 'FIRST COMMUNITY CARD: ') + 'PULL BACK BET 2 OR LET IT RIDE'; detail = 'on table ' + money(game.activeStake) + '  ·  bankroll ' + money(game.bankroll); }
  if (show && !busy && game.spots.length) {
    if (!multi && game.spots[0].result) {
      head = game.spots[0].result.text.toUpperCase();
      highlight = game.spots[0].result.hand.name;
    } else {
      head = game.spots.map((st) => st.spot.toUpperCase() + ': ' + (st.result && st.result.hand.odds > 0 ? st.result.hand.name.toUpperCase() + ' +' + money(st.result.returned) : 'NO WIN')).join('  ·  ');
    }
    const net = game.roundNet;
    detail = 'paid ' + money(game.roundReturned) + '  ·  round net ' + (net >= 0 ? '+' : '−') + money(Math.abs(net)) + '  ·  bankroll ' + money(game.bankroll) + (rebuyNeeded ? '  ·  rebuy $1,000' : '');
  }
  if (rebuyNeeded && betting) { head = 'OUT OF CHIPS'; detail = 'press rebuy $1,000'; }
  else if (betting && !game.canDeal) { head = 'NOT ENOUGH CHIPS FOR ' + game.handCount + (game.handCount === 1 ? ' HAND' : ' HANDS'); detail = 'lower the bet, pick fewer hands, or reset $1,000'; }
  else if (betting) { detail = game.handCount + (game.handCount === 1 ? ' hand' : ' hands') + '  ·  ' + money(game.unit) + ' per circle  ·  deal ' + money(game.dealCost); }
  board.draw(head, detail, highlight);

  // banner (phone/desktop)
  if (show && game.result && !busy) {
    banner.hidden = true; // result is shown on the 3D board + status bar
    banner.textContent = game.result.text;
    banner.classList.toggle('lose', game.result.hand.odds === 0);
  } else banner.hidden = true;
  updateTray();
}

// ---------- pointer input (mouse / touch), phone + desktop ----------
// 1-finger / left-drag = look around (damped), 2-finger pinch / wheel = zoom.
// A press only counts as a tap on a 3D button if it moved < 10 px and never became a pinch.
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
const TAP_SLOP = 10; // px
const pointers = new Map<number, { x: number; y: number }>();
let gesture: { x: number; y: number; yaw: number; pitch: number; moved: boolean; multi: boolean } | null = null;
let pinch: { dist: number; zoom: number; fov: number } | null = null;

function pinchDist() {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function beginLook(p: { x: number; y: number }) {
  gesture = { x: p.x, y: p.y, yaw: yawT, pitch: pitchT, moved: gesture?.moved ?? false, multi: gesture?.multi ?? false };
}
function applyZoom(delta: number) {
  if (viewMode === 'sit') zoomT = clamp(zoomT + delta, ZOOM_MIN, ZOOM_MAX);
  else fovT = clamp(fovT + delta * 22, baseFov() * 0.62, baseFov() * 1.2);
}

canvas.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  if (renderer.xr.isPresenting) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  if (pointers.size === 1) {
    gesture = { x: e.clientX, y: e.clientY, yaw: yawT, pitch: pitchT, moved: false, multi: false };
    pinch = null;
  } else if (pointers.size === 2) {
    if (gesture) gesture.multi = true;
    pinch = { dist: pinchDist(), zoom: zoomT, fov: fovT };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (renderer.xr.isPresenting) return;
  const p = pointers.get(e.pointerId);
  if (!p) {
    if (e.pointerType === 'mouse') {
      const b = pickButton(e.clientX, e.clientY);
      if (b !== hoverBtn) { hoverBtn = b; canvas.style.cursor = b ? 'pointer' : 'grab'; refresh(); }
    }
    return;
  }
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size >= 2 && pinch) {
    const d = pinchDist();
    if (viewMode === 'sit') zoomT = clamp(pinch.zoom + (pinch.dist - d) * 0.004, ZOOM_MIN, ZOOM_MAX);
    else fovT = clamp(pinch.fov * (pinch.dist / Math.max(1, d)), baseFov() * 0.62, baseFov() * 1.2);
    return;
  }
  if (!gesture || pointers.size !== 1) return;
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(dx, dy) > TAP_SLOP) gesture.moved = true;
  if (gesture.moved && !gesture.multi && !camTween) {
    const sens = 0.0042 * (fov / baseFov());
    const yawLimit = viewMode === 'walk' ? Math.PI : 1.35;
    let ny = gesture.yaw + dx * sens;
    if (viewMode === 'sit') {
      const base = seatAngles(seat).yaw;
      ny = base + clamp(wrapPi(ny - base), -yawLimit, yawLimit);
    }
    yawT = ny;
    const [lo, hi] = viewMode === 'walk' ? [-1.2, 0.55] : [-1.15, 0.2];
    pitchT = clamp(gesture.pitch - dy * sens * 0.8, lo, hi);
  }
});
function endPointer(e: PointerEvent, cancelled: boolean) {
  if (!pointers.has(e.pointerId)) return;
  const wasSingle = pointers.size === 1;
  pointers.delete(e.pointerId);
  if (wasSingle) {
    if (!cancelled && gesture && !gesture.moved && !gesture.multi && !renderer.xr.isPresenting) {
      const b = pickButton(e.clientX, e.clientY);
      if (b) act(b.action);
    }
    gesture = null;
    pinch = null;
  } else if (pointers.size === 1) {
    // one finger lifted after a pinch: keep looking from the remaining finger, never a tap
    pinch = null;
    const rest = [...pointers.values()][0];
    if (gesture) gesture.multi = true;
    beginLook(rest);
    if (gesture) gesture.multi = true;
  }
}
canvas.addEventListener('pointerup', (e) => endPointer(e, false));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
canvas.addEventListener('wheel', (e) => {
  if (renderer.xr.isPresenting) return;
  e.preventDefault();
  applyZoom(Math.sign(e.deltaY) * Math.min(0.12, Math.abs(e.deltaY) * 0.0012));
}, { passive: false });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- seat / stand / walk HUD ----------
for (const b of document.querySelectorAll<HTMLButtonElement>('#viewbar [data-seat]')) {
  b.addEventListener('click', () => { sfx.unlock(); manualSeat = true; sitAt(b.dataset.seat as SeatId); });
}
$('stand').addEventListener('click', () => { sfx.unlock(); standUp(); });
$('sit').addEventListener('click', () => { sfx.unlock(); sitAt(seat); });

// on-screen thumbstick (touch or mouse)
const stickEl = $('stick'), knobEl = $('knob');
let stickId: number | null = null;
function moveKnob(e: PointerEvent) {
  const r = stickEl.getBoundingClientRect();
  const max = r.width * 0.34;
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
  knobEl.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  const mag = Math.min(1, len / max);
  const dead = 0.12;
  const scaled = mag < dead ? 0 : (mag - dead) / (1 - dead);
  stick.x = len ? (dx / len) * scaled : 0;
  stick.y = len ? -(dy / len) * scaled : 0;
}
function releaseStick() {
  stickId = null;
  stick.x = stick.y = 0;
  knobEl.style.transform = '';
}
stickEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  stickId = e.pointerId;
  try { stickEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  moveKnob(e);
});
stickEl.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveKnob(e); });
stickEl.addEventListener('pointerup', (e) => { if (e.pointerId === stickId) releaseStick(); });
stickEl.addEventListener('pointercancel', (e) => { if (e.pointerId === stickId) releaseStick(); });

const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
addEventListener('keydown', (e) => {
  if (viewMode !== 'walk' || renderer.xr.isPresenting) return;
  const k = e.key.toLowerCase();
  if (!MOVE_KEYS.includes(k)) return;
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
  e.preventDefault();
  keys.add(k);
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { keys.clear(); releaseStick(); });

// ---------- HUD ----------
$('deal').addEventListener('click', () => act('deal'));
$('pull').addEventListener('click', () => act('pull'));
$('ride').addEventListener('click', () => act('ride'));
$('next').addEventListener('click', () => act('next'));
$('rebuy').addEventListener('click', () => act('rebuy'));
$('reset').addEventListener('click', () => { sfx.unlock(); resetBankroll(); });
$('mute').addEventListener('click', () => act('mute'));
for (const b of document.querySelectorAll<HTMLButtonElement>('#chips .chip')) b.addEventListener('click', () => setUnit(Number(b.dataset.unit)));
for (const b of document.querySelectorAll<HTMLButtonElement>('#hands button')) b.addEventListener('click', () => { sfx.unlock(); setHands(Number(b.dataset.hands)); });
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
  camTween = null; keys.clear(); releaseStick();
  $('stick').hidden = true;
  rig.position.set(0, 0, 0.62); // seated player just behind the straight edge
  rig.rotation.set(0, 0, 0);
  camera.rotation.set(0, 0, 0);
});
renderer.xr.addEventListener('sessionend', () => {
  document.body.classList.remove('xr');
  placeCamera();
  updateViewHud();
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
  for (const spot of SPOTS) for (let i = 0; i < 3; i++) {
    const t = chipTarget[spot][i];
    chipAnim[spot][i] += (t - chipAnim[spot][i]) * Math.min(1, dt * 8);
    if (Math.abs(t - chipAnim[spot][i]) < 0.002) chipAnim[spot][i] = t;
  }
  updateChips();
  updateSpotMarkers();
  updateView(dt);
  if (renderer.xr.isPresenting) updateXrPointers();
  renderer.render(scene, camera);
});

// ---------- boot ----------
loadModels().then(() => {
  refresh();
  $('loading').hidden = true;
  (window as any).__LIR__ = {
    state: () => ({ ...game.snapshot(), busy, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, models: { ...modelsLoaded }, muted: sfx.muted, chipsVisible: chipMesh.count }),
    rig: (cardsN: string[]) => { game.rigged = cardsN.map(parseCard); },
    act,
    reset: resetBankroll,
    buttons: () => buttons.filter((b) => b.mesh.visible).map((b) => {
      const v = b.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
      return { action: b.action, enabled: b.enabled, x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
    }),
    xrPresenting: () => renderer.xr.isPresenting,
    view: () => ({ mode: viewMode, seat, moving: Boolean(camTween), x: curPos.x, y: curPos.y, z: curPos.z, yaw, pitch, zoom, fov,
      stickVisible: !($('stick') as HTMLElement).hidden, viewbarVisible: getComputedStyle($('viewbar')).display !== 'none' }),
  };
}).catch((e) => {
  console.error('failed to load models', e);
  $('loading').textContent = 'could not load the table: ' + (e?.message ?? e);
});
