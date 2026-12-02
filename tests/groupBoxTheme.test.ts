import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const groupSource = readFileSync(new URL('../src/components/nodes/GroupBoxNode.tsx', import.meta.url), 'utf8');

test('group palette keeps per-swatch colors and selected state', () => {
  const palette = groupSource.slice(groupSource.indexOf('{GROUP_COLORS.map((c) => ('), groupSource.indexOf('{showLayoutMenu && ('));
  assert.match(palette, /className="nodrag t8-group-box__swatch"/);
  assert.match(palette, /background: c,/);
  assert.match(palette, /aria-pressed=\{c === color\}/);
  assert.match(palette, /border: c === color \?/);
  assert.match(palette, /updateData\(\{ color: c \}\)/);
});

test('group title is a non-drag editor trigger', () => {
  assert.match(groupSource, /className="nodrag nopan t8-group-box__title"/);
  assert.match(groupSource, /className="nodrag nopan t8-group-box__title"[\s\S]*?onDoubleClick=\{/);
  assert.match(groupSource, /setEditValue\(name\);\s*setIsEditing\(true\);/);
});

for (const theme of ['do-u-love-mi', 'romantic-comic', 'neumorphism', 'fluent']) {
  test(`${theme} generic button styles exclude group swatches in all states`, () => {
    const css = readFileSync(new URL(`../src/styles/theme-${theme}.css`, import.meta.url), 'utf8');
    const selectors = css.match(/^html\[data-theme-visual="[^"]+"\] button:not\([^\n]+/gm) || [];
    assert.ok(selectors.length > 0);
    for (const selector of selectors) {
      assert.ok(selector.includes(':not(.t8-group-box__swatch)'), selector);
    }
  });
}

test('tech and RH do not recolor standalone group palette buttons', () => {
  for (const theme of ['tech-cosmic', 'rh']) {
    const css = readFileSync(new URL(`../src/styles/theme-${theme}.css`, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /^html\[data-theme-visual="[^"]+"\] button(?:[:\s,{])/m);
  }
});
