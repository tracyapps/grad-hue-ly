(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // src/engine/rng.ts
  function hashSeed(...parts) {
    const str = parts.join("|");
    let h1 = 1779033703;
    let h2 = 3144134277;
    let h3 = 1013904242;
    let h4 = 2773480762;
    for (let i = 0; i < str.length; i++) {
      const k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ h1 >>> 18, 597399067);
    h2 = Math.imul(h4 ^ h2 >>> 22, 2869860233);
    h3 = Math.imul(h1 ^ h3 >>> 17, 951274213);
    h4 = Math.imul(h2 ^ h4 >>> 19, 2716044179);
    return (h1 ^ h2 ^ h3 ^ h4) >>> 0;
  }
  var Rng = class {
    constructor(seed) {
      __publicField(this, "s");
      this.s = seed >>> 0;
      if (this.s === 0) this.s = 2654435769;
    }
    /** Uniform float in [0, 1). */
    next() {
      this.s = this.s + 1831565813 >>> 0;
      let t = this.s;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
    /** Uniform integer in [0, n). */
    int(n) {
      return Math.floor(this.next() * n);
    }
    /** Uniform float in [min, max). */
    range(min, max) {
      return min + this.next() * (max - min);
    }
    bool(p = 0.5) {
      return this.next() < p;
    }
    pick(arr) {
      return arr[this.int(arr.length)];
    }
    /** Fisher–Yates copy. */
    shuffle(arr) {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = this.int(i + 1);
        const tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
      }
      return a;
    }
  };

  // src/engine/color.ts
  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function linearToSrgb(c) {
    const v = c <= 31308e-7 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.min(1, Math.max(0, v));
  }
  function rgbToLab({ r, g, b }) {
    const lr = srgbToLinear(r / 255);
    const lg = srgbToLinear(g / 255);
    const lb = srgbToLinear(b / 255);
    const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    const m2 = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
    const l_ = Math.cbrt(l);
    const m_ = Math.cbrt(m2);
    const s_ = Math.cbrt(s);
    return {
      l: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
      a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
      b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
    };
  }
  function labToLinear({ l, a, b }) {
    const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = l - 0.0894841775 * a - 1.291485548 * b;
    const l3 = l_ * l_ * l_;
    const m3 = m_ * m_ * m_;
    const s3 = s_ * s_ * s_;
    return {
      r: 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
      g: -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
      b: -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3
    };
  }
  function labToRgb(lab) {
    const lin = labToLinear(lab);
    return {
      r: linearToSrgb(lin.r) * 255,
      g: linearToSrgb(lin.g) * 255,
      b: linearToSrgb(lin.b) * 255
    };
  }
  function inGamut(lab, margin = -5e-4) {
    const lin = labToLinear(lab);
    const eps = -margin;
    return lin.r >= -eps && lin.r <= 1 + eps && lin.g >= -eps && lin.g <= 1 + eps && lin.b >= -eps && lin.b <= 1 + eps;
  }
  function fitToGamut(lab) {
    if (inGamut(lab)) return lab;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      const test = { l: lab.l, a: lab.a * mid, b: lab.b * mid };
      if (inGamut(test)) lo = mid;
      else hi = mid;
    }
    return { l: lab.l, a: lab.a * lo, b: lab.b * lo };
  }
  function labToHex(lab) {
    const { r, g, b } = labToRgb(fitToGamut(lab));
    const to2 = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
    return `#${to2(r)}${to2(g)}${to2(b)}`;
  }
  function deltaP(x, y) {
    const dl = x.l - y.l;
    const da = 2 * (x.a - y.a);
    const db = 2 * (x.b - y.b);
    return Math.sqrt(dl * dl + da * da + db * db);
  }

  // src/engine/field.ts
  var add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  var scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  var len = (a) => Math.sqrt(dot(a, a));
  var norm = (a) => scale(a, 1 / (len(a) || 1));
  var cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  var pToLab = (p) => ({ l: p[0], a: p[1] / 2, b: p[2] / 2 });
  var centered = (i, n) => n === 1 ? 0 : i / (n - 1) - 0.5;
  function sampleSurface(c, U, V, W, cols, rows) {
    const out = [];
    for (let y = 0; y < rows; y++) {
      const t = centered(y, rows);
      for (let x = 0; x < cols; x++) {
        const s = centered(x, cols);
        out.push(add(add(add(c, scale(U, s)), scale(V, t)), scale(W, 4 * s * t)));
      }
    }
    return out;
  }
  var NEAR_TWIN_MIN = 0.25;
  var FAR_TWIN_MIN = 0.4;
  var LIGHT_MIN = 0.28;
  var LIGHT_MAX = 0.97;
  var CHROMA_MAX = 0.2;
  var GAMUT_MARGIN = 0;
  function muddy(lab, c) {
    if (c < 0.03) return false;
    let h = Math.atan2(lab.b, lab.a) * 180 / Math.PI;
    if (h < 0) h += 360;
    if (h >= 75 && h <= 115) return lab.l < 0.64;
    if (h >= 55 && h < 75) return lab.l < 0.57;
    if (h >= 40 && h < 55) return lab.l < 0.46;
    return false;
  }
  function hueRange(hues) {
    if (hues.length < 2) return 0;
    const sorted = [...hues].sort((a, b) => a - b);
    let gap = 360 - sorted[sorted.length - 1] + sorted[0];
    for (let i = 1; i < sorted.length; i++) gap = Math.max(gap, sorted[i] - sorted[i - 1]);
    return 360 - gap;
  }
  function acceptable(points, mood, loose, hueAllowance) {
    const labs = new Array(points.length);
    let chromaSum = 0;
    const hues = [];
    for (let i = 0; i < points.length; i++) {
      const lab = pToLab(points[i]);
      if (lab.l < LIGHT_MIN || lab.l > LIGHT_MAX) return null;
      const c = Math.hypot(lab.a, lab.b);
      if (c > CHROMA_MAX) return null;
      if (muddy(lab, c)) return null;
      if (!inGamut(lab, GAMUT_MARGIN)) return null;
      if (c >= 0.03) {
        let h = Math.atan2(lab.b, lab.a) * 180 / Math.PI;
        if (h < 0) h += 360;
        hues.push(h);
      }
      chromaSum += c;
      labs[i] = lab;
    }
    if (chromaSum / points.length < mood.minMeanChroma * (loose ? 0.5 : 1)) return null;
    if (hueRange(hues) > hueAllowance * (loose ? 1.3 : 1)) return null;
    return labs;
  }
  var MAX_ATTEMPTS = 1100;
  function meanStep(points, cols, rows) {
    let sum = 0;
    let count = 0;
    const d = (i, j) => {
      const a = points[i];
      const b = points[j];
      return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
    };
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (x < cols - 1) {
          sum += d(i, i + 1);
          count++;
        }
        if (y < rows - 1) {
          sum += d(i, i + cols);
          count++;
        }
      }
    return count ? sum / count : 0;
  }
  var NUDGES = [0, 0.05, -0.05, 0.1, -0.1];
  function fitSurface(base, mood, band, loose, hueAllowance) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const q of base) {
      lo = Math.min(lo, q[0]);
      hi = Math.max(hi, q[0]);
    }
    const [fLo, fHi] = band;
    if (hi - lo > fHi - fLo) return null;
    const minShift = hi > fHi ? fHi - hi : lo < fLo ? fLo - lo : 0;
    for (const nudge of NUDGES) {
      const shift = minShift + nudge;
      if (lo + shift < fLo - 1e-9 || hi + shift > fHi + 1e-9) continue;
      const points = shift === 0 ? base : base.map((q) => [q[0] + shift, q[1], q[2]]);
      const labs = acceptable(points, mood, loose, hueAllowance);
      if (labs) return labs;
    }
    return null;
  }
  function arcSurface(rng, cols, rows, step, ctr, hueAllowance, fit) {
    const hueAcross = rng.bool(cols >= rows ? 0.75 : 0.25);
    const nH = hueAcross ? cols : rows;
    const nV = hueAcross ? rows : cols;
    const dCfrac = rng.range(0, 1) * (rng.bool(0.8) ? -1 : 1);
    const dLsign = rng.bool() ? 1 : -1;
    const hueDir = rng.bool() ? 1 : -1;
    const leanFrac = rng.range(-0.15, 0.15);
    for (const chromaK of [1, 0.8, 0.64, 0.5]) {
      const C0 = ctr.C * chromaK;
      const T = step * Math.max(1, nV - 1);
      const dC = Math.min(0.3 * C0, T / 2) * dCfrac;
      const dL = Math.sqrt(Math.max(0, T * T - 4 * dC * dC)) * dLsign;
      const totalHue = step * Math.max(1, nH - 1) / (2 * C0);
      if (totalHue * 180 / Math.PI > Math.min(hueAllowance, 200)) return null;
      const lean = leanFrac * step * Math.max(1, nH - 1);
      const out = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const sH = centered(hueAcross ? x : y, nH);
          const sV = centered(hueAcross ? y : x, nV);
          const h = ctr.h + hueDir * totalHue * sH;
          const C = C0 + dC * sV;
          const L = ctr.L + dL * sV + lean * sH;
          out.push([L, 2 * C * Math.cos(h), 2 * C * Math.sin(h)]);
        }
      }
      const measured = meanStep(out, cols, rows);
      if (measured < 1e-9) return null;
      const k = step / measured;
      const pts = Math.abs(k - 1) < 1e-3 ? out : arcScaled({ ...ctr, C: C0 }, out, k);
      const labs = fit(pts);
      if (labs) return labs;
    }
    return null;
  }
  function arcScaled(ctr, pts, k) {
    const c = [ctr.L, 2 * ctr.C * Math.cos(ctr.h), 2 * ctr.C * Math.sin(ctr.h)];
    return pts.map((q) => add(c, scale(add(q, scale(c, -1)), k)));
  }
  function sweepSurface(rng, cols, rows, step, twist, ctr, bandWidth) {
    const hueAcrossPre = rng.bool();
    const eL = [1, 0, 0];
    const eH = [0, -Math.sin(ctr.h), Math.cos(ctr.h)];
    const eC = [0, Math.cos(ctr.h), Math.sin(ctr.h)];
    const center = [ctr.L, 2 * ctr.C * Math.cos(ctr.h), 2 * ctr.C * Math.sin(ctr.h)];
    const wH = rng.range(0.8, 0.98);
    const rest = Math.sqrt(1 - wH * wH);
    const psi = rng.range(0, Math.PI * 2);
    const dHue = norm(
      add(scale(eH, wH), add(scale(eL, rest * Math.cos(psi)), scale(eC, rest * Math.sin(psi))))
    );
    const lPerp = norm(add(eL, scale(dHue, -dot(eL, dHue))));
    const third = cross(dHue, lPerp);
    const towardMist = dot(third, eC) < 0 ? 1 : -1;
    const ramp = step * Math.max(1, (hueAcrossPre ? rows : cols) - 1);
    const thetaMin = Math.min(1.15, Math.acos(Math.min(1, 0.85 * bandWidth / Math.max(ramp, 1e-9))));
    const theta = rng.range(Math.max(0.12, thetaMin), Math.max(0.6, thetaMin + 0.25)) * (rng.bool(0.8) ? towardMist : -towardMist);
    const dLight = norm(add(scale(lPerp, Math.cos(theta)), scale(third, Math.sin(theta))));
    const normal = norm(cross(dHue, dLight));
    const hueAcross = hueAcrossPre;
    const dX = scale(hueAcross ? dHue : dLight, rng.bool() ? 1 : -1);
    const dY = scale(hueAcross ? dLight : dHue, rng.bool() ? 1 : -1);
    let U = scale(dX, step * Math.max(1, cols - 1));
    let V = scale(dY, step * Math.max(1, rows - 1));
    const tau = rng.range(twist[0], twist[1]);
    let W = scale(normal, 0.5 * tau * Math.min(len(U), len(V)) * (rng.bool() ? 1 : -1));
    const measured = meanStep(sampleSurface(center, U, V, W, cols, rows), cols, rows);
    if (measured > 1e-9) {
      const k = step / measured;
      U = scale(U, k);
      V = scale(V, k);
      W = scale(W, k);
    }
    return sampleSurface(center, U, V, W, cols, rows);
  }
  function generateField(rng, spec) {
    const { cols, rows, mood } = spec;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const loosen = attempt < 350 ? 0 : attempt < 750 ? 1 : 2;
      const loose = loosen !== 0;
      const step = loosen === 2 ? spec.step * Math.pow(0.92, 1 + Math.floor((attempt - 750) / 30)) : spec.step;
      const band = loose ? [LIGHT_MIN, LIGHT_MAX] : mood.field;
      const longest = Math.max(cols, rows);
      const hueAllowance = mood.maxHueRange * (1 + 0.4 * Math.min(1, Math.max(0, (longest - 5) / 9)));
      const [h0, h1] = mood.hue;
      const ctr = {
        h: (loose ? rng.range(h0 - 25, h1 + 25) : rng.range(h0, h1)) / 180 * Math.PI,
        L: loose ? rng.range(0.55, 0.78) : rng.range(mood.light[0], mood.light[1]),
        C: rng.range(mood.chroma[0], mood.chroma[1]) * (loose ? 0.8 : 1)
      };
      let labs = null;
      if (rng.bool(0.55)) {
        labs = arcSurface(
          rng,
          cols,
          rows,
          step,
          ctr,
          hueAllowance,
          (pts) => fitSurface(pts, mood, band, loose, hueAllowance)
        );
      } else {
        for (const quiet of [1, 0.6, 0.3]) {
          const pts = sweepSurface(rng, cols, rows, step, spec.twist, { ...ctr, C: ctr.C * quiet }, band[1] - band[0]);
          labs = fitSurface(pts, mood, band, loose, hueAllowance);
          if (labs) break;
        }
      }
      if (!labs) continue;
      return {
        labs,
        corners: [labs[0], labs[cols - 1], labs[(rows - 1) * cols], labs[labs.length - 1]],
        attempts: attempt + 1
      };
    }
    const fallback = sampleSurface(
      [0.66, 0.06, 0.04],
      [0, 0, Math.min(0.032 * Math.max(1, cols - 1), 0.28)],
      [Math.min(0.032 * Math.max(1, rows - 1), 0.5), 0, 0],
      [0, 0, 0],
      cols,
      rows
    ).map(pToLab);
    return {
      labs: fallback,
      corners: [
        fallback[0],
        fallback[cols - 1],
        fallback[(rows - 1) * cols],
        fallback[fallback.length - 1]
      ],
      attempts: MAX_ATTEMPTS
    };
  }

  // src/engine/palettes.ts
  var m = (hue, light, chroma, minMeanChroma = 0.035, extra = {}) => {
    const mid = (light[0] + light[1]) / 2;
    const field = mid >= 0.72 ? [0.5, 0.93] : mid >= 0.6 ? [0.4, 0.92] : [0.32, 0.88];
    return { hue, light, chroma, minMeanChroma, field, maxHueRange: 140, ...extra };
  };
  var CHAPTER_MOODS = [
    m([5, 60], [0.7, 0.8], [0.06, 0.1]),
    //        DAWN — peach, rose, apricot
    m([265, 320], [0.55, 0.68], [0.06, 0.1]),
    //   EVENTIDE — lavender dusk
    m([150, 200], [0.6, 0.72], [0.05, 0.09]),
    //   VERDIGRIS — patina green-teal
    m([320, 360], [0.5, 0.64], [0.07, 0.12]),
    //   MULBERRY — berry purples
    m([45, 80], [0.76, 0.84], [0.07, 0.11], 0.035, { field: [0.56, 0.97] }),
    // SOLSTICE — gold light
    m([280, 330], [0.45, 0.58], [0.08, 0.13], 0.05),
    // GEODE — amethyst jewel
    m([185, 235], [0.58, 0.7], [0.05, 0.09]),
    //   TIDEPOOL — sea blues
    m([10, 40], [0.5, 0.62], [0.08, 0.12]),
    //     SUMAC — deep reds
    m([200, 250], [0.78, 0.86], [0.03, 0.06], 0.025),
    // GLACIER — ice
    m([45, 80], [0.68, 0.78], [0.08, 0.12], 0.035, { field: [0.5, 0.95] }),
    // LANTERN — warm amber
    m([340, 380], [0.74, 0.84], [0.05, 0.09]),
    //  PLUMERIA — blossom pinks
    m([30, 65], [0.55, 0.66], [0.04, 0.08]),
    //    OXIDE — rust & clay
    m([110, 150], [0.74, 0.84], [0.06, 0.1], 0.035, { field: [0.5, 0.96] }),
    // MEADOWLARK — spring greens
    m([280, 310], [0.5, 0.62], [0.04, 0.08]),
    //   VESPER — dusky violet
    m([255, 285], [0.45, 0.56], [0.08, 0.13], 0.05),
    // INDIGO — deep blue jewel
    m([60, 90], [0.78, 0.86], [0.08, 0.12], 0.035, { field: [0.56, 0.97] }),
    // SAFFRON — spice yellow
    m([120, 160], [0.58, 0.68], [0.04, 0.08]),
    //  MOSS — forest floor
    m([0, 50], [0.76, 0.84], [0.03, 0.06], 0.025),
    // CAMEO — powder & blush
    m([140, 320], [0.6, 0.72], [0.08, 0.12], 0.05, { maxHueRange: 220 }),
    // AURORA — anything luminous
    m([0, 360], [0.58, 0.7], [0.025, 0.05], 0.022, { maxHueRange: 360 }),
    // PETRICHOR — rain-soft neutrals
    m([160, 205], [0.74, 0.84], [0.04, 0.07]),
    //  SEAGLASS — frosted aqua
    m([355, 395], [0.55, 0.66], [0.1, 0.14], 0.05),
    // AMARYLLIS — vivid red-pink
    m([290, 380], [0.48, 0.6], [0.05, 0.09]),
    //   DUSK — plum to ember
    m([0, 360], [0.62, 0.74], [0.09, 0.13], 0.05, { maxHueRange: 220 })
    // PRISM — the full wheel
  ];
  var OPEN_MOOD = m([0, 360], [0.6, 0.78], [0.05, 0.1], 0.035, { maxHueRange: 180 });

  // src/engine/difficulty.ts
  var MIN_STEP = 0.036;
  var SIZE_LIMITS = { minSide: 3, maxCols: 14, maxRows: 20 };
  function stepFloor(cols, rows) {
    return Math.max(cols, rows) >= 16 ? 0.029 : MIN_STEP;
  }
  function stepFor(cols, rows, subtlety = "subtle") {
    const longest = Math.max(cols, rows);
    const floor = stepFloor(cols, rows);
    const clear = Math.max(floor, Math.min(0.12, 0.56 / Math.max(1, longest - 1)));
    const whisper = Math.max(floor, clear * 0.64);
    if (subtlety === "gentle") return clear;
    if (subtlety === "ethereal") return whisper;
    return (clear + whisper) / 2;
  }
  function clampSize(cols, rows) {
    const c = Math.round(Math.min(SIZE_LIMITS.maxCols, Math.max(SIZE_LIMITS.minSide, cols)));
    const r = Math.round(Math.min(SIZE_LIMITS.maxRows, Math.max(SIZE_LIMITS.minSide, rows)));
    return [c, r];
  }
  function endlessParams(cols, rows, subtlety, moodIndex) {
    const [c, r] = clampSize(cols, rows);
    return {
      cols: c,
      rows: r,
      step: stepFor(c, r, subtlety),
      twist: [0.25, 0.75],
      mood: CHAPTER_MOODS[(moodIndex % CHAPTER_MOODS.length + CHAPTER_MOODS.length) % CHAPTER_MOODS.length],
      revealMs: Math.round(2600 + Math.min(1600, c * r * 8))
    };
  }

  // _spikes/gradient-lab/lab.ts
  var DEFAULTS = {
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
    batch: 1
  };
  var TAU = Math.PI * 2;
  var clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  var lerp = (a, b, t) => a + (b - a) * t;
  var deg = (rad) => (rad * 180 / Math.PI + 360) % 360;
  var lch = (l, c, hDeg) => ({
    l,
    a: c * Math.cos(hDeg * Math.PI / 180),
    b: c * Math.sin(hDeg * Math.PI / 180)
  });
  var chromaOf = (c) => Math.hypot(c.a, c.b);
  var hueOf = (c) => deg(Math.atan2(c.b, c.a));
  function maxChroma(l, hDeg) {
    let lo = 0;
    let hi = 0.42;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(lch(l, mid, hDeg))) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  var toSrgb01 = (lin) => lin <= 31308e-7 ? 12.92 * lin : 1.055 * Math.pow(Math.max(lin, 0), 1 / 2.4) - 0.055;
  var linToLab = (r, g, b) => rgbToLab({ r: clamp(toSrgb01(r), 0, 1) * 255, g: clamp(toSrgb01(g), 0, 1) * 255, b: clamp(toSrgb01(b), 0, 1) * 255 });
  function linToXyz(r, g, b) {
    return [
      0.4124 * r + 0.3576 * g + 0.1805 * b,
      0.2126 * r + 0.7152 * g + 0.0722 * b,
      0.0193 * r + 0.1192 * g + 0.9505 * b
    ];
  }
  function xyzToLin(x, y, z) {
    return [
      3.2406 * x - 1.5372 * y - 0.4986 * z,
      -0.9689 * x + 1.8758 * y + 0.0415 * z,
      0.0557 * x - 0.204 * y + 1.057 * z
    ];
  }
  var WHITE = [0.95047, 1, 1.08883];
  var fLab = (t) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
  var fLabInv = (t) => t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27);
  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hslToRgb(h, s, l) {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)];
  }
  var SPACES = {
    oklab: {
      label: "OKLab",
      note: "What the game uses now. Perceptually even; mixes through softer, grayer middles.",
      to: (c) => [c.l, c.a, c.b],
      from: ([l, a, b]) => ({ l, a, b })
    },
    oklch: {
      label: "OKLCH (short hue)",
      note: "Travels around the color wheel instead of through it. Middles stay vivid.",
      to: (c) => [c.l, chromaOf(c), hueOf(c)],
      from: ([l, c, h]) => lch(l, Math.max(0, c), h),
      hue: 2
    },
    oklchLong: {
      label: "OKLCH (long hue)",
      note: "Goes the LONG way round \u2014 rainbows appear between two close colors.",
      to: (c) => [c.l, chromaOf(c), hueOf(c)],
      from: ([l, c, h]) => lch(l, Math.max(0, c), h),
      hue: 2,
      longWay: true
    },
    vivid: {
      label: "OKLab + kept chroma",
      note: "OKLab blend, then chroma restored to the corners' average. No gray dip.",
      to: (c) => [c.l, c.a, c.b],
      from: ([l, a, b]) => ({ l, a, b })
    },
    srgb: {
      label: "sRGB (CSS default)",
      note: "Plain RGB numbers \u2014 the classic web gradient. Murky, sometimes lovely, uneven steps.",
      to: (c) => {
        const { r, g, b } = labToRgb(c);
        return [r / 255, g / 255, b / 255];
      },
      from: ([r, g, b]) => rgbToLab({ r: clamp(r, 0, 1) * 255, g: clamp(g, 0, 1) * 255, b: clamp(b, 0, 1) * 255 })
    },
    linear: {
      label: "Linear light RGB",
      note: "How light physically adds. Bright, airy middles; dark ends race by.",
      to: (c) => {
        const l = labToLinear(c);
        return [l.r, l.g, l.b];
      },
      from: ([r, g, b]) => linToLab(r, g, b)
    },
    hsl: {
      label: "HSL",
      note: "Designer-tool hue wheel. Punchy but lightness wobbles (yellow glows, blue sinks).",
      to: (c) => {
        const { r, g, b } = labToRgb(c);
        return rgbToHsl(r / 255, g / 255, b / 255);
      },
      from: ([h, s, l]) => {
        const [r, g, b] = hslToRgb((h % 360 + 360) % 360, clamp(s, 0, 1), clamp(l, 0, 1));
        return rgbToLab({ r: r * 255, g: g * 255, b: b * 255 });
      },
      hue: 0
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
      }
    },
    paint: {
      label: "Paint (Kubelka\u2013Munk-ish)",
      note: "Mixes like pigment, not light: richer, darker, more 'stained glass' middles.",
      to: (c) => {
        const l = labToLinear(c);
        const ks = (R) => {
          const r = clamp(R, 2e-3, 1);
          return (1 - r) * (1 - r) / (2 * r);
        };
        return [ks(l.r), ks(l.g), ks(l.b)];
      },
      from: ([a, b, c]) => {
        const back = (k) => {
          const kk = Math.max(0, k);
          return 1 + kk - Math.sqrt(kk * kk + 2 * kk);
        };
        return linToLab(back(a), back(b), back(c));
      }
    }
  };
  function mixN(colors, weights, space) {
    const def = SPACES[space];
    const vs = colors.map(def.to);
    let wsum = 0;
    for (const w of weights) wsum += w;
    if (def.hue !== void 0) {
      const h0 = vs[0][def.hue];
      for (let i = 1; i < vs.length; i++) {
        let d = (vs[i][def.hue] - h0 + 540) % 360 - 180;
        if (def.longWay && Math.abs(d) > 1) d = d > 0 ? d - 360 : d + 360;
        vs[i][def.hue] = h0 + d;
      }
    }
    const out = [0, 0, 0];
    for (let i = 0; i < vs.length; i++)
      for (let k = 0; k < 3; k++) out[k] += vs[i][k] * weights[i] / (wsum || 1);
    let lab = def.from(out);
    if (space === "vivid") {
      let cWant = 0;
      for (let i = 0; i < colors.length; i++) cWant += chromaOf(colors[i]) * weights[i] / (wsum || 1);
      const cNow = chromaOf(lab);
      if (cNow > 1e-4) lab = { l: lab.l, a: lab.a * cWant / cNow, b: lab.b * cWant / cNow };
    }
    return lab;
  }
  var EASES = {
    linear: { label: "Even", note: "Same step everywhere (the game today).", f: (t) => t },
    smooth: { label: "Smoothstep", note: "Lingers at the edges, rushes the middle.", f: (t) => t * t * (3 - 2 * t) },
    smoother: {
      label: "Smootherstep",
      note: "Stronger linger \u2014 edges nearly flat, a bright band through the middle.",
      f: (t) => t * t * t * (t * (6 * t - 15) + 10)
    },
    easeIn: { label: "Ease in", note: "Starts slow, ends fast \u2014 one side is the hard side.", f: (t) => t * t },
    easeOut: { label: "Ease out", note: "Fast start, long quiet tail.", f: (t) => 1 - (1 - t) * (1 - t) },
    wave: {
      label: "Breathing wave",
      note: "Speeds up and slows down twice \u2014 rhythm instead of a ramp.",
      f: (t) => t - Math.sin(t * TAU * 2) / (TAU * 2) * 0.85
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
      }
    }
  };
  var SCHEME_LABELS = {
    any: "Any (random per board)",
    tetrad: "Tetrad \u2014 4 hues around the wheel",
    complement: "Complements",
    triad: "Triad",
    split: "Split complement",
    analogous: "Analogous neighbors",
    duotone: "Duotone (2 hues, light vs deep)",
    mono: "Monochrome (one hue, light + chroma)",
    wild: "Wild (4 random)",
    neonPop: "Neon pop (max chroma, like your screenshot)"
  };
  var REAL_SCHEMES = Object.keys(SCHEME_LABELS).filter((s) => s !== "any");
  function pickColors(rng, scheme, n, intensity) {
    const s = scheme === "any" ? rng.pick(REAL_SCHEMES) : scheme;
    const base = rng.range(0, 360);
    const dir = rng.bool() ? 1 : -1;
    let hues;
    switch (s) {
      case "tetrad":
      case "neonPop":
        hues = Array.from({ length: n }, (_, i) => base + dir * (360 / n) * i + rng.range(-18, 18));
        break;
      case "complement":
        hues = Array.from({ length: n }, (_, i) => base + i % 2 * 180 + rng.range(-25, 25));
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
    const pattern = rng.int(3);
    return hues.map((h, i) => {
      let l;
      if (s === "neonPop") l = rng.range(0.62, 0.86);
      else if (s === "mono" || s === "duotone") l = i % 2 ? rng.range(0.38, 0.55) : rng.range(0.78, 0.94);
      else if (pattern === 0) l = rng.range(0.5, 0.88);
      else if (pattern === 1) l = i === 0 ? rng.range(0.82, 0.93) : i === 2 ? rng.range(0.42, 0.55) : rng.range(0.6, 0.78);
      else l = rng.range(0.62, 0.8);
      const hh = (h % 360 + 360) % 360;
      const cMax = maxChroma(l, hh);
      let k = s === "neonPop" ? 1 : intensity * rng.range(0.72, 1);
      if (s === "mono") k *= i % 3 === 1 ? 0.35 : 1;
      return lch(l, cMax * clamp(k, 0, 1), hh);
    });
  }
  function gridSampler(labs, cols, rows) {
    return (u, v) => {
      const fx = clamp(u, 0, 1) * (cols - 1);
      const fy = clamp(v, 0, 1) * (rows - 1);
      const x0 = Math.min(cols - 2, Math.floor(fx));
      const y0 = Math.min(rows - 2, Math.floor(fy));
      const tx = fx - Math.max(0, x0);
      const ty = fy - Math.max(0, y0);
      const at = (x, y) => labs[clamp(y, 0, rows - 1) * cols + clamp(x, 0, cols - 1)];
      const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
      const cs = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
      return mixN(cs, w, "oklab");
    };
  }
  function cornerSampler(ring, space) {
    const [tl, tr, br, bl] = ring;
    return (u, v) => mixN([tl, tr, bl, br], [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v], space);
  }
  var RECIPES = [
    {
      id: "engine",
      name: "Today's engine",
      blurb: "The real generateField() + Endless params, random chapter mood. A near-flat sheet through color space with even steps.",
      usesSpace: false,
      make: ({ rng, o: o2 }) => {
        const mood = rng.int(CHAPTER_MOODS.length);
        const p = endlessParams(o2.cols, o2.rows, o2.subtlety, mood);
        const f = generateField(rng, { cols: p.cols, rows: p.rows, step: p.step, twist: p.twist, mood: p.mood });
        return gridSampler(f.labs, p.cols, p.rows);
      }
    },
    {
      id: "studioSurprise",
      name: "Studio \u201Csurprise me\u201D today",
      blurb: "Exactly what the Studio button does: engine corners from OPEN_MOOD at step 0.06, then a plain corner blend.",
      usesSpace: false,
      make: ({ rng }) => {
        const f = generateField(rng, { cols: 7, rows: 9, step: 0.06, twist: [0.3, 0.8], mood: OPEN_MOOD });
        const [tl, tr, bl, br] = f.corners;
        return cornerSampler([tl, tr, br, bl], "oklab");
      }
    },
    {
      id: "corners",
      name: "Four corners, free picks",
      blurb: "I Love Hue's own trick: pick 4 corner colors from a palette scheme and blend. Uses your mixing space.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => cornerSampler(pickColors(rng, o2.scheme, 4, o2.intensity), o2.space)
    },
    {
      id: "mesh",
      name: "Mesh / color pools",
      blurb: "3\u20136 color 'pools' dropped anywhere (even off the board), each fading out over the fade radius. Like a Figma mesh gradient.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => {
        const n = 3 + rng.int(4);
        const cols = pickColors(rng, o2.scheme, n, o2.intensity);
        const pts = cols.map(() => [rng.range(-0.25, 1.25), rng.range(-0.25, 1.25)]);
        const r = o2.radius;
        return (u, v) => {
          const w = pts.map(([x, y]) => Math.exp(-((x - u) ** 2 + (y - v) ** 2) / (r * r)) + 1e-6);
          return mixN(cols, w, o2.space);
        };
      }
    },
    {
      id: "radial",
      name: "Radial bloom",
      blurb: "A glowing center color (maybe off the board) blooming out into two edge colors. Fade radius sets the bloom size.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => {
        const [inner, a, b] = pickColors(rng, o2.scheme, 3, o2.intensity);
        const fx = rng.range(-0.2, 1.2);
        const fy = rng.range(-0.2, 1.2);
        const theta = rng.range(0, TAU);
        const R = o2.radius * 1.6;
        return (u, v) => {
          const d = Math.hypot(u - fx, v - fy);
          const t = clamp(d / R, 0, 1);
          const ang = Math.atan2(v - fy, u - fx);
          const side = (Math.cos(ang - theta) + 1) / 2;
          return mixN([inner, a, b], [1 - t, t * side, t * (1 - side)], o2.space);
        };
      }
    },
    {
      id: "angled",
      name: "Angled two-tone + light",
      blurb: "A two-color gradient at any angle (not just across/down), with lightness running the other way.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => {
        const [a, b] = pickColors(rng, o2.scheme, 2, o2.intensity);
        const th = rng.range(0, TAU);
        const dx = Math.cos(th);
        const dy = Math.sin(th);
        const reach = Math.abs(dx) + Math.abs(dy);
        const lightSpan = rng.range(0.18, 0.4) * (rng.bool() ? 1 : -1);
        return (u, v) => {
          const p = ((u - 0.5) * dx + (v - 0.5) * dy) / reach + 0.5;
          const q = ((u - 0.5) * -dy + (v - 0.5) * dx) / reach;
          const c = mixN([a, b], [1 - p, p], o2.space);
          return { ...c, l: c.l + q * lightSpan };
        };
      }
    },
    {
      id: "ribbon",
      name: "Multi-stop ribbon",
      blurb: "3\u20134 color stops flowing smoothly along one axis (a curve, not a straight line), lightness on the other.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => {
        const n = 3 + rng.int(2);
        const stops = pickColors(rng, o2.scheme, n, o2.intensity);
        const across = rng.bool();
        const lightSpan = rng.range(0.15, 0.35) * (rng.bool() ? 1 : -1);
        const binom = (k) => {
          let r = 1;
          for (let i = 1; i <= k; i++) r = r * (n - i) / i;
          return r;
        };
        return (u, v) => {
          const p = across ? u : v;
          const q = across ? v : u;
          const w = stops.map((_, k) => binom(k) * p ** k * (1 - p) ** (n - 1 - k));
          const c = mixN(stops, w, o2.space);
          return { ...c, l: c.l + (q - 0.5) * lightSpan };
        };
      }
    },
    {
      id: "warped",
      name: "Warped corners (flowing)",
      blurb: "Four corners again, but the board's coordinates are gently bent, so the color lines curve like silk.",
      usesSpace: true,
      make: ({ rng, o: o2 }) => {
        const base = cornerSampler(pickColors(rng, o2.scheme, 4, o2.intensity), o2.space);
        const amp = rng.range(0.07, 0.14);
        const f = rng.range(0.5, 1.1);
        const p1 = rng.range(0, TAU);
        const p2 = rng.range(0, TAU);
        return (u, v) => base(
          clamp(u + amp * Math.sin(TAU * f * v + p1), 0, 1),
          clamp(v + amp * Math.sin(TAU * f * u + p2), 0, 1)
        );
      }
    },
    {
      id: "conic",
      name: "Conic hue wheel",
      blurb: "Hue spins around a point off to one side; lightness by distance. The full-wheel PRISM look, no seams.",
      usesSpace: false,
      make: ({ rng, o: o2 }) => {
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
          return lch(l, maxChroma(l, h) * o2.intensity * 0.9, h);
        };
      }
    }
  ];
  var layoutCache = /* @__PURE__ */ new Map();
  function makeLayout(shape, cols, rows) {
    const key = `${shape}|${cols}|${rows}`;
    const hit = layoutCache.get(key);
    if (hit) return hit;
    const cells = [];
    const adj = [];
    const idx = (c, r) => c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c;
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
              [-half, half]
            ]
          });
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          if (c < cols - 1) adj.push([idx(c, r), idx(c + 1, r)]);
          if (r < rows - 1) adj.push([idx(c, r), idx(c, r + 1)]);
        }
      pitch = s;
    } else {
      const s = 1;
      const pointy = shape === "hexPointy";
      const w2 = pointy ? Math.sqrt(3) * s : 2 * s;
      const h2 = pointy ? 2 * s : Math.sqrt(3) * s;
      const poly = [];
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 3 * k + (pointy ? Math.PI / 6 : 0);
        poly.push([s * Math.cos(a), s * Math.sin(a)]);
      }
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x = pointy ? c * w2 + (r % 2 ? w2 / 2 : 0) + w2 / 2 : c * 1.5 * s + s;
          const y = pointy ? r * 1.5 * s + s : r * h2 + (c % 2 ? h2 / 2 : 0) + h2 / 2;
          cells.push({ x, y, u: 0, v: 0, poly });
        }
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const i = idx(c, r);
          const ns = pointy ? r % 2 === 0 ? [[c + 1, r], [c - 1, r + 1], [c, r + 1]] : [[c + 1, r], [c, r + 1], [c + 1, r + 1]] : c % 2 === 0 ? [[c, r + 1], [c + 1, r - 1], [c + 1, r]] : [[c, r + 1], [c + 1, r], [c + 1, r + 1]];
          for (const [nc, nr] of ns) {
            const j = idx(nc, nr);
            if (j >= 0) adj.push([i, j]);
          }
        }
      pitch = pointy ? w2 : Math.sqrt(3) * s;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of cells) {
      minX = Math.min(minX, c.x);
      maxX = Math.max(maxX, c.x);
      minY = Math.min(minY, c.y);
      maxY = Math.max(maxY, c.y);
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
  function sampleBoard(recipe, seed, o2, samplerOverride) {
    const layout = makeLayout(o2.shape, o2.cols, o2.rows);
    const rng = new Rng(seed);
    const sampler = samplerOverride ?? recipe.make({ rng, o: o2, seed });
    const ease = EASES[o2.ease].f;
    let raw = layout.cells.map((c) => sampler(ease(c.u), ease(c.v)));
    if (o2.span !== 1 || o2.chromaBoost !== 1 || o2.lightShift !== 0) {
      const mean = raw.reduce((s, c) => ({ l: s.l + c.l, a: s.a + c.a, b: s.b + c.b }), { l: 0, a: 0, b: 0 });
      mean.l /= raw.length;
      mean.a /= raw.length;
      mean.b /= raw.length;
      raw = raw.map((c) => {
        const l = mean.l + (c.l - mean.l) * o2.span + o2.lightShift;
        const a = (mean.a + (c.a - mean.a) * o2.span) * o2.chromaBoost;
        const b = (mean.b + (c.b - mean.b) * o2.span) * o2.chromaBoost;
        return { l: clamp(l, 0.02, 0.99), a, b };
      });
    }
    raw = raw.map((c) => c.l > 0.995 || c.l < 0.01 ? { ...c, l: clamp(c.l, 0.01, 0.995) } : c);
    const labs = o2.gamut === "fit" ? raw.map((c) => fitToGamut(c)) : raw.map((c) => {
      const { r, g, b } = labToRgb(c);
      return rgbToLab({ r, g, b });
    });
    const hex = labs.map(labToHex);
    const m2 = metrics(labs, raw, layout);
    return { recipe, seed, layout, raw, labs, hex, m: m2, gates: gates(m2), opts: { ...o2 } };
  }
  function isMuddy(lab) {
    const c = chromaOf(lab);
    if (c < 0.03) return false;
    const h = hueOf(lab);
    if (h >= 75 && h <= 115) return lab.l < 0.64;
    if (h >= 55 && h < 75) return lab.l < 0.57;
    if (h >= 40 && h < 55) return lab.l < 0.46;
    return false;
  }
  function hueRange2(hues) {
    if (hues.length < 2) return 0;
    const s = [...hues].sort((a, b) => a - b);
    let gap = 360 - s[s.length - 1] + s[0];
    for (let i = 1; i < s.length; i++) gap = Math.max(gap, s[i] - s[i - 1]);
    return 360 - gap;
  }
  function metrics(labs, raw, L) {
    let sum = 0, min = Infinity, max = 0;
    const adjSet = /* @__PURE__ */ new Set();
    for (const [i, j] of L.adj) {
      const d = deltaP(labs[i], labs[j]);
      sum += d;
      min = Math.min(min, d);
      max = Math.max(max, d);
      adjSet.add(i * 1e4 + j);
    }
    const mean = sum / Math.max(1, L.adj.length);
    let near = Infinity, far = Infinity;
    for (let i = 0; i < labs.length; i++)
      for (let j = i + 1; j < labs.length; j++) {
        if (adjSet.has(i * 1e4 + j)) continue;
        const dist = Math.hypot(L.cells[i].x - L.cells[j].x, L.cells[i].y - L.cells[j].y) / L.pitch;
        const d = deltaP(labs[i], labs[j]);
        if (dist >= 2.95) far = Math.min(far, d);
        else near = Math.min(near, d);
      }
    const per = Math.max(mean, 1e-9);
    let cs = 0, cm = 0, lo = 1, hi = 0, oog = 0, mud = 0;
    const hues = [];
    labs.forEach((c, i) => {
      const ch = chromaOf(c);
      cs += ch;
      cm = Math.max(cm, ch);
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.l);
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
      hueRange: hueRange2(hues),
      outOfGamut: oog,
      muddy: mud
    };
  }
  function gates(m2) {
    const out = [];
    if (m2.maxChroma > 0.2) out.push(`chroma > 0.20 (has ${m2.maxChroma.toFixed(2)})`);
    if (m2.minL < 0.28 || m2.maxL > 0.97) out.push(`lightness outside 0.28\u20130.97`);
    if (m2.muddy) out.push(`${m2.muddy} \u201Cmud\u201D tiles`);
    if (m2.outOfGamut) out.push(`${m2.outOfGamut} tiles off-screen (gamut)`);
    if (m2.meanStep < MIN_STEP) out.push(`mean step < ${MIN_STEP}`);
    if (m2.nearTwin < NEAR_TWIN_MIN || m2.farTwin < FAR_TWIN_MIN) out.push(`look-alike twins`);
    if (m2.unevenness > 3) out.push(`uneven steps (${m2.unevenness.toFixed(1)}\xD7)`);
    if (m2.hueRange > 220) out.push(`hue range > 220\xB0`);
    return out;
  }
  function fingerprint(b) {
    const L = b.layout;
    const pts = [];
    for (const v of [0, 0.5, 1])
      for (const u of [0, 0.5, 1]) {
        let best = 0, bd = Infinity;
        L.cells.forEach((c, i) => {
          const d = (c.u - u) ** 2 + (c.v - v) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        });
        pts.push(b.labs[best]);
      }
    return pts;
  }
  var SYMS = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8],
    [2, 1, 0, 5, 4, 3, 8, 7, 6],
    [6, 7, 8, 3, 4, 5, 0, 1, 2],
    [8, 7, 6, 5, 4, 3, 2, 1, 0],
    [0, 3, 6, 1, 4, 7, 2, 5, 8],
    [8, 5, 2, 7, 4, 1, 6, 3, 0]
  ];
  function variety(boards) {
    const fps = boards.map(fingerprint);
    const dist = (a, b) => Math.min(...SYMS.map((p) => p.reduce((s, k, i) => s + deltaP(a[i], b[k]), 0) / 9));
    const nn = fps.map((a, i) => Math.min(...fps.map((b, j) => i === j ? Infinity : dist(a, b))));
    nn.sort((a, b) => a - b);
    const bins = /* @__PURE__ */ new Set();
    let chroma = 0;
    let lo = 1, hi = 0;
    let count = 0;
    for (const b of boards)
      for (const c of b.labs) {
        const ch = chromaOf(c);
        chroma += ch;
        count++;
        lo = Math.min(lo, c.l);
        hi = Math.max(hi, c.l);
        if (ch > 0.04) bins.add(Math.floor(hueOf(c) / 15));
      }
    return {
      medianNearest: nn[Math.floor(nn.length / 2)],
      lookAlikes: nn.filter((d) => d < 0.09).length,
      hueCoverage: bins.size / 24,
      meanChroma: chroma / count,
      lightRange: [lo, hi]
    };
  }
  var svgNS = "http://www.w3.org/2000/svg";
  function boardSvg(b, o2, px, colors = b.hex) {
    const L = b.layout;
    const pad = 0.06;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `${-pad} ${-pad} ${L.width + 2 * pad} ${L.height + 2 * pad}`);
    svg.setAttribute("width", String(px));
    svg.setAttribute("height", String(Math.round(px * (L.height + 2 * pad) / (L.width + 2 * pad))));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const k = 1 - o2.gap;
    L.cells.forEach((c, i) => {
      if (o2.shape === "square" || o2.shape === "rounded") {
        const r = document.createElementNS(svgNS, "rect");
        const s = k;
        r.setAttribute("x", String(c.x - s / 2));
        r.setAttribute("y", String(c.y - s / 2));
        r.setAttribute("width", String(s));
        r.setAttribute("height", String(s));
        if (o2.shape === "rounded") r.setAttribute("rx", String(0.18 * s));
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
  var f2 = (n) => n.toFixed(3).replace(/^0/, "");
  function describe(b) {
    const m2 = b.m;
    return `${b.recipe.name}, seed ${b.seed}. Mean step ${f2(m2.meanStep)}, smallest ${f2(m2.minStep)}, ${m2.unevenness.toFixed(1)} times uneven, mean chroma ${f2(m2.meanChroma)}. ` + (b.gates.length ? `Would fail: ${b.gates.join("; ")}.` : "Passes every engine gate.");
  }
  function numbersLine(b) {
    const m2 = b.m;
    return `step ${f2(m2.meanStep)} \xB7 min ${f2(m2.minStep)} \xB7 ${m2.unevenness.toFixed(1)}\xD7 \xB7 C ${f2(m2.meanChroma)}/${f2(m2.maxChroma)}`;
  }
  var FAV_KEY = "gradlab.favs.v1";
  function loadFavs() {
    try {
      return JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
    } catch {
      return [];
    }
  }
  var favs = loadFavs();
  function saveFavs() {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favs));
    } catch {
    }
  }
  var favKey = (recipe, seed, o2) => `${recipe}|${seed}|${o2.space}|${o2.ease}|${o2.scheme}|${o2.intensity}|${o2.span}|${o2.chromaBoost}|${o2.radius}`;
  var isFav = (b) => favs.some((f) => favKey(f.recipe, f.seed, { ...o, ...f.opts }) === favKey(b.recipe.id, b.seed, b.opts));
  function snapshot(o2) {
    const { shape, gap, cols, rows, space, ease, scheme, intensity, chromaBoost, span, lightShift, radius, gamut, subtlety } = o2;
    return { shape, gap, cols, rows, space, ease, scheme, intensity, chromaBoost, span, lightShift, radius, gamut, subtlety };
  }
  var $ = (sel) => document.querySelector(sel);
  var o = { ...DEFAULTS };
  var enabled = new Set(RECIPES.map((r) => r.id));
  function seedFor(section, recipe, i) {
    return hashSeed("lab", section, recipe, i, o.batch);
  }
  function card(b, label) {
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
    name.textContent = label ?? `#${b.seed % 1e3}`;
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
  function favButton(b) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fav";
    const on = isFav(b);
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? "Remove from favorites" : "Add to favorites");
    btn.textContent = on ? "\u2605" : "\u2606";
    btn.addEventListener("click", () => {
      const key = favKey(b.recipe.id, b.seed, b.opts);
      const at = favs.findIndex((f) => favKey(f.recipe, f.seed, { ...o, ...f.opts }) === key);
      if (at >= 0) favs.splice(at, 1);
      else favs.push({ recipe: b.recipe.id, seed: b.seed, opts: snapshot(b.opts), note: "" });
      saveFavs();
      renderFavs();
      const now = at < 0;
      btn.setAttribute("aria-pressed", String(now));
      btn.setAttribute("aria-label", now ? "Remove from favorites" : "Add to favorites");
      btn.textContent = now ? "\u2605" : "\u2606";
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
    const recipe = RECIPES.find((r) => r.id === "corners");
    for (const s of Object.keys(SPACES)) {
      const b = sampleBoard(recipe, seed, o, cornerSampler(ring, s));
      const c = card(b, SPACES[s].label);
      const note = document.createElement("p");
      note.className = "note";
      note.textContent = SPACES[s].note;
      c.querySelector("figcaption").appendChild(note);
      host.appendChild(c);
    }
  }
  function renderEases() {
    const host = $("#eases");
    host.replaceChildren();
    const seed = seedFor("eases", "x", 0);
    const ring = pickColors(new Rng(seed), o.scheme === "any" ? "tetrad" : o.scheme, 4, o.intensity);
    const recipe = RECIPES.find((r) => r.id === "corners");
    const keep = o.ease;
    for (const e of Object.keys(EASES)) {
      o.ease = e;
      const b = sampleBoard(recipe, seed, o, cornerSampler(ring, o.space));
      const c = card(b, EASES[e].label);
      const note = document.createElement("p");
      note.className = "note";
      note.textContent = EASES[e].note;
      c.querySelector("figcaption").appendChild(note);
      host.appendChild(c);
    }
    o.ease = keep;
  }
  function surpriseV2(seed) {
    const rng = new Rng(hashSeed("v2", seed));
    const pool = ["corners", "corners", "mesh", "radial", "angled", "ribbon", "warped", "conic"];
    const pickId = rng.pick(pool);
    const recipe = RECIPES.find((r) => r.id === pickId);
    const local = {
      ...o,
      scheme: rng.pick(REAL_SCHEMES),
      space: rng.pick(["oklab", "oklch", "vivid", "vivid", "srgb", "paint"]),
      ease: rng.pick(["linear", "linear", "smooth", "easeOut", "wave", "terrace"]),
      intensity: rng.range(0.55, 1),
      radius: rng.range(0.35, 0.9),
      span: 1,
      chromaBoost: 1,
      lightShift: 0
    };
    return sampleBoard(recipe, seed, local);
  }
  function statLine(title, v) {
    const dl = document.createElement("dl");
    dl.className = "stats";
    const add2 = (k, val) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = val;
      dl.append(dt, dd);
    };
    const h = document.createElement("h3");
    h.textContent = title;
    add2("typical distance to its nearest look-alike board", f2(v.medianNearest));
    add2("boards with a near-copy in the set", `${v.lookAlikes} of 24`);
    add2("hue wheel covered", `${Math.round(v.hueCoverage * 100)}%`);
    add2("average chroma (vividness)", f2(v.meanChroma));
    add2("lightness range used", `${v.lightRange[0].toFixed(2)}\u2013${v.lightRange[1].toFixed(2)}`);
    const wrap = document.createElement("div");
    wrap.append(h, dl);
    return wrap;
  }
  function renderAudit() {
    const studio = RECIPES.find((r) => r.id === "studioSurprise");
    const now = Array.from({ length: 24 }, (_, i) => sampleBoard(studio, seedFor("audit", "now", i), o));
    const v2 = Array.from({ length: 24 }, (_, i) => surpriseV2(seedFor("audit", "v2", i)));
    const mini = (b) => {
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
      statLine("Today\u2019s \u201Csurprise me\u201D", variety(now)),
      statLine("Surprise v2 (recipe + style roll)", variety(v2))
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
      const local = { ...o, ...f.opts };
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
  function openZoom(b, local = b.opts) {
    const dlg = $("#zoom");
    $("#zoom-title").textContent = b.recipe.name;
    const art = $("#zoom-art");
    let shuffled = false;
    const draw = () => {
      let colors = b.hex;
      if (shuffled) {
        const rng = new Rng(b.seed ^ 1540483477);
        colors = rng.shuffle(b.hex);
      }
      art.replaceChildren(boardSvg(b, local, Math.min(520, window.innerWidth - 80), colors));
    };
    draw();
    const m2 = b.m;
    const rows = [
      ["Mean step (\u0394E_OK2)", f2(m2.meanStep)],
      ["Smallest / largest step", `${f2(m2.minStep)} / ${f2(m2.maxStep)}`],
      ["Unevenness (largest \xF7 smallest)", `${m2.unevenness.toFixed(2)}\xD7`],
      ["Closest look-alikes (near / far, \xF7 step)", `${m2.nearTwin.toFixed(2)} / ${m2.farTwin.toFixed(2)}`],
      ["Chroma mean / max", `${f2(m2.meanChroma)} / ${f2(m2.maxChroma)}`],
      ["Lightness range", `${m2.minL.toFixed(2)}\u2013${m2.maxL.toFixed(2)}`],
      ["Hue range", `${Math.round(m2.hueRange)}\xB0`],
      ["Engine gates", b.gates.length ? b.gates.join("; ") : "all pass"]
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
      })
    );
    $("#zoom-config").textContent = JSON.stringify({ recipe: b.recipe.id, seed: b.seed, ...snapshot(local) });
    const sh = $("#zoom-shuffle");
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
  var pending = 0;
  function schedule() {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(renderAll);
  }
  function fillSelect(id, entries) {
    const sel = $(id);
    sel.replaceChildren(
      ...entries.map(([v, label]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = label;
        return opt;
      })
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
    document.querySelectorAll("[data-opt]").forEach((el) => {
      const key = el.dataset.opt;
      const out = document.querySelector(`output[for="${el.id}"]`);
      const show = () => {
        if (out) out.textContent = el.value;
      };
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(o[key]);
      else el.value = String(o[key]);
      show();
      el.addEventListener("input", () => {
        const raw = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
        const cur = o[key];
        o[key] = typeof cur === "number" ? Number(raw) : raw;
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
      document.querySelectorAll("[data-opt]").forEach((el) => {
        const key = el.dataset.opt;
        if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(o[key]);
        else el.value = String(o[key]);
        el.dispatchEvent(new Event("input"));
      });
    });
    $("#zoom-close").addEventListener("click", () => $("#zoom").close());
    $("#copy-favs").addEventListener("click", async () => {
      const text = favs.map((f) => JSON.stringify({ recipe: f.recipe, seed: f.seed, ...f.opts })).join("\n");
      const status = $("#copy-status");
      try {
        await navigator.clipboard.writeText(text || "(no favorites yet)");
        status.textContent = `Copied ${favs.length} favorite${favs.length === 1 ? "" : "s"}.`;
      } catch {
        status.textContent = "Couldn't reach the clipboard \u2014 the settings are in each enlarged board.";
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
})();
