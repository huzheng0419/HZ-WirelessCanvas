import { NodeResizeControl, type ResizeParams } from '@xyflow/react';
import { useThemeStore } from '../../stores/theme';

/**
 * ResizableCorners — 四角缩放控件 (通用)
 *
 * 设计:
 *   1. 仅在节点 4 个角放置 handle (不放边线), 默认低调, 鼠标 hover 时高亮
 *   2. 默认 keepAspectRatio 同比例缩放; 文本等内容节点可关闭比例锁自由调整宽高
 *   3. 主题适配: 科技风 / 像素风 × 深色 / 浅色 共 4 套视觉
 *      - 科技风: 圆角小方块 + 主题色描边 + 发光光晕 (hover)
 *      - 像素风: 黑描边小方块 + 硬阴影 (neo-brutalism)
 *   4. 只有节点 selected 时才出现, 避免节点丛干扰视野
 *
 * 用法 (节点 root 内任意位置, 推荐紧贴 Handle 之后):
 *   <ResizableCorners selected={selected} minWidth={220} minHeight={140} accent="#5eead4" />
 *
 * 视觉样式定义在 src/styles/index.css 末尾 (.t8-resize-handle*)
 */
interface Props {
  selected?: boolean;
  /** 最小宽度 (px). 默认 160 */
  minWidth?: number;
  /** 最小高度 (px). 默认 100 */
  minHeight?: number;
  /** 最大宽度 (px). 默认 不限 */
  maxWidth?: number;
  /** 最大高度 (px). 默认 不限 */
  maxHeight?: number;
  /** 节点主题强调色 (科技风用作描边/发光色), 像素风固定使用主题变量, 不读此值 */
  accent?: string;
  /** 角拖动是否保持宽高比例. 默认 true, 兼容上传 / 输出等媒体节点 */
  keepAspectRatio?: boolean;
  /** 缩放进行中回调 (可选, 一般无需) */
  onResize?: (e: any, params: ResizeParams) => void;
  /** 缩放结束回调：用于节点在最终尺寸落定后同步 ReactFlow handle 坐标 */
  onResizeEnd?: (e: any, params: ResizeParams) => void;
}

const POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export default function ResizableCorners({
  selected,
  minWidth = 160,
  minHeight = 100,
  maxWidth,
  maxHeight,
  accent = '#5eead4',
  keepAspectRatio = true,
  onResize,
  onResizeEnd,
}: Props) {
  const { theme } = useThemeStore();
  const isDark = theme === 'dark';

  // 未选中: 完全不渲染 (节点视图保持纯净)
  if (!selected) return null;

  const themeStyle = 'tech';
  const themeMode = isDark ? 'dark' : 'light';
  const styleVars = { ['--t8-resize-accent' as any]: accent } as React.CSSProperties;

  return (
    <>
      {POSITIONS.map((p) => (
        <NodeResizeControl
          key={p}
          position={p}
          keepAspectRatio={keepAspectRatio}
          minWidth={minWidth}
          minHeight={minHeight}
          maxWidth={maxWidth}
          maxHeight={maxHeight}
          onResize={onResize}
          onResizeEnd={onResizeEnd}
          className={`t8-resize-handle t8-resize-handle--${themeStyle} t8-resize-handle--${themeStyle}-${themeMode} t8-resize-handle--${p}`}
          style={styleVars}
        />
      ))}
    </>
  );
}
