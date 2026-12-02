import { useState } from 'react';
import { IMAGE_PRESET_GROUPS, IMAGE_PRESETS, type ImagePreset } from '../../data/imagePresets';

const INPUT_LABEL: Record<ImagePreset['input'], string> = {
  image: '需要当前图像',
  prompt: '需要文字描述',
  any: '需要图像或描述',
};

export function isImagePresetAvailable(preset: ImagePreset, hasImage: boolean, hasText: boolean) {
  if (preset.input === 'image') return hasImage;
  if (preset.input === 'prompt') return hasText;
  return hasImage || hasText;
}

interface ImagePresetMenuProps {
  hasImage: boolean;
  hasText: boolean;
  disabled?: boolean;
  onPick: (preset: ImagePreset, options: Record<string, string>, emotion: string) => void;
}

export default function ImagePresetMenu({ hasImage, hasText, disabled, onPick }: ImagePresetMenuProps) {
  const [hovered, setHovered] = useState<ImagePreset | null>(null);
  const [configuring, setConfiguring] = useState<ImagePreset | null>(null);
  const [options, setOptions] = useState<Record<string, string>>({});
  const [emotion, setEmotion] = useState('');

  const handlePick = (preset: ImagePreset) => {
    if (!preset.options && !preset.emotions) {
      onPick(preset, {}, '');
      return;
    }
    setConfiguring(preset);
    setOptions(Object.fromEntries((preset.options || []).map((option) => [option.key, option.default])));
    setEmotion('');
  };

  const chipClass = (active: boolean) => `rounded-md border px-1.5 py-0.5 text-[10px] ${
    active ? 'border-[var(--t8-accent)] text-[var(--t8-accent)]' : 'border-[var(--t8-border)] text-[var(--t8-text-muted)] hover:text-[var(--t8-text-main)]'
  }`;

  return (
    <div className="t8-image-v4-toolbar-pop flex items-start gap-2 rounded-2xl border border-[var(--t8-border)] bg-[var(--t8-bg-node)] p-2 text-[var(--t8-text-main)] shadow-[var(--t8-node-shadow)]">
      {IMAGE_PRESET_GROUPS.map((group) => (
        <div key={group.id} className="w-[150px]">
          <div className="px-2 py-1.5 text-[11px] font-semibold text-[var(--t8-text-dim)]">{group.label}</div>
          {IMAGE_PRESETS.filter((preset) => preset.group === group.id).map((preset) => {
            const Icon = preset.icon;
            return (
              <button
                key={preset.scene}
                type="button"
                disabled={disabled || !isImagePresetAvailable(preset, hasImage, hasText)}
                onClick={() => handlePick(preset)}
                onMouseEnter={() => setHovered(preset)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--t8-bg-panel-muted)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <Icon size={14} className="shrink-0 opacity-70" />
                <span className="truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>
      ))}
      <div className="w-[220px] shrink-0 self-stretch rounded-xl border border-[var(--t8-border)] bg-[var(--t8-bg-panel-muted)] p-3 text-[11px] leading-relaxed text-[var(--t8-text-muted)]">
        {configuring ? (
          <div className="flex h-full max-h-[320px] flex-col">
            <div className="text-xs font-semibold text-[var(--t8-text-main)]">{configuring.label}</div>
            <div className="nowheel mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {configuring.options?.map((option) => (
                <div key={option.key}>
                  <div className="mb-1 text-[10px] text-[var(--t8-text-dim)]">{option.title}</div>
                  <div className="flex flex-wrap gap-1">
                    {option.choices.map((choice) => (
                      <button key={choice} type="button" className={chipClass(options[option.key] === choice)} onClick={() => setOptions((prev) => ({ ...prev, [option.key]: choice }))}>
                        {choice}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {configuring.emotions && (
                <div>
                  <div className="mb-1 text-[10px] text-[var(--t8-text-dim)]">情绪（可选）</div>
                  <div className="flex flex-wrap gap-1">
                    {configuring.emotions.map((item) => (
                      <button key={item} type="button" className={chipClass(emotion === item)} onClick={() => setEmotion((prev) => (prev === item ? '' : item))}>
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-2 flex gap-1.5">
              <button type="button" className="flex-1 rounded-lg border border-[var(--t8-border)] py-1 text-[11px]" onClick={() => setConfiguring(null)}>返回</button>
              <button type="button" disabled={disabled} className="flex-1 rounded-lg border border-[var(--t8-accent)] py-1 text-[11px] text-[var(--t8-accent)] disabled:opacity-40" onClick={() => onPick(configuring, options, emotion)}>生成</button>
            </div>
          </div>
        ) : hovered ? (
          <>
            <div className="text-xs font-semibold text-[var(--t8-text-main)]">{hovered.label}</div>
            <p className="mt-2">{hovered.explain}</p>
            <p className="mt-2 text-[10px]">
              {[INPUT_LABEL[hovered.input], hovered.planner && '先用 LLM 编导分镜'].filter(Boolean).join(' · ')}
            </p>
          </>
        ) : (
          <p>选择预设后基于当前图像直接生成，描述框中的文字会作为补充要求；标有「LLM 编导」的预设会先调用 API 设置中的 LLM 模型整理分镜。</p>
        )}
      </div>
    </div>
  );
}
