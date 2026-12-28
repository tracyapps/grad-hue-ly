import { expect, it, vi } from "vitest";
import { useProfile } from "./profile";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) },
}));

it("collects every solved board in the gallery, well past 200", () => {
  for (let n = 0; n < 900; n++) {
    useProfile.getState().recordSolve({ kind: "zen", zenNonce: n, grid: "7x9", subtlety: "subtle", moves: 80 });
  }
  const { gallery, solvedCount } = useProfile.getState();
  expect(solvedCount).toBe(900);
  expect(gallery).toHaveLength(900);
  expect(gallery[0].nonce).toBe(899);
  expect(gallery.at(-1)?.nonce).toBe(0);
});
