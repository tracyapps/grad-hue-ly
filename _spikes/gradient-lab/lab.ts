/**
 * grad[hue]ly — gradient lab (spike, not shipped)
 *
 * A throwaway playground for answering "why do the boards all feel alike?"
 * It imports the REAL engine for the baseline row, then lines up a pile of
 * alternative ways to make a board next to it:
 *
 *   recipes      → how the color surface is shaped (corners, mesh, radial…)
 *   palettes     → how the starting colors are picked (tetrad, neon, mono…)
 *   mixing space → what math blends them (OKLab, OKLCH, sRGB, paint…)
 *   easing       → how the fade is paced (even, eased, wavy…)
 *   pieces       → squares, rounded, pointy hex, flat hex
 *
 * Every board shows its numbers and which of the engine's quality gates it
 * would fail, so you can see exactly which rule is sanding the nuance off.
 *
 * Build:  npm run lab:build   (or open with vite: npm run lab)
 */

import {
  Rng,
  hashSeed,
  deltaP,
  inGamut,
  fitToGamut,
  labToHex,
  generateField,
  endlessParams,
  OPEN_MOOD,
  CHAPTER_MOODS,
  NEAR_TWIN_MIN,
  FAR_TWIN_MIN,
  MIN_STEP,
  type Lab,
} from "../../src/engine";
import { labToLinear, labToRgb, rgbToLab } from "../../src/engine/color";

// ============================================================ settings

type Shape = "square" | "rounded" | "hexPointy" | "hexFlat";
type Space = "oklab" | "oklch" | "oklchLong" | "vivid" | "srgb" | "linear" | "hsl" | "cielab" | "paint";
type Ease = "linear" | "smooth" | "smoother" | "easeIn" | "easeOut" | "wave" | "terrace";
type Scheme =
  | "any"
  | "tetrad"
  | "complement"
  | "triad"
  | "split"
  | "analogous"
  | "duotone"
  | "mono"
  | "wild"
  | "neonPop";
type Subtlety = "gentle" | "subtle" | "ethereal";

interface Opts {
  shape: Shape;
  gap: number; // 0..0.3 of a piece
  cols: number;
  rows: number;
  perRecipe: number;
  space: Space;
  ease: Ease;
  scheme: Scheme;
  /** How close picked colors go to the screen's most vivid possible (0.2..1). */
  intensity: number;
  /** Multiplies every tile's chroma after the fact (0.5..1.6). */
  chromaBoost: number;
  /** Stretches every board's colors away from its own average (0.4..1.8). */
  span: number;
  /** Slides the whole board lighter/darker. */
  lightShift: number;
  /** How far an anchor color reaches in mesh/radial boards (0.15..1.2). */
  radius: number;
  gamut: "fit" | "clip";
  subtlety: Subtlety;
  backdrop: "dark" | "mid" | "light";
  showNumbers: boolean;
  showGates: boolean;
  batch: number; // reroll counter
}

const DEFAULTS: Opts = {
  shape: "hexPointy",
  gap: 0.06,
  cols: 6,
  rows: 7,
  perRecipe: 4,
  space: "oklab",
  ease: "linear",
  scheme: "any",
  intensity: 0.8,
  chromaBoost: 1,
  span: 1,
  lightShift: 0,
  radius: 0.55,
  gamut: "fit",
  subtlety: "subtle",
  backdrop: "dark",
  showNumbers: true,
  showGates: true,
  batch: 1,
};

// ============================================================ color helpers

type V3 = [number, number, number];
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const deg = (rad: number) => ((rad * 180) / Math.PI + 360) % 360;

const lch = (l: number, c: number, hDeg: number): Lab => ({
  l,
  a: c * Math.cos((hDeg * Math.PI) / 180),
  b: c * Math.sin((hDeg * Math.PI) / 180),
});
const chromaOf = (c: Lab) => Math.hypot(c.a, c.b);
const hueOf = (c: Lab) => deg(Math.atan2(c.b, c.a));

/** Most vivid chroma the screen can show at this lightness + hue. */
function maxChroma(l: number, hDeg: number): number {
  let lo = 0;
  let hi = 0.42;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(lch(l, mid, hDeg))) lo = mid;
    else hi = mid;
  }
  return lo;
}

const toSrgb01 = (lin: number) =>
  lin <= 0.0031308 ? 12.92 * lin : 1.055 * Math.pow(Math.max(lin, 0), 1 / 2.4) - 0.055;
const fromSrgb01 = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToLab = (r: number, g: number, b: number): Lab =>
  rgbToLab({ r: clamp(toSrgb01(r), 0, 1) * 255, g: clamp(toSrgb01(g), 0, 1) * 255, b: clamp(toSrgb01(b), 0, 1) * 255 });

// --- CIELab (the "old" Lab, D65) via XYZ
function linToXyz(r: number, g: number, b: number): V3 {
  return [
    0.4124 * r + 0.3576 * g + 0.1805 * b,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    0.0193 * r + 0.1192 * g + 0.9505 * b,
  ];
}
function xyzToLin(x: number, y: number, z: number): V3 {
  return [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ];
}
const WHITE: V3 = [0.95047, 1, 1.08883];
const fLab = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fLabInv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

// --- HSL
function rgbToHsl(r: number, g: number, b: number): V3 {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToRgb(h: number, s: number, l: number): V3 {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

/**
 * The mixing spaces. Each one turns a color into numbers, and back. Blending
 * happens on the numbers — that's the whole difference between them.
 * `hue` = which slot (if any) is an angle that must travel around the wheel.
 */
interface SpaceDef {
  label: string;
  note: string;
  to: (c: Lab) => V3;
  from: (v: V3) => Lab;
  hue?: number;
  longWay?: boolean;
}

const SPACES: Record<Space, SpaceDef> = {
  oklab: {
    label: "OKLab",
    note: "What the game uses now. Perceptually even; mixes through softer, grayer middles.",
    to: (c) => [c.l, c.a, c.b],
    from: ([l, a, b]) => ({ l, a, b }),
  },
  oklch: {
    label: "OKLCH (short hue)",
    note: "Travels around the color wheel instead of through it. Middles stay vivid.",
    to: (c) => [c.l, chromaOf(c), hueOf(c)],
    from: ([l, c, h]) => lch(l, Math.max(0, c), h),
    hue: 2,
  },
  oklchLong: {
    label: "OKLCH (long hue)",
    note: "Goes the LONG way round — rainbows appear between two close colors.",
    to: (c) => [c.l, chromaOf(c), hueOf(c)],
    from: ([l, c, h]) => lch(l, Math.max(0, c), h),
    hue: 2,
    longWay: true,
  },
  vivid: {
    label: "OKLab + kept chroma",
    note: "OKLab blend, then chroma restored to the corners' average. No gray dip.",
    to: (c) => [c.l, c.a, c.b],
    from: ([l, a, b]) => ({ l, a, b }),
  },
  srgb: {
    label: "sRGB (CSS default)",
    note: "Plain RGB numbers — the classic web gradient. Murky, sometimes lovely, uneven steps.",
    to: (c) => {
      const { r, g, b } = labToRgb(c);
      return [r / 255, g / 255, b / 255];
    },
    from: ([r, g, b]) => rgbToLab({ r: clamp(r, 0, 1) * 255, g: clamp(g, 0, 1) * 255, b: clamp(b, 0, 1) * 255 }),
  },
  linear: {
    label: "Linear light RGB",
    note: "How light physically adds. Bright, airy middles; dark ends race by.",
    to: (c) => {
      const l = labToLinear(c);
      return [l.r, l.g, l.b];
    },
    from: ([r, g, b]) => linToLab(r, g, b),
  },
  hsl: {
    label: "HSL",
    note: "Designer-tool hue wheel. Punchy but lightness wobbles (yellow glows, blue sinks).",
    to: (c) => {
      const { r, g, b } = labToRgb(c);
      return rgbToHsl(r / 255, g / 255, b / 255);
    },
    from: ([h, s, l]) => {
      const [r, g, b] = hslToRgb(((h % 360) + 360) % 360, clamp(s, 0, 1), clamp(l, 0, 1));
      return rgbToLab({ r: r * 255, g: g * 255, b: b * 255 });
    },
    hue: 0,
  },
  cielab: {
    label: "CIELab (1976)",
    note: "The Photoshop-era Lab. Blues drift purple mid-blend.",
    to: (c) => {
      const l = labToLinear(c);
      const [x, y, z] = linToXyz(l.r, l.g, l.b);
      const fx = fLab(x / WHITE[0]);
      const fy = fLab(y / WHITE[1]);
      const fz = fLab(z / WHITE[2]);
      return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    },
    from: ([L, A, B]) => {
      const fy = (L + 16) / 116;
      const x = WHITE[0] * fLabInv(fy + A / 500);
      const y = WHITE[1] * fLabInv(fy);
      const z = WHITE[2] * fLabInv(fy - B / 200);
      const [r, g, b] = xyzToLin(x, y, z);
      return linToLab(r, g, b);
    },
  },
  paint: {
    label: "Paint (Kubelka–Munk-ish)",
    note: "Mixes like pigment, not light: richer, darker, more 'stained glass' middles.",
    to: (c) => {
      const l = labToLinear(c);
      const ks = (R: number) => {
        const r = clamp(R, 0.002, 1);
        return ((1 - r) * (1 - r)) / (2 * r);
      };
      return [ks(l.r), ks(l.g), ks(l.b)];
    },
    from: ([a, b, c]) => {
      const back = (k: number) => {
        const kk = Math.max(0, k);
        return 1 + kk - Math.sqrt(kk * kk + 2 * kk);
      };
      return linToLab(back(a), back(b), back(c));
    },
  },
};

/** Weighted blend of any number of colors in a given space. */
function mixN(colors: Lab[], weights: number[], space: Space): Lab {
  const def = SPACES[space];
  const vs = colors.map(def.to);
  let wsum = 0;
  for (const w of weights) wsum += w;
  if (def.hue !== undefined) {
    // Unwrap the angles relative to the first color so blends travel the
    // short (or long) way around, consistently.
    const h0 = vs[0][def.hue];
    for (let i = 1; i < vs.length; i++) {
      let d = ((vs[i][def.hue] - h0 + 540) % 360) - 180;
      if (def.longWay && Math.abs(d) > 1) d = d > 0 ? d - 360 : d + 360;
      vs[i][def.hue] = h0 + d;
    }
    // Gray colors have no real hue — borrow it from the most colorful one.
  }
  const out: V3 = [0, 0, 0];
  for (let i = 0; i < vs.length; i++)
    for (let k = 0; k < 3; k++) out[k] += (vs[i][k] * weights[i]) / (wsum || 1);
  let lab = def.from(out);
  if (space === "vivid") {
    let cWant = 0;
    for (let i = 0; i < colors.length; i++) cWant += (chromaOf(colors[i]) * weights[i]) / (wsum || 1);
    const cNow = chromaOf(lab);
    if (cNow > 1e-4) lab = { l: lab.l, a: (lab.a * cWant) / cNow, b: (lab.b * cWant) / cNow };
  }
  return lab;
}

// ============================================================ easing

const EASES: Record<Ease, { label: string; note: string; f: (t: number) => number }> = {
  linear: { label: "Even", note: "Same step everywhere (the game today).", f: (t) => t },
  smooth: { label: "Smoothstep", note: "Lingers at the edges, rushes the middle.", f: (t) => t * t * (3 - 2 * t) },
  smoother: {
    label: "Smootherstep",
    note: "Stronger linger — edges nearly flat, a bright band through the middle.",
    f: (t) => t * t * t * (t * (6 * t - 15) + 10),
  },
  easeIn: { label: "Ease in", note: "Starts slow, ends fast — one side is the hard side.", f: (t) => t * t },
  easeOut: { label: "Ease out", note: "Fast start, long quiet tail.", f: (t) => 1 - (1 - t) * (1 - t) },
  wave: {
    label: "Breathing wave",
    note: "Speeds up and slows down twice — rhythm instead of a ramp.",
    f: (t) => t - Math.sin(t * TAU * 2) / (TAU * 2) * 0.85,
  },
  terrace: {
    label: "Soft terraces",
    note: "Gentle shelves with quicker climbs between. Very I-Love-Hue-late-pack.",
    f: (t) => {
      const n = 3;
      const x = t * n;
      const i = Math.floor(Math.min(x, n - 1e-9));
      const f = x - i;
      return (i + 0.35 * f + 0.65 * f * f * (3 - 2 * f)) / n;
    },
  },
};

// ============================================================ palettes

const SCHEME_LABELS: Record<Scheme, string> = {
  any: "Any (random per board)",
  tetrad: "Tetrad — 4 hues around the wheel",
  complement: "Complements",
  triad: "Triad",
  split: "Split complement",
  analogous: "Analogous neighbors",
  duotone: "Duotone (2 hues, light vs deep)",
  mono: "Monochrome (one hue, light + chroma)",
  wild: "Wild (4 random)",
  neonPop: "Neon pop (max chroma, like your screenshot)",
};
const REAL_SCHEMES = (Object.keys(SCHEME_LABELS) as Scheme[]).filter((s) => s !== "any");

/**
 * Pick `n` colors for a scheme. Colors are returned "around the ring", so
 * for corners the order maps TL → TR → BR → BL (neighbors sit beside each
 * other, opposites sit across the diagonal — like the screenshot).
 */
function pickColors(rng: Rng, scheme: Scheme, n: number, intensity: number): Lab[] {
  const s = scheme === "any" ? rng.pick(REAL_SCHEMES) : scheme;
  const base = rng.range(0, 360);
  const dir = rng.bool() ? 1 : -1;
  let hues: number[];
  switch (s) {
    case "tetrad":
    case "neonPop":
      hues = Array.from({ length: n }, (_, i) => base + dir * (360 / n) * i + rng.range(-18, 18));
      break;
    case "complement":
      hues = Array.from({ length: n }, (_, i) => base + (i % 2) * 180 + rng.range(-25, 25));
      break;
    case "triad":
      hues = Array.from({ length: n }, (_, i) => base + dir * 120 * (i % 3) + rng.range(-15, 15));
      break;
    case "split":
      hues = Array.from({ length: n }, (_, i) => base + [0, 150, 210, 30][i % 4] * dir + rng.range(-10, 10));
      break;
    case "analogous":
      hues = Array.from({ length: n }, (_, i) => base + dir * rng.range(18, 32) * i);
      break;
    case "duotone":
      hues = Array.from({ length: n }, (_, i) => base + (i % 2 ? rng.range(40, 140) * dir : rng.range(-10, 10)));
      break;
    case "mono":
      hues = Array.from({ length: n }, () => base + rng.range(-14, 14));
      break;
    default:
      hues = Array.from({ length: n }, () => rng.range(0, 360));
  }

  // Lightness: give every set a real light/dark story, but vary which one.
  const pattern = rng.int(3);
  return hues.map((h, i) => {
    let l: number;
    if (s === "neonPop") l = rng.range(0.62, 0.86);
    else if (s === "mono" || s === "duotone") l = i % 2 ? rng.range(0.38, 0.55) : rng.range(0.78, 0.94);
    else if (pattern === 0) l = rng.range(0.5, 0.88);
    else if (pattern === 1) l = i === 0 ? rng.range(0.82, 0.93) : i === 2 ? rng.range(0.42, 0.55) : rng.range(0.6, 0.78);
    else l = rng.range(0.62, 0.8);
    const hh = ((h % 360) + 360) % 360;
    const cMax = maxChroma(l, hh);
    let k = s === "neonPop" ? 1 : intensity * rng.range(0.72, 1);
    if (s === "mono") k *= i % 3 === 1 ? 0.35 : 1;
    return lch(l, cMax * clamp(k, 0, 1), hh);
  });
}

// ============================================================ recipes

/** A recipe returns a continuous color field: (u, v) in [0,1]² → color. */
type Sampler = (u: number, v: number) => Lab;

interface RecipeCtx {
  rng: Rng;
  o: Opts;
  seed: number;
}

interface Recipe {
  id: string;
  name: string;
  blurb: string;
  /** Does the mixing-space setting affect this recipe? */
  usesSpace: boolean;
  make: (ctx: RecipeCtx) => Sampler;
}

/** Bilinear lookup inside a rectangular grid of colors (for the engine). */
function gridSampler(labs: Lab[], cols: number, rows: number): Sampler {
  return (u, v) => {
    const fx = clamp(u, 0, 1) * (cols - 1);
    const fy = clamp(v, 0, 1) * (rows - 1);
    const x0 = Math.min(cols - 2, Math.floor(fx));
    const y0 = Math.min(rows - 2, Math.floor(fy));
    const tx = fx - Math.max(0, x0);
    const ty = fy - Math.max(0, y0);
    const at = (x: number, y: number) => labs[clamp(y, 0, rows - 1) * cols + clamp(x, 0, cols - 1)];
    const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
    const cs = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
    return mixN(cs, w, "oklab");
  };
}

/** Classic four-corner blend: corners TL, TR, BR, BL (ring order). */
function cornerSampler(ring: Lab[], space: Space): Sampler {
  const [tl, tr, br, bl] = ring;
  return (u, v) => mixN([tl, tr, bl, br], [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], space);
}

const SUBTLETY_STEP_NOTE: Record<Subtlety, string> = {
  gentle: "gentle",
  subtle: "subtle",
  ethereal: "ethereal",
};

const RECIPES: Recipe[] = [
  {
    id: "engine",
    name: "Today's engine",
    blurb:
      "The real generateField() + Endless params, random chapter mood. A near-flat sheet through color space with even steps.",
    usesSpace: false,
    make: ({ rng, o }) => {
      const mood = rng.int(CHAPTER_MOODS.length);
      const p = endlessParams(o.cols, o.rows, o.subtlety, mood);
      const f = generateField(rng, { cols: p.cols, rows: p.rows, step: p.step, twist: p.twist, mood: p.mood });
      return gridSampler(f.labs, p.cols, p.rows);
    },
  },
  {
    id: "studioSurprise",
    name: "Studio “surprise me” today",
    blurb: "Exactly what the Studio button does: engine corners from OPEN_MOOD at step 0.06, then a plain corner blend.",
    usesSpace: false,
    make: ({ rng }) => {
      const f = generateField(rng, { cols: 7, rows: 9, step: 0.06, twist: [0.3, 0.8], mood: OPEN_MOOD });
      const [tl, tr, bl, br] = f.corners;
      return cornerSampler([tl, tr, br, bl], "oklab");
    },
  },
  {
    id: "corners",
    name: "Four corners, free picks",
    blurb: "I Love Hue's own trick: pick 4 corner colors from a palette scheme and blend. Uses your mixing space.",
    usesSpace: true,
    make: ({ rng, o }) => cornerSampler(pickColors(rng, o.scheme, 4, o.intensity), o.space),
  },
  {
    id: "mesh",
    name: "Mesh / color pools",
    blurb:
      "3–6 color 'pools' dropped anywhere (even off the board), each fading out over the fade radius. Like a Figma mesh gradient.",
    usesSpace: true,
    make: ({ rng, o }) => {
      const n = 3 + rng.int(4);
      const cols = pickColors(rng, o.scheme, n, o.intensity);
      const pts = cols.map(() => [rng.range(-0.25, 1.25), rng.range(-0.25, 1.25)] as const);
      const r = o.radius;
      return (u, v) => {
        const w = pts.map(([x, y]) => Math.exp(-((x - u) ** 2 + (y - v) ** 2) / (r * r)) + 1e-6);
        return mixN(cols, w, o.space);
      };
    },
  },
  {
    id: "radial",
    name: "Radial bloom",
    blurb: "A glowing center color (maybe off the board) blooming out into two edge colors. Fade radius sets the bloom size.",
    usesSpace: true,
    make: ({ rng, o }) => {
      const [inner, a, b] = pickColors(rng, o.scheme, 3, o.intensity);
      const fx = rng.range(-0.2, 1.2);
      const fy = rng.range(-0.2, 1.2);
      const theta = rng.range(0, TAU);
      const R = o.radius * 1.6;
      return (u, v) => {
        const d = Math.hypot(u - fx, v - fy);
        const t = clamp(d / R, 0, 1);
        const ang = Math.atan2(v - fy, u - fx);
        const side = (Math.cos(ang - theta) + 1) / 2;
        return mixN([inner, a, b], [1 - t, t * side, t * (1 - side)], o.space);
      };
    },
  },
  {
    id: "angled",
    name: "Angled two-tone + light",
    blurb: "A two-color gradient at any angle (not just across/down), with lightness running the other way.",
    usesSpace: true,
    make: ({ rng, o }) => {
      const [a, b] = pickColors(rng, o.scheme, 2, o.intensity);
      const th = rng.range(0, TAU);
      const dx = Math.cos(th);
      const dy = Math.sin(th);
      const reach = Math.abs(dx) + Math.abs(dy);
      const lightSpan = rng.range(0.18, 0.4) * (rng.bool() ? 1 : -1);
      return (u, v) => {
        const p = ((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5;
        const q = ((u - 0.5) * -dy + (v - 0.5) * dx) / reach;
        const c = mixN([a, b], [1 - p, p], o.space);
        return { ...c, l: c.l + q * lightSpan };
      };
    },
  },
  {
    id: "ribbon",
    name: "Multi-stop ribbon",
    blurb: "3–4 color stops flowing smoothly along one axis (a curve, not a straight line), lightness on the other.",
    usesSpace: true,
    make: ({ rng, o }) => {
      const n = 3 + rng.int(2);
      const stops = pickColors(rng, o.scheme, n, o.intensity);
      const across = rng.bool();
      const lightSpan = rng.range(0.15, 0.35) * (rng.bool() ? 1 : -1);
      const binom = (k: number) => {
        let r = 1;
        for (let i = 1; i <= k; i++) r = (r * (n - i)) / i;
        return r;
      };
      return (u, v) => {
        const p = across ? u : v;
        const q = across ? v : u;
        // Bezier weights: one smooth curve through color space, no corners.
        const w = stops.map((_, k) => binom(k) * p ** k * (1 - p) ** (n - 1 - k));
        const c = mixN(stops, w, o.space);
        return { ...c, l: c.l + (q - 0.5) * lightSpan };
      };
    },
  },
  {
    id: "warped",
    name: "Warped corners (flowing)",
    blurb: "Four corners again, but the board's coordinates are gently bent, so the color lines curve like silk.",
    usesSpace: true,
    make: ({ rng, o }) => {
      const base = cornerSampler(pickColors(rng, o.scheme, 4, o.intensity), o.space);
      const amp = rng.range(0.07, 0.14);
      const f = rng.range(0.5, 1.1);
      const p1 = rng.range(0, TAU);
      const p2 = rng.range(0, TAU);
      return (u, v) =>
        base(
          clamp(u + amp * Math.sin(TAU * f * v + p1), 0, 1),
          clamp(v + amp * Math.sin(TAU * f * u + p2), 0, 1),
        );
    },
  },
  {
    id: "conic",
    name: "Conic hue wheel",
    blurb: "Hue spins around a point off to one side; lightness by distance. The full-wheel PRISM look, no seams.",
    usesSpace: false,
    make: ({ rng, o }) => {
      const side = rng.int(4);
      const cx = side === 0 ? -0.35 : side === 1 ? 1.35 : rng.range(0.2, 0.8);
      const cy = side === 2 ? -0.35 : side === 3 ? 1.35 : rng.range(0.2, 0.8);
      const h0 = rng.range(0, 360);
      const spin = rng.range(0.7, 1.4) * (rng.bool() ? 1 : -1);
      const lA = rng.range(0.58, 0.72);
      const lB = rng.range(0.78, 0.9);
      const flip = rng.bool();
      return (u, v) => {
        const ang = Math.atan2(v - cy, u - cx);
        const d = clamp(Math.hypot(u - cx, v - cy) / 1.6, 0, 1);
        const l = flip ? lerp(lA, lB, d) : lerp(lB, lA, d);
        const h = (h0 + deg(ang) * spin + 720) % 360;
        return lch(l, maxChroma(l, h) * o.intensity * 0.9, h);
      };
    },
  },
];

// ============================================================ layouts

interface Cell {
  /** Center in drawing units. */
  x: number;
  y: number;
  /** Normalized sampling position. */
  u: number;
  v: number;
  /** Polygon points (drawing units, relative to center). */
  poly: Array<[number, number]>;
}

interface Layout {
  cells: Cell[];
  width: number;
  height: number;
  /** Index pairs that touch. */
  adj: Array<[number, number]>;
  /** Center-to-center distance of touching pieces (for twin "how far apart"). */
  pitch: number;
}

const layoutCache = new Map<string, Layout>();

function makeLayout(shape: Shape, cols: number, rows: number): Layout {
  const key = `${shape}|${cols}|${rows}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const cells: Cell[] = [];
  const adj: Array<[number, number]> = [];
  const idx = (c: number, r: number) => (c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c);
  let pitch = 1;

  if (shape === "square" || shape === "rounded") {
    const s = 1;
    const half = s / 2;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        cells.push({
          x: c * s + half,
          y: r * s + half,
          u: cols === 1 ? 0.5 : c / (cols - 1),
          v: rows === 1 ? 0.5 : r / (rows - 1),
          poly: [
            [-half, -half],
            [half, -half],
            [half, half],
            [-half, half],
          ],
        });
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        if (c < cols - 1) adj.push([idx(c, r), idx(c + 1, r)]);
        if (r < rows - 1) adj.push([idx(c, r), idx(c, r + 1)]);
      }
    pitch = s;
  } else {
    const s = 1; // hex "radius"
    const pointy = shape === "hexPointy";
    const w = pointy ? Math.sqrt(3) * s : 2 * s;
    const h = pointy ? 2 * s : Math.sqrt(3) * s;
    const poly: Array<[number, number]> = [];
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k + (pointy ? Math.PI / 6 : 0);
      poly.push([s * Math.cos(a), s * Math.sin(a)]);
    }
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const x = pointy ? c * w + (r % 2 ? w / 2 : 0) + w / 2 : c * 1.5 * s + s;
        const y = pointy ? r * 1.5 * s + s : r * h + (c % 2 ? h / 2 : 0) + h / 2;
        cells.push({ x, y, u: 0, v: 0, poly });
      }
    // Neighbors (odd-row offset for pointy, odd-column offset for flat).
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = idx(c, r);
        const ns: Array<[number, number]> = pointy
          ? r % 2 === 0
            ? [[c + 1, r], [c - 1, r + 1], [c, r + 1]]
            : [[c + 1, r], [c, r + 1], [c + 1, r + 1]]
          : c % 2 === 0
            ? [[c, r + 1], [c + 1, r - 1], [c + 1, r]]
            : [[c, r + 1], [c + 1, r], [c + 1, r + 1]];
        for (const [nc, nr] of ns) {
          const j = idx(nc, nr);
          if (j >= 0) adj.push([i, j]);
        }
      }
    pitch = pointy ? w : Math.sqrt(3) * s;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of cells) {
    minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
  }
  for (const c of cells) {
    c.u = maxX > minX ? (c.x - minX) / (maxX - minX) : 0.5;
    c.v = maxY > minY ? (c.y - minY) / (maxY - minY) : 0.5;
  }
  let w = 0, h = 0;
  for (const c of cells)
    for (const [px, py] of c.poly) {
      w = Math.max(w, c.x + px);
      h = Math.max(h, c.y + py);
    }
  const out = { cells, width: w, height: h, adj, pitch };
  layoutCache.set(key, out);
  return out;
}

// ============================================================ boards

interface Board {
  recipe: Recipe;
  seed: number;
  layout: Layout;
  /** Raw (before gamut handling) and shown colors. */
  raw: Lab[];
  labs: Lab[];
  hex: string[];
  m: Metrics;
  gates: string[];
  /** The exact settings that made it (so favorites rebuild it). */
  opts: Opts;
}

function sampleBoard(recipe: Recipe, seed: number, o: Opts, samplerOverride?: Sampler): Board {
  const layout = makeLayout(o.shape, o.cols, o.rows);
  const rng = new Rng(seed);
  const sampler = samplerOverride ?? recipe.make({ rng, o, seed });
  const ease = EASES[o.ease].f;
  let raw = layout.cells.map((c) => sampler(ease(c.u), ease(c.v)));

  // Universal dials: span (contrast around the board's own average),
  // chroma boost, lightness slide.
  if (o.span !== 1 || o.chromaBoost !== 1 || o.lightShift !== 0) {
    const mean = raw.reduce((s, c) => ({ l: s.l + c.l, a: s.a + c.a, b: s.b + c.b }), { l: 0, a: 0, b: 0 });
    mean.l /= raw.length; mean.a /= raw.length; mean.b /= raw.length;
    raw = raw.map((c) => {
      const l = mean.l + (c.l - mean.l) * o.span + o.lightShift;
      const a = (mean.a + (c.a - mean.a) * o.span) * o.chromaBoost;
      const b = (mean.b + (c.b - mean.b) * o.span) * o.chromaBoost;
      return { l: clamp(l, 0.02, 0.99), a, b };
    });
  }
  raw = raw.map((c) => (c.l > 0.995 || c.l < 0.01 ? { ...c, l: clamp(c.l, 0.01, 0.995) } : c));
  const labs =
    o.gamut === "fit"
      ? raw.map((c) => fitToGamut(c))
      : raw.map((c) => {
          const { r, g, b } = labToRgb(c); // channel clamp
          return rgbToLab({ r, g, b });
        });
  const hex = labs.map(labToHex);
  const m = metrics(labs, raw, layout);
  return { recipe, seed, layout, raw, labs, hex, m, gates: gates(m), opts: { ...o } };
}

// ============================================================ metrics + gates

interface Metrics {
  meanStep: number;
  minStep: number;
  maxStep: number;
  /** Biggest step ÷ smallest step between touching pieces. */
  unevenness: number;
  nearTwin: number;
  farTwin: number;
  meanChroma: number;
  maxChroma: number;
  minL: number;
  maxL: number;
  hueRange: number;
  outOfGamut: number;
  muddy: number;
}

/** Copied from field.ts (not exported): dark yellows/oranges read as mud. */
function isMuddy(lab: Lab): boolean {
  const c = chromaOf(lab);
  if (c < 0.03) return false;
  const h = hueOf(lab);
  if (h >= 75 && h <= 115) return lab.l < 0.64;
  if (h >= 55 && h < 75) return lab.l < 0.57;
  if (h >= 40 && h < 55) return lab.l < 0.46;
  return false;
}

function hueRange(hues: number[]): number {
  if (hues.length < 2) return 0;
  const s = [...hues].sort((a, b) => a - b);
  let gap = 360 - s[s.length - 1] + s[0];
  for (let i = 1; i < s.length; i++) gap = Math.max(gap, s[i] - s[i - 1]);
  return 360 - gap;
}

function metrics(labs: Lab[], raw: Lab[], L: Layout): Metrics {
  let sum = 0, min = Infinity, max = 0;
  const adjSet = new Set<number>();
  for (const [i, j] of L.adj) {
    const d = deltaP(labs[i], labs[j]);
    sum += d; min = Math.min(min, d); max = Math.max(max, d);
    adjSet.add(i * 10000 + j);
  }
  const mean = sum / Math.max(1, L.adj.length);
  let near = Infinity, far = Infinity;
  for (let i = 0; i < labs.length; i++)
    for (let j = i + 1; j < labs.length; j++) {
      if (adjSet.has(i * 10000 + j)) continue;
      const dist = Math.hypot(L.cells[i].x - L.cells[j].x, L.cells[i].y - L.cells[j].y) / L.pitch;
      const d = deltaP(labs[i], labs[j]);
      if (dist >= 2.95) far = Math.min(far, d);
      else near = Math.min(near, d);
    }
  const per = Math.max(mean, 1e-9);
  let cs = 0, cm = 0, lo = 1, hi = 0, oog = 0, mud = 0;
  const hues: number[] = [];
  labs.forEach((c, i) => {
    const ch = chromaOf(c);
    cs += ch; cm = Math.max(cm, ch);
    lo = Math.min(lo, c.l); hi = Math.max(hi, c.l);
    if (ch >= 0.03) hues.push(hueOf(c));
    if (!inGamut(raw[i], 0)) oog++;
    if (isMuddy(c)) mud++;
  });
  return {
    meanStep: mean,
    minStep: Number.isFinite(min) ? min : 0,
    maxStep: max,
    unevenness: max / Math.max(min, 1e-9),
    nearTwin: Number.isFinite(near) ? near / per : 9,
    farTwin: Number.isFinite(far) ? far / per : 9,
    meanChroma: cs / labs.length,
    maxChroma: cm,
    minL: lo,
    maxL: hi,
    hueRange: hueRange(hues),
    outOfGamut: oog,
    muddy: mud,
  };
}

/** The engine's own rules (field.ts + difficulty.ts), applied to any board. */
function gates(m: Metrics): string[] {
  const out: string[] = [];
  if (m.maxChroma > 0.2) out.push(`chroma > 0.20 (has ${m.maxChroma.toFixed(2)})`);
  if (m.minL < 0.28 || m.maxL > 0.97) out.push(`lightness outside 0.28–0.97`);
  if (m.muddy) out.push(`${m.muddy} “mud” tiles`);
  if (m.outOfGamut) out.push(`${m.outOfGamut} tiles off-screen (gamut)`);
  if (m.meanStep < MIN_STEP) out.push(`mean step < ${MIN_STEP}`);
  if (m.nearTwin < NEAR_TWIN_MIN || m.farTwin < FAR_TWIN_MIN) out.push(`look-alike twins`);
  if (m.unevenness > 3) out.push(`uneven steps (${m.unevenness.toFixed(1)}×)`);
  if (m.hueRange > 220) out.push(`hue range > 220°`);
  return out;
}

// ============================================================ variety score

/** 3×3 fingerprint of a board, for "how different are these boards?" */
function fingerprint(b: Board): Lab[] {
  const L = b.layout;
  const pts: Lab[] = [];
  for (const v of [0, 0.5, 1])
    for (const u of [0, 0.5, 1]) {
      let best = 0, bd = Infinity;
      L.cells.forEach((c, i) => {
        const d = (c.u - u) ** 2 + (c.v - v) ** 2;
        if (d < bd) { bd = d; best = i; }
      });
      pts.push(b.labs[best]);
    }
  return pts;
}

/** Boards look "the same" if a rotation/flip of one matches the other. */
const SYMS = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
  [2, 1, 0, 5, 4, 3, 8, 7, 6],
  [6, 7, 8, 3, 4, 5, 0, 1, 2],
  [8, 7, 6, 5, 4, 3, 2, 1, 0],
  [0, 3, 6, 1, 4, 7, 2, 5, 8],
  [8, 5, 2, 7, 4, 1, 6, 3, 0],
];

function variety(boards: Board[]) {
  const fps = boards.map(fingerprint);
  const dist = (a: Lab[], b: Lab[]) =>
    Math.min(...SYMS.map((p) => p.reduce((s, k, i) => s + deltaP(a[i], b[k]), 0) / 9));
  const nn: number[] = fps.map((a, i) => Math.min(...fps.map((b, j) => (i === j ? Infinity : dist(a, b)))));
  nn.sort((a, b) => a - b);
  const bins = new Set<number>();
  let chroma = 0;
  let lo = 1, hi = 0;
  let count = 0;
  for (const b of boards)
    for (const c of b.labs) {
      const ch = chromaOf(c);
      chroma += ch; count++;
      lo = Math.min(lo, c.l); hi = Math.max(hi, c.l);
      if (ch > 0.04) bins.add(Math.floor(hueOf(c) / 15));
    }
  return {
    medianNearest: nn[Math.floor(nn.length / 2)],
    lookAlikes: nn.filter((d) => d < 0.09).length,
    hueCoverage: bins.size / 24,
    meanChroma: chroma / count,
    lightRange: [lo, hi] as [number, number],
  };
}

// ============================================================ rendering

const svgNS = "http://www.w3.org/2000/svg";

function boardSvg(b: Board, o: Opts, px: number, colors = b.hex): SVGSVGElement {
  const L = b.layout;
  const pad = 0.06;
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `${-pad} ${-pad} ${L.width + 2 * pad} ${L.height + 2 * pad}`);
  svg.setAttribute("width", String(px));
  svg.setAttribute("height", String(Math.round((px * (L.height + 2 * pad)) / (L.width + 2 * pad))));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const k = 1 - o.gap;
  L.cells.forEach((c, i) => {
    if (o.shape === "square" || o.shape === "rounded") {
      const r = document.createElementNS(svgNS, "rect");
      const s = k;
      r.setAttribute("x", String(c.x - s / 2));
      r.setAttribute("y", String(c.y - s / 2));
      r.setAttribute("width", String(s));
      r.setAttribute("height", String(s));
      if (o.shape === "rounded") r.setAttribute("rx", String(0.18 * s));
      r.setAttribute("fill", colors[i]);
      svg.appendChild(r);
    } else {
      const p = document.createElementNS(svgNS, "polygon");
      p.setAttribute("points", c.poly.map(([x, y]) => `${(c.x + x * k).toFixed(4)},${(c.y + y * k).toFixed(4)}`).join(" "));
      p.setAttribute("fill", colors[i]);
      svg.appendChild(p);
    }
  });
  return svg;
}

const f2 = (n: number) => n.toFixed(3).replace(/^0/, "");

function describe(b: Board): string {
  const m = b.m;
  return `${b.recipe.name}, seed ${b.seed}. Mean step ${f2(m.meanStep)}, smallest ${f2(m.minStep)}, ` +
    `${m.unevenness.toFixed(1)} times uneven, mean chroma ${f2(m.meanChroma)}. ` +
    (b.gates.length ? `Would fail: ${b.gates.join("; ")}.` : "Passes every engine gate.");
}

function numbersLine(b: Board): string {
  const m = b.m;
  return `step ${f2(m.meanStep)} · min ${f2(m.minStep)} · ${m.unevenness.toFixed(1)}× · C ${f2(m.meanChroma)}/${f2(m.maxChroma)}`;
}

// ============================================================ favorites

interface Fav {
  recipe: string;
  seed: number;
  opts: Partial<Opts>;
  note: string;
}
const FAV_KEY = "gradlab.favs.v1";
function loadFavs(): Fav[] {
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
  } catch {
    return [];
  }
}
let favs: Fav[] = loadFavs();
function saveFavs() {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(favs));
  } catch {
    /* private mode etc. — favorites just won't persist */
  }
}
const favKey = (recipe: string, seed: number, o: Opts) =>
  `${recipe}|${seed}|${o.space}|${o.ease}|${o.scheme}|${o.intensity}|${o.span}|${o.chromaBoost}|${o.radius}`;
const isFav = (b: Board) => favs.some((f) => favKey(f.recipe, f.seed, { ...o, ...f.opts } as Opts) === favKey(b.recipe.id, b.seed, b.opts));

function snapshot(o: Opts): Partial<Opts> {
  const { shape, gap, cols, rows, space, ease, scheme, intensity, chromaBoost, span, lightShift, radius, gamut, subtlety } = o;
  return { shape, gap, cols, rows, space, ease, scheme, intensity, chromaBoost, span, lightShift, radius, gamut, subtlety };
}

// ============================================================ app

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
let o: Opts = { ...DEFAULTS };
let enabled = new Set(RECIPES.map((r) => r.id));

function seedFor(section: string, recipe: string, i: number) {
  return hashSeed("lab", section, recipe, i, o.batch);
}

function card(b: Board, label?: string): HTMLElement {
  const fig = document.createElement("figure");
  fig.className = "card";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "board-btn";
  open.setAttribute("aria-label", `Enlarge: ${describe(b)}`);
  open.appendChild(boardSvg(b, o, 200));
  open.addEventListener("click", () => openZoom(b));
  fig.appendChild(open);

  const cap = document.createElement("figcaption");
  const top = document.createElement("div");
  top.className = "cap-top";
  const name = document.createElement("span");
  name.className = "cap-name";
  name.textContent = label ?? `#${b.seed % 1000}`;
  top.appendChild(name);
  top.appendChild(favButton(b));
  cap.appendChild(top);
  if (o.showNumbers) {
    const nums = document.createElement("div");
    nums.className = "nums";
    nums.textContent = numbersLine(b);
    cap.appendChild(nums);
  }
  if (o.showGates) {
    const g = document.createElement("ul");
    g.className = "gates";
    if (!b.gates.length) {
      const li = document.createElement("li");
      li.className = "ok";
      li.textContent = "passes engine gates";
      g.appendChild(li);
    } else
      for (const t of b.gates) {
        const li = document.createElement("li");
        li.textContent = t;
        g.appendChild(li);
      }
    cap.appendChild(g);
  }
  fig.appendChild(cap);
  return fig;
}

function favButton(b: Board): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fav";
  const on = isFav(b);
  btn.setAttribute("aria-pressed", String(on));
  btn.setAttribute("aria-label", on ? "Remove from favorites" : "Add to favorites");
  btn.textContent = on ? "★" : "☆";
  btn.addEventListener("click", () => {
    const key = favKey(b.recipe.id, b.seed, b.opts);
    const at = favs.findIndex((f) => favKey(f.recipe, f.seed, { ...o, ...f.opts } as Opts) === key);
    if (at >= 0) favs.splice(at, 1);
    else favs.push({ recipe: b.recipe.id, seed: b.seed, opts: snapshot(b.opts), note: "" });
    saveFavs();
    renderFavs();
    const now = at < 0;
    btn.setAttribute("aria-pressed", String(now));
    btn.setAttribute("aria-label", now ? "Remove from favorites" : "Add to favorites");
    btn.textContent = now ? "★" : "☆";
  });
  return btn;
}

function renderRecipes() {
  const host = $("#recipes");
  host.replaceChildren();
  for (const r of RECIPES) {
    if (!enabled.has(r.id)) continue;
    const sec = document.createElement("section");
    sec.className = "row";
    sec.setAttribute("aria-labelledby", `r-${r.id}`);
    const h = document.createElement("h3");
    h.id = `r-${r.id}`;
    h.textContent = r.name;
    const p = document.createElement("p");
    p.className = "blurb";
    p.textContent = r.blurb + (r.usesSpace ? "" : " (Ignores the mixing-space setting.)");
    const strip = document.createElement("div");
    strip.className = "strip";
    for (let i = 0; i < o.perRecipe; i++) strip.appendChild(card(sampleBoard(r, seedFor("recipe", r.id, i), o)));
    sec.append(h, p, strip);
    host.appendChild(sec);
  }
}

function renderSpaces() {
  const host = $("#spaces");
  host.replaceChildren();
  const seed = seedFor("spaces", "x", 0);
  const ring = pickColors(new Rng(seed), o.scheme === "any" ? "tetrad" : o.scheme, 4, o.intensity);
  const recipe = RECIPES.find((r) => r.id === "corners")!;
  for (const s of Object.keys(SPACES) as Space[]) {
    const b = sampleBoard(recipe, seed, o, cornerSampler(ring, s));
    const c = card(b, SPACES[s].label);
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = SPACES[s].note;
    c.querySelector("figcaption")!.appendChild(note);
    host.appendChild(c);
  }
}

function renderEases() {
  const host = $("#eases");
  host.replaceChildren();
  const seed = seedFor("eases", "x", 0);
  const ring = pickColors(new Rng(seed), o.scheme === "any" ? "tetrad" : o.scheme, 4, o.intensity);
  const recipe = RECIPES.find((r) => r.id === "corners")!;
  const keep = o.ease;
  for (const e of Object.keys(EASES) as Ease[]) {
    o.ease = e;
    const b = sampleBoard(recipe, seed, o, cornerSampler(ring, o.space));
    const c = card(b, EASES[e].label);
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = EASES[e].note;
    c.querySelector("figcaption")!.appendChild(note);
    host.appendChild(c);
  }
  o.ease = keep;
}

/** "Surprise me", version 2: every roll picks a recipe AND a style. */
function surpriseV2(seed: number): Board {
  const rng = new Rng(hashSeed("v2", seed));
  const pool = ["corners", "corners", "mesh", "radial", "angled", "ribbon", "warped", "conic"];
  const pickId = rng.pick(pool);
  const recipe = RECIPES.find((r) => r.id === pickId)!;
  const local: Opts = {
    ...o,
    scheme: rng.pick(REAL_SCHEMES),
    space: rng.pick<Space>(["oklab", "oklch", "vivid", "vivid", "srgb", "paint"]),
    ease: rng.pick<Ease>(["linear", "linear", "smooth", "easeOut", "wave", "terrace"]),
    intensity: rng.range(0.55, 1),
    radius: rng.range(0.35, 0.9),
    span: 1,
    chromaBoost: 1,
    lightShift: 0,
  };
  return sampleBoard(recipe, seed, local);
}

function statLine(title: string, v: ReturnType<typeof variety>): HTMLElement {
  const dl = document.createElement("dl");
  dl.className = "stats";
  const add = (k: string, val: string) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = val;
    dl.append(dt, dd);
  };
  const h = document.createElement("h3");
  h.textContent = title;
  add("typical distance to its nearest look-alike board", f2(v.medianNearest));
  add("boards with a near-copy in the set", `${v.lookAlikes} of 24`);
  add("hue wheel covered", `${Math.round(v.hueCoverage * 100)}%`);
  add("average chroma (vividness)", f2(v.meanChroma));
  add("lightness range used", `${v.lightRange[0].toFixed(2)}–${v.lightRange[1].toFixed(2)}`);
  const wrap = document.createElement("div");
  wrap.append(h, dl);
  return wrap;
}

function renderAudit() {
  const studio = RECIPES.find((r) => r.id === "studioSurprise")!;
  const now = Array.from({ length: 24 }, (_, i) => sampleBoard(studio, seedFor("audit", "now", i), o));
  const v2 = Array.from({ length: 24 }, (_, i) => surpriseV2(seedFor("audit", "v2", i)));
  const mini = (b: Board) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini";
    btn.setAttribute("aria-label", `Enlarge: ${describe(b)}`);
    btn.appendChild(boardSvg(b, o, 92));
    btn.addEventListener("click", () => openZoom(b));
    return btn;
  };
  $("#audit-now").replaceChildren(...now.map(mini));
  $("#audit-v2").replaceChildren(...v2.map(mini));
  $("#audit-stats").replaceChildren(
    statLine("Today’s “surprise me”", variety(now)),
    statLine("Surprise v2 (recipe + style roll)", variety(v2)),
  );
}

function renderFavs() {
  const host = $("#favs");
  host.replaceChildren();
  $("#fav-count").textContent = String(favs.length);
  if (!favs.length) {
    const p = document.createElement("p");
    p.className = "blurb";
    p.textContent = "Star boards you like. They collect here with their exact settings, so I can rebuild them.";
    host.appendChild(p);
    return;
  }
  for (const f of favs) {
    const r = RECIPES.find((x) => x.id === f.recipe);
    if (!r) continue;
    const local = { ...o, ...f.opts } as Opts;
    const b = sampleBoard(r, f.seed, local);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini";
    btn.setAttribute("aria-label", `Enlarge favorite: ${describe(b)}`);
    btn.appendChild(boardSvg(b, local, 92));
    btn.addEventListener("click", () => openZoom(b, local));
    host.appendChild(btn);
  }
}

function openZoom(b: Board, local: Opts = b.opts) {
  const dlg = $<HTMLDialogElement>("#zoom");
  $("#zoom-title").textContent = b.recipe.name;
  const art = $("#zoom-art");
  let shuffled = false;
  const draw = () => {
    let colors = b.hex;
    if (shuffled) {
      const rng = new Rng(b.seed ^ 0x5bd1e995);
      colors = rng.shuffle(b.hex);
    }
    art.replaceChildren(boardSvg(b, local, Math.min(520, window.innerWidth - 80), colors));
  };
  draw();
  const m = b.m;
  const rows: Array<[string, string]> = [
    ["Mean step (ΔE_OK2)", f2(m.meanStep)],
    ["Smallest / largest step", `${f2(m.minStep)} / ${f2(m.maxStep)}`],
    ["Unevenness (largest ÷ smallest)", `${m.unevenness.toFixed(2)}×`],
    ["Closest look-alikes (near / far, ÷ step)", `${m.nearTwin.toFixed(2)} / ${m.farTwin.toFixed(2)}`],
    ["Chroma mean / max", `${f2(m.meanChroma)} / ${f2(m.maxChroma)}`],
    ["Lightness range", `${m.minL.toFixed(2)}–${m.maxL.toFixed(2)}`],
    ["Hue range", `${Math.round(m.hueRange)}°`],
    ["Engine gates", b.gates.length ? b.gates.join("; ") : "all pass"],
  ];
  const tbody = $("#zoom-table");
  tbody.replaceChildren(
    ...rows.map(([k, v]) => {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.scope = "row";
      th.textContent = k;
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(th, td);
      return tr;
    }),
  );
  $("#zoom-config").textContent = JSON.stringify({ recipe: b.recipe.id, seed: b.seed, ...snapshot(local) });
  const sh = $<HTMLButtonElement>("#zoom-shuffle");
  sh.setAttribute("aria-pressed", "false");
  sh.onclick = () => {
    shuffled = !shuffled;
    sh.setAttribute("aria-pressed", String(shuffled));
    sh.textContent = shuffled ? "Show solved" : "Peek shuffled";
    draw();
  };
  sh.textContent = "Peek shuffled";
  $("#zoom-fav").replaceChildren(favButton(b));
  dlg.showModal();
}

function renderAll() {
  document.documentElement.dataset.backdrop = o.backdrop;
  renderRecipes();
  renderSpaces();
  renderEases();
  renderAudit();
  renderFavs();
}

// ------------------------------------------------------------ controls

let pending = 0;
function schedule() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(renderAll);
}

function fillSelect(id: string, entries: Array<[string, string]>) {
  const sel = $<HTMLSelectElement>(id);
  sel.replaceChildren(
    ...entries.map(([v, label]) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = label;
      return opt;
    }),
  );
}

function bind() {
  fillSelect("#space", Object.entries(SPACES).map(([k, v]) => [k, v.label]));
  fillSelect("#ease", Object.entries(EASES).map(([k, v]) => [k, v.label]));
  fillSelect("#scheme", Object.entries(SCHEME_LABELS));

  const toggles = $("#recipe-toggles");
  for (const r of RECIPES) {
    const id = `t-${r.id}`;
    const lab = document.createElement("label");
    lab.className = "check";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.id = id;
    cb.checked = true;
    cb.addEventListener("change", () => {
      if (cb.checked) enabled.add(r.id);
      else enabled.delete(r.id);
      schedule();
    });
    lab.append(cb, document.createTextNode(" " + r.name));
    toggles.appendChild(lab);
  }

  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-opt]").forEach((el) => {
    const key = el.dataset.opt as keyof Opts;
    const out = document.querySelector<HTMLOutputElement>(`output[for="${el.id}"]`);
    const show = () => {
      if (out) out.textContent = (el as HTMLInputElement).value;
    };
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(o[key]);
    else el.value = String(o[key]);
    show();
    el.addEventListener("input", () => {
      const raw = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
      const cur = o[key];
      (o as any)[key] = typeof cur === "number" ? Number(raw) : raw;
      show();
      schedule();
    });
  });

  $("#reroll").addEventListener("click", () => {
    o.batch++;
    $("#batch").textContent = String(o.batch);
    schedule();
  });
  $("#reset").addEventListener("click", () => {
    const batch = o.batch;
    o = { ...DEFAULTS, batch };
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-opt]").forEach((el) => {
      const key = el.dataset.opt as keyof Opts;
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(o[key]);
      else el.value = String(o[key]);
      el.dispatchEvent(new Event("input"));
    });
  });
  $("#zoom-close").addEventListener("click", () => $<HTMLDialogElement>("#zoom").close());
  $("#copy-favs").addEventListener("click", async () => {
    const text = favs.map((f) => JSON.stringify({ recipe: f.recipe, seed: f.seed, ...f.opts })).join("\n");
    const status = $("#copy-status");
    try {
      await navigator.clipboard.writeText(text || "(no favorites yet)");
      status.textContent = `Copied ${favs.length} favorite${favs.length === 1 ? "" : "s"}.`;
    } catch {
      status.textContent = "Couldn't reach the clipboard — the settings are in each enlarged board.";
    }
  });
  $("#clear-favs").addEventListener("click", () => {
    favs = [];
    saveFavs();
    renderFavs();
    schedule();
  });
}

if (typeof document !== "undefined") {
  bind();
  renderAll();
}

export { RECIPES, sampleBoard, fingerprint, DEFAULTS, SYMS };
export type { Board, Opts };
