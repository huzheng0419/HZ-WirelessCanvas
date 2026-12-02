import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  Image as ImageIcon,
  LayoutGrid,
  Layers,
  Plus,
  Smile,
  SquareArrowOutUpRight,
  Users,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  EPISODE_MAX,
  EPISODE_MIN,
  GENRES,
  HOT_PRESETS,
  PRESET_FIELDS,
  PRESET_PROMPT_TEXT,
  STRUCTURES,
  buildSummaryLabel,
  emptyDraft,
  genreIcon,
  genreName,
  optionName,
  toSettingList,
  toggleOption,
  type PresetField,
  type PresetFieldKey,
  type PresetSelections,
  type PresetSettingRow,
  type ScriptPresetDraft,
} from '../data/scriptPreset';

export interface ScriptPresetResult {
  draft: ScriptPresetDraft;
  /** 回填到输入区的摘要，形如「玄幻修仙 · 20 集」 */
  summaryLabel: string;
  /** 同构站点的稀疏设定表：只含已填字段 */
  settingList: PresetSettingRow[];
  /** 随摘要回填的固定指令 */
  promptText: string;
}

interface ScriptPresetDialogProps {
  open: boolean;
  initial?: ScriptPresetDraft;
  onClose: () => void;
  onConfirm: (result: ScriptPresetResult) => void;
}

type TabKey = PresetFieldKey | 'episodes';

const TABS: Array<{ key: TabKey; name: string }> = [
  ...PRESET_FIELDS.map((f) => ({ key: f.fieldKey as TabKey, name: f.name })),
  { key: 'episodes', name: '剧本结构' },
];

/**
 * 底部胶囊的图标。
 * 站点每个胶囊左侧一个线性图标、右上角一个「展开」小图标；
 * 具体图形是站点自绘的 SVG，这里用 lucide 里语义最接近的替代（不复刻图形本身）。
 */
const TAB_ICON: Record<TabKey, LucideIcon> = {
  audience: Users,
  characters: Smile,
  era: Layers,
  highlights: Anchor,
  visualStyle: ImageIcon,
  episodes: LayoutGrid,
};

/** 页签右侧显示的值：自动 / 已选名称 / N 集[ · 结构名] */
const tabValue = (draft: ScriptPresetDraft, tab: TabKey): string => {
  if (tab === 'episodes') {
    // 集数放前面（它是这个胶囊的主语义），结构名跟在后面。
    // 没选结构时只报集数，不写「· 自动」—— 「自动」在别的胶囊里表示「不指定」，
    // 这里用同一个词会让人以为结构也被显式设定过。
    const structure = draft.structureKey
      ? STRUCTURES.find((s) => s.key === draft.structureKey)?.name
      : null;
    return structure ? `${draft.episodeCount} 集 · ${structure}` : `${draft.episodeCount} 集`;
  }
  const field = PRESET_FIELDS.find((f) => f.fieldKey === tab);
  if (!field) return '自动';
  const picked = draft.selections[tab] ?? [];
  if (picked.length === 0) return '自动';
  return picked.map((k) => optionName(tab, k)).join('、');
};

export default function ScriptPresetDialog({ open, initial, onClose, onConfirm }: ScriptPresetDialogProps) {
  const [draft, setDraft] = useState<ScriptPresetDraft>(initial ?? emptyDraft());
  const [activeTab, setActiveTab] = useState<TabKey | null>(null);
  const [showHotPresets, setShowHotPresets] = useState(true);
  const [pickingFusion, setPickingFusion] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const genreRefs = useRef(new Map<string, HTMLButtonElement>());
  const tabsWrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setDraft(initial ?? emptyDraft());
      setActiveTab(null);
      setPickingFusion(false);
      setActivePreset(null);
    }
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 浮层开着时 Esc 只收浮层。直接关掉整个设定器会把用户刚填的选项一起丢掉
      if (activeTab) {
        setActiveTab(null);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, activeTab]);

  /** 点浮层和胶囊以外的地方收起浮层（捕获阶段：优先于其它 click 处理） */
  useEffect(() => {
    if (!open || !activeTab) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // 胶囊自己负责开关，不能被这里先关一次再被 onClick 打开
      if (tabsWrapRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setActiveTab(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, activeTab]);

  /** 题材列表比可视区高，切题材（尤其点爆款预设）时把选中项滚进视野 */
  useEffect(() => {
    if (!open || !draft.genreKey) return;
    genreRefs.current.get(draft.genreKey)?.scrollIntoView({ block: 'nearest' });
  }, [open, draft.genreKey]);

  const activeField = useMemo(
    () => PRESET_FIELDS.find((f) => f.fieldKey === activeTab) ?? null,
    [activeTab],
  );

  if (!open) return null;

  /**
   * 选项切换必须在 setDraft 的回调里算。
   * 如果先读渲染时的 `picked` 再算好数组传进来，同一帧内连点两项会互相覆盖
   * （两次点击读到的是同一份旧值，后一次把前一次顶掉）。
   */
  const toggleFieldOption = (fieldKey: PresetFieldKey, optionKey: string, maxSelect: number) =>
    setDraft((prev) => {
      const current = prev.selections[fieldKey] ?? [];
      return {
        ...prev,
        selections: { ...prev.selections, [fieldKey]: toggleOption(current, optionKey, maxSelect) } as PresetSelections,
      };
    });

  const handleGenreClick = (key: string) => {
    if (pickingFusion) {
      // 融合的就是「题材 A + 题材 B」，跟自己融合没有意义，直接忽略
      if (key === draft.genreKey) return;
      // 实测：站点在右侧候选列表里选完第二个题材后，列表**不收起**，
      // 只是把第二个圆换成那张图（可以继续换）。收起靠再点一次上面的融合圆形按钮。
      setDraft((prev) => ({ ...prev, fusionGenreKey: prev.fusionGenreKey === key ? null : key }));
      return;
    }
    setActivePreset(null);
    setDraft((prev) => ({ ...prev, genreKey: prev.genreKey === key ? null : key }));
  };

  const handleConfirm = () => {
    const summaryLabel = buildSummaryLabel(draft);
    if (!summaryLabel) return;
    onConfirm({
      draft,
      summaryLabel,
      settingList: toSettingList(draft.selections),
      promptText: PRESET_PROMPT_TEXT,
    });
  };

  const canConfirm = Boolean(draft.genreKey);
  const mainIcon = genreIcon(draft.genreKey);
  const fusionIcon = genreIcon(draft.fusionGenreKey);
  const mainName = genreName(draft.genreKey);
  const fusionName = genreName(draft.fusionGenreKey);
  /** 已经选了第二个题材：第二枚圆出现并与主圆交叠 */
  const fused = Boolean(draft.fusionGenreKey);

  // 实测：站点融合后 chip 是「玄幻修仙 + 悬疑推理 · 20 集」，这里跟它对齐
  const caption = pickingFusion
    ? mainName
      ? `选一个题材与「${mainName}」融合`
      : '先选主题材，再选融合题材'
    : fusionName
      ? `${mainName} + ${fusionName}`
      : mainName || '选择一个题材';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
      data-canvas-floating-ui="script-preset-backdrop"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClose}
    >
      <div
        className="flex h-[600px] max-h-[calc(100vh-3rem)] w-full max-w-[1040px] overflow-hidden rounded-2xl border border-white/[0.12] bg-[#1b1b1c] text-zinc-200 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        data-guide-pick-surface="script-preset"
      >
        {showHotPresets && (
          <aside className="flex w-[232px] shrink-0 flex-col border-r border-white/[0.08] bg-[#181819]">
            <div className="px-4 pb-2.5 pt-4 text-[15px] font-semibold text-zinc-100">爆款预设 Top 8</div>
            <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-3 [scrollbar-color:rgba(255,255,255,0.14)_transparent] [scrollbar-width:thin]">
              {HOT_PRESETS.map((preset, index) => {
                const thumb = genreIcon(preset.genreKey);
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => {
                      setActivePreset(preset.key);
                      setPickingFusion(false);
                      setDraft((prev) => ({ ...prev, genreKey: preset.genreKey }));
                    }}
                    data-guide-target={`script-hot-preset:${preset.key}`}
                    className={`group relative flex h-[54px] w-full items-center overflow-hidden rounded-lg border text-left transition-colors ${
                      activePreset === preset.key
                        ? 'border-white/70'
                        : 'border-white/[0.07] hover:border-white/30'
                    }`}
                    style={{ background: preset.tint }}
                  >
                    {/* 站点预设卡片 = 对应题材图铺满 + 左重右轻的暗色遮罩，文字压在上面 */}
                    {thumb && (
                      <img
                        src={thumb}
                        alt=""
                        className="absolute inset-0 size-full object-cover opacity-75 transition-opacity group-hover:opacity-95"
                        draggable={false}
                        loading="lazy"
                      />
                    )}
                    <span className="absolute inset-0 bg-gradient-to-r from-black/78 via-black/45 to-black/10" />
                    <span className="relative flex min-w-0 items-center gap-2 px-3">
                      <span className="shrink-0 text-[12px] tabular-nums text-white/80">({index + 1})</span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-white/92">{preset.name}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between px-5 pb-1 pt-4">
            <div className="text-[15px] font-semibold text-zinc-100">剧本设定器</div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              data-guide-target="script-preset-close"
              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X size={18} />
            </button>
          </header>

          <div className="flex min-h-0 flex-1">
            <div className="w-[172px] shrink-0 overflow-y-auto py-1 pl-3 pr-1 [scrollbar-color:rgba(255,255,255,0.14)_transparent] [scrollbar-width:thin]">
              {GENRES.map((genre) => {
                // 左栏永远标主题材（实测：进入融合选题后左栏仍然亮着主题材，
                // 第二个题材只在右栏里标 ▸，否则两栏都亮会分不清谁是主谁是副）
                const active = draft.genreKey === genre.key;
                const isFusionPartner = fused && draft.fusionGenreKey === genre.key;
                const icon = genreIcon(genre.key);
                return (
                  <button
                    key={genre.key}
                    type="button"
                    ref={(node) => {
                      if (node) genreRefs.current.set(genre.key, node);
                      else genreRefs.current.delete(genre.key);
                    }}
                    onClick={() => handleGenreClick(genre.key)}
                    className={`mb-0.5 flex h-10 w-full shrink-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors ${
                      active ? 'text-white' : 'text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300'
                    }`}
                  >
                    {/* 站点是 32px 圆形题材图；未选中的明显压暗，选中项才亮起来。
                        被选作融合伙伴的题材保持亮图，但用「＋」标出来（不是主题材的 ▸）。
                        「其他」无图，用首字兜底 */}
                    {icon ? (
                      <img
                        src={icon}
                        alt=""
                        className={`size-8 shrink-0 rounded-full object-cover transition-opacity ${
                          active || isFusionPartner ? 'opacity-100' : 'opacity-45'
                        }`}
                        draggable={false}
                        loading="lazy"
                      />
                    ) : (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[12px] text-zinc-300">
                        {genre.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{genre.name}</span>
                    {active && <span className="shrink-0 text-[10px] text-white/70">▸</span>}
                    {isFusionPartner && !active && <span className="shrink-0 text-[11px] text-cyan-300/80">+</span>}
                  </button>
                );
              })}
            </div>

            {/* 中央：题材圆。
                实测站点（1080 截图 + DOM 量测）：
                - 未融合：一枚大圆 + 压在右下、约 120px 的「融合题材」按钮
                - 点开后：第二枚**同尺寸的圆从右侧滑出、与主圆交叠约 1/5**，
                  右上角出现 × 移除；右侧那一栏同时换成「带缩略图的候选题材列表」。
                所以融合不是「把大圆的图换掉」，是「两个圆并排交叠」——这才是看得见融合的原因。 */}
            <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center px-2">
              <div className="relative flex w-full max-w-[430px] items-center justify-center">
                {/* 主圆 */}
                <div className={`relative shrink-0 transition-[width] duration-200 ${fused ? 'w-[56%]' : 'w-[72%]'}`}>
                  <div className="relative aspect-square w-full overflow-hidden rounded-full bg-[#232325] shadow-[0_0_60px_rgba(0,0,0,0.5)] ring-1 ring-white/[0.09]">
                    {mainIcon ? (
                      <img
                        src={mainIcon}
                        alt=""
                        className="size-full object-cover"
                        draggable={false}
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-[40px] text-zinc-600">
                        {mainName ? mainName.slice(0, 1) : ''}
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/10" />
                  </div>

                  {/* 未融合时的入口：压在主圆右下的虚线小圆 */}
                  {!fused && (
                    <button
                      type="button"
                      onClick={() => {
                        // 与胶囊浮层互斥，避免两块面板压在一起
                        setActiveTab(null);
                        setPickingFusion(true);
                      }}
                      data-guide-target="script-fusion"
                      aria-label="融合题材"
                      title="再选一个题材，与主题材混合"
                      className={`absolute left-[86%] top-[52%] flex size-[120px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-0.5 rounded-full border border-dashed text-center transition-colors ${
                        pickingFusion
                          ? 'border-cyan-300/90 bg-cyan-400/15 text-cyan-100'
                          : 'border-white/30 bg-[#1c1c1e]/85 text-zinc-300 hover:border-white/55 hover:text-white'
                      }`}
                    >
                      <Plus size={16} className="shrink-0" />
                      <span className="text-[11px] leading-tight">{pickingFusion ? '选题材' : '融合题材'}</span>
                    </button>
                  )}
                </div>

                {/* 融合态：第二枚圆，负 margin 造成交叠 */}
                {fused && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab(null);
                      setPickingFusion((v) => !v);
                    }}
                    data-guide-target="script-fusion"
                    aria-label={`融合题材：${fusionName}`}
                    title={pickingFusion ? '收起题材列表' : '点一下换成别的题材，点右上角 × 移除'}
                    className={`relative -ml-[11%] aspect-square w-[56%] shrink-0 overflow-hidden rounded-full bg-[#232325] shadow-[0_0_50px_rgba(0,0,0,0.55)] transition-[box-shadow] ${
                      pickingFusion ? 'ring-2 ring-cyan-300/80' : 'ring-1 ring-white/[0.16] hover:ring-white/30'
                    }`}
                  >
                    {fusionIcon ? (
                      <img src={fusionIcon} alt="" className="size-full object-cover" draggable={false} loading="lazy" />
                    ) : (
                      <span className="flex size-full items-center justify-center text-[24px] text-zinc-500">
                        {fusionName ? fusionName.slice(0, 1) : '?'}
                      </span>
                    )}
                    <span className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/15" />
                  </button>
                )}

                {/* × 移除：贴在第二枚圆的右上角外侧（实测站点就在这个位置） */}
                {fused && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft((prev) => ({ ...prev, fusionGenreKey: null }));
                      setPickingFusion(false);
                    }}
                    aria-label="移除融合题材"
                    className="absolute right-0 top-0 z-10 flex size-6 items-center justify-center rounded-full bg-black/85 text-white/85 ring-1 ring-white/30 transition-colors hover:bg-black hover:text-white"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="mt-2 h-4 text-center text-[11px] text-zinc-600">{caption}</div>
            </div>

            {/* 右栏只留给「融合题材」的候选列表；选项面板走胶囊上方的浮层。
                两套内容原本抢同一块地方，点着融合列表再点胶囊就会互相遮挡。
                这一栏仍然始终渲染（不展开时留空），否则展开融合列表时中央的圆会被挤小、
                位置跳动 —— 这是之前就定下的布局硬约束，别改成条件渲染。 */}
            <div className={`w-[236px] shrink-0 px-3 py-2 ${pickingFusion ? 'border-l border-white/[0.08]' : ''}`}>
              {/* 融合选题时：文字在左、32px 圆形缩略图在右、当前项前面带 ▸（实测站点形态）。 */}
              {pickingFusion && (
                <div className="flex h-full flex-col" data-guide-target="script-fusion-list">
                  <div className="mb-1.5 shrink-0 text-[11px] text-zinc-500">
                    {mainName ? `与「${mainName}」融合` : '选择第二个题材'}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:rgba(255,255,255,0.14)_transparent] [scrollbar-width:thin]">
                    {GENRES.filter((genre) => genre.key !== draft.genreKey).map((genre) => {
                      const icon = genreIcon(genre.key);
                      const active = draft.fusionGenreKey === genre.key;
                      return (
                        <button
                          key={genre.key}
                          type="button"
                          onClick={() => handleGenreClick(genre.key)}
                          data-guide-target={`script-fusion-genre:${genre.key}`}
                          className={`mb-0.5 flex h-12 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] transition-colors ${
                            active ? 'bg-white/[0.08] text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                          }`}
                        >
                          <span className="shrink-0 text-[10px] text-white/50">{active ? '▸' : ''}</span>
                          <span className="min-w-0 flex-1 truncate">{genre.name}</span>
                          {icon ? (
                            <img
                              src={icon}
                              alt=""
                              className={`size-8 shrink-0 rounded-full object-cover ${active ? 'opacity-100' : 'opacity-60'}`}
                              draggable={false}
                              loading="lazy"
                            />
                          ) : (
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[11px]">
                              {genre.name.slice(0, 1)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 胶囊外框是浮层的定位父级：浮层用 bottom-full 贴在胶囊上方。
              左右用 left-4 / right-4 对齐这一行的 px-4，也就是横跨整条胶囊行。
              早先是「跟着被点的胶囊左边缘」弹一个 360px 的小面板，靠右的胶囊会把面板推到
              右栏（融合题材列表）那一侧，看着像被融合窗口挡住 —— 固定整行宽度就没有这个位移了。 */}
          <div ref={tabsWrapRef} className="relative border-t border-white/[0.08] px-4 pb-1 pt-3">
            {activeTab && (
              <div
                ref={popoverRef}
                role="dialog"
                aria-label={TABS.find((tab) => tab.key === activeTab)?.name}
                data-guide-target="script-tab-popover"
                style={{ maxHeight: 'min(340px, 52vh)' }}
                className="absolute bottom-full left-4 right-4 z-20 mb-2 overflow-y-auto rounded-xl border border-white/[0.12] bg-[#242426] p-3.5 shadow-[0_18px_50px_rgba(0,0,0,0.55)] [scrollbar-color:rgba(255,255,255,0.14)_transparent] [scrollbar-width:thin]"
              >
                {activeField && (
                  <FieldPanel
                    field={activeField}
                    picked={draft.selections[activeField.fieldKey] ?? []}
                    onToggle={(optionKey) =>
                      toggleFieldOption(activeField.fieldKey, optionKey, activeField.maxSelect)
                    }
                  />
                )}
                {activeTab === 'episodes' && (
                  <EpisodesPanel draft={draft} onChange={(next) => setDraft((prev) => ({ ...prev, ...next }))} />
                )}
              </div>
            )}

            <div className="grid grid-cols-6 gap-1.5">
              {TABS.map((tab) => {
                const Icon = TAB_ICON[tab.key];
                const value = tabValue(draft, tab.key);
                return (
                  <button
                    key={tab.key}
                    type="button"
                    data-guide-target={tab.key === 'episodes' ? 'script-episodes' : `script-field:${tab.key}`}
                    data-filled={value === '自动' ? 'false' : 'true'}
                    /* 选中态的统一钩子：有的视觉主题给所有 button 上了皮肤（!important），
                       Tailwind 的 border-cyan-400 会被压掉，主题要靠这个属性补选中样式 */
                    data-active={activeTab === tab.key || undefined}
                    onClick={() => {
                      const next = activeTab === tab.key ? null : tab.key;
                      setActiveTab(next);
                      // 浮层和融合列表会抢占同一片区域（靠右的胶囊弹出来正好压在右栏上），
                      // 所以两者互斥：打开浮层就收起融合列表
                      if (next) setPickingFusion(false);
                    }}
                    className={`relative flex h-[58px] min-w-0 flex-col justify-center rounded-[10px] border px-2.5 text-left transition-colors ${
                      activeTab === tab.key
                        ? 'border-cyan-400/60 bg-cyan-400/10'
                        : 'border-white/[0.09] hover:border-white/25'
                    }`}
                  >
                    <SquareArrowOutUpRight
                      size={11}
                      className="absolute right-1.5 top-1.5 text-zinc-600"
                      aria-hidden="true"
                    />
                    {/* 「已设定」的标记只用内部元素表达（左侧竖条 + 值文字提亮），
                        不去改 button 自身的底色/边框 —— 主题会给 button 上 !important 皮肤，
                        那类改动在 7 套皮肤下有一半会被吃掉。span 不受影响。 */}
                    {value !== '自动' && (
                      <span
                        aria-hidden="true"
                        className="absolute left-[1px] top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-cyan-400/80"
                      />
                    )}
                    <span className="flex items-center gap-1.5">
                      <Icon size={14} className={value === '自动' ? 'shrink-0 text-zinc-500' : 'shrink-0 text-cyan-300/80'} />
                      <span className="truncate text-[11px] text-zinc-500">{tab.name}</span>
                    </span>
                    {/* 只有「剧本结构」这一格放宽到两行：
                        「20 集 · 非线性结构」在 124px 宽的胶囊里单行放不下，单行截断
                        只剩「20 集 · 非线…」，等于没告诉用户选了什么。两行时
                        18(名称行) + 30(值两行) = 48 < 58，胶囊高度锁死不变。
                        break-keep 让中文只在空格处断，否则「非线性结构」会被拆成
                        「非线性 / 结构」；「· 」用不换行空格黏住后半段，换行后读作
                        「20 集」/「· 非线性结构」，分隔符不会孤零零挂在行尾。

                        其余五格保持单行截断：多选值（如「小人物、打工人、…」）在
                        break-keep 下长词组不能断，两行反而只放得下两项，比单行更差。

                        值文字默认白色：设定器卡片是固定的深色，白色在任何「不给按钮换底」
                        的主题下都对。但 `neumorphism` / `do-u-love-mi` / `romantic-comic`
                        会把胶囊刷成浅色底（尤其浅色模式），白字压上去只有 1.2:1。
                        这三套皮肤各自在主题文件里把 `[data-tab-value="set"]` 改成
                        `var(--t8-text-main)`（token 跟着 light/dark 走），组件这里只负责
                        把状态暴露出来，不预设颜色。
                        不要改成「继承 button 的 color」：`fluent` 浅色模式给按钮设了深字
                        却没换背景（它假设按钮在浅面板上），深字压深色卡片同样看不见。 */}
                    {tab.key === 'episodes' ? (
                      <span
                        data-tab-value={value === '自动' ? 'auto' : 'set'}
                        className={`mt-0.5 line-clamp-2 break-keep pl-[20px] text-[12px] leading-[15px] ${
                          value === '自动' ? 'text-zinc-500' : 'text-white'
                        }`}
                      >
                        {value.replace(/· /g, '·\u00A0')}
                      </span>
                    ) : (
                      <span
                        data-tab-value={value === '自动' ? 'auto' : 'set'}
                        className={`mt-0.5 truncate pl-[20px] text-[12px] ${
                          value === '自动' ? 'text-zinc-500' : 'text-white'
                        }`}
                      >
                        {value}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <footer className="flex items-center justify-between gap-2 px-4 pb-3 pt-2">
            <button
              type="button"
              role="switch"
              aria-checked={showHotPresets}
              onClick={() => setShowHotPresets((v) => !v)}
              className="flex items-center gap-2"
            >
              <span
                className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors ${
                  showHotPresets ? 'bg-cyan-400' : 'bg-white/20'
                }`}
              >
                <span
                  className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-all ${
                    showHotPresets ? 'left-[16px]' : 'left-[2px]'
                  }`}
                />
              </span>
              <span className="text-[12px] text-zinc-400">展示爆款预设</span>
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-1.5 text-[13px] text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={!canConfirm}
                data-guide-target="script-preset-confirm"
                className="rounded-lg bg-cyan-400 px-4 py-1.5 text-[13px] font-medium text-zinc-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                确认
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

function FieldPanel({
  field,
  picked,
  onToggle,
}: {
  field: PresetField;
  picked: string[];
  onToggle: (optionKey: string) => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2.5 flex items-baseline gap-2">
        <span className="text-[13px] font-medium text-zinc-200">{field.name}</span>
        <span className="text-[11px] text-zinc-500">
          {field.maxSelect === 1 ? '单选' : `至多 ${field.maxSelect} 项`}
        </span>
        {picked.length > 0 && <span className="ml-auto text-[11px] text-zinc-500">已选 {picked.length}</span>}
      </div>
      {/* 等宽网格而不是自适应宽度的 chip：面板现在是整行宽，chip 会挤成一条参差的流，
          横平竖直的格子才扫得动（站点给的参照也是这种格子）。列数按面板宽度自动排。 */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
        {field.options.map((option) => {
          const active = picked.includes(option.key);
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => onToggle(option.key)}
              data-active={active || undefined}
              className={`flex h-9 items-center justify-center rounded-lg border px-2 text-[12px] transition-colors ${
                active
                  ? 'border-cyan-400/70 bg-cyan-400/10 text-cyan-100'
                  : 'border-white/[0.10] text-zinc-300 hover:border-white/30 hover:text-white'
              }`}
            >
              <span className="truncate">{option.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EpisodesPanel({
  draft,
  onChange,
}: {
  draft: ScriptPresetDraft;
  onChange: (next: Partial<ScriptPresetDraft>) => void;
}) {
  return (
    <div className="flex h-full flex-col gap-4">
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[12px] text-zinc-300">集数</span>
          <span className="text-[12px] text-zinc-200">{draft.episodeCount} 集</span>
        </div>
        <input
          type="range"
          min={EPISODE_MIN}
          max={EPISODE_MAX}
          value={draft.episodeCount}
          onChange={(event) => onChange({ episodeCount: Number(event.target.value) })}
          className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-cyan-400"
        />
      </div>
      <div>
        <div className="mb-2 text-[12px] text-zinc-300">剧本结构</div>
        <div className="flex flex-wrap gap-1.5">
          {STRUCTURES.map((item) => {
            const active = draft.structureKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onChange({ structureKey: active ? null : item.key })}
                data-active={active || undefined}
                className={`rounded-md border px-2.5 py-1 text-[12px] transition-colors ${
                  active
                    ? 'border-cyan-400/70 bg-cyan-400/10 text-cyan-100'
                    : 'border-white/[0.09] text-zinc-400 hover:border-white/30 hover:text-zinc-200'
                }`}
              >
                {item.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
