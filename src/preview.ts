// vmuse/preview — preview block renderer with race-condition guard.
//
// CSS custom properties (--preview-font, --preview-size) and .no-liga live on
// the preview container and flow into <pre>/<code> via style.css, so they
// survive innerHTML replacement and let src/main.ts take a CSS-only fast path
// for size/ligature changes without re-tokenizing or tracking in-flight renders.

import { highlight, ensureCommentStyleTheme, getKnownTheme, isDarkTheme } from './themes.js';
import { loadWebFont } from './fonts.js';
import { loadSample } from './languages.js';
import type { FontSpec, LanguageManifest } from './types.js';

let renderToken = 0;

export interface RenderPreviewOptions {
  font: FontSpec | undefined;
  theme: string;
  lang: string;
  langManifest: LanguageManifest;
  italic: boolean;
  container: HTMLElement;
}

export async function renderPreview({
  font, theme, lang, langManifest, italic, container,
}: RenderPreviewOptions): Promise<void> {
  const token = ++renderToken;
  // The manifest id (e.g. "csharp") is not always Shiki's language id. Use the
  // declared shikiLang when present; fall back to the id for the common case.
  const shikiLang = langManifest?.shikiLang || lang;

  // Start the web-font download without blocking the visible switch: the
  // family is already applied via --preview-font, so installed fonts update
  // instantly and the browser swaps a web font in by itself once it decodes.
  loadWebFont(font);

  // ensureCommentStyleTheme ensures the base theme (built-in or repo) is loaded
  // once before building/reusing the italic/normal variant.
  let renderTheme = theme;
  try {
    renderTheme = await ensureCommentStyleTheme(theme, italic);
  } catch (e) {
    console.error(e);
  }

  // Resolve the page chrome (theme background + light/dark mode) now, but
  // apply it only after the race guard below: a stale render must not repaint
  // the chrome of a theme the user has already moved away from.
  let chrome: { bg: string; dark: boolean } | null = null;
  try {
    // Check getKnownTheme first so if loading the theme failed above, we bail
    // immediately instead of letting isDarkTheme trigger a duplicate fetch.
    const themeObj = await getKnownTheme(theme);
    const dark = await isDarkTheme(theme);
    chrome = { bg: themeObj?.bg || '#1a1a2e', dark };
  } catch { /* keep the current chrome */ }

  let code: string;
  try {
    code = await loadSample(langManifest);
  } catch (e) {
    console.error(e);
    code = `// Sample unavailable — could not load ${langManifest?.sample || 'the sample file'}`;
  }

  let html: string;
  try {
    html = await highlight(code, shikiLang, renderTheme);
  } catch (e) {
    // Fallback: plain <pre> with banner — font still applies
    console.error(e);
    html = `<div class="preview-error">⚠ syntax highlighting unavailable</div><pre>${escapeHtml(code)}</pre>`;
  }

  // Race-condition guard: bail if a newer render has started
  if (token !== renderToken) return;

  if (chrome) {
    document.documentElement.style.setProperty('--theme-bg', chrome.bg);
    document.documentElement.dataset.theme = chrome.dark ? 'dark' : 'light';
  }

  container.innerHTML = html;
}

// Apply font stack, font size, and ligatures directly on the preview container.
export function applyPreviewStyle(container: HTMLElement, { font, size, ligatures }: {
  font?: FontSpec | undefined;
  size: number;
  ligatures: boolean;
}): void {
  if (!container) return;
  if (font) container.style.setProperty('--preview-font', font.stack);
  else container.style.removeProperty('--preview-font');
  container.style.setProperty('--preview-size', size + 'px');
  container.classList.toggle('no-liga', !ligatures);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
