import { useRef, useState, type ChangeEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { uploadFile } from '../../services/generation';
import { inferMediaKindFromFile, type MediaKind } from '../../utils/mediaCollection';
import ReferenceUploadButton from './ReferenceUploadButton';
import { useUpdateNodeData } from './useUpdateNodeData';

const REFERENCE_FIELDS = {
  image: 'localRefImages',
  video: 'localRefVideos',
  audio: 'localRefAudios',
} as const;
const MEDIA_KINDS = ['image', 'video', 'audio'] as const;

interface Props {
  nodeId: string;
  limits: Record<MediaKind, number>;
  upstreamUrls: Record<MediaKind, string[]>;
  soraImageMode?: boolean;
  onError: (error: string | null) => void;
}

export default function VideoReferenceUploadButton(props: Props) {
  const { nodeId } = props;
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [uploading, setUploading] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const { getNode } = useReactFlow();
  const update = useUpdateNodeData(nodeId);

  const remainingFor = (kind: MediaKind, data: Record<string, unknown> = {}) => {
    const local = data[REFERENCE_FIELDS[kind]];
    const upstream = latest.current.upstreamUrls[kind];
    const existing = new Set([...upstream, ...(Array.isArray(local) ? local : [])].filter(Boolean));
    return Math.max(0, latest.current.limits[kind] - existing.size);
  };

  const data = getNode(nodeId)?.data;
  const availableKinds = MEDIA_KINDS.filter((kind) => remainingFor(kind, data) > 0);

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = '';
    if (!files.length || busy.current) return;

    busy.current = true;
    setUploading(true);
    latest.current.onError(null);
    const initialData = getNode(nodeId)?.data;
    const uploaded: Record<MediaKind, string[]> = { image: [], video: [], audio: [] };
    const failures: string[] = [];
    let skipped = 0;
    try {
      for (const file of files) {
        const kind = inferMediaKindFromFile(file);
        if (!kind || uploaded[kind].length >= remainingFor(kind, getNode(nodeId)?.data || initialData)) {
          skipped++;
          continue;
        }
        try {
          const { url } = await uploadFile(file);
          if (!url) throw new Error('未返回素材地址');
          uploaded[kind].push(url);
        } catch (error) {
          failures.push(file.name + '：' + (error instanceof Error ? error.message : '上传失败'));
        }
      }

      const current = getNode(nodeId)?.data || initialData || {};
      const patch: Record<string, unknown> = {};
      for (const kind of MEDIA_KINDS) {
        const field = REFERENCE_FIELDS[kind];
        const saved = current[field];
        const local = Array.isArray(saved) ? saved : [];
        const existing = new Set([...local, ...latest.current.upstreamUrls[kind]]);
        const added = [...new Set(uploaded[kind])].filter((url) => !existing.has(url)).slice(0, remainingFor(kind, current));
        skipped += uploaded[kind].length - added.length;
        if (added.length) patch[field] = [...local, ...added];
      }
      if (patch.localRefImages && latest.current.soraImageMode && current.soraMode === 'text_to_video') {
        patch.soraMode = 'image_to_video';
      }
      update(patch);
      if (skipped) failures.push(`已跳过 ${skipped} 项重复、不支持或超出上限的素材`);
      if (failures.length) latest.current.onError(failures.join('；'));
    } finally {
      busy.current = false;
      setUploading(false);
    }
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={availableKinds.map((kind) => kind + '/*').join(',')}
        multiple
        hidden
        onChange={addFiles}
      />
      <ReferenceUploadButton
        label="添加本地参考素材"
        disabled={!availableKinds.length}
        uploading={uploading}
        onClick={() => input.current?.click()}
      />
    </>
  );
}
