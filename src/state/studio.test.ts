import { expect, it, vi } from "vitest";
import { useStudio } from "./studio";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) },
}));

it("saving a new gradient past 100 doesn't push out the oldest", () => {
  for (let n = 0; n < 150; n++) {
    useStudio.getState().add({ name: `board ${n}`, kind: "corners", canonical: [] });
  }
  const { gradients } = useStudio.getState();
  expect(gradients).toHaveLength(150);
  expect(gradients.at(-1)?.name).toBe("board 0");
});
