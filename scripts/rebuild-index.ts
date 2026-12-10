// Validates every asset under data/ and (unless --check) regenerates
// data/_index.json (with embedded font/language manifests and repo theme ids).
// Zero dependencies (only node:fs, node:path, node:url); Node 22.18+ / 24+
// (native TypeScript type stripping), CI runs 24. Paths resolve against the
// repo root, so it can be run from any working directory.

import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTheme } from '../src/theme-validate.ts';
import type { FontManifest, LanguageManifest, RepoIndex } from '../src/types.d.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Ids are filename stems that end up in URL hashes, localStorage, and Shiki's
// registry: lowercase ASCII letters/digits/hyphens keep all of those simple.
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

// Repo font stylesheets auto-load in every visitor's browser, so restrict them
// to vetted font hosts (and exact semver pins on jsDelivr).
const ALLOWED_CSS_HOSTS = new Set(['fonts.googleapis.com', 'cdn.jsdelivr.net']);
const JSDELIVR_NPM_PINNED_RE = /^\/npm\/(?:@[^/]+\/)?[^/@]+@\d+\.\d+\.\d+\//;

export interface ValidateResult {
  errors: string[];
  index: RepoIndex;
}

function parseHttpsUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value || /[\u0000-\u0020]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url;
}

export function validateData(rootDir = ROOT): ValidateResult {
  const errors: string[] = [];
  const abs = (p: string): string => resolve(rootDir, p);

  function listIds(dir: string): string[] {
    return readdirSync(abs(`data/${dir}`))
      .filter(f => f.endsWith('.json') && !f.startsWith('_'))
      .map(f => f.replace(/\.json$/, ''))
      .sort();
  }

  // Reads a JSON file that must hold an object (or an array when `array` is
  // set). A file containing `null`, a number, or a string is valid JSON but
  // used to slip through validation and crash the app at boot.
  function readJSON(path: string, opts: { array: true }): unknown[] | null;
  function readJSON(path: string, opts?: { array?: false }): Record<string, unknown> | null;
  function readJSON(path: string, { array = false } = {}): Record<string, unknown> | unknown[] | null {
    let value: unknown;
    try { value = JSON.parse(readFileSync(abs(path), 'utf8')); }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${path}: invalid JSON — ${msg}`);
      return null;
    }
    const ok = array ? Array.isArray(value) : (!!value && typeof value === 'object' && !Array.isArray(value));
    if (!ok) {
      errors.push(`${path}: must be a JSON ${array ? 'array' : 'object'}`);
      return null;
    }
    return value as Record<string, unknown> | unknown[];
  }

  // The app calls string methods on these (sorting by name, building CSS
  // stacks), so "present" is not enough — a number or "" would take the whole
  // site down with "Failed to start".
  function needStrings(obj: Record<string, unknown>, fields: readonly string[], where: string): void {
    for (const f of fields) {
      const val = obj[f];
      if (typeof val !== 'string' || val.trim() === '') {
        errors.push(`${where}: "${f}" must be a non-empty string`);
      }
    }
  }

  function optionalHttps(obj: Record<string, unknown>, field: string, where: string): void {
    if (obj[field] == null) return;
    if (!parseHttpsUrl(obj[field])) {
      errors.push(`${where}: "${field}" must be a valid https:// URL`);
    }
  }

  function optionalFontCssUrl(obj: Record<string, unknown>, where: string): void {
    const raw = obj.cssUrl;
    if (raw == null) return;
    const url = parseHttpsUrl(raw);
    if (!url || typeof raw !== 'string') {
      errors.push(`${where}: "cssUrl" must be a valid https:// URL`);
      return;
    }
    if (!ALLOWED_CSS_HOSTS.has(url.host)) {
      errors.push(`${where}: "cssUrl" host "${url.host}" is not allowed (expected ${[...ALLOWED_CSS_HOSTS].join(' or ')})`);
      return;
    }
    if (url.host === 'cdn.jsdelivr.net') {
      // Check raw cssUrl (before WHATWG URL normalization resolves %2e/dot-segments)
      // and reject encoded slash/backslash/double-encoding plus unpinned paths.
      if (/(?:%2e|%2f|%5c|%25)/i.test(raw)
          || /\\/.test(raw)
          || /\/\.{1,2}(?:\/|[?#]|$)/.test(raw)
          || !JSDELIVR_NPM_PINNED_RE.test(url.pathname)) {
        errors.push(`${where}: cdn.jsdelivr.net "cssUrl" must use a version-pinned /npm/<pkg>@<x.y.z>/ path`);
      }
    }
  }

  function checkId(id: string, path: string): void {
    // Ids starting with "custom-" are reserved for runtime uploads (the UI even
    // treats custom- pills as removable) — committed files must not use it.
    if (id.startsWith('custom-')) {
      errors.push(`${path}: the "custom-" id prefix is reserved for runtime uploads`);
    }
    if (!ID_RE.test(id)) {
      errors.push(`${path}: id must match ${ID_RE} (lowercase letters, digits, hyphens)`);
    }
  }

  const fonts: FontManifest[] = [];
  for (const id of listIds('fonts')) {
    const path = `data/fonts/${id}.json`;
    checkId(id, path);
    const obj = readJSON(path); if (!obj) continue;
    needStrings(obj, ['id', 'name', 'stack'], path);
    if (obj.id !== id) errors.push(`${path}: id "${String(obj.id)}" must match filename`);
    optionalFontCssUrl(obj, path);
    optionalHttps(obj, 'credits', path);
    const manifest: FontManifest = {
      id: obj.id as string,
      name: obj.name as string,
      stack: obj.stack as string,
    };
    if (obj.cssUrl != null) manifest.cssUrl = obj.cssUrl as string;
    if (obj.credits != null) manifest.credits = obj.credits as string;
    fonts.push(manifest);
  }

  const languages: LanguageManifest[] = [];
  for (const id of listIds('languages')) {
    const path = `data/languages/${id}.json`;
    checkId(id, path);
    const obj = readJSON(path); if (!obj) continue;
    needStrings(obj, ['id', 'label', 'shikiLang', 'sample', 'summary'], path);
    if (obj.id !== id) errors.push(`${path}: id "${String(obj.id)}" must match filename`);
    // The loader prepends "./" at fetch time, so the manifest stores a plain
    // "data/samples/<file>.txt" path — no "./" prefix, no subdirectories, no
    // ".." escapes (existsSync alone would accept those).
    if (typeof obj.sample === 'string') {
      if (!/^data\/samples\/[^/]+\.txt$/.test(obj.sample)) {
        errors.push(`${path}: sample must be "data/samples/<file>.txt" (no "./" prefix, no subdirectories)`);
      } else if (!existsSync(abs(obj.sample))) {
        errors.push(`${path}: sample "${obj.sample}" not found`);
      }
    }
    languages.push({
      id: obj.id as string,
      label: obj.label as string,
      shikiLang: obj.shikiLang as string,
      sample: obj.sample as string,
      summary: obj.summary as string,
    });
  }

  const builtin = readJSON('data/themes/_builtin.json', { array: true });
  if (Array.isArray(builtin) && !builtin.every((s): s is string => typeof s === 'string')) {
    errors.push('data/themes/_builtin.json: must be an array of strings');
  }

  const themes: string[] = [];
  for (const id of listIds('themes')) {
    const path = `data/themes/${id}.json`;
    checkId(id, path);
    // A repo theme id must not shadow a Shiki built-in: the sidebar merges both
    // lists and the app would try to fetch the file for the built-in name.
    if (Array.isArray(builtin) && builtin.includes(id)) {
      errors.push(`${path}: filename collides with built-in theme name "${id}"`);
    }
    const obj = readJSON(path); if (!obj) continue;
    // Same shape + hex-only color rule as runtime uploads (Shiki writes these
    // values into inline styles).
    const err = validateTheme(obj);
    if (err) errors.push(`${path}: ${err}`);
    themes.push(id);
  }

  return { errors, index: { fonts, themes, languages } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const CHECK = process.argv.includes('--check');
  const { errors, index } = validateData(ROOT);

  if (errors.length) {
    for (const e of errors) console.error('✗', e);
    process.exit(1);
  }

  if (CHECK) {
    console.log(`✓ data/ is valid: ${index.fonts.length} fonts, ${index.themes.length} themes, ${index.languages.length} languages`);
  } else {
    writeFileSync(resolve(ROOT, 'data/_index.json'), JSON.stringify(index, null, 2) + '\n');
    console.log('wrote data/_index.json');
  }
}
