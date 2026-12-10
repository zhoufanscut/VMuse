# AGENTS.md

> **New to the codebase?** Read [GLOSSARY.md](GLOSSARY.md) first — it defines the project's
> vocabulary (asset types, ids, catalog, state, the rendering pipeline). This file then layers
> on the architecture and the **critical invariants** those terms are bound by.

## Project type

VMuse is a **static TypeScript web app** — plain HTML + CSS + strict TypeScript (`tsc`-compiled into gitignored `dist/` as vanilla ES modules) + JSON data files. DevDependencies are `typescript` and `@types/node` only (zero runtime dependencies), no bundler, no linter, and zero-dep unit tests via Node's built-in `node --test`. Shiki loads at runtime from `esm.sh` CDN. Deployed to **GitHub Pages** via GitHub Actions (`.github/workflows/ci-deploy.yml`).

## Architecture

```
index.html  →  style.css + dist/main.js  ←  tsc compiles src/**/*.ts
src/
  ├── main.ts            — boot orchestrator + stored asset restore
  ├── types.d.ts         — shared app, manifest, theme, and Shiki type declarations
  ├── state.ts           — pub/sub store, localStorage + URL hash sync
  ├── themes.ts          — Shiki highlighter (@4.5.0, esm.sh, JS regex engine), lazy theme registry + runtime theme store
  ├── fonts.ts           — CDN font loading, installed-font detection, custom/found font store
  ├── languages.ts       — sample loading and caching
  ├── preview.ts         — render with race-condition guard + CSS variable style updates
  ├── theme-validate.ts  — theme shape + hex-only color validation (browser AND Node)
  ├── keys.ts            — the localStorage key names
  ├── util.ts            — fetch helpers (HTTP-error-checked JSON/text), errorMessage, isValidHttpsUrl
  └── ui/
      ├── sidebar-fonts.ts   — fonts sidebar pills
      ├── sidebar-themes.ts  — themes sidebar pills (lazy meta via IntersectionObserver)
      ├── controls.ts        — size slider, ligatures, italic, lang tabs, Export button
      ├── uploaders.ts       — custom font/theme upload dialogs
      ├── export.ts          — "Use this setup in VS Code" dialog
      ├── dialog.ts          — shared <dialog> chrome, status/guard helpers + inline SVG icons
      └── pill.ts            — shared pill helpers: remove "×", search box, fuzzyMatch, roving tabindex, keys

scripts/
  └── rebuild-index.ts     — validates data/ and generates data/_index.json

test/
  ├── theme-validate.test.ts — zero-dep unit tests for src/theme-validate.ts
  └── rebuild-index.test.ts  — zero-dep unit tests for scripts/rebuild-index.ts

data/
  ├── _index.json          — build-generated catalog (gitignored; embedded font/language manifests + repo theme ids)
  ├── fonts/<id>.json      — font manifests
  ├── themes/<id>.json     — VSCode theme JSONs
  ├── themes/_builtin.json — Shiki built-in theme names
  ├── languages/<id>.json  — language manifests
  └── samples/<id>.txt     — sample code files
```

Under `tsconfig.json` (`"module": "NodeNext"`, `"verbatimModuleSyntax": true`, `"erasableSyntaxOnly": true`, `"types": []`), all relative imports in `src/**/*.ts` use explicit `.js` extensions with `./` prefix (matching native browser ESM emitted into `dist/`). All `fetch()` calls use `./` prefix (required for GitHub Pages project sites). Node files (`scripts/**/*.ts`, `test/**/*.ts`) are typechecked separately by `tsconfig.node.json` (`"noEmit": true`, `"allowImportingTsExtensions": true`, `"types": ["node"]`, no `DOM` lib) and run directly via Node's native TypeScript type stripping.

`src/theme-validate.ts` is the one module shared with Node (`scripts/rebuild-index.ts` and `test/theme-validate.test.ts` import `../src/theme-validate.ts` directly via Node's native TypeScript type stripping). Keep it free of DOM and Node APIs (enforced by checking it under both `tsconfig.json` and `tsconfig.node.json`), keep **zero runtime imports** (only top-level `import type` if any — never inline `import { type ... }`), and use erasable TS syntax only so `node scripts/rebuild-index.ts` and `npm test` run without a build step.

The DOM order in `index.html` is header → language tabs → controls → preview → fonts sidebar → themes sidebar (the reading and Tab order); CSS grid areas in `style.css` place them visually. Don't reorder the markup to match the visual layout.

**`_index.json` vs `_builtin.json`**: `_index.json` embeds the validated **repo** font and language manifests plus the sorted list of repo theme ids. Shiki built-in theme names live separately in `data/themes/_builtin.json` (a string array) and are NOT in `_index.json`. The sidebar merges both lists at runtime, and both built-in and repo themes load lazily via `ensureTheme` (`src/themes.ts`) + `IntersectionObserver` (`src/ui/sidebar-themes.ts`). When adding a repo theme, ensure the id doesn't collide with any name in `_builtin.json`. CI only checks that `_builtin.json` is an array of strings; at boot, `initHighlighter` in `src/themes.ts` filters out names Shiki doesn't bundle (one `console.error`) and returns the valid list, so a typo hides that theme instead of stopping the app from starting.

## Local dev

```bash
npm install                              # installs devDependencies (typescript, @types/node)
npm run build                            # generate data/_index.json + compile src/ → dist/ (or `npm run watch`)
npm run typecheck                        # tsc --noEmit && tsc -p tsconfig.node.json --noEmit
npm test                                 # zero-dep Node unit tests (theme-validate + rebuild-index)
python3 -m http.server 8000              # serve repo root on localhost:8000
node scripts/rebuild-index.ts            # regenerate data/_index.json after data changes
node scripts/rebuild-index.ts --check    # validate-only (no write); prints a ✓ summary on success
```

Node.js 22.18+ / 24+ required (CI runs 24; native type stripping runs `scripts/rebuild-index.ts`, `test/*.test.ts`, and their import of `src/theme-validate.ts` with zero dependencies — only built-in `node:*` modules).

**Do NOT test with `file://`.** Browsers block `fetch()` for ES modules and data on file protocol.

**Verification:** run `npm run check:data`, `npm test`, `npm run typecheck`, and `npm run build` locally (fresh clones must run `npm run build`, `npm run watch`, or `npm run rebuild-index` before serving because `data/_index.json` and `dist/` are gitignored). For UI changes, start the HTTP server, open the browser, and check the console for errors. The boot overlay displays "Failed to start: …" in red if `_index.json` is missing or malformed.

## Data contribution rules

Adding content is conflict-free by design — you never edit shared files:

| Asset | Files needed | Where |
|-------|-------------|-------|
| Font | 1 file | `data/fonts/<id>.json` |
| Theme | 1 file | `data/themes/<id>.json` |
| Language | 2 files | `data/languages/<id>.json` + `data/samples/<id>.txt` |

**Filename stem = canonical id** — used in URL hash, localStorage, and Shiki theme registration. Font and language manifests carry an `id` field that **must** match the filename; theme JSON has no `id` (its embedded `name` is display-only). Ids are lowercase ASCII letters, digits, and hyphens (`rebuild-index.ts --check` enforces this). Repo font `cssUrl` values are restricted to `fonts.googleapis.com` and version-pinned `cdn.jsdelivr.net/npm/<pkg>@<x.y.z>/...` URLs.

For PR contribution checklists (screenshot requirements, sample quality bar, etc.), see `CONTRIBUTING.md`.

## Critical invariants

These were learned through multiple bug-fix rounds. Violating any of them causes silent breakage.

### Theme name override
```js
// ALWAYS do this before passing a custom theme to Shiki:
const theme = { ...raw, name: id };
```
The filename stem is canonical. The theme's embedded `name` field is display-only and **may differ**. If you pass the raw `name` to Shiki, URL sharing breaks because localStorage stores the filename-stem id.

### Font loading
```js
// The readiness signal — waits for the font file to be decoded:
await document.fonts.load(`16px 'Font Name'`);
```
The `<link>` `load` event is only the *first* step (`ensureStylesheet` in `src/fonts.ts` waits for it so the `@font-face` rules exist), never the readiness signal: it fires when the CSS arrives, not when the font is usable. Re-applying styles after the font loads is unnecessary (the browser swaps the face in itself) and was the source of a bug where the render-time size clobbered slider changes — don't add it back.

The Add Font dialog saves and selects a font only after `loadWebFont` succeeds (15 s timeout). `installFont` validates `cssUrl` (`https://` via `isValidHttpsUrl`) or sanitizes `fontFaceCss` (`sanitizeFontFace`) *before* releasing existing sources under that id, and `readStoredCustomFonts` re-validates on restore. A failed load — or closing the dialog while it loads — puts back the font that was installed under that id before (`installFont(previous)`, else `uninstallFont(id)`) and never touches `localStorage`, so an earlier working upload with the same id survives. Each font id's CSS URL is tracked: removing or re-uploading a URL font removes its `<link>` unless another font still uses that URL. In `src/main.ts`, `fontsById` populates repo manifests first and OS-installed fonts second so locally installed fonts win over overlapping repo web manifests.

### State precedence
```
URL hash > localStorage > hardcoded defaults
```
On page load, hash overrides everything. When state changes, **both** `localStorage` and URL hash update simultaneously. `src/state.ts` also listens for `hashchange`, so pasting a shared hash into an open tab applies live — unknown hash keys are ignored, invalid ids fall back to defaults (or to the first catalog entry when the default itself is missing). A `hashchange` that changes nothing (`#lang=go` while already on go, `#foo=bar`, `#`) rewrites the full hash, so a copied link always carries the whole setup. The app's own hash writes use `history.replaceState`, which never fires `hashchange` (no feedback loop).

### Page chrome follows the render guard
`renderPreview` in `src/preview.ts` resolves the theme background / light-dark mode early but applies `--theme-bg` and `data-theme` only **after** the `renderToken` check, together with the HTML. Applying them before the guard let a stale render repaint the chrome of a theme the user had already left.

### Re-uploaded themes need new variant names
Shiki caches the active theme by name (`setTheme` is a no-op when the name is unchanged), so re-registering a comment-style variant under the same name keeps tokenizing with the old TextMate theme. `loadRuntimeTheme` in `src/themes.ts` bumps a per-id generation that is baked into the variant name; never reuse a variant name after its base theme changed, and never delete from `loadedThemes` in `removeCustomTheme` (so removing and re-uploading under the same id in one session still bumps the generation).

The variants restyle every scope in `COMMENT_STYLE_SCOPES` (exported from `src/themes.ts`); the VS Code export writes its comment override with the same list, so the preview and the editor agree.

### `.nojekyll`
The root `.nojekyll` file (empty) is **required** for GitHub Pages. Without it, Jekyll drops files starting with `_` (like `_index.json` and `_builtin.json`), and the app fails to boot. The Pages artifact upload in `.github/workflows/ci-deploy.yml` sets `include-hidden-files: true` so `.nojekyll` is not stripped.

### `data/_index.json` is build-generated (gitignored)
Never commit or edit it manually. `npm run build`, `npm run build:prod`, and `npm run watch` run `node scripts/rebuild-index.ts` to generate it with embedded font/language manifests and sorted repo theme ids.

### Index must exist at boot time
`src/main.ts` fetches `data/_index.json` on app load. If this file is missing or invalid, the entire app fails with "Failed to start". On a fresh clone or after editing/adding data files, run `npm run build` (or `node scripts/rebuild-index.ts`) before serving.

### Runtime assets (localStorage) vs repo assets
Fonts/themes uploaded at runtime via the UI dialogs persist in `localStorage` **only**. They are NOT backed by repo JSON files. A shared URL referencing a runtime-only asset falls back to defaults on a different device.

**Boot sequence matters:** runtime asset IDs are read from `localStorage` in `src/main.ts` *before* `setCatalog()` is called. This ensures `setCatalog()` knows about runtime-only IDs and doesn't clobber state pointing to them during validation. Rearranging this order breaks runtime asset restoration on page reload.

### Shiki version
Pinned to `https://esm.sh/shiki@4.5.0` in `src/themes.ts`, loaded through a **dynamic** `import(SHIKI_URL)` (kept in a variable so `tsc` under `NodeNext` does not reject the URL specifier) that starts at module evaluation. Keep it dynamic: a static import that fails (CDN down) aborts module linking before `main.ts` runs, so the boot overlay could never show "Failed to start". Changing the version requires verifying that custom theme loading still works, the theme API hasn't changed (`loadTheme`, `getTheme`, `setTheme` caching by name), and all `shikiLang` values in language manifests are still valid. esm.sh resolves Shiki's own transitive dependencies (`oniguruma-to-es`, `oniguruma-parser`, …) by semver range at request time, so those are not fully pinned.

The highlighter runs the **JavaScript regex engine** (`createJavaScriptRegexEngine()`, a named export of the main entry), not Oniguruma: grammars are converted to native `RegExp`, so no WASM is fetched or compiled. Passing `engine` to `createHighlighter` is what keeps Shiki from importing its default Oniguruma WASM. The engine runs in strict mode (the default): a grammar pattern it cannot convert throws instead of silently mis-highlighting. Every `shikiLang` in the repo was checked against it — HTML byte-identical to Shiki 4.5.0's own Oniguruma output for all built-in themes and samples (output differs from 1.24.0 only through upstream grammar/theme updates). The first render of a large grammar is slower than with Oniguruma (C++ about 1.3 s vs 0.6 s, once per page load). A new language must work with the JS engine too (see `CONTRIBUTING.md`).

Shiki's `normalizeTheme` (in `@shikijs/primitive`) copies the theme's top level but still mutates nested data the caller owns: it reuses the caller's `tokenColors` array as `settings` and unshifts a global rule into it, and rewrites non-hex `editor.foreground`/`editor.background`/`terminal.ansi*` values in the shared `colors` object. It also stamps `type: "dark"` on the normalized copy when the theme omits `type`. `src/themes.ts` therefore clones before `loadTheme` and remembers the raw `type` so `isDarkTheme()` can fall back to background luminance for undeclared themes. Use `isDarkTheme(id)` — never read `.type` off a normalized theme. A normalized theme has `settings` (no `tokenColors`), plus Shiki's `fg`, `bg`, `colorReplacements` and, for built-ins, `displayName`; the export strips those.

### Sample path convention
Language manifests store `sample` as a **relative path without `./` prefix** (e.g. `"sample": "data/samples/python.txt"`). The loader (`src/languages.ts`) prepends `./` at fetch time. Never include `./` in the manifest's `sample` field — `rebuild-index.ts --check` rejects anything that doesn't match `data/samples/<file>.txt`.

### Custom theme slug prefix
Runtime-uploaded themes get slugs prefixed with `custom-` (see `slugify()` in `src/ui/uploaders.ts`). This distinguishes runtime-only themes from repo themes and prevents accidental filename collisions. Repo themes never use this prefix. Slugs keep Unicode letters/digits, and a name with none at all gets a short hash — no two uploads can collapse onto a bare `custom-` id. A theme without a `name` takes its id from the dropped file's name (while the textarea still holds that file's text), else `theme-<content hash>`. Uploading again under an existing id replaces it (that is how an edited theme is updated), but asks first when the content differs.

Uploaded theme JSON goes through `validateTheme()` (`src/theme-validate.ts`) **before** registration — hex-only colors, plain-object `colors`/`colorReplacements`, and each `tokenColors` rule a plain object whose `scope` is absent, a string, or an array of strings and whose `settings`, if present, is an object — and a theme is persisted to `localStorage` only after Shiki accepted it. `readStoredCustomThemes()` (in `src/themes.ts`) re-validates on restore, so `main.ts` puts an id in the catalog only when boot restore will actually register it.

### Custom font slug prefix
Runtime-uploaded fonts (URL or `@font-face` via the dialog) also get `custom-`-prefixed ids — `slugify()` computes the id in `src/ui/uploaders.ts` and `installFont` honors `spec.id`. This stops a name like "JetBrains Mono" from shadowing the repo `jetbrains-mono` manifest. System/"found" fonts keep their **real** id (no prefix) so they map to the actually-installed font — except an installed name that would slug to `custom-…` ("Custom Mono"), which `checkFontByName` maps to `found-custom-…`. The installed check (`isFontInstalled` in `src/fonts.ts`) loads a `FontFace` built only from `local()` sources, so web fonts the page already loaded never count as installed. If no `local()` spelling matches, it falls back to the canvas probe `isFontAvailable`, but only when no web face of that family is on the page. Repo fonts, themes, and languages never use this prefix — `rebuild-index.ts --check` rejects committed `custom-*` files.

### Content-Security-Policy & Referrer Policy
`index.html` carries a CSP `<meta>` and `<meta name="referrer" content="no-referrer">`. `script-src` must keep `https://esm.sh` — Shiki, its grammars, and its themes all load from there through `import()`, and dropping it blocks the Shiki module, so the app shows "Failed to start". Because Shiki uses the JavaScript regex engine, the page needs neither `'wasm-unsafe-eval'` nor `https://esm.sh` in `connect-src` (it stays `'self'`); switching back to the Oniguruma engine would need both again. `style-src`/`font-src` allow any `https:` host so custom fonts from any CDN work; `style-src` needs `'unsafe-inline'` because Shiki emits inline styles. Update the directive list when introducing a new CDN.

### localStorage keys
```
vmuse:state          — current selection (font/theme/lang/size/ligatures/italic)
vmuse:custom-fonts   — array of user-uploaded font objects
vmuse:custom-themes  — array of {id, theme} for user-uploaded VSCode themes
vmuse:found-fonts    — array of fonts detected as installed on this device
```
The names live in `src/keys.ts`; import them rather than retyping the strings. All values are JSON. Clearing a key or corrupting it triggers fallback to defaults — the app never crashes on bad localStorage: `vmuse:state` is normalized on load (types checked, `size` clamped to 10–22), and the readers for the other keys drop malformed entries one at a time instead of aborting the whole restore.

## CI

Single workflow: `.github/workflows/ci-deploy.yml` (unfiltered `pull_request`, `push` to `main`, and `workflow_dispatch`; workflow-level `concurrency` cancels stale PR runs and serializes `main` deploys).

- **On PR** (job `check`, `contents: read`): runs `node scripts/rebuild-index.ts --check` and `npm test` (before `npm ci` to prove zero-dep validation and tests), `npm ci --ignore-scripts`, `npm run typecheck`, and `npm run build`
- **On push to `main` / `workflow_dispatch` on `main`** (job `build` → `deploy`): `build` (inherits read-only `contents: read`, `persist-credentials: false`) validates data + runs `npm test`, runs `npm ci --ignore-scripts`, `npm run typecheck`, and `npm run build:prod` (which generates `data/_index.json` + production `dist/`), stages `_site/` (`index.html`, `style.css`, `favicon.ico`, `.nojekyll`, `dist/`, `data/`), and uploads the artifact with `include-hidden-files: true`; `deploy` (`pages: write`, `id-token: write`) publishes to `github-pages`.

Node 24; actions are pinned by commit SHA. GitHub Pages must be configured with **Source: GitHub Actions**.

## What doesn't exist

- No browser E2E test harness (unit tests cover `src/theme-validate.ts` and `scripts/rebuild-index.ts` via zero-dep `node --test`)
- No linter (no eslint, prettier, biome)
- No bundler (plain `tsc` emits ES modules directly to `dist/`)
- No pre-commit hooks
- No Docker/container setup
- No environment variables (purely static frontend)

Verification: run `npm run check:data`, `npm test`, `npm run typecheck`, and `npm run build`, then serve locally and smoke-test in a browser with no console errors.

## State management pattern

Import `state.ts` (using `./state.js` in TS imports):

```ts
import { getState, setState, subscribe } from './state.js';

// Read (returns a copy, don't mutate)
const { font, theme, lang, size, ligatures, italic } = getState();

// Write (triggers all subscribers, updates localStorage + URL hash)
setState({ theme: 'dracula' });

// Subscribe (fires immediately, then on every change)
const unsub = subscribe((state) => { /* render */ });
```

Before `setCatalog()` is called during boot, `setState` does NOT validate against available assets. After boot, every `setState` validates: invalid font/theme/lang IDs trigger `console.error` and fall back to the default, or to the first catalog entry when the default is not in the catalog.

Because of that validation, runtime additions/removals must keep the catalog in sync via `extendCatalog('fonts'|'themes', id)` / `removeFromCatalog(...)` — `src/main.ts` does this in its `onFontAdded`/`onThemeAdded` callbacks, the sidebars on pill removal. Selecting a freshly uploaded asset without extending the catalog bounces the selection back to defaults.

Both callbacks take `{ fresh: true }` from the dialogs (an upload the user just made: persist a found font, select the asset) and nothing from boot restore (never change the selection). A found font whose id is already shipped (repo or auto-detected) is only selected, never duplicated.

Subscribers receive a **snapshot** (like `getState()`); `src/main.ts` updates `--preview-font`, `--preview-size`, and `.no-liga` directly on the preview container and skips `renderPreview` when only size or ligatures changed after boot (CSS custom properties survive `innerHTML` replacement).

**First-visit randomization**: On the very first visit (no `localStorage` state AND no URL hash), `setCatalog()` picks a random font and theme from the catalog. This is how each new visitor sees a different landing combination. On subsequent visits, the stored or hash-driven selection wins.
