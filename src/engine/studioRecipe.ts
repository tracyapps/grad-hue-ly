/**
 * Studio recipes — the board shapes a player can build by hand.
 *
 *   corners  four corner colors (the classic)
 *   warped   four corners with a gentle bend through the middle
 *   twotone  two colors across the board at any angle, with a light/dark tilt
 *   rainbow  two colors joined the LONG way round the hue wheel
 *   ribbon   three colors in a row, with a light/dark tilt
 *
 * Every shape except rainbow has a "blend" dial: 0 = straight OKLab mix
 * (colors meet through gray in the middle — the classic look), 1 = OKLCH
 * (colorfulness and hue are mixed as numbers, so vivid colors stay vivid
 * all the way across instead of "dropping off").
 *
 * A recipe is a pure description: the same recipe always paints the same
 * field at any board size. Checks run on the FINAL 8-bit tiles.
 */
import { Lab, deltaP, hexToLab, inGamut, labToHex } from "./color";
import { bilinearField, fieldQuality, isAmbiguous } from "./field";
import { quantizeField } from "./quantize";
import { Rng, hashSeed } from "./rng";
import { edgesAgree, maxChroma, pickColors } from "./v2";

export type RecipeShape = "corners" | "warped" | "twotone" | "rainbow" | "ribbon";

export interface Recipe {
  shape: RecipeShape;
  /** corners / warped: TL, TR, BL, BR · twotone / rainbow: from, to · ribbon: three stops. Hex. */
  colors: string[];
  /** 0 = straight blend … 1 = vivid blend. (Rainbow is always vivid.) */
  vivid: number;
  /** twotone / rainbow: direction of travel, degrees (0 = left → right, 90 = top → bottom). */
  angle: number;
  /** twotone / rainbow / ribbon: lightness change across the direction of travel, -1…1. */
  tilt: number;
  /** warped: how much the middle bends, 0…1. */
  bend: number;
  /** ribbon: true = left → right, false = top → bottom. */
  across: boolean;
}

export const SHAPE_COLORS: Record<RecipeShape, number> = { corners: 4, warped: 4, twotone: 2, rainbow: 2, ribbon: 3 };

export const SHAPE_LABELS: Record<RecipeShape, string> = {
  corners: "four corners",
  warped: "warped",
  twotone: "two-tone",
  rainbow: "rainbow",
  ribbon: "ribbon",
};

/** Corner color names in the order `colors` holds them, for labels. */
export function colorLabels(shape: RecipeShape): string[] {
  if (shape === "corners" || shape === "warped") return ["top-left", "top-right", "bottom-left", "bottom-right"];
  if (shape === "ribbon") return ["first", "middle", "last"];
  return ["start", "end"];
}

export function defaultRecipe(shape: RecipeShape, colors: string[]): Recipe {
  return { shape, colors, vivid: 0, angle: shape === "rainbow" ? 0 : 35, tilt: 0.7, bend: 0.5, across: true };
}

// ---------------------------------------------------------------- color helpers

const TAU = Math.PI * 2;
const chroma = (c: Lab) => Math.hypot(c.a, c.b);
const hue = (c: Lab) => Math.atan2(c.b, c.a);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Each hue takes the shortest arc from the one before it, so a weighted mix is continuous. */
function unwrap(hs: number[]): number[] {
  const out = [hs[0]];
  for (let i = 1; i < hs.length; i++) {
    let d = hs[i] - out[i - 1];
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    out.push(out[i - 1] + d);
  }
  return out;
}

function intoGamut(c: Lab): Lab {
  const l = clamp(c.l, 0.02, 0.99);
  const p = { l, a: c.a, b: c.b };
  if (inGamut(p, 0)) return p;
  const h = hue(p);
  const m = Math.min(chroma(p), maxChroma(l, h) * 0.995);
  return { l, a: m * Math.cos(h), b: m * Math.sin(h) };
}

/** Weighted mix of colors with the blend dial (hues pre-unwrapped). */
function blend(cs: Lab[], hs: number[], ws: number[], vivid: number): Lab {
  let s = 0, l = 0, a = 0, b = 0, c = 0, h = 0;
  for (let i = 0; i < cs.length; i++) {
    const w = ws[i];
    s += w;
    l += cs[i].l * w;
    a += cs[i].a * w;
    b += cs[i].b * w;
    c += chroma(cs[i]) * w;
    h += hs[i] * w;
  }
  l /= s; a /= s; b /= s; c /= s; h /= s;
  if (vivid <= 0) return { l, a, b };
  return { l, a: a + (c * Math.cos(h) - a) * vivid, b: b + (c * Math.sin(h) - b) * vivid };
}

// ---------------------------------------------------------------- painting

type Sampler = (u: number, v: number) => Lab;

function cornerSampler(k: Lab[], vivid: number): Sampler {
  const [tl, tr, bl, br] = k;
  // Unwrap round the ring (TL → TR → BR → BL) so hue never jumps.
  const [htl, htr, hbr, hbl] = unwrap([tl, tr, br, bl].map(hue));
  const cs = [tl, tr, bl, br];
  const hs = [htl, htr, hbl, hbr];
  return (u, v) => blend(cs, hs, [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], vivid);
}

/** Position along (p, 0…1) and across (q, about -0.5…0.5) a direction in degrees. */
function along(angle: number): (u: number, v: number) => [number, number] {
  const th = (angle * Math.PI) / 180;
  const dx = Math.cos(th);
  const dy = Math.sin(th);
  const reach = Math.abs(dx) + Math.abs(dy);
  return (u, v) => [((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5, ((u - 0.5) * -dy + (v - 0.5) * dx) / reach];
}

const TILT_SPAN = 0.5;

function sampler(r: Recipe): Sampler {
  const cs = r.colors.map(hexToLab);
  switch (r.shape) {
    case "corners":
      return cornerSampler(cs, r.vivid);
    case "warped": {
      const base = cornerSampler(cs, r.vivid);
      const amp = 0.14 * clamp(r.bend, 0, 1);
      // Fixed, gentle waves; the bend fades to zero at the edges.
      return (u, v) =>
        base(u + amp * 4 * u * (1 - u) * Math.sin(TAU * 0.75 * v + 0.6), v + amp * 4 * v * (1 - v) * Math.sin(TAU * 0.75 * u + 2.2));
    }
    case "twotone": {
      const hs = unwrap(cs.slice(0, 2).map(hue));
      const at = along(r.angle);
      return (u, v) => {
        const [p, q] = at(u, v);
        const m = blend(cs.slice(0, 2), hs, [1 - p, p], r.vivid);
        return { ...m, l: m.l + q * r.tilt * TILT_SPAN };
      };
    }
    case "rainbow": {
      const [a, b] = cs;
      const ha = hue(a);
      let d = hue(b) - ha;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      // The long way round (but never a full circle: no hue repeats).
      d = d >= 0 ? d - TAU : d + TAU;
      if (Math.abs(d) > 0.92 * TAU) d = Math.sign(d) * 0.92 * TAU;
      const at = along(r.angle);
      const ca = Math.max(0.06, chroma(a));
      const cb = Math.max(0.06, chroma(b));
      return (u, v) => {
        const [p, q] = at(u, v);
        const h = ha + d * p;
        const c = ca + (cb - ca) * p;
        return { l: a.l + (b.l - a.l) * p + q * r.tilt * TILT_SPAN, a: c * Math.cos(h), b: c * Math.sin(h) };
      };
    }
    case "ribbon": {
      const stops = cs.slice(0, 3);
      const hs = unwrap(stops.map(hue));
      return (u, v) => {
        const p = r.across ? u : v;
        const q = (r.across ? v : u) - 0.5;
        // Smooth curve through the middle color (quadratic Bézier, middle weighted to pass close to it).
        const w = [(1 - p) ** 2, 2 * p * (1 - p) * 1.6, p ** 2];
        const m = blend(stops, hs, w, r.vivid);
        return { ...m, l: m.l + q * r.tilt * TILT_SPAN };
      };
    }
  }
}

/** The solved field at any board size. */
export function recipeField(r: Recipe, cols: number, rows: number): Lab[] {
  // Plain four corners: exactly the classic blend (what the server rebuilds when shared).
  if (r.shape === "corners" && r.vivid <= 0)
    return bilinearField(r.colors.slice(0, 4).map(hexToLab) as [Lab, Lab, Lab, Lab], cols, rows);
  const s = sampler(r);
  const out: Lab[] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      out.push(intoGamut(s(cols === 1 ? 0.5 : x / (cols - 1), rows === 1 ? 0.5 : y / (rows - 1))));
  return out;
}

// ---------------------------------------------------------------- checking

export type Verdict = "clear" | "gentle" | "subtle" | "faint" | "ambiguous";
export const verdictOk = (v: Verdict) => v !== "faint" && v !== "ambiguous";

/** The Studio's readability rules, on the final tiles. */
export function studioVerdict(tiles: Lab[], cols: number, rows: number): Verdict {
  const q = fieldQuality(tiles, cols, rows);
  if (isAmbiguous(q)) return "ambiguous";
  if (q.minStep < 0.02) return "faint";
  return q.meanStep >= 0.08 ? "clear" : q.meanStep >= 0.05 ? "gentle" : "subtle";
}

export function checkRecipe(r: Recipe, cols: number, rows: number): Verdict {
  return studioVerdict(quantizeField(recipeField(r, cols, rows), cols, rows).map(hexToLab), cols, rows);
}

export interface GridSize {
  cols: number;
  rows: number;
}

// ---------------------------------------------------------------- Fix it

export interface Fix {
  recipe: Recipe;
  /** Plain-language summary of what changed. */
  summary: string;
}

const snapHex = (c: Lab) => labToHex(intoGamut(c));

function nudgeHex(hex: string, dl: number, dh: number, kc: number): string {
  const c = hexToLab(hex);
  const l = clamp(c.l + dl, 0.32, 0.95);
  const h = hue(c) + dh;
  const cc = Math.min(chroma(c) * kc, maxChroma(l, h) * 0.98);
  return snapHex({ l, a: cc * Math.cos(h), b: cc * Math.sin(h) });
}

function describe(from: Recipe, to: Recipe): string {
  const parts: string[] = [];
  if (Math.abs(to.vivid - from.vivid) > 0.01) parts.push(`blend to ${Math.round(to.vivid * 100)}%`);
  if (Math.abs(to.tilt - from.tilt) > 0.01) parts.push("light/dark tilt");
  if (Math.abs(to.bend - from.bend) > 0.01) parts.push("bend");
  const moved = to.colors.filter((c, i) => c !== from.colors[i]).length;
  if (moved) parts.push(moved === 1 ? "nudged 1 color" : `nudged ${moved} colors`);
  return parts.length ? `changed ${parts.join(", ")}` : "no change needed";
}

/**
 * The smallest change that makes the board pass at every size up to `target`
 * (and at `target` itself). Settings first (blend, tilt, bend), then the
 * smallest color nudges. Deterministic. Returns null if nothing small works.
 */
export function fixRecipe(r: Recipe, target: GridSize, sizes: readonly GridSize[]): Fix | null {
  const need = sizes.filter((s) => s.cols * s.rows <= target.cols * target.rows);
  const passes = (x: Recipe) => need.every((s) => verdictOk(checkRecipe(x, s.cols, s.rows)));
  if (passes(r)) return null;

  // 1. Settings only, smallest change first.
  const settings: Recipe[] = [];
  const steps = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
  for (const d of steps) {
    if (r.shape !== "rainbow")
      for (const vv of [r.vivid + d, r.vivid - d]) if (vv >= 0 && vv <= 1) settings.push({ ...r, vivid: round2(vv) });
    if (r.shape === "twotone" || r.shape === "rainbow" || r.shape === "ribbon")
      for (const t of [r.tilt + d, r.tilt - d]) if (t >= -1 && t <= 1) settings.push({ ...r, tilt: round2(t) });
    if (r.shape === "warped") for (const b of [r.bend - d, r.bend + d]) if (b >= 0 && b <= 1) settings.push({ ...r, bend: round2(b) });
  }
  for (const x of settings) if (passes(x)) return { recipe: x, summary: describe(r, x) };

  // 2. Nudge colors (mostly lightness — that's what stops edges cancelling), with or without the blend.
  const rng = new Rng(hashSeed("studio-fix", r.colors.join("")));
  const cost = (x: Recipe) =>
    x.colors.reduce((s, c, i) => s + deltaP(hexToLab(c), hexToLab(r.colors[i])), 0) + Math.abs(x.vivid - r.vivid) * 0.2 + Math.abs(x.tilt - r.tilt) * 0.1;
  let best: Recipe | null = null;
  let bestCost = Infinity;
  const vivids = r.shape === "rainbow" ? [r.vivid] : [r.vivid, 0.5];
  const tilts = r.shape === "corners" || r.shape === "warped" ? [r.tilt] : [r.tilt, r.tilt < 0 ? -1 : 1];
  for (const vv of vivids)
    for (const tt of tilts)
    for (let t = 0; t < 160; t++) {
      const scale = 0.25 + t / 160;
      const x: Recipe = {
        ...r,
        vivid: vv,
        tilt: tt,
        colors: r.colors.map((c) => nudgeHex(c, rng.range(-0.14, 0.14) * scale, rng.range(-0.3, 0.3) * scale, 1 + rng.range(-0.25, 0.25) * scale)),
      };
      const k = cost(x);
      if (k >= bestCost) continue;
      if (passes(x)) {
        best = x;
        bestCost = k;
      }
    }
  if (!best) return null;
  let out: Recipe = best;
  // Pull each color back toward the original while it still passes.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < out.colors.length; i++)
      for (const f of [0.5, 0.25]) {
        const a = hexToLab(out.colors[i]);
        const o = hexToLab(r.colors[i]);
        const colors = [...out.colors];
        colors[i] = snapHex({ l: a.l + (o.l - a.l) * f, a: a.a + (o.a - a.a) * f, b: a.b + (o.b - a.b) * f });
        const x: Recipe = { ...out, colors };
        if (passes(x)) out = x;
      }
  return { recipe: out, summary: describe(r, out) };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- Surprise me

/**
 * Surprise me: a fresh recipe of this shape that passes at EVERY size given,
 * so switching the preview size never breaks it. Falls back to the try that
 * passed at the most sizes.
 */
export function surpriseRecipe(shape: RecipeShape, seed: number, sizes: readonly GridSize[]): Recipe {
  const rng = new Rng(hashSeed("studio-surprise", seed));
  let best: { r: Recipe; score: number } | null = null;
  for (let roll = 0; roll < 40; roll++) {
    const n = SHAPE_COLORS[shape];
    // pickColors gives corners in ring order (TL, TR, BR, BL).
    let labs = pickColors(rng, n, { intensity: 1 });
    if (n === 4) {
      if (!edgesAgree(labs, 0.2)) continue;
      labs = [labs[0], labs[1], labs[3], labs[2]];
    }
    const r: Recipe = {
      shape,
      colors: labs.map(snapHex),
      vivid: shape === "rainbow" ? 1 : rng.bool() ? round2(rng.range(0.3, 0.7)) : 0,
      angle: Math.round(rng.range(0, 360) / 5) * 5,
      tilt: round2(rng.range(0.4, 1) * (rng.bool() ? 1 : -1)),
      bend: round2(rng.range(0.35, 0.85)),
      across: rng.bool(),
    };
    let score = 0;
    for (const s of sizes) if (verdictOk(checkRecipe(r, s.cols, s.rows))) score++;
    if (score === sizes.length) return r;
    if (!best || score > best.score) best = { r, score };
  }
  return best!.r;
}
