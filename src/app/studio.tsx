/**
 * The Studio — where you craft the game's content.
 *
 * Web-only for now (color pickers need DOM tooling). Pick a board shape —
 * four corners, warped, two-tone, rainbow or ribbon — its colors, and a
 * few dials (blend, angle, light/dark tilt, bend). Everything is also stored
 * as a canonical 12×18 color grid; the checker shows how it reads at every
 * preview size, "fix it" finds the smallest change that makes it pass, and
 * one tap plays it for real. (Gradients made from images before the shapes
 * arrived still play and share; they just can't be re-made from an image.)
 */

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { LayoutChangeEvent, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { createPortal } from "react-dom";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import GradientBackdrop from "@/components/GradientBackdrop";
import ScreenHeader from "@/components/ScreenHeader";
import {
  checkRecipe,
  colorLabels,
  defaultRecipe,
  fieldQuality,
  fixRecipe,
  isAmbiguous,
  hexToLab,
  labToHex,
  quantizeField,
  recipeField,
  resampleField,
  surpriseRecipe,
  verdictOk,
  SHAPE_COLORS,
  SHAPE_LABELS,
  type Lab,
  type Recipe,
  type RecipeShape,
  type Verdict,
} from "@/engine";
import MiniBoard from "@/components/MiniBoard";
import BoardSheet from "@/components/BoardSheet";
import UsernamePrompt from "@/components/UsernamePrompt";
import type { BoardChoice } from "@/components/BoardPicker";
import { useAccount } from "@/sync/account";
import { useCommunity } from "@/sync/community";
import { ApiError, explain } from "@/sync/api";
import {
  CANONICAL_COLS,
  CANONICAL_ROWS,
  gradientField,
  useStudio,
  type StudioGradient,
} from "@/state/studio";
import { palette, radius, spacing, type as typeScale, trackedUpper } from "@/theme";

const GRID_PRESETS = [
  { label: "5 × 6", cols: 5, rows: 6 },
  { label: "7 × 9", cols: 7, rows: 9 },
  { label: "9 × 12", cols: 9, rows: 12 },
  { label: "10 × 14", cols: 10, rows: 14 },
] as const;

const SHAPES: RecipeShape[] = ["corners", "warped", "twotone", "rainbow", "ribbon"];

/** A fresh recipe of this shape that passes the checker at every preview size. */
function surprise(shape: RecipeShape): Recipe {
  return surpriseRecipe(shape, Date.now() >>> 0, GRID_PRESETS);
}

/** Plain four corners at the classic blend: shared as corners (the server re-blends them). */
const isPlainCorners = (r: Recipe) => r.shape === "corners" && r.vivid === 0;

const HUE_NAMES: Array<[number, string]> = [
  [20, "rose"], [45, "coral"], [70, "amber"], [100, "gold"], [125, "lime"],
  [155, "green"], [185, "jade"], [215, "teal"], [245, "azure"], [275, "blue"],
  [300, "violet"], [325, "plum"], [350, "magenta"], [361, "rose"],
];

function colorName(hex: string): string {
  const lab = hexToLab(hex);
  const c = Math.hypot(lab.a, lab.b);
  if (c < 0.03) return lab.l > 0.75 ? "pearl" : lab.l < 0.4 ? "ink" : "slate";
  let h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  if (h < 0) h += 360;
  const name = HUE_NAMES.find(([lim]) => h < lim)?.[1] ?? "rose";
  return lab.l > 0.82 ? `pale ${name}` : lab.l < 0.45 ? `deep ${name}` : name;
}

/** A name when none is given: "gold to violet", or "gradient 7" for old image gradients. */
function autoName(colors: string[] | null, count: number): string {
  if (!colors) return `gradient ${count + 1}`;
  const a = colorName(colors[0]);
  const b = colorName(colors[colors.length - 1]);
  return a === b ? `${a} study` : `${a} to ${b}`;
}

type Readability = { label: string; note: string; ok: boolean };

const VERDICT_TEXT: Record<Verdict, string> = {
  clear: "clear",
  gentle: "gentle",
  subtle: "subtle",
  faint: "too faint",
  ambiguous: "ambiguous",
};

function readability(labs: Lab[], cols: number, rows: number): Readability {
  const q = fieldQuality(labs, cols, rows);
  if (isAmbiguous(q))
    return {
      label: "ambiguous",
      note: "some tiles are near-copies of each other (often two corners are too similar, or mirror each other) — try corners that differ more",
      ok: false,
    };
  if (q.minStep < 0.02)
    return {
      label: "too faint",
      note: "some neighbors are nearly identical on most screens — try a bigger contrast or a smaller grid",
      ok: false,
    };
  if (q.meanStep >= 0.08) return { label: "clear", note: "an easy, relaxing board", ok: true };
  if (q.meanStep >= 0.05) return { label: "gentle", note: "a comfortable challenge", ok: true };
  return { label: "subtle", note: "a real whisper — expert territory", ok: true };
}

/**
 * Portals raw DOM controls into a View that lives in the normal React Native
 * layout — the inputs render exactly where this component sits, clickable,
 * never trapped below the app.
 */
function PortalIntoView({ children }: { children: React.ReactNode }) {
  // Web-only escape hatch: the RN View's ref exposes the underlying DOM node.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hostRef = useRef<any>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const el = hostRef.current as HTMLElement | null;
    if (el && typeof el.appendChild === "function") setHost(el);
  }, []);

  return (
    <>
      <View ref={hostRef} collapsable={false} />
      {host ? createPortal(children, host) : null}
    </>
  );
}

/**
 * The seamless preview, painted into a tiny canvas (one pixel per sample)
 * and let the browser smooth it as it scales up. Hundreds of views were the
 * slow part of dragging a color picker; one canvas repaint is near free.
 */
function SmoothPreview({ colors, cols, rows }: { colors: string[]; cols: number; rows: number }) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  // Paint whenever the colors change OR the canvas first appears (the portal
  // mounts it a moment after this component does).
  useEffect(() => {
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(cols, rows);
    colors.forEach((hex, i) => {
      const v = parseInt(hex.slice(1), 16);
      img.data[i * 4] = (v >> 16) & 255;
      img.data[i * 4 + 1] = (v >> 8) & 255;
      img.data[i * 4 + 2] = v & 255;
      img.data[i * 4 + 3] = 255;
    });
    ctx.putImageData(img, 0, 0);
  }, [canvas, colors, cols, rows]);
  return (
    <PortalIntoView>
      <canvas
        ref={setCanvas}
        width={cols}
        height={rows}
        role="img"
        aria-label="smooth preview of the gradient"
        style={{ display: "block", width: "100%", aspectRatio: `${cols} / ${rows}`, borderRadius: radius.md, imageRendering: "auto" }}
      />
    </PortalIntoView>
  );
}

function StudioForm({
  legacy,
  name,
  onName,
  recipe,
  onRecipe,
}: {
  /** Editing an old image gradient: no colors to pick until a shape is chosen. */
  legacy: boolean;
  name: string;
  onName: (v: string) => void;
  recipe: Recipe;
  onRecipe: (r: Recipe) => void;
}) {
  const r = recipe;
  const labels = colorLabels(r.shape);
  const set = (patch: Partial<Recipe>) => onRecipe({ ...r, ...patch });
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <PortalIntoView>
      <style>{ghCss}</style>
      <div className="gh-studio-form">
        <label className="gh-label" htmlFor="gh-name">name</label>
        <input
          id="gh-name"
          className="gh-name"
          type="text"
          aria-label="Gradient name"
          placeholder="name this gradient (or we’ll name it for you)"
          value={name}
          onChange={(e) => onName(e.target.value)}
          maxLength={28}
        />
        {legacy ? (
          <p className="gh-help">made from an image — pick a shape above to start over with colors</p>
        ) : (
          <>
            <fieldset className="gh-fieldset">
              <legend className="gh-label">colors</legend>
              <div className={`gh-corners gh-corners--${r.colors.length}`}>
                {r.colors.map((c, i) => (
                  <label key={`${r.shape}-${i}`} className="gh-corner">
                    <input
                      type="color"
                      aria-label={`${labels[i]} color`}
                      value={c}
                      onChange={(e) => {
                        const colors = [...r.colors];
                        colors[i] = e.target.value;
                        set({ colors });
                      }}
                    />
                    <span>{labels[i]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="gh-dials">
              {r.shape !== "rainbow" && (
                <div className="gh-dial">
                  <label htmlFor="gh-vivid">blend <span className="gh-ends">straight ↔ vivid</span></label>
                  <input
                    id="gh-vivid"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(r.vivid * 100)}
                    aria-valuetext={pct(r.vivid)}
                    aria-describedby="gh-vivid-help"
                    onChange={(e) => set({ vivid: Number(e.target.value) / 100 })}
                  />
                  <output htmlFor="gh-vivid">{pct(r.vivid)}</output>
                  <p id="gh-vivid-help" className="gh-help">
                    straight meets in the middle through gray · vivid keeps colors bright all the way across
                  </p>
                </div>
              )}
              {(r.shape === "twotone" || r.shape === "rainbow") && (
                <div className="gh-dial">
                  <label htmlFor="gh-angle">direction</label>
                  <input
                    id="gh-angle"
                    type="range"
                    min={0}
                    max={355}
                    step={5}
                    value={r.angle}
                    aria-valuetext={`${r.angle} degrees`}
                    onChange={(e) => set({ angle: Number(e.target.value) })}
                  />
                  <output htmlFor="gh-angle">{r.angle}°</output>
                </div>
              )}
              {(r.shape === "twotone" || r.shape === "rainbow" || r.shape === "ribbon") && (
                <div className="gh-dial">
                  <label htmlFor="gh-tilt">light ↔ dark across</label>
                  <input
                    id="gh-tilt"
                    type="range"
                    min={-100}
                    max={100}
                    step={5}
                    value={Math.round(r.tilt * 100)}
                    aria-valuetext={r.tilt === 0 ? "none" : `${pct(Math.abs(r.tilt))} ${r.tilt > 0 ? "lighter" : "darker"} first`}
                    onChange={(e) => set({ tilt: Number(e.target.value) / 100 })}
                  />
                  <output htmlFor="gh-tilt">{Math.round(r.tilt * 100)}</output>
                </div>
              )}
              {r.shape === "warped" && (
                <div className="gh-dial">
                  <label htmlFor="gh-bend">bend</label>
                  <input
                    id="gh-bend"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(r.bend * 100)}
                    aria-valuetext={pct(r.bend)}
                    onChange={(e) => set({ bend: Number(e.target.value) / 100 })}
                  />
                  <output htmlFor="gh-bend">{pct(r.bend)}</output>
                </div>
              )}
              {r.shape === "ribbon" && (
                <fieldset className="gh-fieldset gh-dial">
                  <legend>runs</legend>
                  <div className="gh-radios">
                    <label><input type="radio" name="gh-across" checked={r.across} onChange={() => set({ across: true })} /> left → right</label>
                    <label><input type="radio" name="gh-across" checked={!r.across} onChange={() => set({ across: false })} /> top → bottom</label>
                  </div>
                </fieldset>
              )}
            </div>
          </>
        )}
      </div>
    </PortalIntoView>
  );
}

const ghCss = `
.gh-studio-form { display: flex; flex-direction: column; gap: 12px; margin: 10px 0 14px; }
.gh-label { font: 500 11px Outfit, sans-serif; letter-spacing: 2.4px; text-transform: uppercase; color: #E08E6D; margin-bottom: -6px; }
.gh-name {
  background: #1F1B24; color: #ECE7E1; border: 1px solid #FFFFFF14; border-radius: 14px;
  padding: 12px 16px; font-size: 15px; font-family: Outfit, sans-serif; outline: none;
}
.gh-name:focus { border-color: #E08E6D; }
.gh-studio-form :focus-visible { outline: 2px solid #E08E6D; outline-offset: 2px; }
.gh-fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.gh-fieldset legend { padding: 0; margin-bottom: 8px; }
.gh-corners { display: flex; gap: 18px; justify-content: center; flex-wrap: wrap; }
.gh-corner { display: flex; flex-direction: column; align-items: center; gap: 6px; font: 500 11px Outfit, sans-serif; color: #958E9C; letter-spacing: 2px; }
.gh-corner input[type="color"] {
  width: 52px; height: 44px; border: none; border-radius: 10px; cursor: pointer; background: none; padding: 0;
}
.gh-corner input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
.gh-corner input[type="color"]::-webkit-color-swatch { border: 1px solid #FFFFFF22; border-radius: 10px; }
.gh-dials { display: flex; flex-direction: column; gap: 14px; max-width: 460px; width: 100%; margin: 4px auto 0; }
.gh-dial { display: grid; grid-template-columns: 1fr auto; align-items: center; column-gap: 12px; row-gap: 4px; color: #ECE7E1; font: 400 14px Outfit, sans-serif; }
.gh-dial > label, .gh-dial > legend { grid-column: 1 / -1; font: 500 11px Outfit, sans-serif; letter-spacing: 2px; text-transform: uppercase; color: #958E9C; }
.gh-ends { text-transform: none; letter-spacing: 0.5px; color: #958E9C; margin-left: 6px; }
.gh-dial input[type="range"] { width: 100%; accent-color: #E08E6D; min-height: 28px; }
.gh-dial output { font: 500 13px Outfit, sans-serif; color: #ECE7E1; min-width: 3.5em; text-align: right; }
.gh-help { grid-column: 1 / -1; margin: 0; color: #958E9C; font: 400 13px/1.4 Outfit, sans-serif; }
.gh-radios { display: flex; gap: 18px; flex-wrap: wrap; grid-column: 1 / -1; }
.gh-radios label { display: flex; gap: 6px; align-items: center; cursor: pointer; }
.gh-radios input { accent-color: #E08E6D; }
`;

export default function Studio() {
  if (Platform.OS !== "web") {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>the studio lives on the web</Text>
          <Text style={styles.noticeBody}>
            craft gradients at gradhuely.com/studio, then play them everywhere
          </Text>
        </View>
      </SafeAreaView>
    );
  }
  return <StudioWeb />;
}

function StudioWeb() {
  const gradients = useStudio((s) => s.gradients);
  const addGradient = useStudio((s) => s.add);
  const removeGradient = useStudio((s) => s.remove);
  const updateGradient = useStudio((s) => s.update);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [libraryView, setLibraryView] = useState<"grid" | "list">("grid");
  const editing = gradients.find((g) => g.id === editingId) ?? null;

  const [name, setName] = useState("");
  // Every new gradient starts from a fresh surprise that passes at every size.
  const [recipe, setRecipeRaw] = useState<Recipe>(() => surprise("corners"));
  /** Set while editing an old image gradient (until a shape is picked). */
  const [legacyCanonical, setLegacyCanonical] = useState<string[] | null>(null);
  /** Last "fix it" result, with the recipe before it (for undo). */
  const [fixMsg, setFixMsg] = useState<{ text: string; undo?: Recipe } | null>(null);
  const setRecipe = (r: Recipe) => {
    setRecipeRaw(r);
    setLegacyCanonical(null);
    setJustSaved(null);
    setFixMsg(null);
  };
  const [grid, setGrid] = useState<{ label: string; cols: number; rows: number }>(
    GRID_PRESETS[1],
  );
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const [availWidth, setAvailWidth] = useState(600);

  const onMeasure = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setAvailWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
  };

  // Color pickers fire many times a second while dragging. The swatches
  // follow the drag right away; the previews and the checker (the heavy
  // part) follow this deferred copy, so React can skip stale in-between
  // values instead of queueing every one of them.
  const shown = useDeferredValue(recipe);

  const canonical = useMemo(
    () => legacyCanonical ?? recipeField(recipe, CANONICAL_COLS, CANONICAL_ROWS).map(labToHex),
    [legacyCanonical, recipe],
  );

  // The solved field at any size: the recipe painted exactly, or (old image
  // gradients) a smooth bicubic resample of the stored grid — the same paths play uses.
  const fieldAt = useMemo(
    () => (cols: number, rows: number): Lab[] =>
      legacyCanonical
        ? resampleField(legacyCanonical.map(hexToLab), CANONICAL_COLS, CANONICAL_ROWS, cols, rows)
        : recipeField(shown, cols, rows),
    [legacyCanonical, shown],
  );

  const smooth = useMemo(() => fieldAt(32, 20).map(labToHex), [fieldAt]);

  const tileLabs = useMemo(() => fieldAt(grid.cols, grid.rows), [fieldAt, grid]);
  const tileColors = useMemo(
    () => quantizeField(tileLabs, grid.cols, grid.rows),
    [tileLabs, grid],
  );
  const read = useMemo(
    () => readability(tileColors.map(hexToLab), grid.cols, grid.rows),
    [tileColors, grid],
  );
  // The checker at every preview size, so switching sizes holds no surprises.
  const verdicts = useMemo(
    () =>
      GRID_PRESETS.map((g) => ({
        ...g,
        verdict: legacyCanonical
          ? (readability(quantizeField(fieldAt(g.cols, g.rows), g.cols, g.rows).map(hexToLab), g.cols, g.rows).ok ? "subtle" : "faint") as Verdict
          : checkRecipe(shown, g.cols, g.rows),
      })),
    [legacyCanonical, shown, fieldAt],
  );
  const failsUpToGrid = verdicts.some((v) => v.cols * v.rows <= grid.cols * grid.rows && !verdictOk(v.verdict));

  const fixIt = () => {
    const fx = fixRecipe(recipe, grid, GRID_PRESETS);
    if (!fx) {
      setFixMsg({ text: "no small fix found at this size — try a smaller grid or colors that differ more" });
      return;
    }
    const before = recipe;
    setRecipe(fx.recipe);
    setFixMsg({ text: `fixed: ${fx.summary}`, undo: before });
  };

  // Exact square tiles that always fit: bounded by available width AND a
  // comfortable preview height — the full grid is visible at every size.
  const GROUT = 1;
  const tileSide = Math.max(
    8,
    Math.floor(
      Math.min(
        (availWidth - grid.cols * GROUT) / grid.cols,
        440 / grid.rows,
      ),
    ),
  );

  const finalName = () => name.trim() || autoName(legacyCanonical ? null : recipe.colors, gradients.length);

  /** What gets stored: plain four corners stay "corners"; every other shape is shared as its grid. */
  const source = (): Pick<StudioGradient, "kind" | "canonical" | "corners" | "recipe"> =>
    legacyCanonical
      ? { kind: "image", canonical, corners: undefined, recipe: undefined }
      : isPlainCorners(recipe)
        ? { kind: "corners", canonical, corners: recipe.colors.slice(0, 4) as [string, string, string, string], recipe }
        : { kind: "image", canonical, corners: undefined, recipe };

  const save = () => {
    const id = addGradient({
      name: finalName(),
      ...source(),
    });
    setEditingId(null);
    setJustSaved(id);
  };

  const saveChanges = () => {
    if (!editing) return;
    updateGradient(editing.id, {
      name: finalName(),
      ...source(),
    });
    setJustSaved(editing.id);
    setEditingId(null);
  };

  /** Load a library gradient into the editor. */
  const edit = (g: StudioGradient) => {
    setEditingId(g.id);
    setJustSaved(null);
    setName(g.name);
    setFixMsg(null);
    if (g.recipe) {
      setRecipeRaw(g.recipe);
      setLegacyCanonical(null);
    } else if (g.kind === "corners" && g.corners) {
      setRecipeRaw(defaultRecipe("corners", [...g.corners]));
      setLegacyCanonical(null);
    } else setLegacyCanonical(g.canonical);
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setName("");
  };

  const play = (g: StudioGradient, cols: number, rows: number) => {
    router.push({
      pathname: "/play",
      params: { mode: "studio", id: g.id, cols: String(cols), rows: String(rows) },
    });
  };

  // ---- choose a size before playing
  const [sheetFor, setSheetFor] = useState<StudioGradient | null>(null);
  const [sheetChoice, setSheetChoice] = useState<BoardChoice>({ cols: 7, rows: 9 });
  const openSheet = (g: StudioGradient) => {
    setSheetChoice({ cols: grid.cols, rows: grid.rows });
    setSheetFor(g);
  };
  const sheetPreview = useMemo(
    () =>
      sheetFor
        ? {
            colors: quantizeField(gradientField(sheetFor, sheetChoice.cols, sheetChoice.rows), sheetChoice.cols, sheetChoice.rows),
            cols: sheetChoice.cols,
            rows: sheetChoice.rows,
          }
        : null,
    [sheetFor, sheetChoice],
  );
  const sheetNote = useMemo(() => {
    if (!sheetPreview) return null;
    const r = readability(sheetPreview.colors.map(hexToLab), sheetPreview.cols, sheetPreview.rows);
    return { text: `${r.label} — ${r.note}`, warn: !r.ok };
  }, [sheetPreview]);

  // ---- share to the community
  const publish = useCommunity((s) => s.publish);
  const unpublish = useCommunity((s) => s.unpublish);
  const [shareMsg, setShareMsg] = useState<{ id: string; text: string } | null>(null);
  const [askName, setAskName] = useState<StudioGradient | null>(null);

  const share = async (g: StudioGradient) => {
    const acct = useAccount.getState();
    if (acct.status !== "signed-in") {
      setShareMsg({ id: g.id, text: "sign in from your account page to share with the community" });
      return;
    }
    if (!acct.username) {
      setAskName(g);
      return;
    }
    setShareMsg({ id: g.id, text: "sharing…" });
    try {
      if (g.sharedId) await unpublish(g.sharedId).catch(() => {});
      const board = await publish({
        name: g.name,
        kind: g.kind,
        corners: g.kind === "corners" ? g.corners : undefined,
        canonical: g.canonical,
      });
      updateGradient(g.id, { sharedId: board.id });
      setShareMsg({ id: g.id, text: "shared — it's in the community gallery" });
    } catch (e) {
      setShareMsg({ id: g.id, text: explain(e instanceof ApiError ? e.code : "") });
    }
  };

  const unshare = async (g: StudioGradient) => {
    if (!g.sharedId) return;
    try {
      await unpublish(g.sharedId);
    } catch {
      /* already gone */
    }
    updateGradient(g.id, { sharedId: undefined });
    setShareMsg({ id: g.id, text: "removed from the community" });
  };

  // Library thumbnails only change when the library or the preview size does —
  // not on every color drag (they used to be rebuilt on every render).
  const thumbs = useMemo(() => {
    const m = new Map<string, { big: string[]; small: string[] }>();
    for (const g of gradients)
      m.set(g.id, {
        big: quantizeField(gradientField(g, grid.cols, grid.rows), grid.cols, grid.rows),
        small: quantizeField(gradientField(g, 6, 8), 6, 8),
      });
    return m;
  }, [gradients, grid]);

  // The tile preview and the library are memoized so a color drag only
  // repaints what actually changed.
  const tilePreview = useMemo(
    () => (
      <>
          <View
            style={[
              styles.tilePreview,
              {
                width: grid.cols * tileSide,
                height: grid.rows * tileSide,
                alignSelf: "center",
              },
            ]}
          >
            {tileColors.map((c, i) => (
              <View
                key={i}
                style={{
                  position: "absolute",
                  left: (i % grid.cols) * tileSide + GROUT / 2,
                  top: Math.floor(i / grid.cols) * tileSide + GROUT / 2,
                  width: tileSide - GROUT,
                  height: tileSide - GROUT,
                  backgroundColor: c,
                }}
              />
            ))}
          </View>
      </>
    ),
    [tileColors, tileSide, grid],
  );

  const library = useMemo(
    () => (
      <>
          {/* Library */}
          <View style={styles.libraryHeader}>
            <Text style={styles.sectionLabel}>library</Text>
            <View style={styles.viewToggle} accessibilityRole="radiogroup">
              {(["grid", "list"] as const).map((v) => (
                <Pressable
                  key={v}
                  accessibilityRole="radio"
                  aria-checked={libraryView === v}
                  onPress={() => setLibraryView(v)}
                  style={[styles.viewChip, libraryView === v && styles.viewChipActive]}
                >
                  <Text style={[styles.viewChipText, libraryView === v && styles.viewChipTextActive]}>{v}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          {gradients.length === 0 && (
            <Text style={styles.empty}>nothing crafted yet</Text>
          )}
          {libraryView === "grid" ? (
            <View style={styles.libraryGrid}>
              {gradients.map((g) => (
                <View key={g.id} style={[styles.gridCard, g.id === editingId && styles.gridCardEditing]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Play ${g.name} at ${grid.label}`}
                    onPress={() => openSheet(g)}
                    style={styles.gridArt}
                  >
                    <MiniBoard
                      colors={thumbs.get(g.id)?.big ?? []}
                      cols={grid.cols}
                      rows={grid.rows}
                      height={150}
                      radius={radius.sm}
                    />
                  </Pressable>
                  <Text style={styles.gridName} numberOfLines={1}>{g.name}</Text>
                  {shareMsg?.id === g.id && (
                    <Text style={styles.shareMsg} accessibilityLiveRegion="polite">{shareMsg.text}</Text>
                  )}
                  <View style={styles.gridActions}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${g.name}`} hitSlop={6} style={styles.gridActionHit} onPress={() => edit(g)}>
                      <Text style={styles.gridAction}>edit</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Play ${g.name} — choose a size`} hitSlop={6} style={styles.gridActionHit} onPress={() => openSheet(g)}>
                      <Text style={styles.gridAction}>play</Text>
                    </Pressable>
                    {g.sharedId ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Stop sharing ${g.name}`} hitSlop={6} style={styles.gridActionHit} onPress={() => void unshare(g)}>
                        <Text style={styles.gridActionShared}>shared ✓</Text>
                      </Pressable>
                    ) : (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Share ${g.name} with the community`} hitSlop={6} style={styles.gridActionHit} onPress={() => void share(g)}>
                        <Text style={styles.gridAction}>share</Text>
                      </Pressable>
                    )}
                    <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${g.name}`} hitSlop={6} style={styles.gridActionHit} onPress={() => removeGradient(g.id)}>
                      <Text style={styles.gridActionDim}>delete</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            gradients.map((g) => (
              <View key={g.id} style={[styles.libraryRow, g.id === editingId && styles.gridCardEditing]}>
                <MiniBoard
                  colors={thumbs.get(g.id)?.small ?? []}
                  cols={6}
                  rows={8}
                  height={52}
                  radius={radius.sm}
                />
                <View style={styles.libraryInfo}>
                  <Text style={styles.libraryName}>{g.name}</Text>
                  <Text style={styles.libraryMeta}>
                    {g.recipe ? SHAPE_LABELS[g.recipe.shape] : g.kind === "image" ? "image" : "four corners"} · plays at any size
                  </Text>
                </View>
                <Pressable accessibilityRole="button" style={styles.playChip} onPress={() => edit(g)} accessibilityLabel={`Edit ${g.name}`}>
                  <Text style={styles.playChipText}>edit</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={styles.playChip} onPress={() => openSheet(g)} accessibilityLabel={`Play ${g.name} — choose a size`}>
                  <Text style={styles.playChipText}>play</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  style={styles.playChip}
                  onPress={() => void (g.sharedId ? unshare(g) : share(g))}
                  accessibilityLabel={g.sharedId ? `Stop sharing ${g.name}` : `Share ${g.name} with the community`}
                >
                  <Text style={styles.playChipText}>{g.sharedId ? "shared ✓" : "share"}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => removeGradient(g.id)} accessibilityLabel={`Delete ${g.name}`}>
                  <Text style={styles.delete}>×</Text>
                </Pressable>
              </View>
            ))
          )}
          {gradients.length > 0 && (
            <Text style={styles.libraryHint}>
              thumbnails show the {grid.label} board — change the size under "as tiles" to compare at any difficulty
            </Text>
          )}
      </>
    ),
    // Handlers only use state setters and stores, so these are all it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gradients, grid, libraryView, editingId, shareMsg, thumbs],
  );

  const justSavedGradient = justSaved ? gradients.find((g) => g.id === justSaved) ?? null : null;

  return (
    <View style={{ flex: 1 }}>
      <GradientBackdrop />
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <ScreenHeader title="studio" />

        <ScrollView contentContainerStyle={styles.content}>
          <View onLayout={onMeasure} collapsable={false} />
          {/* Board shape */}
          <View style={styles.modeRow} accessibilityRole="radiogroup" accessibilityLabel="Board shape">
            {SHAPES.map((m) => {
              const on = !legacyCanonical && recipe.shape === m;
              return (
                <Pressable
                  accessibilityRole="radio"
                  aria-checked={on}
                  key={m}
                  style={[styles.modeChip, on && styles.modeChipActive]}
                  onPress={() => {
                    if (on) return;
                    // Keep the colors you have where the new shape has room for them; surprise the rest.
                    const fresh = surprise(m);
                    const n = SHAPE_COLORS[m];
                    const keep = legacyCanonical ? [] : recipe.colors.slice(0, n);
                    setRecipe({ ...fresh, colors: [...keep, ...fresh.colors.slice(keep.length)], vivid: m === "rainbow" ? 1 : recipe.shape === "rainbow" ? fresh.vivid : recipe.vivid });
                  }}
                >
                  <Text style={[styles.modeText, on && styles.modeTextActive]}>{SHAPE_LABELS[m]}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* DOM form: name + color pickers / file input */}
          {editing && (
            <View style={styles.editBanner} accessibilityLiveRegion="polite">
              <Text style={styles.editBannerText}>
                editing <Text style={styles.editBannerName}>{editing.name}</Text>
              </Text>
              <Pressable accessibilityRole="button" onPress={cancelEdit} hitSlop={8}>
                <Text style={styles.ghostButtonText}>cancel</Text>
              </Pressable>
            </View>
          )}

          <StudioForm
            legacy={legacyCanonical !== null}
            name={name}
            onName={setName}
            recipe={recipe}
            onRecipe={setRecipe}
          />

          <Pressable accessibilityRole="button"
            style={styles.surprise}
            onPress={() => setRecipe(surprise(recipe.shape))}
            accessibilityLabel={`Suggest new ${SHAPE_LABELS[recipe.shape]} colors that pass at every size`}
          >
            <Text style={styles.surpriseText}>surprise me</Text>
          </Pressable>

          {/* Smooth preview: the true 2D field, seamless */}
          <Text style={styles.sectionLabel}>preview</Text>
          <SmoothPreview colors={smooth} cols={32} rows={20} />

          {/* Tile preview */}
          <Text style={styles.sectionLabel}>as tiles</Text>
          <View style={styles.gridRow}>
            {GRID_PRESETS.map((g) => (
              <Pressable accessibilityRole="button"
                key={g.label}
                style={[styles.gridChip, grid.label === g.label && styles.gridChipActive]}
                onPress={() => setGrid(g)}
              >
                <Text style={styles.gridChipText}>{g.label}</Text>
              </Pressable>
            ))}
          </View>
          {tilePreview}

          <View
            style={[styles.readRow, !read.ok && styles.readRowWarn]}
            accessibilityLiveRegion="polite"
          >
            <Text style={[styles.readLabel, !read.ok && styles.readLabelWarn]}>{read.label}</Text>
            <Text style={styles.readNote}>{read.note}</Text>
          </View>

          <View style={styles.checkList} accessibilityLabel="Checker at every size">
            {verdicts.map((v) => {
              const ok = verdictOk(v.verdict);
              return (
                <Text key={v.label} style={[styles.checkItem, !ok && styles.checkItemWarn]}>
                  {ok ? "✓" : "✗"} {v.label} · {VERDICT_TEXT[v.verdict]}
                </Text>
              );
            })}
          </View>

          {!legacyCanonical && (failsUpToGrid || fixMsg) && (
            <View style={styles.fixRow} accessibilityLiveRegion="polite">
              {failsUpToGrid && (
                <Pressable accessibilityRole="button" style={styles.fixButton} onPress={fixIt}
                  accessibilityLabel={`Fix it: find the smallest change that passes up to ${grid.label}`}>
                  <Text style={styles.fixButtonText}>fix it for {grid.label}</Text>
                </Pressable>
              )}
              {fixMsg && <Text style={styles.fixNote}>{fixMsg.text}</Text>}
              {fixMsg?.undo && (
                <Pressable accessibilityRole="button" hitSlop={8} accessibilityLabel="Undo the fix"
                  onPress={() => setRecipe(fixMsg.undo!)}>
                  <Text style={styles.ghostButtonText}>undo</Text>
                </Pressable>
              )}
            </View>
          )}

          {editing ? (
            <View style={styles.saveRow}>
              <Pressable accessibilityRole="button" style={[styles.saveButton, styles.saveFlex]} onPress={saveChanges}>
                <Text style={styles.saveButtonText}>save changes</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={[styles.ghostButton, styles.saveFlex]} onPress={save}>
                <Text style={styles.ghostButtonText}>save as new</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.ghostButton} onPress={cancelEdit}>
                <Text style={styles.ghostButtonText}>cancel</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable accessibilityRole="button" style={styles.saveButton} onPress={save}>
              <Text style={styles.saveButtonText}>save to library</Text>
            </Pressable>
          )}
          {justSavedGradient && (
            <View style={styles.savedBox} accessibilityLiveRegion="polite">
              <Text style={styles.savedNote}>
                saved to your library{justSavedGradient.sharedId ? " · shared with the community" : ""}
              </Text>
              {!justSavedGradient.sharedId && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Share ${justSavedGradient.name} with the community`}
                  onPress={() => void share(justSavedGradient)}
                  style={styles.savedShare}
                >
                  <Text style={styles.savedShareText}>share with the community</Text>
                </Pressable>
              )}
              {shareMsg?.id === justSavedGradient.id && !justSavedGradient.sharedId && (
                <Text style={styles.shareMsg}>{shareMsg.text}</Text>
              )}
            </View>
          )}

          {library}
        </ScrollView>
      </SafeAreaView>

      <BoardSheet
        visible={sheetFor !== null}
        title={sheetFor?.name ?? ""}
        byline={sheetFor?.sharedId ? "yours · shared with the community" : "yours"}
        value={sheetChoice}
        onChange={setSheetChoice}
        preview={sheetPreview}
        note={sheetNote}
        onPlay={() => {
          if (!sheetFor) return;
          const g = sheetFor;
          setSheetFor(null);
          play(g, sheetChoice.cols, sheetChoice.rows);
        }}
        onClose={() => setSheetFor(null)}
      />

      <UsernamePrompt
        visible={askName !== null}
        onDone={(ok) => {
          const g = askName;
          setAskName(null);
          if (ok && g) void share(g);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", padding: spacing.md },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  backIcon: { color: palette.textDim, fontSize: 26 },
  title: { ...typeScale.title, color: palette.text, flex: 1, textAlign: "center" },
  content: {
    padding: spacing.xl,
    gap: spacing.md,
    maxWidth: 960,
    width: "100%",
    alignSelf: "center",
    paddingBottom: 80,
  },
  notice: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xxl, gap: spacing.sm },
  noticeTitle: { ...typeScale.heading, ...trackedUpper, color: palette.text, textAlign: "center" },
  noticeBody: { ...typeScale.body, color: palette.textDim, textAlign: "center" },
  modeRow: { flexDirection: "row", gap: spacing.sm, justifyContent: "center", flexWrap: "wrap" },
  modeChip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: palette.surface,
  },
  modeChipActive: { backgroundColor: palette.accentSoft, borderWidth: 1, borderColor: palette.accent },
  modeText: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  modeTextActive: { color: palette.accent },
  sectionLabel: { ...typeScale.small, ...trackedUpper, color: palette.accent, marginTop: spacing.md },
  surprise: {
    alignSelf: "center",
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  surpriseText: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  saveRow: { flexDirection: "row", gap: spacing.sm, alignItems: "stretch", flexWrap: "wrap" },
  saveFlex: { flexGrow: 1 },
  ghostButton: {
    borderWidth: 1,
    borderColor: palette.line,
    borderRadius: radius.pill,
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.sm,
  },
  ghostButtonText: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  editBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: palette.accentSoft,
    borderWidth: 1,
    borderColor: palette.accent,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  editBannerText: { ...typeScale.small, ...trackedUpper, color: palette.text },
  editBannerName: { color: palette.accent },
  libraryHeader: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  viewToggle: { flexDirection: "row", gap: 4, backgroundColor: palette.surface, borderRadius: radius.pill, padding: 3 },
  viewChip: { paddingHorizontal: spacing.md, paddingVertical: 5, borderRadius: radius.pill },
  viewChipActive: { backgroundColor: palette.surfaceRaised },
  viewChipText: { ...typeScale.small, ...trackedUpper, color: palette.textFaint },
  viewChipTextActive: { color: palette.text },
  libraryGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  gridCard: {
    width: 150,
    flexGrow: 1,
    maxWidth: 220,
    backgroundColor: palette.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  gridCardEditing: { borderColor: palette.accent },
  gridArt: { alignItems: "center", justifyContent: "center", height: 150 },
  gridName: { ...typeScale.body, color: palette.text },
  gridActions: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.md, rowGap: 0 },
  gridActionHit: { minHeight: 36, justifyContent: "center" },
  savedBox: { alignItems: "center", gap: spacing.sm },
  savedShare: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.accent,
    justifyContent: "center",
  },
  savedShareText: { ...typeScale.small, ...trackedUpper, color: palette.accent },
  gridAction: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  gridActionShared: { ...typeScale.small, ...trackedUpper, color: "#7FD1A8" },
  shareMsg: { ...typeScale.small, color: palette.textDim },
  gridActionDim: { ...typeScale.small, ...trackedUpper, color: palette.textFaint },
  libraryHint: { ...typeScale.small, color: palette.textFaint, textAlign: "center" },
  readRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: palette.surface,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  readRowWarn: { borderWidth: 1, borderColor: palette.accent },
  checkList: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg, rowGap: 4, justifyContent: "center" },
  checkItem: { ...typeScale.small, color: "#7FD1A8" },
  checkItemWarn: { color: palette.accent },
  fixRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: spacing.md },
  fixButton: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.accent,
    justifyContent: "center",
  },
  fixButtonText: { ...typeScale.small, ...trackedUpper, color: palette.accent },
  fixNote: { ...typeScale.small, color: palette.textDim },
  readLabel: { ...typeScale.small, ...trackedUpper, color: palette.text, minWidth: 84 },
  readLabelWarn: { color: palette.accent },
  readNote: { ...typeScale.small, color: palette.textDim, flex: 1 },
  gridRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  gridChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: palette.surface,
  },
  gridChipActive: { borderWidth: 1, borderColor: palette.accent },
  gridChipText: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  tilePreview: {
    borderRadius: radius.sm,
    overflow: "hidden",
  },
  saveButton: {
    backgroundColor: palette.accent,
    borderRadius: radius.pill,
    paddingVertical: 15,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  saveButtonText: { ...typeScale.label, ...trackedUpper, color: palette.onAccent },
  savedNote: { ...typeScale.small, color: palette.textFaint, textAlign: "center" },
  empty: { ...typeScale.body, color: palette.textFaint },
  libraryRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: palette.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
  },
  libraryInfo: { flex: 1, gap: 2 },
  libraryName: { ...typeScale.body, color: palette.text },
  libraryMeta: { ...typeScale.small, color: palette.textFaint },
  playChip: {
    backgroundColor: palette.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  playChipText: { ...typeScale.small, ...trackedUpper, color: palette.textDim },
  delete: { color: palette.textFaint, fontSize: 22, paddingHorizontal: 4 },
});
