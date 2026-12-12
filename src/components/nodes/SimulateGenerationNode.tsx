import { memo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { PlayCircle } from 'lucide-react';
import { computeNodeSizeFromRatio } from '../../config/nodeSize';
import { useThemeStore } from '../../stores/theme';
import { getTemplateMode, resolveThemeTemplate } from '../../theme/defaultTemplates';
import { VideoGenerationAnimation } from './VideoGenerationAnimation';

const nodeSize = computeNodeSizeFromRatio('16:9');

export default memo(function SimulateGenerationNode({ data, selected }: NodeProps) {
  const [playing, setPlaying] = useState(false);
  const theme = useThemeStore((state) => state.theme);
  const templateId = useThemeStore((state) => state.templateId);
  const customTemplates = useThemeStore((state) => state.customTemplates);
  const { tokens } = getTemplateMode(resolveThemeTemplate(templateId, customTemplates), theme);
  const background = tokens.nodeBg || tokens.canvasBg || (theme === 'dark' ? '#030409' : '#f8fafc');
  const label = typeof data.label === 'string' && data.label.trim() ? data.label : '模拟生成';

  return (
    <div
      className="t8-libtv-node-card relative grid place-items-center"
      style={{
        ...nodeSize,
        backgroundColor: background,
        border: 'none',
        boxShadow: selected ? `0 0 0 2px ${tokens.borderStrong}` : undefined,
      }}
    >
      <div className="t8-libtv-node-title">
        <PlayCircle size={13} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>
      {playing && (
        <VideoGenerationAnimation background={background} title="模拟生成动画">
          模拟生成中
        </VideoGenerationAnimation>
      )}
      <button
        type="button"
        className={`nodrag nopan absolute z-10 rounded-full border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] px-3 py-1.5 text-xs font-semibold text-[var(--t8-text-main)] hover:border-[var(--t8-border-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--t8-accent)] ${playing ? 'right-3 top-3' : ''}`}
        onClick={() => setPlaying(!playing)}
      >
        {playing ? '停止模拟' : '模拟提交'}
      </button>
    </div>
  );
});
