# grad[hue]ly

Endless, zen gradient puzzles — Expo (web + iOS + Android).

```bash
npm install
npx expo start          # dev server (press w for web)
npm test                # engine invariants (vitest)
npx tsc --noEmit        # typecheck
npx tsx scripts/audit/audit-v2.ts 400   # engine v2 report: Journey, Endless, Today
npx tsx scripts/audit/audit.ts 600      # v1 surface report (the "sweep" shape), levels 1–600
```

## How a board is made (src/engine)

- **v2.ts** — engine v2 (Nov 2026, from the gradient lab in `_spikes/gradient-lab`).
  Every generated board rolls a shape (sweep · four corners · angled two-tone ·
  warped · ribbon), picks colors relative to each hue's own limit, stretches the
  board to the difficulty's step, keeps lightness in 0.36–0.95, and handles
  off-screen colors with a *smooth dial* (fit-to-screen → soft edge → clip,
  painted from a few control points; never clips dark areas). Then it's checked
  — eye-adjusted steps (light and muted pairs count as closer), no creases, no
  look-alikes, no far-apart twins — and re-rolled if it fails. If nothing passes
  it keeps whichever is closer to passing: its best try or the v1 board.
  Journey follows each chapter's mood; Endless, Today and Zen roam freely.
- **field.ts** — the v1 surface, now v2's "sweep" shape: every board is a smooth surface in OKLab: two *orthogonal*
  flows (a hue arc or straight sweep, and a lightness/chroma ramp) plus an
  optional twist perpendicular to both. Steps are constant along every row and
  column, two tiles in different places can never look alike, and the whole
  surface is checked against the sRGB gamut before it's accepted — nothing is
  clamped, so nothing kinks.
- **quantize.ts** — picks each tile's 8-bit color to preserve the *differences*
  between neighbors, not just each color on its own.
- **difficulty.ts** — the curve: a 17-rung size ladder (4×4 → 10×14) and a step
  size in ΔE_OK2 that never drops below `MIN_STEP` (0.036).
- **palettes.ts** — one color mood per chapter.

`checkBoard()` (v2) reports eye-weak tiles, creases, look-alikes and twins on the
final hex colors; the tests run it over levels 1–400, several worlds, Today, Zen
and every Endless preset × subtlety. `fieldQuality()` still covers v1 surfaces
and Studio boards.

## Playing modes

- **Journey** — numbered levels with chapter color moods. Boards grow with the
  levels, or pick a fixed size from the home card ("9×12 · your size").
- **Endless** — your size (3–14 × 3–20) and contrast, new colors forever.
- **Community** — boards made in the Studio and shared by players (@name).
  Pick a board, choose its size, play; "next board" / "surprise me" keep you going.
- **Today** — one shared board per day.

## Backend (Vercel functions + Neon)

| route | what |
| --- | --- |
| `GET/PUT /api/profile` | one JSON progress snapshot per player (sync) |
| `GET/PUT /api/me` | your public @name |
| `GET/POST/DELETE /api/boards` | community boards (list new/popular, share, delete; admins hide) |
| `POST /api/board-solve` | count a solve |

Auth is Neon Auth (email codes); every authed route verifies the JWT against
the project's JWKS. SQL lives in `db/migrations/` — run them in order.

Env vars (Vercel): `DATABASE_URL` (from the Neon integration),
`NEON_AUTH_BASE_URL`, `EXPO_PUBLIC_NEON_AUTH_URL` (same URL, exposed to the web
build — accounts stay hidden until it's set), optional `ADMIN_USER_IDS`
(comma-separated auth user ids allowed to hide community boards).

Local end-to-end test with real API handlers, in-memory Postgres and a fake auth:

```bash
EXPO_PUBLIC_NEON_AUTH_URL=http://localhost:8090/auth npx expo export -p web -o dist-e2e
npx tsx scripts/e2e/integration-server.mts dist-e2e &
node scripts/e2e/community-flow.mjs
```

## Brand & type

- Google Sans Flex (variable) on the web: headlines ~650–720 weight with ROND 15,
  body ~340 with ROND 0 — see `face()` in `src/theme.ts`. Native falls back to Outfit.
- Logomark "solved" (`src/components/brand/Logomark.tsx`) and the wordmark with the
  animated `[hue]` gradient (`Wordmark.tsx`) — both stop cycling under reduce motion.
- `scripts/web-postbuild.mjs` bakes title, social cards, icons and the font link into
  `dist/index.html`; static files live in `public/` (og-image, icons).

## Controls

Drag a tile onto another, **or** tap two tiles, **or** (web) use the arrow keys
and Space/Enter. Escape puts a picked-up tile back.

## Native beta

Run `npm run beta:check` before a build. For a first EAS build, sign in with
`npx eas-cli@latest login` and link the project with `npx eas-cli@latest init`.
Choose the existing gradhuely project if one is already registered.
The preview profiles bundle the game and run without Metro or expo-dev-client.
The separate development profile requires `npx expo install expo-dev-client`.

| Command | Target |
| --- | --- |
| `npm run beta:android` | Internal APK for Android phones, tablets or emulators |
| `npm run beta:simulator` | iPhone or iPad simulator, no physical device signing |
| `npm run beta:ios` | Internal signed iPhone and iPad build for registered devices |

Register physical iOS devices with `npx eas-cli@latest device:create` before
building. Preview reads live public boards and reports solves to gradhuely.com.
Accounts, Studio creation and tip links stay on the web during this beta.

### On-device checks

- Start Journey in airplane mode, then swap the outer tiles by drag and by tap.
  Rotate mid-puzzle. Leave using the back button and resume.
- On a 14×20 Endless board, note the moves, force-close and reopen. Check
  placement, corner locks and count. Finish and verify the saved round clears.
- Open a Community puzzle online, make a swap, then go offline and relaunch.
  Resume and make another swap. Reconnect and retry the Community list.
- Check sound, haptics, reduced motion, safe areas and large text on both platforms.

The offline regression test accepts a web export directory. Run
`npx expo export --platform web` then `node scripts/e2e/offline-community.mjs dist`.

### Release model

Keep the beta and website ad-free. For the public native release, try one
stationary ad below the main menu, away from play controls. Reserve space
before loading so a late ad cannot move a button under a finger. Never show
ads during play, on completion, or between boards. Keep all puzzles free.
Offer permanent removal through a single non-consumable purchase with a
restore action. Verify purchases and restoration in both stores' sandboxes
before enabling ads. Keep ads hidden while purchase status is unknown.
Compare net proceeds against hosting and developer fees before adding any
placements. No ad or purchase SDK is included yet.
