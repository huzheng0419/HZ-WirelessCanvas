import { useRef } from 'react';
import { FileText, FileUp, X } from 'lucide-react';
import { ADAPT_DIRECTIONS, ADAPT_WELCOME_TITLE, type AdaptDirection } from '../data/scriptAdapt';

/**
 * 改编态的欢迎区。
 *
 * 结构照抄站点 `chat-welcome-root`（实机采集）：
 *   logo 40px（渐变图 + svg mask）→ 标题 16px/medium → 4 条指令行 h-39px。
 * 指令行**点击即生效**：直接把模板灌进输入框，没有确认按钮。
 */

/** 指令行左侧图标：全部取自站点 iconify libtv 图标集的 path 原值 */
const ICON_PATHS: Record<AdaptDirection['icon'], { d: string[]; viewBox: string; size: number }> = {
  // 魔法棒（强化剧本里情节冲突）
  wand: {
    viewBox: '0 0 16 16',
    size: 12.45,
    d: [
      'M13.5 2c.28 0 .5.22.5.5v3.2c0 .77-.35 1.5-.95 1.97l-3.68 2.89.3.3c.49.49.43 1.3-.11 1.73-.85.68-2.05.74-2.96.14l-.53-.35-1.6 1.6a1.73 1.73 0 0 1-2.45-2.44l1.6-1.61-.35-.53c-.6-.9-.54-2.11.14-2.96.43-.54 1.24-.6 1.74-.1l.3.3 2.88-3.68A2.5 2.5 0 0 1 10.3 2zM4.44 7.05a.17.17 0 0 0-.25.02 1.5 1.5 0 0 0-.08 1.78l.58.87c.13.2.1.46-.07.63l-1.9 1.9a.73.73 0 0 0 1.04 1.03l1.9-1.9a.5.5 0 0 1 .63-.06l.87.58c.54.36 1.26.32 1.78-.09l.02-.03a.2.2 0 0 0 0-.22zM10.3 3c-.46 0-.9.21-1.18.57L6.15 7.35l2.5 2.5 3.78-2.97c.36-.28.57-.72.57-1.18V3z',
    ],
  },
  // 向内收拢（浓缩剧本）
  collapse: {
    viewBox: '0 0 16 16',
    size: 12.1,
    d: [
      'M7.68 11.11a.5.5 0 0 1 .67.04l2 2a.5.5 0 1 1-.7.7L8 12.21l-1.65 1.64a.5.5 0 1 1-.7-.7l2-2zm5.82-2.44a.5.5 0 0 1 0 1h-11a.5.5 0 0 1 0-1zm0-2.34a.5.5 0 0 1 0 1h-11a.5.5 0 0 1 0-1zM9.65 2.15a.5.5 0 1 1 .7.7l-2 2a.5.5 0 0 1-.7 0l-2-2a.5.5 0 1 1 .7-.7L8 3.79z',
    ],
  },
  // 向外展开（基于我的设定扩写剧本）
  expand: {
    viewBox: '0 0 16 16',
    size: 12,
    d: [
      'M8.32 13.89a.5.5 0 0 1-.67-.04l-2-2a.5.5 0 1 1 .7-.7L8 12.79l1.65-1.64a.5.5 0 1 1 .7.7l-2 2zm5.18-5.22a.5.5 0 0 1 0 1h-11a.5.5 0 0 1 0-1zm0-2.34a.5.5 0 0 1 0 1h-11a.5.5 0 0 1 0-1zM6.35 4.85a.5.5 0 1 1-.7-.7l2-2c.2-.2.5-.2.7 0l2 2a.5.5 0 1 1-.7.7L8 3.21z',
    ],
  },
  // 钩子（强化剧本里每集开头钩子）
  hook: {
    viewBox: '0 0 24 24',
    size: 16,
    d: [
      'M9.25 2A3.75 3.75 0 0 1 10 9.42v8.08a3 3 0 1 0 6 0v-3.69l-1.72 1.72a.75.75 0 1 1-1.06-1.06l3-3a.75.75 0 0 1 1.28.53v5.5a4.5 4.5 0 1 1-9 0V9.42A3.75 3.75 0 0 1 9.25 2m0 1.5a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5',
    ],
  },
};

function CommandIcon({ name }: { name: AdaptDirection['icon'] }) {
  const icon = ICON_PATHS[name];
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      <svg
        width={icon.size}
        height={icon.size}
        viewBox={icon.viewBox}
        aria-hidden="true"
        className="pointer-events-none shrink-0"
      >
        {icon.d.map((d, i) => (
          <path key={i} d={d} fill="currentColor" fillRule="evenodd" clipRule="evenodd" />
        ))}
      </svg>
    </span>
  );
}

/**
 * 模式 chip 的通用外壳（改编 / 执导共用一套尺寸配色，照抄站点）：
 *   bg-white/5 · rounded-lg · py-1 pl-1 pr-1.5 · text-[13px] font-medium · leading-5
 * 关闭按钮 aria-label 拼成「退出{label}」，与站点原值一致（退出剧本改编 / 退出导演执导）。
 */
export function ModeChip({
  icon,
  label,
  onClose,
}: {
  icon: React.ReactNode;
  label: string;
  onClose: () => void;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1 rounded-lg bg-white/[0.05] py-1 pl-1 pr-1.5 text-[13px] font-medium leading-5 text-white">
      <span className="flex size-5 shrink-0 items-center justify-center text-white/60">{icon}</span>
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label={`退出${label}`}
        title={`退出${label}`}
        className="flex size-4 shrink-0 items-center justify-center rounded text-white/60 transition-colors hover:text-white"
      >
        <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
          <path
            d="M10 5.29a.5.5 0 0 1 .71.7L8.71 8l2 2a.5.5 0 0 1-.7.71L8 8.71l-2 2a.5.5 0 0 1-.71-.7l2-2.01-2-2a.5.5 0 1 1 .7-.71l2.01 2z"
            fill="currentColor"
          />
        </svg>
      </button>
    </span>
  );
}

/**
 * 改编态的输入区标记。
 *
 * 站点是编辑器内部的富文本 node（`.node-chatInlineTag`），本项目输入区是 textarea，
 * 降级为输入框上方的一行 chip —— 位置、配色、尺寸照抄站点。
 */
export function AdaptModeChip({ onClose }: { onClose: () => void }) {
  return (
    <ModeChip
      label="剧本改编"
      onClose={onClose}
      icon={
        <svg width={13.9} height={13.9} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
          {/* 铅笔 */}
          <path
            d="M10.33 2.86A2.93 2.93 0 0 1 14.47 7l-7.01 7.02q-.27.26-.64.32l-3.9.65a.5.5 0 0 1-.58-.57l.65-3.9q.07-.38.33-.64zm-6.3 7.73-.05.09-.54 3.21 3.22-.53.09-.05 5.93-5.93-2.73-2.72zm9.73-7.02a1.93 1.93 0 0 0-2.72 0l-.38.38 2.72 2.73.38-.39a1.9 1.9 0 0 0 0-2.72"
            fill="currentColor"
            fillRule="evenodd"
            clipRule="evenodd"
          />
          {/* 四角星 */}
          <path
            d="M4 1.33q.25.01.36.25l.47 1.21q.1.28.38.38l1.2.47a.39.39 0 0 1 0 .72l-1.2.47a.7.7 0 0 0-.38.38l-.47 1.2a.39.39 0 0 1-.72 0l-.47-1.2a.7.7 0 0 0-.38-.38l-1.2-.47a.39.39 0 0 1 0-.72l1.2-.47q.28-.1.38-.38l.47-1.2q.1-.25.36-.26"
            fill="currentColor"
          />
        </svg>
      }
    />
  );
}

/** 已上传的剧本原文（只保留展示需要的元信息，正文由调用方持有） */
export interface AdaptScriptMeta {
  name: string;
  chars: number;
}

/**
 * 「上传剧本」入口。
 *
 * 实测站点把它放在**输入区内**、紧挨着「剧本改编」chip（富文本里的一枚 inline tag），
 * 不在欢迎区。所以这里单独做成一个 chip，由 AgentPanel 渲染在模式 chip 同一行。
 */
export function AdaptScriptUpload({
  script,
  onUpload,
  onClear,
  error,
}: {
  script: AdaptScriptMeta | null;
  onUpload: (file: File) => void;
  onClear: () => void;
  error: string;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      {script ? (
        <span className="flex min-w-0 items-center gap-1 rounded-lg bg-white/[0.05] py-1 pl-1.5 pr-1 text-[13px] leading-5 text-white/75">
          <FileText size={12} className="shrink-0 opacity-60" />
          <span className="min-w-0 truncate" title={script.name}>
            {script.name}
          </span>
          <span className="shrink-0 text-white/35">{script.chars.toLocaleString()} 字</span>
          <button
            type="button"
            onClick={onClear}
            aria-label="移除剧本原文"
            title="移除剧本原文"
            className="flex size-4 shrink-0 items-center justify-center rounded text-white/50 transition-colors hover:text-white"
          >
            <X size={11} />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          aria-label="上传剧本"
          title="支持 .txt / .md / .docx / .pdf，上传后随消息一并发给助手"
          className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-white/[0.05] px-2 text-[13px] leading-5 text-white/70 transition-colors hover:bg-white/[0.1] hover:text-white"
        >
          <FileUp size={12} className="shrink-0 opacity-70" />
          上传剧本
        </button>
      )}
      {error && (
        /* 不能 shrink-0：提示语有长有短（字体缺字符映射那条比「已截断」长两倍多），
           固定不收缩会顶出面板右边缘。让它自己收缩换行 —— 中文按字断行，不需要额外处理。 */
        <span className="min-w-0 text-[11px] leading-4 text-amber-300/85">{error}</span>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.md,.markdown,.docx,.pdf"
        className="hidden"
        aria-label="选择剧本原文文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onUpload(file);
        }}
      />
    </>
  );
}

interface ScriptAdaptWelcomeProps {
  onPick: (direction: AdaptDirection) => void;
}

export default function ScriptAdaptWelcome({ onPick }: ScriptAdaptWelcomeProps) {
  return (
    <div className="flex w-full flex-col items-center gap-6 pb-4" data-script-adapt-welcome>
      <div className="flex w-full flex-col items-center gap-3">
        <span
          aria-hidden="true"
          className="block size-10 shrink-0 bg-cover bg-center"
          style={{
            backgroundImage: 'url(/libtv-assets/welcome/pencil-ai-gradient.png)',
            mask: 'url(/libtv-assets/welcome/pencil-ai-filled.svg) center center / contain no-repeat',
            WebkitMask: 'url(/libtv-assets/welcome/pencil-ai-filled.svg) center center / contain no-repeat',
          }}
        />
        <p className="max-w-full truncate px-1.5 text-center text-[16px] font-medium leading-6 text-white">
          {ADAPT_WELCOME_TITLE}
        </p>
      </div>

      {/* 4 条指令行：点击即生效，没有确认按钮。
          「上传剧本」不在这一块 —— 站点把它放在输入区里（见 AdaptScriptUpload）。 */}
      <div className="flex w-full flex-col">
        {ADAPT_DIRECTIONS.map((direction) => (
          <button
            key={direction.key}
            type="button"
            title={direction.action}
            onClick={() => onPick(direction)}
            className="flex h-[39px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14px] leading-[22px] text-white/60 transition-colors hover:bg-white/[0.06]"
          >
            <CommandIcon name={direction.icon} />
            <span className="min-w-0 flex-1 truncate">{direction.action}</span>
            <img alt="" src="/libtv-assets/welcome/arrow.svg" className="size-4 shrink-0 invert" />
          </button>
        ))}
      </div>
    </div>
  );
}
