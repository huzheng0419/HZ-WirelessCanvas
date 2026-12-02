import type { Node } from '@xyflow/react';
import { defaultSizeOf, placeBatchNodes, type Rect as PlacementRect } from './nodePlacement';

export type ScriptBreakdownKind = 'storyboard' | 'character' | 'scene' | 'prop';

export interface ScriptBreakdownItem {
  key: string;
  title: string;
  prompt: string;
}

export interface ScriptBreakdownOutputResult {
  created: number;
  updated: number;
  total: number;
}

export const SCRIPT_BREAKDOWN_KINDS: ScriptBreakdownKind[] = ['storyboard', 'character', 'scene', 'prop'];

export const SCRIPT_BREAKDOWN_LABEL: Record<ScriptBreakdownKind, string> = {
  storyboard: '分镜提示词',
  character: '人设提示词',
  scene: '场景提示词',
  prop: '道具提示词',
};

function detectScriptBreakdownKind(line: string): ScriptBreakdownKind | null {
  const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+/);
  const headingLevel = headingMatch ? headingMatch[1].length : 0;
  const hasSectionHeading = headingLevel > 0 && headingLevel <= 2;
  const cleaned = line
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .trim();
  if (!cleaned) return null;
  if (/^(分镜提示词|视频分镜提示词|Seedance分镜提示词)\s*$/.test(cleaned)) return 'storyboard';
  if (/^(人设提示词|角色提示词|角色卡提示词|人物立绘提示词)\s*$/.test(cleaned)) return 'character';
  if (/^(场景提示词|场景资产提示词|空镜背景提示词)\s*$/.test(cleaned)) return 'scene';
  if (/^(道具提示词|道具资产提示词|白底道具提示词)\s*$/.test(cleaned)) return 'prop';
  if (!hasSectionHeading) return null;
  if (/^分镜(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'storyboard';
  if (/^(?:人设|角色|角色卡|人物立绘)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'character';
  if (/^(?:场景|场景资产|空镜背景)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'scene';
  if (/^(?:道具|道具资产|白底道具)(?:提示词)?(?:\s*[:：].*)?$/.test(cleaned)) return 'prop';
  return null;
}

function headingRemainder(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/^\s*[-*]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^[^:：]*[:：]\s*/, '')
    .trim();
}

export function extractScriptBreakdownSections(input: string): Record<ScriptBreakdownKind, string> {
  const out: Record<ScriptBreakdownKind, string> = {
    storyboard: '',
    character: '',
    scene: '',
    prop: '',
  };
  let active: ScriptBreakdownKind | null = null;
  const buckets: Record<ScriptBreakdownKind, string[]> = {
    storyboard: [],
    character: [],
    scene: [],
    prop: [],
  };
  for (const rawLine of String(input || '').replace(/\r\n?/g, '\n').split('\n')) {
    const nextKind = detectScriptBreakdownKind(rawLine);
    if (nextKind) {
      active = nextKind;
      const rest = headingRemainder(rawLine);
      if (rest) buckets[active].push(rest);
      continue;
    }
    if (active) buckets[active].push(rawLine);
  }
  for (const kind of SCRIPT_BREAKDOWN_KINDS) {
    out[kind] = buckets[kind].join('\n').trim();
  }
  if (!out.storyboard && !out.character && !out.scene && !out.prop) {
    out.storyboard = String(input || '').trim();
  }
  return out;
}

function normalizeScriptBreakdownItemKey(value: string, fallback: string): string {
  const cleaned = String(value || '')
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^(人设|角色|角色卡|人物立绘|场景|场景资产|空镜背景|道具|道具资产|白底道具)\s*[:：]\s*/, '')
    .trim();
  return (cleaned || fallback)
    .replace(/\s+/g, '-')
    .replace(/[^\u4e00-\u9fa5\w-]+/g, '')
    .slice(0, 48) || fallback;
}

function displayScriptBreakdownTitle(kind: ScriptBreakdownKind, heading: string, index: number): string {
  const cleaned = String(heading || '')
    .replace(/^\s{0,3}#{1,6}\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/^(人设|角色|角色卡|人物立绘|场景|场景资产|空镜背景|道具|道具资产|白底道具)\s*[:：]\s*/, '')
    .trim();
  return cleaned || `${SCRIPT_BREAKDOWN_LABEL[kind]} ${index + 1}`;
}

export function splitScriptBreakdownItems(kind: ScriptBreakdownKind, section: string): ScriptBreakdownItem[] {
  const text = String(section || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const lines = text.split('\n');
  const headingRe: Record<ScriptBreakdownKind, RegExp> = {
    storyboard: /^\s{0,3}#{2,6}\s+/,
    character: /^\s{0,3}#{3,6}\s*(?:人设|角色|角色卡|人物立绘)\s*[:：]/,
    scene: /^\s{0,3}#{3,6}\s*(?:场景|场景资产|空镜背景)\s*[:：]/,
    prop: /^\s{0,3}#{3,6}\s*(?:道具|道具资产|白底道具)\s*[:：]/,
  };
  const items: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;
  for (const line of lines) {
    if (headingRe[kind].test(line)) {
      if (current) items.push(current);
      current = { heading: line, lines: [line] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) items.push(current);
  if (items.length === 0) {
    return [{
      key: `${kind}-1`,
      title: SCRIPT_BREAKDOWN_LABEL[kind],
      prompt: text,
    }];
  }
  return items
    .map((item, index) => {
      const title = displayScriptBreakdownTitle(kind, item.heading, index);
      return {
        key: normalizeScriptBreakdownItemKey(title, `${kind}-${index + 1}`),
        title,
        prompt: item.lines.join('\n').trim(),
      };
    })
    .filter((item) => item.prompt);
}

interface CreateScriptBreakdownOutputNodesParams {
  sourceNodeId: string;
  replyText: string;
  getNode: (id: string) => Node | undefined;
  getNodes: () => Node[];
  addNodes: (nodes: Node[]) => void;
  setNodes: (updater: (nodes: Node[]) => Node[]) => void;
  idPrefix?: string;
}

export function createScriptBreakdownOutputNodes({
  sourceNodeId,
  replyText,
  getNode,
  getNodes,
  addNodes,
  setNodes,
  idPrefix = 'script-breakdown',
}: CreateScriptBreakdownOutputNodesParams): ScriptBreakdownOutputResult {
  const parts = extractScriptBreakdownSections(replyText);
  const characterItems = splitScriptBreakdownItems('character', parts.character);
  const sceneItems = splitScriptBreakdownItems('scene', parts.scene);
  const propItems = splitScriptBreakdownItems('prop', parts.prop);
  if (!parts.storyboard && characterItems.length === 0 && sceneItems.length === 0 && propItems.length === 0) {
    return { created: 0, updated: 0, total: 0 };
  }

  const current = getNode(sourceNodeId);
  const currentW = ((current as any)?.measured?.width || (current as any)?.width || 580);
  const baseX = (current?.position.x || 0) + currentW + 80;
  const baseY = (current?.position.y || 0) + 40;
  const textSize = defaultSizeOf('text');
  const imageSize = defaultSizeOf('image-v4');
  const gapX = 56;
  const gapY = 96;
  const imageBaseX = baseX + textSize.w + gapX;
  const GRID_COLS = 4;
  const groupId = `group-script-breakdown-${sourceNodeId}`;
  const imageSpecs = [
    ...characterItems.map((item) => ({ kind: 'character' as const, item })),
    ...sceneItems.map((item) => ({ kind: 'scene' as const, item })),
    ...propItems.map((item) => ({ kind: 'prop' as const, item })),
  ];

  const specs: Array<{
    kind: ScriptBreakdownKind;
    itemKey: string;
    type: 'text' | 'image-v4';
    x: number;
    y: number;
    w: number;
    h: number;
    data: Record<string, any>;
  }> = [];

  if (parts.storyboard) {
    specs.push({
      kind: 'storyboard',
      itemKey: 'storyboard',
      type: 'text',
      x: baseX,
      y: baseY,
      w: textSize.w,
      h: textSize.h,
      data: {
        label: SCRIPT_BREAKDOWN_LABEL.storyboard,
        prompt: parts.storyboard,
        text: parts.storyboard,
        scriptBreakdownSourceId: sourceNodeId,
        scriptBreakdownKind: 'storyboard',
        scriptBreakdownItemKey: 'storyboard',
      },
    });
  }

  for (const [index, spec] of imageSpecs.entries()) {
    specs.push({
      kind: spec.kind,
      itemKey: spec.item.key,
      type: 'image-v4',
      x: imageBaseX + (index % GRID_COLS) * (imageSize.w + gapX),
      y: baseY + Math.floor(index / GRID_COLS) * (imageSize.h + gapY),
      w: imageSize.w,
      h: imageSize.h,
      data: {
        label: `${SCRIPT_BREAKDOWN_LABEL[spec.kind]} · ${spec.item.title}`,
        imageV4Mode: 'text-image',
        model: 'gpt-image-2',
        apiModel: 'gpt-image-2',
        aspectRatio: spec.kind === 'scene' ? '16:9' : '1:1',
        sizeLevel: '1K',
        quality: 'medium',
        imageCount: 1,
        referenceImages: [],
        promptMentions: [],
        prompt: spec.item.prompt,
        scriptBreakdownSourceId: sourceNodeId,
        scriptBreakdownKind: spec.kind,
        scriptBreakdownItemKey: spec.item.key,
        scriptBreakdownItemTitle: spec.item.title,
      },
    });
  }

  const nodes = getNodes();
  const specKey = (kind: ScriptBreakdownKind, itemKey: string) => `${kind}:${itemKey || kind}`;
  const firstSpecItemKeyByKind = new Map<ScriptBreakdownKind, string>();
  for (const spec of specs) {
    if (!firstSpecItemKeyByKind.has(spec.kind)) firstSpecItemKeyByKind.set(spec.kind, spec.itemKey);
  }

  const existingByKey = new Map<string, Node>();
  const controlledIds = new Set<string>();
  for (const node of nodes) {
    const nodeData = (node.data as any) || {};
    if (nodeData.scriptBreakdownSourceId !== sourceNodeId) continue;
    if (SCRIPT_BREAKDOWN_KINDS.includes(nodeData.scriptBreakdownKind)) {
      const kind = nodeData.scriptBreakdownKind as ScriptBreakdownKind;
      const itemKey = String(nodeData.scriptBreakdownItemKey || firstSpecItemKeyByKind.get(kind) || kind);
      existingByKey.set(specKey(kind, itemKey), node);
      controlledIds.add(node.id);
    }
  }

  const desired: PlacementRect[] = specs.map((spec) => ({
    x: spec.x,
    y: spec.y,
    w: spec.w,
    h: spec.h,
  }));
  const offset = desired.length > 0
    ? placeBatchNodes(desired, nodes, {
        excludeIds: new Set([sourceNodeId, groupId, ...controlledIds]),
        source: `placement:${idPrefix}:${sourceNodeId}`,
      })
    : { dx: 0, dy: 0 };

  const specByKey = new Map(specs.map((spec, index) => [specKey(spec.kind, spec.itemKey), { spec, index }]));
  const planned = specs.map((spec, index) => {
    const key = specKey(spec.kind, spec.itemKey);
    const existing = existingByKey.get(key);
    return {
      spec,
      index,
      key,
      existing,
      id: existing?.id || `${spec.type}-${idPrefix}-${sourceNodeId}-${spec.kind}-${spec.itemKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
  });
  const missing = specs.filter((spec) => !existingByKey.has(specKey(spec.kind, spec.itemKey)) && String(spec.data.prompt || '').trim());

  if (existingByKey.size > 0) {
    setNodes((currentNodes) =>
      currentNodes.map((node) => {
        const nodeData = (node.data as any) || {};
        if (nodeData.scriptBreakdownSourceId !== sourceNodeId) return node;
        const kind = nodeData.scriptBreakdownKind as ScriptBreakdownKind;
        const itemKey = String(nodeData.scriptBreakdownItemKey || firstSpecItemKeyByKind.get(kind) || kind);
        const hit = specByKey.get(specKey(kind, itemKey));
        if (!hit) return node;
        return {
          ...node,
          type: hit.spec.type,
          position: {
            x: desired[hit.index].x + offset.dx,
            y: desired[hit.index].y + offset.dy,
          },
          data: { ...nodeData, ...hit.spec.data },
        };
      }),
    );
  }

  if (missing.length > 0) {
    addNodes(planned
      .filter((item) => !item.existing && String(item.spec.data.prompt || '').trim())
      .map((item) => ({
        id: item.id,
        type: item.spec.type,
        position: {
          x: desired[item.index].x + offset.dx,
          y: desired[item.index].y + offset.dy,
        },
        selected: false,
        data: item.spec.data,
      })));
  }

  const imageNodes = planned.filter((item) => item.spec.type === 'image-v4');
  if (imageNodes.length > 0) {
    const pad = 24;
    const headerH = 40;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of imageNodes) {
      const rect = desired[item.index];
      const x = rect.x + offset.dx;
      const y = rect.y + offset.dy;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x + rect.w > maxX) maxX = x + rect.w;
      if (y + rect.h > maxY) maxY = y + rect.h;
    }
    const groupNode: Node = {
      id: groupId,
      type: 'groupBox',
      position: {
        x: minX - pad,
        y: minY - pad - headerH,
      },
      data: {
        name: '图像输出',
        color: '#7dd3fc',
        memberIds: imageNodes.map((item) => item.id),
        width: (maxX - minX) + pad * 2,
        height: (maxY - minY) + pad * 2 + headerH,
      },
      zIndex: -1000,
      draggable: true,
      selectable: true,
      deletable: true,
      connectable: true,
    } as Node;
    setNodes((currentNodes) => {
      const next = currentNodes.filter((node) => node.id !== groupId);
      return [...next, groupNode];
    });
  } else {
    setNodes((currentNodes) => currentNodes.filter((node) => node.id !== groupId));
  }

  return {
    created: missing.length,
    updated: existingByKey.size,
    total: specs.length,
  };
}
