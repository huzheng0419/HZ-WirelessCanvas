import type { Edge, Node } from '@xyflow/react';
import { parseNodeSerialInput } from '../utils/nodeSerialIds.ts';
import { fileNameFromUrl } from '../utils/mediaCollection.ts';
import { collectAgentNodeMedia } from './agentAttachments.ts';

const IMAGE_TYPES = new Set(['image', 'image-v4']);
const VIDEO_TYPES = new Set(['video', 'seedance', 'seedance-2-5', 'cd-video', 'video-gen']);
const CANDIDATE_LIMIT = 32;

export function parseAgentPromptBindingTarget(text: string): number | null {
  const match = /^(?:请\s*)?(?:(?:把|将|给)\s*)?[#＃]\s*(\d+)\s*(?:号)?\s*(?:节点)?\s*(?:的)?\s*(?:分镜)?提示词(?:里|中|内)?(?:的)?(?:所有|全部)?(?:需要|所需|用到|提到|涉及)?(?:的)?素材\s*(?:全部|全都|都|一起|逐一)?\s*(?:连线|接线|绑定)(?:[\s，,]*(?:并且?|同时|再)?\s*(?:正确)?引用)?[。.!！]?$/u.exec(text.trim());
  return match ? parseNodeSerialInput(match[1]) : null;
}

function relevance(value: string, prompt: string): number {
  let best = 0;
  const words = value.normalize('NFKC').toLowerCase().match(/\p{Script=Han}+|[a-z0-9]+/gu) ?? [];
  for (const word of words) {
    if (word.length >= 2 && prompt.includes(word)) {
      best = Math.max(best, word.length * 2);
    } else if (/\p{Script=Han}/u.test(word)) {
      for (let index = 0; index < word.length - 1; index += 1) {
        if (prompt.includes(word.slice(index, index + 2))) best = Math.max(best, 2);
      }
    }
  }
  return best;
}

export function buildAgentPromptBindingContext(nodes: readonly Node[], edges: readonly Edge[], serial: number) {
  const target = nodes.find((node) => parseNodeSerialInput(node.data.nodeSerialId) === serial);
  if (!target || typeof target.data.prompt !== 'string' || !target.data.prompt.trim()) return;
  const image = IMAGE_TYPES.has(target.type ?? '');
  if (!image && !VIDEO_TYPES.has(target.type ?? '')) return;

  const nodeId = target.id;
  const prompt = target.data.prompt;
  const search = prompt.normalize('NFKC').toLowerCase();
  const upstream = new Set(edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source));
  const candidates = nodes.filter((node) => node.id !== nodeId).flatMap((node) => {
    const nodeLabel = typeof node.data.label === 'string' ? node.data.label : '';
    const assetId = typeof node.data.assetId === 'string' ? node.data.assetId : '';
    const assetRole = typeof node.data.assetRole === 'string' ? node.data.assetRole : '';
    const nodeSerialId = parseNodeSerialInput(node.data.nodeSerialId);
    return collectAgentNodeMedia(node.data).flatMap((item) => {
      if (!item.url || /^(data|blob):/i.test(item.url) || image && item.kind !== 'image') return [];
      const name = item.name || fileNameFromUrl(item.url);
      const linked = upstream.has(node.id);
      const score = Math.max(relevance(name, search), relevance(nodeLabel, search), relevance(assetId, search));
      return [{ name, kind: item.kind, url: item.url, sourceNodeId: node.id, nodeLabel, nodeSerialId, assetId, assetRole, linked, score }];
    });
  }).sort((a, b) => b.score - a.score || Number(b.linked) - Number(a.linked));
  const mentions: unknown[] = Array.isArray(target.data.promptMentions) ? target.data.promptMentions : [];
  const savedReferences = mentions.flatMap((mention) => {
    if (!mention || typeof mention !== 'object' || !('token' in mention) || typeof mention.token !== 'string') return [];
    const reference = mention as Record<string, unknown>;
    return [{
      token: mention.token,
      start: reference.start,
      end: reference.end,
      sourceNodeId: reference.sourceNodeId,
      url: reference.url,
    }];
  });

  return {
    target: { nodeId, nodeSerialId: serial, type: target.type, prompt },
    savedReferences,
    candidates: candidates.slice(0, CANDIDATE_LIMIT).map(({ score, ...candidate }) => candidate),
    moreCandidates: candidates.length > CANDIDATE_LIMIT,
  };
}
