import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import type { Puzzle } from "@/engine";

const KEY = "gradhuely-rounds-v1";
export interface SavedRound {
  id: string;
  params: Record<string, string>;
  title: string;
  dateISO?: string;
  placement: number[];
  moves: number;
  cornerAssist: boolean;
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
