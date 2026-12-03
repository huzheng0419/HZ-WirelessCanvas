import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transpileModule } from 'typescript';

test('image prompt panel width and positioning agree and toolbar can wrap on narrow screens', () => {
  const source = readFileSync(new URL('../src/components/nodes/ImageV4Node.tsx', import.meta.url), 'utf8');
  assert.match(source, /const panelWidth = Math.min\(840, window.innerWidth - 16\)/);
  assert.match(source, /t8-image-v4-editor-pop[^\n]*w-\[840px\] max-w-\[calc\(100vw-16px\)\]/);
  assert.match(source, /flex min-w-0 flex-wrap items-start[^\n]+data-image-reference-strip/);
  assert.match(source, /maxHeight: `max\(0px, calc\(100dvh - \$\{editorPosition.top \+ 8\}px\)\)`/);
  assert.match(source, /mt-4 flex min-w-0 flex-wrap items-center gap-2 overflow-visible/);
  assert.match(source, /flex min-w-0 max-w-full flex-none flex-wrap items-center gap-1.5/);
  assert.match(source, /onClick=\{runCurrentMode\}[\s\S]*?h-10 w-10 shrink-0/);
});

test('image prompt stays below its node and pans the viewport only when opening or resizing needs space', () => {
  const source = readFileSync(new URL('../src/components/nodes/ImageV4Node.tsx', import.meta.url), 'utf8');
  const tracking = source.slice(source.indexOf('const trackPosition ='), source.indexOf('const revealPrompt ='));
  assert.match(tracking, /top = Math.max\(8, rect.bottom \+ 12\)/);
  assert.doesNotMatch(tracking, /rect.top|setViewport\(/);
  const reveal = source.slice(source.indexOf('const revealPrompt ='), source.indexOf('const markPromptInteraction ='));
  assert.match(reveal, /if \(overflow <= 0\) return/);
  assert.match(reveal, /setViewport\(\{ \.\.\.viewport, y: viewport.y - overflow \}/);
  assert.match(source, /overflowY: editorPosition.scrollable \? 'auto'/);
});

test('outside left/right presses dismiss the prompt while its portal interactions stay open', () => {
  const source = readFileSync(new URL('../src/hooks/useDismissPromptOutside.ts', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('const onOutsidePress ='), source.indexOf("window.addEventListener('pointerdown', onOutsidePress"));
  const code = transpileModule(handler, { compilerOptions: {} }).outputText;
  for (const [type, button] of [['pointerdown', 0], ['pointerdown', 1], ['pointerdown', 2], ['contextmenu', 2]] as const) {
    for (const location of ['outside', 'node', 'other-prompt', 'backdrop', 'prompt', 'native-select', 'camera-dialog', 'resource-dialog', 'prompt-portal']) {
      class Target {
        matches() { return location === 'backdrop'; }
        closest(selector: string) {
          if (selector === '[data-prompt-owner]' && ['prompt', 'native-select', 'camera-dialog', 'resource-dialog', 'other-prompt', 'backdrop'].includes(location)) return this;
          return null;
        }
        getAttribute() { return location === 'other-prompt' ? 'other-node' : 'active-node'; }
      }
      const event = { type, button, target: new Target() };
      const events = new WeakSet();
      const deferred: Array<() => void> = [];
      let dismissed = false;
      runInNewContext(`let closeTimer; ${code}; onOutsidePress(event);`, {
        event, Element: Target, nodeId: 'active-node',
        window: { clearTimeout: () => {}, setTimeout: (callback: () => void) => deferred.push(callback) },
        interactions: { current: events },
        dismiss: { current: () => { dismissed = true; } },
      });
      if (['prompt-portal', 'backdrop'].includes(location)) events.add(event);
      deferred.forEach((callback) => callback());
      const outside = button !== 1 && ['outside', 'node', 'other-prompt', 'backdrop'].includes(location);
      assert.equal(dismissed, outside, `${type}/${button}/${location}`);
    }
  }
  for (const type of ['pointerdown', 'contextmenu']) {
    assert.ok(source.includes(`window.addEventListener('${type}', onOutsidePress, true)`));
    assert.ok(source.includes(`window.removeEventListener('${type}', onOutsidePress, true)`));
  }
});

test('image and video floating prompts reopen on a node left press and stay closed on context-menu selection', () => {
  for (const node of ['ImageV4Node', 'SeedanceNode']) {
    const source = readFileSync(new URL(`../src/components/nodes/${node}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /useDismissPromptOutside\(id, showPromptEditor/);
    assert.match(source, /data-prompt-owner=\{id\}/);
    assert.match(source, /onPointerDownCapture=\{markPromptInteraction\}/);
    assert.match(source, /onContextMenuCapture=\{markPromptInteraction\}/);
    assert.match(source, /shouldSuppressPromptForContextMenu\(id\)/);
    assert.match(source, /event.button !== 0[\s\S]*?clearPromptContextMenuSelection\(id\);[\s\S]*?setEditorDismissed\(false\)/);
  }
  const canvas = readFileSync(new URL('../src/components/Canvas.tsx', import.meta.url), 'utf8');
  assert.match(canvas, /markPromptContextMenuSelection\(nodeId\);[\s\S]*?selected: n.id === nodeId/);
});
