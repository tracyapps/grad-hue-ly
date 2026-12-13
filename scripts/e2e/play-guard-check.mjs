/**
 * On a phone, a mis-grab on the board must never leak out to the browser: no
 * text gets selected, a touch at the screen edge is swallowed before it can
 * become a "back" swipe, and the page can't overscroll into a refresh — while
 * play that *starts* at the edge (tile drags, the back button) carries on
 * working. Emulates a touch phone and drives real touch events.
 *
 *   npx expo start --web --port 8090
 *   node scripts/e2e/play-guard-check.mjs      (GH_BASE=http://localhost:PORT overrides)
 */
import { chromium } from "@playwright/test";

const BASE = process.env.GH_BASE ?? "http://localhost:8090";
const PLAY = `${BASE}/play?mode=endless&v=5&cols=7&rows=9&sub=subtle`;
const COLS = 7;
const EDGE = 24; // px of screen edge the guard owns — keep in step with webPlayGuard.ts
const PROFILE = JSON.stringify({
  state: { worldSeed: 777, onboarded: true, settings: { showMoves: true, sound: false } },
  version: 3,
});
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

let failed = 0;
const check = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

const browser = await chromium.launch();
const context = await browser.newContext(PHONE);
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
await page.addInitScript((profile) => localStorage.setItem("gradhuely-profile", profile), PROFILE);
// A listener added after the app's own, so it sees whether the app cancelled the touch.
await page.addInitScript(() => {
  window.touchPrevented = null;
  window.addEventListener("touchstart", (e) => (window.touchPrevented = e.defaultPrevented));
});

// Real touch input.
const touch = {
  down: (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }),
  move: (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }),
  up: () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
};
const drag = async ([x0, y0], [x1, y1]) => {
  await touch.down(x0, y0);
  for (let i = 1; i <= 8; i++) {
    await touch.move(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8);
    await page.waitForTimeout(16);
  }
  await touch.up();
  await page.waitForTimeout(250);
};
const tap = async (p) => {
  await touch.down(p[0], p[1]);
  await page.waitForTimeout(40);
  await touch.up();
  await page.waitForTimeout(250);
};
/** Tap, then report whether the app cancelled that touchstart. */
const preventedAt = async (p) => {
  await tap(p);
  return page.evaluate(() => window.touchPrevented);
};
const mouseDrag = async ([x0, y0], [x1, y1]) => {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(100);
};
const selection = () => page.evaluate(() => getSelection().toString().trim());
const moves = () =>
  page.locator("body").innerText().then((t) => Number((t.match(/\b(\d+) moves?\b/) ?? [0, 0])[1]));
const center = (b) => [b.x + b.width / 2, b.y + b.height / 2];
/** Deepest element whose text matches — the HUD and hint lines have no test IDs. */
const textBox = (source) =>
  page.evaluate((src) => {
    const r = new RegExp(src, "i");
    const el = [...document.querySelectorAll("div,span")].find(
      (e) => e.children.length === 0 && r.test(e.textContent.trim()),
    );
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { userSelect: getComputedStyle(el).userSelect, center: [b.x + b.width / 2, b.y + b.height / 2] };
  }, source);

// --- Playing ---------------------------------------------------------------
await page.goto(BASE, { waitUntil: "load" }); // somewhere for "back" to land
await page.goto(PLAY, { waitUntil: "load" });
await page.getByText(/memorize the gradient/).waitFor();

const board = await page.getByTestId("board").boundingBox();
const cell = async (n) => (await page.getByTestId(`tile-${n}`).first().boundingBox());
const title = await textBox("^[a-z '&-]+$");
const subtitle = await textBox(`^${COLS}×9`);
const revealHint = await textBox("memorize the gradient");
const back = await page.getByRole("button", { name: "Leave puzzle" }).boundingBox();
const backCorner = [back.x + 4, back.y + back.height / 2];
console.log("board:", JSON.stringify(board), "| touch points:", await page.evaluate(() => navigator.maxTouchPoints));

// The lock is on, browser-wide, only while this screen is up.
const on = await page.evaluate(() => {
  const cs = (el, p) => getComputedStyle(el)[p];
  return {
    playing: document.documentElement.classList.contains("gh-playing"),
    overscroll: [cs(document.documentElement, "overscrollBehavior"), cs(document.body, "overscrollBehavior")],
  };
});
check("play screen switches the guard on", on.playing);
check("no pull-to-refresh / swipe-navigation overscroll", on.overscroll.every((v) => v === "none"));
check(
  "HUD and hint text can't be selected",
  [title, subtitle, revealHint].every((t) => t && t.userSelect === "none"),
);
await page.mouse.click(title.center[0], title.center[1], { clickCount: 2 });
await page.waitForTimeout(80);
check("double-click on the HUD title selects nothing", (await selection()) === "");

// A touch that begins in the screen-edge band is cancelled before it can become a swipe…
const midY = board.y + board.height / 2;
check("touch at the left screen edge is cancelled", (await preventedAt([4, midY])) === true);
check(
  "touch at the right screen edge is cancelled",
  (await preventedAt([PHONE.viewport.width - 4, midY])) === true,
);
check("touch away from the edges is left alone", (await preventedAt(title.center)) === false);

// …but never a control: cancelling a touchstart also cancels its click. The
// back button sits in the band, and leaving with it is the last check below.
check("back button reaches into the guarded band", backCorner[0] < EDGE);

// …and tiles at the edge still play. (First column, second row — the corners are anchors.)
const edgeCell = await cell(COLS);
const edgeGrab = [edgeCell.x + 5, edgeCell.y + edgeCell.height / 2];
check("tiles stay outside both gesture bands", board.x >= EDGE && board.x + board.width <= PHONE.viewport.width - EDGE);
await tap(edgeGrab); // skips the reveal
const started = await page.getByText(/drag, or tap two tiles/).waitFor({ timeout: 5000 }).then(() => true, () => false);
check("tap on an edge tile starts the round", started);
const hint = await textBox("tap two tiles");
check("in-play hint can't be selected either", hint && hint.userSelect === "none");

// Mis-grabs select nothing, and count for nothing.
let movesSoFar = await moves();
await mouseDrag([385, hint.center[1]], [4, hint.center[1]]);
check("mouse drag across the hint line selects nothing", (await selection()) === "");
await drag(title.center, [title.center[0] + 40, board.y + board.height - 8]);
check("drag from the HUD down across the board selects nothing", (await selection()) === "");
check("…and isn't counted as a move", (await moves()) === movesSoFar);
await drag([board.x - 6, board.y + 40], [board.x + 50, hint.center[1]]);
check("drag from the gutter beside the board selects nothing", (await selection()) === "");

await drag(edgeGrab, center(await cell(COLS + 1)));
movesSoFar += 1;
check("drag of an edge tile still swaps", (await moves()) === movesSoFar);

const tileColors = () => page.locator('[data-testid^="tile-"]').evaluateAll(tiles =>
  tiles.map(t => [t.dataset.testid, getComputedStyle(t).backgroundColor]).sort().join("|"));
const before = await tileColors();
await page.reload();
await page.getByText("1 move", { exact: true }).waitFor({ timeout: 5000 });
check("reload restores every tile and the move count", await tileColors() === before && await moves() === 1);

// --- Leaving ---------------------------------------------------------------
check("touch on the back button is left alone", (await preventedAt(backCorner)) === false);
const leftPuzzle = await page.waitForURL(`${BASE}/`, { timeout: 5000 }).then(() => true, () => false);
if (leftPuzzle) await page.getByText(/endless gradients, at your pace/i).waitFor();
check("tapping the back button in the corner still leaves the puzzle", leftPuzzle);
const off = await page.evaluate(() => {
  const cs = (el, p) => getComputedStyle(el)[p];
  const tagline = [...document.querySelectorAll("div,span")].find(
    (e) => e.children.length === 0 && /endless gradients/i.test(e.textContent),
  );
  return {
    overscroll: cs(document.documentElement, "overscrollBehavior"),
    selectable: tagline ? cs(tagline, "userSelect") : null,
  };
});
check("guard is off again once the board is gone", off.overscroll === "auto" && off.selectable === "auto");
check("edge touches are left alone off the board", (await preventedAt([3, 12])) === false);
check("…without nudging the home screen", page.url() === `${BASE}/`);

await page.getByRole("button", { name: /resume.*endless/i }).click();
await page.getByText("1 move", { exact: true }).waitFor({ timeout: 5000 });
check("resume reopens the same Endless puzzle", await tileColors() === before && await moves() === 1);

// --- First run: the tutorial board is guarded too ---------------------------
const fresh = await (await browser.newContext(PHONE)).newPage();
await fresh.addInitScript(
  (profile) => localStorage.setItem("gradhuely-profile", profile),
  JSON.stringify({ state: { onboarded: false }, version: 3 }),
);
const guarded = () => fresh.evaluate(() => document.documentElement.classList.contains("gh-playing"));
await fresh.goto(BASE, { waitUntil: "load" });
await fresh.getByText(/welcome to grad\[hue\]ly/i).waitFor();
check("first-run tutorial board is guarded", await guarded());
await fresh.getByRole("button", { name: /skip/i }).click();
await fresh.getByText(/endless gradients, at your pace/i).waitFor();
check("…and released once it's done", !(await guarded()));

console.log("--- console/page errors:", errors.length);
for (const e of errors.slice(0, 10)) console.log(e);
console.log(failed ? `--- ${failed} check(s) FAILED` : "--- all checks passed");
await browser.close();
process.exit(failed ? 1 : 0);
