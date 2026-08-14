import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  ArrowUp,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  PenLine,
  Settings,
  Sparkles,
  Type,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { PORT_COLOR } from '../../config/portTypes';
import { generateLlm, type LlmMessage } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { clearBoxSelectionEditorSuppression, shouldSuppressEditorForBoxSelection } from '../../utils/selectionIntent';
import PromptTextarea from '../PromptTextarea';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials } from './useUpstreamMaterials';
import { useApiKeysStore } from '../../stores/apiKeys';
import { buildLlmModelOptions } from '../../utils/llmModels';

const CARD_W = 365;
const CARD_H = 272;
const PANEL_W = 512;
const MAX_DOC_BYTES = 1024 * 1024;
const MAX_TEXT_CHARS = 50000;
const ACCEPT_DOCS = [
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.srt',
  '.vtt',
  '.log',
  '.xml',
  '.html',
  '.htm',
  '.docx',
].join(',');

const DEFAULT_MODEL_CODE = 'gemini-3.5-flash';
const DEFAULT_MODEL_LABEL = '全能语言模型V3.5';

const BUILTIN_TEXT_MODEL_OPTIONS = [
  { code: DEFAULT_MODEL_CODE, label: DEFAULT_MODEL_LABEL, description: '全能语言模型V3.5系列超强模型', icon: 'spark', input: 0.0108, output: 0.0648 },
  { code: 'all-language-5.5', label: '全能语言模型-5.5', description: '高质量通用语言模型', icon: 'openai', input: 0.018, output: 0.092 },
  { code: 'all-language-5.5-pro', label: '全能语言模型-5.5 Pro', description: '复杂推理与长文本任务', icon: 'openai', input: 0.036, output: 0.18 },
  { code: 'bytedance-seed-2.0-pro', label: 'Bytedance-Seed-2.0 Pro', description: '字节 Seed 系列模型', icon: 'bars', input: 0.012, output: 0.06 },
  { code: 'qwen-3.7-max', label: 'Qwen-3.7 Max', description: '通义千问高性能模型', icon: 'qwen', input: 0.014, output: 0.07 },
  { code: 'qwen-3.7-plus', label: 'Qwen-3.7 Plus', description: '通义千问均衡模型', icon: 'qwen', input: 0.008, output: 0.04 },
  { code: 'all-language-4.8', label: '全能语言模型-4.8', description: '低成本通用模型', icon: 'sun', input: 0.006, output: 0.03 },
  { code: 'all-language-g3', label: '全能语言模型G3', description: '快速响应模型', icon: 'spark', input: 0.004, output: 0.02 },
];


function trimDocText(input: string) {
  return input.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, MAX_TEXT_CHARS);
}

function htmlToText(input: string) {
  const doc = new DOMParser().parseFromString(input, 'text/html');
  doc.querySelectorAll('script,style,noscript,img,video,audio,source,picture,svg,canvas').forEach((el) => el.remove());
  return trimDocText(doc.body?.innerText || doc.documentElement?.textContent || '');
}

async function readTextFile(file: File) {
  if (file.size > MAX_DOC_BYTES) throw new Error('Text files cannot exceed 1MB');
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) throw new Error('docx parsing is not available. Please upload txt/md/html/json text files.');
  const raw = await file.text();
  if (/\.(html?|xml)$/i.test(name)) return htmlToText(raw);
  return trimDocText(raw);
}

const quickActions = [
  { key: 'write', label: '自己编写内容', icon: PenLine },
  { key: 'upload', label: '上传文档解析文本', icon: Upload },
  { key: 'video', label: '文字生成视频', icon: Video },
  { key: 'describe', label: '图片反推提示词', icon: ImageIcon },
] as const;

function stopCanvasEvent(event: { stopPropagation: () => void }) {
  event.stopPropagation();
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function setNumber(update: (patch: Record<string, any>) => void, key: string, value: string, min: number, max: number, fallback: number) {
  const next = Number(value);
  update({ [key]: Number.isFinite(next) ? clamp(next, min, max) : fallback });
}

const TextNodeV2 = ({ id, data, selected }: NodeProps) => {
  const d = (data || {}) as any;
  const update = useUpdateNodeData(id);
  const upstream = useUpstreamMaterials(id);
  const { addNodes, addEdges, getNode } = useReactFlow();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [editing, setEditing] = useState(Boolean(d.editing));
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [editorPosition, setEditorPosition] = useState<{ left: number; top: number } | null>(null);
  const [editorActivationTick, setEditorActivationTick] = useState(0);
  const [userPromptDraft, setUserPromptDraft] = useState(String(d.userPrompt || ''));
  const initialTitle = String(d.label || '').trim();
  const nodeTitle = initialTitle && initialTitle !== '文本节点V2' ? initialTitle : 'Text';
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(nodeTitle);

  const status = String(d.status || 'idle');
  const isRunning = status === 'running';
  const userPrompt = String(d.userPrompt || '');
  const modelCode = String(d.model || DEFAULT_MODEL_CODE);
  const apiSettings = useApiKeysStore((s) => s.settings);
  const modelOptions = useMemo(() => {
    const custom = buildLlmModelOptions(apiSettings, 'llm', { includeImageOutput: false, includeAdvanced: false })
      .map((item) => ({
        code: item.id,
        label: item.label,
        description: item.source === 'settings' ? 'API 设置中配置的聊天模型' : '内置兜底聊天模型',
        icon: 'spark',
        input: 0,
        output: 0,
        custom: item.source === 'settings',
      }));
    const seen = new Set(custom.map((item) => item.code));
    for (const item of BUILTIN_TEXT_MODEL_OPTIONS) {
      if (seen.has(item.code)) continue;
      seen.add(item.code);
      custom.push({ ...item, custom: false });
    }
    return custom.some((item) => item.code === modelCode)
      ? custom
      : [{ code: modelCode, label: modelCode, description: '当前画布保存的模型', icon: 'spark', input: 0, output: 0, custom: true }, ...custom];
  }, [apiSettings, modelCode]);
  const selectedModel = modelOptions.find((item) => item.code === modelCode) || modelOptions[0];
  const temperature = Number.isFinite(Number(d.temperature)) ? Number(d.temperature) : 0.7;
  const maxTokens = Number.isFinite(Number(d.maxTokens)) ? Number(d.maxTokens) : 4096;
  const topP = Number.isFinite(Number(d.topP)) ? Number(d.topP) : undefined;
  const presencePenalty = Number.isFinite(Number(d.presencePenalty)) ? Number(d.presencePenalty) : undefined;
  const frequencyPenalty = Number.isFinite(Number(d.frequencyPenalty)) ? Number(d.frequencyPenalty) : undefined;
  const repetitionPenalty = Number.isFinite(Number(d.repetitionPenalty)) ? Number(d.repetitionPenalty) : undefined;
  const topK = Number.isFinite(Number(d.topK)) ? Number(d.topK) : undefined;

  useEffect(() => {
    setUserPromptDraft(String(d.userPrompt || '')); 
  }, [d.userPrompt]);
  const outputText = String(d.outputText || d.reply || '');
  const contentText = String(d.text || d.prompt || outputText || '');
  const hasContent = Boolean(contentText.trim());
  const upstreamText = useMemo(() => upstream.texts.map((m) => m.url).filter(Boolean).join('\n\n'), [upstream.texts]);
  const upstreamImages = upstream.images.map((m) => m.url).filter(Boolean);
  const upstreamVideos = upstream.videos.map((m) => m.url).filter(Boolean);
  const upstreamCount = upstream.texts.length + upstreamImages.length + upstreamVideos.length + upstream.audios.length;

  const patchText = useCallback(
    (value: string) => {
      update({ text: value, prompt: value, outputText: value, reply: value, editing: true });
    },
    [update],
  );

  const saveTitle = () => {
    const nextTitle = titleDraft.trim() || 'Text';
    setTitleDraft(nextTitle);
    setTitleEditing(false);
    update({ label: nextTitle });
  };

  const cancelRun = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    update({ status: 'idle', progress: '', error: '' });
  }, [update]);

  const run = useCallback(
    async (overridePrompt?: string) => {
      if (isRunning) return;
      const prompt = String(overridePrompt ?? userPromptDraft ?? userPrompt).trim();
      const baseText = [upstreamText, contentText].filter((x) => x.trim()).join('\n\n').trim();
      const instruction = prompt || baseText;
      if (!instruction && upstreamImages.length === 0 && upstreamVideos.length === 0) {
        const msg = '\u8bf7\u8f93\u5165\u5185\u5bb9\uff0c\u6216\u8fde\u63a5\u4e0a\u6e38\u6587\u672c/\u56fe\u7247/\u89c6\u9891';
        setError(msg);
        update({ error: msg });
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setError('');
      update({ status: 'running', progress: '\u6b63\u5728\u751f\u6210...', error: '', userPrompt: prompt, model: modelCode, temperature, maxTokens });

      try {
        const messages: LlmMessage[] = [];
        if (baseText && prompt && baseText !== prompt) messages.push({ role: 'system', content: `上游文本/当前内容：\n${baseText}` });
        messages.push({ role: 'user', content: instruction });
        const { content } = await generateLlm({
          model: modelCode,
          messages,
          temperature,
          max_tokens: maxTokens,
          top_p: topP,
          presence_penalty: presencePenalty,
          frequency_penalty: frequencyPenalty,
          repetition_penalty: repetitionPenalty,
          top_k: topK,
        });
        if (controller.signal.aborted) return;
        const replyText = String(content || '').trim();
        if (!replyText) throw new Error('\u6a21\u578b\u8fd4\u56de\u4e3a\u7a7a');
        update({
          status: 'done',
          progress: '',
          error: '',
          text: replyText,
          prompt: replyText,
          outputText: replyText,
          reply: replyText,
          userPrompt: prompt,
          model: modelCode,
          temperature,
          maxTokens,
          editing: true,
        });
        setEditing(true);
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        const msg = e?.message || '\u751f\u6210\u5931\u8d25';
        setError(msg);
        update({ status: 'idle', progress: '', error: msg });
        throw e;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [contentText, frequencyPenalty, isRunning, maxTokens, modelCode, presencePenalty, repetitionPenalty, temperature, topK, topP, update, upstreamText, userPrompt, userPromptDraft, upstreamImages.length, upstreamVideos.length],
  );

  useRunTrigger(id, async () => {
    await run();
  }, 'llm');

  const onFileChange = async (file: File | undefined) => {
    if (!file) return;
    try {
      setError('');
      const text = await readTextFile(file);
      patchText(text);
      setEditing(true);
      update({ fileName: file.name });
    } catch (e: any) {
      const msg = e?.message || '文档解析失败';
      setError(msg);
      update({ error: msg });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const createVideoNode = () => {
    const prompt = (contentText || userPrompt || upstreamText).trim();
    if (!prompt) {
      setError('请先输入文本，或连接上游文本');
      return;
    }
    const current = getNode(id);
    const newId = `video-from-text-v2-${Date.now()}`;
    const node: Node = {
      id: newId,
      type: 'video',
      position: {
        x: (current?.position.x || 0) + 360,
        y: current?.position.y || 0,
      },
      data: { prompt },
    };
    const edge: Edge = {
      id: `e-${id}-${newId}`,
      source: id,
      target: newId,
    };
    addNodes(node);
    addEdges(edge);
  };

  const onQuickAction = (key: (typeof quickActions)[number]['key']) => {
    if (key === 'write') {
      setEditing(true);
      update({ editing: true });
    } else if (key === 'upload') {
      fileInputRef.current?.click();
    } else if (key === 'video') {
      createVideoNode();
    } else if (key === 'describe') {
      if (upstreamImages.length === 0) {
        setError('请先连接上游图片');
        return;
      }
      const prompt = 'Describe this image as a detailed generation prompt, including subject, environment, composition, camera, lighting, style, and quality keywords.';
      update({ userPrompt: prompt });
      void run(prompt);
    }
  };

  const handleColor = PORT_COLOR.text;

  useEffect(() => {
    if (!selected || typeof window === 'undefined') {
      setEditorPosition(null);
      return undefined;
    }
    if (shouldSuppressEditorForBoxSelection()) {
      setEditorPosition(null);
      return undefined;
    }
    let frame = 0;
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        const left = clamp(rect.left + rect.width / 2 - PANEL_W / 2, 8, window.innerWidth - PANEL_W - 8);
        const top = rect.bottom + 12;
        setEditorPosition((current) => (
          current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
            ? current
            : { left, top }
        ));
      }
      frame = window.requestAnimationFrame(updatePosition);
    };
    updatePosition();
    return () => window.cancelAnimationFrame(frame);
  }, [selected, editorActivationTick]);

  return (
    <div
      ref={rootRef}
      data-text-v2-node="true"
      className="relative overflow-visible"
      style={{ width: CARD_W }}
      onPointerDown={() => {
        clearBoxSelectionEditorSuppression();
        setEditorActivationTick((value) => value + 1);
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!border-0"
        style={{ background: handleColor, width: 10, height: 10, left: -5, top: CARD_H / 2 }}
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!border-0"
        style={{ background: handleColor, width: 10, height: 10, left: CARD_W - 5, right: 'auto', top: CARD_H / 2 }}
      />

      <div style={{ width: CARD_W }}>
        <div className="nodrag nopan absolute -top-7 left-1 z-20 flex h-5 max-w-[260px] items-center gap-2 text-[13px] font-semibold text-white/72">
          <Type size={13} className="shrink-0 text-white/58" />
          {titleEditing ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={saveTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveTitle();
                if (event.key === 'Escape') {
                  setTitleDraft(nodeTitle);
                  setTitleEditing(false);
                }
              }}
              onPointerDown={stopCanvasEvent}
              onMouseDown={stopCanvasEvent}
              className="h-5 w-[160px] rounded bg-black/70 px-1.5 text-[13px] text-white outline-none ring-1 ring-white/20"
            />
          ) : (
            <button
              type="button"
              onDoubleClick={(event) => {
                event.stopPropagation();
                setTitleDraft(nodeTitle);
                setTitleEditing(true);
              }}
              onPointerDown={stopCanvasEvent}
              onMouseDown={stopCanvasEvent}
              className="truncate text-left text-white/72 hover:text-white"
              title="双击编辑标题"
            >
              {nodeTitle}
            </button>
          )}
        </div>

        <div
          className="overflow-hidden rounded-xl border border-transparent transition-all"
          style={{
            width: CARD_W,
            height: CARD_H,
            background: '#1f1f20',
            boxShadow: '0 18px 48px rgba(0,0,0,.28)',
          }}
        >
          <div className="px-8 py-11">
            {hasContent || editing ? (
              <PromptTextarea
                value={contentText}
                onValueChange={patchText}
                title="文本V2 · 放大编辑"
                placeholder="自己编写内容"
                promptTemplateKind="image"
                containerClassName="relative h-[180px]"
                className="nodrag nopan nowheel h-full w-full resize-none bg-transparent text-[13px] leading-6 text-white outline-none placeholder:text-white/32"
                onPointerDown={stopCanvasEvent}
                onMouseDown={stopCanvasEvent}
              />
            ) : (
              <div className="pt-2">
                <div className="mb-6 text-[12px] text-white/32">尝试：</div>
                <div className="space-y-5">
                  {quickActions.map((action) => {
                    const Icon = action.icon;
                    return (
                      <button
                        key={action.key}
                        type="button"
                        onClick={() => onQuickAction(action.key)}
                        onPointerDown={stopCanvasEvent}
                        onMouseDown={stopCanvasEvent}
                        className="nodrag nopan flex w-full items-center gap-4 text-left text-[13px] font-semibold text-white/52 transition hover:text-white"
                      >
                        <Icon size={14} />
                        <span>{action.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {selected && editorPosition && typeof document !== 'undefined' && createPortal(
        <div
          data-canvas-floating-ui="text-v2-editor"
          className="t8-image-v4-editor-pop nodrag nopan nowheel fixed z-[10020] w-[512px] rounded-lg border border-white/12 bg-[#1d1f23] shadow-xl shadow-black/40"
          style={{ left: editorPosition.left, top: editorPosition.top }}
          onPointerDown={stopCanvasEvent}
          onMouseDown={stopCanvasEvent}
          onWheel={stopCanvasEvent}
        >
          <PromptTextarea
            value={userPromptDraft}
            onValueChange={(value) => {
              setUserPromptDraft(value);
              update({ userPrompt: value });
            }}
            title="文本V2 · 放大编辑"
            placeholder="Describe the content you want to generate. Enter to run, Shift+Enter for a new line."
            promptTemplateKind="image"
            containerClassName="relative border-b border-white/10"
            className="nodrag nopan nowheel h-[72px] w-full resize-none bg-transparent px-3 py-2 pr-20 text-[12px] leading-5 text-white outline-none placeholder:text-white/42"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void run(userPromptDraft);
              }
            }}
            onPointerDown={stopCanvasEvent}
            onMouseDown={stopCanvasEvent}
          />
          <div className="flex items-center gap-2 px-3 py-2">
            <button
              type="button"
              className="nodrag nopan flex min-w-0 flex-1 items-center gap-1 text-[12px] font-medium text-white"
              onClick={() => { setModelOpen((v) => !v); setSettingsOpen(false); setPricingOpen(false); }}
              onPointerDown={stopCanvasEvent}
              onMouseDown={stopCanvasEvent}
            >
              <Sparkles size={14} className="shrink-0 text-white" />
              <span className="truncate">{selectedModel.label}</span>
              <ChevronDown size={13} className="shrink-0" />
            </button>
            <button
              type="button"
              className={`nodrag nopan grid h-7 w-7 place-items-center rounded-md ${settingsOpen ? 'bg-teal-400/16 text-teal-300' : 'text-white/58 hover:bg-white/8 hover:text-white'}`}
              onClick={() => { setSettingsOpen((v) => !v); setModelOpen(false); setPricingOpen(false); }}
              onPointerDown={stopCanvasEvent}
              onMouseDown={stopCanvasEvent}
            >
              <Settings size={15} />
            </button>
            <button
              type="button"
              className={`nodrag nopan flex items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-semibold ${pricingOpen ? 'border-amber-300/40 bg-amber-300/15 text-amber-100' : 'border-white/20 bg-white/10 text-white/86'}`}
              onClick={() => { setPricingOpen((v) => !v); setModelOpen(false); setSettingsOpen(false); }}
              onPointerDown={stopCanvasEvent}
              onMouseDown={stopCanvasEvent}
            >
              <Info size={13} />
              <span>价格</span>
            </button>
            {isRunning ? (
              <button
                type="button"
                onClick={cancelRun}
                onPointerDown={stopCanvasEvent}
                onMouseDown={stopCanvasEvent}
                className="nodrag nopan grid h-8 w-8 place-items-center rounded-full bg-white text-zinc-950 hover:bg-zinc-200"
                title="取消"
              >
                <X size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void run(userPromptDraft)}
                onPointerDown={stopCanvasEvent}
                onMouseDown={stopCanvasEvent}
                className="nodrag nopan grid h-8 w-8 place-items-center rounded-full bg-white text-zinc-950 hover:bg-zinc-200"
                title="生成"
              >
                <ArrowUp size={16} />
              </button>
            )}
          </div>

          {modelOpen && (
            <div className="border-t border-white/10 px-3 py-2">
              <div className="max-h-[230px] space-y-1 overflow-y-auto pr-1">
                {modelOptions.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    className={`nodrag nopan flex w-full items-start gap-2 rounded-md px-2 py-2 text-left transition ${item.code === modelCode ? 'bg-teal-400/16 text-white' : 'text-white/62 hover:bg-white/[.07] hover:text-white'}`}
                    onClick={() => { update({ model: item.code }); setModelOpen(false); }}
                    onPointerDown={stopCanvasEvent}
                    onMouseDown={stopCanvasEvent}
                  >
                    <Sparkles size={13} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-semibold">{item.label}</span>
                      <span className="block truncate text-[10px] text-white/42">{item.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {settingsOpen && (
            <div className="grid grid-cols-2 gap-3 border-t border-white/10 px-3 py-4">
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>温度</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setNumber(update, 'temperature', e.target.value, 0, 2, 0.7)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>最大Token</span>
                <input
                  type="number"
                  min={100}
                  max={128000}
                  step={100}
                  value={maxTokens}
                  onChange={(e) => setNumber(update, 'maxTokens', e.target.value, 100, 128000, 4096)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>top_p</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={topP ?? 1}
                  onChange={(e) => setNumber(update, 'topP', e.target.value, 0, 1, 1)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>Presence Penalty</span>
                <input
                  type="number"
                  min={-2}
                  max={2}
                  step={0.1}
                  value={presencePenalty ?? 0}
                  onChange={(e) => setNumber(update, 'presencePenalty', e.target.value, -2, 2, 0)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>Frequency Penalty</span>
                <input
                  type="number"
                  min={-2}
                  max={2}
                  step={0.1}
                  value={frequencyPenalty ?? 0}
                  onChange={(e) => setNumber(update, 'frequencyPenalty', e.target.value, -2, 2, 0)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>Repetition Penalty</span>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={repetitionPenalty ?? 1}
                  onChange={(e) => setNumber(update, 'repetitionPenalty', e.target.value, 0, 2, 1)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
              <label className="block space-y-1 text-[12px] font-semibold text-white/45">
                <span>top_k</span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  step={1}
                  value={topK ?? 0}
                  onChange={(e) => setNumber(update, 'topK', e.target.value, 0, 200, 0)}
                  className="nodrag nopan nowheel h-8 w-full rounded border border-white/10 bg-transparent px-2 text-xs text-white outline-none focus:border-teal-300/70"
                  onPointerDown={stopCanvasEvent}
                  onMouseDown={stopCanvasEvent}
                />
              </label>
            </div>
          )}

          {pricingOpen && (
            <div className="border-t border-white/10 px-3 py-3 text-[11px] text-white/60">
              <div className="rounded-md border border-white/10 bg-white/[.04] px-2 py-2">
                <div className="mb-1 font-semibold text-white/80">{selectedModel.label}</div>
                {selectedModel.custom ? (
                  <div>自定义模型价格按你的上游中转站后台计费为准。</div>
                ) : (
                  <div>输入约 ¥{selectedModel.input}/1K tokens · 输出约 ¥{selectedModel.output}/1K tokens</div>
                )}
                <div className="mt-1 text-white/38">当前调用通道：LLM API</div>
              </div>
            </div>
          )}

          {(upstreamCount > 0 || isRunning || error || d.error) && (
            <div className="space-y-1 border-t border-white/10 px-3 py-2">
              {upstreamCount > 0 && (
                <div className="flex items-center gap-2 rounded-md border border-white/10 bg-white/[.06] px-2 py-1.5 text-[11px] text-white/60">
                  <FileText size={12} />
                  <span className="truncate">上游：文本 {upstream.texts.length} / 图片 {upstreamImages.length} / 视频 {upstreamVideos.length}</span>
                </div>
              )}
              {isRunning && (
                <div className="flex items-center gap-2 rounded-md border border-teal-300/20 bg-teal-400/10 px-2 py-1.5 text-[11px] text-teal-100">
                  <Loader2 size={12} className="animate-spin" />
                  <span>{String(d.progress || '正在生成...')}</span>
                </div>
              )}
              {(error || d.error) && !isRunning && (
                <div className="flex items-center gap-2 rounded-md border border-red-400/20 bg-red-500/12 px-2 py-1.5 text-[11px] text-red-100">
                  <AlertCircle size={12} />
                  <span className="truncate">{error || String(d.error)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      , document.body)}

      {selected && (upstreamCount > 0 || isRunning || error || d.error) && (
        <div className="hidden" onPointerDown={stopCanvasEvent} onMouseDown={stopCanvasEvent}>
          {upstreamCount > 0 && (
            <div className="flex items-center gap-2 rounded-md border border-white/10 bg-white/[.06] px-2 py-1.5 text-[11px] text-white/60">
              <FileText size={12} />
              <span className="truncate">
                已连接上游：文本 {upstream.texts.length} / 图片 {upstreamImages.length} / 视频 {upstreamVideos.length}
              </span>
            </div>
          )}
          {isRunning && (
            <div className="flex items-center gap-2 rounded-md border border-teal-300/20 bg-teal-400/10 px-2 py-1.5 text-[11px] text-teal-100">
              <Loader2 size={12} className="animate-spin" />
              <span>{String(d.progress || '正在生成...')}</span>
            </div>
          )}
          {(error || d.error) && !isRunning && (
            <div className="flex items-center gap-2 rounded-md border border-red-400/20 bg-red-500/12 px-2 py-1.5 text-[11px] text-red-100">
              <AlertCircle size={12} />
              <span className="truncate">{error || String(d.error)}</span>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT_DOCS}
        className="hidden"
        onChange={(e) => void onFileChange(e.target.files?.[0])}
      />
    </div>
  );
};

export default memo(TextNodeV2);
