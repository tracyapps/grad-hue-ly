import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import type { Puzzle } from "@/engine";
import type { BoardSource } from "./studio";

export type RoundSource = Pick<BoardSource, "kind" | "canonical" | "corners"> & {
  id: string;
  name: string;
  author?: string;
};

const KEY = "gradhuely-rounds-v1";
export interface SavedRound {
  id: string;
  params: Record<string, string>;
  title: string;
  dateISO?: string;
  placement: number[];
  moves: number;
  cornerAssist: boolean;
  community?: RoundSource;
}

export function roundId(puzzle: Puzzle, params: Record<string, string>, date?: string) {
  return JSON.stringify([params, date, puzzle.cols, puzzle.rows, puzzle.colors]);
}

function valid(r: SavedRound) {
  const a = r?.placement;
  return typeof r?.id === "string" && typeof r.title === "string" &&
    typeof r.params?.mode === "string" && Object.values(r.params).every(v => typeof v === "string") &&
    typeof r.cornerAssist === "boolean" && Number.isSafeInteger(r.moves) && r.moves >= 0 &&
    Array.isArray(a) && a.length > 0 && a.length <= 280 && new Set(a).size === a.length &&
    a.every(i => Number.isInteger(i) && i >= 0 && i < a.length);
}

export const useRounds = create<SavedRound[]>(() => []);

// Keep the source with its unfinished round. A cold launch can then rebuild
// the board without a network request, even if the player changes its size.
export function savedCommunity(id: string): RoundSource | undefined {
  const source = useRounds.getState().find(r =>
    r.params.mode === "community" && r.params.id === id && r.community?.id === id
  )?.community;
  if (!source || typeof source.name !== "string" ||
      (source.author !== undefined && typeof source.author !== "string")) return;
  const hex = (color: unknown) => typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color);
  if (!Array.isArray(source.canonical) || source.canonical.length !== 12 * 18 ||
      !source.canonical.every(hex)) return;
  if (source.kind === "image" || (source.kind === "corners" &&
      Array.isArray(source.corners) && source.corners.length === 4 && source.corners.every(hex))) {
    return source;
  }
}

let pending = Promise.resolve();

export async function loadRounds() {
  try {
    const data = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]");
    if (Array.isArray(data)) useRounds.setState(data.filter(valid).slice(0, 12), true);
  } catch {
    // Storage may be unavailable in private browsing. Keep playing in memory.
  }
}

// Serialize writes so a slow previous move cannot resurrect a completed board.
export function updateRound(id: string, round?: SavedRound) {
  const rounds = useRounds.getState().filter(r => r.id !== id);
  if (round) rounds.unshift(round);
  return writeRounds(rounds.slice(0, 12));
}

export function clearRounds() {
  return writeRounds([]);
}

function writeRounds(recent: SavedRound[]) {
  useRounds.setState(recent, true);
  pending = pending.then(() => AsyncStorage.setItem(KEY, JSON.stringify(recent)))
    .catch(() => console.warn("Unable to save puzzle progress on this device."));
  return pending;
}
