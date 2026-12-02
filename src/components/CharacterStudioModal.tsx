import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Columns2,
  Edit2,
  Grid2X2,
  ImagePlus,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react';

export type CharacterSource = 'mine' | 'official';

export interface CharacterProfile {
  id: string;
  name: string;
  gender: string;
  ageRange: string;
  culture: string;
  description: string;
  prompt: string;
  avatarUrl?: string;
  accent: string;
  source: CharacterSource;
  createdAt: number;
  updatedAt?: number;
  parameters?: Record<string, number | boolean | string>;
}

interface CharacterStudioModalProps {
  open: boolean;
  isDark: boolean;
  onClose: () => void;
  onUseCharacters?: (characters: CharacterProfile[]) => void;
}

const STORAGE_KEY = 't8-character-studio.v1';
const GENDERS = ['全部性别', '女性', '男性', '非二元'];
const AGES = ['全部年龄段', '儿童', '少年', '青年', '中年', '老年'];
const CULTURES = ['全部文化区域', '东亚', '东南亚', '欧洲', '北美', '架空世界'];

const STARTER_CHARACTERS: CharacterProfile[] = [
  {
    id: 'starter-mannequin',
    name: '标准人体模型',
    gender: '非二元',
    ageRange: '青年',
    culture: '架空世界',
    description: '用于快速创建新角色的基础人体轮廓。',
    prompt: '中性人体模型，正面全身站立，纯净背景，适合作为角色造型基础。',
    avatarUrl: '/vendor/a3d/characters/thumbs/mannequin.webp',
    accent: '#70757f',
    source: 'mine',
    createdAt: 0,
  },
  {
    id: 'starter-lin-yue',
    name: '古风女主 - 副本',
    gender: '女性',
    ageRange: '青年',
    culture: '东亚',
    description: '古风女主角色，浅色长裙与端庄站姿。',
    prompt: '青年女性，东亚面孔，浅色古风长裙，乌黑长发，正面全身站立，角色设定图。',
    avatarUrl: '/vendor/a3d/characters/thumbs/lily.webp',
    accent: '#d9c5ad',
    source: 'mine',
    createdAt: 0,
  },
  {
    id: 'starter-modern-girl',
    name: '现代女孩',
    gender: '女性',
    ageRange: '青年',
    culture: '东亚',
    description: '现代休闲穿搭角色，适合都市题材。',
    prompt: '青年女性，现代休闲卫衣与长裤，正面全身站立，写实角色卡。',
    avatarUrl: '/vendor/a3d/characters/thumbs/lily.png',
    accent: '#849bb3',
    source: 'mine',
    createdAt: 0,
  },
  {
    id: 'starter-modern-man',
    name: '现代男性',
    gender: '男性',
    ageRange: '青年',
    culture: '东亚',
    description: '现代正装男性角色，适合职场和悬疑题材。',
    prompt: '青年男性，现代深色西装，白色衬衫，正面全身站立，写实角色卡。',
    avatarUrl: '/vendor/a3d/characters/thumbs/xbot.webp',
    accent: '#4f5869',
    source: 'mine',
    createdAt: 0,
  },
];

const OFFICIAL_CHARACTERS: CharacterProfile[] = [
  {
    id: 'official-lin-yue',
    name: '林月',
    gender: '女性',
    ageRange: '青年',
    culture: '东亚',
    description: '宋制素色襦裙，温和克制的古代女主角。',
    prompt: '青年女性，东亚面孔，宋制素色襦裙，乌黑长发半挽，正面站立，服装结构与材质清晰。',
    avatarUrl: '/vendor/a3d/characters/thumbs/lily.webp',
    accent: '#e8b4a6',
    source: 'official',
    createdAt: 1,
  },
  {
    id: 'official-chen-ye',
    name: '陈野',
    gender: '男性',
    ageRange: '青年',
    culture: '东亚',
    description: '现代城市调查记者，深色夹克与帆布包。',
    prompt: '青年男性，东亚面孔，短黑发，深色工装夹克与帆布包，正面站立，写实角色设定图。',
    avatarUrl: '/vendor/a3d/characters/thumbs/xbot.webp',
    accent: '#8ca9c4',
    source: 'official',
    createdAt: 2,
  },
  {
    id: 'official-mara',
    name: 'Mara',
    gender: '女性',
    ageRange: '中年',
    culture: '欧洲',
    description: '复古科幻飞船领航员，皮革与金属细节。',
    prompt: '中年女性，欧洲面孔，短银灰发，复古科幻领航员制服，皮革与金属材质细节，正面角色卡。',
    avatarUrl: '/asset-files/director3d-v2/dummies/adult-female.jpg',
    accent: '#c8a9df',
    source: 'official',
    createdAt: 3,
  },
  {
    id: 'official-kai',
    name: 'Kai',
    gender: '非二元',
    ageRange: '少年',
    culture: '架空世界',
    description: '轻奇幻世界的信使，层叠布料与护符。',
    prompt: '少年角色，中性外观，轻奇幻信使服装，层叠布料与小型护符，正面站立，明亮均匀光照。',
    avatarUrl: '/asset-files/director3d-v2/dummies/teen-female.jpg',
    accent: '#9dcbb4',
    source: 'official',
    createdAt: 4,
  },
];

function readMine(): CharacterProfile[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return STARTER_CHARACTERS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : STARTER_CHARACTERS;
  } catch {
    return [];
  }
}

function makeId() {
  return `character-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function designPrompt(values: Record<string, number | boolean | string>) {
  const parts = [
    Number(values.skinTexture) > 0 ? `皮肤质感${values.skinTexture}%` : '',
    Number(values.faceBeauty) > 0 ? `脸部美颜${values.faceBeauty}%` : '',
    Number(values.faceTexture) > 0 ? `皮肤纹理${values.faceTexture}%` : '',
    Number(values.translucency) > 0 ? `皮肤透亮${values.translucency}%` : '',
    Number(values.blush) > 0 ? `自然红润${values.blush}%` : '',
    Number(values.whitening) > 0 ? `肤色提亮${values.whitening}%` : '',
    values.freckle ? '干净无明显斑点' : '',
    Number(values.bodyShape) > 0 ? `身材塑形${values.bodyShape}%` : '',
    Number(values.height) > 0 ? `身高比例${values.height}%` : '',
    Number(values.muscle) > 0 ? `肌肉线条${values.muscle}%` : '',
    typeof values.outfit === 'string' ? String(values.outfit) : '',
    typeof values.voice === 'string' ? `音色${values.voice}` : '',
  ].filter(Boolean);
  return parts.length ? `；造型参数：${parts.join('、')}。` : '';
}

function Avatar({ character, compact = false }: { character: CharacterProfile; compact?: boolean }) {
  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/15 ${compact ? 'h-12 w-12' : 'h-28 w-full'}`}
      style={{ background: `linear-gradient(145deg, ${character.accent}, #111827 88%)` }}
    >
      {character.avatarUrl ? (
        <img src={character.avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        <UserRound className="text-white/65" size={compact ? 23 : 46} strokeWidth={1.2} />
      )}
      {!compact && <span className="absolute inset-x-2 bottom-2 truncate text-center text-[10px] font-medium text-white/75">角色卡</span>}
    </div>
  );
}

type DesignSection = 'face' | 'body' | 'shape' | 'outfit' | 'voice';

function CharacterDesignEditor({
  character,
  isDark,
  onBack,
  onSave,
  onSaveAndAdd,
}: {
  character: CharacterProfile;
  isDark: boolean;
  onBack: () => void;
  onSave: (next: CharacterProfile) => void;
  onSaveAndAdd: (next: CharacterProfile) => void;
}) {
  const [section, setSection] = useState<DesignSection>('face');
  const [values, setValues] = useState<Record<string, number | boolean | string>>({
    skinTexture: character.parameters?.skinTexture ?? 0,
    faceBeauty: character.parameters?.faceBeauty ?? 0,
    faceTexture: character.parameters?.faceTexture ?? 0,
    translucency: character.parameters?.translucency ?? 0,
    blush: character.parameters?.blush ?? 0,
    whitening: character.parameters?.whitening ?? 0,
    freckle: character.parameters?.freckle ?? false,
    bodyShape: character.parameters?.bodyShape ?? 0,
    height: character.parameters?.height ?? 50,
    muscle: character.parameters?.muscle ?? 0,
    outfit: character.parameters?.outfit ?? '保持原服装',
    voice: character.parameters?.voice ?? '自然',
  });

  const setValue = (key: string, value: number | boolean | string) => setValues((current) => ({ ...current, [key]: value }));
  const nextCharacter = () => ({
    ...character,
    prompt: `${character.prompt.replace(/；造型参数：.*$/, '')}${designPrompt(values)}`,
    parameters: values,
    updatedAt: Date.now(),
  });
  const [generated, setGenerated] = useState(false);
  const sections: Array<{ id: DesignSection; label: string; icon: string }> = [
    { id: 'face', label: '脸部精修', icon: '◉' },
    { id: 'body', label: '脸部 & 身体特征', icon: '⌁' },
    { id: 'shape', label: '身材塑形', icon: '⌘' },
    { id: 'outfit', label: '服装造型', icon: '♢' },
    { id: 'voice', label: '音色音调', icon: '♧' },
  ];
  const sliderItems = [
    ['skinTexture', '质感橡皮', 0],
    ['faceBeauty', 'AI 美颜（脸部）', 0],
    ['faceTexture', '皮肤纹理（脸部）', 0],
    ['translucency', '皮肤透亮', 0],
    ['blush', '皮肤红润', 0],
    ['whitening', '皮肤美白', 0],
  ] as const;

  return (
    <div className={`fixed inset-0 z-[95] flex flex-col ${isDark ? 'bg-[#202020] text-white' : 'bg-zinc-100 text-zinc-900'}`}>
      <header className="flex h-[72px] items-center justify-between border-b border-white/10 px-6">
        <div className="flex items-center gap-4"><button type="button" aria-label="返回角色库" onClick={onBack} className="rounded-lg p-1 text-white/65 hover:bg-white/10"><ArrowLeft size={20} /></button><div><h2 className="text-2xl font-bold tracking-tight">{character.name}</h2><p className="mt-1 text-sm text-white/45">♀ · {character.ageRange} · {character.culture} · 古代</p></div></div>
        <button type="button" aria-label="关闭编辑器" onClick={onBack} className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"><X size={19} /></button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-[250px] shrink-0 border-r border-white/10 px-3 py-8"><div className="space-y-2">{sections.map((item, index) => <button key={`${item.label}-${index}`} type="button" onClick={() => setSection(item.id)} className={`flex w-full items-center gap-3 rounded-full px-4 py-3 text-left text-sm ${section === item.id ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/[0.06]'}`}><span className="w-4 text-center text-lg">{item.icon}</span><span>{item.label}</span>{index < 3 && <span className="ml-auto rounded bg-cyan-400/20 px-1 text-[10px] text-cyan-200">限免</span>}</button>)}</div></aside>
        <main className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,rgba(255,255,255,.05),transparent_52%)]"><div className="pointer-events-none absolute inset-0 opacity-25" style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,.25) 1px, transparent 1px)', backgroundSize: '18px 18px' }} /><div className="relative flex h-full w-full items-end justify-center"><div className="relative h-[min(74vh,560px)] w-[min(520px,70%)]"><img src={character.avatarUrl || '/vendor/a3d/characters/thumbs/lily.webp'} alt={character.name} className="h-full w-full object-contain drop-shadow-[0_25px_35px_rgba(0,0,0,.45)]" /><div className="absolute inset-x-[-16%] bottom-0 h-32 bg-gradient-to-t from-[#202020] via-[#202020]/90 to-transparent" /></div></div><div className="absolute bottom-7 left-1/2 flex -translate-x-1/2 items-center gap-8 text-white/70"><span className="text-xl">♙</span><span className="text-xl">♟</span></div></main>
        <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-white/10 px-6 py-7"><div className="mb-5 flex items-center gap-5 text-white/60"><span className="border-b-2 border-white pb-3 text-white">◉ 皮肤</span><span>◌</span><span>♨</span><span>◒</span><span>◌</span><span>♢</span></div>{section === 'face' ? <div className="space-y-5">{sliderItems.map(([key, label, initial]) => <label key={key} className="block"><div className="mb-2 flex justify-between text-sm"><span>{label}</span><span className="text-white/45">{Number(values[key] ?? initial)}</span></div><input type="range" min="0" max="100" value={Number(values[key] ?? initial)} onChange={(event) => { setValue(key, Number(event.target.value)); setGenerated(false); }} className="w-full accent-white" /></label>)}<label className="flex items-center justify-between pt-2 text-sm"><span>祛斑祛痘 <span className="text-white/45">ⓘ</span></span><button type="button" onClick={() => { setValue('freckle', !values.freckle); setGenerated(false); }} className={`h-5 w-9 rounded-full p-0.5 ${values.freckle ? 'bg-white' : 'bg-white/25'}`}><span className={`block h-4 w-4 rounded-full bg-white transition ${values.freckle ? 'translate-x-4 bg-zinc-900' : ''}`} /></button></label></div> : section === 'body' || section === 'shape' ? <div className="space-y-5 text-sm text-white/70"><p>当前分类：{sections.find((item) => item.id === section)?.label}</p>{[['bodyShape', '身材塑形'], ['height', '身高比例'], ['muscle', '肌肉线条']].map(([key, label]) => <label key={key} className="block"><div className="mb-2 flex justify-between"><span>{label}</span><span>{Number(values[key] ?? 0)}</span></div><input type="range" min="0" max="100" value={Number(values[key] ?? 0)} onChange={(event) => { setValue(key, Number(event.target.value)); setGenerated(false); }} className="w-full accent-white" /></label>)}</div> : section === 'outfit' ? <label className="block text-sm text-white/70"><span>服装方案</span><select value={String(values.outfit)} onChange={(event) => { setValue('outfit', event.target.value); setGenerated(false); }} className="mt-2 w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-sm text-white"><option>保持原服装</option><option>现代休闲</option><option>古风长裙</option><option>职场正装</option><option>科幻制服</option></select></label> : <label className="block text-sm text-white/70"><span>音色音调</span><select value={String(values.voice)} onChange={(event) => { setValue('voice', event.target.value); setGenerated(false); }} className="mt-2 w-full rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-sm text-white"><option>自然</option><option>低沉</option><option>明亮</option><option>温柔</option><option>冷静</option></select></label>}<div className="mt-8 flex gap-2"><button type="button" onClick={() => setGenerated(true)} className="flex-1 rounded-xl bg-white/10 py-3 text-sm text-white hover:bg-white/15">{generated ? '✓ 已生成提示词' : '✦ 确认生成'}</button><button type="button" aria-label="重置当前参数" onClick={() => setValues((current) => ({ ...current, bodyShape: 0, height: 50, muscle: 0 }))} className="rounded-xl bg-white/10 px-3 text-lg text-white/70">⌁</button></div><p className="mt-3 text-xs text-white/35">本地学习模式：参数会写入角色提示词，可直接带入画布。</p></aside>
      </div>
      <footer className="flex h-[86px] items-center justify-center gap-3 border-t border-white/10"><button type="button" onClick={() => onSave(nextCharacter())} className="rounded-xl bg-white/10 px-7 py-3 text-sm font-semibold text-white">保存</button><button type="button" onClick={() => onSaveAndAdd(nextCharacter())} className="rounded-xl bg-white px-7 py-3 text-sm font-semibold text-zinc-900">保存并添加到画布</button><span className="absolute bottom-7 left-6 text-xs text-white/70">● 保存时生成角色资产 <span className="text-white/35">⚡44</span></span></footer>
    </div>
  );
}

export default function CharacterStudioModal({ open, isDark, onClose, onUseCharacters }: CharacterStudioModalProps) {
  const [tab, setTab] = useState<CharacterSource>('mine');
  const [mine, setMine] = useState<CharacterProfile[]>([]);
  const [query, setQuery] = useState('');
  const [gender, setGender] = useState(GENDERS[0]);
  const [ageRange, setAgeRange] = useState(AGES[0]);
  const [culture, setCulture] = useState(CULTURES[0]);
  const [multiSelect, setMultiSelect] = useState(false);
  const [view, setView] = useState<'carousel' | 'list' | 'grid'>('carousel');
  const [activeIndex, setActiveIndex] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: '', gender: '女性', ageRange: '青年', culture: '东亚', description: '', prompt: '' });
  const [draftImage, setDraftImage] = useState('');
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      const initialMine = readMine();
      setMine(initialMine);
      setSelectedIds(initialMine[1] ? [initialMine[1].id] : initialMine[0] ? [initialMine[0].id] : []);
      setActiveIndex(1);
      setCreating(false);
      setEditingId(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  const characters = tab === 'mine' ? mine : OFFICIAL_CHARACTERS;
  const filteredCharacters = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return characters.filter((character) => {
      const matchesQuery = !normalized || `${character.name} ${character.description} ${character.prompt}`.toLowerCase().includes(normalized);
      const matchesGender = gender === GENDERS[0] || character.gender === gender;
      const matchesAge = ageRange === AGES[0] || character.ageRange === ageRange;
      const matchesCulture = culture === CULTURES[0] || character.culture === culture;
      return matchesQuery && matchesGender && matchesAge && matchesCulture;
    });
  }, [ageRange, characters, culture, gender, query]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(Math.max(current, 0), Math.max(filteredCharacters.length - 1, 0)));
  }, [filteredCharacters.length]);

  const activeCharacter = filteredCharacters[activeIndex] || filteredCharacters[0];

  if (!open) return null;

  const persistMine = (next: CharacterProfile[]) => {
    setMine(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  if (creating && editingId) {
    const editingCharacter = mine.find((item) => item.id === editingId);
    if (editingCharacter) {
      const saveDesignedCharacter = (next: CharacterProfile) => {
        persistMine(mine.map((item) => item.id === next.id ? next : item));
        setCreating(false);
        setEditingId(null);
      };
      const saveAndAddDesignedCharacter = (next: CharacterProfile) => {
        saveDesignedCharacter(next);
        onUseCharacters?.([next]);
        onClose();
      };
      return <CharacterDesignEditor character={editingCharacter} isDark={isDark} onBack={() => { setCreating(false); setEditingId(null); }} onSave={saveDesignedCharacter} onSaveAndAdd={saveAndAddDesignedCharacter} />;
    }
  }

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => {
      if (multiSelect) return current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      return current.includes(id) ? [] : [id];
    });
  };

  const selectCarouselCharacter = (index: number) => {
    setActiveIndex(index);
    const character = filteredCharacters[index];
    if (character) setSelectedIds([character.id]);
  };

  const submitCharacter = () => {
    if (!draft.name.trim()) return;
    const character: CharacterProfile = {
      id: editingId || makeId(),
      name: draft.name.trim(),
      gender: draft.gender,
      ageRange: draft.ageRange,
      culture: draft.culture,
      description: draft.description.trim() || '自定义角色设定',
      prompt: draft.prompt.trim() || `${draft.ageRange}${draft.gender}，${draft.culture}角色，${draft.description.trim() || '正面站立，角色设定图。'}`,
      avatarUrl: draftImage || undefined,
      accent: '#8c9eff',
      source: 'mine',
      createdAt: Date.now(),
    };
    persistMine(editingId ? mine.map((item) => item.id === editingId ? character : item) : [character, ...mine]);
    setTab('mine');
    setCreating(false);
    setEditingId(null);
    setDraft({ name: '', gender: '女性', ageRange: '青年', culture: '东亚', description: '', prompt: '' });
    setDraftImage('');
    setSelectedIds([character.id]);
  };

  const startCreate = () => {
    setEditingId(null);
    setDraft({ name: '', gender: '女性', ageRange: '青年', culture: '东亚', description: '', prompt: '' });
    setDraftImage('');
    setCreating(true);
  };

  const startEdit = (character: CharacterProfile) => {
    setEditingId(character.id);
    setDraft({ name: character.name, gender: character.gender, ageRange: character.ageRange, culture: character.culture, description: character.description, prompt: character.prompt });
    setDraftImage(character.avatarUrl || '');
    setCreating(true);
  };

  const handleImage = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setDraftImage(typeof reader.result === 'string' ? reader.result : '');
    reader.readAsDataURL(file);
  };

  const useSelected = () => {
    const fallbackId = activeCharacter?.id;
    const selected = characters.filter((character) => selectedIds.includes(character.id) || (!selectedIds.length && character.id === fallbackId));
    if (selected.length) onUseCharacters?.(selected);
    onClose();
  };

  const panel = isDark ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-900';
  const muted = isDark ? 'text-white/45' : 'text-zinc-500';
  const control = isDark ? 'border-white/10 bg-white/[0.06] text-white' : 'border-black/10 bg-black/[0.04] text-zinc-800';

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 px-5 py-8 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-label="角色造型室" className={`flex h-[min(760px,calc(100vh-64px))] w-[min(1180px,calc(100vw-40px))] flex-col overflow-hidden rounded-[24px] border border-white/10 shadow-2xl ${panel}`}>
        <header className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-7">
            {creating ? <button type="button" aria-label="返回角色库" onClick={() => setCreating(false)} className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"><ArrowLeft size={18} /></button> : null}
            <div className="flex items-center gap-2">
              <UsersRound size={18} className="text-violet-300" />
              <h2 className="text-base font-semibold">{creating ? (editingId ? '编辑角色' : '创建新角色') : '角色造型室'}</h2>
            </div>
            {!creating && <div className="flex items-center gap-5 text-sm"><button type="button" onClick={() => { setTab('mine'); setActiveIndex(1); setSelectedIds(mine[1] ? [mine[1].id] : mine[0] ? [mine[0].id] : []); }} className={`border-b-2 pb-1 ${tab === 'mine' ? 'border-white text-white' : 'border-transparent text-white/45 hover:text-white/75'}`}>我的角色库</button><button type="button" onClick={() => { setTab('official'); setActiveIndex(1); setSelectedIds(OFFICIAL_CHARACTERS[1] ? [OFFICIAL_CHARACTERS[1].id] : []); }} className={`border-b-2 pb-1 ${tab === 'official' ? 'border-white text-white' : 'border-transparent text-white/45 hover:text-white/75'}`}>官方角色库</button></div>}
          </div>
          <button type="button" aria-label="关闭角色造型室" onClick={onClose} className="rounded-lg p-1.5 text-white/50 hover:bg-white/10 hover:text-white"><X size={18} /></button>
        </header>

        {creating ? (
          <div className="flex-1 overflow-y-auto px-8 py-7">
            <div className="mx-auto grid max-w-[900px] gap-8 lg:grid-cols-[260px_1fr]">
              <div>
                <button type="button" onClick={() => uploadRef.current?.click()} className={`group flex aspect-[3/4] w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/20 ${isDark ? 'bg-white/[0.04]' : 'bg-black/[0.03]'}`}>
                  {draftImage ? <img src={draftImage} alt="角色预览" className="h-full w-full rounded-2xl object-cover" /> : <><ImagePlus size={28} className="text-white/40" /><span className="text-xs text-white/45">上传角色参考图</span><span className="text-[10px] text-white/25">PNG / JPG</span></>}
                </button>
                <input ref={uploadRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(event) => handleImage(event.target.files?.[0])} />
              </div>
              <div className="space-y-4">
                <label className="block text-xs"><span className={muted}>角色名称</span><input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="例如：沈昭" className={`mt-1.5 w-full rounded-xl border px-3 py-2.5 text-sm outline-none ${control}`} /></label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {([['性别', 'gender', GENDERS.slice(1)], ['年龄段', 'ageRange', AGES.slice(1)], ['文化区域', 'culture', CULTURES.slice(1)]] as const).map(([label, key, options]) => <label key={key} className="block text-xs"><span className={muted}>{label}</span><select value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} className={`mt-1.5 w-full rounded-xl border px-3 py-2.5 text-sm outline-none ${control}`}>{options.map((option) => <option key={option}>{option}</option>)}</select></label>)}
                </div>
                <label className="block text-xs"><span className={muted}>角色简介</span><textarea value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={3} placeholder="描述身份、服装、外貌和视觉记忆点" className={`mt-1.5 w-full resize-none rounded-xl border px-3 py-2.5 text-sm outline-none ${control}`} /></label>
                <label className="block text-xs"><span className={muted}>角色提示词（可选）</span><textarea value={draft.prompt} onChange={(event) => setDraft((current) => ({ ...current, prompt: event.target.value }))} rows={4} placeholder="用于写入画布或后续图像生成" className={`mt-1.5 w-full resize-none rounded-xl border px-3 py-2.5 text-sm outline-none ${control}`} /></label>
                <div className="flex justify-end gap-2 pt-2"><button type="button" onClick={() => setCreating(false)} className={`rounded-xl border px-4 py-2 text-sm ${control}`}>取消</button><button type="button" disabled={!draft.name.trim()} onClick={submitCharacter} className="rounded-xl bg-white px-5 py-2 text-sm font-semibold text-zinc-900 disabled:cursor-not-allowed disabled:opacity-35">保存角色</button></div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 px-6 py-4">
              {([['性别', gender, setGender, GENDERS], ['年龄段', ageRange, setAgeRange, AGES], ['文化区域', culture, setCulture, CULTURES]] as const).map(([label, value, setter, options]) => <label key={label} className={`relative flex items-center gap-1 rounded-full border px-3 py-2 text-xs ${control}`}><span>{value === options[0] ? label : value}</span><ChevronDown size={13} className="text-white/40" /><select aria-label={label} value={value} onChange={(event) => setter(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0">{options.map((option) => <option key={option}>{option}</option>)}</select></label>)}
              <label className={`flex min-w-[210px] flex-1 items-center gap-2 rounded-full border px-3 py-2 ${control}`}><Search size={15} className="text-white/40" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索角色名称或描述" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/30" /></label>
              <button type="button" onClick={() => setMultiSelect((value) => !value)} className={`rounded-full border px-3 py-2 text-xs ${multiSelect ? 'border-violet-300/50 bg-violet-400/15 text-violet-100' : control}`}>{multiSelect ? '完成多选' : '多选'}</button>
              <div className={`ml-auto flex items-center rounded-full border p-1 ${control}`}><button type="button" aria-label="列表模式" onClick={() => setView('list')} className={`rounded-full p-1.5 ${view === 'list' ? 'bg-white/15 text-white' : 'text-white/40'}`}><List size={15} /></button><button type="button" aria-label="轮播模式" onClick={() => setView('carousel')} className={`rounded-full p-1.5 ${view === 'carousel' ? 'bg-white/15 text-white' : 'text-white/40'}`}><Columns2 size={15} /></button><button type="button" aria-label="宫格模式" onClick={() => setView('grid')} className={`rounded-full p-1.5 ${view === 'grid' ? 'bg-white/15 text-white' : 'text-white/40'}`}><Grid2X2 size={15} /></button></div>
            </div>
            <div className="flex-1 overflow-y-auto px-6 pb-5">
              {filteredCharacters.length === 0 ? <div className={`flex h-full min-h-[260px] flex-col items-center justify-center gap-3 text-center ${muted}`}><UserRound size={34} strokeWidth={1.2} /><p className="text-sm">还没有匹配的角色</p><p className="text-xs">试试清空筛选，或创建一个新角色</p></div> : view === 'carousel' ? <div className="relative flex h-full min-h-[470px] items-center justify-center overflow-hidden rounded-2xl bg-[#242424]">
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#242424] to-transparent" />
                <button type="button" aria-label="上一个角色" onClick={() => selectCarouselCharacter(Math.max(0, activeIndex - 1))} disabled={activeIndex <= 0} className="absolute left-0 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-white/[0.07] text-white/75 transition hover:bg-white/15 disabled:opacity-20"><ChevronLeft size={16} /></button>
                <div className="relative h-[410px] w-full max-w-[1080px]">
                  {filteredCharacters.map((character, index) => {
                    const offset = index - activeIndex;
                    const visible = Math.abs(offset) <= 2;
                    return <button key={character.id} type="button" onClick={() => selectCarouselCharacter(index)} className="absolute left-1/2 top-1/2 h-[390px] w-[190px] -translate-x-1/2 -translate-y-1/2 transition-all duration-300" style={{ transform: `translate(calc(-50% + ${offset * 250}px), -50%) scale(${offset === 0 ? 1 : 0.9})`, opacity: visible ? (offset === 0 ? 1 : Math.abs(offset) === 1 ? 0.48 : 0.14) : 0, zIndex: 20 - Math.abs(offset), pointerEvents: visible ? 'auto' : 'none' }}>
                      <div className="flex h-full flex-col items-center justify-end">
                        <img src={character.avatarUrl || ''} alt="" className="h-[350px] w-[180px] object-contain drop-shadow-[0_10px_22px_rgba(0,0,0,.34)]" />
                      </div>
                    </button>;
                  })}
                </div>
                <button type="button" aria-label="下一个角色" onClick={() => selectCarouselCharacter(Math.min(filteredCharacters.length - 1, activeIndex + 1))} disabled={activeIndex >= filteredCharacters.length - 1} className="absolute right-0 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-white/[0.07] text-white/75 transition hover:bg-white/15 disabled:opacity-20"><ChevronRight size={16} /></button>
                {activeCharacter && <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 text-sm font-semibold text-white">{activeCharacter.name}<Sparkles size={13} className="text-white/80" /></div>}
              </div> : <div className={view === 'grid' ? 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4' : 'space-y-2'}>{filteredCharacters.map((character) => { const selected = selectedIds.includes(character.id); return <article key={character.id} onClick={() => toggleSelection(character.id)} className={`group relative cursor-pointer rounded-2xl border p-3 transition ${selected ? 'border-violet-300/70 bg-violet-400/10 shadow-[0_0_0_1px_rgba(196,181,253,.2)]' : 'border-white/10 bg-white/[0.025] hover:border-white/25 hover:bg-white/[0.05]'}`}>
                {selected && <span className="absolute right-3 top-3 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-violet-300 text-zinc-900"><Check size={13} strokeWidth={3} /></span>}
                {view === 'grid' ? <><Avatar character={character} /><div className="mt-2 flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate text-sm font-medium">{character.name}</h3><p className={`mt-1 truncate text-[11px] ${muted}`}>{character.gender} · {character.ageRange} · {character.culture}</p></div>{tab === 'mine' && <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100"><button type="button" aria-label={`编辑${character.name}`} onClick={(event) => { event.stopPropagation(); startEdit(character); }} className="rounded p-1 text-white/30 hover:bg-white/10 hover:text-white"><Edit2 size={13} /></button><button type="button" aria-label={`删除${character.name}`} onClick={(event) => { event.stopPropagation(); persistMine(mine.filter((item) => item.id !== character.id)); }} className="rounded p-1 text-white/30 hover:bg-red-400/15 hover:text-red-300"><Trash2 size={13} /></button></div>}</div><p className={`mt-2 line-clamp-2 text-[11px] leading-relaxed ${muted}`}>{character.description}</p></> : <div className="flex items-center gap-3"><Avatar character={character} compact /><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h3 className="truncate text-sm font-medium">{character.name}</h3><span className={`text-[10px] ${muted}`}>{character.gender} · {character.ageRange} · {character.culture}</span></div><p className={`mt-1 truncate text-xs ${muted}`}>{character.description}</p></div>{tab === 'mine' && <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100"><button type="button" aria-label={`编辑${character.name}`} onClick={(event) => { event.stopPropagation(); startEdit(character); }} className="rounded p-1.5 text-white/30 hover:bg-white/10 hover:text-white"><Edit2 size={14} /></button><button type="button" aria-label={`删除${character.name}`} onClick={(event) => { event.stopPropagation(); persistMine(mine.filter((item) => item.id !== character.id)); }} className="rounded p-1.5 text-white/30 hover:bg-red-400/15 hover:text-red-300"><Trash2 size={14} /></button></div>}</div>}
              </article>; })}</div>}
            </div>
            <footer className="flex items-center justify-between border-t border-white/10 px-6 py-4"><button type="button" onClick={startCreate} className="flex items-center gap-2 text-sm font-medium text-white hover:text-white/75"><Plus size={16} />创建新角色</button><div className="flex items-center gap-2">{view === 'carousel' && activeCharacter && tab === 'mine' && <button type="button" onClick={() => startEdit(activeCharacter)} className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-900"><span className="text-base">☺</span>编辑角色</button>}<button type="button" disabled={!selectedIds.length} onClick={useSelected} className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-30 ${view === 'carousel' ? 'border border-white/10 bg-white/[0.08] text-white hover:bg-white/[0.13]' : 'bg-white text-zinc-900'}`}><span className="text-base">⊞</span>{view === 'carousel' ? '添加到画布' : '使用角色'}</button></div></footer>
          </>
        )}
      </section>
    </div>
  );
}
