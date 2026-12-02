import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { AlertCircle, Bot, CheckCircle2, FileText, Loader2, Play, WandSparkles } from 'lucide-react';
import {
  buildSeedanceScriptDirectorAgentSystemPrompt,
  buildSeedanceScriptDirectorStageInstruction,
  EMBEDDED_SEEDANCE_SCRIPT_DIRECTOR_SKILL,
  SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG,
  SEEDANCE_SCRIPT_DIRECTOR_AGENT_STAGES,
  type SeedanceScriptDirectorStageId,
} from '../../agents/seedanceScriptDirectorAgent';
import { generateLlm, type LlmContentPart, type LlmMessage } from '../../services/generation';
import { useRunTrigger } from '../../hooks/useRunTrigger';
import { logBus } from '../../stores/logs';
import { taskCompletionSound } from '../../stores/taskCompletionSound';
import { useThemeStore } from '../../stores/theme';
import PromptTextarea from '../PromptTextarea';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials } from './useUpstreamMaterials';
import { createScriptBreakdownOutputNodes } from '../../utils/scriptDirectorOutput';
import { useApiKeysStore } from '../../stores/apiKeys';
import { buildLlmModelOptions } from '../../utils/llmModels';

type AgentStatus = 'idle' | 'generating' | 'success' | 'error';

const FINAL_STAGE_LABEL = '落盘到画布节点';
const LEGACY_MODEL_ALIASES: Record<string, string> = {
  'models/gemini-v4p1m-rev24-germain': 'gemini-3.1-pro-preview',
};

function normalizeAgentModel(model: unknown) {
  const value = String(model || '').trim();
  return LEGACY_MODEL_ALIASES[value] || value || SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG.defaultModel;
}

const ScriptDirectorAgentNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const { getNode, getNodes, addNodes, setNodes } = useReactFlow();
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';
  const d = data as any;
  const status: AgentStatus = d?.status || 'idle';
  const model: string = normalizeAgentModel(d?.model);
  const apiSettings = useApiKeysStore((s) => s.settings);
  const modelOptions = useMemo(() => {
    const options = buildLlmModelOptions(apiSettings, 'agent', { includeImageOutput: false, includeAdvanced: false });
    return options.some((item) => item.id === model)
      ? options
      : [{ id: model, label: model, source: 'settings' as const }, ...options];
  }, [apiSettings, model]);
  const temperature: number = typeof d?.temperature === 'number'
    ? d.temperature
    : SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG.temperature;
  const maxTokens: number = typeof d?.maxTokens === 'number'
    ? d.maxTokens
    : SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG.maxTokens;
  const localPrompt: string = d?.userPrompt ?? (d?.reply == null && typeof d?.prompt === 'string' ? d.prompt : '');
  const reply: string = typeof d?.reply === 'string' ? d.reply : '';
  const error: string = typeof d?.error === 'string' ? d.error : '';
  const currentStageLabel: string = typeof d?.agentStageLabel === 'string' ? d.agentStageLabel : '';
  const agentTrace: string[] = Array.isArray(d?.agentTrace) ? d.agentTrace : [];
  const lastOutputNodeCount: number = typeof d?.lastOutputNodeCount === 'number' ? d.lastOutputNodeCount : 0;
  const [thinkingElapsed, setThinkingElapsed] = useState(0);

  const upstreamMats = useUpstreamMaterials(id);
  const upstreamText = useMemo(
    () => upstreamMats.texts.map((item) => item.url).filter(Boolean).join('\n\n').trim(),
    [upstreamMats.texts],
  );
  const upstreamImages = useMemo(
    () => upstreamMats.images.map((item) => item.url).filter(Boolean),
    [upstreamMats.images],
  );
  const upstreamVideos = useMemo(
    () => upstreamMats.videos.map((item) => item.url).filter(Boolean),
    [upstreamMats.videos],
  );

  const src = `SeedanceScriptDirector3路${model}路#${id.slice(-4)}`;

  useEffect(() => {
    if (d?.model && d.model !== model) update({ model });
  }, [d?.model, model, update]);

  useEffect(() => {
    if (status !== 'generating') {
      setThinkingElapsed(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setThinkingElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const formatTime = (sec: number) => {
    if (sec <= 0) return '';
    if (sec < 60) return `${sec}秒`;
    return `${Math.floor(sec / 60)}分${sec % 60}秒`;
  };

  const createOutputNodes = useCallback((text: string) => {
    const result = createScriptBreakdownOutputNodes({
      sourceNodeId: id,
      replyText: text,
      getNode,
      getNodes,
      addNodes,
      setNodes,
      idPrefix: 'seedance-script-director-agent',
    });
    if (result.total === 0) {
      logBus.warn('Agent 回复中没有解析到可拆出的分镜/人设/场景/道具段落', src);
      update({ lastOutputNodeCount: 0 });
      return result;
    }
    update({ lastOutputNodeCount: result.total });
    logBus.success(
      result.updated > 0
        ? `已更新并排齐 ${result.total} 个剧本拆解输出节点`
        : `已生成 ${result.created} 个剧本拆解输出节点`,
      src,
    );
    return result;
  }, [addNodes, getNode, getNodes, id, setNodes, src, update]);

  const buildMessages = useCallback((
    stage: SeedanceScriptDirectorStageId,
    instruction: string,
    includeMedia: boolean,
  ): LlmMessage[] => {
    const parts: LlmContentPart[] = [{ type: 'text', text: instruction }];
    if (includeMedia) {
      upstreamImages.forEach((url) => parts.push({ type: 'image_url', image_url: { url } }));
      upstreamVideos.forEach((url) => parts.push({ type: 'video_url', video_url: { url } }));
    }
    return [
      { role: 'system', content: buildSeedanceScriptDirectorAgentSystemPrompt(stage) },
      { role: 'user', content: parts.length === 1 ? instruction : parts },
    ];
  }, [upstreamImages, upstreamVideos]);

  const runStage = useCallback(async (
    stage: SeedanceScriptDirectorStageId,
    payload: {
      scriptText: string;
      blueprint?: string;
      storyboard?: string;
      assets?: string;
      draft?: string;
    },
    includeMedia = false,
    trace: string[] = agentTrace,
  ) => {
    const stageInfo = SEEDANCE_SCRIPT_DIRECTOR_AGENT_STAGES.find((item) => item.id === stage);
    const label = stageInfo?.label || stage;
    const traceLine = `${label}：${stageInfo?.logLabel || '执行中'}`;
    const nextTrace = [...trace, traceLine].slice(-8);
    update({
      agentStage: stage,
      agentStageLabel: label,
      agentTrace: nextTrace,
    });
    logBus.info(traceLine, src);

    const result = await generateLlm({
      model,
      messages: buildMessages(
        stage,
        buildSeedanceScriptDirectorStageInstruction(stage, payload),
        includeMedia,
      ),
      temperature: stage === 'qa' ? Math.min(temperature, 0.4) : temperature,
      max_tokens: maxTokens,
    });
    return { content: result.content || '', trace: nextTrace };
  }, [agentTrace, buildMessages, maxTokens, model, src, temperature, update]);

  const handleRun = useCallback(async () => {
    const scriptText = [upstreamText, localPrompt].map((text) => text.trim()).filter(Boolean).join('\n\n');
    if (!scriptText && upstreamImages.length === 0 && upstreamVideos.length === 0) {
      const msg = '请先输入剧本，或连接上游文本节点';
      update({ status: 'error', error: msg });
      logBus.error(msg, src);
      return;
    }

    taskCompletionSound.primeAudio();
    update({
      status: 'generating',
      error: null,
      agentStage: 'blueprint',
      agentStageLabel: SEEDANCE_SCRIPT_DIRECTOR_AGENT_STAGES[0]?.label,
      agentTrace: [],
    });
    logBus.info(`Seedance Script Director 3 Agent 开始多阶段拆解 · text=${scriptText.length} · imgs=${upstreamImages.length} · videos=${upstreamVideos.length}`, src);

    try {
      if (!EMBEDDED_SEEDANCE_SCRIPT_DIRECTOR_SKILL.trim()) {
        throw new Error('内置 seedance-script-director3 skill 内容为空');
      }

      let trace: string[] = [];
      const blueprintResult = await runStage('blueprint', { scriptText }, true, trace);
      trace = blueprintResult.trace;
      const blueprint = blueprintResult.content;
      const storyboardResult = await runStage('storyboard', { scriptText, blueprint }, false, trace);
      trace = storyboardResult.trace;
      const storyboard = storyboardResult.content;
      const assetsResult = await runStage('assets', { scriptText, blueprint, storyboard }, false, trace);
      trace = assetsResult.trace;
      const assets = assetsResult.content;
      const draft = [storyboard, assets].map((text) => text.trim()).filter(Boolean).join('\n\n');
      const qaResult = await runStage('qa', { scriptText, blueprint, draft }, false, trace);
      trace = qaResult.trace;
      const finalText = qaResult.content;

      const finalTrace = [...trace, FINAL_STAGE_LABEL].slice(-8);
      update({
        agentStage: 'canvas-output',
        agentStageLabel: FINAL_STAGE_LABEL,
        agentTrace: finalTrace,
      });
      const outputResult = createOutputNodes(finalText);
      update({
        status: 'success',
        error: null,
        reply: finalText,
        prompt: finalText,
        agentBlueprint: blueprint,
        agentStoryboardDraft: storyboard,
        agentAssetsDraft: assets,
        agentStage: 'done',
        agentStageLabel: '完成',
        skillName: 'seedance-script-director3',
        skillSource: 'embedded',
        skillLoadedAt: new Date().toISOString(),
        consumedTexts: upstreamMats.texts.map((item) => item.url).filter(Boolean),
        lastOutputNodeCount: outputResult.total,
      });
      taskCompletionSound.notifyComplete(id, 'llm');
    } catch (e: any) {
      const msg = e?.message || 'Agent 调用失败';
      update({ status: 'error', error: msg });
      logBus.error(msg, src);
    }
  }, [
    agentTrace,
    createOutputNodes,
    id,
    localPrompt,
    runStage,
    src,
    update,
    upstreamImages.length,
    upstreamMats.texts,
    upstreamText,
    upstreamVideos.length,
  ]);

  useRunTrigger(id, handleRun, 'llm');

  const handleCreateFromExisting = useCallback(() => {
    if (!reply.trim()) return;
    createOutputNodes(reply);
  }, [createOutputNodes, reply]);

  return (
    <div
      className={`t8-script-director-node relative w-[320px] rounded-xl border-2 overflow-hidden transition-all ${
        selected ? 'border-fuchsia-400 shadow-2xl shadow-fuchsia-500/20' : 'border-white/15 hover:border-white/30'
      }`}
      style={{
        background: isDark ? 'rgba(20,20,24,.94)' : 'rgba(255,255,255,.96)',
        color: isDark ? '#e5e7eb' : '#111827',
        backdropFilter: 'blur(10px)',
      }}
    >
      <Handle type="target" position={Position.Left} className="!bg-fuchsia-400 !border-0" />
      <Handle type="source" position={Position.Right} className="!bg-fuchsia-400 !border-0" />

      <div className="p-4 border-b border-white/10 bg-fuchsia-500/10">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/40 flex items-center justify-center">
            <Bot className="w-5 h-5 text-fuchsia-300" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-base truncate">{d?.label || SEEDANCE_SCRIPT_DIRECTOR_AGENT_CONFIG.name}</div>
            <div className="text-xs opacity-70 truncate">Seedance Script Director 3 Agent</div>
          </div>
        </div>
      </div>

      <div className="p-3 space-y-3">
        <div>
          <label className="block text-xs opacity-70 mb-1">Agent 模型</label>
          <select
            value={model}
            disabled={status === 'generating'}
            onChange={(event) => update({ model: event.target.value })}
            className={`w-full rounded-lg px-3 py-2 text-sm outline-none border ${
              isDark ? 'bg-zinc-900 border-white/10' : 'bg-white border-zinc-200'
            }`}
          >
            {modelOptions.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs opacity-70">剧本输入</label>
            <span className="text-[11px] opacity-60">上游文本 {upstreamMats.texts.length} / 图 {upstreamImages.length} / 视频 {upstreamVideos.length}</span>
          </div>
          <PromptTextarea
            value={localPrompt}
            onValueChange={(value) => update({ userPrompt: value })}
            title="一键拆解剧本输入"
            placeholder="把剧本粘贴进来，或连接上游文本节点..."
            className={`min-h-[132px] w-full resize-none rounded-lg border px-3 py-2 text-sm leading-relaxed outline-none ${
              isDark ? 'bg-zinc-900/80 border-white/10 text-zinc-100 placeholder:text-zinc-500' : 'bg-white border-zinc-200 text-zinc-900'
            }`}
            isDark={isDark}
            editorKind="text"
            promptTemplateKind={false}
          />
          <div className="mt-1 truncate text-[11px] opacity-60" title="已内置当前 seedance-script-director3/SKILL.md 和 references；修改 skill 后需重新同步代码">
            Skill 源：内置 seedance-script-director3/SKILL.md + references
          </div>
        </div>

        <div className={`rounded-lg border px-3 py-2 text-xs ${
          isDark ? 'border-white/10 bg-white/5' : 'border-zinc-200 bg-zinc-50'
        }`}>
          <div className="flex items-center gap-2 font-semibold">
            {status === 'generating' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-fuchsia-300" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
            <span>{status === 'generating' ? (currentStageLabel || 'Agent 执行中') : '多阶段 Agent 执行链'}</span>
          </div>
          <div className="mt-1 opacity-65">蓝图 → 分镜 → 资产 → 校验修复 → 画布节点</div>
          {agentTrace.length > 0 && (
            <div className="mt-2 space-y-1">
              {agentTrace.slice(-4).map((line, index) => (
                <div key={`${line}-${index}`} className="truncate opacity-70">· {line}</div>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={status === 'generating'}
            onClick={handleRun}
            className="flex items-center justify-center gap-2 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-400 disabled:opacity-60 text-white px-3 py-2 text-sm font-semibold transition-colors"
          >
            {status === 'generating' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {status === 'generating' ? `拆解中${formatTime(thinkingElapsed) ? ` ${formatTime(thinkingElapsed)}` : ''}` : '运行 Agent'}
          </button>
          <button
            type="button"
            disabled={!reply.trim() || status === 'generating'}
            onClick={handleCreateFromExisting}
            className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
              isDark ? 'border-white/15 hover:bg-white/10' : 'border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            <WandSparkles className="w-4 h-4" />
            拆出节点
          </button>
        </div>

        {lastOutputNodeCount > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <FileText className="w-4 h-4" />
            已生成/更新 {lastOutputNodeCount} 个输出节点
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {reply.trim() && (
          <div className={`max-h-28 overflow-auto rounded-lg border px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
            isDark ? 'border-white/10 bg-black/20 text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'
          }`}>
            {reply.slice(0, 900)}{reply.length > 900 ? '\n...' : ''}
          </div>
        )}
      </div>
    </div>
  );
};

export default memo(ScriptDirectorAgentNode);
