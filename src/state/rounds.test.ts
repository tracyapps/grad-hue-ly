import { beforeEach, expect, it, vi } from "vitest";
import { generateLevel } from "@/engine";
import { loadRounds, roundId, savedCommunity, updateRound, useRounds, type SavedRound } from "./rounds";

const storage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn() }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: storage }));

const params = { mode: "level", n: "1", journey: "grow" };
const puzzle = generateLevel(1, 777);
const id = roundId(puzzle, params);
const round: SavedRound = {
  id, params, placement: puzzle.placement, moves: 7, cornerAssist: false, title: "Journey",
};

beforeEach(() => {
  useRounds.setState([], true);
  vi.resetAllMocks();
});

it("keeps the latest move and removes only the finished round, even during rapid writes", async () => {
  const another = { ...round, id: "other" };
  void updateRound(another.id, another);
  void updateRound(id, round);
  await updateRound(id, { ...round, moves: 8 });
  expect(useRounds.getState().map(r => r.moves)).toEqual([8, 7]);
  await updateRound(id);
  expect(JSON.parse(storage.setItem.mock.calls.at(-1)![1])).toEqual([another]);
});

it("restores intact saves while ignoring duplicate or out-of-range tiles", async () => {
  storage.getItem.mockResolvedValue(JSON.stringify([
    null, { ...round, placement: [0, 0] }, { ...round, placement: [1, 2] }, round,
  ]));
  await loadRounds();
  expect(useRounds.getState()).toEqual([round]);
});

it("separates dates, board colors and mode even at the same size", () => {
  expect(roundId(puzzle, params, "2026-12-13")).not.toBe(id);
  expect(roundId(generateLevel(1, 888), params)).not.toBe(id);
  expect(roundId(puzzle, { mode: "today" })).not.toBe(id);
});

it("bounds storage and keeps the most recently touched puzzles", async () => {
  for (let i = 0; i < 14; i++) await updateRound(String(i), { ...round, id: String(i) });
  expect(useRounds.getState()).toHaveLength(12);
  expect(useRounds.getState()[0].id).toBe("13");
});

it("restores a community board offline and drops its source on completion", async () => {
  const community = {
    id: "abc", name: "lake", kind: "image" as const,
    canonical: Array(216).fill("#00abcd"),
  };
  const entry = { ...round, params: { mode: "community", id: community.id }, community };
  await updateRound(id, entry);
  useRounds.setState([], true);
  storage.getItem.mockResolvedValue(storage.setItem.mock.calls[0][1]);
  await loadRounds();
  expect(savedCommunity("abc")).toEqual(community);
  expect(savedCommunity("other")).toBeUndefined();
  await updateRound(id);
  expect(savedCommunity("abc")).toBeUndefined();
});

it("ignores malformed community colors without dropping the saved moves", async () => {
  const community = { id: "abc", name: "lake", kind: "image" as const, canonical: ["bad"] };
  await updateRound(id, { ...round, params: { mode: "community", id: "abc" }, community });
  expect(savedCommunity("abc")).toBeUndefined();
  expect(useRounds.getState()[0].moves).toBe(7);
});
