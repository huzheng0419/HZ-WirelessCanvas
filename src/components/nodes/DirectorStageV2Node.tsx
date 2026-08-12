import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Box,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Cylinder,
  Download,
  Eye,
  Home,
  PersonStanding,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { uploadDataUrl } from '../../services/imageOps';
import { useUpdateNodeData } from './useUpdateNodeData';

type StageObjectKind = 'mannequin' | 'box' | 'sphere' | 'cylinder' | 'table' | 'chair' | 'sofa' | 'wall';
type Vec3 = { x: number; y: number; z: number };

type StageObject = {
  id: string;
  kind: StageObjectKind;
  name: string;
  color: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  visible?: boolean;
  locked?: boolean;
};

type StageView = {
  yaw: number;
  pitch: number;
  distance: number;
  fov: number;
  target: Vec3;
};

type Runtime = {
  three: any;
  renderer: any;
  scene: any;
  camera: any;
  objectRoot: any;
  grid: any;
  frame: number;
};

const DEFAULT_VIEW: StageView = {
  yaw: 38,
  pitch: 24,
  distance: 9,
  fov: 42,
  target: { x: 0, y: 1, z: 0 },
};

const DEFAULT_COLORS = ['#38bdf8', '#f97316', '#a78bfa', '#34d399', '#f43f5e', '#facc15'];
const MOVE_STEP = 0.25;
const ROTATE_STEP = 15;

const PROP_PRESETS: Array<{ kind: StageObjectKind; label: string; icon: any; color: string }> = [
  { kind: 'mannequin', label: '小人', icon: PersonStanding, color: '#38bdf8' },
  { kind: 'box', label: '方块', icon: Box, color: '#94a3b8' },
  { kind: 'sphere', label: '球体', icon: Circle, color: '#a78bfa' },
  { kind: 'cylinder', label: '圆柱', icon: Cylinder, color: '#fb7185' },
  { kind: 'table', label: '桌子', icon: Box, color: '#c08457' },
  { kind: 'chair', label: '椅子', icon: Box, color: '#60a5fa' },
  { kind: 'sofa', label: '沙发', icon: Box, color: '#f472b6' },
  { kind: 'wall', label: '墙面', icon: Box, color: '#64748b' },
];

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function vec3(raw: any, fallback: Vec3): Vec3 {
  return {
    x: Number.isFinite(Number(raw?.x)) ? Number(raw.x) : fallback.x,
    y: Number.isFinite(Number(raw?.y)) ? Number(raw.y) : fallback.y,
    z: Number.isFinite(Number(raw?.z)) ? Number(raw.z) : fallback.z,
  };
}

function round(n: number, digits = 2) {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

function makeId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function defaultObject(kind: StageObjectKind, index = 0): StageObject {
  const preset = PROP_PRESETS.find((item) => item.kind === kind);
  const baseX = (index % 5) * 0.85 - 1.7;
  const isTall = kind === 'wall';
  return {
    id: makeId(kind),
    kind,
    name: `${preset?.label || '对象'} ${index + 1}`,
    color: preset?.color || '#38bdf8',
    position: { x: round(baseX), y: 0, z: round(Math.floor(index / 5) * 0.8) },
    rotation: { x: 0, y: 0, z: 0 },
    scale: kind === 'table'
      ? { x: 1.4, y: 1, z: 0.9 }
      : kind === 'sofa'
        ? { x: 1.8, y: 1, z: 0.8 }
        : isTall
          ? { x: 2.4, y: 1.4, z: 0.16 }
          : { x: 1, y: 1, z: 1 },
    visible: true,
  };
}

function defaultObjects(): StageObject[] {
  return [
    { ...defaultObject('mannequin', 0), name: '主角', color: '#38bdf8', position: { x: -0.85, y: 0, z: 0 } },
    { ...defaultObject('mannequin', 1), name: '对手', color: '#f97316', position: { x: 0.85, y: 0, z: -0.35 }, rotation: { x: 0, y: 180, z: 0 } },
    { ...defaultObject('table', 2), name: '桌子', position: { x: 0, y: 0, z: 0.95 } },
  ];
}

function sanitizeObjects(raw: any): StageObject[] {
  if (!Array.isArray(raw) || raw.length === 0) return defaultObjects();
  return raw.slice(0, 80).map((item: any, index: number) => {
    const kind = PROP_PRESETS.some((preset) => preset.kind === item?.kind) ? item.kind as StageObjectKind : 'box';
    const fallback = defaultObject(kind, index);
    return {
      ...fallback,
      id: String(item?.id || fallback.id),
      name: String(item?.name || fallback.name).slice(0, 40),
      color: /^#[0-9a-f]{6}$/i.test(String(item?.color || '')) ? String(item.color) : fallback.color,
      position: vec3(item?.position, fallback.position),
      rotation: vec3(item?.rotation, fallback.rotation),
      scale: vec3(item?.scale, fallback.scale),
      visible: item?.visible !== false,
      locked: item?.locked === true,
    };
  });
}

function sanitizeView(raw: any): StageView {
  return {
    yaw: Number.isFinite(Number(raw?.yaw)) ? Number(raw.yaw) : DEFAULT_VIEW.yaw,
    pitch: Number.isFinite(Number(raw?.pitch)) ? clamp(Number(raw.pitch), -75, 82) : DEFAULT_VIEW.pitch,
    distance: Number.isFinite(Number(raw?.distance)) ? clamp(Number(raw.distance), 3, 24) : DEFAULT_VIEW.distance,
    fov: Number.isFinite(Number(raw?.fov)) ? clamp(Number(raw.fov), 24, 75) : DEFAULT_VIEW.fov,
    target: vec3(raw?.target, DEFAULT_VIEW.target),
  };
}

function objectPromptLine(obj: StageObject) {
  const pos = `x ${round(obj.position.x)}, y ${round(obj.position.y)}, z ${round(obj.position.z)}`;
  const rot = `朝向 ${round(obj.rotation.y)} 度`;
  const scale = `比例 ${round(obj.scale.x)}:${round(obj.scale.y)}:${round(obj.scale.z)}`;
  const kindLabel = PROP_PRESETS.find((preset) => preset.kind === obj.kind)?.label || obj.kind;
  return `${obj.name}(${kindLabel}, ${obj.color}) 位于 ${pos}, ${rot}, ${scale}`;
}

function buildStagePrompt(objects: StageObject[], view: StageView) {
  const visible = objects.filter((item) => item.visible !== false);
  return [
    '3D导演台V2参考：请严格参考对象的相对站位、大小、朝向、前后层次和镜头视角。',
    `镜头：yaw ${round(view.yaw)}度，pitch ${round(view.pitch)}度，距离 ${round(view.distance)}，FOV ${round(view.fov)}。`,
    visible.length ? `对象：\n${visible.map((obj, index) => `${index + 1}. ${objectPromptLine(obj)}`).join('\n')}` : '对象：空场景。',
  ].join('\n');
}

function stageSnapshot(objects: StageObject[], view: StageView, imageUrl = '') {
  return {
    schema: 't8-director-stage-v2',
    version: 1,
    camera: {
      yaw: round(view.yaw),
      pitch: round(view.pitch),
      distance: round(view.distance),
      fov: round(view.fov),
      target: { ...view.target },
    },
    objects: objects.map((obj) => ({ ...obj })),
    promptText: buildStagePrompt(objects, view),
    imageUrl,
    createdAt: new Date().toISOString(),
  };
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 300);
}

function applyObjectTransform(group: any, obj: StageObject) {
  group.position.set(obj.position.x, obj.position.y, obj.position.z);
  group.rotation.set(
    (obj.rotation.x * Math.PI) / 180,
    (obj.rotation.y * Math.PI) / 180,
    (obj.rotation.z * Math.PI) / 180,
  );
  group.scale.set(obj.scale.x, obj.scale.y, obj.scale.z);
  group.visible = obj.visible !== false;
}

function tagObject(root: any, id: string) {
  root.userData.stageObjectId = id;
  root.traverse?.((child: any) => {
    child.userData.stageObjectId = id;
  });
}

function makeMaterial(THREE: any, color: string, selected: boolean) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0.05,
    emissive: selected ? color : '#000000',
    emissiveIntensity: selected ? 0.16 : 0,
  });
}

function addBox(THREE: any, group: any, size: [number, number, number], color: string, selected: boolean, y = size[1] / 2) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), makeMaterial(THREE, color, selected));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.y = y;
  group.add(mesh);
  return mesh;
}

function makeMannequin(THREE: any, obj: StageObject, selected: boolean) {
  const group = new THREE.Group();
  const material = makeMaterial(THREE, obj.color, selected);
  const jointMaterial = new THREE.MeshStandardMaterial({ color: selected ? '#ffffff' : obj.color, roughness: 0.58, metalness: 0.04 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.66, 4, 12), material);
  torso.position.y = 1.05;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 18, 14), material);
  head.position.y = 1.55;
  const hip = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), jointMaterial);
  hip.position.y = 0.64;
  group.add(torso, head, hip);
  const limb = (name: string, x: number, y: number, h: number, rz: number) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, h, 10), material);
    mesh.name = name;
    mesh.position.set(x, y, 0);
    mesh.rotation.z = rz;
    group.add(mesh);
  };
  limb('arm-l', -0.25, 1.08, 0.62, -0.22);
  limb('arm-r', 0.25, 1.08, 0.62, 0.22);
  limb('leg-l', -0.09, 0.34, 0.68, -0.08);
  limb('leg-r', 0.09, 0.34, 0.68, 0.08);
  const face = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.16, 3), new THREE.MeshStandardMaterial({ color: '#0f172a' }));
  face.position.set(0, 1.55, 0.19);
  face.rotation.x = Math.PI / 2;
  group.add(face);
  return group;
}

function makeStageObject(THREE: any, obj: StageObject, selected: boolean) {
  const group = new THREE.Group();
  group.name = obj.name;
  if (obj.kind === 'mannequin') {
    group.add(makeMannequin(THREE, obj, selected));
  } else if (obj.kind === 'sphere') {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.45, 28, 18), makeMaterial(THREE, obj.color, selected));
    mesh.position.y = 0.45;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (obj.kind === 'cylinder') {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 1, 24), makeMaterial(THREE, obj.color, selected));
    mesh.position.y = 0.5;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (obj.kind === 'table') {
    addBox(THREE, group, [1.2, 0.12, 0.72], obj.color, selected, 0.72);
    [-0.48, 0.48].forEach((x) => [-0.26, 0.26].forEach((z) => {
      const leg = addBox(THREE, group, [0.08, 0.68, 0.08], obj.color, selected, 0.34);
      leg.position.x = x;
      leg.position.z = z;
    }));
  } else if (obj.kind === 'chair') {
    addBox(THREE, group, [0.55, 0.1, 0.52], obj.color, selected, 0.48);
    addBox(THREE, group, [0.55, 0.78, 0.1], obj.color, selected, 0.82).position.z = -0.22;
    [-0.2, 0.2].forEach((x) => [-0.18, 0.18].forEach((z) => {
      const leg = addBox(THREE, group, [0.06, 0.44, 0.06], obj.color, selected, 0.22);
      leg.position.x = x;
      leg.position.z = z;
    }));
  } else if (obj.kind === 'sofa') {
    addBox(THREE, group, [1.35, 0.38, 0.62], obj.color, selected, 0.34);
    addBox(THREE, group, [1.4, 0.72, 0.16], obj.color, selected, 0.66).position.z = -0.32;
    addBox(THREE, group, [0.16, 0.44, 0.62], obj.color, selected, 0.42).position.x = -0.78;
    addBox(THREE, group, [0.16, 0.44, 0.62], obj.color, selected, 0.42).position.x = 0.78;
  } else if (obj.kind === 'wall') {
    addBox(THREE, group, [1.6, 1.45, 0.1], obj.color, selected, 0.72);
  } else {
    addBox(THREE, group, [0.8, 0.8, 0.8], obj.color, selected, 0.4);
  }

  if (selected) {
    const box = new THREE.BoxHelper(group, 0xffffff);
    box.name = 'selection-helper';
    group.add(box);
  }
  applyObjectTransform(group, obj);
  tagObject(group, obj.id);
  return group;
}

const panelButton = 'nodrag nopan inline-flex h-8 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/7 px-2 text-[11px] font-medium text-slate-100 transition hover:border-cyan-300/40 hover:bg-cyan-300/12 disabled:cursor-not-allowed disabled:opacity-45';
const iconButton = 'nodrag nopan inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-white/7 text-slate-100 transition hover:border-cyan-300/40 hover:bg-cyan-300/12 disabled:cursor-not-allowed disabled:opacity-45';
const inputClass = 'nodrag nopan h-8 rounded-md border border-white/10 bg-slate-950/45 px-2 text-xs text-slate-100 outline-none focus:border-cyan-300/60';

const DirectorStageV2Node = (props: NodeProps) => {
  const { id } = props;
  const data = props.data as any;
  const update = useUpdateNodeData(id);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<Runtime | null>(null);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number; moved: boolean } | null>(null);
  const objectsRef = useRef<StageObject[]>([]);
  const viewRef = useRef<StageView>(DEFAULT_VIEW);
  const selectedIdRef = useRef('');

  const [objects, setObjects] = useState<StageObject[]>(() => sanitizeObjects(data?.directorStageObjects));
  const [view, setView] = useState<StageView>(() => sanitizeView(data?.directorStageView));
  const [selectedId, setSelectedId] = useState<string>(() => String(data?.directorStageSelectedId || ''));
  const [status, setStatus] = useState<string>(() => String(data?.directorStageStatus || '')); 

  const selected = useMemo(() => objects.find((obj) => obj.id === selectedId) || null, [objects, selectedId]);
  const promptText = useMemo(() => buildStagePrompt(objects, view), [objects, view]);

  const drawFrame = useCallback(() => {
    const rt = runtimeRef.current;
    if (!rt?.renderer || !rt.scene || !rt.camera) return;
    const { camera, renderer, scene } = rt;
    const target = viewRef.current.target;
    const yaw = (viewRef.current.yaw * Math.PI) / 180;
    const pitch = (viewRef.current.pitch * Math.PI) / 180;
    const dist = viewRef.current.distance;
    const cosPitch = Math.cos(pitch);
    camera.fov = viewRef.current.fov;
    camera.position.set(
      target.x + Math.sin(yaw) * cosPitch * dist,
      target.y + Math.sin(pitch) * dist,
      target.z + Math.cos(yaw) * cosPitch * dist,
    );
    camera.lookAt(target.x, target.y, target.z);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }, []);

  const requestDraw = useCallback(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    window.cancelAnimationFrame(rt.frame);
    rt.frame = window.requestAnimationFrame(drawFrame);
  }, [drawFrame]);

  const rebuildObjects = useCallback(() => {
    const rt = runtimeRef.current;
    if (!rt?.three || !rt.objectRoot) return;
    const THREE = rt.three;
    while (rt.objectRoot.children.length) {
      const child = rt.objectRoot.children.pop();
      child?.traverse?.((node: any) => {
        node.geometry?.dispose?.();
        if (Array.isArray(node.material)) node.material.forEach((mat: any) => mat.dispose?.());
        else node.material?.dispose?.();
      });
    }
    objectsRef.current.forEach((obj) => {
      rt.objectRoot.add(makeStageObject(THREE, obj, obj.id === selectedIdRef.current));
    });
    requestDraw();
  }, [requestDraw]);

  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    (async () => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const THREE = await import('three');
      if (cancelled) return;
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.shadowMap.enabled = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(viewRef.current.fov, 16 / 9, 0.1, 200);
      const ambient = new THREE.HemisphereLight(0xdbeafe, 0x172033, 1.7);
      const sun = new THREE.DirectionalLight(0xffffff, 2.4);
      sun.position.set(4, 7, 5);
      sun.castShadow = true;
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 18),
        new THREE.MeshStandardMaterial({ color: '#182133', roughness: 0.9, metalness: 0.02 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      const grid = new THREE.GridHelper(18, 18, 0x5eead4, 0x334155);
      grid.position.y = 0.006;
      const axes = new THREE.AxesHelper(1.2);
      axes.position.set(-4.2, 0.02, -4.2);
      const objectRoot = new THREE.Group();
      scene.add(ambient, sun, floor, grid, axes, objectRoot);
      runtimeRef.current = { three: THREE, renderer, scene, camera, objectRoot, grid, frame: 0 };
      const resize = () => {
        const rect = wrap.getBoundingClientRect();
        const width = Math.max(320, Math.round(rect.width));
        const height = Math.max(260, Math.round(rect.height));
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        requestDraw();
      };
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(wrap);
      resize();
      rebuildObjects();
    })();
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      const rt = runtimeRef.current;
      if (rt) {
        window.cancelAnimationFrame(rt.frame);
        rt.scene?.traverse?.((node: any) => {
          node.geometry?.dispose?.();
          if (Array.isArray(node.material)) node.material.forEach((mat: any) => mat.dispose?.());
          else node.material?.dispose?.();
        });
        rt.renderer?.dispose?.();
      }
      runtimeRef.current = null;
    };
  }, [rebuildObjects, requestDraw]);

  useEffect(() => {
    objectsRef.current = objects;
    selectedIdRef.current = selectedId;
    rebuildObjects();
  }, [objects, rebuildObjects, selectedId]);

  useEffect(() => {
    viewRef.current = view;
    requestDraw();
  }, [requestDraw, view]);

  useEffect(() => {
    update({
      kind: 'director-stage-v2',
      directorStageObjects: objects,
      directorStageView: view,
      directorStageSelectedId: selectedId,
      directorStageSnapshot: stageSnapshot(objects, view, data?.imageUrl || ''),
      directorStagePrompt: promptText,
      prompt: promptText,
      outputText: promptText,
      text: promptText,
    });
  }, [data?.imageUrl, objects, promptText, selectedId, update, view]);

  const commitObjects = useCallback((next: StageObject[], nextSelectedId = selectedId) => {
    setObjects(next);
    setSelectedId(nextSelectedId);
  }, [selectedId]);

  const patchObject = useCallback((objectId: string, patch: Partial<StageObject>) => {
    setObjects((current) => current.map((obj) => (obj.id === objectId ? { ...obj, ...patch } : obj)));
  }, []);

  const patchSelected = useCallback((patch: Partial<StageObject>) => {
    if (!selected) return;
    patchObject(selected.id, patch);
  }, [patchObject, selected]);

  const patchSelectedVec = useCallback((field: 'position' | 'rotation' | 'scale', patch: Partial<Vec3>) => {
    if (!selected) return;
    patchObject(selected.id, { [field]: { ...selected[field], ...patch } } as Partial<StageObject>);
  }, [patchObject, selected]);

  const addObject = useCallback((kind: StageObjectKind) => {
    const nextObj = defaultObject(kind, objects.length);
    commitObjects([...objects, nextObj], nextObj.id);
  }, [commitObjects, objects]);

  const duplicateSelected = useCallback(() => {
    if (!selected) return;
    const copy: StageObject = {
      ...selected,
      id: makeId(selected.kind),
      name: `${selected.name} 副本`.slice(0, 40),
      position: { ...selected.position, x: selected.position.x + 0.55, z: selected.position.z + 0.35 },
    };
    commitObjects([...objects, copy], copy.id);
  }, [commitObjects, objects, selected]);

  const deleteSelected = useCallback(() => {
    if (!selected) return;
    const next = objects.filter((obj) => obj.id !== selected.id);
    commitObjects(next, next[0]?.id || '');
  }, [commitObjects, objects, selected]);

  const resetScene = useCallback(() => {
    const next = defaultObjects();
    setView(DEFAULT_VIEW);
    commitObjects(next, next[0]?.id || '');
    setStatus('已重置场景');
  }, [commitObjects]);

  const setPresetView = useCallback((preset: 'front' | 'back' | 'left' | 'right' | 'top' | 'three-quarter') => {
    const next = { ...viewRef.current };
    if (preset === 'front') Object.assign(next, { yaw: 0, pitch: 14 });
    if (preset === 'back') Object.assign(next, { yaw: 180, pitch: 14 });
    if (preset === 'left') Object.assign(next, { yaw: -90, pitch: 14 });
    if (preset === 'right') Object.assign(next, { yaw: 90, pitch: 14 });
    if (preset === 'top') Object.assign(next, { yaw: 0, pitch: 78 });
    if (preset === 'three-quarter') Object.assign(next, { yaw: 38, pitch: 24 });
    viewRef.current = next;
    setView(next);
    requestDraw();
  }, [requestDraw]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { x: event.clientX, y: event.clientY, yaw: viewRef.current.yaw, pitch: viewRef.current.pitch, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    const next = {
      ...viewRef.current,
      yaw: drag.yaw - dx * 0.22,
      pitch: clamp(drag.pitch + dy * 0.18, -75, 82),
    };
    viewRef.current = next;
    setView(next);
    requestDraw();
  };

  const pickObject = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rt = runtimeRef.current;
    const canvas = canvasRef.current;
    if (!rt?.three || !rt.camera || !rt.objectRoot || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouse = new rt.three.Vector2(
      ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -(((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1),
    );
    const raycaster = new rt.three.Raycaster();
    raycaster.setFromCamera(mouse, rt.camera);
    const hits = raycaster.intersectObjects(rt.objectRoot.children, true);
    const hitId = hits.map((hit: any) => hit.object?.userData?.stageObjectId).find(Boolean);
    setSelectedId(hitId || '');
  }, []);

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (drag && !drag.moved) pickObject(event);
    setView({ ...viewRef.current });
  };

  const onWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const next = { ...viewRef.current, distance: clamp(viewRef.current.distance + event.deltaY * 0.01, 3, 24) };
    viewRef.current = next;
    setView(next);
    requestDraw();
  };

  const saveScreenshot = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setStatus('正在保存截图...');
    try {
      drawFrame();
      const url = await uploadDataUrl(canvas.toDataURL('image/png'), 'director-stage-v2');
      const snapshot = stageSnapshot(objectsRef.current, viewRef.current, url);
      update({
        status: 'success',
        directorStageStatus: '截图已保存',
        imageUrl: url,
        imageUrls: [url],
        urls: [url],
        directorStageSnapshot: snapshot,
        directorStagePrompt: snapshot.promptText,
        prompt: snapshot.promptText,
        outputText: snapshot.promptText,
        text: snapshot.promptText,
      });
      setStatus('截图已保存，可连接到图像节点作为参考');
    } catch (error: any) {
      const message = error?.message || '截图保存失败';
      update({ status: 'error', directorStageStatus: message });
      setStatus(message);
    }
  }, [drawFrame, update]);

  const exportCurrentJson = useCallback(() => {
    downloadJson(`director-stage-v2-${Date.now()}.json`, stageSnapshot(objects, view, data?.imageUrl || ''));
  }, [data?.imageUrl, objects, view]);

  const moveSelected = (dx: number, dz: number, dy = 0) => {
    if (!selected) return;
    patchSelectedVec('position', {
      x: round(selected.position.x + dx),
      y: round(selected.position.y + dy),
      z: round(selected.position.z + dz),
    });
  };

  return (
    <div className="w-[860px] overflow-hidden rounded-xl border border-cyan-300/20 bg-slate-950 text-slate-100 shadow-2xl shadow-black/35" data-node-kind="director-stage-v2">
      <Handle type="source" position={Position.Right} className="!border-0 !bg-cyan-300" />
      <div className="flex items-center justify-between border-b border-white/10 bg-slate-900/95 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-300/14 text-cyan-200">
            <Camera size={17} />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-5">3D导演台 V2.0</div>
            <div className="text-[11px] text-slate-400">{objects.length} 个对象 · {selected ? `选中 ${selected.name}` : '未选中对象'}</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button className={iconButton} onClick={() => setPresetView('three-quarter')} title="三分之四视角" aria-label="三分之四视角"><Eye size={15} /></button>
          <button className={iconButton} onClick={resetScene} title="重置场景" aria-label="重置场景"><RotateCcw size={15} /></button>
          <button className={iconButton} onClick={exportCurrentJson} title="导出 JSON" aria-label="导出 JSON"><Download size={15} /></button>
          <button className={panelButton} onClick={saveScreenshot} title="保存截图" aria-label="保存截图"><Save size={14} />截图</button>
        </div>
      </div>

      <div className="grid grid-cols-[168px_minmax(0,1fr)_220px] gap-0">
        <aside className="nodrag nopan border-r border-white/10 bg-slate-900/78 p-2" onMouseDown={(event) => event.stopPropagation()}>
          <div className="mb-2 text-[11px] font-semibold text-slate-300">添加对象</div>
          <div className="grid grid-cols-2 gap-1.5">
            {PROP_PRESETS.map((preset) => {
              const Icon = preset.icon;
              return (
                <button key={preset.kind} className="nodrag nopan flex h-14 flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] text-[11px] text-slate-200 transition hover:border-cyan-300/45 hover:bg-cyan-300/10" onClick={() => addObject(preset.kind)} title={`添加${preset.label}`}>
                  <Icon size={16} style={{ color: preset.color }} />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 text-[11px] font-semibold text-slate-300">视角方位</div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button className={panelButton} onClick={() => setPresetView('front')}>正面</button>
            <button className={panelButton} onClick={() => setPresetView('back')}>背面</button>
            <button className={panelButton} onClick={() => setPresetView('left')}>左侧</button>
            <button className={panelButton} onClick={() => setPresetView('right')}>右侧</button>
            <button className={panelButton} onClick={() => setPresetView('top')}>俯视</button>
            <button className={panelButton} onClick={() => setPresetView('three-quarter')}>斜视</button>
          </div>

          <div className="mt-4 text-[11px] font-semibold text-slate-300">对象列表</div>
          <div className="nowheel mt-2 max-h-[188px] space-y-1 overflow-y-auto pr-1" onWheel={(event) => event.stopPropagation()}>
            {objects.map((obj) => (
              <button key={obj.id} className={`nodrag nopan flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] transition ${obj.id === selectedId ? 'border-cyan-300/55 bg-cyan-300/14 text-cyan-50' : 'border-white/10 bg-white/[0.035] text-slate-300 hover:border-white/20 hover:bg-white/[0.07]'}`} onClick={() => setSelectedId(obj.id)}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: obj.color }} />
                <span className="min-w-0 flex-1 truncate">{obj.name}</span>
              </button>
            ))}
          </div>
        </aside>

        <main className="relative min-h-[520px] bg-[radial-gradient(circle_at_30%_20%,rgba(14,165,233,.16),transparent_34%),linear-gradient(145deg,#101827,#111827_42%,#152033)]">
          <div ref={wrapRef} className="absolute inset-0">
            <canvas
              ref={canvasRef}
              className="nodrag nopan h-full w-full cursor-grab active:cursor-grabbing"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={onWheel}
              title="拖动画布旋转视角，滚轮缩放，点击对象选中"
            />
          </div>
          <div className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/10 bg-slate-950/55 px-2 py-1 text-[11px] text-slate-300 shadow-lg backdrop-blur">
            拖拽旋转 · 滚轮缩放 · 点击选中
          </div>
          {data?.imageUrl ? (
            <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-md border border-emerald-300/20 bg-emerald-950/50 px-2 py-1 text-[11px] text-emerald-100 shadow-lg backdrop-blur">
              <span className="h-2 w-2 rounded-full bg-emerald-300" /> 已有截图输出
            </div>
          ) : null}
          {status ? (
            <div className="absolute bottom-3 right-3 max-w-[320px] rounded-md border border-white/10 bg-slate-950/62 px-2 py-1 text-[11px] text-slate-200 shadow-lg backdrop-blur">
              {status}
            </div>
          ) : null}
        </main>

        <aside className="nodrag nopan border-l border-white/10 bg-slate-900/82 p-2" onMouseDown={(event) => event.stopPropagation()}>
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[11px] font-semibold text-slate-300">属性检查器</div>
            <div className="flex gap-1">
              <button className={iconButton} onClick={duplicateSelected} disabled={!selected} title="复制对象" aria-label="复制对象"><Plus size={14} /></button>
              <button className={iconButton} onClick={deleteSelected} disabled={!selected} title="删除对象" aria-label="删除对象"><Trash2 size={14} /></button>
            </div>
          </div>

          {selected ? (
            <div className="space-y-3">
              <label className="block space-y-1 text-[11px] text-slate-400">
                名称
                <input className={`${inputClass} w-full`} value={selected.name} onChange={(event) => patchSelected({ name: event.target.value.slice(0, 40) })} />
              </label>

              <div>
                <div className="mb-1 text-[11px] text-slate-400">颜色</div>
                <div className="flex flex-wrap gap-1.5">
                  {DEFAULT_COLORS.map((color) => (
                    <button key={color} className={`nodrag nopan h-7 w-7 rounded-md border ${selected.color === color ? 'border-white' : 'border-white/10'}`} style={{ background: color }} onClick={() => patchSelected({ color })} title={color} aria-label={`设置颜色 ${color}`} />
                  ))}
                  <input className="nodrag nopan h-7 w-9 cursor-pointer rounded border border-white/10 bg-transparent" type="color" value={selected.color} onChange={(event) => patchSelected({ color: event.target.value })} title="自定义颜色" />
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] text-slate-400">移动</div>
                <div className="grid grid-cols-3 gap-1">
                  <span />
                  <button className={iconButton} onClick={() => moveSelected(0, -MOVE_STEP)} title="向前"><ChevronUp size={15} /></button>
                  <span />
                  <button className={iconButton} onClick={() => moveSelected(-MOVE_STEP, 0)} title="向左"><ChevronLeft size={15} /></button>
                  <button className={iconButton} onClick={() => patchSelectedVec('position', { x: 0, z: 0 })} title="回到中心"><Home size={14} /></button>
                  <button className={iconButton} onClick={() => moveSelected(MOVE_STEP, 0)} title="向右"><ChevronRight size={15} /></button>
                  <span />
                  <button className={iconButton} onClick={() => moveSelected(0, MOVE_STEP)} title="向后"><ChevronDown size={15} /></button>
                  <span />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label key={`pos-${axis}`} className="space-y-1 text-[10px] uppercase text-slate-500">
                    P {axis}
                    <input className={`${inputClass} w-full`} type="number" step="0.1" value={round(selected.position[axis])} onChange={(event) => patchSelectedVec('position', { [axis]: Number(event.target.value) || 0 })} />
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label key={`scale-${axis}`} className="space-y-1 text-[10px] uppercase text-slate-500">
                    S {axis}
                    <input className={`${inputClass} w-full`} type="number" step="0.1" min="0.1" value={round(selected.scale[axis])} onChange={(event) => patchSelectedVec('scale', { [axis]: clamp(Number(event.target.value) || 0.1, 0.1, 8) })} />
                  </label>
                ))}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span>朝向</span>
                  <span>{round(selected.rotation.y)}°</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button className={panelButton} onClick={() => patchSelectedVec('rotation', { y: round(selected.rotation.y - ROTATE_STEP) })}>左转</button>
                  <button className={panelButton} onClick={() => patchSelectedVec('rotation', { y: round(selected.rotation.y + ROTATE_STEP) })}>右转</button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-[11px] text-slate-300">
                <input className="nodrag nopan" type="checkbox" checked={selected.visible !== false} onChange={(event) => patchSelected({ visible: event.target.checked })} />
                显示对象
              </label>
            </div>
          ) : (
            <div className="rounded-lg border border-white/10 bg-white/[0.035] p-3 text-[12px] leading-5 text-slate-400">点击舞台里的对象，或从左侧列表选择一个对象。</div>
          )}

          <div className="mt-4 border-t border-white/10 pt-3">
            <div className="mb-1 text-[11px] font-semibold text-slate-300">镜头</div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-[10px] uppercase text-slate-500">
                FOV
                <input className={`${inputClass} w-full`} type="number" min="24" max="75" value={round(view.fov)} onChange={(event) => setView({ ...view, fov: clamp(Number(event.target.value) || 42, 24, 75) })} />
              </label>
              <label className="space-y-1 text-[10px] uppercase text-slate-500">
                距离
                <input className={`${inputClass} w-full`} type="number" min="3" max="24" step="0.5" value={round(view.distance)} onChange={(event) => setView({ ...view, distance: clamp(Number(event.target.value) || 9, 3, 24) })} />
              </label>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

export default memo(DirectorStageV2Node);
