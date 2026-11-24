/**
 * Engine v2 — candidate (lives in the lab until Tapps signs off).
 *
 * Everything here comes from the spike findings:
 *
 *  • Variety comes from COLOR RANGE, not new shapes. Board shapes are the
 *    ones Tapps picked, weighted by how often he picked them
 *    (engine 22 · corners 20 · angled 14 · warped 9 · ribbon 4).
 *  • Colors run more vivid than today (his picks: ~0.12 mean chroma vs 0.078),
 *    picked relative to EACH HUE's own limit, because yellows and cyans can go
 *    far brighter than blues and purples.
 *  • Difficulty is set by one thing: the average step between neighbors.
 *    The board is stretched or squeezed around its own average to hit it,
 *    so a long 14×20 board can't end up as a whisper along one axis.
 *  • Eye-adjusted steps: light and muted (grayish) tiles need bigger real
 *    steps than the math says (from the circle-game marks, 63% → 73%).
 *    Every neighbor counts, including the angled ones on hex boards.
 *  • Lightness floor 0.36: dark corners were where colors "jumped".
 *  • Colors the screen can't show are handled by the SMOOTH DIAL
 *    (fit → soft → clip, painted from a few control points so no single tile
 *    can break away), and the dial never clips in dark areas.
 *  • Generate and test: a board that still has weak spots gets more
 *    contrast, then a fresh roll. Never per-tile repairs.
 */

import {
  Rng,
  hashSeed,
  deltaP,
  inGamut,
  generateField,
  endlessParams,
  stepFor,
  CHAPTER_MOODS,
  type Lab,
} from "../../src/engine";
import { labToRgb, rgbToLab } from "../../src/engine/color";

export type V2Subtlety = "gentle" | "subtle" | "ethereal";

export interface V2Layout {
  cells: Array<{ x: number; y: number; u: number; v: number }>;
  adj: Array<[number, number]>;
}

export interface V2Result {
  labs: Lab[];
  /** Before gamut handling (for the lab's "off-screen" count). */
  raw: Lab[];
  /** Dial per tile: 0 fit · 1 soft · 2 clip. */
  dial: number[];
  shape: V2Shape;
  attempts: number;
  /** Tiles the eye-adjusted check still calls hard to tell apart. */
  eyeWeak: number;
  creased: number;
  targetStep: number;
}

export type V2Shape = "engine" | "corners" | "angled" | "warped" | "ribbon";

// ============================================================ tuning (all in one place)

export const V2 = {
  /** How often each board shape is rolled (from Tapps's 76 picks). */
  shapeWeights: { engine: 22, corners: 20, angled: 14, warped: 9, ribbon: 4 } as Record<V2Shape, number>,
  /** Picked colors sit at this fraction of their hue's most vivid possible. */
  intensity: [0.75, 0.95] as [number, number],
  /** Extra vividness for engine-shaped boards (today's moods run soft). */
  engineBoost: [1.2, 1.45] as [number, number],
  /** Average neighbor step = today's step for the size × this (his picks ran ~1.3×). */
  stepScale: 1.3,
  stepMin: 0.034,
  /** Lightness band every tile must sit in. Floor fixes the dark-corner jumps. */
  light: [0.36, 0.95] as [number, number],
  /** Eye-adjusted "hard to tell apart" cutoff (fit to the circle-game marks). */
  eyeCutoff: 0.012,
  /** A board passes with at most this share of eye-weak tiles… */
  maxEyeWeak: 0.03,
  /** …and at most this share of creased tiles. */
  maxCreased: 0.03,
  /** Contrast bumps before giving up on a roll, and rolls before settling. */
  bumps: 3,
  bump: 1.15,
  rolls: 10,
};

// ============================================================ color helpers

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lch = (l: number, c: number, hDeg: number): Lab => ({
  l,
  a: c * Math.cos((hDeg * Math.PI) / 180),
  b: c * Math.sin((hDeg * Math.PI) / 180),
});
const chroma = (c: Lab) => Math.hypot(c.a, c.b);
const mix = (a: Lab, b: Lab, t: number): Lab => ({
  l: a.l + (b.l - a.l) * t,
  a: a.a + (b.a - a.a) * t,
  b: a.b + (b.b - a.b) * t,
});
const mixN = (cs: Lab[], ws: number[]): Lab => {
  let s = 0;
  const o = { l: 0, a: 0, b: 0 };
  cs.forEach((c, i) => {
    o.l += c.l * ws[i];
    o.a += c.a * ws[i];
    o.b += c.b * ws[i];
    s += ws[i];
  });
  return { l: o.l / s, a: o.a / s, b: o.b / s };
};

function maxChroma(l: number, hRad: number): number {
  let lo = 0;
  let hi = 0.45;
  for (let i = 0; i < 16; i++) {
    const m = (lo + hi) / 2;
    if (inGamut({ l, a: m * Math.cos(hRad), b: m * Math.sin(hRad) }, 0)) lo = m;
    else hi = m;
  }
  return lo;
}

/** Eye-adjusted step: light and muted pairs count as closer than ΔE_OK2 says. */
export function eyeStep(x: Lab, y: Lab): number {
  const L = (x.l + y.l) / 2;
  const C = (chroma(x) + chroma(y)) / 2;
  const light = 1 - (0.6 * Math.max(0, L - 0.7)) / 0.3;
  const muted = 0.45 + 0.55 * Math.min(1, C / 0.12);
  return deltaP(x, y) * light * muted;
}

// ============================================================ palettes

const SCHEMES = ["tetrad", "complement", "triad", "split", "analogous", "duotone", "wild"] as const;

/** Colors "around the ring" (TL → TR → BR → BL for corners). */
function pickColors(rng: Rng, n: number): Lab[] {
  const s = rng.pick(SCHEMES);
  const base = rng.range(0, 360);
  const dir = rng.bool() ? 1 : -1;
  const hues = Array.from({ length: n }, (_, i) => {
    switch (s) {
      case "tetrad": return base + dir * (360 / n) * i + rng.range(-18, 18);
      case "complement": return base + (i % 2) * 180 + rng.range(-25, 25);
      case "triad": return base + dir * 120 * (i % 3) + rng.range(-15, 15);
      case "split": return base + [0, 150, 210, 30][i % 4] * dir + rng.range(-10, 10);
      case "analogous": return base + dir * rng.range(22, 40) * i;
      case "duotone": return base + (i % 2 ? rng.range(50, 140) * dir : rng.range(-10, 10));
      default: return rng.range(0, 360);
    }
  });
  // A real light/dark story, but never dark enough to "jump".
  const pattern = rng.int(3);
  return hues.map((h, i) => {
    const l =
      pattern === 0 ? rng.range(0.5, 0.88)
      : pattern === 1 ? (i === 0 ? rng.range(0.82, 0.92) : i === 2 ? rng.range(0.46, 0.56) : rng.range(0.6, 0.78))
      : rng.range(0.62, 0.82);
    const hh = ((h % 360) + 360) % 360;
    return lch(l, maxChroma(l, (hh * Math.PI) / 180) * rng.range(V2.intensity[0], V2.intensity[1]), hh);
  });
}

// ============================================================ board shapes

type Sampler = (u: number, v: number) => Lab;

function cornerSampler([tl, tr, br, bl]: Lab[]): Sampler {
  return (u, v) => mixN([tl, tr, bl, br], [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v]);
}

function makeSampler(shape: V2Shape, rng: Rng, cols: number, rows: number, subtlety: V2Subtlety): Sampler {
  switch (shape) {
    case "engine": {
      const p = endlessParams(cols, rows, subtlety, rng.int(CHAPTER_MOODS.length));
      const f = generateField(rng, { cols: p.cols, rows: p.rows, step: p.step, twist: p.twist, mood: p.mood });
      const boost = rng.range(V2.engineBoost[0], V2.engineBoost[1]);
      const labs = f.labs.map((c) => ({ l: c.l, a: c.a * boost, b: c.b * boost }));
      const C = p.cols;
      const R = p.rows;
      return (u, v) => {
        const fx = clamp(u, 0, 1) * (C - 1);
        const fy = clamp(v, 0, 1) * (R - 1);
        const x0 = Math.min(C - 2, Math.floor(fx));
        const y0 = Math.min(R - 2, Math.floor(fy));
        const tx = fx - x0;
        const ty = fy - y0;
        const at = (x: number, y: number) => labs[y * C + x];
        return mixN(
          [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)],
          [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty],
        );
      };
    }
    case "corners":
      return cornerSampler(pickColors(rng, 4));
    case "warped": {
      const base = cornerSampler(pickColors(rng, 4));
      const amp = rng.range(0.06, 0.12);
      const f = rng.range(0.5, 1.0);
      const p1 = rng.range(0, TAU);
      const p2 = rng.range(0, TAU);
      // The bend fades to zero at the board's edges (u(1-u)), so nothing is
      // pushed off the board and squashed flat there.
      return (u, v) =>
        base(
          u + amp * 4 * u * (1 - u) * Math.sin(TAU * f * v + p1),
          v + amp * 4 * v * (1 - v) * Math.sin(TAU * f * u + p2),
        );
    }
    case "angled": {
      const [a, b] = pickColors(rng, 2);
      const th = rng.range(0, TAU);
      const dx = Math.cos(th);
      const dy = Math.sin(th);
      const reach = Math.abs(dx) + Math.abs(dy);
      const lightSpan = rng.range(0.18, 0.36) * (rng.bool() ? 1 : -1);
      return (u, v) => {
        const p = ((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5;
        const q = ((u - 0.5) * -dy + (v - 0.5) * dx) / reach;
        const c = mix(a, b, p);
        return { ...c, l: c.l + q * lightSpan };
      };
    }
    case "ribbon": {
      const n = 3 + rng.int(2);
      const stops = pickColors(rng, n);
      const across = rng.bool();
      const lightSpan = rng.range(0.15, 0.3) * (rng.bool() ? 1 : -1);
      const binom = (k: number) => {
        let r = 1;
        for (let i = 1; i <= k; i++) r = (r * (n - i)) / i;
        return r;
      };
      return (u, v) => {
        const p = across ? u : v;
        const q = across ? v : u;
        const c = mixN(stops, stops.map((_, k) => binom(k) * p ** k * (1 - p) ** (n - 1 - k)));
        return { ...c, l: c.l + (q - 0.5) * lightSpan };
      };
    }
  }
}

// ============================================================ geometry helpers

/** Straight runs of three touching tiles (i–j–k), for the crease check. */
const tripleCache = new WeakMap<V2Layout, Array<[number, number, number]>>();
function triples(L: V2Layout): Array<[number, number, number]> {
  const hit = tripleCache.get(L);
  if (hit) return hit;
  const nb: number[][] = L.cells.map(() => []);
  for (const [i, j] of L.adj) {
    nb[i].push(j);
    nb[j].push(i);
  }
  const out: Array<[number, number, number]> = [];
  const c = L.cells;
  for (let j = 0; j < c.length; j++)
    for (const i of nb[j])
      for (const k of nb[j])
        if (i < k && Math.hypot(2 * c[j].x - c[i].x - c[k].x, 2 * c[j].y - c[i].y - c[k].y) < 1e-3)
          out.push([i, j, k]);
  tripleCache.set(L, out);
  return out;
}

function meanStep(labs: Lab[], L: V2Layout): number {
  let s = 0;
  for (const [i, j] of L.adj) s += deltaP(labs[i], labs[j]);
  return s / Math.max(1, L.adj.length);
}

/** Stretch/squeeze around the board's own average, then keep lightness in band. */
function shapeToStep(raw: Lab[], L: V2Layout, target: number): Lab[] {
  let pts = raw;
  for (let pass = 0; pass < 3; pass++) {
    const m = pts.reduce((s, c) => ({ l: s.l + c.l, a: s.a + c.a, b: s.b + c.b }), { l: 0, a: 0, b: 0 });
    m.l /= pts.length;
    m.a /= pts.length;
    m.b /= pts.length;
    const k = target / Math.max(1e-6, meanStep(pts, L));
    pts = pts.map((c) => ({ l: m.l + (c.l - m.l) * k, a: m.a + (c.a - m.a) * k, b: m.b + (c.b - m.b) * k }));
    // Lightness band: slide, then squeeze only if it still doesn't fit.
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of pts) {
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.l);
    }
    const [bLo, bHi] = V2.light;
    if (hi - lo > bHi - bLo) {
      const s = (bHi - bLo) / (hi - lo);
      pts = pts.map((c) => ({ ...c, l: bLo + (c.l - lo) * s }));
    } else if (lo < bLo) pts = pts.map((c) => ({ ...c, l: c.l + (bLo - lo) }));
    else if (hi > bHi) pts = pts.map((c) => ({ ...c, l: c.l - (hi - bHi) }));
  }
  return pts;
}

// ============================================================ gamut: the smooth dial

function soft(c: Lab, k = 0.72): Lab {
  const C = chroma(c);
  if (C < 1e-4) return c;
  const h = Math.atan2(c.b, c.a);
  const M = maxChroma(c.l, h) * 0.985;
  const r = C / M;
  if (r <= k) return c;
  const r2 = k + (1 - k) * Math.tanh((r - k) / (1 - k));
  return { l: c.l, a: r2 * M * Math.cos(h), b: r2 * M * Math.sin(h) };
}
const clip = (c: Lab) => rgbToLab(labToRgb(c));

function fitToScreen(raw: Lab[]): Lab[] {
  const m = raw.reduce((s, c) => ({ l: s.l + c.l, a: s.a + c.a, b: s.b + c.b }), { l: 0, a: 0, b: 0 });
  m.l /= raw.length;
  m.a /= raw.length;
  m.b /= raw.length;
  let k = 1;
  let pts = raw;
  for (let it = 0; it < 30; it++) {
    pts = raw.map((c) => ({ l: m.l + (c.l - m.l) * k, a: m.a + (c.a - m.a) * k, b: m.b + (c.b - m.b) * k }));
    let over = 0;
    for (const c of pts) over = Math.max(over, chroma(c) / Math.max(1e-4, maxChroma(c.l, Math.atan2(c.b, c.a))));
    if (over <= 1.08) break;
    k *= 0.96;
  }
  return pts.map((c) => soft(c, 0.8));
}

const DIAL_STOPS = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function smoothDial(raw: Lab[], L: V2Layout, step: number) {
  const F = fitToScreen(raw);
  const S = raw.map((c) => soft(c));
  const C = raw.map(clip);
  // No clipping in dark areas (that's where the jumps came from).
  const cap = raw.map((c) => (c.l < 0.5 ? 1 : c.l < 0.6 ? 1 + (c.l - 0.5) / 0.1 : 2));
  const T = triples(L);
  const GX = 3;
  const GY = 4;
  const sm = (t: number) => t * t * (3 - 2 * t);
  const pos = L.cells.map((c) => [c.u * (GX - 1), c.v * (GY - 1)]);
  const field = (ct: number[]) =>
    pos.map(([fx, fy], i) => {
      const x0 = Math.min(GX - 2, Math.floor(fx));
      const y0 = Math.min(GY - 2, Math.floor(fy));
      const tx = sm(fx - x0);
      const ty = sm(fy - y0);
      const g = (x: number, y: number) => ct[y * GX + x];
      const t =
        g(x0, y0) * (1 - tx) * (1 - ty) + g(x0 + 1, y0) * tx * (1 - ty) +
        g(x0, y0 + 1) * (1 - tx) * ty + g(x0 + 1, y0 + 1) * tx * ty;
      return Math.min(t, cap[i]);
    });
  const at = (i: number, t: number) => (t <= 1 ? mix(F[i], S[i], t) : mix(S[i], C[i], t - 1));
  const score = (ct: number[]) => {
    const tt = field(ct);
    const labs = tt.map((t, i) => at(i, t));
    let s = 0;
    for (const [i, j] of L.adj) {
      const d = eyeStep(labs[i], labs[j]);
      s -= (Math.max(0, V2.eyeCutoff * 1.5 - d) / V2.eyeCutoff) ** 2;
    }
    for (const [i, j, k] of T) {
      const d = deltaP(mix(labs[i], labs[k], 0.5), labs[j]) * 2;
      s -= (Math.max(0, d - 0.6 * creaseLimit(step)) / creaseLimit(step)) ** 2;
    }
    for (const c of labs) s += 0.15 * chroma(c);
    return { s, labs, tt };
  };
  const ctrl = new Array(GX * GY).fill(1);
  let best = score(ctrl);
  for (let pass = 0; pass < 5; pass++)
    for (let p = 0; p < ctrl.length; p++) {
      const keep = ctrl[p];
      let bv = keep;
      for (const cand of DIAL_STOPS) {
        if (cand === keep) continue;
        ctrl[p] = cand;
        const r = score(ctrl);
        if (r.s > best.s) {
          best = r;
          bv = cand;
        }
      }
      ctrl[p] = bv;
    }
  return { labs: best.labs, dial: best.tt };
}

// ============================================================ checks

export function eyeWeakCount(labs: Lab[], L: V2Layout): number {
  const weak = new Set<number>();
  for (const [i, j] of L.adj)
    if (eyeStep(labs[i], labs[j]) < V2.eyeCutoff) {
      weak.add(i);
      weak.add(j);
    }
  return weak.size;
}

/**
 * A crease is a bend that's sharp FOR THIS BOARD: big-step boards can curve
 * more before it reads as a kink, so the limit scales with the step.
 */
export function creaseLimit(step: number): number {
  return Math.max(0.02, 0.4 * step);
}

export function creasedCount(labs: Lab[], L: V2Layout): number {
  const limit = creaseLimit(meanStep(labs, L));
  const bad = new Set<number>();
  for (const [i, j, k] of triples(L))
    if (deltaP(mix(labs[i], labs[k], 0.5), labs[j]) * 2 > limit) bad.add(j);
  return bad.size;
}

// ============================================================ the generator

const SHAPES = Object.keys(V2.shapeWeights) as V2Shape[];
function weightedShape(rng: Rng): V2Shape {
  const total = SHAPES.reduce((s, k) => s + V2.shapeWeights[k], 0);
  let r = rng.range(0, total);
  for (const k of SHAPES) {
    r -= V2.shapeWeights[k];
    if (r < 0) return k;
  }
  return "engine";
}

export function generateV2(
  seed: number,
  layout: V2Layout,
  cols: number,
  rows: number,
  subtlety: V2Subtlety,
): V2Result {
  const rng = new Rng(hashSeed("engine-v2", seed));
  const baseTarget = Math.max(V2.stepMin, stepFor(cols, rows, subtlety) * V2.stepScale);
  const n = layout.cells.length;
  let best: V2Result | null = null;
  let bestScore = Infinity;
  let attempts = 0;

  // Keep the rolled board shape for the first few tries (new colors each
  // time), so easy shapes don't crowd out the rest; then roll a new shape.
  let shape = weightedShape(rng);
  for (let roll = 0; roll < V2.rolls; roll++) {
    if (roll === 5) shape = weightedShape(rng);
    const sampler = makeSampler(shape, rng, cols, rows, subtlety);
    const sampled = layout.cells.map((c) => sampler(c.u, c.v));
    let target = baseTarget;
    for (let bump = 0; bump <= V2.bumps; bump++) {
      attempts++;
      const raw = shapeToStep(sampled, layout, target);
      const { labs, dial } = smoothDial(raw, layout, target);
      const eyeWeak = eyeWeakCount(labs, layout);
      const creased = creasedCount(labs, layout);
      const result: V2Result = { labs, raw, dial, shape, attempts, eyeWeak, creased, targetStep: target };
      const score = eyeWeak / n / V2.maxEyeWeak + creased / n / V2.maxCreased;
      if (score < bestScore) {
        best = result;
        bestScore = score;
      }
      if (eyeWeak <= V2.maxEyeWeak * n && creased <= V2.maxCreased * n) return { ...result, attempts };
      // Weak spots → more contrast. Creases → the colors ran off-screen; a new roll is better.
      if (creased > V2.maxCreased * n) break;
      target *= V2.bump;
    }
  }
  return { ...best!, attempts };
}
