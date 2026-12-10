import { isValidHttpsUrl } from './util.js';
import { CUSTOM_FONTS_KEY, FOUND_FONTS_KEY } from './keys.js';
import type { FontInstallInput, FontManifest, FontSpec } from './types.js';

const LOCAL_FONTS = [
  // macOS system
  { id: 'menlo', name: 'Menlo' },
  { id: 'monaco', name: 'Monaco' },
  { id: 'sf-mono', name: 'SF Mono' },
  // Windows system
  { id: 'consolas', name: 'Consolas' },
  { id: 'courier-new', name: 'Courier New' },
  // Linux system
  { id: 'dejavu-sans-mono', name: 'DejaVu Sans Mono' },
  { id: 'liberation-mono', name: 'Liberation Mono' },
  // Common on multiple platforms
  { id: 'andale-mono', name: 'Andale Mono' },
  { id: 'pt-mono', name: 'PT Mono' },
  // Popular manually-installed coding fonts
  { id: 'jetbrains-mono', name: 'JetBrains Mono' },
  { id: 'fira-code', name: 'Fira Code' },
  { id: 'cascadia-code', name: 'Cascadia Code' },
  { id: 'cascadia-mono', name: 'Cascadia Mono' },
  { id: 'source-code-pro', name: 'Source Code Pro' },
  { id: 'hack', name: 'Hack' },
  { id: 'iosevka', name: 'Iosevka' },
  { id: 'ubuntu-mono', name: 'Ubuntu Mono' },
  { id: 'inconsolata', name: 'Inconsolata' },
  { id: 'droid-sans-mono', name: 'Droid Sans Mono' },
  { id: 'noto-sans-mono', name: 'Noto Sans Mono' },
  { id: 'roboto-mono', name: 'Roboto Mono' },
  { id: 'ibm-plex-mono', name: 'IBM Plex Mono' },
  { id: 'anonymous-pro', name: 'Anonymous Pro' },
  { id: 'victor-mono', name: 'Victor Mono' },
  { id: 'fantasque-sans-mono', name: 'Fantasque Sans Mono' },
  { id: 'monoid', name: 'Monoid' },
  { id: 'fira-mono', name: 'Fira Mono' },
  { id: 'cousine', name: 'Cousine' },
  { id: 'oxygen-mono', name: 'Oxygen Mono' },
  { id: 'space-mono', name: 'Space Mono' },
  { id: 'cutive-mono', name: 'Cutive Mono' },
  { id: 'nova-mono', name: 'Nova Mono' },
  { id: 'overpass-mono', name: 'Overpass Mono' },
  { id: 'share-tech-mono', name: 'Share Tech Mono' },
  { id: 'major-mono-display', name: 'Major Mono Display' },
  // Premium / niche coding fonts
  { id: 'input-mono', name: 'Input Mono' },
  { id: 'dank-mono', name: 'Dank Mono' },
  { id: 'operator-mono', name: 'Operator Mono' },
  // CJK monospace
  { id: 'sarasa-mono-sc', name: 'Sarasa Mono SC' },
  { id: 'lxgw-wenkai-mono', name: 'LXGW WenKai Mono' },
  { id: 'maple-mono', name: 'Maple Mono' },
];

const stylesheetPromises = new Map<string, Promise<boolean>>();
const fontPromises = new Map<string, Promise<boolean>>();
const fontFaceStyles = new Map<string, HTMLStyleElement>(); // font id → <style> holding its pasted @font-face rules
const fontStylesheets = new Map<string, string>(); // font id → the CSS URL it loads from
const installedSpecs = new Map<string, FontSpec>(); // custom font id → the spec installFont last applied

// Quote a family name for CSS (font-family stacks, ctx.font, document.fonts.load).
// An unescaped quote in a name would make the whole declaration invalid, which
// the CSSOM silently drops.
function cssFamily(name: string): string {
  return `'${String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function fontStack(name: string): string {
  return `${cssFamily(name)}, monospace`;
}

// Id derivation for fonts that predate `custom-` prefixes / stored ids.
function legacyFontId(name: string): string {
  return String(name).trim().toLowerCase().replace(/\s+/g, '-');
}

function findStylesheet(cssUrl: string): HTMLLinkElement | undefined {
  return Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
    .find(link => link.getAttribute('href') === cssUrl || link.href === cssUrl);
}

// NOTE: a CSS URL loads as a full stylesheet, so unlike the @font-face paste
// path (sanitizeFontFace) it may carry rules beyond @font-face. That is
// deliberate: the URL never leaves the device, `connect-src` rules out a
// fetch-and-sanitize, and the only page it can restyle is the pasting user's.
function ensureStylesheet(cssUrl: string | null | undefined): Promise<boolean> {
  if (!cssUrl) return Promise.resolve(true);
  const cached = stylesheetPromises.get(cssUrl);
  if (cached) return cached;

  const existingLink = findStylesheet(cssUrl);
  const link = existingLink ?? document.createElement('link');
  if (!existingLink) {
    link.rel = 'stylesheet';
    link.href = cssUrl;
  }

  const promise = new Promise<boolean>((resolve) => {
    const markReady = () => {
      link.dataset.vmuseFontStylesheetReady = 'true';
      resolve(true);
    };
    const markFailed = () => {
      stylesheetPromises.delete(cssUrl);
      // Drop the dead <link>: its error event has already fired, so a retry
      // must inject a fresh element — re-listening on this one never settles.
      link.remove();
      resolve(false);
    };

    if (link.dataset.vmuseFontStylesheetReady === 'true' || link.sheet) {
      markReady();
      return;
    }

    link.addEventListener('load', markReady, { once: true });
    link.addEventListener('error', markFailed, { once: true });

    if (!link.isConnected) document.head.appendChild(link);
  });

  stylesheetPromises.set(cssUrl, promise);
  return promise;
}

// Does any tracked font still load `cssUrl`?
function stylesheetInUse(cssUrl: string): boolean {
  for (const url of fontStylesheets.values()) {
    if (url === cssUrl) return true;
  }
  return false;
}

// Drop a font id's web source (its pasted <style>, or its CSS <link> unless
// another font still loads that URL), so a removed or re-uploaded font can't
// keep an old face live until reload.
function releaseFontSources(id: string): void {
  fontFaceStyles.get(id)?.remove();
  fontFaceStyles.delete(id);

  const cssUrl = fontStylesheets.get(id);
  fontStylesheets.delete(id);
  if (!cssUrl || stylesheetInUse(cssUrl)) return;
  const link = findStylesheet(cssUrl);
  // A <link> removed mid-load fires neither load nor error, which would hang
  // its pending promise; failing it settles that promise and removes the link.
  if (link && link.dataset.vmuseFontStylesheetReady !== 'true') link.dispatchEvent(new Event('error'));
  link?.remove();
  stylesheetPromises.delete(cssUrl);
  for (const key of fontPromises.keys()) {
    if (key.startsWith(`url:${cssUrl}::`)) fontPromises.delete(key);
  }
}

// Font loading requires TWO waits when injecting a new stylesheet:
// 1. Wait for the CSS <link> to load — @font-face must be registered before
//    document.fonts.load() can find and wait for the font.
// 2. Then wait for the font file itself to be decoded. The second wait is the
//    important readiness signal; link load only means the @font-face CSS arrived.
export async function loadWebFont(font: FontSpec | FontManifest | null | undefined): Promise<boolean> {
  if (!font?.name) return false;
  const fontFaceCss = 'fontFaceCss' in font ? font.fontFaceCss : undefined;

  // Key by source, not just name: an installed "Foo" and a pasted @font-face
  // "Foo" must not share a cached result, and re-pasting a *changed*
  // @font-face under the same display name must bypass the old entry.
  const key = font.cssUrl ? `url:${font.cssUrl}::${font.name}`
    : fontFaceCss ? `css:${fontFaceCss}::${font.name}`
    : `local::${font.name}`;
  const cached = fontPromises.get(key);
  if (cached) return cached;

  // Count a repo font as a user of its stylesheet, so removing an upload with
  // the same URL leaves the repo font's <link> in place. Custom fonts are
  // tracked by installFont, which owns their (possibly re-uploaded) source.
  if (font.cssUrl && font.id && !fontStylesheets.has(font.id)) {
    fontStylesheets.set(font.id, font.cssUrl);
  }

  const promise = (async () => {
    if (font.cssUrl) {
      const cssReady = await ensureStylesheet(font.cssUrl);
      if (!cssReady) {
        fontPromises.delete(key);
        return false;
      }
    }

    // document.fonts.load waits for the actual decoded font, unlike <link> load.
    // It resolves with the faces that matched — empty means no @font-face matched
    // the name (e.g. display name ≠ family in the CSS). System fonts legitimately
    // match nothing, so only web-sourced fonts require a match.
    const faces = await document.fonts.load(`16px ${cssFamily(font.name)}`);
    const ok = (font.cssUrl || fontFaceCss) ? faces.length > 0 : true;
    // A name mismatch can be fixed by re-uploading under the same display
    // name — don't pin the failure for the whole session.
    if (!ok) fontPromises.delete(key);
    return ok;
  })().catch(() => {
    fontPromises.delete(key);
    return false;
  });

  fontPromises.set(key, promise);
  return promise;
}

// Canvas trick: compare 16px serif baseline against 16px <candidate>, serif.
// If widths match, the candidate font is NOT installed. The canvas also sees
// web fonts loaded into this page, so it can only answer for a name with no
// web source loaded — prefer isFontInstalled for a real OS-install check.
let probeCtx: CanvasRenderingContext2D | null = null;
function isFontAvailable(fontName: string): boolean {
  if (!probeCtx) probeCtx = document.createElement('canvas').getContext('2d');
  const ctx = probeCtx;
  if (!ctx) return false;
  const testStr = 'abcdefghijklmnopqrstuvwxyz0123456789';
  ctx.font = '16px serif';
  const fallbackWidth = ctx.measureText(testStr).width;
  ctx.font = `16px ${cssFamily(fontName)}, serif`;
  return ctx.measureText(testStr).width !== fallbackWidth;
}

// Is `fontName` installed on this OS? A FontFace built from local() sources
// only ever matches OS fonts, never the page's own @font-face faces, so a web
// font loaded for the preview can't pass for an install. local() matches a
// face's full or PostScript name, not its family name, so the regular face's
// usual spellings are tried too ("Menlo Regular", "Menlo-Regular"). A font
// whose regular face is named otherwise ("Foo Book") falls back to the canvas
// check, which is safe only while no web face of that family is on the page.
let probeSeq = 0;
export async function isFontInstalled(fontName: string): Promise<boolean> {
  const name = String(fontName).trim();
  if (!name) return false;
  const compact = name.replace(/\s+/g, '');
  const candidates = [...new Set([name, `${name} Regular`, `${compact}-Regular`, compact])];
  const src = candidates.map(c => `local(${cssFamily(c)})`).join(', ');
  try {
    // Never added to document.fonts, so the probe can't affect rendering.
    await new FontFace(`vmuse-probe-${++probeSeq}`, src).load();
    return true;
  } catch {
    const lower = name.toLowerCase();
    const hasWebFace = [...document.fonts].some(
      f => f.family.replace(/^["']|["']$/g, '').toLowerCase() === lower,
    );
    return !hasWebFace && isFontAvailable(name);
  }
}

export async function detectInstalledFonts(): Promise<FontSpec[]> {
  const found = await Promise.all(LOCAL_FONTS.map(f => isFontInstalled(f.name)));
  return LOCAL_FONTS
    .filter((_, i) => found[i])
    .map((f) => ({ ...f, stack: fontStack(f.name), cssUrl: null, installed: true }));
}

// Keep ONLY @font-face rules from pasted CSS. Constructable stylesheets ignore
// @import, and every non-@font-face rule (selectors, background hacks) is dropped,
// so a paste can't smuggle tracking or layout CSS into the page. '' = nothing valid.
export function sanitizeFontFace(css: string): string {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return Array.from(sheet.cssRules)
      .filter((r): r is CSSFontFaceRule => r instanceof CSSFontFaceRule)
      .map((r) => r.cssText)
      .join('\n');
  } catch {
    return '';
  }
}

export function installFont(spec: FontInstallInput): FontSpec {
  if (!spec || typeof spec.name !== 'string' || !spec.name.trim()) {
    throw new Error('font spec needs a name');
  }
  const id = spec.id || legacyFontId(spec.name);

  // Validate and normalize BEFORE releasing any existing sources under `id`,
  // so a failed re-upload never tears down the earlier working font.
  // cssUrl and fontFaceCss are mutually exclusive.
  let cssUrl: string | null = null;
  let fontFaceCss: string | null = null;
  if (spec.cssUrl) {
    if (typeof spec.cssUrl !== 'string' || !isValidHttpsUrl(spec.cssUrl)) {
      throw new Error('font CSS URL must be a valid https:// URL');
    }
    cssUrl = spec.cssUrl;
  } else if (spec.fontFaceCss) {
    if (typeof spec.fontFaceCss !== 'string') {
      throw new Error('font @font-face CSS must be a string');
    }
    const safe = sanitizeFontFace(spec.fontFaceCss);
    if (!safe) {
      throw new Error('no usable @font-face rule found');
    }
    fontFaceCss = safe;
  } else if (!spec.installed) {
    throw new Error('font spec needs a CSS URL or @font-face rule');
  }

  // Replace, don't pile up: a re-upload under the same id must not leave the
  // old source (pasted rules or CSS URL) competing with the new one.
  // An unchanged URL keeps its <link>, so the face doesn't blink out meanwhile.
  if (!cssUrl || fontStylesheets.get(id) !== cssUrl) releaseFontSources(id);

  if (cssUrl) {
    // Inject via ensureStylesheet so load/error listeners attach at birth: a
    // bare <link> that failed would hang later loadWebFont calls forever.
    fontStylesheets.set(id, cssUrl);
    ensureStylesheet(cssUrl);
  } else if (fontFaceCss) {
    const style = document.createElement('style');
    style.textContent = fontFaceCss;
    document.head.appendChild(style);
    fontFaceStyles.set(id, style);
  }

  const font: FontSpec = {
    id,
    name: spec.name,
    stack: fontStack(spec.name),
    cssUrl,
    fontFaceCss,
    installed: !!spec.installed,
  };
  installedSpecs.set(id, font);
  return font;
}

// The spec installFont last applied for `id` (a restored or uploaded font), so
// a failed re-upload can put the working one back.
export function getInstalledFont(id: string): FontSpec | null {
  return installedSpecs.get(id) || null;
}

// Undo installFont for `id` in this page only; localStorage is untouched.
export function uninstallFont(id: string): void {
  releaseFontSources(id);
  installedSpecs.delete(id);
}

function readJsonArray(key: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error(e);
    return [];
  }
}

function removeStoredById(key: string, id: string): void {
  try {
    const existing = readJsonArray(key);
    localStorage.setItem(
      key,
      JSON.stringify(existing.filter(f => !(f && typeof f === 'object' && (f as { id?: unknown }).id === id))),
    );
  } catch (e) {
    console.error(e);
  }
}

// Validated specs from vmuse:custom-fonts. Malformed entries and entries with
// invalid URLs or unsanitizable CSS are dropped with a console.error instead of
// aborting restore; entries stored before ids were persisted get the legacy id.
export function readStoredCustomFonts(): Array<FontInstallInput & { id: string }> {
  const out: Array<FontInstallInput & { id: string }> = [];
  for (const entry of readJsonArray(CUSTOM_FONTS_KEY)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      console.error('vmuse: dropping malformed stored font', entry);
      continue;
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec.name !== 'string' || !rec.name.trim()) {
      console.error('vmuse: dropping malformed stored font', entry);
      continue;
    }
    if ((rec.cssUrl != null && typeof rec.cssUrl !== 'string')
        || (rec.fontFaceCss != null && typeof rec.fontFaceCss !== 'string')) {
      console.error('vmuse: dropping malformed stored font', entry);
      continue;
    }
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const id = rawId || legacyFontId(rec.name);
    // Mirror installFont's branch order: an invalid non-empty cssUrl drops the
    // entry immediately rather than falling through to fontFaceCss.
    if (rec.cssUrl) {
      if (!isValidHttpsUrl(rec.cssUrl)) {
        console.error(`vmuse: dropping stored font "${id}" — invalid cssUrl`, entry);
        continue;
      }
      out.push({ id, name: rec.name, cssUrl: rec.cssUrl });
    } else if (rec.fontFaceCss) {
      const safe = sanitizeFontFace(rec.fontFaceCss);
      if (!safe) {
        console.error(`vmuse: dropping stored font "${id}" — invalid @font-face CSS`, entry);
        continue;
      }
      out.push({ id, name: rec.name, fontFaceCss: safe });
    } else {
      console.error(`vmuse: dropping stored font "${id}" — missing cssUrl and fontFaceCss`, entry);
    }
  }
  return out;
}

// Persist an installed font (installFont's result) to vmuse:custom-fonts. The
// upload dialog calls it only after loadWebFont confirmed the font works, so a
// broken upload never replaces a working one in storage. Returns false when
// localStorage refused the write.
export function saveCustomFont(fontObject: FontSpec): boolean {
  try {
    const existing = readStoredCustomFonts();
    const record: FontInstallInput & { id: string } = fontObject.cssUrl
      ? { id: fontObject.id, name: fontObject.name, cssUrl: fontObject.cssUrl }
      : { id: fontObject.id, name: fontObject.name, fontFaceCss: fontObject.fontFaceCss };
    // Replace on re-upload (same id) so the stored spec can't go stale.
    const idx = existing.findIndex(f => f.id === fontObject.id);
    if (idx >= 0) existing[idx] = record;
    else existing.push(record);
    localStorage.setItem(CUSTOM_FONTS_KEY, JSON.stringify(existing));
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

export function removeCustomFont(id: string): void {
  uninstallFont(id);
  removeStoredById(CUSTOM_FONTS_KEY, id);
}

// Probe only — persisting is a separate step (persistFoundFont) so that
// checking a name in the dialog and then cancelling leaves nothing behind.
// Resolves to null when the font is not installed.
export async function checkFontByName(fontName: string): Promise<FontSpec | null> {
  if (!fontName || typeof fontName !== 'string') return null;
  const trimmed = fontName.trim();
  if (!trimmed) return null;

  if (!(await isFontInstalled(trimmed))) return null;

  // `custom-` ids belong to dialog uploads (vmuse:custom-fonts). An installed
  // "Custom Mono" must not land there: it would skip persisting, shadow an
  // upload's pill, and removing it would delete the stored upload.
  let id = legacyFontId(trimmed);
  if (id.startsWith('custom-')) id = `found-${id}`;

  return {
    id,
    name: trimmed,
    stack: fontStack(trimmed),
    cssUrl: null,
    installed: true,
  };
}

export function persistFoundFont(font: FontSpec): void {
  try {
    const existing = readJsonArray(FOUND_FONTS_KEY);
    if (!existing.find(f => f && typeof f === 'object' && (f as { id?: unknown }).id === font.id)) {
      existing.push({ id: font.id, name: font.name, stack: font.stack, cssUrl: null, installed: true });
      localStorage.setItem(FOUND_FONTS_KEY, JSON.stringify(existing));
    }
  } catch (e) {
    console.error(e);
  }
}

export function restoreFoundFonts(): FontSpec[] {
  return readJsonArray(FOUND_FONTS_KEY)
    .filter((f): f is { id: string; name: string } => {
      if (!f || typeof f !== 'object') return false;
      const rec = f as Record<string, unknown>;
      return typeof rec.id === 'string' && !!rec.id && typeof rec.name === 'string' && !!rec.name;
    })
    .map(f => ({ id: f.id, name: f.name, stack: fontStack(f.name), cssUrl: null, installed: true }));
}

export function removeFoundFont(id: string): void {
  removeStoredById(FOUND_FONTS_KEY, id);
}
