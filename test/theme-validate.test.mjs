import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTheme } from '../src/theme-validate.ts';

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
  assert.match(validateTheme(null), /JSON object/);
  assert.match(validateTheme([]), /JSON object/);
  assert.match(validateTheme({ name: 'Empty' }), /missing colors/);
  assert.match(validateTheme({ type: 'sepia', colors: {} }), /type:/);
  assert.match(validateTheme({ name: 42, colors: {} }), /name:/);
});

test('rejects non-plain colors and colorReplacements values', () => {
  assert.match(validateTheme({ colors: 'red' }), /colors: must be an object/);
  assert.match(validateTheme({ colors: ['#fff'] }), /colors: must be an object/);
  assert.match(validateTheme({ colors: {}, colorReplacements: 'red' }), /colorReplacements: must be an object/);
  assert.match(validateTheme({ colors: {}, colorReplacements: ['#fff'] }), /colorReplacements: must be an object/);
});

test('rejects CSS injection payloads in colors, top-level bg/fg, colorReplacements, and fontStyle', () => {
  assert.match(
    validateTheme({ colors: { 'editor.background': '#111;background:url(https://evil.example/x)' } }),
    /invalid color/,
  );
  assert.match(validateTheme({ colors: {}, bg: 'red;position:fixed' }), /bg: invalid color/);
  assert.match(
    validateTheme({ colors: {}, colorReplacements: { '#000': 'red;content:"x"' } }),
    /colorReplacements\.#000: invalid color/,
  );
  assert.match(
    validateTheme({ tokenColors: [{ scope: 'comment', settings: { foreground: '#fff\n' } }] }),
    /invalid color/,
  );
  assert.match(
    validateTheme({ tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic;background:url(x)' } }] }),
    /invalid fontStyle/,
  );
  assert.match(
    validateTheme({ tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic;color' } }] }),
    /invalid fontStyle/,
  );
  assert.match(
    validateTheme({ tokenColors: [{ scope: 'comment', settings: { fontStyle: 'italic 700' } }] }),
    /invalid fontStyle/,
  );
});

test('rejects malformed tokenColors and settings rules', () => {
  assert.match(validateTheme({ tokenColors: 'bad' }), /tokenColors: must be an array/);
  assert.match(validateTheme({ tokenColors: [null] }), /tokenColors\[0\]: must be an object/);
  assert.match(validateTheme({ tokenColors: [{ scope: 123 }] }), /scope: must be a string or an array of strings/);
  assert.match(validateTheme({ tokenColors: [{ scope: ['ok', 5] }] }), /scope: must be a string or an array of strings/);
  assert.match(validateTheme({ settings: [{ scope: 'comment', settings: 'bad' }] }), /settings\[0\]\.settings: must be an object/);
});
