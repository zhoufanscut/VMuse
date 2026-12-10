// vmuse/themes — the Shiki highlighter, theme registry, and runtime theme persistence.

import { fetchJson } from './util.js';
import { validateTheme } from './theme-validate.js';
import { CUSTOM_THEMES_KEY } from './keys.js';
import type {
  RawTheme,
  ShikiHighlighter,
  ShikiModule,
  ShikiNormalizedTheme,
  StoredCustomTheme,
  ThemeTokenColor,
} from './types.js';

const SHIKI_URL = 'https://esm.sh/shiki@4.5.0';

// Start downloading Shiki immediately, but through a dynamic import so a CDN
// failure rejects a promise the boot orchestrator can catch. A static import
// would fail module linking before dist/main.js ever ran, leaving the boot overlay
// stuck on "Loading highlighter…" with nothing but a console error. The no-op
// catch only stops the browser reporting an unhandled rejection; initHighlighter()
// still awaits (and surfaces) the real error.
const shikiModule = import(SHIKI_URL) as Promise<ShikiModule>;
shikiModule.catch(() => {});

let initPromise: Promise<{ h: ShikiHighlighter; builtins: string[] }> | null = null;
const builtinThemes = new Set<string>();                 // valid Shiki built-in theme names
const langLoads = new Map<string, Promise<void>>();      // shikiLang → load promise (in flight or settled)
const themeLoads = new Map<string, Promise<void>>();     // theme id → in-flight ensureTheme promise
const loadedThemes = new Set<string>();                  // ids + comment-style variant names registered with Shiki
const rawTypes = new Map<string, 'light' | 'dark' | undefined>(); // repo/runtime id → the `type` the raw JSON declared
const variantGen = new Map<string, number>();            // runtime id → number of re-uploads (see loadRuntimeTheme)

// Live copies of the runtime themes (id → theme JSON with name: id), the
// in-memory layer over the persisted vmuse:custom-themes entries.
const runtimeThemes = new Map<string, RawTheme>();

// Every scope the comment-style variants restyle. Exported so the VS Code
// export can apply the same list: themes style comment sub-scopes on their
// own, and a rule on plain `comment` would lose to them.
export const COMMENT_STYLE_SCOPES = [
  'comment',
  'comment.line',
  'comment.line.double-slash',
  'comment.line.number-sign',
  'comment.block',
  'comment.block.documentation',
  'punctuation.definition.comment',
];

async function bootstrap(rawBuiltinIds: readonly string[]): Promise<{ h: ShikiHighlighter; builtins: string[] }> {
  const { createHighlighter, createJavaScriptRegexEngine, bundledThemes } = await shikiModule;
  // Filter unknown names before exposing them to the catalog or sidebar: one
  // typo in _builtin.json logs an error and hides that theme instead of
  // breaking boot.
  const dropped = rawBuiltinIds.filter(name => !Object.hasOwn(bundledThemes, name));
  if (dropped.length) {
    console.error(`data/themes/_builtin.json: not a Shiki built-in theme, skipped: ${dropped.join(', ')}`);
  }
  const builtins = rawBuiltinIds.filter(name => Object.hasOwn(bundledThemes, name));
  builtinThemes.clear();
  for (const name of builtins) builtinThemes.add(name);

  // The JavaScript regex engine converts TextMate grammars to native RegExp, so
  // no Oniguruma WASM is fetched or compiled (the CSP has no
  // 'wasm-unsafe-eval'). Passing `engine` keeps Shiki from ever importing its
  // default Oniguruma engine's WASM. Strict mode (the default) throws on a
  // pattern it cannot convert instead of silently mis-highlighting.
  // Built-in themes load lazily via ensureTheme() so boot only downloads the
  // active theme instead of all bundled themes up front.
  const h = await createHighlighter({
    themes: [],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return { h, builtins };
}

// Initialize the highlighter once with the names from data/themes/_builtin.json.
// Returns the filtered list of names Shiki actually bundles (never mutates input).
export function initHighlighter(rawBuiltinIds: readonly string[]): Promise<string[]> {
  if (!initPromise) {
    initPromise = bootstrap(rawBuiltinIds);
  }
  return initPromise.then(({ builtins }) => [...builtins]);
}

async function getHighlighter(): Promise<ShikiHighlighter> {
  if (!initPromise) {
    throw new Error('getHighlighter: initHighlighter must be called first');
  }
  return (await initPromise).h;
}

// Loads are keyed by id so concurrent callers (the preview and a sidebar pill
// asking for the same theme, two quick renders of a new language) share one
// fetch + registration instead of doing it twice.
function ensureLang(shikiLang: string): Promise<void> {
  let p = langLoads.get(shikiLang);
  if (!p) {
    p = (async () => {
      const h = await getHighlighter();
      await h.loadLanguage(shikiLang);
    })();
    p.catch(() => langLoads.delete(shikiLang));
    langLoads.set(shikiLang, p);
  }
  return p;
}

// Register a repo or runtime theme JSON with Shiki under its canonical id.
async function registerTheme(id: string, raw: RawTheme): Promise<void> {
  const h = await getHighlighter();
  // CRITICAL: the filename stem / upload slug is canonical. Override the
  // embedded "name" so URL state, localStorage, and Shiki all agree on the same
  // id. Clone first: Shiki's normalizeTheme copies only the top level, then
  // reuses the caller's tokenColors array as `settings`, unshifts a global
  // rule into it, and rewrites non-hex editor/terminal colors in the shared
  // `colors` object, which would corrupt the caller's persisted/exported
  // object.
  await h.loadTheme(structuredClone({ ...raw, name: id }));
  rawTypes.set(id, raw.type);
  loadedThemes.add(id);
}

// Built-in Shiki themes and repo themes (data/themes/<id>.json), loaded on demand.
export function ensureTheme(id: string): Promise<void> {
  if (loadedThemes.has(id)) return Promise.resolve();
  let p = themeLoads.get(id);
  if (!p) {
    p = (async () => {
      const h = await getHighlighter();
      if (loadedThemes.has(id)) return;
      if (builtinThemes.has(id)) {
        await h.loadTheme(id);
        loadedThemes.add(id);
      } else {
        const raw = await fetchJson<RawTheme>(`./data/themes/${id}.json`);
        await registerTheme(id, raw);
      }
    })();
    p.finally(() => themeLoads.delete(id)).catch(() => {});
    themeLoads.set(id, p);
  }
  return p;
}

// Runtime (uploaded) themes: register, or replace on re-upload.
export async function loadRuntimeTheme(id: string, raw: RawTheme): Promise<void> {
  const replacing = loadedThemes.has(id);
  await registerTheme(id, raw);
  runtimeThemes.set(id, { ...raw, name: id });
  if (!replacing) return;
  // Shiki caches the active theme by *name* (setTheme skips re-registration
  // when the name is unchanged), so rebuilding a comment-style variant under
  // its old name would keep tokenizing with the stale TextMate theme while the
  // <pre> background came from the new one. Bump the generation so the next
  // render builds variants under fresh names.
  variantGen.set(id, (variantGen.get(id) || 0) + 1);
}

export function storeCustomTheme(id: string, theme: RawTheme): boolean {
  const themeObj: RawTheme = { ...theme, name: id };
  runtimeThemes.set(id, themeObj);
  try {
    const existing = readStoredCustomThemes();
    // Replace on re-upload (same id) so the stored theme can't go stale.
    const idx = existing.findIndex(t => t.id === id);
    if (idx >= 0) existing[idx] = { id, theme: themeObj };
    else existing.push({ id, theme: themeObj });
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(existing));
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

// Validated {id, theme} entries from vmuse:custom-themes. Malformed entries and
// themes that would fail today's color validation (stored before it existed)
// are dropped with a console.error rather than aborting the whole restore.
export function readStoredCustomThemes(): StoredCustomTheme[] {
  let entries: unknown = [];
  try {
    entries = JSON.parse(localStorage.getItem(CUSTOM_THEMES_KEY) || '[]');
  } catch (e) {
    console.error(e);
  }
  if (!Array.isArray(entries)) return [];
  const out: StoredCustomTheme[] = [];
  for (const entry of entries) {
    const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined;
    const theme = entry && typeof entry === 'object' ? (entry as { theme?: unknown }).theme : undefined;
    if (typeof id !== 'string' || !id || !theme || typeof theme !== 'object') {
      console.error('vmuse: dropping malformed stored theme', entry);
      continue;
    }
    const err = validateTheme(theme);
    if (err) {
      console.error(`vmuse: dropping stored theme "${id}" — ${err}`);
      continue;
    }
    out.push({ id, theme: theme as RawTheme });
  }
  return out;
}

export function getRuntimeTheme(id: string): RawTheme | undefined {
  return runtimeThemes.get(id);
}

// Remove from runtime storage only — never delete `id` from `loadedThemes`, so
// re-uploading a different theme under the same id in this session still sees
// `replacing = true` and bumps `variantGen`.
export function removeCustomTheme(id: string): void {
  runtimeThemes.delete(id);
  try {
    const existing = readStoredCustomThemes();
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(existing.filter(t => t.id !== id)));
  } catch (e) {
    console.error(e);
  }
}

function variantName(id: string, italic: boolean): string {
  const gen = variantGen.get(id) || 0;
  return `${id}__vmuse-comments-${italic ? 'italic' : 'normal'}${gen ? `-${gen}` : ''}`;
}

export async function ensureCommentStyleTheme(id: string, italic: boolean): Promise<string> {
  const variant = variantName(id, italic);
  if (loadedThemes.has(variant)) return variant;

  if (!loadedThemes.has(id)) {
    await ensureTheme(id);
  }

  const base = await getKnownTheme(id);
  const theme = withCommentStyle(base, variant, italic);
  const h = await getHighlighter();
  await h.loadTheme(theme);
  loadedThemes.add(variant);
  return variant;
}

function withCommentStyle(base: ShikiNormalizedTheme, name: string, italic: boolean): RawTheme {
  const theme: RawTheme = { ...base, name };
  const commentRule: ThemeTokenColor = {
    scope: COMMENT_STYLE_SCOPES,
    settings: { fontStyle: italic ? 'italic' : '' },
  };

  if (Array.isArray(base.tokenColors)) {
    theme.tokenColors = cloneThemeRules(base.tokenColors).concat(commentRule);
  }
  if (Array.isArray(base.settings)) {
    theme.settings = cloneThemeRules(base.settings).concat(commentRule);
  }
  if (!Array.isArray(theme.tokenColors) && !Array.isArray(theme.settings)) {
    theme.tokenColors = [commentRule];
  }

  return theme;
}

function cloneThemeRules(rules: ThemeTokenColor[]): ThemeTokenColor[] {
  return rules.map(rule => ({
    ...rule,
    settings: rule.settings ? { ...rule.settings } : rule.settings,
  }));
}

export async function highlight(code: string, lang: string, theme: string): Promise<string> {
  await ensureLang(lang);
  // Caller is responsible for awaiting ensureTheme/ensureCommentStyleTheme first.
  const h = await getHighlighter();
  return h.codeToHtml(code, { lang, theme });
}

// Shiki's normalized theme object; throws if `name` was never registered.
export async function getKnownTheme(name: string): Promise<ShikiNormalizedTheme> {
  const h = await getHighlighter();
  return h.getTheme(name);
}

// Perceived-luminance check on a hex color (#rgb, #rgba, #rrggbb, #rrggbbaa).
// Anything unparsable counts as dark, the app's own chrome.
function isDarkColor(hex: string): boolean {
  if (typeof hex !== 'string') return true;
  const m = /^#([0-9a-f]{3,8})$/i.exec(hex.trim());
  if (!m) return true;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map(c => c + c).join('');
  if (h.length !== 6 && h.length !== 8) return true;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

// Whether a theme is dark. Ensures the theme is loaded first so callers like
// Export never race lazy loading. Shiki's normalizeTheme stamps `type: "dark"`
// on any theme that omits it, so for repo/runtime JSON the declared type is
// trusted only when the raw file actually declared one; otherwise the editor
// background decides. Built-ins always declare a type.
export async function isDarkTheme(id: string): Promise<boolean> {
  if (!loadedThemes.has(id)) {
    await ensureTheme(id);
  }
  const theme = await getKnownTheme(id);
  if (!theme) return true;
  if (!rawTypes.has(id)) return theme.type !== 'light';
  const declared = rawTypes.get(id);
  if (declared === 'light' || declared === 'dark') return declared === 'dark';
  return isDarkColor(theme.bg);
}
