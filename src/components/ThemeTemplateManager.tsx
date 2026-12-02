import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Music2,
  Palette,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILT_IN_THEME_TEMPLATES,
  NEUMORPHISM_TEMPLATE_ID,
  getTemplateMode,
  getVisibleBuiltInTemplates,
  resolveThemeTemplate,
} from '../theme/defaultTemplates';
import { getThemeContrastWarnings } from '../theme/validateTheme';
import { useThemeUnlockStore } from '../stores/themeUnlock';
import type {
  LegacyThemeStyle,
  ThemeMode,
  ThemeMusic,
  ThemeMusicPreset,
  ThemeTemplate,
  ThemeTokens,
  ThemeVisuals,
} from '../theme/types';
import { useThemeStore } from '../stores/theme';

interface ThemeTemplateManagerProps {
  open: boolean;
  onClose: () => void;
}

const COLOR_FIELDS: Array<[keyof ThemeTokens, string]> = [
  ['appBg', '应用背景'],
  ['canvasBg', '画布背景'],
  ['panelBg', '面板'],
  ['panelBgElevated', '浮层'],
  ['panelBgMuted', '弱背景'],
  ['nodeBg', '节点'],
  ['nodeHeaderBg', '节点标题'],
  ['textMain', '主文字'],
  ['textMuted', '次文字'],
  ['textDim', '弱文字'],
  ['border', '边框'],
  ['borderStrong', '强边框'],
  ['accent', '主色'],
  ['accentHover', '主色悬停'],
  ['accentText', '主按钮文字'],
  ['secondary', '副色'],
  ['warning', '警告'],
  ['danger', '危险'],
  ['success', '成功'],
  ['gridDot', '网格点'],
  ['edge', '连线'],
  ['edgeSelected', '选中连线'],
  ['portText', '文本端口'],
  ['portImage', '图片端口'],
  ['portVideo', '视频端口'],
  ['portAudio', '音频端口'],
];

const TEXT_FIELDS: Array<[keyof ThemeTokens, string]> = [
  ['shadowPanel', '面板阴影'],
  ['shadowButton', '按钮阴影'],
  ['shadowStrong', '强阴影'],
  ['radiusPanel', '面板圆角'],
  ['radiusButton', '按钮圆角'],
  ['radiusNode', '节点圆角'],
  ['fontFamily', '正文字体'],
  ['displayFont', '标题字体'],
];

const VISUAL_STYLE_OPTIONS = [
  { value: 'fluent', label: 'Fluent Glass' },
  { value: 'romantic-comic', label: '少女漫画风' },
  { value: 'do-u-love-mi', label: 'DO U LOVE 咪' },
  { value: 'tech', label: '科技视觉' },
  { value: 'rh', label: 'RH 工作台' },
] as const;

const VISUAL_INTENSITY_OPTIONS = [
  { value: 'subtle', label: '轻量' },
  { value: 'medium', label: '标准' },
  { value: 'strong', label: '强识别' },
] as const;

const MUSIC_PRESET_OPTIONS: Array<{ value: ThemeMusicPreset; label: string }> = [
  { value: 'tech-pulse', label: '科技脉冲' },
  { value: 'rh-pulse', label: 'RH 脉冲' },
  { value: 'fluent-focus', label: 'Fluent Focus' },
];

const MAX_THEME_AUDIO_SIZE = 20 * 1024 * 1024;

function fallbackVisuals(legacyStyle: LegacyThemeStyle): ThemeVisuals {
  const isTech = legacyStyle !== 'tech' ? false : true;
  void isTech;
  return {
    style: 'tech',
    intensity: 'medium',
    iconPack: 'default',
    canvasPattern: 'circuit',
    nodeFrame: 'glass',
    headerMark: '',
  };
}

function visualDefaultsFor(style: ThemeVisuals['style'], legacyStyle: LegacyThemeStyle, prev?: ThemeVisuals): ThemeVisuals {
  void legacyStyle;
  if (style === 'rh') {
    return {
      ...fallbackVisuals(legacyStyle),
      ...(prev || {}),
      style,
      iconPack: 'default',
      canvasPattern: 'hub',
      nodeFrame: 'hub-card',
      headerMark: prev?.headerMark || 'RH',
    };
  }
  if (style === 'fluent') {
    return {
      ...fallbackVisuals(legacyStyle),
      ...(prev || {}),
      style,
      iconPack: 'fluent',
      canvasPattern: 'mica',
      nodeFrame: 'acrylic',
      headerMark: prev?.headerMark || 'Fluent',
    };
  }
  if (style === 'romantic-comic') {
    return {
      ...fallbackVisuals(legacyStyle),
      ...(prev || {}),
      style,
      iconPack: 'default',
      canvasPattern: 'screentone',
      nodeFrame: 'lace-panel',
      headerMark: prev?.headerMark || '少女漫画',
    };
  }
  if (style === 'do-u-love-mi') {
    return {
      ...fallbackVisuals(legacyStyle),
      ...(prev || {}),
      style,
      iconPack: 'default',
      canvasPattern: 'screentone',
      nodeFrame: 'lace-panel',
      headerMark: prev?.headerMark || 'DO U LOVE 咪',
    };
  }
  return {
    ...fallbackVisuals(legacyStyle),
    ...(prev || {}),
    style: 'tech',
    iconPack: 'default',
    canvasPattern: 'circuit',
    nodeFrame: 'glass',
    headerMark: prev?.headerMark || '',
  };
}

function fallbackMusic(legacyStyle: LegacyThemeStyle, visuals?: ThemeVisuals): ThemeMusic {
  void legacyStyle;
  const visualStyle = visuals?.style;
  if (visualStyle === 'fluent') {
    return {
      title: 'Fluent Focus',
      preset: 'fluent-focus',
      source: 'synth',
      volume: 0.12,
      bpm: 96,
      copyrightNote: 'Fluent style default synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (visualStyle === 'romantic-comic' || visualStyle === 'do-u-love-mi') {
    return {
      title: visualStyle === 'do-u-love-mi' ? 'Orange Cat Pop' : 'Petal Sparkle Loop',
      preset: 'fluent-focus',
      source: 'synth',
      volume: 0.10,
      bpm: visualStyle === 'do-u-love-mi' ? 92 : 88,
      copyrightNote: 'Soft built-in synth loop; replace with licensed audio URL if needed.',
    };
  }
  if (visualStyle === 'rh') {
    return {
      title: '潮鸣',
      preset: 'rh-pulse',
      source: 'synth',
      volume: 0.16,
      bpm: 104,
      copyrightNote: 'RH 风格默认音乐；可替换为已授权音频 URL。',
    };
  }
  return {
    title: 'Neon Circuit Pulse',
    preset: 'tech-pulse',
    source: 'synth',
    volume: 0.16,
    bpm: 112,
    copyrightNote: '科技风默认合成循环。',
  };
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function cleanId(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

function makeCustomCopy(template: ThemeTemplate): ThemeTemplate {
  const id = cleanId(`${template.id}-custom-${Date.now().toString(36)}`);
  return {
    ...deepClone(template),
    id,
    name: `${template.name} 副本`,
    builtIn: false,
    author: template.author || 'T8',
  };
}

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取音频失败'));
    reader.readAsDataURL(file);
  });
}

function downloadJson(template: ThemeTemplate) {
  const blob = new Blob([JSON.stringify({ ...template, builtIn: false }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${template.id || 't8-theme'}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function makePreviewStyle(tokens: ThemeTokens): CSSProperties {
  return {
    '--t8-bg-app': tokens.appBg,
    '--t8-bg-canvas': tokens.canvasBg,
    '--t8-bg-panel': tokens.panelBg,
    '--t8-bg-panel-elevated': tokens.panelBgElevated,
    '--t8-bg-panel-muted': tokens.panelBgMuted,
    '--t8-bg-node': tokens.nodeBg,
    '--t8-bg-node-header': tokens.nodeHeaderBg,
    '--t8-text-main': tokens.textMain,
    '--t8-text-muted': tokens.textMuted,
    '--t8-text-dim': tokens.textDim,
    '--t8-border': tokens.border,
    '--t8-border-strong': tokens.borderStrong,
    '--t8-accent': tokens.accent,
    '--t8-accent-hover': tokens.accentHover,
    '--t8-accent-text': tokens.accentText,
    '--t8-secondary': tokens.secondary,
    '--t8-warning': tokens.warning,
    '--t8-danger': tokens.danger,
    '--t8-success': tokens.success,
    '--t8-grid-dot': tokens.gridDot,
    '--t8-edge': tokens.edge,
    '--t8-edge-selected': tokens.edgeSelected,
    '--t8-port-text': tokens.portText,
    '--t8-port-image': tokens.portImage,
    '--t8-port-video': tokens.portVideo,
    '--t8-port-audio': tokens.portAudio,
    '--t8-shadow-panel': tokens.shadowPanel,
    '--t8-shadow-button': tokens.shadowButton,
    '--t8-shadow-strong': tokens.shadowStrong,
    '--t8-radius-panel': tokens.radiusPanel,
    '--t8-radius-button': tokens.radiusButton,
    '--t8-radius-node': tokens.radiusNode,
    '--t8-font-family': tokens.fontFamily,
    '--t8-display-font': tokens.displayFont,
  } as CSSProperties;
}

export default function ThemeTemplateManager({ open, onClose }: ThemeTemplateManagerProps) {
  const {
    theme,
    templateId,
    customTemplates,
    templatesPath,
    templatesError,
    setTemplate,
    setTheme,
    loadCustomTemplates,
    importTemplate,
    saveCustomTemplate,
    deleteCustomTemplate,
  } = useThemeStore();
  const unlockStore = useThemeUnlockStore();
  const visibleBuiltInTemplates = useMemo(
    () => getVisibleBuiltInTemplates((id) => unlockStore.isUnlocked(id)),
    [unlockStore],
  );
  const allTemplates = useMemo(
    () => [...visibleBuiltInTemplates, ...customTemplates],
    [visibleBuiltInTemplates, customTemplates],
  );
  const activeTemplate = resolveThemeTemplate(templateId, customTemplates);
  const [mode, setMode] = useState<ThemeMode>(theme);
  const [selectedId, setSelectedId] = useState(activeTemplate.id);
  const [editor, setEditor] = useState<ThemeTemplate>(() => deepClone(activeTemplate));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const musicFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    loadCustomTemplates();
  }, [open, loadCustomTemplates]);

  useEffect(() => {
    if (!open) return;
    const tpl = allTemplates.find((item) => item.id === selectedId);
    if (!tpl) return;
    setEditor(deepClone(tpl));
    setMode(theme);
  }, [open, selectedId, allTemplates, theme]);

  if (!open) return null;

  const selectedBuiltIn = !!editor.builtIn || BUILT_IN_THEME_TEMPLATES.some((tpl) => tpl.id === editor.id);
  const tokens = getTemplateMode(editor, mode).tokens;
  const visuals = editor.visuals || fallbackVisuals(editor.legacyStyle);
  const music = editor.music || fallbackMusic(editor.legacyStyle, visuals);
  const warnings = getThemeContrastWarnings(editor, mode);
  const currentModeActive = activeTemplate.id === editor.id && theme === mode;

  const setToken = (key: keyof ThemeTokens, value: string) => {
    setEditor((prev) => ({
      ...prev,
      modes: {
        ...prev.modes,
        [mode]: {
          tokens: {
            ...prev.modes[mode].tokens,
            [key]: value,
          },
        },
      },
    }));
  };

  const setVisual = <K extends keyof ThemeVisuals>(key: K, value: ThemeVisuals[K]) => {
    setEditor((prev) => ({
      ...prev,
      visuals: {
        ...fallbackVisuals(prev.legacyStyle),
        ...(prev.visuals || {}),
        [key]: value,
      },
    }));
  };

  const setMusic = (patch: Partial<ThemeMusic>) => {
    setEditor((prev) => {
      const baseVisuals = prev.visuals || fallbackVisuals(prev.legacyStyle);
      return {
        ...prev,
        music: {
          ...fallbackMusic(prev.legacyStyle, baseVisuals),
          ...(prev.music || {}),
          ...patch,
        },
      };
    });
  };

  const handleApply = () => {
    setTemplate(editor.id, mode);
    setTheme(mode);
    setMessage('已应用主题');
    window.setTimeout(() => setMessage(''), 1200);
  };

  const handleDuplicate = () => {
    const copy = makeCustomCopy(editor);
    setEditor(copy);
    setSelectedId(copy.id);
    setMessage('已复制为自定义模板，保存后生效');
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const withVisuals = { ...editor, visuals: editor.visuals || fallbackVisuals(editor.legacyStyle) };
      const withDefaults = { ...withVisuals, music: editor.music || fallbackMusic(editor.legacyStyle, withVisuals.visuals) };
      const payload = selectedBuiltIn ? makeCustomCopy(withDefaults) : { ...withDefaults, builtIn: false };
      const saved = await saveCustomTemplate(payload);
      setSelectedId(saved.id);
      setEditor(deepClone(saved));
      setMessage('主题已保存');
    } catch (e: any) {
      setError(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (selectedBuiltIn) return;
    if (!window.confirm(`删除自定义主题「${editor.name}」？`)) return;
    setSaving(true);
    setError('');
    try {
      await deleteCustomTemplate(editor.id);
      setSelectedId(activeTemplate.id === editor.id ? (visibleBuiltInTemplates[0]?.id || NEUMORPHISM_TEMPLATE_ID) : activeTemplate.id);
      setMessage('主题已删除');
    } catch (e: any) {
      setError(e?.message || '删除失败');
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (file?: File) => {
    if (!file) return;
    setSaving(true);
    setError('');
    try {
      const raw = JSON.parse(await file.text());
      const saved = await importTemplate(raw);
      setSelectedId(saved.id);
      setEditor(deepClone(saved));
      setMessage('主题已导入并应用');
    } catch (e: any) {
      setError(e?.message || '导入失败');
    } finally {
      setSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMusicFile = async (file?: File) => {
    if (!file) return;
    setError('');
    setMessage('');
    if (!file.type.startsWith('audio/')) {
      setError('请选择音频文件');
      if (musicFileInputRef.current) musicFileInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_THEME_AUDIO_SIZE) {
      setError('音频文件请控制在 20MB 以内');
      if (musicFileInputRef.current) musicFileInputRef.current.value = '';
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setMusic({
        title: file.name.replace(/\.[^.]+$/, '') || music.title,
        source: 'upload',
        url: dataUrl,
        copyrightNote: `用户上传音频：${file.name}`,
      });
      setMessage('音乐已上传，保存模板后生效');
      window.setTimeout(() => setMessage(''), 1800);
    } catch (e: any) {
      setError(e?.message || '读取音频失败');
    } finally {
      if (musicFileInputRef.current) musicFileInputRef.current.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[11000] flex items-center justify-center bg-black/60 backdrop-blur-sm px-modal-mask"
      style={{ zIndex: 11000 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[min(1120px,94vw)] h-[min(760px,92vh)] t8-panel overflow-hidden flex flex-col">
        <div className="shrink-0 flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--t8-border)' }}>
          <Palette size={18} />
          <div className="flex-1 min-w-0">
            <div className="text-base font-bold">主题模板</div>
            <div className="text-[11px]" style={{ color: 'var(--t8-text-muted)' }}>
              {templatesPath || 'D:\\zhenzhen\\theme-templates'}
            </div>
          </div>
          {message && (
            <span className="t8-chip px-2 py-1 text-[11px]">
              <Check size={12} /> {message}
            </span>
          )}
          <button className="t8-btn px-2 py-2" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-[250px_1fr_310px]">
          <aside className="border-r p-3 overflow-y-auto" style={{ borderColor: 'var(--t8-border)' }}>
            <div className="text-[11px] font-bold mb-2" style={{ color: 'var(--t8-text-muted)' }}>内置模板</div>
            {visibleBuiltInTemplates.map((tpl) => (
              <button
                key={tpl.id}
                className={`w-full text-left px-3 py-2 mb-2 t8-card ${selectedId === tpl.id ? 'ring-2' : ''}`}
                style={{ borderColor: selectedId === tpl.id ? 'var(--t8-border-strong)' : undefined }}
                onClick={() => setSelectedId(tpl.id)}
              >
                <div className="text-sm font-bold">{tpl.name}</div>
                <div className="text-[11px] mt-1 line-clamp-2" style={{ color: 'var(--t8-text-muted)' }}>{tpl.description}</div>
              </button>
            ))}
            <div className="text-[11px] font-bold mt-4 mb-2" style={{ color: 'var(--t8-text-muted)' }}>自定义模板</div>
            {customTemplates.length === 0 && (
              <div className="text-[11px] px-3 py-2 rounded" style={{ color: 'var(--t8-text-dim)', background: 'var(--t8-bg-panel-muted)' }}>
                暂无自定义模板
              </div>
            )}
            {customTemplates.map((tpl) => (
              <button
                key={tpl.id}
                className={`w-full text-left px-3 py-2 mb-2 t8-card ${selectedId === tpl.id ? 'ring-2' : ''}`}
                style={{ borderColor: selectedId === tpl.id ? 'var(--t8-border-strong)' : undefined }}
                onClick={() => setSelectedId(tpl.id)}
              >
                <div className="text-sm font-bold">{tpl.name}</div>
                <div className="text-[11px] mt-1 truncate" style={{ color: 'var(--t8-text-muted)' }}>{tpl.id}</div>
              </button>
            ))}
          </aside>

          <main className="p-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold">
                模板名称
                <input
                  className="t8-input mt-1 w-full px-3 py-2 text-sm"
                  value={editor.name}
                  onChange={(e) => setEditor((prev) => ({ ...prev, name: e.target.value }))}
                />
              </label>
              <label className="text-xs font-bold">
                兼容风格
                <select
                  className="t8-select mt-1 w-full px-3 py-2 text-sm"
                  value={editor.legacyStyle}
                  onChange={(e) => {
                    const legacyStyle = e.target.value === 'tech' ? 'tech' : 'tech';
                    setEditor((prev) => ({
                      ...prev,
                      legacyStyle,
                      music: prev.music || fallbackMusic(legacyStyle, prev.visuals),
                    }));
                  }}
                >
                  <option value="tech">科技风组件兼容</option>
                </select>
              </label>
              <label className="text-xs font-bold">
                视觉语言
                <select
                  className="t8-select mt-1 w-full px-3 py-2 text-sm"
                  value={visuals.style}
                  onChange={(e) => {
                    const style = e.target.value as ThemeVisuals['style'];
                    setEditor((prev) => {
                      const nextVisuals = visualDefaultsFor(style, prev.legacyStyle, prev.visuals);
                      return {
                        ...prev,
                        visuals: nextVisuals,
                        music: fallbackMusic(prev.legacyStyle, nextVisuals),
                      };
                    });
                  }}
                >
                  {VISUAL_STYLE_OPTIONS.filter((item) => {
                    // 门控主题未解锁时, 不暴露其视觉语言选项
                    if (unlockStore.isGated(item.value)) return unlockStore.isUnlocked(item.value);
                    return true;
                  }).map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold">
                装饰强度
                <select
                  className="t8-select mt-1 w-full px-3 py-2 text-sm"
                  value={visuals.intensity || 'medium'}
                  onChange={(e) => setVisual('intensity', e.target.value as ThemeVisuals['intensity'])}
                >
                  {VISUAL_INTENSITY_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold col-span-2">
                描述
                <input
                  className="t8-input mt-1 w-full px-3 py-2 text-sm"
                  value={editor.description || ''}
                  onChange={(e) => setEditor((prev) => ({ ...prev, description: e.target.value }))}
                />
              </label>
            </div>

            <div className="mt-4 t8-card p-3">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold">
                <Music2 size={14} />
                默认音乐主题
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-bold">
                  音乐名称
                  <input
                    className="t8-input mt-1 w-full px-3 py-2 text-sm"
                    value={music.title}
                    onChange={(e) => setMusic({ title: e.target.value })}
                  />
                </label>
                <label className="text-xs font-bold">
                  音乐预设
                  <select
                    className="t8-select mt-1 w-full px-3 py-2 text-sm"
                    value={music.preset}
                    onChange={(e) => setMusic({ preset: e.target.value as ThemeMusicPreset })}
                  >
                    {MUSIC_PRESET_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-bold">
                  播放来源
                  <select
                    className="t8-select mt-1 w-full px-3 py-2 text-sm"
                    value={music.source || 'synth'}
                    onChange={(e) => {
                      const source = e.target.value as ThemeMusic['source'];
                      setMusic({ source: source === 'url' || source === 'upload' ? source : 'synth' });
                    }}
                  >
                    <option value="synth">内置合成循环</option>
                    <option value="url">授权音频 URL</option>
                    <option value="upload">上传音乐</option>
                  </select>
                </label>
                <label className="text-xs font-bold">
                  音量
                  <input
                    className="mt-2 w-full"
                    type="range"
                    min="0"
                    max="0.5"
                    step="0.01"
                    value={music.volume ?? 0.16}
                    onChange={(e) => setMusic({ volume: Number(e.target.value) })}
                  />
                </label>
                {music.source === 'url' && (
                  <label className="text-xs font-bold col-span-2">
                    授权音频 URL
                    <input
                      className="t8-input mt-1 w-full px-3 py-2 text-sm"
                      value={music.url || ''}
                      onChange={(e) => setMusic({ url: e.target.value })}
                      placeholder="https://..."
                    />
                  </label>
                )}
                <div className="text-xs font-bold col-span-2">
                  上传音乐
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="t8-btn px-3 py-2 text-xs"
                      onClick={() => musicFileInputRef.current?.click()}
                    >
                      <Upload size={13} /> 选择音频
                    </button>
                    {music.source === 'upload' && music.url && (
                      <span className="t8-chip px-2 py-1 text-[11px]">已上传：{music.title}</span>
                    )}
                    <span className="text-[11px]" style={{ color: 'var(--t8-text-muted)' }}>
                      支持 mp3 / wav / ogg / m4a，20MB 内
                    </span>
                  </div>
                </div>
                <label className="text-xs font-bold col-span-2">
                  版权备注
                  <input
                    className="t8-input mt-1 w-full px-3 py-2 text-sm"
                    value={music.copyrightNote || ''}
                    onChange={(e) => setMusic({ copyrightNote: e.target.value })}
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center gap-2 mt-4">
              {(['light', 'dark'] as ThemeMode[]).map((m) => (
                <button
                  key={m}
                  className={`t8-btn px-3 py-1.5 text-xs ${mode === m ? 't8-btn-primary' : ''}`}
                  onClick={() => setMode(m)}
                >
                  {m === 'light' ? '白天模式' : '黑夜模式'}
                </button>
              ))}
              {currentModeActive && <span className="t8-chip px-2 py-1 text-[11px]">当前应用中</span>}
            </div>

            {warnings.length > 0 && (
              <div className="mt-4 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--t8-warning)', background: 'var(--t8-bg-panel-muted)' }}>
                <div className="font-bold flex items-center gap-1 mb-1"><AlertTriangle size={13} /> 可读性提醒</div>
                {warnings.map((w) => <div key={w} style={{ color: 'var(--t8-text-muted)' }}>{w}</div>)}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              {COLOR_FIELDS.map(([key, label]) => (
                <label key={key} className="text-[11px] font-bold">
                  {label}
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="color"
                      value={String(tokens[key]).startsWith('#') ? String(tokens[key]) : '#000000'}
                      onChange={(e) => setToken(key, e.target.value)}
                      className="w-9 h-9 rounded overflow-hidden border"
                      style={{ borderColor: 'var(--t8-border)' }}
                    />
                    <input
                      className="t8-input flex-1 px-2 py-2 text-xs font-mono"
                      value={String(tokens[key])}
                      onChange={(e) => setToken(key, e.target.value)}
                    />
                  </div>
                </label>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              {TEXT_FIELDS.map(([key, label]) => (
                <label key={key} className="text-[11px] font-bold">
                  {label}
                  <input
                    className="t8-input mt-1 w-full px-2 py-2 text-xs font-mono"
                    value={String(tokens[key])}
                    onChange={(e) => setToken(key, e.target.value)}
                  />
                </label>
              ))}
            </div>
          </main>

          <aside className="border-l p-4 overflow-y-auto" style={{ borderColor: 'var(--t8-border)' }}>
            <div className="text-xs font-bold mb-3">预览</div>
            <div
              className="t8-theme-preview t8-card p-3"
              data-theme-style={editor.legacyStyle}
              data-theme-mode={mode}
              data-theme-visual={visuals.style}
              data-theme-intensity={visuals.intensity || 'medium'}
              data-theme-node-frame={visuals.nodeFrame || 'glass'}
              style={{ ...makePreviewStyle(tokens), background: tokens.canvasBg }}
            >
              <div className="t8-panel p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm">{editor.name}</span>
                  <span className="t8-chip px-2 py-1 text-[10px]">{mode === 'light' ? '白天' : '黑夜'}</span>
                </div>
                <div className="mt-3 t8-node overflow-hidden">
                  <div className="t8-node-header px-3 py-2 text-xs font-bold">示例节点</div>
                  <div className="p-3 space-y-2">
                    <input className="t8-input w-full px-2 py-2 text-xs" placeholder="输入框文字" />
                    <div className="flex gap-2">
                      <button className="t8-btn t8-btn-primary px-3 py-1.5 text-xs">运行</button>
                      <button className="t8-btn px-3 py-1.5 text-xs">取消</button>
                    </div>
                    <div className="flex gap-2">
                      {[
                        ['image', tokens.portImage],
                        ['video', tokens.portVideo],
                        ['audio', tokens.portAudio],
                      ].map(([label, color]) => (
                        <span key={label} className="t8-chip px-2 py-1 text-[10px]" style={{ background: color as string }}>
                          {label}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {error && <div className="mt-3 text-xs text-red-400">{error}</div>}
            {templatesError && <div className="mt-3 text-xs text-amber-400">{templatesError}</div>}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button className="t8-btn t8-btn-primary px-3 py-2 text-xs" onClick={handleApply}>
                <Check size={14} /> 应用
              </button>
              <button className="t8-btn px-3 py-2 text-xs" onClick={handleDuplicate}>
                <Copy size={14} /> 复制
              </button>
              <button className="t8-btn px-3 py-2 text-xs" onClick={handleSave} disabled={saving}>
                <Save size={14} /> 保存
              </button>
              <button className="t8-btn px-3 py-2 text-xs" onClick={() => downloadJson({ ...editor, visuals, music })}>
                <Download size={14} /> 导出
              </button>
              <button className="t8-btn px-3 py-2 text-xs" onClick={() => fileInputRef.current?.click()}>
                <Upload size={14} /> 导入
              </button>
              <button
                className="t8-btn px-3 py-2 text-xs"
                onClick={handleDelete}
                disabled={selectedBuiltIn || saving}
                title={selectedBuiltIn ? '内置模板不可删除' : '删除自定义模板'}
              >
                <Trash2 size={14} /> 删除
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => handleImportFile(e.target.files?.[0])}
            />
            <input
              ref={musicFileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.ogg,.m4a"
              className="hidden"
              onChange={(e) => handleMusicFile(e.target.files?.[0])}
            />
          </aside>
        </div>
      </div>
    </div>
  );
}
