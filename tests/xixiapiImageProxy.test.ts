import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const proxySource = readFileSync(new URL('../backend/src/routes/proxy.js', import.meta.url), 'utf8');

test('GPT2 image proxy follows xixiapi generations and edits protocol', () => {
  const start = proxySource.indexOf("if (paramKind === 'gpt-size')");
  const end = proxySource.indexOf('// ===== nano-banana', start);
  assert.ok(start > 0 && end > start);
  const gptBranch = proxySource.slice(start, end);

  assert.match(gptBranch, /response_format:\s*'b64_json'/);
  assert.match(gptBranch, /const url = `\$\{upstreamBase\}\/generations`/);
  assert.match(gptBranch, /form\.append\('response_format',\s*'b64_json'\)/);
  assert.match(gptBranch, /form\.append\('image\[\]',\s*blob/);
  assert.match(gptBranch, /const url = `\$\{upstreamBase\}\/edits`/);
  assert.doesNotMatch(gptBranch, /edits\?async=true/);
  assert.doesNotMatch(gptBranch, /blank\.png/);
});
