/**
 * The Studio library — gradients you craft yourself (from images or corner
 * colors), stored as a canonical 12×18 color grid so any play size can be
 * sampled from it without keeping the original image around.
 */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { bilinearField, hexToLab, recipeField, resampleField, type Lab, type Recipe } from "@/engine";
import { STUDIO_CAP } from "@/sync/merge";

export const CANONICAL_COLS = 12;
export const CANONICAL_ROWS = 18;

export interface StudioGradient {
  id: string;
  name: string;
  kind: "image" | "corners";
  createdAt: number;
  updatedAt?: number;
  /** Row-major hex colors, CANONICAL_COLS × CANONICAL_ROWS. */
  canonical: string[];
  /** For 'corners' sources: TL, TR, BL, BR. */
  corners?: [string, string, string, string];
  /**
   * How the gradient was built in the Studio (shape, colors, blend…), so it
   * can be edited again and re-painted exactly at any size. Boards that are
   * anything but plain four corners are shared as their canonical grid.
   */
  recipe?: Recipe;
  /** Set once shared to the community: the public board's id. */
  sharedId?: string;
}

/** Anything a board can be played from: a Studio gradient or a community board. */
export interface BoardSource {
  kind: "image" | "corners";
  recipe?: Recipe;
  corners?: readonly string[];
  canonical: string[];
}

interface StudioState {
  gradients: StudioGradient[];
  /** id → when it was deleted (so account sync doesn't resurrect it). */
  deleted: Record<string, number>;
  /** Replace the library wholesale (account sync applies a merged copy). */
  replace: (gradients: StudioGradient[], deleted: Record<string, number>) => void;
  add: (g: Omit<StudioGradient, "id" | "createdAt">) => string;
  /** Edit a saved gradient in place (name, colors, source). */
  update: (id: string, patch: Partial<Omit<StudioGradient, "id" | "createdAt">>) => void;
  remove: (id: string) => void;
}

export const useStudio = create<StudioState>()(
  persist(
    (set, get) => ({
      gradients: [],
      deleted: {},
      replace: (gradients, deleted) => set({ gradients, deleted }),
      add: (g) => {
        const id = `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
        set({
          gradients: [{ ...g, id, createdAt: Date.now() }, ...get().gradients].slice(
            0,
            STUDIO_CAP,
          ),
        });
        return id;
      },
      update: (id, patch) =>
        set({
          gradients: get().gradients.map((g) =>
            g.id === id ? { ...g, ...patch, updatedAt: Date.now() } : g,
          ),
        }),
      remove: (id) =>
        set({
          gradients: get().gradients.filter((g) => g.id !== id),
          deleted: { ...get().deleted, [id]: Date.now() },
        }),
    }),
    {
      name: "gradhuely-studio",
      skipHydration: true,
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      migrate: (persisted) => {
        const st = persisted as Partial<StudioState>;
        return { ...st, deleted: st.deleted ?? {} } as StudioState;
      },
    },
  ),
);

/**
 * The solved field for a library gradient at any board size. Corner
 * and recipe gradients are re-painted exactly at the requested size; image gradients
 * are resampled smoothly (bicubic in OKLab) from the stored grid — never
 * nearest-neighbor, which skipped source columns and caused visible jumps.
 */
export function gradientField(g: BoardSource, cols: number, rows: number): Lab[] {
  if (g.recipe) return recipeField(g.recipe, cols, rows);
  if (g.kind === "corners" && g.corners && g.corners.length === 4) {
    return bilinearField(g.corners.map(hexToLab) as [Lab, Lab, Lab, Lab], cols, rows);
  }
  return resampleField(g.canonical.map(hexToLab), CANONICAL_COLS, CANONICAL_ROWS, cols, rows);
}
