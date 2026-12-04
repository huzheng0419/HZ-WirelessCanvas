import type { Edge, Node } from '@xyflow/react';
import { collectUpstreamMaterials, type Material } from '../components/nodes/useUpstreamMaterials.ts';
import { materialOrderKey, orderMaterials } from '../components/nodes/useOrderedMaterials.ts';
import { isMentionableMaterial, materialMentionKey, materialSourceKey, tokenForMaterial, type MediaMention } from '../components/nodes/mediaMentions.ts';
import { normalizeExcludedMaterialIds } from '../utils/materialExclusion.ts';
import { normalizeCanvasMediaUrl } from '../utils/mediaUrls.ts';
import { mergeImageReferences } from '../utils/mergeImageReferences.ts';

export type CanvasBindingSource = { nodeId: string; referenceKey: string; kind?: 'image' | 'video' | 'audio'; url?: string };
type Media = Material & { kind: 'image' | 'video' | 'audio' };
type SourceEdge = Pick<Edge, 'source' | 'sourceHandle'>;
type SavedMaterial = Pick<MediaMention, 'kind'>
  & Partial<Pick<MediaMention, 'url' | 'sourceNodeId' | 'sourceField' | 'sourceIndex' | 'sourceKey'>>
  & { materialOrderKey?: string };
export type AssetReference = SavedMaterial & { token?: string; providerRole?: string; assetId?: string; role?: string; sha256?: string };
const imageTypes = new Set(['image', 'image-v4']);
const seedanceTypes = new Set(['seedance', 'seedance-2-5', 'cd-video', 'video-gen']);
const singleOutputFields = new Set(['imageUrl', 'firstFrameUrl', 'lastFrameUrl', 'videoUrl', 'audioUrl', 'audioUrl_1']);
const matchesUrl = (a: string, b: string) => normalizeCanvasMediaUrl(a) === normalizeCanvasMediaUrl(b);
const slot = (material: Media) => `${material.kind}:${materialSourceKey(material) || material.id}`;
const seedanceLocalFields = { image: 'localRefImages', video: 'localRefVideos', audio: 'localRefAudios' } as const;
type SeedanceLocalReference = Media & { sourceField: typeof seedanceLocalFields[keyof typeof seedanceLocalFields]; sourceIndex: number };
type VideoReferenceGroups = Pick<ReturnType<typeof collectUpstreamMaterials>, 'images' | 'videos' | 'audios'>;

export function seedanceLocalReferenceMaterials(nodeId: string, data: Record<string, unknown>): SeedanceLocalReference[] {
  return (['image', 'video', 'audio'] as const).flatMap((kind) => {
    const sourceField = seedanceLocalFields[kind];
    const values = data[sourceField];
    if (!Array.isArray(values)) return [];
    const label = kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频';
    return values.flatMap((url, sourceIndex): SeedanceLocalReference[] => typeof url === 'string' && url.trim() ? [{
      id: `local::seedance-${kind}:${url}`, kind, url, label: `本地${label}${sourceIndex + 1}`,
      sourceNodeId: nodeId, sourceField, sourceIndex, origin: 'local',
    }] : []);
  });
}

export function seedanceReferenceOrderKey(material: Material): string {
  return material.origin === 'local' ? material.id : materialOrderKey(material);
}

export function orderSeedanceReferenceGroups(
  upstream: VideoReferenceGroups, local: readonly Material[],
  order: readonly string[], mentions: readonly MediaMention[],
) {
  return {
    images: orderMaterials([...upstream.images, ...local.filter((item) => item.kind === 'image')], order, mentions),
    videos: orderMaterials([...upstream.videos, ...local.filter((item) => item.kind === 'video')], order, mentions),
    audios: orderMaterials([...upstream.audios, ...local.filter((item) => item.kind === 'audio')], order, mentions),
  };
}

function canvasMention(material: Media, token: string, start: number, id = `canvas-binding:${start}`): MediaMention {
  return {
    id, kind: material.kind, materialKey: materialMentionKey(material), url: material.url, label: material.label,
    sourceNodeId: material.sourceNodeId, sourceField: material.sourceField, sourceIndex: material.sourceIndex,
    sourceKey: material.sourceKey, xixiReferenceUrl: material.xixiReferenceUrl,
    xixiReferenceSource: material.xixiReferenceSource, xixiReferenceKind: material.xixiReferenceKind,
    xixiReferenceUploadedAt: material.xixiReferenceUploadedAt, xixiReferenceProvider: material.xixiReferenceProvider,
    token, start, end: start + token.length,
  };
}

function findLiveMaterial(saved: SavedMaterial, materials: readonly Media[]): Media | undefined {
  const candidates = materials.filter((item) => item.kind === saved.kind
    && (!saved.sourceNodeId || item.sourceNodeId === saved.sourceNodeId));
  const sourceKey = materialSourceKey(saved);
  const orderKey = saved.materialOrderKey || (sourceKey && `slot:${saved.kind}:${sourceKey}`);
  const atSlot = orderKey ? candidates.find((item) => materialOrderKey(item) === orderKey) : undefined;
  if (atSlot && matchesUrl(atSlot.url, saved.url || '')) return atSlot;
  const sameFile = candidates.filter((item) => matchesUrl(item.url, saved.url || ''));
  if (sameFile.length === 1) return sameFile[0];
  // An array can reuse a removed item's index. Only a dedicated output can identify a regenerated file by slot alone.
  if (!sameFile.length && atSlot?.origin === 'upstream' && singleOutputFields.has(atSlot.sourceField || '')) return atSlot;
  return undefined;
}

export function syncSeedanceMaterialBindings(
  prompt: string,
  mentions: readonly MediaMention[],
  assetReferencePlan: readonly AssetReference[],
  orderedMaterials: readonly Material[],
) {
  const materials = orderedMaterials.filter(isMentionableMaterial);
  const tokens = new Map(materials.map((item, index) => [`@${item.kind}${index + 1}`, item]));
  const planned = new Map<Media, AssetReference>();
  const missingFrames: AssetReference[] = [];
  for (const entry of assetReferencePlan) {
    if (!entry) continue;
    const material = findLiveMaterial(entry, materials);
    const isFrame = entry.providerRole === 'first_frame' || entry.providerRole === 'last_frame';
    if (isFrame && !material) {
      missingFrames.push(entry);
    } else if (material) {
      planned.set(material, entry);
    }
  }

  let text = '';
  let cursor = 0;
  let renumbered = false;
  let unbound: string | undefined;
  const nextMentions: MediaMention[] = [];
  const mentionIds = new Set(mentions.map((item) => item?.id));
  const used = new Set<Media>();
  for (const match of prompt.matchAll(/@(image|video|audio)\d+/gi)) {
    const original = match[0];
    const end = match.index + original.length;
    const atPosition = mentions.filter((item) => item?.start === match.index && item.end === end && item.token === original);
    const saved = atPosition.length ? atPosition : assetReferencePlan.filter((entry) => entry?.token === original);
    let token = original;
    text += prompt.slice(cursor, match.index);
    if (saved.length) {
      const material = findLiveMaterial(saved[0], materials);
      if (!material || material.kind !== match[1].toLowerCase()
        || saved.some((item) => findLiveMaterial(item, materials) !== material)) return { unresolvedToken: original };
      token = tokenForMaterial(material, materials);
      renumbered ||= token !== original;
      used.add(material);
      let id = atPosition[0]?.id;
      if (!id) {
        id = `canvas-binding:${text.length}`;
        while (mentionIds.has(id)) id += ':recovered';
        mentionIds.add(id);
      }
      nextMentions.push(canvasMention(material, token, text.length, id));
    } else {
      // Keep legacy plain-text tokens when their displayed number still exists.
      if (!tokens.has(original.toLowerCase())) return { unresolvedToken: original };
      unbound ??= original;
    }
    text += token;
    cursor = end;
  }
  if (renumbered && unbound) return { unresolvedToken: unbound };
  text += prompt.slice(cursor);

  const nextPlan = [...tokens].flatMap<AssetReference>(([token, item]) => {
    const prior = planned.get(item);
    if (!prior && !used.has(item)) return [];
    const entry = {
      providerRole: 'reference', ...prior, kind: item.kind, sourceNodeId: item.sourceNodeId, url: item.url,
      token, materialOrderKey: materialOrderKey(item),
    };
    if (prior?.sha256 && !matchesUrl(prior.url || '', item.url)) delete entry.sha256;
    return [entry];
  }).concat(missingFrames);
  const patch = { prompt: text, promptMentions: nextMentions, assetReferencePlan: nextPlan };
  const changed = text !== prompt || JSON.stringify(nextMentions) !== JSON.stringify(mentions)
    || JSON.stringify(nextPlan) !== JSON.stringify(assetReferencePlan);
  return { patch, changed };
}

export function planCanvasMaterialBinding(
  target: Node,
  nodes: readonly Node[],
  edges: readonly Edge[],
  sources: readonly CanvasBindingSource[],
  template?: string,
) {
  const image = imageTypes.has(target.type || '');
  const seedance = seedanceTypes.has(target.type || '');
  if (!image && !seedance && target.type !== 'video') throw new Error('目标必须是支持素材引用的图像或视频节点');
  const data = target.data;
  if (['submitting', 'polling', 'running', 'loading', 'generating'].includes(String(data.status))) {
    throw new Error('目标节点正在生成，请等当前任务结束后再连接素材');
  }
  if (!Array.isArray(sources) || !sources.length || sources.length > 50) throw new Error('请指定 1 到 50 项素材');
  if (template !== undefined && (typeof template !== 'string' || /@(image|video|audio)\d+/i.test(template))) {
    throw new Error('新提示词请使用 {{ref:引用键}} 指定素材');
  }

  const byNode = new Map(nodes.map((node) => [node.id, node]));
  const gather = (incoming: SourceEdge[]) => {
    const upstream = Array.from(new Set(incoming.map((edge) => edge.source))).flatMap((id) => {
      const node = byNode.get(id);
      return node ? [node] : [];
    });
    const { images, videos, audios } = collectUpstreamMaterials(upstream, incoming);
    return image ? images.filter(isMentionableMaterial) : [...images, ...videos, ...audios].filter(isMentionableMaterial);
  };
  const incoming = edges.filter((edge) => edge.target === target.id);
  const before = gather(incoming);
  const alreadyConnected = new Set(before.map(slot));
  const nextEdges: SourceEdge[] = [];
  const references = new Map<string, Media>();
  const resolved = sources.map((source) => {
    if (!source || !source.referenceKey || !byNode.has(source.nodeId) || source.nodeId === target.id) {
      throw new Error('素材来源不存在，或与目标节点相同');
    }
    const matching = gather([{ source: source.nodeId }]).filter((item) => (
      (!source.kind || source.kind === item.kind) && (!source.url || matchesUrl(source.url, item.url))
    ));
    if (!matching.length) throw new Error(`节点 ${source.nodeId} 没有与目标兼容的指定素材`);
    const type = byNode.get(source.nodeId)?.type;
    const picksGroupImages = !!source.url && (type === 'upload' || type === 'material-set') && matching.some((item) => item.kind === 'image');
    return { source, matching, picksGroupImages };
  });
  const pickedImageGroups = new Set(resolved.filter(({ picksGroupImages }) => picksGroupImages).map(({ source }) => source.nodeId));
  for (const { source, matching } of resolved) {
    const selected = !source.url && pickedImageGroups.has(source.nodeId)
      ? matching.filter((item) => item.kind !== 'image')
      : matching;
    selected.forEach((item, index) => {
      const key = selected.length === 1 ? source.referenceKey : `${source.referenceKey}-${index + 1}`;
      if (references.has(key)) throw new Error(`引用键重复：${key}`);
      references.set(key, item);
      if (alreadyConnected.has(slot(item))) return;
      const edge = { source: source.nodeId, sourceHandle: item.sourceHandle };
      if (![...incoming, ...nextEdges].some((entry) => entry.source === edge.source && (entry.sourceHandle || null) === (edge.sourceHandle || null))) {
        nextEdges.push(edge);
      }
    });
  }

  const after = gather([...incoming, ...nextEdges]);
  const selectedSlots = new Set([...references.values()].map(slot));
  const excludedBefore = normalizeExcludedMaterialIds(data.excludedMaterialIds);
  const excluded = new Set(excludedBefore);
  for (const material of after) {
    if (selectedSlots.has(slot(material))) excluded.delete(material.id);
    else if ((material.kind === 'image' && pickedImageGroups.has(material.sourceNodeId)) || !alreadyConnected.has(slot(material))) {
      excluded.add(material.id);
    }
  }
  const savedOrder = Array.isArray(data.materialOrder) ? data.materialOrder.filter((key): key is string => typeof key === 'string') : [];
  const savedMentions = Array.isArray(data.promptMentions) ? data.promptMentions as MediaMention[] : [];
  const local: Media[] = seedance ? seedanceLocalReferenceMaterials(target.id, data) : [];
  for (const [kind, field] of seedance ? [] : image
    ? [['image', 'referenceImages']] as const
    : [['image', 'localRefImages'], ['video', 'localRefVideos'], ['audio', 'localRefAudios']] as const) {
    const urls = data[field];
    if (!Array.isArray(urls)) continue;
    const prefix = image ? (target.type === 'image-v4' ? 'image-v4-local' : 'local::image') : `local::${seedance ? 'seedance' : 'video'}-${kind}`;
    for (const url of urls) {
      if (typeof url === 'string' && url.trim()) local.push({ id: `${prefix}:${url}`, kind, url, origin: 'local', sourceNodeId: target.id });
    }
  }
  const ordered = (materials: Media[], excludedIds: Set<string>, order: readonly string[]) => {
    const visible = materials.filter((item) => !excludedIds.has(item.id));
    if (image) return orderMaterials(mergeImageReferences(local, visible).filter(isMentionableMaterial), order);
    if (seedance) {
      const { images, videos, audios } = orderSeedanceReferenceGroups({
        images: visible.filter((item) => item.kind === 'image'),
        videos: visible.filter((item) => item.kind === 'video'),
        audios: visible.filter((item) => item.kind === 'audio'),
      }, local, order, savedMentions);
      return [...images, ...videos, ...audios].filter(isMentionableMaterial);
    }
    return [
      ...(['image', 'video', 'audio'] as const).flatMap((kind) => orderMaterials(visible.filter((item) => item.kind === kind), order, savedMentions)),
      ...local,
    ];
  };
  const oldMaterials = ordered(before, new Set(excludedBefore), savedOrder);
  const plannedMaterials = ordered(after, excluded, savedOrder);
  const plannedBySlot = new Map(plannedMaterials.map((material) => [slot(material), material]));
  const finalReferences = new Map([...references].map(([key, material]) => {
    const planned = plannedBySlot.get(slot(material));
    if (!planned) throw new Error(`引用 ${key} 与现有同地址素材冲突，无法确认指定来源`);
    return [key, planned];
  }));

  const oldPrompt = String(data.prompt ?? '');
  const input = template ?? oldPrompt;
  const pattern = template === undefined ? /@(image|video|audio)(\d+)/gi : /\{\{ref:([^{}]+)\}\}/g;
  const mentions: MediaMention[] = [];
  const used = new Set<string>();
  let prompt = '';
  let cursor = 0;
  const addMention = (item: Media) => {
    const token = tokenForMaterial(item, plannedMaterials);
    mentions.push(canvasMention(item, token, prompt.length));
    used.add(slot(item));
    prompt += token;
  };
  for (const match of input.matchAll(pattern)) {
    prompt += input.slice(cursor, match.index);
    let material = finalReferences.get(match[1].trim());
    if (template === undefined) {
      const previous = savedMentions.find((item) => item.start === match.index && item.token === match[0]);
      const old = previous
        ? oldMaterials.find((item) => item.kind === previous.kind && matchesUrl(item.url, previous.url)
          && (!previous.sourceNodeId || previous.sourceNodeId === item.sourceNodeId)
          && (!materialSourceKey(previous) || materialSourceKey(previous) === materialSourceKey(item)))
        : oldMaterials[Number(match[2]) - 1];
      material = old?.kind === match[1].toLowerCase()
        ? plannedBySlot.get(slot(old)) || (old.origin === 'local'
          ? plannedMaterials.find((item) => item.kind === old.kind && matchesUrl(item.url, old.url))
          : undefined)
        : undefined;
      if (!material && old?.kind === 'image' && pickedImageGroups.has(old.sourceNodeId) && excluded.has(old.id)) {
        throw new Error(`原提示词仍引用本次未选的图片「${old.label || match[0]}」。请提供 promptTemplate，保留正文并只引用选中的图片。`);
      }
    }
    if (!material) throw new Error(`无法确认原有或指定的素材引用：${match[0]}`);
    addMention(material);
    cursor = match.index + match[0].length;
  }
  prompt += input.slice(cursor);
  if (prompt.includes('{{ref:')) throw new Error('提示词中有未完成的素材占位符');
  const remaining = new Map([...finalReferences.values()].filter((item) => !used.has(slot(item))).map((item) => [slot(item), item]));
  if (remaining.size) {
    prompt += prompt ? '\n参考素材：' : '参考素材：';
    let first = true;
    for (const material of remaining.values()) {
      if (!first) prompt += '、';
      addMention(material);
      first = false;
    }
  }

  const oldPlan = Array.isArray(data.assetReferencePlan) ? data.assetReferencePlan : [];
  const assetReferencePlan = plannedMaterials.flatMap((item) => {
    const prior = oldPlan.find((entry) => entry?.kind === item.kind && entry.sourceNodeId === item.sourceNodeId && entry.url === item.url);
    if (!prior && !used.has(slot(item))) return [];
    return [{ providerRole: 'reference', ...prior, kind: item.kind, sourceNodeId: item.sourceNodeId, url: item.url,
      token: tokenForMaterial(item, plannedMaterials), materialOrderKey: materialOrderKey(item) }];
  });
  const allOrder = new Set([...plannedMaterials.map(seedance ? seedanceReferenceOrderKey : materialOrderKey), ...savedOrder]);
  const patch = {
    prompt, promptMentions: mentions, materialOrder: [...allOrder], assetReferencePlan,
    excludedMaterialIds: [...excluded],
    ...(target.type === 'image-v4' && (!data.imageV4Mode || data.imageV4Mode === 'text-image') && { imageV4Mode: 'reference-image' }),
  };
  return { patch, nextEdges };
}
