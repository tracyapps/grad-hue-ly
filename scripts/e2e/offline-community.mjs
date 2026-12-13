// Run against an Expo web export. Only the local bundle and one board response are available.
import { chromium, expect } from "@playwright/test";
import { extname, join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? "dist");
const origin = "http://localhost:8090";
const browser = await chromium.launch({ args: process.env.PLAY_SYNC_CHROMIUM_ARGS?.split(" ") ?? [] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  let requests = 0;
  await page.route("**/*", route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname.startsWith("/api/")) {
      requests++;
      if (requests !== 1 || pathname !== "/api/boards") return route.abort();
      return route.fulfill({ json: { board: {
        id: "sample", name: "Lagoon", author: "artist", kind: "corners",
        corners: ["#ff0000", "#00ccff", "#ddff00", "#cc00ff"],
        canonical: Array(216).fill("#3399ff"),
      } } });
    }
    return route.fulfill({ path: join(dir, extname(pathname) ? pathname : "index.html") });
  });
  await page.addInitScript(() => {
    if (!localStorage.getItem("gradhuely-profile")) {
      localStorage.setItem("gradhuely-profile", JSON.stringify({
        version: 3, state: { worldSeed: 777, onboarded: true, settings: { showMoves: true, sound: false } },
      }));
    }
  });
  await page.goto(origin + "/play?mode=community&id=sample&cols=7&rows=9");
  await expect(page.getByText(/memorize the gradient/)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByText(/drag, or tap two tiles/)).toBeVisible();
  const swap = async () => {
    for (const key of ["ArrowRight", "Space", "ArrowRight", "Space"]) await page.keyboard.press(key);
  };
  const colors = () => page.getByTestId(/^tile-/).evaluateAll(nodes =>
    nodes.map(node => getComputedStyle(node).backgroundColor));
  await swap();
  await expect(page.getByText("1 move", { exact: true })).toBeVisible();
  const before = await colors();
  expect(before).toHaveLength(63);
  await page.goto(origin);
  await page.getByRole("button", { name: /resume.*lagoon/i }).tap();
  await expect(page.getByText("1 move", { exact: true })).toBeVisible();
  expect(await colors()).toEqual(before);
  await swap();
  await expect(page.getByText("2 moves", { exact: true })).toBeVisible();
  expect(requests).toBe(1);
  console.log("Community resumed with all 63 tiles intact and accepted another move without fetching the board again.");
} finally {
  await browser.close();
}
