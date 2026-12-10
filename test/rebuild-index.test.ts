import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateData } from '../scripts/rebuild-index.ts';

function withTempRepo(setup: (root: string) => void, fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'vmuse-rebuild-test-'));
  try {
    for (const dir of ['data/fonts', 'data/themes', 'data/languages', 'data/samples']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'data/themes/_builtin.json'), JSON.stringify(['one-dark-pro']));
    writeFileSync(join(root, 'data/samples/python.txt'), 'print("hi")\n');
    writeFileSync(join(root, 'data/languages/python.json'), JSON.stringify({
      id: 'python',
      label: 'Python',
      shikiLang: 'python',
      sample: 'data/samples/python.txt',
      summary: 'Tiny sample.',
    }));
    setup(root);
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeFont(root: string, id: string, overrides: Record<string, unknown> = {}): void {
  writeFileSync(join(root, `data/fonts/${id}.json`), JSON.stringify({
    id,
    name: 'Test Mono',
    stack: "'Test Mono', monospace",
    cssUrl: 'https://fonts.googleapis.com/css2?family=Fira+Code&display=swap',
    ...overrides,
  }));
}

test('real repository data/ passes validation and embeds manifests', () => {
  const { errors, index } = validateData();
  assert.deepEqual(errors, []);
  assert.ok(index.fonts.length > 0);
  assert.ok(index.languages.length > 0);
  assert.ok(index.themes.length > 0);
  assert.equal(typeof index.fonts[0].stack, 'string');
  assert.equal(typeof index.languages[0].shikiLang, 'string');
  assert.equal(typeof index.themes[0], 'string');
});

test('accepts Google Fonts and version-pinned jsDelivr font cssUrls', () => {
  withTempRepo((root) => {
    writeFont(root, 'gfont', { cssUrl: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono&display=swap' });
    writeFont(root, 'jsdelivr-plain', { cssUrl: 'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/build/web/hack.css' });
    writeFont(root, 'jsdelivr-scoped', { cssUrl: 'https://cdn.jsdelivr.net/npm/@fontsource/iosevka@5.3.0/index.css' });
  }, (root) => {
    const { errors, index } = validateData(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(index.fonts.map(f => f.id), ['gfont', 'jsdelivr-plain', 'jsdelivr-scoped']);
  });
});

test('rejects disallowed cssUrl hosts, non-443 ports, credentials, and whitespace', () => {
  const badUrls = [
    'https://evil.example/font.css',
    'http://fonts.googleapis.com/css2?family=Foo',
    'https://fonts.googleapis.com:8443/css2?family=Foo',
    'https://user:pass@fonts.googleapis.com/css2?family=Foo',
    'https://fonts.\ngoogleapis.com/css2?family=Foo',
    ' https://fonts.googleapis.com/css2?family=Foo',
  ];
  for (const cssUrl of badUrls) {
    withTempRepo((root) => {
      writeFont(root, 'bad-font', { cssUrl });
    }, (root) => {
      const { errors } = validateData(root);
      assert.ok(errors.some(e => e.includes('cssUrl')), `expected cssUrl error for ${JSON.stringify(cssUrl)}, got ${errors}`);
    });
  }
});

test('rejects unpinned, unanchored, or traversal jsDelivr cssUrls', () => {
  const badJsDelivr = [
    'https://cdn.jsdelivr.net/npm/hack-font/build/web/hack.css',
    'https://cdn.jsdelivr.net/npm/hack-font@3/build/web/hack.css',
    'https://cdn.jsdelivr.net/gh/user/repo/npm/fake@1.0.0/evil.css',
    'https://cdn.jsdelivr.net/combine/npm/hack-font@3.3.0/build/web/hack.css,gh/user/evil',
    'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/../../gh/user/evil.css',
    'https://cdn.jsdelivr.net/npm/pkg@1.0.0/%2E/evil.css',
    'https://cdn.jsdelivr.net/npm/pkg@1.0.0/%2e%2e/other@9.9.9/evil.css',
    'https://cdn.jsdelivr.net/npm/pkg@1.0.0/../other@9.9.9/evil.css',
    'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/dist/%2e%2e%2f%2e%2e%2fgh/user/evil.css',
    'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/dist/..%2f..%2fgh/user/evil.css',
    'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/dist/..%5c..%5cgh/user/evil.css',
    'https://cdn.jsdelivr.net/npm/hack-font@3.3.0/dist/%252e%252e/gh/user/evil.css',
  ];
  for (const cssUrl of badJsDelivr) {
    withTempRepo((root) => {
      writeFont(root, 'bad-jsdelivr', { cssUrl });
    }, (root) => {
      const { errors } = validateData(root);
      assert.ok(errors.some(e => e.includes('cdn.jsdelivr.net')), `expected jsDelivr error for ${cssUrl}, got ${errors}`);
    });
  }
});

test('rejects custom- prefix and sample path traversal', () => {
  withTempRepo((root) => {
    writeFont(root, 'custom-foo');
    writeFileSync(join(root, 'data/languages/badlang.json'), JSON.stringify({
      id: 'badlang',
      label: 'Bad',
      shikiLang: 'python',
      sample: '../package.json',
      summary: 'Bad path.',
    }));
  }, (root) => {
    const { errors } = validateData(root);
    assert.ok(errors.some(e => e.includes('custom-')));
    assert.ok(errors.some(e => e.includes('sample must be')));
  });
});

test('rejects bad credits URL, id mismatches, builtin theme collision, and invalid repo theme colors', () => {
  withTempRepo((root) => {
    writeFont(root, 'bad-credits', { id: 'wrong-id', credits: 'http://example.com' });
    writeFileSync(join(root, 'data/languages/wrong-file.json'), JSON.stringify({
      id: 'mismatch',
      label: 'Mismatch',
      shikiLang: 'python',
      sample: 'data/samples/python.txt',
      summary: 'Mismatched id.',
    }));
    writeFileSync(join(root, 'data/themes/one-dark-pro.json'), JSON.stringify({
      colors: { 'editor.background': '#111111' },
    }));
    writeFileSync(join(root, 'data/themes/bad-color.json'), JSON.stringify({
      colors: { 'editor.background': 'red' },
    }));
  }, (root) => {
    const { errors } = validateData(root);
    assert.ok(errors.some(e => e.includes('"credits" must be a valid https:// URL')), `got ${errors}`);
    assert.ok(errors.some(e => e.includes('data/fonts/bad-credits.json: id "wrong-id" must match filename')), `got ${errors}`);
    assert.ok(errors.some(e => e.includes('data/languages/wrong-file.json: id "mismatch" must match filename')), `got ${errors}`);
    assert.ok(errors.some(e => e.includes('collides with built-in theme name "one-dark-pro"')), `got ${errors}`);
    assert.ok(errors.some(e => e.includes('data/themes/bad-color.json: colors.editor.background: invalid color "red"')), `got ${errors}`);
  });
});
