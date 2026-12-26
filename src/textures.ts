// Procedural crisp canvas textures: playing cards (atlas), card back, felt markings, boards, buttons.
import * as THREE from 'three';
import { SUITS, rankShort, type Card, type Suit } from './rules';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, ctx: c.getContext('2d')! };
}
function tex(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const SUIT_COLOR: Record<Suit, string> = { S: '#111318', C: '#111318', H: '#c8102e', D: '#c8102e' };

// draw a suit pip centered at (x, y), size s
export function pip(ctx: CanvasRenderingContext2D, suit: Suit, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = SUIT_COLOR[suit];
  ctx.beginPath();
  if (suit === 'D') {
    ctx.moveTo(0, -s * 0.55); ctx.lineTo(s * 0.42, 0); ctx.lineTo(0, s * 0.55); ctx.lineTo(-s * 0.42, 0); ctx.closePath();
  } else if (suit === 'H') {
    ctx.moveTo(0, s * 0.5);
    ctx.bezierCurveTo(-s * 0.62, s * 0.05, -s * 0.5, -s * 0.5, 0, -s * 0.18);
    ctx.bezierCurveTo(s * 0.5, -s * 0.5, s * 0.62, s * 0.05, 0, s * 0.5);
  } else if (suit === 'S') {
    ctx.moveTo(0, -s * 0.52);
    ctx.bezierCurveTo(s * 0.62, s * 0.0, s * 0.5, s * 0.42, 0, s * 0.16);
    ctx.bezierCurveTo(-s * 0.5, s * 0.42, -s * 0.62, s * 0.0, 0, -s * 0.52);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.2, s * 0.52); ctx.quadraticCurveTo(0, s * 0.3, 0, s * 0.05);
    ctx.quadraticCurveTo(0, s * 0.3, s * 0.2, s * 0.52); ctx.closePath();
  } else {
    const r = s * 0.2;
    ctx.arc(0, -s * 0.26, r, 0, Math.PI * 2);
    ctx.moveTo(-s * 0.24 + r, s * 0.08); ctx.arc(-s * 0.24, s * 0.08, r, 0, Math.PI * 2);
    ctx.moveTo(s * 0.24 + r, s * 0.08); ctx.arc(s * 0.24, s * 0.08, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.16, s * 0.52); ctx.quadraticCurveTo(0, s * 0.3, 0, s * 0.02);
    ctx.quadraticCurveTo(0, s * 0.3, s * 0.16, s * 0.52); ctx.closePath();
  }
  ctx.fill();
  ctx.restore();
}

const CW = 256, CH = 360;
// pip layouts in card-local fractions (x 0..1, y 0..1); negative = upside-down pip
const LAYOUT: Record<number, [number, number][]> = {
  2: [[0.5, 0.24], [0.5, -0.76]],
  3: [[0.5, 0.24], [0.5, 0.5], [0.5, -0.76]],
  4: [[0.34, 0.24], [0.66, 0.24], [0.34, -0.76], [0.66, -0.76]],
  5: [[0.34, 0.24], [0.66, 0.24], [0.5, 0.5], [0.34, -0.76], [0.66, -0.76]],
  6: [[0.34, 0.24], [0.66, 0.24], [0.34, 0.5], [0.66, 0.5], [0.34, -0.76], [0.66, -0.76]],
  7: [[0.34, 0.24], [0.66, 0.24], [0.5, 0.37], [0.34, 0.5], [0.66, 0.5], [0.34, -0.76], [0.66, -0.76]],
  8: [[0.34, 0.24], [0.66, 0.24], [0.5, 0.37], [0.34, 0.5], [0.66, 0.5], [0.5, -0.63], [0.34, -0.76], [0.66, -0.76]],
  9: [[0.34, 0.22], [0.66, 0.22], [0.34, 0.41], [0.66, 0.41], [0.5, 0.5], [0.34, -0.59], [0.66, -0.59], [0.34, -0.78], [0.66, -0.78]],
  10: [[0.34, 0.22], [0.66, 0.22], [0.5, 0.315], [0.34, 0.41], [0.66, 0.41], [0.34, -0.59], [0.66, -0.59], [0.5, -0.685], [0.34, -0.78], [0.66, -0.78]],
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawFace(ctx: CanvasRenderingContext2D, rank: number, suit: Suit) {
  ctx.fillStyle = '#fbfaf6';
  roundRect(ctx, 3, 3, CW - 6, CH - 6, 18); ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#1b1d22';
  roundRect(ctx, 3, 3, CW - 6, CH - 6, 18); ctx.stroke();
  const label = rankShort(rank);
  const col = SUIT_COLOR[suit];
  const corner = (flip: boolean) => {
    ctx.save();
    if (flip) { ctx.translate(CW, CH); ctx.rotate(Math.PI); }
    ctx.fillStyle = col;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + (label === '10' ? 54 : 64) + 'px Arial, Helvetica, sans-serif';
    ctx.fillText(label, 40, 52);
    pip(ctx, suit, 40, 108, 40);
    ctx.restore();
  };
  corner(false); corner(true);
  if (rank >= 11) {
    // face cards: big letter inside a gold-lined panel
    ctx.strokeStyle = '#b8923f'; ctx.lineWidth = 4;
    roundRect(ctx, 74, 70, CW - 148, CH - 140, 10); ctx.stroke();
    ctx.fillStyle = col;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 120px Georgia, "Times New Roman", serif';
    ctx.fillText(label, CW / 2, CH / 2 - 22);
    pip(ctx, suit, CW / 2, CH / 2 + 70, 64);
  } else if (rank === 14) {
    pip(ctx, suit, CW / 2, CH / 2, 150);
  } else {
    for (const [fx, fy] of LAYOUT[rank]) {
      const up = fy > 0;
      ctx.save();
      ctx.translate(fx * CW, (up ? fy : -fy) * CH);
      if (!up) ctx.rotate(Math.PI);
      pip(ctx, suit, 0, 0, 58);
      ctx.restore();
    }
  }
}

export interface CardAtlas { texture: THREE.CanvasTexture; uv(card: Card): [number, number] }
// 13 columns (ranks 2..A) x 4 rows (suits)
export function cardAtlas(): CardAtlas {
  const { c, ctx } = canvas(CW * 13, CH * 4);
  SUITS.forEach((suit, row) => {
    for (let i = 0; i < 13; i++) {
      ctx.save();
      ctx.translate(i * CW, row * CH);
      drawFace(ctx, i + 2, suit);
      ctx.restore();
    }
  });
  const texture = tex(c);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return { texture, uv: (card) => [(card.rank - 2) / 13, (3 - SUITS.indexOf(card.suit)) / 4] };
}

export function cardBackTexture(): THREE.CanvasTexture {
  const { c, ctx } = canvas(CW, CH);
  ctx.fillStyle = '#fbfaf6';
  roundRect(ctx, 3, 3, CW - 6, CH - 6, 18); ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#1b1d22';
  roundRect(ctx, 3, 3, CW - 6, CH - 6, 18); ctx.stroke();
  roundRect(ctx, 16, 16, CW - 32, CH - 32, 12); ctx.fillStyle = '#6e1420'; ctx.fill();
  ctx.save();
  roundRect(ctx, 16, 16, CW - 32, CH - 32, 12); ctx.clip();
  ctx.strokeStyle = 'rgba(232, 196, 120, 0.55)'; ctx.lineWidth = 2;
  for (let i = -CH; i < CW + CH; i += 18) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + CH, CH); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i, CH); ctx.lineTo(i + CH, 0); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#e8c478'; ctx.lineWidth = 3;
  roundRect(ctx, 24, 24, CW - 48, CH - 48, 8); ctx.stroke();
  ctx.fillStyle = '#f3dca0';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 30px Georgia, serif';
  ctx.fillText('MESA', CW / 2, CH / 2 - 18);
  ctx.fillText('NIGHTS', CW / 2, CH / 2 + 18);
  return tex(c);
}

// Felt markings. The plane covers x -0.9..0.9, z -0.46..0.46 (world), canvas 1800x920.
export const FELT = { x0: -0.9, x1: 0.9, z0: -0.46, z1: 0.46, w: 1800, h: 920 };
export function feltToCanvas(x: number, z: number): [number, number] {
  return [((x - FELT.x0) / (FELT.x1 - FELT.x0)) * FELT.w, ((z - FELT.z0) / (FELT.z1 - FELT.z0)) * FELT.h];
}
export function feltTexture(circles: { x: number; z: number; label: string }[], cardSpots: { x: number; z: number; w: number; h: number; label?: string }[]): THREE.CanvasTexture {
  const { c, ctx } = canvas(FELT.w, FELT.h);
  ctx.clearRect(0, 0, FELT.w, FELT.h);
  const gold = 'rgba(240, 214, 140, 0.92)';
  const cream = 'rgba(255, 248, 226, 0.95)';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  // title arc text near the dealer side
  const [cx, cy] = feltToCanvas(0, -0.13);
  ctx.fillStyle = gold;
  ctx.font = 'bold 54px Georgia, serif';
  ctx.fillText('L E T   I T   R I D E', cx, feltToCanvas(0, -0.135)[1]);
  ctx.font = 'bold 26px Arial, sans-serif';
  ctx.fillStyle = cream;
  ctx.fillText('PAIR OF 10s OR BETTER PAYS 1 TO 1  ·  PLAY CHIPS ONLY', cx, feltToCanvas(0, -0.085)[1]);
  void cy;

  for (const s of cardSpots) {
    const [x, y] = feltToCanvas(s.x - s.w / 2, s.z - s.h / 2);
    const [x2, y2] = feltToCanvas(s.x + s.w / 2, s.z + s.h / 2);
    ctx.strokeStyle = 'rgba(240, 214, 140, 0.55)'; ctx.lineWidth = 3;
    roundRect(ctx, x, y, x2 - x, y2 - y, 10); ctx.stroke();
  }
  for (const b of circles) {
    const [x, y] = feltToCanvas(b.x, b.z);
    const r = 0.058 / (FELT.x1 - FELT.x0) * FELT.w;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = gold; ctx.lineWidth = 6; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, r * 0.78, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(240, 214, 140, 0.45)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = cream;
    ctx.font = 'bold 58px Georgia, serif';
    ctx.fillText(b.label, x, y + 2);
  }
  // labels under circles
  const labels = ['BET 1', 'BET 2', 'BET $'];
  circles.forEach((b, i) => {
    const [x, y] = feltToCanvas(b.x, b.z + 0.078);
    ctx.fillStyle = gold;
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText(labels[i % 3], x, y);
  });
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Paytable + status board (redrawn when the status changes).
export class Board {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  constructor() {
    const { c, ctx } = canvas(1280, 800);
    this.canvas = c; this.ctx = ctx;
    this.texture = tex(c);
  }
  draw(status: string, detail: string, highlight: string | null) {
    const ctx = this.ctx, W = 1280, H = 800;
    ctx.fillStyle = '#0d1a14'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#d8b25e'; ctx.lineWidth = 14; ctx.strokeRect(12, 12, W - 24, H - 24);
    ctx.strokeStyle = '#7a5a24'; ctx.lineWidth = 3; ctx.strokeRect(30, 30, W - 60, H - 60);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f3d58a';
    ctx.font = 'bold 76px Georgia, serif';
    ctx.fillText('LET IT RIDE', W / 2, 92);
    ctx.fillStyle = '#e9e2cf';
    ctx.font = '30px Arial, sans-serif';
    ctx.fillText('MESA NIGHTS LOUNGE  ·  PLAY CHIPS ONLY', W / 2, 150);

    const rows: [string, string][] = [
      ['Royal Flush', '1000 : 1'], ['Straight Flush', '200 : 1'], ['Four of a Kind', '50 : 1'],
      ['Full House', '11 : 1'], ['Flush', '8 : 1'], ['Straight', '5 : 1'],
      ['Three of a Kind', '3 : 1'], ['Two Pair', '2 : 1'], ['Pair of 10s or Better', '1 : 1'],
    ];
    ctx.font = 'bold 40px Arial, sans-serif';
    rows.forEach(([n, o], i) => {
      const y = 212 + i * 50;
      const hit = highlight && (highlight === n || highlight.startsWith(n) || (n === 'Pair of 10s or Better' && /^Pair of (10s|Jacks|Queens|Kings|Aces)$/.test(highlight)) || (n === 'Straight Flush' && highlight.startsWith('Straight Flush')));
      if (hit) { ctx.fillStyle = 'rgba(216, 178, 94, 0.32)'; ctx.fillRect(70, y - 24, W - 140, 48); }
      ctx.textAlign = 'left'; ctx.fillStyle = hit ? '#fff4cf' : '#f4efe2';
      ctx.fillText(n, 100, y);
      ctx.textAlign = 'right'; ctx.fillStyle = hit ? '#fff4cf' : '#f3d58a';
      ctx.fillText(o, W - 100, y);
    });
    ctx.fillStyle = '#0a120e'; ctx.fillRect(44, 668, W - 88, 96);
    ctx.strokeStyle = '#d8b25e'; ctx.lineWidth = 3; ctx.strokeRect(44, 668, W - 88, 96);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px Arial, sans-serif';
    fitText(ctx, status, W / 2, detail ? 700 : 716, W - 120);
    if (detail) {
      ctx.fillStyle = '#f3d58a';
      ctx.font = 'bold 32px Arial, sans-serif';
      fitText(ctx, detail, W / 2, 742, W - 120);
    }
    this.texture.needsUpdate = true;
  }
}

function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number) {
  let size = parseInt(ctx.font.match(/(\d+)px/)![1], 10);
  while (ctx.measureText(text).width > maxW && size > 18) { size -= 2; ctx.font = ctx.font.replace(/\d+px/, size + 'px'); }
  ctx.fillText(text, x, y);
}

export type ButtonStyle = 'gold' | 'green' | 'red' | 'dark' | 'chip';
export function buttonTexture(label: string, style: ButtonStyle, active = false): THREE.CanvasTexture {
  const { c, ctx } = canvas(512, 192);
  const fills: Record<ButtonStyle, [string, string]> = {
    gold: ['#f0c860', '#b8862c'], green: ['#2fbf6a', '#15703a'], red: ['#e0504a', '#8c1f1c'],
    dark: ['#2c3140', '#14171f'], chip: ['#f4f1ea', '#cfc8b8'],
  };
  const [a, b] = fills[style];
  const g = ctx.createLinearGradient(0, 0, 0, 192);
  g.addColorStop(0, a); g.addColorStop(1, b);
  ctx.fillStyle = active ? '#ffe28a' : g;
  roundRect(ctx, 6, 6, 500, 180, 40); ctx.fill();
  ctx.lineWidth = active ? 14 : 8;
  ctx.strokeStyle = active ? '#ffffff' : style === 'chip' ? '#8a1c1c' : '#f8e7b0';
  roundRect(ctx, 6, 6, 500, 180, 40); ctx.stroke();
  ctx.fillStyle = active ? '#1a1206' : style === 'gold' || style === 'chip' ? '#1a1206' : '#ffffff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 84px Arial, sans-serif';
  fitText(ctx, label, 256, 100, 450);
  return tex(c);
}

// soft round contact shadow
export function shadowTexture(): THREE.CanvasTexture {
  const { c, ctx } = canvas(256, 256);
  const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 126);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  const t = tex(c, false);
  return t;
}

// dark honed stone floor
export function stoneTexture(): THREE.CanvasTexture {
  const { c, ctx } = canvas(512, 512);
  let seed = 11;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  ctx.fillStyle = '#8a8680'; ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 240; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 12 + rnd() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rnd() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    const p = i * 128 + 0.5;
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(512, p); ctx.stroke();
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
}

// warm lounge environment: amber overhead pendant softbox + cool desert-night fill
export function loungeEnvironment(): THREE.Scene {
  const env = new THREE.Scene();
  const shell = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.10, 0.08, 0.07), side: THREE.BackSide }));
  env.add(shell);
  const panel = (w: number, h: number, color: [number, number, number], intensity: number, pos: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(...color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel(5, 5, [1.0, 0.78, 0.48], 9, [0, 4.9, 0]);          // warm amber pendant over the table
  panel(3, 3, [1.0, 0.86, 0.62], 4, [0, 4.6, 2.5]);
  panel(16, 3, [0.45, 0.58, 1.0], 1.6, [0, 1.5, -9.8]);     // cool desert-night room fill
  panel(16, 3, [0.45, 0.58, 1.0], 1.2, [-9.8, 1.5, 0]);
  panel(16, 3, [1.0, 0.8, 0.55], 1.0, [9.8, 1.5, 0]);       // warm wall bounce
  panel(16, 3, [1.0, 0.72, 0.45], 0.8, [0, 1.2, 9.8]);
  return env;
}
