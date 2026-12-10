// vmuse/main — boot orchestrator

import { getState, setState, subscribe, setCatalog, extendCatalog } from './state.js';
import {
  initHighlighter, ensureTheme, getKnownTheme, loadRuntimeTheme,
  readStoredCustomThemes, getRuntimeTheme,
} from './themes.js';
import { errorMessage, fetchJson } from './util.js';
import {
  detectInstalledFonts, restoreFoundFonts, persistFoundFont,
  readStoredCustomFonts, installFont,
} from './fonts.js';
import { renderPreview, applyPreviewStyle } from './preview.js';
import { mountFontsSidebar } from './ui/sidebar-fonts.js';
import { mountThemesSidebar } from './ui/sidebar-themes.js';
import { mountControls } from './ui/controls.js';
import { mountUploaders } from './ui/uploaders.js';
import { showExportDialog } from './ui/export.js';
import type {
  AddOptions,
  AppState,
  FontManifest,
  FontSpec,
  LanguageManifest,
  RawTheme,
  RepoIndex,
} from './types.js';

function failBoot(message: string): void {
  const overlay = document.getElementById('boot-overlay');
  if (overlay) {
    overlay.textContent = `Failed to start: ${message}`;
    overlay.classList.add('is-error');
  }
}

function requireEl(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`missing required container: ${selector}`);
  return el;
}

function isFontManifest(m: unknown): m is FontManifest {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const rec = m as Record<string, unknown>;
  return typeof rec.id === 'string' && !!rec.id
    && typeof rec.name === 'string' && !!rec.name
    && typeof rec.stack === 'string' && !!rec.stack
    && (rec.cssUrl == null || typeof rec.cssUrl === 'string')
    && (rec.credits == null || typeof rec.credits === 'string');
}

function isLanguageManifest(m: unknown): m is LanguageManifest {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const rec = m as Record<string, unknown>;
  return typeof rec.id === 'string' && !!rec.id
    && typeof rec.label === 'string' && !!rec.label
    && typeof rec.shikiLang === 'string' && !!rec.shikiLang
    && typeof rec.sample === 'string' && !!rec.sample;
}

// Parse embedded manifests from data/_index.json. A single malformed font or
// language entry is dropped with a console.error rather than aborting boot.
function parseRepoIndex(raw: unknown): RepoIndex | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.fonts) || !Array.isArray(rec.themes) || !Array.isArray(rec.languages)) {
    return null;
  }
  if (!rec.themes.every(id => typeof id === 'string')) return null;

  const fonts: FontManifest[] = [];
  for (const entry of rec.fonts) {
    if (isFontManifest(entry)) fonts.push(entry);
    else console.error('vmuse: ignoring malformed font manifest in data/_index.json', entry);
  }
  const languages: LanguageManifest[] = [];
  for (const entry of rec.languages) {
    if (isLanguageManifest(entry)) languages.push(entry);
    else console.error('vmuse: ignoring malformed language manifest in data/_index.json', entry);
  }
  return { fonts, themes: rec.themes as string[], languages };
}

try {
  // Fetch the built-in theme list once and initialize Shiki alongside the
  // catalog fetch and OS font probe. The no-op catch keeps an index-fetch
  // failure from surfacing this promise as "unhandled"; it is awaited below.
  const rawBuiltinThemeIds = await fetchJson<string[]>('./data/themes/_builtin.json');
  if (!Array.isArray(rawBuiltinThemeIds) || !rawBuiltinThemeIds.every(s => typeof s === 'string')) {
    throw new Error('data/themes/_builtin.json must be an array of theme names');
  }

  const highlighterReady = initHighlighter(rawBuiltinThemeIds);
  highlighterReady.catch(() => {});
  // The installed-font probe is async (local() font loads) and independent of
  // everything else; it never rejects.
  const installedFontsReady = detectInstalledFonts();

  const rawIndex = await fetchJson('./data/_index.json', { cache: 'no-store' });
  const index = parseRepoIndex(rawIndex);
  if (!index) {
    throw new Error('data/_index.json is malformed — run `node scripts/rebuild-index.mjs`');
  }
  const { fonts: fontManifests, themes: repoThemes, languages: langManifests } = index;
  if (langManifests.length === 0) {
    throw new Error('no language manifests could be loaded (see console)');
  }

  const builtinThemeIds = await highlighterReady;

  const installedFonts = await installedFontsReady;
  const manifestIds = new Set(fontManifests.map(f => f.id));
  const foundFonts = restoreFoundFonts();
  for (const f of foundFonts) {
    // A found font is only "user-added" (removable) when no shipped source
    // already covers its id: not auto-detected from the hardcoded probe list,
    // and not a repo manifest. A shipped match supplies its own non-removable
    // pill and reappears on reload regardless, so a removable found-shadow would
    // both violate "shipped fonts stay" and be pointless to delete.
    if (installedFonts.some(inst => inst.id === f.id) || manifestIds.has(f.id)) continue;
    installedFonts.push({ ...f, userAdded: true });
  }

  // Single lookup map for all active fonts. Populate repo web manifests first
  // and OS-installed fonts second so locally installed fonts win over
  // overlapping repo ids (matching sidebar-fonts' pill deduplication).
  const fontsById = new Map<string, FontSpec>();
  for (const m of fontManifests) {
    fontsById.set(m.id, { ...m, cssUrl: m.cssUrl ?? null });
  }
  for (const f of installedFonts) {
    fontsById.set(f.id, f);
  }

  function rememberFont(font: FontSpec): FontSpec {
    fontsById.set(font.id, font);
    return font;
  }

  // Both uploader callbacks: register the id with the state catalog first, or
  // setState validation would bounce the new selection to defaults. `fresh`
  // marks an upload the user just made in a dialog (vs. a boot-time restore):
  // it is selected right away. A re-upload of the *selected* asset needs the
  // same self-setState to force a re-render — the pill and the catalog entry
  // already exist, so nothing else would trigger one (setState notifies
  // subscribers even when the value is unchanged).
  // Found fonts never carry a custom- id (checkFontByName maps an installed
  // "Custom …" to found-custom-…), so a custom- id is always a dialog upload.
  function onFontAdded(font: FontSpec, { fresh = false }: AddOptions = {}): void {
    if (font.userAdded && !font.id.startsWith('custom-')) {
      // The Installed tab can name a font VMuse already lists (a repo font or an
      // auto-detected one). Don't shadow that pill or persist a duplicate.
      const shipped = fontsById.get(font.id);
      if (shipped && !shipped.userAdded) {
        if (fresh) setState({ font: shipped.id });
        return;
      }
      if (fresh) persistFoundFont(font);
    }
    extendCatalog('fonts', font.id);
    fontsSidebar.addCustomFontPill(rememberFont(font));
    if (fresh || getState().font === font.id) setState({ font: font.id });
  }
  function onThemeAdded(id: string, { fresh = false }: AddOptions = {}): void {
    extendCatalog('themes', id);
    themesSidebar.addCustomThemePill(id);
    if (fresh || getState().theme === id) setState({ theme: id });
  }

  // Read runtime-uploaded ids from localStorage BEFORE setCatalog validates state.
  // Otherwise, state.theme / state.font pointing to a runtime asset gets clobbered
  // to DEFAULTS before restore has a chance to register them. The readers
  // validate entries, so an id only lands in the catalog if restore will
  // actually register it.
  const storedCustomFonts = readStoredCustomFonts();
  const storedCustomThemes = readStoredCustomThemes();

  setCatalog({
    fonts: [
      ...fontsById.keys(),
      ...storedCustomFonts.map(f => f.id),
    ],
    themes: [...builtinThemeIds, ...repoThemes, ...storedCustomThemes.map(t => t.id)],
    languages: langManifests.map(l => l.id),
  });

  const sidebarFonts = requireEl('.sidebar-fonts');
  const sidebarThemes = requireEl('.sidebar-themes');
  const controlsBar = requireEl('.controls-bar');
  const langTabs = requireEl('.lang-tabs');
  const previewPane = requireEl('.preview-pane');

  const fontsSidebar = mountFontsSidebar({
    container: sidebarFonts,
    manifests: fontManifests,
    installedFonts,
    onFontRemoved: (id) => { fontsById.delete(id); },
  });

  const themesSidebar = mountThemesSidebar({
    container: sidebarThemes,
    themes: [...builtinThemeIds, ...repoThemes],
  });

  mountControls({
    controlsBar,
    langTabsContainer: langTabs,
    langManifests,
    previewId: previewPane.id,
    onExport: () => showExportDialog({
      font: currentFontManifest(),
      state: getState(),
      resolveThemeJson,
    }),
  });

  mountUploaders({
    addFontBtn: fontsSidebar.addButton,
    addThemeBtn: themesSidebar.addButton,
    onFontAdded,
    onThemeAdded,
  });

  // Re-register everything persisted by earlier sessions. Each entry restores
  // on its own so one bad font or theme can't block the rest.
  for (const spec of storedCustomFonts) {
    try {
      // Everything in vmuse:custom-fonts is user-added and removable, including
      // entries stored before ids carried the custom- prefix.
      onFontAdded({ ...installFont(spec), userAdded: true });
    } catch (e) { console.error(e); }
  }
  for (const { id, theme } of storedCustomThemes) {
    try {
      await loadRuntimeTheme(id, theme);
      onThemeAdded(id);
    } catch (e) { console.error(e); }
  }

  function currentLangManifest() {
    const state = getState();
    return langManifests.find(m => m.id === state.lang) || langManifests[0];
  }

  function currentFontManifest(): FontSpec | undefined {
    const state = getState();
    return fontsById.get(state.font) || fontsById.values().next().value;
  }

  // Best available source for a theme's JSON: a runtime upload, the original
  // repo file (highest fidelity), or Shiki's normalized built-in.
  async function resolveThemeJson(id: string): Promise<RawTheme | null> {
    const runtime = getRuntimeTheme(id);
    if (runtime) return runtime;
    if (repoThemes.includes(id)) {
      try { return await fetchJson<RawTheme>(`./data/themes/${id}.json`); } catch (e) { console.error(e); }
    }
    await ensureTheme(id);
    return getKnownTheme(id);
  }

  let booted = false;
  let prev: AppState | null = null;

  subscribe(async (s) => {
    const font = currentFontManifest();
    // Apply --preview-font, --preview-size, and .no-liga on the container right
    // away. CSS custom properties survive innerHTML replacement, so an in-flight
    // render can never clobber a slider drag or ligature toggle.
    applyPreviewStyle(previewPane, { font, size: s.size, ligatures: s.ligatures });

    // CSS-only fast path: when only size/ligatures changed after boot, skip
    // re-tokenizing. Re-uploading the currently selected asset leaves all state
    // fields equal and falls through to renderPreview.
    if (booted && prev &&
        s.font === prev.font && s.theme === prev.theme &&
        s.lang === prev.lang && s.italic === prev.italic &&
        (s.size !== prev.size || s.ligatures !== prev.ligatures)) {
      prev = s;
      return;
    }
    prev = s;

    try {
      await renderPreview({
        font,
        theme: s.theme,
        lang: s.lang,
        langManifest: currentLangManifest(),
        italic: s.italic,
        container: previewPane,
      });
    } catch (e) {
      // renderPreview degrades internally; anything that still escapes is a
      // bug worth seeing. Before boot it would otherwise leave the overlay
      // spinning forever.
      console.error(e);
      if (!booted) failBoot(errorMessage(e));
      return;
    }

    if (!booted) {
      booted = true;
      document.getElementById('boot-overlay')?.remove();
    }
  });
} catch (e) {
  console.error(e);
  failBoot(errorMessage(e));
}
