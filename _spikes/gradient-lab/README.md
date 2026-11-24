# gradient lab (spike)

Throwaway playground for board variety. Not part of the app build.

**Open it:** double-click `index.html` (works straight from the file system).

**After editing `lab.ts`,** rebuild `lab.js`:

```sh
npx esbuild _spikes/gradient-lab/lab.ts --bundle --format=iife --outfile=_spikes/gradient-lab/lab.js
```

(or skip the build and run `npx vite _spikes/gradient-lab`, then change the script tag to `<script type="module" src="lab.ts">`.)

Section 0 compares **Engine v2** (`v2.ts`, the candidate) with today's engine. All of v2's tuning numbers live in the `V2` object at the top of `v2.ts`.
The "Today's engine" rows call the real engine in `src/engine`, so they always match the game.
Big boards (14×20) take a few seconds to redraw after you move a slider.
Favorites are saved in this browser only; "Copy settings" puts them on the clipboard to paste back to Claude.
