/**
 * Engine v2 audit — every Journey level plus every Endless preset × subtlety,
 * measured on the FINAL hex colors. Run: npx tsx scripts/audit/audit-v2.ts [levels]
 *   pass      — no lookalikes, no twins, ≤3% eye-weak, ≤3% creased
 *   eye-weak  — tiles hard to tell from a neighbor (incl. diagonals), eye-adjusted
 *   creased   — specks / lines
 */
import {
  generateLevel, generateEndless, generateToday, hexToLab, checkBoard, passes, rectLayout, SIZE_PRESETS, deltaP, type Puzzle,
} from "../../src/engine";

const N = Number(process.argv[2] ?? 400);
type Row = { shape?: string; name: string; ms: number; pass: boolean; weak: number; creased: number; look: number; twins: number; distinct: boolean; minL: number; chroma: number; step: number; minStep: number };
function measure(name: string, make: () => Puzzle): Row {
  const t0 = performance.now();
  const p = make();
  const ms = performance.now() - t0;
  const labs = p.colors.map(hexToLab);
  const L = rectLayout(p.cols, p.rows);
  const r = checkBoard(labs, L);
  const n = labs.length;
  let s = 0, mn = 9;
  for (const [i, j] of L.adj) { const d = deltaP(labs[i], labs[j]); s += d; mn = Math.min(mn, d); }
  return {
    shape: (p as any).shape, name, ms, weak: r.eyeWeak / n, creased: r.creased / n, look: r.lookalikes, twins: r.twins,
    pass: passes(r, n),
    distinct: new Set(p.colors).size === n,
    minL: Math.min(...labs.map((c) => c.l)),
    chroma: labs.reduce((a, c) => a + Math.hypot(c.a, c.b), 0) / n,
    step: s / L.adj.length, minStep: mn,
  };
}
const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const pct = (a: number[], q: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * q))]; };
function report(title: string, rows: Row[]) {
  const fails = rows.filter((r) => !r.pass);
  console.log(`\n${title}: ${rows.length} boards · pass ${rows.length - fails.length}/${rows.length} · all distinct ${rows.every((r) => r.distinct)}`);
  console.log(`  chroma med ${med(rows.map((r) => r.chroma)).toFixed(3)} · step med ${med(rows.map((r) => r.step)).toFixed(3)} · smallest step ${Math.min(...rows.map((r) => r.minStep)).toFixed(4)} · darkest ${Math.min(...rows.map((r) => r.minL)).toFixed(3)}`);
  console.log(`  eye-weak p90 ${(100 * pct(rows.map((r) => r.weak), 0.9)).toFixed(1)}% · creased p90 ${(100 * pct(rows.map((r) => r.creased), 0.9)).toFixed(1)}% · lookalike pairs ${rows.reduce((a, r) => a + r.look, 0)} · twins ${rows.reduce((a, r) => a + r.twins, 0)}`);
  console.log(`  ms med ${med(rows.map((r) => r.ms)).toFixed(0)} · p95 ${pct(rows.map((r) => r.ms), 0.95).toFixed(0)} · max ${Math.max(...rows.map((r) => r.ms)).toFixed(0)}`);
  const fb = rows.filter((r) => r.shape === "fallback").length;
  console.log(`  fell back to the v1 sweep: ${fb}`);
  for (const f of fails.slice(0, 8)) console.log(`  ✗ ${f.name}: weak ${(100 * f.weak).toFixed(1)}% creased ${(100 * f.creased).toFixed(1)}% look ${f.look} twins ${f.twins}`);
}
const journey: Row[] = [];
for (let n = 1; n <= N; n++) journey.push(measure(`L${n}`, () => generateLevel(n)));
report("Journey", journey);
const endless: Row[] = [];
for (const [c, r] of SIZE_PRESETS) for (const sub of ["gentle", "subtle", "ethereal"] as const) for (let nonce = 0; nonce < 6; nonce++)
  endless.push(measure(`${c}x${r} ${sub} #${nonce}`, () => generateEndless(nonce, c, r, sub)));
report("Endless", endless);
const today: Row[] = [];
for (let d = 0; d < 60; d++) { const iso = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10); today.push(measure(iso, () => generateToday(iso))); }
report("Today", today);
