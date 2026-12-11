/**
 * Gradient engine v2 — more color, same fairness.
 *
 * Born from the Nov 2026 gradient lab (`_spikes/gradient-lab`), where boards
 * were compared side by side and Tapps picked 76 favorites and circled the
 * tiles his eye struggled with. What that showed:
 *
 *  • Boards felt alike because of COLOR RANGE, not shape: every board was a
 *    near-flat sheet of soft color (mean chroma ~0.078). His picks ran ~0.12,
 *    reached past the old 0.20 chroma cap, and spread across more hues.
 *  • Board shapes he liked, by how often he picked them: the classic engine
 *    sweep 22 · four free corners 20 · angled two-tone 14 · warped 9 · ribbon 4.
 *  • The eye is harder on LIGHT and MUTED (grayish) tiles than ΔE_OK2 says,
 *    and on neighbors at an angle. `eyeStep` encodes that (fit to his marks).
 *  • Very dark corners "jump". Every tile stays at L ≥ 0.36.
 *  • Colors past the screen's gamut: no single treatment works everywhere.
 *    The SMOOTH DIAL blends fit-to-screen → soft edge → hard clip, painted
 *    from a few control points so no single tile can break away (a per-tile
 *    version made specks), and never clips in dark areas.
 *
 * Generate and test, never repair: a board that still has weak spots gets
 * more contrast; one with creases or look-alike twins is rolled again.
 * Everything is a pure function of the seed.
 */

import { Lab, deltaP, inGamut, labToRgb, rgbToLab } from "./color";
import { FAR_TWIN_MIN, NEAR_TWIN_MIN, generateField } from "./field";
import type { Mood } from "./palettes";
import { CHAPTER_MOODS } from "./palettes";
import { Rng, hashSeed } from "./rng";

// ============================================================ tuning

export const V2 = {
  /** How often each board shape is rolled. */
  shapeWeights: { sweep: 22, corners: 20, angled: 14, warped: 9, ribbon: 4, arc: 10 } as Record<V2Shape, number>,
  /** Picked colors sit at this fraction of their hue's most vivid possible. */
  intensity: [0.75, 0.95] as [number, number],
  /** Extra vividness for sweep boards (the v1 moods run soft). */
  sweepBoost: [1.2, 1.45] as [number, number],
  /** Mean neighbor step = the level's step × this (his picks ran ~1.3×). */
  stepScale: 1.3,
  /** …easing to this by 280 tiles (the screen can't hold more on 14×20). */
  bigBoardStepScale: 1.2,
  stepMin: 0.034,
  /** Lightness band for every tile. The floor fixes dark-corner jumps. */
  light: [0.36, 0.95] as [number, number],
  /** Eye-adjusted "hard to tell apart" cutoff. */
  eyeCutoff: 0.012,
  /** Cutoff multiplier for pairs that only touch at a corner (square diagonals). */
  nearFactor: 0.6,
  /** Share of tiles allowed to be eye-weak / creased. */
  maxEyeWeak: 0.03,
  maxCreased: 0.03,
  /**
   * Touching look-alike pairs (< 0.02 — the game already treats a swap of
   * those as solved, so they're "free", not unfair). None on ordinary boards;
   * on large boards — chosen by players who want a challenge — a share of
   * tiles may be, which lets the curved and angled shapes fit on 280 tiles
   * (strict, 14×20 was mostly even sweeps or the old engine).
   */
  lookalikeShare: 0,
  /** Large boards: allowed share ramps from `from` at minTiles to `to` at maxTiles. */
  bigBoard: { minTiles: 140, maxTiles: 280, from: 0.2, to: 0.6 },
  /** Contrast bumps per roll and bump size. (The try budget is in maxAttempts.) */
  bumps: 3,
  bump: 1.15,
  /**
   * Hue-path blending ("vivid"). 0 = straight OKLab mix (colors meet through
   * gray in the middle), 1 = OKLCH (keeps colorfulness, travels round the hue
   * wheel). Rolled per board inside this range; share of boards that get it.
   */
  vivid: [0.35, 0.8] as [number, number],
  vividShare: 0.6,
  /** Minimum agreement (cosine) between opposite edges of a corner set. */
  edgeAgree: 0.35,
};

/** Two tiles closer than this look the same (matches puzzle.ts LOOKALIKE). */
const LOOKALIKE = 0.02;
/** The generator checks with a little headroom so 8-bit rounding can't undo it. */
const ROUNDING_MARGIN = 0.005;
/** Cap on tries per board, by size (big boards cost more per try). */
const maxAttempts = (n: number) => Math.max(8, Math.min(24, Math.round(3600 / n)));

export type V2Shape = "sweep" | "corners" | "angled" | "warped" | "ribbon" | "arc";

// ============================================================ layout

/**
 * The board geometry v2 needs. Cells carry a position (for straight-line
 * crease checks and twin distances) and a normalized u, v in [0, 1].
 * `adj` = pieces that touch; `near` = pairs the eye compares anyway
 * (diagonals on a square grid). Hex layouts can be added without touching
 * the generator.
 */
export interface BoardLayout {
  cells: Array<{ x: number; y: number; u: number; v: number }>;
  adj: Array<[number, number]>;
  near: Array<[number, number]>;
  /** Straight runs of four touching cells, for the crease check. */
  lines: Array<[number, number, number, number]>;
}

const rectCache = new Map<string, BoardLayout>();

/** Row-major square grid (cell index === solved tile id). */
export function rectLayout(cols: number, rows: number): BoardLayout {
  const key = `${cols}x${rows}`;
  const hit = rectCache.get(key);
  if (hit) return hit;
  const cells: BoardLayout["cells"] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      cells.push({ x, y, u: cols === 1 ? 0.5 : x / (cols - 1), v: rows === 1 ? 0.5 : y / (rows - 1) });
  const at = (x: number, y: number) => y * cols + x;
  const adj: BoardLayout["adj"] = [];
  const near: BoardLayout["near"] = [];
  const lines: BoardLayout["lines"] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (x < cols - 1) adj.push([at(x, y), at(x + 1, y)]);
      if (y < rows - 1) adj.push([at(x, y), at(x, y + 1)]);
      if (x < cols - 1 && y < rows - 1) {
        near.push([at(x, y), at(x + 1, y + 1)]);
        near.push([at(x + 1, y), at(x, y + 1)]);
      }
      if (x + 3 < cols) lines.push([at(x, y), at(x + 1, y), at(x + 2, y), at(x + 3, y)]);
      if (y + 3 < rows) lines.push([at(x, y), at(x, y + 1), at(x, y + 2), at(x, y + 3)]);
    }
  const out = { cells, adj, near, lines };
  rectCache.set(key, out);
  return out;
}

// ============================================================ color helpers

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const chroma = (c: Lab) => Math.hypot(c.a, c.b);
const lch = (l: number, c: number, hDeg: number): Lab => ({
  l,
  a: c * Math.cos((hDeg * Math.PI) / 180),
  b: c * Math.sin((hDeg * Math.PI) / 180),
});
const mix = (a: Lab, b: Lab, t: number): Lab => ({
  l: a.l + (b.l - a.l) * t,
  a: a.a + (b.a - a.a) * t,
  b: a.b + (b.b - a.b) * t,
});
function mixN(cs: Lab[], ws: number[]): Lab {
  let s = 0;
  let l = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < cs.length; i++) {
    l += cs[i].l * ws[i];
    a += cs[i].a * ws[i];
    b += cs[i].b * ws[i];
    s += ws[i];
  }
  return { l: l / s, a: a / s, b: b / s };
}

/** Most vivid chroma the screen can show at this lightness and hue (radians). */
export function maxChroma(l: number, hRad: number): number {
  let lo = 0;
  let hi = 0.45;
  const ca = Math.cos(hRad);
  const sa = Math.sin(hRad);
  for (let i = 0; i < 13; i++) {
    const m = (lo + hi) / 2;
    if (inGamut({ l, a: m * ca, b: m * sa }, 0)) lo = m;
    else hi = m;
  }
  return lo;
}

/**
 * Eye-adjusted step: light and muted pairs count as closer than ΔE_OK2 says.
 * Fit to the lab's circle-game marks (predicts them 73% vs 63% for raw ΔE).
 */
export function eyeStep(x: Lab, y: Lab): number {
  const L = (x.l + y.l) / 2;
  const C = (chroma(x) + chroma(y)) / 2;
  const light = 1 - (0.6 * Math.max(0, L - 0.7)) / 0.3;
  const muted = 0.45 + 0.55 * Math.min(1, C / 0.12);
  return deltaP(x, y) * light * muted;
}

// ============================================================ palettes

const SCHEMES = ["tetrad", "complement", "triad", "split", "analogous", "duotone", "wild"] as const;

export interface PaletteBias {
  /** Center-hue window (degrees) to start from, e.g. a chapter mood. */
  hue?: [number, number];
  /** Scales intensity (soft chapters stay soft). */
  intensity: number;
}

/** `n` colors "around the ring" (for corners: TL → TR → BR → BL). */
export function pickColors(rng: Rng, n: number, bias: PaletteBias): Lab[] {
  const s = rng.pick(SCHEMES);
  const base = bias.hue ? rng.range(bias.hue[0], bias.hue[1]) : rng.range(0, 360);
  const dir = rng.bool() ? 1 : -1;
  // A mood keeps its family resemblance: its schemes stay closer to home.
  const reach = bias.hue ? 0.5 : 1;
  const hues = Array.from({ length: n }, (_, i) => {
    switch (s) {
      case "tetrad": return base + reach * dir * (360 / n) * i + rng.range(-18, 18);
      case "complement": return base + reach * (i % 2) * 180 + rng.range(-25, 25);
      case "triad": return base + reach * dir * 120 * (i % 3) + rng.range(-15, 15);
      case "split": return base + reach * [0, 150, 210, 30][i % 4] * dir + rng.range(-10, 10);
      case "analogous": return base + dir * rng.range(22, 40) * i;
      case "duotone": return base + (i % 2 ? reach * rng.range(50, 140) * dir : rng.range(-10, 10));
      default: return bias.hue ? base + rng.range(-90, 90) : rng.range(0, 360);
    }
  });
  const pattern = rng.int(3);
  return hues.map((h, i) => {
    const l =
      pattern === 0 ? rng.range(0.5, 0.88)
      : pattern === 1 ? (i === 0 ? rng.range(0.82, 0.92) : i === 2 ? rng.range(0.46, 0.56) : rng.range(0.6, 0.78))
      : rng.range(0.62, 0.82);
    const hh = ((h % 360) + 360) % 360;
    const k = clamp(rng.range(V2.intensity[0], V2.intensity[1]) * bias.intensity, 0.15, 1);
    return lch(l, maxChroma(l, (hh * Math.PI) / 180) * k, hh);
  });
}

// ============================================================ board shapes

type Sampler = (u: number, v: number) => Lab;

/**
 * Hue angles unwrapped so a weighted mix of them is continuous: each color
 * takes the shortest arc from the one before it (ring order for corners,
 * stop order for ribbons).
 */
function unwrapHues(cs: Lab[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < cs.length; i++) {
    const h = Math.atan2(cs[i].b, cs[i].a);
    if (i === 0) {
      out.push(h);
      continue;
    }
    let d = h - out[i - 1];
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    out.push(out[i - 1] + d);
  }
  return out;
}

/**
 * Weighted mix with an optional hue-path blend. `vivid` 0 = OKLab (today),
 * 1 = OKLCH: same lightness, but chroma and hue are mixed as numbers, so two
 * vivid colors stay vivid all the way across instead of dipping through gray.
 */
function vividMix(cs: Lab[], hs: number[], ws: number[], vivid: number): Lab {
  const m = mixN(cs, ws);
  if (vivid <= 0) return m;
  let s = 0;
  let c = 0;
  let h = 0;
  for (let i = 0; i < cs.length; i++) {
    s += ws[i];
    c += chroma(cs[i]) * ws[i];
    h += hs[i] * ws[i];
  }
  c /= s;
  h /= s;
  return { l: m.l, a: m.a + (c * Math.cos(h) - m.a) * vivid, b: m.b + (c * Math.sin(h) - m.b) * vivid };
}

function cornerSampler([tl, tr, br, bl]: Lab[], vivid = 0): Sampler {
  const cs = [tl, tr, bl, br];
  const [htl, htr, hbr, hbl] = unwrapHues([tl, tr, br, bl]);
  const hs = [htl, htr, hbl, hbr];
  return (u, v) => vividMix(cs, hs, [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], vivid);
}

/**
 * Corner sets whose opposite edges run in opposing directions flatten out in
 * the middle (the top edge goes one way, the bottom the other, and halfway
 * down they cancel). That was the #1 reason "corners" boards failed. Keep
 * sets whose opposite edges agree at least a little (cosine ≥ `min`).
 */
export function edgesAgree([tl, tr, br, bl]: Lab[], min = V2.edgeAgree): boolean {
  const d = (x: Lab, y: Lab) => [y.l - x.l, 2 * (y.a - x.a), 2 * (y.b - x.b)];
  const cos = (p: number[], q: number[]) =>
    (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / Math.max(1e-9, Math.hypot(...p) * Math.hypot(...q));
  return cos(d(tl, tr), d(bl, br)) >= min && cos(d(tl, bl), d(tr, br)) >= min;
}

function pickCorners(rng: Rng, bias: PaletteBias): Lab[] {
  let first: Lab[] | null = null;
  for (let i = 0; i < 12; i++) {
    const cs = pickColors(rng, 4, bias);
    first ??= cs;
    if (edgesAgree(cs)) return cs;
  }
  return first!;
}

const rollVivid = (rng: Rng) => (rng.next() < V2.vividShare ? rng.range(V2.vivid[0], V2.vivid[1]) : 0);

interface ShapeCtx {
  rng: Rng;
  cols: number;
  rows: number;
  step: number;
  twist: [number, number];
  mood: Mood;
  bias: PaletteBias;
}

function makeSampler(shape: V2Shape, c: ShapeCtx): Sampler {
  const { rng } = c;
  switch (shape) {
    case "sweep": {
      // The v1 surface (orthogonal flows + twist), turned up.
      const f = generateField(rng, { cols: c.cols, rows: c.rows, step: c.step, twist: c.twist, mood: c.mood });
      const boost = rng.range(V2.sweepBoost[0], V2.sweepBoost[1]) * Math.min(1, 0.4 + 0.6 * c.bias.intensity);
      const labs = f.labs.map((p) => ({ l: p.l, a: p.a * boost, b: p.b * boost }));
      const C = c.cols;
      const R = c.rows;
      return (u, v) => {
        const fx = clamp(u, 0, 1) * (C - 1);
        const fy = clamp(v, 0, 1) * (R - 1);
        const x0 = Math.max(0, Math.min(C - 2, Math.floor(fx)));
        const y0 = Math.max(0, Math.min(R - 2, Math.floor(fy)));
        const tx = fx - x0;
        const ty = fy - y0;
        const at = (x: number, y: number) => labs[Math.min(R - 1, y) * C + Math.min(C - 1, x)];
        return mixN(
          [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)],
          [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty],
        );
      };
    }
    case "corners":
      return cornerSampler(V2.edgeAgree > -1 ? pickCorners(rng, c.bias) : pickColors(rng, 4, c.bias), rollVivid(rng));
    case "warped": {
      const base = cornerSampler(V2.edgeAgree > -1 ? pickCorners(rng, c.bias) : pickColors(rng, 4, c.bias), rollVivid(rng));
      const amp = rng.range(0.06, 0.12);
      const f = rng.range(0.5, 1.0);
      const p1 = rng.range(0, TAU);
      const p2 = rng.range(0, TAU);
      // The bend fades to zero at the edges, so nothing is squashed flat there.
      return (u, v) =>
        base(
          u + amp * 4 * u * (1 - u) * Math.sin(TAU * f * v + p1),
          v + amp * 4 * v * (1 - v) * Math.sin(TAU * f * u + p2),
        );
    }
    case "angled": {
      const [a, b] = pickColors(rng, 2, c.bias);
      const vv = rollVivid(rng);
      const hab = unwrapHues([a, b]);
      const th = rng.range(0, TAU);
      const dx = Math.cos(th);
      const dy = Math.sin(th);
      const reach = Math.abs(dx) + Math.abs(dy);
      const lightSpan = rng.range(0.18, 0.36) * (rng.bool() ? 1 : -1);
      return (u, v) => {
        const p = ((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5;
        const q = ((u - 0.5) * -dy + (v - 0.5) * dx) / reach;
        const m = vividMix([a, b], hab, [1 - p, p], vv);
        return { ...m, l: m.l + q * lightSpan };
      };
    }
    case "arc": {
      // A trip the LONG way round the hue wheel between two colors, with a
      // lightness tilt across it: a full-spectrum board.
      const [a, b] = pickColors(rng, 2, c.bias);
      const ha = Math.atan2(a.b, a.a);
      let hb = Math.atan2(b.b, b.a);
      let d = hb - ha;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      // long way round, but not all the way (no repeat of a hue)
      d = d >= 0 ? d - TAU : d + TAU;
      d = Math.sign(d) * Math.min(Math.abs(d), rng.range(3.4, 4.6));
      hb = ha + d;
      const th = rng.range(0, TAU);
      const dx = Math.cos(th);
      const dy = Math.sin(th);
      const reach = Math.abs(dx) + Math.abs(dy);
      const lightSpan = rng.range(0.2, 0.36) * (rng.bool() ? 1 : -1);
      const ca = chroma(a);
      const cb = chroma(b);
      return (u, v) => {
        const p = ((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5;
        const q = ((u - 0.5) * -dy + (v - 0.5) * dx) / reach;
        const h = ha + (hb - ha) * p;
        const cc = ca + (cb - ca) * p;
        const l = a.l + (b.l - a.l) * p + q * lightSpan;
        return { l, a: cc * Math.cos(h), b: cc * Math.sin(h) };
      };
    }
    case "ribbon": {
      const n = 3 + rng.int(2);
      const stops = pickColors(rng, n, c.bias);
      const across = rng.bool();
      const vv = rollVivid(rng);
      const hs = unwrapHues(stops);
      const lightSpan = rng.range(0.15, 0.3) * (rng.bool() ? 1 : -1);
      const binom = (k: number) => {
        let r = 1;
        for (let i = 1; i <= k; i++) r = (r * (n - i)) / i;
        return r;
      };
      return (u, v) => {
        const p = across ? u : v;
        const q = across ? v : u;
        const m = vividMix(stops, hs, stops.map((_, k) => binom(k) * p ** k * (1 - p) ** (n - 1 - k)), vv);
        return { ...m, l: m.l + (q - 0.5) * lightSpan };
      };
    }
  }
}

// ============================================================ contrast + lightness

function meanStep(labs: Lab[], L: BoardLayout): number {
  let s = 0;
  for (const [i, j] of L.adj) s += deltaP(labs[i], labs[j]);
  return s / Math.max(1, L.adj.length);
}

/** Stretch/squeeze around the board's own average to hit the step, then fit the lightness band. */
function shapeToStep(raw: Lab[], L: BoardLayout, target: number): Lab[] {
  let pts = raw;
  for (let pass = 0; pass < 3; pass++) {
    let ml = 0;
    let ma = 0;
    let mb = 0;
    for (const c of pts) {
      ml += c.l;
      ma += c.a;
      mb += c.b;
    }
    ml /= pts.length;
    ma /= pts.length;
    mb /= pts.length;
    const k = target / Math.max(1e-6, meanStep(pts, L));
    pts = pts.map((c) => ({ l: ml + (c.l - ml) * k, a: ma + (c.a - ma) * k, b: mb + (c.b - mb) * k }));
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

const clip = (c: Lab): Lab => rgbToLab(labToRgb(c));

/** Fit-to-screen version of the board, and how much it had to shrink (1 = not at all). */
function fitToScreen(raw: Lab[]): { labs: Lab[]; k: number } {
  let ml = 0;
  let ma = 0;
  let mb = 0;
  for (const c of raw) {
    ml += c.l;
    ma += c.a;
    mb += c.b;
  }
  ml /= raw.length;
  ma /= raw.length;
  mb /= raw.length;
  const at = (k: number) => raw.map((c) => ({ l: ml + (c.l - ml) * k, a: ma + (c.a - ma) * k, b: mb + (c.b - mb) * k }));
  // Only tiles near or past the edge can decide the fit; check those.
  const edge = raw.map((c, i) => [i, chroma(c) / Math.max(1e-4, maxChroma(c.l, Math.atan2(c.b, c.a)))] as const)
    .filter(([, r]) => r > 0.85)
    .map(([i]) => i);
  const fits = (k: number) => {
    for (const i of edge) {
      const c = raw[i];
      const p = { l: ml + (c.l - ml) * k, a: ma + (c.a - ma) * k, b: mb + (c.b - mb) * k };
      if (chroma(p) > 1.08 * maxChroma(p.l, Math.atan2(p.b, p.a))) return false;
    }
    return true;
  };
  let lo = 0.3;
  let hi = 1;
  if (fits(1)) lo = 1;
  else for (let it = 0; it < 8; it++) {
    const m = (lo + hi) / 2;
    if (fits(m)) lo = m;
    else hi = m;
  }
  return { labs: at(lo).map((c) => soft(c, 0.8)), k: lo };
}

/** A bend that's sharp FOR THIS BOARD: big-step boards may curve more. */
export function creaseLimit(step: number): number {
  return Math.max(0.02, 0.4 * step);
}

/**
 * Crease = a sudden CHANGE in bend along a straight run of four tiles
 * (third difference, ΔE_OK2 weighting). Smooth curves — hue arcs, ribbons,
 * warps — bend evenly and score ~0; a speck or a clipping seam doesn't.
 * Scaled so a single tile sticking out by `a` scores 3a (vs 2a for the
 * old second-difference test), hence the 1.5× on the limit.
 */
function crease(L: BoardLayout["lines"][number], labs: Lab[]): number {
  const [i, j, k, m] = L;
  const d = (q: keyof Lab) => labs[m][q] - 3 * labs[k][q] + 3 * labs[j][q] - labs[i][q];
  return Math.sqrt(d("l") ** 2 + 4 * d("a") ** 2 + 4 * d("b") ** 2);
}

const DIAL_STOPS = [0, 0.5, 1, 1.5, 2];
const GX = 3;
const GY = 4;

function smoothDial(raw: Lab[], L: BoardLayout, step: number, F: Lab[]): Lab[] {
  // Nothing off-screen → nothing to decide.
  if (raw.every((c) => inGamut(c, 0))) return raw;
  const S = raw.map((c) => soft(c));
  const C = raw.map(clip);
  // No clipping in dark areas (that's where the jumps came from).
  const cap = raw.map((c) => (c.l < 0.5 ? 1 : c.l < 0.6 ? 1 + (c.l - 0.5) / 0.1 : 2));
  const sm = (t: number) => t * t * (3 - 2 * t);
  const weights = L.cells.map((cell) => {
    const fx = cell.u * (GX - 1);
    const fy = cell.v * (GY - 1);
    const x0 = Math.min(GX - 2, Math.floor(fx));
    const y0 = Math.min(GY - 2, Math.floor(fy));
    const tx = sm(fx - x0);
    const ty = sm(fy - y0);
    return {
      idx: [y0 * GX + x0, y0 * GX + x0 + 1, (y0 + 1) * GX + x0, (y0 + 1) * GX + x0 + 1],
      w: [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty],
    };
  });
  const at = (i: number, t: number) => (t <= 1 ? mix(F[i], S[i], t) : mix(S[i], C[i], t - 1));
  const limit = creaseLimit(step);
  const pairs: Array<[number, number, number]> = [
    ...L.adj.map(([i, j]) => [i, j, V2.eyeCutoff] as [number, number, number]),
    ...L.near.map(([i, j]) => [i, j, V2.eyeCutoff * V2.nearFactor] as [number, number, number]),
  ];
  const score = (ct: number[]) => {
    const labs = weights.map(({ idx, w }, i) => {
      let t = 0;
      for (let k = 0; k < 4; k++) t += ct[idx[k]] * w[k];
      return at(i, Math.min(t, cap[i]));
    });
    let s = 0;
    for (const [i, j, cut] of pairs) {
      const d = eyeStep(labs[i], labs[j]);
      s -= (Math.max(0, cut * 1.5 - d) / cut) ** 2;
    }
    for (const line of L.lines) {
      const d = crease(line, labs) / 1.5;
      // Creases fail the board, so they cost far more than vividness earns.
      s -= 4 * (Math.max(0, d - 0.6 * limit) / limit) ** 2 + (d > limit ? 2 : 0);
    }
    for (const c of labs) s += 0.15 * chroma(c);
    return { s, labs };
  };
  const ctrl = new Array(GX * GY).fill(1);
  let best = score(ctrl);
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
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
          improved = true;
        }
      }
      ctrl[p] = bv;
    }
    if (!improved) break;
  }
  return best.labs;
}

// ============================================================ checks

export interface V2Report {
  /** Tiles the eye-adjusted check calls hard to tell from a neighbor (incl. diagonals). */
  eyeWeak: number;
  /** Tiles where the gradient bends sharply (specks, lines). */
  creased: number;
  /** Touching or diagonal pairs that look identical (< LOOKALIKE): swaps would count as solved. */
  lookalikes: number;
  /** Pairs two or more cells apart that look like copies (game's isAmbiguous rule). */
  twins: number;
}

/**
 * `margin` adds headroom (the generator uses it so 8-bit rounding can't undo
 * a pass): look-alike checks get stricter by `margin`, the eye check by 15%,
 * creases by 20%.
 */
export function checkBoard(labs: Lab[], L: BoardLayout, margin = 0): V2Report {
  const look = LOOKALIKE + margin;
  const eyeCut = V2.eyeCutoff * (margin > 0 ? 1.15 : 1);
  const weak = new Set<number>();
  let lookalikes = 0;
  for (const [i, j] of L.adj) {
    if (deltaP(labs[i], labs[j]) < look) lookalikes++;
    if (eyeStep(labs[i], labs[j]) < eyeCut) {
      weak.add(i);
      weak.add(j);
    }
  }
  // Square-grid diagonals only touch at a corner (and a diagonal look-alike
  // swap already counts as solved), so they get a gentler eye check.
  for (const [i, j] of L.near)
    if (eyeStep(labs[i], labs[j]) < eyeCut * V2.nearFactor) {
      weak.add(i);
      weak.add(j);
    }
  const limit = creaseLimit(meanStep(labs, L)) * (margin > 0 ? 0.8 : 1);
  const creased = new Set<number>();
  for (const line of L.lines)
    if (crease(line, labs) > 1.5 * limit) {
      creased.add(line[1]);
      creased.add(line[2]);
    }
  // Twins, by the same rule the game already uses for Studio/community boards
  // (field.ts isAmbiguous): two tiles 3+ cells apart closer than 0.4× the mean
  // step, or two cells apart closer than 0.25× — and never under the
  // look-alike line. Tiles two apart along a gentle direction are SUPPOSED to
  // be close; only true copies are confusing.
  let twins = 0;
  const c = L.cells;
  const mean = meanStep(labs, L);
  const far = Math.max(look, FAR_TWIN_MIN * mean);
  const nearT = Math.max(look * 0.5, NEAR_TWIN_MIN * mean);
  for (let i = 0; i < labs.length; i++)
    for (let j = i + 1; j < labs.length; j++) {
      const dist = Math.max(Math.abs(c[i].x - c[j].x), Math.abs(c[i].y - c[j].y));
      if (dist < 2) continue;
      const d = deltaP(labs[i], labs[j]);
      if (d < (dist >= 3 ? far : nearT)) twins++;
    }
  return { eyeWeak: weak.size, creased: creased.size, lookalikes, twins };
}

/** Share of tiles that may sit in touching look-alike pairs, by board size. */
export function lookalikeShareFor(n: number): number {
  const b = V2.bigBoard;
  if (n < b.minTiles) return V2.lookalikeShare;
  const t = Math.min(1, (n - b.minTiles) / (b.maxTiles - b.minTiles));
  return b.from + (b.to - b.from) * t;
}

/** Allowed eye-weak / creased tiles: a share of the board, but small boards may have one weak pair or one bend. */
export function allowance(n: number) {
  return {
    eyeWeak: Math.max(2, Math.floor(V2.maxEyeWeak * n)),
    creased: Math.max(1, Math.floor(V2.maxCreased * n)),
    lookalikes: Math.floor((lookalikeShareFor(n) * n) / 2),
  };
}

export function passes(r: V2Report, n: number): boolean {
  const a = allowance(n);
  return r.eyeWeak <= a.eyeWeak && r.creased <= a.creased && r.lookalikes <= a.lookalikes && r.twins === 0;
}

// ============================================================ the generator

export interface V2Spec {
  cols: number;
  rows: number;
  /** The difficulty curve's step (v1 units); v2 aims at step × stepScale. */
  step: number;
  twist: [number, number];
  mood: Mood;
  /** Keep the mood's hue family and softness (Journey chapters). */
  followMood: boolean;
}

export interface V2Field {
  labs: Lab[];
  /** "fallback" = nothing passed; the v1 sweep was used. */
  shape: V2Shape | "fallback";
  attempts: number;
  report: V2Report;
}

const SHAPES = Object.keys(V2.shapeWeights) as V2Shape[];

function weightedShape(rng: Rng, exclude?: V2Shape): V2Shape {
  const pool = SHAPES.filter((k) => k !== exclude);
  const total = pool.reduce((s, k) => s + V2.shapeWeights[k], 0);
  let r = rng.range(0, total);
  for (const k of pool) {
    r -= V2.shapeWeights[k];
    if (r < 0) return k;
  }
  return pool[pool.length - 1];
}

function moodBias(spec: V2Spec): PaletteBias {
  if (!spec.followMood) return { intensity: 1 };
  const [h0, h1] = spec.mood.hue;
  const cMid = (spec.mood.chroma[0] + spec.mood.chroma[1]) / 2;
  // Soft chapters (Glacier, Cameo, Petrichor…) stay soft; jewel tones get the full range.
  return { hue: h1 - h0 >= 300 ? undefined : [h0, h1], intensity: clamp(cMid / 0.11, 0.35, 1) };
}

export function generateFieldV2(seed: number, spec: V2Spec, layout: BoardLayout = rectLayout(spec.cols, spec.rows)): V2Field {
  const rng = new Rng(hashSeed("engine-v2", seed));
  const n = layout.cells.length;
  const bias = moodBias(spec);
  // The biggest boards sit at the edge of the screen's gamut: asking for the
  // full extra contrast just gets squeezed back, so ease it off there.
  const scale = n >= 200 ? V2.stepScale + (V2.bigBoardStepScale - V2.stepScale) * Math.min(1, (n - 200) / 80) : V2.stepScale;
  const baseTarget = Math.max(V2.stepMin, spec.step * scale);
  let attempts = 0;

  // A new shape every 3 rolls (sooner after look-alikes / twins, which new
  // colors rarely fix). "sweep" passes first try far more often than the
  // others, so it's held back as the last resort until the final third of
  // the budget — otherwise it would crowd out the rest.
  let shape = weightedShape(rng);
  let rollsOnShape = 0;
  const switchShape = () => {
    shape = weightedShape(rng, attempts < (budget * 2) / 3 ? "sweep" : undefined);
    rollsOnShape = 0;
  };
  const budget = maxAttempts(n);
  // How far a board is from passing (0 = passes); used to keep the best try.
  const miss = (r: V2Report) => {
    const a = allowance(n);
    return (
      Math.max(0, r.eyeWeak - a.eyeWeak) / n + Math.max(0, r.creased - a.creased) / n * 2 +
      (Math.max(0, r.lookalikes - a.lookalikes) + r.twins) * 1
    );
  };
  let best: V2Field | null = null;
  let bestMiss = Infinity;
  while (attempts < budget) {
    if (attempts >= (budget * 2) / 3 && shape !== "sweep") {
      // Final third: the dependable shape gets its turn.
      shape = "sweep";
      rollsOnShape = 0;
    } else if (rollsOnShape >= 3) switchShape();
    rollsOnShape++;
    const moodForRoll = spec.followMood ? spec.mood : CHAPTER_MOODS[rng.int(CHAPTER_MOODS.length)];
    const sampler = makeSampler(shape, {
      rng,
      cols: spec.cols,
      rows: spec.rows,
      step: spec.step,
      twist: spec.twist,
      mood: moodForRoll,
      bias,
    });
    const sampled = layout.cells.map((c) => sampler(c.u, c.v));
    let target = baseTarget;
    for (let bump = 0; bump <= V2.bumps; bump++) {
      attempts++;
      const raw = shapeToStep(sampled, layout, target);
      const { labs: fit, k: fitScale } = fitToScreen(raw);
      let labs = smoothDial(raw, layout, target, fit);
      const check = (ls: Lab[]) => checkBoard(ls, layout, ROUNDING_MARGIN);
      let report = check(labs);
      if (!passes(report, n) && labs !== raw) {
        // The plain fit-to-screen version barely bends — a quieter but clean fallback.
        const fitReport = check(fit);
        if (passes(fitReport, n)) {
          labs = fit;
          report = fitReport;
        }
      }
      if (passes(report, n)) return { labs, shape, attempts, report };
      const m = miss(report);
      if (m < bestMiss) {
        best = { labs, shape, attempts, report };
        bestMiss = m;
      }
      // Weak spots → more contrast. Creases → a new roll. Look-alikes/twins → a new shape.
      if (report.lookalikes > allowance(n).lookalikes || report.twins > 0) {
        switchShape();
        break;
      }
      if (report.creased > allowance(n).creased) break;
      // Already squeezed to fit the screen: more contrast would just be squeezed back.
      if (fitScale < 0.92) break;
      if (attempts >= budget) break;
      target *= V2.bump;
    }
    if (attempts >= budget) break;
  }
  // Nothing passed (rare; see scripts/audit/audit-v2.ts). Use whichever is
  // closer to passing: the best v2 try, or the v1 sweep exactly as it
  // shipped before v2 — so no board is ever worse than the old engine.
  // Same seed handling as the old generatePuzzle, so this is the exact board
  // the old engine would have made.
  const v1 = generateField(new Rng(seed), {
    cols: spec.cols,
    rows: spec.rows,
    step: spec.step,
    twist: spec.twist,
    mood: spec.mood,
  });
  const v1Report = checkBoard(v1.labs, layout, ROUNDING_MARGIN);
  // Prefer v2's best try unless it has a real fairness problem the v1 board
  // doesn't (look-alikes / twins), or is clearly further from passing.
  const structural = (r: V2Report) => Math.max(0, r.lookalikes - allowance(n).lookalikes) + r.twins;
  if (
    best &&
    structural(best.report) <= structural(v1Report) &&
    best.report.eyeWeak <= Math.max(allowance(n).eyeWeak * 2, v1Report.eyeWeak) &&
    best.report.creased <= Math.max(allowance(n).creased, v1Report.creased)
  )
    return { ...best, attempts };
  return { labs: v1.labs, shape: "fallback", attempts, report: checkBoard(v1.labs, layout) };
}

/**
 * Studio "surprise me": four corners from the v2 palette, checked as a real
 * board so the start point is always playable.
 */
export function surpriseCornersV2(seed: number, cols = 7, rows = 9): [Lab, Lab, Lab, Lab] {
  const rng = new Rng(hashSeed("surprise-v2", seed));
  const layout = rectLayout(cols, rows);
  let fallback: [Lab, Lab, Lab, Lab] | null = null;
  for (let roll = 0; roll < 20; roll++) {
    const [tl, tr, br, bl] = pickColors(rng, 4, { intensity: 1 });
    const corners: [Lab, Lab, Lab, Lab] = [tl, tr, bl, br];
    fallback ??= corners;
    const s = cornerSampler([tl, tr, br, bl]);
    const labs = layout.cells.map((c) => s(c.u, c.v));
    const r = checkBoard(labs, layout, ROUNDING_MARGIN);
    if (meanStep(labs, layout) >= 0.045 && passes(r, labs.length)) return corners;
  }
  return fallback!;
}
