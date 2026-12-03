import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapPromptBlankLineOffset, mapPromptEditOffset } from '../src/utils/promptText.ts';

function read(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

test('prompt editor shortcut is registered globally', () => {
  const shortcuts = read('../src/utils/keyboardShortcuts.ts');

  assert.match(shortcuts, /id:\s*'editor\.expand-prompt'/);
  assert.match(shortcuts, /label:\s*'放大编辑提示词'/);
  assert.match(shortcuts, /defaults:\s*\[\{\s*key:\s*'Enter',\s*alt:\s*true\s*\}\]/);
});

test('shared prompt editor components expose modal, template, and font controls', () => {
  const modal = read('../src/components/PromptExpandModal.tsx');
  const textarea = read('../src/components/PromptTextarea.tsx');

  assert.match(modal, /data-canvas-floating-ui="prompt-expand-editor"/);
  assert.match(modal, /PROMPT_EXPAND_FONT_SIZE_STORAGE_KEY/);
  assert.match(modal, /PROMPT_EXPAND_MIN_FONT_SIZE = 12/);
  assert.match(modal, /PROMPT_EXPAND_MAX_FONT_SIZE = 28/);
  assert.match(modal, /adjustFontSize/);
  assert.match(modal, /<Minus size=\{12\}/);
  assert.match(modal, /<Plus size=\{12\}/);
  assert.match(modal, /aria-label="缩小字号"/);
  assert.match(modal, /aria-label="放大字号"/);
  assert.match(modal, /data-prompt-expand-font-target/);
  assert.match(modal, /font-size:\s*\$\{fontSize\}px !important/);
  assert.match(modal, /Ctrl\+Enter 完成/);
  assert.match(modal, /Esc 关闭/);
  assert.match(modal, /editorKind\?:\s*PromptExpandEditorKind/);
  assert.match(modal, /格式化 JSON/);
  assert.match(modal, /校验 JSON/);
  assert.match(modal, /整理列表/);

  assert.match(textarea, /PromptExpandModal/);
  assert.match(textarea, /PromptTemplateLibraryModal/);
  assert.match(textarea, /data-prompt-expand-trigger/);
  assert.match(textarea, /matchesAnyShortcut\(expandCombos,\s*event\.nativeEvent\)/);
  assert.match(textarea, /shortcuts\['editor\.expand-prompt'\]/);
  assert.match(textarea, /editorKind=\{editorKind\}/);
  assert.match(textarea, /composingRef/);
  assert.match(textarea, /isImeCompositionInput/);
  assert.match(textarea, /onBeforeInput=\{handleBeforeInput\}/);
  assert.match(textarea, /onCompositionEnd=\{handleCompositionEnd\}/);
});

test('mention prompt input keeps media mentions in expanded editor', () => {
  const mention = read('../src/components/nodes/MentionPromptInput.tsx');

  assert.match(mention, /title\?:\s*string/);
  assert.match(mention, /expandable\?:\s*boolean/);
  assert.match(mention, /PromptExpandModal/);
  assert.match(mention, /PromptTemplateLibraryModal/);
  assert.match(mention, /data-prompt-expand-trigger/);
  assert.match(mention, /data-prompt-expand-font-target/);
  assert.match(mention, /matchesAnyShortcut\(expandShortcuts,\s*e\.nativeEvent\)/);
  assert.match(mention, /isImeCompositionInput/);
  assert.match(mention, /onBeforeInput=\{\(event\) =>/);
  assert.match(mention, /if \(isImeCompositionInput\(event\.nativeEvent\)\) composingRef\.current = true/);
  assert.match(mention, /document.activeElement === el && \(shouldSyncDom \|\| pendingCaretRef.current !== null\)/);
  assert.match(mention, /focused && shouldSyncDom[\s\S]*?mapPromptEditOffset/);
  assert.match(mention, /editorStateRef/);
  assert.match(mention, /openFromCaret = \(text: string, caret: number, currentMentions: MediaMention\[\] = editorStateRef\.current\.mentions\)/);
  assert.match(mention, /readRichEditor\(el, editorStateRef\.current\.mentions\)/);
  assert.match(mention, /hasClipboardMediaFile\(e\.clipboardData\)/);
  assert.match(mention, /hasClipboardImageHtml\(e\.clipboardData\)/);
  assert.match(mention, /readClipboardPlainText\(e\.clipboardData\)/);
  assert.match(mention, /insertPlainTextAtSelection\(localRef\.current, text\)/);
  assert.doesNotMatch(mention, /execCommand\('insertText'/);
  assert.match(mention, /zIndex:\s*expandable \? 10050 : 10120/);
  assert.match(mention, /height:\s*expandable \? style\?\.height : '100%'/);
  assert.match(mention, /minHeight:\s*expandable \? \(style\?\.minHeight \?\? 56\) : '100%'/);
  assert.match(mention, /'display:inline-block'/);
  assert.match(mention, /'width:24px'/);
  assert.match(mention, /'height:24px'/);
  assert.match(mention, /'vertical-align:middle'/);
  assert.match(mention, /const content = document\.createElement\('span'\)/);
  assert.match(mention, /span\.replaceChildren\(content\)/);
  assert.match(mention, /expandable=\{false\}/);
  assert.match(mention, /setExpandedDraft\(sanitized\)/);
});

test('prompt editors normalize saved text and keep the active typing draft intact', () => {
  const promptText = read('../src/utils/promptText.ts');
  const modal = read('../src/components/PromptExpandModal.tsx');
  const textarea = read('../src/components/PromptTextarea.tsx');
  const mention = read('../src/components/nodes/MentionPromptInput.tsx');

  assert.match(promptText, /removePromptBlankLines/);
  assert.match(promptText, /\.filter\(\(line\) => line\.trim\(\)\.length > 0\)/);
  assert.match(promptText, /removePromptBlankLinesWithRanges/);
  assert.match(promptText, /mapPromptBlankLineOffset/);

  assert.match(modal, /removePromptBlankLines\(nextValue\)/);
  assert.match(textarea, /removePromptBlankLines\(nextValue\)/);
  assert.match(textarea, /removePromptBlankLines\(value \|\| ''\)/);
  assert.match(textarea, /setLocalValue\(keepDraft \? nextValue : sanitizedValue\)/);
  assert.match(modal, /setEditingText\(keepDraft \? nextValue : null\)/);
  assert.match(mention, /editorDomMatchesValue\(keepTypedWhitespace \? normalized : current, value/);
  assert.match(mention, /sanitizeMentionPrompt/);
  assert.match(mention, /removePromptBlankLinesWithRanges\(value, mentions\)/);
  assert.match(mention, /mapPromptBlankLineOffset\(nextValue, caret\)/);
  assert.match(mention, /removePromptBlankLines\(readClipboardPlainText\(e\.clipboardData\)\)/);
});

test('queued local typing suppresses only an unchanged prop, and a newer prompt is applied after composition', () => {
  const mention = read('../src/components/nodes/MentionPromptInput.tsx');
  const sync = mention.slice(mention.indexOf('const propChanged ='), mention.indexOf('const mentionAtEnd ='));
  assert.match(sync, /if \(focused && !propChanged && pendingLocalValue !== null/);
  assert.match(sync, /lastAppliedValueRef.current = value/);
  assert.match(sync, /lastLocalInputValueRef.current = null/);
  const composing = mention.slice(mention.indexOf('onCompositionEnd={() =>'), mention.indexOf('onFocus={() =>'));
  assert.match(composing, /if \(latestValueRef.current !== lastAppliedValueRef.current\) \{\s*setCompositionSync/);
  assert.match(composing, /setCompositionSync[\s\S]*?return;\s*\}\s*handleEditorInput\(\)/);
});

test('prompt caret returns to the previous line when a line becomes empty', () => {
  assert.equal(mapPromptBlankLineOffset('first\n\nlast', 6), 5);
  assert.equal(mapPromptBlankLineOffset('first\n', 6), 5);
  assert.equal(mapPromptBlankLineOffset('\nlast', 0), 0);
});

test('a refreshed prompt maps the caret around inserted and removed text', () => {
  assert.equal(mapPromptEditOffset('甲\n光线\n尾', '新增\n甲\n光线\n尾', 3), 6);
  assert.equal(mapPromptEditOffset('甲\n光线\n尾', '甲\n尾', 5), 2);
  assert.equal(mapPromptEditOffset('甲\n光线\n尾', '甲\n光线\n结尾', 1), 1);
});

test('canvas paste lets media files create upload nodes even from prompt editors', () => {
  const canvas = read('../src/components/Canvas.tsx');
  const pasteBlock = canvas.slice(
    canvas.indexOf('const onPaste = (e: ClipboardEvent) => {'),
    canvas.indexOf("window.addEventListener('paste', onPaste, true);"),
  );

  assert.match(pasteBlock, /const files = collectCanvasMediaFiles\(e\.clipboardData\)/);
  assert.match(pasteBlock, /hasClipboardMediaHint\(e\.clipboardData\)/);
  assert.match(pasteBlock, /readSystemClipboardImageFile\(\)\.then/);
  assert.match(pasteBlock, /if \(isTextEditingTarget\(pasteTarget\)\) return/);
  assert.ok(
    pasteBlock.indexOf('const files = collectCanvasMediaFiles') < pasteBlock.indexOf('isTextEditingTarget(pasteTarget)'),
    'media files are collected before text-editing targets are ignored',
  );
});

test('canvas Ctrl+V does not block the system paste event before media can be read', () => {
  const canvas = read('../src/components/Canvas.tsx');
  const keyBlock = canvas.slice(
    canvas.indexOf("} else if (matchesAnyShortcut(shortcuts['canvas.paste'], e)) {"),
    canvas.indexOf("} else if (matchesAnyShortcut(shortcuts['canvas.duplicate'], e)) {"),
  );

  assert.match(keyBlock, /internalPasteTimerRef\.current = window\.setTimeout/);
  assert.doesNotMatch(keyBlock, /e\.preventDefault\(\)/);
});

test('electron exposes system clipboard image fallback for canvas paste', () => {
  const preload = read('../electron/preload.cjs');
  const main = read('../electron/main.cjs');
  const types = read('../src/vite-env.d.ts');
  const canvas = read('../src/components/Canvas.tsx');

  assert.match(preload, /clipboard:\s*\{\s*readImage:\s*\(\) => ipcRenderer\.invoke\('t8pc:clipboard:read-image'\)/);
  assert.match(main, /ipcMain\.handle\('t8pc:clipboard:read-image'/);
  assert.match(main, /clipboard\.readImage\(\)/);
  assert.match(main, /image\.toPNG\(\)/);
  assert.match(types, /clipboard\?:\s*\{\s*readImage:/);
  assert.match(canvas, /function readSystemClipboardImageFile/);
  assert.match(canvas, /window\.t8pc\?\.clipboard/);
});

test('core generation nodes use expanded prompt editing', () => {
  const image = read('../src/components/nodes/ImageNode.tsx');
  const video = read('../src/components/nodes/VideoNode.tsx');
  const seedance = read('../src/components/nodes/SeedanceNode.tsx');
  const audio = read('../src/components/nodes/AudioNode.tsx');
  const llm = read('../src/components/nodes/LLMNode.tsx');
  const panorama = read('../src/components/nodes/Panorama3DNode.tsx');

  assert.match(image, /import PromptTextarea from '\.\.\/PromptTextarea'/);
  assert.match(image, /MentionPromptInput/);
  assert.match(image, /title="图像 Prompt"/);
  assert.match(image, /title="ComfyUI 正向 Prompt"/);
  assert.match(image, /title="ComfyUI 负向 Prompt"/);
  assert.match(image, /title="图像扩展模型 System Prompt"/);

  assert.match(video, /MentionPromptInput/);
  assert.match(video, /title="视频 Prompt"/);
  assert.match(seedance, /MentionPromptInput/);
  assert.match(seedance, /title=\{`\$\{nodeLabel\} Prompt`\}/);
  assert.match(audio, /MentionPromptInput/);
  assert.match(audio, /title="音频歌词 \/ 提示词"/);
  assert.match(llm, /PromptTextarea/);
  assert.match(llm, /MentionPromptInput/);
  assert.match(llm, /title="LLM 系统提示词"/);
  assert.match(llm, /title="LLM 用户输入"/);
  assert.match(panorama, /PromptTextarea/);
  assert.match(panorama, /title="3D 全景提示词"/);
});

test('dynamic RH text parameters use expanded prompt editing', () => {
  const runningHub = read('../src/components/nodes/RunningHubNode.tsx');
  const rhTools = read('../src/components/nodes/RHToolsNode.tsx');

  assert.match(runningHub, /import PromptTextarea from '\.\.\/PromptTextarea'/);
  assert.match(runningHub, /MentionPromptInput/);
  assert.match(runningHub, /title=\{`RunningHub 参数 · \$\{it\.fieldName \|\| '文本'\} #\$\{it\.nodeId \|\| ''\}`\}/);
  assert.match(runningHub, /<PromptTextarea[\s\S]*readOnly/);

  assert.match(rhTools, /import PromptTextarea from '\.\.\/PromptTextarea'/);
  assert.match(rhTools, /MentionPromptInput/);
  assert.match(rhTools, /title=\{`RH 工具箱参数 · \$\{it\.fieldName \|\| '文本'\} #\$\{it\.nodeId \|\| ''\}`\}/);
  assert.match(rhTools, /<PromptTextarea[\s\S]*readOnly/);
});

test('configuration JSON and list editors reuse expanded prompt editing', () => {
  const apiSettings = read('../src/components/ApiSettings.tsx');
  const rhMaker = read('../src/components/nodes/RHToolboxMakerNode.tsx');
  const rhEditor = read('../src/components/nodes/RHToolEditorModal.tsx');

  assert.match(apiSettings, /import PromptTextarea from '\.\/PromptTextarea'/);
  assert.match(apiSettings, /title="ComfyUI Workflow JSON"/);
  assert.match(apiSettings, /title="ComfyUI fields JSON"/);
  assert.match(apiSettings, /editorKind="json"/);
  assert.match(apiSettings, /editorKind="lines"/);
  assert.match(apiSettings, /title=\{`\$\{provider\.label \|\| protocolLabel\} 图像模型`\}/);

  assert.match(rhMaker, /title="RH 工具说明"/);
  assert.match(rhMaker, /title="RH 工具 manifest JSON"/);
  assert.match(rhMaker, /readOnly/);

  assert.match(rhEditor, /title="RH 超市应用简介"/);
});

test('expanded prompts save during editing and restore their opening snapshot only on cancel', () => {
  const plain = read('../src/components/PromptTextarea.tsx');
  const rich = read('../src/components/nodes/MentionPromptInput.tsx');
  const modal = read('../src/components/PromptExpandModal.tsx');

  assert.match(plain, /saveExpandedOnEdit = editorKind === 'text'/);
  assert.match(plain, /if \(saveExpandedOnEdit\) commitValue\(next, false\)/);
  assert.match(plain, /if \(cancel\) commitValue\(original.text, false\)/);
  assert.match(plain, /onClose=\{\(\) => finishExpanded\(!saveExpandedOnEdit\)\}/);
  const richDraft = rich.slice(rich.indexOf('const updateExpandedDraft ='), rich.indexOf('const openExpanded ='));
  assert.match(richDraft, /onChange\(sanitized.text, sanitized.mentions\)/);
  assert.match(rich, /if \(cancel\) \{[\s\S]*?onChange\(original.text, original.mentions\)/);
  assert.match(modal, /event.target === event.currentTarget\) onClose\(\)/);
  assert.match(modal, /onClick=\{onCancel\}>\s*取消/);
  assert.ok(rich.includes('onChange(snapshot.text, snapshot.mentions)'));
  assert.ok(plain.includes('commitValue(snapshot.text, false)'));
});
