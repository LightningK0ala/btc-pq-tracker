// Key-moment timeline cards carry the class "key" (`<li class="entry key">`).
// A rule that matches `.key` on its own, such as the old chart-legend swatch
// rule (`.key { width: 16px; height: 2px }`), squashes every key card into a
// 16px column. Every selector that names `.key` must also name `.entry`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('no CSS rule matches .key without .entry', () => {
  const css = readFileSync(new URL('../assets/style.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)]
    .flatMap((m) => m[1].split(','))
    .map((s) => s.trim())
    .filter((s) => /\.key(?![\w-])/.test(s));
  const stray = selectors.filter((s) => !/\.entry\.key(?![\w-])/.test(s));
  assert.deepEqual(stray, []);
});
