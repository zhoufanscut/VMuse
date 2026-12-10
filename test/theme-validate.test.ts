import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTheme } from '../src/theme-validate.ts';

function assertInvalid(theme: unknown, pattern: RegExp): void {
  const err = validateTheme(theme);
  assert.ok(err !== null, `expected validation error matching ${pattern}, got null`);
  assert.match(err, pattern);
}

test('accepts valid minimal and full VS Code themes', () => {
  assert.equal(validateTheme({
    name: 'Midnight',
    type: 'dark',
    bg: '#11131a',
    fg: '#e6e6e6',
    colors: {
      'editor.background': '#11131a',
      'editor.foreground': '#e6e6e6ff',
      'editor.lineHighlightBackground': '',
      'editor.selectionBackground': null,
    },
    colorReplacements: { '#00000001': '#abc' },
    tokenColors: [
      { scope: 'comment', settings: { foreground: '#6b7280', fontStyle: 'italic bold' } },
      { scope: ['keyword', 'storage.type'], settings: { foreground: '#c792ea', fontStyle: '' } },
      { settings: { background: '#11131a' } },
    ],
  }), null);
});

test('rejects non-object root or themes missing colors/tokenColors/settings', () => {
  assertInvalid(null, /JSON object/);
  assertInvalid([], /JSON object/);
  assertInvalid({ name: 'Empty' }, /missing colors/);
  assertInvalid({ type: 'sepia', colors: {} }, /type:/);
  assertInvalid({ name: 42, colors: {} }, /name:/);
});

test('rejects non-plain colors and colorReplacements values', () => {
  assertInvalid({ colors: 'red' }, /colors: must be an object/);
  assertInvalid({ colors: ['#fff'] }, /colors: must be an object/);
  assertInvalid({ colors: {}, colorReplacements: 'red' }, /colorReplacements: must be an object/);
  assertInvalid({ colors: {}, colorReplacements: ['#fff'] }, /colorReplacements: must be an object/);
});

test('rejects CSS injection payloads in colors, top-level bg/fg, colorReplacements, and fontStyle', () => {
  assertInvalid(
    { colors: { 'editor.background': '#111;background:url(https://evil.example/x)' } },
    /invalid color/,
  );
  assertInvalid({ colors: {}, bg: 'red;position:fixed' }, /bg: invalid color/);
  assertInvalid(
    { colors: {}, colorReplacements: { '#000': 'red;content:"x"' } },
    /colorReplacements\.#000: invalid color/,
  );
  assertInvalid(
    { tokenColors: [{ scope: 'comment', settings: { foreground: '#fff\n' } }] },
    /invalid color/,
  );
  assertInvalid(
    { tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic;background:url(x)' } }] },
    /invalid fontStyle/,
  );
  assertInvalid(
    { tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic;color' } }] },
    /invalid fontStyle/,
  );
  assertInvalid(
    { tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic 700' } }] },
    /invalid fontStyle/,
  );
});

test('rejects malformed tokenColors and settings rules', () => {
  assertInvalid({ tokenColors: 'bad' }, /tokenColors: must be an array/);
  assertInvalid({ tokenColors: [null] }, /tokenColors\[0\]: must be an object/);
  assertInvalid({ tokenColors: [{ scope: 123 }] }, /scope: must be a string or an array of strings/);
  assertInvalid({ tokenColors: [{ scope: ['ok', 5] }] }, /scope: must be a string or an array of strings/);
  assertInvalid({ settings: [{ scope: 'comment', settings: 'bad' }] }, /settings\[0\]\.settings: must be an object/);
});
