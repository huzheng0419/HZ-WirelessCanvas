import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const canvasSource = fs.readFileSync(path.join(root, 'src/components/Canvas.tsx'), 'utf8');

test('render-only help content is defined before the canvas component renders it', () => {
  const declaration = canvasSource.indexOf('const MODEL_USAGE_HELP_TEXT =');
  const usage = canvasSource.indexOf('{MODEL_USAGE_HELP_TEXT}');

  assert.ok(declaration >= 0);
  assert.ok(usage > declaration);
});

test('batch connector target is resolved before the selection-connector branch', () => {
  const callback = canvasSource.indexOf('const onConnect = useCallback');
  const targetDeclaration = canvasSource.indexOf('let tgt = curNodes.find', callback);
  const selectionBranch = canvasSource.indexOf('if (params.source === SEL_CONNECTOR_ID)', callback);

  assert.ok(callback >= 0);
  assert.ok(targetDeclaration > callback);
  assert.ok(selectionBranch > targetDeclaration);
});

test('canvas logging does not store missing or boolean success messages', () => {
  assert.doesNotMatch(canvasSource, /logBus\.success\(\s*\)/);
  assert.doesNotMatch(canvasSource, /const message = bridgeQueued\s*\r?\n\s*logBus\.success/);
});

test('damaged source backups are excluded from production type checking', () => {
  const tsconfig = fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8');

  assert.match(tsconfig, /src\/\*\*\/\*\.test\.tsx/);
  assert.match(tsconfig, /src\/\*\*\/\*\.corrupted\*/);
});
