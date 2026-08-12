import { memo, useCallback, useEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Box,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Eye,
  EyeOff,
  Glasses,
  Hand,
  Image as ImageIcon,
  Lock,
  Unlock,
  Menu,
  Move,
  Package,
  PersonStanding,
  Plus,
  RotateCcw,
  Save,
  Smile,
  Trash2,
  User,
  UsersRound,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { clone as cloneSkeletonObject } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { uploadDataUrl } from '../../services/imageOps';
import { DIRECTOR3D_V2_POSE_PRESETS, type Director3dV2PosePreset } from '../../data/director3dV2PosePresets';
import { useUpdateNodeData } from './useUpdateNodeData';

type Vec3 = [number, number, number];
type AssetKind = 'model' | 'image';
type AssetGroup = 'characters' | 'props' | 'attachables' | 'emotions' | 'uploads';
type TransformMode = 'translate' | 'rotate' | 'scale';
type TopMode = 'camera' | 'object' | 'person';
type SelectionKind = 'camera' | 'entity';
type PropertyTab = 'general' | 'hand' | 'pose' | 'group' | 'attachable' | 'emotion' | 'clothes';
type HandSide = 'Left' | 'Right' | 'Both';
type SkeletonRotation = { x?: number; y?: number; z?: number };
type SkeletonPosition = { x?: number; y?: number; z?: number };
type SkeletonState = Record<string, { name: string; rotation: SkeletonRotation; position?: SkeletonPosition }>;

interface DirectorCamera {
  id: string;
  name: string;
  focalLength: number;
  height: number;
  shotSize: string;
  angle: string;
  position: Vec3;
  rotation: Vec3;
  fov: number;
  locked?: boolean;
}

interface DirectorAsset {
  id: string;
  source: 'seed' | 'user';
  kind: AssetKind;
  group: AssetGroup;
  category: string;
  name: string;
  fileUrl: string;
  thumbnailUrl?: string;
  createdAt?: number;
}

interface StageEntity {
  id: string;
  assetId: string;
  kind: AssetKind;
  group: AssetGroup;
  name: string;
  fileUrl: string;
  thumbnailUrl?: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  skeleton?: SkeletonState;
  posePresetId?: string | null;
  handPosePresetId?: string | null;
  locked?: boolean;
  visible?: boolean;
  accessories?: Array<{ id: string; name: string; fileUrl: string }>;
  emotionAssetId?: string | null;
  emotion?: { id: string; name: string; fileUrl: string } | null;
}

interface DirectorProject {
  version: 1;
  entities: StageEntity[];
  background: string;
  transformMode: TransformMode;
  camera: DirectorCamera;
  cameras: DirectorCamera[];
  activeCameraId: string;
  showLabels: boolean;
  lastUpdated: number;
}

interface LibraryPayload {
  categories: Array<{ id: AssetGroup; label: string }>;
  items: DirectorAsset[];
}

interface StageViewportHandle {
  capture: () => string | null;
  resetCamera: () => void;
  setEntityTransformMode: (mode: TransformMode) => void;
}

interface ViewSelection {
  id: string;
  kind: SelectionKind;
  boneName?: string;
}

interface PosePreset {
  id: string;
  name: string;
  keywords: string;
  priority?: number;
  skeleton: SkeletonState;
}

interface HandPreset {
  id: string;
  name: string;
  keywords: string;
  skeleton: SkeletonState;
}

const COLOR = '#818cf8';
const DEFAULT_BACKGROUND = '#dedede';
const DEFAULT_ACTOR_URL = '/asset-files/director3d-v2/dummies/adult-male.glb';
const DEFAULT_ACTOR_THUMB = '/asset-files/director3d-v2/dummies/adult-male.jpg';

const PRIMITIVE_ASSETS: DirectorAsset[] = [
  ['cube', '立方体'], ['box', '长方体'], ['sphere', '球体'], ['cylinder', '圆柱体'], ['cone', '圆锥体'],
  ['plane', '平面板'], ['wall', '竖板'], ['ramp', '斜坡'], ['ring', '圆环'], ['disc', '圆盘'],
].map(([shape, name]) => ({
  id: `primitive-${shape}`,
  source: 'seed' as const,
  kind: 'model' as const,
  group: 'props' as const,
  category: 'shapes',
  name,
  fileUrl: `primitive://${shape}`,
}));

const FALLBACK_ASSETS: DirectorAsset[] = [
  ...PRIMITIVE_ASSETS,
  { id: 'seed-dummies-adult-male', source: 'seed', kind: 'model', group: 'characters', category: 'dummies', name: '演员1', fileUrl: DEFAULT_ACTOR_URL, thumbnailUrl: DEFAULT_ACTOR_THUMB },
  { id: 'seed-dummies-adult-female', source: 'seed', kind: 'model', group: 'characters', category: 'dummies', name: '成年女性', fileUrl: '/asset-files/director3d-v2/dummies/adult-female.glb', thumbnailUrl: '/asset-files/director3d-v2/dummies/adult-female.jpg' },
  { id: 'seed-dummies-teen-male', source: 'seed', kind: 'model', group: 'characters', category: 'dummies', name: '少年男性', fileUrl: '/asset-files/director3d-v2/dummies/teen-male.glb', thumbnailUrl: '/asset-files/director3d-v2/dummies/teen-male.jpg' },
  { id: 'seed-dummies-child', source: 'seed', kind: 'model', group: 'characters', category: 'dummies', name: '儿童', fileUrl: '/asset-files/director3d-v2/dummies/child.glb', thumbnailUrl: '/asset-files/director3d-v2/dummies/child.jpg' },
  { id: 'seed-objects-chair', source: 'seed', kind: 'model', group: 'props', category: 'objects', name: '椅子', fileUrl: '/asset-files/director3d-v2/objects/chair.glb' },
  { id: 'seed-objects-bed-full', source: 'seed', kind: 'model', group: 'props', category: 'objects', name: '床', fileUrl: '/asset-files/director3d-v2/objects/bed-full.glb', thumbnailUrl: '/asset-files/director3d-v2/objects/bed-full.jpg' },
  { id: 'seed-attachables-hair', source: 'seed', kind: 'model', group: 'attachables', category: 'attachables', name: '短发', fileUrl: '/asset-files/director3d-v2/attachables/hair.glb', thumbnailUrl: '/asset-files/director3d-v2/attachables/hair.jpg' },
  { id: 'seed-attachables-glasses', source: 'seed', kind: 'model', group: 'attachables', category: 'attachables', name: '眼镜', fileUrl: '/asset-files/director3d-v2/attachables/glasses.glb', thumbnailUrl: '/asset-files/director3d-v2/attachables/glasses.jpg' },
];

const BONE_CONTROLS = [
  { name: 'Hips', label: '骨盆' },
  { name: 'Spine', label: '脊柱' },
  { name: 'Spine1', label: '胸腔' },
  { name: 'Neck', label: '颈部' },
  { name: 'Head', label: '头部' },
  { name: 'LeftShoulder', label: '左肩' },
  { name: 'LeftArm', label: '左上臂' },
  { name: 'LeftForeArm', label: '左前臂' },
  { name: 'LeftHand', label: '左手腕' },
  { name: 'RightShoulder', label: '右肩' },
  { name: 'RightArm', label: '右上臂' },
  { name: 'RightForeArm', label: '右前臂' },
  { name: 'RightHand', label: '右手腕' },
  { name: 'LeftUpLeg', label: '左大腿' },
  { name: 'LeftLeg', label: '左小腿' },
  { name: 'LeftFoot', label: '左脚' },
  { name: 'RightUpLeg', label: '右大腿' },
  { name: 'RightLeg', label: '右小腿' },
  { name: 'RightFoot', label: '右脚' },
];

function bone(name: string, x = 0, y = 0, z = 0): SkeletonState {
  return { [name]: { name, rotation: { x, y, z } } };
}

function bones(...items: SkeletonState[]): SkeletonState {
  return Object.assign({}, ...items);
}

const POSE_PRESETS: PosePreset[] = DIRECTOR3D_V2_POSE_PRESETS as Director3dV2PosePreset[];

const HAND_PRESETS: HandPreset[] = [
  { id: 'open', name: '张开', keywords: 'open hand palm', skeleton: {} },
  { id: 'fist', name: '握拳', keywords: 'fist closed hand', skeleton: bones(bone('RightHandThumb1', 0, 0, -28), bone('RightHandThumb2', 0, 0, -36), bone('RightHandIndex1', 0, 0, -62), bone('RightHandIndex2', 0, 0, -68), bone('RightHandMiddle1', 0, 0, -66), bone('RightHandMiddle2', 0, 0, -72), bone('RightHandRing1', 0, 0, -66), bone('RightHandRing2', 0, 0, -72), bone('RightHandPinky1', 0, 0, -70), bone('RightHandPinky2', 0, 0, -76)) },
  { id: 'peace', name: '胜利手势', keywords: 'peace v sign', skeleton: bones(bone('RightHandThumb1', 0, 0, -22), bone('RightHandRing1', 0, 0, -70), bone('RightHandRing2', 0, 0, -74), bone('RightHandPinky1', 0, 0, -74), bone('RightHandPinky2', 0, 0, -78)) },
  { id: 'point-index', name: '食指指向', keywords: 'index point', skeleton: bones(bone('RightHandThumb1', 0, 0, -16), bone('RightHandMiddle1', 0, 0, -70), bone('RightHandMiddle2', 0, 0, -72), bone('RightHandRing1', 0, 0, -72), bone('RightHandRing2', 0, 0, -74), bone('RightHandPinky1', 0, 0, -76), bone('RightHandPinky2', 0, 0, -78)) },
  { id: 'relaxed', name: '自然弯曲', keywords: 'relaxed natural hand', skeleton: bones(bone('RightHandThumb1', 0, 0, -8), bone('RightHandIndex1', 0, 0, -12), bone('RightHandMiddle1', 0, 0, -16), bone('RightHandRing1', 0, 0, -18), bone('RightHandPinky1', 0, 0, -22)) },
];

const HAND_BONE_PATTERN = /Hand(Thumb|Index|Middle|Ring|Pinky)|Hand$/;

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function rounded(value: number, digits = 2) {
  const m = 10 ** digits;
  return Math.round(value * m) / m;
}

function focalLengthToFov(focalLength: number) {
  return THREE.MathUtils.radToDeg(2 * Math.atan(18 / Math.max(1, focalLength)));
}

function fovToFocalLength(fov: number) {
  return 18 / Math.tan(THREE.MathUtils.degToRad(Math.max(1, fov)) / 2);
}

function makeDefaultActor(): StageEntity {
  return {
    id: uid('actor'),
    assetId: 'seed-dummies-adult-male',
    kind: 'model',
    group: 'characters',
    name: '演员1',
    fileUrl: DEFAULT_ACTOR_URL,
    thumbnailUrl: DEFAULT_ACTOR_THUMB,
    position: [0.33, 0, 1.82],
    rotation: [0, -1, 0],
    scale: [1, 1, 1],
    visible: true,
  };
}

function defaultProject(): DirectorProject {
  const camera: DirectorCamera = { id: 'camera-1', name: 'Camera 1', focalLength: 67.77, height: 1.48, shotSize: 'Shot Size', angle: 'Camera Angle', position: [0, 1.48, 5.8], rotation: [0, 0, 0], fov: 39.6, locked: false };
  return {
    version: 1,
    entities: [makeDefaultActor()],
    background: DEFAULT_BACKGROUND,
    transformMode: 'translate',
    camera,
    cameras: [camera],
    activeCameraId: camera.id,
    showLabels: true,
    lastUpdated: Date.now(),
  };
}

function normalizeProject(value: any): DirectorProject {
  const base = defaultProject();
  if (!value || typeof value !== 'object') return base;
  const entities = Array.isArray(value.entities) && value.entities.length > 0
    ? value.entities.map((entity: any) => ({ ...entity, locked: Boolean(entity?.locked), visible: entity?.visible !== false, skeleton: normalizeSkeleton(entity?.skeleton) }))
    : [makeDefaultActor()];
  const legacyCamera = { ...base.camera, ...(value.camera || {}), id: value.camera?.id || 'camera-1', locked: Boolean(value.camera?.locked) } as DirectorCamera;
  const cameras: DirectorCamera[] = Array.isArray(value.cameras) && value.cameras.length
    ? value.cameras.map((camera: any, index: number) => ({ ...base.camera, ...camera, id: camera?.id || `camera-${index + 1}`, locked: Boolean(camera?.locked) }))
    : [legacyCamera];
  const activeCameraId = cameras.some((camera) => camera.id === value.activeCameraId) ? value.activeCameraId : cameras[0].id;
  const activeCamera = cameras.find((camera) => camera.id === activeCameraId) || cameras[0];
  return {
    ...base,
    ...value,
    entities,
    camera: activeCamera,
    cameras,
    activeCameraId,
    showLabels: value.showLabels !== false,
    transformMode: ['translate', 'rotate', 'scale'].includes(value.transformMode) ? value.transformMode : 'translate',
  };
}

function vector(values: Vec3 | undefined, fallback: Vec3): Vec3 {
  if (!Array.isArray(values) || values.length !== 3) return fallback;
  return [Number(values[0]) || 0, Number(values[1]) || 0, Number(values[2]) || 0];
}

function normalizeSkeleton(value: unknown): SkeletonState | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: SkeletonState = {};
  Object.entries(value as Record<string, any>).forEach(([key, raw]) => {
    const name = String(raw?.name || key);
    const rotation = raw?.rotation || {};
    const x = Number(rotation.x || 0);
    const y = Number(rotation.y || 0);
    const z = Number(rotation.z || 0);
    const position = raw?.position;
    const normalizedPosition = position ? { x: Number(position.x || 0), y: Number(position.y || 0), z: Number(position.z || 0) } : undefined;
    if (Number.isFinite(x) || Number.isFinite(y) || Number.isFinite(z)) out[name] = { name, rotation: { x, y, z }, position: normalizedPosition };
  });
  return Object.keys(out).length ? out : undefined;
}

function cloneSkeleton(value?: SkeletonState): SkeletonState {
  const out: SkeletonState = {};
  Object.entries(value || {}).forEach(([key, item]) => {
    out[key] = { name: item.name, rotation: { ...item.rotation }, position: item.position ? { ...item.position } : undefined };
  });
  return out;
}

function clearHandSkeleton(value: SkeletonState | undefined, side: HandSide): SkeletonState {
  const out = cloneSkeleton(value);
  Object.keys(out).forEach((name) => {
    const isLeft = name.startsWith('Left');
    const isRight = name.startsWith('Right');
    const sideMatches = side === 'Both' || (side === 'Left' && isLeft) || (side === 'Right' && isRight);
    if (sideMatches && HAND_BONE_PATTERN.test(name)) delete out[name];
  });
  return out;
}

function mirrorHandBone(name: string, rotation: SkeletonRotation): [string, SkeletonRotation] {
  return [name.replace(/^Right/, 'Left'), { x: rotation.x || 0, y: -(rotation.y || 0), z: -(rotation.z || 0) }];
}

function handPresetSkeleton(preset: HandPreset, side: HandSide): SkeletonState {
  const out: SkeletonState = {};
  Object.values(preset.skeleton).forEach((item) => {
    if (side === 'Right' || side === 'Both') out[item.name] = { name: item.name, rotation: { ...item.rotation } };
    if (side === 'Left' || side === 'Both') {
      const [name, rotation] = mirrorHandBone(item.name, item.rotation);
      out[name] = { name, rotation };
    }
  });
  return out;
}

function mirrorSkeleton(value?: SkeletonState): SkeletonState {
  const out: SkeletonState = {};
  Object.values(value || {}).forEach((item) => {
    let name = item.name;
    if (name.startsWith('Left')) name = name.replace(/^Left/, 'Right');
    else if (name.startsWith('Right')) name = name.replace(/^Right/, 'Left');
    out[name] = {
      name,
      rotation: {
        x: item.rotation.x || 0,
        y: -(item.rotation.y || 0),
        z: -(item.rotation.z || 0),
      },
      position: item.position ? { x: -(item.position.x || 0), y: item.position.y || 0, z: item.position.z || 0 } : undefined,
    };
  });
  return out;
}

function applySkeletonToObject(root: THREE.Object3D, skeleton?: SkeletonState) {
  const states = normalizeSkeleton(skeleton) || {};
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  root.traverse((child: any) => {
    if (child.isSkinnedMesh && child.skeleton) skinnedMeshes.push(child as THREE.SkinnedMesh);
  });
  skinnedMeshes.forEach((mesh) => mesh.skeleton.pose());
  skinnedMeshes.forEach((mesh) => {
    mesh.skeleton.bones.forEach((item) => {
      const next = states[item.name];
      if (!next) return;
      item.rotation.set(
        THREE.MathUtils.degToRad(next.rotation.x || 0),
        THREE.MathUtils.degToRad(next.rotation.y || 0),
        THREE.MathUtils.degToRad(next.rotation.z || 0),
      );
    });
    mesh.skeleton.update();
  });
}

function buildPrompt(project: DirectorProject) {
  const lines = project.entities.map((entity, index) => {
    const pos = entity.position.map((n) => rounded(n, 2)).join(', ');
    return `${index + 1}. ${entity.name} at (${pos}), rotation ${rounded(entity.rotation[1], 1)} degrees`;
  });
  return `3D导演台V2场景，${project.camera.name}，镜头 ${project.camera.focalLength}mm，高度 ${project.camera.height}m。\n${lines.join('\n')}`;
}

async function fetchLibrary(): Promise<LibraryPayload> {
  try {
    const response = await fetch('/api/director3d-v2/library');
    const json = await response.json();
    if (!response.ok || !json.success) throw new Error(json?.error || `HTTP ${response.status}`);
    const remoteItems = Array.isArray(json.data?.items) ? json.data.items : [];
    const items = [...PRIMITIVE_ASSETS, ...remoteItems.filter((item: DirectorAsset) => !item.id.startsWith('primitive-'))];
    return { categories: json.data?.categories || [], items };
  } catch {
    return { categories: [], items: FALLBACK_ASSETS };
  }
}

function applyEntityTransform(object: THREE.Object3D, entity: StageEntity) {
  const pos = vector(entity.position, [0, 0, 0]);
  const rot = vector(entity.rotation, [0, 0, 0]);
  const scale = vector(entity.scale, [1, 1, 1]).map((n) => Math.max(0.02, Number(n) || 1)) as Vec3;
  object.position.set(pos[0], pos[1], pos[2]);
  object.rotation.set(THREE.MathUtils.degToRad(rot[0]), THREE.MathUtils.degToRad(rot[1]), THREE.MathUtils.degToRad(rot[2]));
  object.scale.set(scale[0], scale[1], scale[2]);
}

function normalizeLoadedModel(root: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxSide = Math.max(size.x, size.y, size.z);
  if (maxSide > 0) {
    const scale = 1.95 / maxSide;
    root.scale.multiplyScalar(scale);
    root.position.sub(center.multiplyScalar(scale));
  }
  const normalizedBox = new THREE.Box3().setFromObject(root);
  root.position.y -= normalizedBox.min.y;
}

function makePrimitiveObject(fileUrl: string) {
  const shape = fileUrl.replace('primitive://', '');
  const material = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.78, metalness: 0.04 });
  let geometry: THREE.BufferGeometry;
  switch (shape) {
    case 'box': geometry = new THREE.BoxGeometry(1.4, 0.32, 1); break;
    case 'sphere': geometry = new THREE.SphereGeometry(0.55, 32, 20); break;
    case 'cylinder': geometry = new THREE.CylinderGeometry(0.45, 0.45, 1.15, 28); break;
    case 'cone': geometry = new THREE.ConeGeometry(0.58, 1.2, 28); break;
    case 'plane': geometry = new THREE.BoxGeometry(1.35, 0.06, 1); break;
    case 'wall': geometry = new THREE.BoxGeometry(1.35, 1.35, 0.08); break;
    case 'ramp': {
      const shapeGeometry = new THREE.BufferGeometry();
      shapeGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
        -0.7, 0, -0.5, 0.7, 0, -0.5, -0.7, 0, 0.5, 0.7, 0, 0.5,
        -0.7, 0.75, 0.5, 0.7, 0.75, 0.5,
      ], 3));
      shapeGeometry.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 0, 2, 4, 0, 4, 1, 1, 4, 5, 1, 5, 3]);
      shapeGeometry.computeVertexNormals();
      geometry = shapeGeometry;
      break;
    }
    case 'ring': geometry = new THREE.TorusGeometry(0.52, 0.13, 16, 40); break;
    case 'disc': geometry = new THREE.CylinderGeometry(0.58, 0.58, 0.08, 32); break;
    default: geometry = new THREE.BoxGeometry(1, 1, 1);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const bounds = new THREE.Box3().setFromObject(mesh);
  mesh.position.y -= bounds.min.y;
  return mesh;
}

let thumbnailRenderer: PoseThumbnailRenderer | null = null;
let thumbnailQueue: Promise<unknown> = Promise.resolve();
const thumbnailCache = new Map<string, string>();
let thumbnailActorPromise: Promise<THREE.Object3D> | null = null;

function loadThumbnailActor() {
  if (!thumbnailActorPromise) {
    thumbnailActorPromise = new GLTFLoader().loadAsync(DEFAULT_ACTOR_URL).then((gltf) => gltf.scene);
  }
  return thumbnailActorPromise;
}

function flattenMaterials(root: THREE.Object3D) {
  root.traverse((child: any) => {
    if (!child.isMesh) return;
    child.castShadow = false;
    child.receiveShadow = false;
    child.material = new THREE.MeshStandardMaterial({ color: 0xbdbdbd, roughness: 0.8, metalness: 0 });
  });
}

class PoseThumbnailRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private group: THREE.Group;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setClearColor(0x3e4043, 1);
    this.renderer.setPixelRatio(2);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, 68 / 100, 0.01, 1000);
    this.camera.position.set(0, 1.02, 2.15);
    this.camera.lookAt(0, 0.98, 0);
    this.group = new THREE.Group();
    this.group.rotation.y = Math.PI / 20;
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const key = new THREE.DirectionalLight(0xffffff, 0.8);
    key.position.set(0, 5, 3);
    this.scene.add(key, this.group, this.camera);
  }

  async renderPose(id: string, skeleton: SkeletonState) {
    const cached = thumbnailCache.get(id);
    if (cached) return cached;
    this.clearGroup();
    const source = await loadThumbnailActor();
    const model = cloneSkeletonObject(source) as THREE.Object3D;
    flattenMaterials(model);
    normalizeLoadedModel(model);
    applySkeletonToObject(model, skeleton);
    this.group.add(model);
    this.renderer.setSize(136, 200, false);
    this.renderer.render(this.scene, this.camera);
    const dataUrl = this.renderer.domElement.toDataURL('image/jpeg', 0.88);
    thumbnailCache.set(id, dataUrl);
    return dataUrl;
  }

  private clearGroup() {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.traverse((item: any) => {
        if (!item.isMesh) return;
        const materials = Array.isArray(item.material) ? item.material : [item.material];
        materials.forEach((material: THREE.Material) => material?.dispose?.());
      });
    }
  }
}

function renderPoseThumbnail(preset: PosePreset) {
  const job = thumbnailQueue.catch(() => undefined).then(async () => {
    thumbnailRenderer ??= new PoseThumbnailRenderer();
    return thumbnailRenderer.renderPose(preset.id, preset.skeleton);
  });
  thumbnailQueue = job.catch(() => undefined);
  return job as Promise<string>;
}

function findSkinnedMesh(root: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  root.traverse((child: any) => {
    if (!found && child.isSkinnedMesh && child.skeleton) found = child as THREE.SkinnedMesh;
  });
  return found;
}

function addRigOverlay(root: THREE.Group, model: THREE.Object3D, entityId: string) {
  const skinned = findSkinnedMesh(model);
  if (!skinned) return;
  const boneMap = new Map<string, THREE.Bone>();
  skinned.skeleton.bones.forEach((bone) => boneMap.set(bone.name, bone));
  const helperGroup = new THREE.Group();
  helperGroup.name = 'director3d-v2-rig-handles';
  const handleGeo = new THREE.SphereGeometry(0.055, 18, 18);
  const normalMat = new THREE.MeshBasicMaterial({ color: 0x4f2bd8, depthTest: false });
  const hotMat = new THREE.MeshBasicMaterial({ color: 0x8b22f4, depthTest: false });
  const handles: Array<{ handle: THREE.Mesh; bone: THREE.Bone; boneName: string }> = [];
  BONE_CONTROLS.forEach((item) => {
    const boneObj = boneMap.get(item.name);
    if (!boneObj) return;
    boneObj.userData = { ...boneObj.userData, entityId, boneName: item.name, isDirectorBone: true };
    const handle = new THREE.Mesh(handleGeo, item.name === 'Hips' ? hotMat : normalMat);
    handle.renderOrder = 50;
    handle.userData = { entityId, boneName: item.name, isBoneHandle: true, bone: boneObj };
    helperGroup.add(handle);
    handles.push({ handle, bone: boneObj, boneName: item.name });
  });
  root.userData.boneMap = boneMap;
  root.userData.rigSpace = model;
  root.userData.rigHandles = handles;
  const skeletonHelper = new THREE.SkeletonHelper(model);
  const helperMaterial = skeletonHelper.material as THREE.LineBasicMaterial;
  helperMaterial.color.setHex(0x6537d8);
  helperMaterial.depthTest = false;
  helperMaterial.transparent = true;
  helperMaterial.opacity = 0.8;
  skeletonHelper.renderOrder = 45;
  skeletonHelper.userData.isRigHelper = true;
  model.updateMatrix();
  skeletonHelper.matrix = model.matrix.clone();
  root.userData.skeletonHelper = skeletonHelper;
  // SkeletonHelper already writes vertices in model-local coordinates. Parent it
  // to the entity root and apply only the model's local normalization matrix.
  root.add(skeletonHelper);
  model.add(helperGroup);
}

function syncActorAccessories(root: THREE.Group, entity: StageEntity, loader: GLTFLoader) {
  const model = root.userData.rigSpace as THREE.Object3D | undefined;
  if (!model) return;

  let group = model.getObjectByName('director3d-v2-accessories') as THREE.Group | undefined;
  if (!group) {
    group = new THREE.Group();
    group.name = 'director3d-v2-accessories';
    model.add(group);
  }

  const desired = entity.accessories || [];
  const desiredIds = new Set(desired.map((accessory) => accessory.id));
  root.userData.desiredAccessoryIds = desiredIds;
  const loading = (root.userData.loadingAccessoryIds ||= new Set<string>()) as Set<string>;

  for (const child of [...group.children]) {
    const accessoryId = child.userData.accessoryId as string | undefined;
    if (accessoryId && !desiredIds.has(accessoryId)) {
      group.remove(child);
      child.traverse((item: any) => {
        if (!item.isMesh) return;
        item.geometry?.dispose?.();
        const materials = Array.isArray(item.material) ? item.material : [item.material];
        materials.forEach((material: THREE.Material) => material?.dispose?.());
      });
    }
  }

  desired.forEach((accessory) => {
    if (group!.children.some((child) => child.userData.accessoryId === accessory.id) || loading.has(accessory.id)) return;
    loading.add(accessory.id);
    loader.load(accessory.fileUrl, (gltf) => {
      loading.delete(accessory.id);
      const currentDesired = root.userData.desiredAccessoryIds as Set<string> | undefined;
      if (!group?.parent || !currentDesired?.has(accessory.id)) return;
      const accessoryRoot = gltf.scene;
      accessoryRoot.userData.accessoryId = accessory.id;
      accessoryRoot.traverse((child: any) => {
        if (!child.isMesh) return;
        child.castShadow = true;
        child.receiveShadow = true;
      });
      group.add(accessoryRoot);
    }, undefined, () => loading.delete(accessory.id));
  });
}

function syncActorEmotion(root: THREE.Group, entity: StageEntity, textureLoader: THREE.TextureLoader) {
  const boneMap = root.userData.boneMap as Map<string, THREE.Bone> | undefined;
  const head = boneMap?.get('Head');
  if (!head) return;

  const current = head.getObjectByName('director3d-v2-emotion') as THREE.Mesh | undefined;
  const emotion = entity.emotion || null;
  root.userData.desiredEmotionId = emotion?.id || null;
  if (current?.userData.emotionId === emotion?.id) return;
  if (current) {
    head.remove(current);
    current.geometry.dispose();
    (current.material as THREE.Material).dispose();
  }
  if (!emotion) return;

  textureLoader.load(emotion.fileUrl, (texture) => {
    if (root.userData.desiredEmotionId !== emotion.id || !head.parent) {
      texture.dispose();
      return;
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.19), material);
    decal.name = 'director3d-v2-emotion';
    decal.userData.emotionId = emotion.id;
    decal.position.set(0, 0.075, 0.115);
    decal.renderOrder = 30;
    head.add(decal);
  });
}

const StageViewport = forwardRef<StageViewportHandle, {
  project: DirectorProject;
  selectedId: string;
  onSelect: (id: string) => void;
  onEntityPatch: (id: string, patch: Partial<StageEntity>) => void;
}>(({ project, selectedId, onSelect, onEntityPatch }, ref) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const objectsRef = useRef<Map<string, THREE.Object3D>>(new Map());
  const loadingRef = useRef<Set<string>>(new Set());
  const frameRef = useRef<number | null>(null);
  const onEntityPatchRef = useRef(onEntityPatch);
  const onSelectRef = useRef(onSelect);
  const entitiesRef = useRef(project.entities);
  const selectedIdRef = useRef(selectedId);
  const selectedBoneRef = useRef<{ entityId: string; boneName: string } | null>(null);
  const transformModeRef = useRef(project.transformMode);
  const cameraProjectRef = useRef(project.camera);
  const selectedEntityLocked = Boolean(project.entities.find((entity) => entity.id === selectedId)?.locked);

  useEffect(() => {
    entitiesRef.current = project.entities;
  }, [project.entities]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    transformModeRef.current = project.transformMode;
    cameraProjectRef.current = project.camera;
  }, [project.transformMode, project.camera]);

  useEffect(() => {
    onEntityPatchRef.current = onEntityPatch;
  }, [onEntityPatch]);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const resetCamera = useCallback(() => {
    const camera = cameraRef.current;
    const orbit = orbitRef.current;
    if (!camera || !orbit) return;
    camera.position.set(0, 1.45, 5.8);
    orbit.target.set(0, 1.05, 0.2);
    orbit.update();
  }, []);

  useImperativeHandle(ref, () => ({
    capture: () => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      if (!renderer || !scene || !camera) return null;
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    },
    resetCamera,
    setEntityTransformMode: (mode: TransformMode) => {
      const transform = transformRef.current;
      const root = objectsRef.current.get(selectedIdRef.current);
      if (!transform || !root) return;
      selectedBoneRef.current = null;
      transform.setSpace('world');
      transform.setMode(mode);
      transform.attach(root);
    },
  }), [resetCamera]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(project.background || DEFAULT_BACKGROUND);
    scene.fog = new THREE.Fog(project.background || DEFAULT_BACKGROUND, 12, 34);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(33, 1, 0.05, 120);
    camera.position.set(0, 1.45, 5.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const hemi = new THREE.HemisphereLight(0xffffff, 0xd0d0d0, 2.2);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(2.8, 5.5, 4.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    scene.add(key);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(32, 32),
      new THREE.MeshStandardMaterial({ color: 0xd5d5d5, roughness: 0.92, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(32, 48, 0xc7c7c7, 0xc7c7c7);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    scene.add(grid);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(0, 1.05, 0.2);
    orbitRef.current = orbit;

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.62);
    const transformHelper = transform.getHelper();
    transform.addEventListener('dragging-changed', (event: any) => {
      orbit.enabled = !event.value;
    });
    const commitTransform = () => {
      const object = transform.object;
      const boneName = object?.userData?.boneName;
      if (boneName && object instanceof THREE.Bone) {
        const id = object?.userData?.entityId;
        if (id) {
          selectedBoneRef.current = { entityId: id, boneName };
          onEntityPatchRef.current(id, {
            skeleton: {
              ...(entitiesRef.current.find((entity) => entity.id === id)?.skeleton || {}),
              [boneName]: {
                name: boneName,
                rotation: {
                  x: rounded(THREE.MathUtils.radToDeg(object.rotation.x), 1),
                  y: rounded(THREE.MathUtils.radToDeg(object.rotation.y), 1),
                  z: rounded(THREE.MathUtils.radToDeg(object.rotation.z), 1),
                },
              },
            },
            posePresetId: null,
          });
        }
        return;
      }
      const id = object?.userData?.entityId;
      if (!id) return;
      onEntityPatchRef.current(id, {
        position: [rounded(object.position.x), rounded(object.position.y), rounded(object.position.z)],
        rotation: [rounded(THREE.MathUtils.radToDeg(object.rotation.x)), rounded(THREE.MathUtils.radToDeg(object.rotation.y)), rounded(THREE.MathUtils.radToDeg(object.rotation.z))],
        scale: [rounded(object.scale.x), rounded(object.scale.y), rounded(object.scale.z)],
      });
    };
    transform.addEventListener('mouseUp', commitTransform);
    scene.add(transformHelper);
    transformRef.current = transform;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onPointerDown = (event: PointerEvent) => {
      // TransformControls resolves its hovered axis before pointerdown. Do not
      // let scene picking detach the bone while the user grabs a rotation ring.
      if ((transform as any).dragging || transform.axis) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const roots = Array.from(objectsRef.current.values());
      const hits = raycaster.intersectObjects(roots, true);
      let current: THREE.Object3D | null = hits.find((hit) => hit.object.userData?.isBoneHandle)?.object || hits[0]?.object || null;
      if (current?.userData?.isBoneHandle) {
        const boneObj = current.userData.bone as THREE.Bone | undefined;
        if (!boneObj) return;
        const entityId = current.userData.entityId || '';
        if (entitiesRef.current.find((item) => item.id === entityId)?.locked) {
          transform.detach();
          onSelectRef.current(entityId);
          return;
        }
        transform.setMode('rotate');
        transform.setSpace('local');
        transform.attach(boneObj);
        selectedBoneRef.current = { entityId: current.userData.entityId || '', boneName: current.userData.boneName || boneObj.name };
        onSelectRef.current(current.userData.entityId || '');
        return;
      }
      while (current && !current.userData?.entityId) current = current.parent;
      const entityId = current?.userData?.entityId || '';
      const entity = entitiesRef.current.find((item) => item.id === entityId);
      const root = entityId ? objectsRef.current.get(entityId) : null;
      if (entity?.locked) {
        transform.detach();
        onSelectRef.current(entityId);
        return;
      }
      if (entity?.group === 'characters' && root) {
        selectedBoneRef.current = null;
        transform.setSpace('world');
        transform.setMode(transformModeRef.current);
        transform.attach(root);
      }
      onSelectRef.current(entityId);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const tick = () => {
      orbit.update();
      camera.rotation.z = THREE.MathUtils.degToRad(cameraProjectRef.current.rotation[2] || 0);
      objectsRef.current.forEach((object) => {
        const handles = object.userData.rigHandles as Array<{ handle: THREE.Mesh; bone: THREE.Bone }> | undefined;
        if (!handles) return;
        const rigSpace = object.userData.rigSpace as THREE.Object3D | undefined;
        if (!rigSpace) return;
        const inverse = new THREE.Matrix4().copy(rigSpace.matrixWorld).invert();
        handles.forEach(({ handle, bone }) => {
          bone.updateWorldMatrix(true, false);
          handle.position.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(inverse);
        });
      });
      renderer.render(scene, camera);
      frameRef.current = window.requestAnimationFrame(tick);
    };
    tick();

    return () => {
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      observer.disconnect();
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
      scene.remove(transformHelper);
      transform.removeEventListener('mouseUp', commitTransform);
      transform.dispose();
      orbit.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      objectsRef.current.forEach((object) => scene.remove(object));
      objectsRef.current.clear();
      scene.clear();
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.background = new THREE.Color(project.background || DEFAULT_BACKGROUND);
    scene.fog = new THREE.Fog(project.background || DEFAULT_BACKGROUND, 12, 34);
  }, [project.background]);

  useEffect(() => {
    const camera = cameraRef.current;
    const orbit = orbitRef.current;
    if (!camera || !orbit) return;
    const position = vector(project.camera.position, [0, project.camera.height || 1.48, 5.8]);
    const rotation = vector(project.camera.rotation, [0, 0, 0]);
    camera.position.set(...position);
    camera.rotation.set(
      THREE.MathUtils.degToRad(rotation[0]),
      THREE.MathUtils.degToRad(rotation[1]),
      THREE.MathUtils.degToRad(rotation[2]),
      'YXZ',
    );
    camera.fov = Number(project.camera.fov) || focalLengthToFov(project.camera.focalLength);
    camera.updateProjectionMatrix();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    orbit.target.copy(camera.position).add(forward.multiplyScalar(4));
    orbit.update();
  }, [project.camera.position, project.camera.rotation, project.camera.fov, project.camera.focalLength, project.camera.height]);

  useEffect(() => {
    if (orbitRef.current) orbitRef.current.enabled = !project.camera.locked;
  }, [project.camera.locked]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const loader = new GLTFLoader();
    const textureLoader = new THREE.TextureLoader();
    const activeIds = new Set(project.entities.map((entity) => entity.id));

    for (const [id, object] of objectsRef.current.entries()) {
      if (!activeIds.has(id)) {
        scene.remove(object);
        objectsRef.current.delete(id);
      }
    }

    project.entities.forEach((entity) => {
      let existing = objectsRef.current.get(entity.id);
      if (existing && existing.userData.fileUrl !== entity.fileUrl) {
        const controlledObject = transformRef.current?.object;
        if (controlledObject && existing.getObjectByProperty('uuid', controlledObject.uuid)) transformRef.current?.detach();
        scene.remove(existing);
        objectsRef.current.delete(entity.id);
        loadingRef.current.delete(entity.id);
        existing = undefined;
      }
      if (existing) {
        existing.visible = entity.visible !== false;
        applyEntityTransform(existing, entity);
        if (entity.group === 'characters') {
          applySkeletonToObject(existing, entity.skeleton);
          syncActorAccessories(existing as THREE.Group, entity, loader);
          syncActorEmotion(existing as THREE.Group, entity, textureLoader);
        }
        return;
      }
      if (loadingRef.current.has(entity.id)) return;
      loadingRef.current.add(entity.id);

      if (entity.fileUrl.startsWith('primitive://')) {
        const root = new THREE.Group();
        root.userData.entityId = entity.id;
        root.userData.fileUrl = entity.fileUrl;
        root.visible = entity.visible !== false;
        root.add(makePrimitiveObject(entity.fileUrl));
        applyEntityTransform(root, entity);
        scene.add(root);
        objectsRef.current.set(entity.id, root);
        loadingRef.current.delete(entity.id);
        return;
      }

      if (entity.kind === 'image') {
        textureLoader.load(entity.fileUrl, (texture) => {
          const root = new THREE.Group();
          root.userData.entityId = entity.id;
          root.userData.fileUrl = entity.fileUrl;
          root.visible = entity.visible !== false;
          const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
          root.add(new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), material));
          applyEntityTransform(root, entity);
          scene.add(root);
          objectsRef.current.set(entity.id, root);
          loadingRef.current.delete(entity.id);
        }, undefined, () => loadingRef.current.delete(entity.id));
        return;
      }

      loader.load(entity.fileUrl, (gltf) => {
        if (entitiesRef.current.find((item) => item.id === entity.id)?.fileUrl !== entity.fileUrl) {
          loadingRef.current.delete(entity.id);
          return;
        }
        const root = new THREE.Group();
        root.userData.entityId = entity.id;
        root.userData.fileUrl = entity.fileUrl;
        root.visible = entity.visible !== false;
        const model = gltf.scene;
        model.traverse((child: any) => {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.material) {
            child.material.transparent = true;
            child.material.opacity = entity.group === 'characters' ? 0.72 : 1;
          }
        });
        normalizeLoadedModel(model);
        root.add(model);
        if (entity.group === 'characters') {
          addRigOverlay(root, model, entity.id);
          syncActorAccessories(root, entity, loader);
          syncActorEmotion(root, entity, textureLoader);
        }
        const rigHandles = root.getObjectByName('director3d-v2-rig-handles');
        if (rigHandles) rigHandles.visible = entity.id === selectedIdRef.current;
        if (root.userData.skeletonHelper) root.userData.skeletonHelper.visible = entity.id === selectedIdRef.current;
        if (entity.group === 'characters') applySkeletonToObject(root, entity.skeleton);
        applyEntityTransform(root, entity);
        scene.add(root);
        objectsRef.current.set(entity.id, root);
        if (entity.id === selectedIdRef.current && entity.group === 'characters' && !entity.locked) {
          const transform = transformRef.current;
          if (transform) {
            transform.setMode(transformModeRef.current);
            transform.setSpace('world');
            transform.attach(root);
            selectedBoneRef.current = null;
          }
        }
        loadingRef.current.delete(entity.id);
      }, undefined, () => loadingRef.current.delete(entity.id));
    });
  }, [project.entities]);

  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;
    objectsRef.current.forEach((root, id) => {
      const handles = root.getObjectByName('director3d-v2-rig-handles');
      if (handles) handles.visible = id === selectedId;
      const helper = root.userData.skeletonHelper as THREE.SkeletonHelper | undefined;
      if (helper) helper.visible = id === selectedId;
    });
    if (transform.object?.userData?.isDirectorBone && transform.object.userData.entityId === selectedId) return;
    const object = selectedId ? objectsRef.current.get(selectedId) : null;
    const entity = project.entities.find((item) => item.id === selectedId);
    if (entity?.locked) {
      selectedBoneRef.current = null;
      transform.detach();
      return;
    }
    if (object && entity?.group === 'characters') {
      selectedBoneRef.current = null;
      transform.setMode(transformModeRef.current);
      transform.setSpace('world');
      transform.attach(object);
    } else if (object) {
      selectedBoneRef.current = null;
      transform.setSpace('world');
      transform.attach(object);
    } else {
      selectedBoneRef.current = null;
      transform.detach();
    }
  }, [selectedId, selectedEntityLocked]);

  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;
    if (transform.object instanceof THREE.Bone) {
      if (project.transformMode === 'rotate') {
        transform.setSpace('local');
        transform.setMode('rotate');
        return;
      }
      const root = selectedId ? objectsRef.current.get(selectedId) : null;
      if (root) {
        selectedBoneRef.current = null;
        transform.setSpace('world');
        transform.setMode(project.transformMode);
        transform.attach(root);
      }
      return;
    }
    transform.setSpace('world');
    transform.setMode(project.transformMode);
  }, [project.transformMode, selectedId]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden bg-[#dedede]" />;
});
StageViewport.displayName = 'StageViewport';

function Field({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="grid grid-cols-[1fr_130px] items-center gap-2 rounded bg-[#3f4245] text-sm text-zinc-300">
      <span className="px-3 text-right text-zinc-400">{label}</span>
      <input
        type="number"
        value={rounded(value, 2)}
        step={0.01}
        onChange={(event) => onChange(Number(event.target.value) || 0)}
        className="h-10 rounded bg-[#5a5d60] px-3 text-right font-semibold text-zinc-100 outline-none"
      />
    </label>
  );
}

function CameraProperties({ camera, onPatch }: { camera: DirectorProject['camera']; onPatch: (patch: Partial<DirectorProject['camera']>) => void }) {
  const patchVector = (key: 'position' | 'rotation', index: number, value: number) => {
    const next = [...camera[key]] as Vec3;
    next[index] = rounded(value, 2);
    onPatch({ [key]: next, ...(key === 'position' && index === 1 ? { height: rounded(value, 2) } : {}) });
  };
  return (
    <div className="space-y-2">
      <div className="mb-3 flex h-11 items-center gap-2 rounded bg-[#34383b] px-3 text-sm font-bold text-zinc-200"><Camera size={17} />相机参数</div>
      <Field label="X" value={camera.position[0]} onChange={(value) => patchVector('position', 0, value)} />
      <Field label="Y" value={camera.position[1]} onChange={(value) => patchVector('position', 1, value)} />
      <Field label="Z" value={camera.position[2]} onChange={(value) => patchVector('position', 2, value)} />
      <Field label="旋转" value={camera.rotation[1]} onChange={(value) => patchVector('rotation', 1, value)} />
      <Field label="滚动" value={camera.rotation[2]} onChange={(value) => patchVector('rotation', 2, value)} />
      <Field label="倾斜" value={camera.rotation[0]} onChange={(value) => patchVector('rotation', 0, value)} />
      <Field label="F.O.V." value={camera.fov} onChange={(value) => onPatch({ fov: Math.max(5, Math.min(150, value)), focalLength: rounded(fovToFocalLength(value), 2) })} />
    </div>
  );
}

const PRIMITIVE_ICONS: Record<string, string> = {
  cube: '□', box: '▰', sphere: '●', cylinder: '▣', cone: '△', plane: '▱', wall: '■', ramp: '⇱', ring: '○', disc: '◯',
};

function ObjectLibrary({ assets, onAdd }: { assets: DirectorAsset[]; onAdd: (asset: DirectorAsset) => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | 'shapes' | 'objects' | 'uploads'>('all');
  const filtered = assets.filter((asset) => {
    if (asset.group === 'characters' || asset.group === 'emotions' || asset.group === 'attachables') return false;
    if (category === 'shapes' && asset.category !== 'shapes') return false;
    if (category === 'objects' && asset.category !== 'objects') return false;
    if (category === 'uploads' && asset.source !== 'user') return false;
    return `${asset.name} ${asset.category}`.toLowerCase().includes(query.trim().toLowerCase());
  });
  return (
    <div className="space-y-2">
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索模型..." className="h-10 w-full rounded bg-[#25272a] px-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-500" />
      <div className="flex border-b border-white/10 text-xs">
        {([['all', '所有'], ['shapes', '形状'], ['objects', 'GLB 道具'], ['uploads', '我的']] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setCategory(id)} className={`border-b-2 px-3 py-2 ${category === id ? 'border-indigo-400 text-indigo-300' : 'border-transparent text-zinc-500'}`}>{label}</button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {filtered.map((asset) => {
          const primitive = asset.fileUrl.startsWith('primitive://') ? asset.fileUrl.replace('primitive://', '') : '';
          return (
            <button key={asset.id} type="button" title={`添加 ${asset.name}`} onClick={() => onAdd(asset)} className="overflow-hidden rounded border border-white/10 bg-[#303236] text-zinc-300 hover:border-indigo-300">
              <div className="flex aspect-square items-center justify-center bg-[#101114] text-4xl text-zinc-300">
                {asset.thumbnailUrl ? <img src={asset.thumbnailUrl} alt={asset.name} className="h-full w-full object-contain" /> : <span>{PRIMITIVE_ICONS[primitive] || '◇'}</span>}
              </div>
              <div className="truncate px-1 py-1.5 text-xs font-semibold">{asset.name}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CharacterModelGrid({ assets, selectedAssetId, onSelect }: { assets: DirectorAsset[]; selectedAssetId?: string; onSelect: (asset: DirectorAsset) => void }) {
  const models = assets.filter((asset) => asset.group === 'characters');
  return (
    <div className="space-y-3">
      <div className="rounded bg-[#303337] px-3 py-2 text-xs text-zinc-400">切换模型会清空当前骨骼姿势，避免旧姿势污染新模型。</div>
      <div className="grid grid-cols-2 gap-3">
        {models.map((asset) => (
          <button key={asset.id} type="button" title={`切换为${asset.name}`} onClick={() => onSelect(asset)} className={`overflow-hidden rounded border text-left ${selectedAssetId === asset.id ? 'border-indigo-300 bg-indigo-400/15' : 'border-white/10 bg-[#292b2e] hover:border-white/30'}`}>
            <div className="flex h-48 items-center justify-center bg-[#45484c]">
              {asset.thumbnailUrl ? <img src={asset.thumbnailUrl} alt={asset.name} className="h-full w-full object-contain" /> : <PersonStanding className="h-24 w-24 text-zinc-200" />}
            </div>
            <div className="truncate px-2 py-2 text-sm text-zinc-300">{asset.name}</div>
          </button>
        ))}
      </div>
      <button type="button" onClick={() => models[0] && onSelect(models[0])} className="h-10 w-full bg-[#292b2e] text-sm text-zinc-300 hover:bg-[#34373a]">使用默认模型</button>
    </div>
  );
}

function CharacterAssetGrid({ assets, group, selectedIds, onSelect }: { assets: DirectorAsset[]; group: 'attachables' | 'emotions'; selectedIds: string[]; onSelect: (asset: DirectorAsset) => void }) {
  const items = assets.filter((asset) => asset.group === group);
  return (
    <div className="grid grid-cols-2 gap-3">
      {items.map((asset) => (
        <button key={asset.id} type="button" title={`${group === 'attachables' ? '切换配件' : '选择表情'}：${asset.name}`} onClick={() => onSelect(asset)} className={`overflow-hidden rounded border ${selectedIds.includes(asset.id) ? 'border-indigo-300 bg-indigo-400/15' : 'border-white/10 bg-[#292b2e] hover:border-white/30'}`}>
          <div className="flex h-36 items-center justify-center bg-[#45484c]">
            {asset.thumbnailUrl ? <img src={asset.thumbnailUrl} alt={asset.name} className="h-full w-full object-contain" /> : <Package className="h-14 w-14 text-zinc-300" />}
          </div>
          <div className="truncate px-2 py-2 text-sm text-zinc-300">{asset.name}</div>
        </button>
      ))}
    </div>
  );
}

function IconButton({ children, active, title, onClick }: { children: React.ReactNode; active?: boolean; title: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`flex h-11 w-12 items-center justify-center border-b-2 text-zinc-300 transition ${active ? 'border-indigo-400 bg-[#55595d]' : 'border-transparent bg-[#404447] hover:bg-[#4a4e52]'}`}
    >
      {children}
    </button>
  );
}

function SkeletonSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid grid-cols-[34px_1fr_58px] items-center gap-2 text-[11px] text-zinc-400">
      <span className="text-right font-semibold">{label}</span>
      <input type="range" min={-120} max={120} step={1} value={Math.round(value || 0)} onChange={(event) => onChange(Number(event.target.value) || 0)} className="accent-indigo-400" />
      <input type="number" value={Math.round(value || 0)} onChange={(event) => onChange(Number(event.target.value) || 0)} className="h-7 rounded bg-[#4a4e52] px-2 text-right text-zinc-100 outline-none" />
    </label>
  );
}

function BoneControllerPanel({
  entity,
  onSkeletonPatch,
  onReset,
}: {
  entity: StageEntity;
  onSkeletonPatch: (boneName: string, axis: keyof SkeletonRotation, value: number) => void;
  onReset: () => void;
}) {

  if (entity.group !== 'characters') return <div className="rounded bg-[#3f4245] p-3 text-sm text-zinc-400">请选择角色后调整骨骼。</div>;
  const skeleton = entity.skeleton || {};
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded bg-[#3f4245] px-3 py-2 text-sm text-zinc-300">
        <span>骨骼控制器</span>
        <button type="button" onClick={onReset} className="rounded bg-[#52565b] px-2 py-1 text-xs font-bold text-zinc-100 hover:bg-[#5c6066]">重置</button>
      </div>
      {BONE_CONTROLS.map((item) => {
        const rotation = skeleton[item.name]?.rotation || {};
        return (
          <div key={item.name} className="rounded border border-white/10 bg-[#383c40] p-2">
            <div className="mb-2 flex items-center justify-between text-xs font-bold text-zinc-200"><span>{item.label}</span><span className="text-[10px] text-zinc-500">{item.name}</span></div>
            <div className="space-y-1.5">
              <SkeletonSlider label="X" value={rotation.x || 0} onChange={(value) => onSkeletonPatch(item.name, 'x', value)} />
              <SkeletonSlider label="Y" value={rotation.y || 0} onChange={(value) => onSkeletonPatch(item.name, 'y', value)} />
              <SkeletonSlider label="Z" value={rotation.z || 0} onChange={(value) => onSkeletonPatch(item.name, 'z', value)} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PosePreview({ preset }: { preset: PosePreset }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [imageUrl, setImageUrl] = useState(() => thumbnailCache.get(preset.id) || '');
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const host = hostRef.current;
    if (!host || visible) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: '180px' });
    observer.observe(host);
    return () => observer.disconnect();
  }, [visible]);
  useEffect(() => {
    let cancelled = false;
    if (imageUrl || !visible) return undefined;
    renderPoseThumbnail(preset).then((url) => {
      if (!cancelled) setImageUrl(url);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [imageUrl, preset, visible]);
  return (
    <div ref={hostRef} className="flex h-full w-full items-center justify-center">
      {imageUrl ? <img src={imageUrl} alt={preset.name} className="h-full w-full object-cover" draggable={false} /> : <PersonStanding className="h-8 w-8 text-white/25" />}
    </div>
  );
}

function PresetGrid({ presets, selectedId, onApply, onSave, visual = false }: { presets: Array<PosePreset | HandPreset>; selectedId?: string | null; onApply: (preset: any) => void; onSave?: () => void; visual?: boolean }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const filtered = presets.filter((preset) => `${preset.name} ${preset.keywords}`.toLowerCase().includes(needle));
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_42px] gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={visual ? '搜索姿势...' : '搜索手势...'} className="h-10 rounded bg-[#44484c] px-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-500" />
        <button type="button" title="保存当前姿势" onClick={onSave} disabled={!onSave} className="flex h-10 items-center justify-center rounded bg-[#44484c] text-xl text-zinc-300 hover:bg-[#50545a] disabled:opacity-40">+</button>
      </div>
      <div className={visual ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-3 gap-2'}>
        {filtered.map((preset) => (
          <button key={preset.id} type="button" title={preset.name} onClick={() => onApply(preset)} className={`overflow-hidden rounded border text-center transition ${selectedId === preset.id ? 'border-indigo-300 bg-indigo-400/20 text-indigo-100' : 'border-white/10 bg-[#3f4245] text-zinc-300 hover:border-white/25 hover:bg-[#484c51]'}`}>
            {visual ? <div className="h-[92px] bg-[#3f4247] px-2 py-2"><PosePreview preset={preset as PosePreset} /></div> : <div className="flex h-[58px] items-center justify-center px-2 text-xs font-bold">{preset.name}</div>}
            {visual ? <div className="truncate border-t border-white/10 px-1.5 py-1.5 text-xs text-zinc-300">{preset.name}</div> : null}
          </button>
        ))}
        {filtered.length === 0 ? <div className="col-span-3 rounded bg-[#3f4245] py-5 text-center text-xs text-zinc-500">无匹配预设</div> : null}
      </div>
    </div>
  );
}

function SceneMap({ project, selectedId, onSelect, onMove }: { project: DirectorProject; selectedId: string; onSelect: (id: string) => void; onMove: (id: string, position: Vec3) => void }) {
  const dragRef = useRef<{ id: string; startX: number; startY: number; position: Vec3 } | null>(null);
  const posStyle = (position: Vec3, fallbackX: number, fallbackY: number) => ({
    left: `${Math.max(8, Math.min(84, Number.isFinite(position?.[0]) ? 50 + position[0] * 11 : fallbackX))}%`,
    top: `${Math.max(8, Math.min(84, Number.isFinite(position?.[2]) ? 45 + position[2] * 6 : fallbackY))}%`,
  });
  const startDrag = (event: React.PointerEvent<HTMLButtonElement>, id: string, position: Vec3, locked?: boolean) => {
    event.stopPropagation();
    onSelect(id);
    if (locked) return;
    dragRef.current = { id, startX: event.clientX, startY: event.clientY, position: [...position] as Vec3 };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.currentTarget.dataset.sceneId) return;
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!rect) return;
    onMove(drag.id, [
      rounded(drag.position[0] + ((event.clientX - drag.startX) / rect.width) * (100 / 11), 2),
      drag.position[1],
      rounded(drag.position[2] + ((event.clientY - drag.startY) / rect.height) * (100 / 6), 2),
    ]);
  };
  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.id === event.currentTarget.dataset.sceneId) dragRef.current = null;
  };
  return (
    <div className="relative h-full overflow-hidden bg-white" style={{ backgroundImage: 'linear-gradient(#f0f0f0 1px, transparent 1px), linear-gradient(90deg, #f0f0f0 1px, transparent 1px)', backgroundSize: '36px 36px' }}>
      {project.entities.filter((entity) => entity.visible !== false).map((entity, index) => {
        const isActor = entity.group === 'characters';
        return (
          <button key={entity.id} data-scene-id={entity.id} type="button" onPointerDown={(event) => startDrag(event, entity.id, entity.position, entity.locked)} onPointerMove={moveDrag} onPointerUp={endDrag} className={`absolute flex touch-none items-center gap-3 text-left ${entity.locked ? 'cursor-default opacity-65' : 'cursor-grab active:cursor-grabbing'}`} style={posStyle(entity.position, 42 + index * 6, 30 + index * 8)}>
            <span className={`relative h-9 w-9 border-[4px] border-black ${isActor ? 'rounded-full' : 'rounded-md rotate-[-7deg]'} ${selectedId === entity.id ? 'bg-fuchsia-500' : isActor ? 'bg-fuchsia-400' : 'bg-black'}`}>
              {isActor ? <span className="absolute left-1/2 top-[21px] h-4 w-4 -translate-x-1/2 rotate-45 border-b-[4px] border-r-[4px] border-black bg-inherit" /> : null}
            </span>
            <span className="text-lg font-bold text-black">{entity.name}</span>
          </button>
        );
      })}
      {project.cameras.map((camera, index) => (
        <button key={camera.id} data-scene-id={camera.id} type="button" onPointerDown={(event) => startDrag(event, camera.id, camera.position, camera.locked)} onPointerMove={moveDrag} onPointerUp={endDrag} className={`absolute flex touch-none items-center gap-4 text-left ${camera.locked ? 'cursor-default opacity-65' : 'cursor-grab active:cursor-grabbing'}`} style={posStyle(camera.position, 46 + index * 5, 54 + index * 5)}>
          <span className={`relative h-10 w-8 rounded-md border-[4px] border-black ${selectedId === camera.id ? 'bg-fuchsia-500' : 'bg-[#ff8585]'}`}>
            <span className="absolute -top-8 left-0 h-8 w-1 rotate-[-24deg] bg-black" />
            <span className="absolute -top-8 right-0 h-8 w-1 rotate-[24deg] bg-black" />
          </span>
          <span className="text-lg font-bold leading-tight text-black">{camera.name}<br /><span className="font-semibold">{camera.focalLength.toFixed(2)}mm, {camera.height.toFixed(2)}m</span></span>
        </button>
      ))}
    </div>
  );
}

function BottomCameraBar({ project, onPatch, onToggleLabels, onCapture, onClose }: { project: DirectorProject; onPatch: (patch: Partial<DirectorProject['camera']>) => void; onToggleLabels: () => void; onCapture: () => void; onClose: () => void }) {
  const camera = project.camera;
  const rotate = (axis: 0 | 1 | 2, delta: number) => {
    const rotation = [...camera.rotation] as Vec3;
    rotation[axis] = rounded(rotation[axis] + delta, 1);
    onPatch({ rotation });
  };
  const move = (localX: number, localY: number, localZ: number) => {
    const yaw = THREE.MathUtils.degToRad(camera.rotation[1]);
    const position: Vec3 = [
      rounded(camera.position[0] + localX * Math.cos(yaw) - localZ * Math.sin(yaw), 2),
      rounded(camera.position[1] + localY, 2),
      rounded(camera.position[2] + localX * Math.sin(yaw) + localZ * Math.cos(yaw), 2),
    ];
    onPatch({ position, height: position[1] });
  };
  const focalSteps = [12, 16, 18, 22, 24, 35, 50, 67.77, 85, 100, 120, 200, 300, 500];
  const focalIndex = focalSteps.reduce((best, value, index) => Math.abs(value - camera.focalLength) < Math.abs(focalSteps[best] - camera.focalLength) ? index : best, 0);
  const changeLens = (delta: number) => {
    const focalLength = focalSteps[Math.max(0, Math.min(focalSteps.length - 1, focalIndex + delta))];
    onPatch({ focalLength, fov: rounded(focalLengthToFov(focalLength), 2) });
  };
  const keyClass = 'flex h-11 w-11 items-center justify-center rounded-lg border-2 border-zinc-500 hover:border-zinc-200 hover:text-white active:bg-zinc-700';
  return (
    <div className="grid h-[220px] grid-cols-[150px_170px_140px_140px_150px_minmax(260px,1fr)_190px] items-end gap-5 bg-[#101114] px-7 pb-7 pt-5 text-zinc-400">
      <div className="space-y-3 text-center">
        <div className="flex justify-center gap-2">
          <button type="button" aria-label="相机向左滚转" onClick={() => rotate(2, -1)} className={keyClass}><ChevronLeft /></button>
          <button type="button" aria-label="相机向右滚转" onClick={() => rotate(2, 1)} className={keyClass}><ChevronRight /></button>
        </div>
        <div className="text-sm">转动: {Math.round(camera.rotation[2])}°</div>
      </div>
      <div className="space-y-2 text-center">
        <div className="mx-auto grid h-24 w-24 grid-cols-3 grid-rows-3 items-center justify-items-center rounded-full border-2 border-zinc-500 p-1">
          <span /><button type="button" aria-label="相机向上倾斜" onClick={() => rotate(0, -1)} className="text-lg">▲</button><span />
          <button type="button" aria-label="相机向左平移视线" onClick={() => rotate(1, 1)} className="text-lg">◀</button><span className="h-3 w-3 rounded-full bg-zinc-500" /><button type="button" aria-label="相机向右平移视线" onClick={() => rotate(1, -1)} className="text-lg">▶</button>
          <span /><button type="button" aria-label="相机向下倾斜" onClick={() => rotate(0, 1)} className="text-lg">▼</button><span />
        </div>
        <div className="text-sm">平移: {Math.round(camera.rotation[1])}° // 倾斜: {Math.round(camera.rotation[0])}°</div>
      </div>
      <div className="space-y-2 text-center">
        <div className="grid grid-cols-3 gap-2">
          <span />
          <button type="button" aria-label="相机向前移动" onClick={() => move(0, 0, -0.1)} className={keyClass}>▲</button>
          <span />
          <button type="button" aria-label="相机向左移动" onClick={() => move(-0.1, 0, 0)} className={keyClass}>◀</button>
          <button type="button" aria-label="相机向后移动" onClick={() => move(0, 0, 0.1)} className={keyClass}>▼</button>
          <button type="button" aria-label="相机向右移动" onClick={() => move(0.1, 0, 0)} className={keyClass}>▶</button>
        </div>
        <div className="text-sm">移动</div>
      </div>
      <div className="space-y-2 text-center">
        <button type="button" aria-label="提升相机" onClick={() => move(0, 0.1, 0)} className={`mx-auto ${keyClass}`}>▲</button>
        <button type="button" aria-label="降低相机" onClick={() => move(0, -0.1, 0)} className={`mx-auto ${keyClass}`}>▼</button>
        <div className="text-sm">提升: {camera.position[1].toFixed(2)}m</div>
      </div>
      <div className="space-y-3 text-center">
        <div className="flex justify-center gap-2">
          <button type="button" aria-label="缩短焦距" onClick={() => changeLens(-1)} className={keyClass}><ChevronLeft /></button>
          <button type="button" aria-label="增加焦距" onClick={() => changeLens(1)} className={keyClass}><ChevronRight /></button>
        </div>
        <div className="text-sm">镜头: {camera.focalLength}mm</div>
      </div>
      <div className="grid grid-cols-[1fr_60px] gap-3">
        <div className="col-span-2 text-lg font-bold text-zinc-200">{camera.name}</div>
        <select value={camera.shotSize} onChange={(event) => onPatch({ shotSize: event.target.value })} className="h-10 rounded border border-zinc-700 bg-[#18191b] px-3 text-zinc-400"><option>Shot Size</option><option>Close up</option><option>Medium</option><option>Long Shot</option></select>
        <span />
        <select value={camera.angle} onChange={(event) => onPatch({ angle: event.target.value })} className="h-10 rounded border border-zinc-700 bg-[#18191b] px-3 text-zinc-400"><option>Camera Angle</option><option>Bird's Eye</option><option>High</option><option>Eye</option><option>Low</option></select>
        <span />
      </div>
      <div className="flex items-end justify-end gap-2">
        <span className="mb-2 mr-2 text-base font-semibold">相机</span>
        <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-[#55565a] text-lg font-bold text-zinc-300">1</span>
        <button type="button" aria-pressed={project.showLabels} onClick={onToggleLabels} className="ml-4 flex h-12 items-center gap-2 rounded-lg border border-zinc-700 bg-[#292b2e] px-4"><span className={`h-5 w-5 rounded border-2 ${project.showLabels ? 'border-indigo-300 bg-indigo-400' : 'border-zinc-500'}`} />显示标签</button>
        <button onClick={onCapture} className="ml-2 flex h-12 items-center gap-2 rounded-lg bg-blue-500 px-4 font-bold text-white"><Camera size={18} />截图</button>
        <button onClick={onClose} className="flex h-12 w-12 items-center justify-center rounded-lg bg-[#292b2e]"><X /></button>
      </div>
    </div>
  );
}

function DirectorStageV2Workspace({
  initialProject,
  initialSelectedId,
  onClose,
  onSave,
  onDraftSave,
}: {
  initialProject: DirectorProject;
  initialSelectedId: string;
  onClose: () => void;
  onSave: (payload: { project: DirectorProject; imageUrl: string; prompt: string; selectedId: string }) => Promise<void>;
  onDraftSave: (project: DirectorProject, selectedId: string) => void;
}) {
  const viewportRef = useRef<StageViewportHandle | null>(null);
  const propertyScrollRef = useRef<HTMLElement | null>(null);
  const [project, setProject] = useState<DirectorProject>(initialProject);
  const [library, setLibrary] = useState<DirectorAsset[]>(FALLBACK_ASSETS);
  const [selectedId, setSelectedId] = useState(initialSelectedId || initialProject.entities[0]?.id || '');
  const [topMode, setTopMode] = useState<TopMode>('person');
  const [propertyTab, setPropertyTab] = useState<PropertyTab>('general');
  const [handSide, setHandSide] = useState<HandSide>('Both');
  const [customPosePresets, setCustomPosePresets] = useState<PosePreset[]>([]);
  const [customHandPresets, setCustomHandPresets] = useState<HandPreset[]>([]);
  const [presetAssetId, setPresetAssetId] = useState('seed-dummies-adult-male');
  const [message, setMessage] = useState('');
  const selectedEntity = useMemo(() => project.entities.find((entity) => entity.id === selectedId) || null, [project.entities, selectedId]);
  const selectedCamera = useMemo(() => project.cameras.find((camera) => camera.id === selectedId) || null, [project.cameras, selectedId]);
  const isCameraSelected = Boolean(selectedCamera);
  const selectedLocked = isCameraSelected ? Boolean(selectedCamera?.locked) : Boolean(selectedEntity?.locked);
  const prompt = useMemo(() => buildPrompt(project), [project]);

  useEffect(() => {
    fetchLibrary().then((payload) => setLibrary(payload.items));
  }, []);

  useEffect(() => {
    if (propertyScrollRef.current) propertyScrollRef.current.scrollTop = 0;
  }, [propertyTab, selectedId, topMode]);

  const updateProject = useCallback((updater: (current: DirectorProject) => DirectorProject) => {
    setProject((current) => ({ ...updater(current), lastUpdated: Date.now() }));
  }, []);

  const patchEntity = useCallback((id: string, patch: Partial<StageEntity>) => {
    updateProject((current) => ({
      ...current,
      entities: current.entities.map((entity) => (entity.id === id && !entity.locked ? { ...entity, ...patch } : entity)),
    }));
  }, [updateProject]);

  const patchCamera = useCallback((patch: Partial<DirectorProject['camera']>) => {
    updateProject((current) => {
      const cameraId = current.cameras.some((camera) => camera.id === selectedId) ? selectedId : current.activeCameraId;
      const target = current.cameras.find((camera) => camera.id === cameraId);
      if (!target || target.locked) return current;
      const nextCamera = { ...target, ...patch };
      return { ...current, camera: nextCamera, activeCameraId: cameraId, cameras: current.cameras.map((camera) => camera.id === cameraId ? nextCamera : camera) };
    });
  }, [selectedId, updateProject]);

  const toggleLock = useCallback((id: string) => {
    updateProject((current) => {
      const camera = current.cameras.find((item) => item.id === id);
      if (camera) {
        const nextCamera = { ...camera, locked: !camera.locked };
        return { ...current, camera: current.activeCameraId === id ? nextCamera : current.camera, cameras: current.cameras.map((item) => item.id === id ? nextCamera : item) };
      }
      return { ...current, entities: current.entities.map((entity) => entity.id === id ? { ...entity, locked: !entity.locked } : entity) };
    });
  }, [updateProject]);

  const toggleVisibility = useCallback((id: string) => {
    updateProject((current) => ({
      ...current,
      entities: current.entities.map((entity) => entity.id === id ? { ...entity, visible: entity.visible === false } : entity),
    }));
  }, [updateProject]);

  const deleteSceneItem = useCallback((id: string) => {
    updateProject((current) => {
      if (current.cameras.some((camera) => camera.id === id)) {
        if (current.cameras.length <= 1) return current;
        const cameras = current.cameras.filter((camera) => camera.id !== id);
        const camera = current.activeCameraId === id ? cameras[0] : current.camera;
        return { ...current, cameras, camera, activeCameraId: camera.id };
      }
      return { ...current, entities: current.entities.filter((entity) => entity.id !== id) };
    });
    if (selectedId === id) setSelectedId(project.entities.find((entity) => entity.id !== id)?.id || project.cameras.find((camera) => camera.id !== id)?.id || '');
  }, [project.cameras, project.entities, selectedId, updateProject]);

  const addCamera = useCallback(() => {
    const camera: DirectorCamera = {
      ...project.camera,
      id: uid('camera'),
      name: `Camera ${project.cameras.length + 1}`,
      position: [rounded(project.camera.position[0] + 0.7, 2), project.camera.position[1], project.camera.position[2]],
      rotation: [...project.camera.rotation] as Vec3,
      locked: false,
    };
    updateProject((current) => ({ ...current, camera, activeCameraId: camera.id, cameras: [...current.cameras, camera] }));
    setSelectedId(camera.id);
    setTopMode('camera');
    setPropertyTab('general');
  }, [project.camera, project.cameras.length, updateProject]);

  const moveSceneItem = useCallback((id: string, position: Vec3) => {
    if (project.cameras.some((camera) => camera.id === id)) {
      setSelectedId(id);
      updateProject((current) => {
        const target = current.cameras.find((camera) => camera.id === id);
        if (!target || target.locked) return current;
        const nextCamera = { ...target, position, height: position[1] };
        return { ...current, camera: nextCamera, activeCameraId: id, cameras: current.cameras.map((camera) => camera.id === id ? nextCamera : camera) };
      });
      return;
    }
    patchEntity(id, { position });
  }, [patchEntity, project.cameras, updateProject]);

  const patchSelectedVec = useCallback((key: 'position' | 'rotation' | 'scale', index: number, value: number) => {
    if (!selectedEntity) return;
    const next = [...selectedEntity[key]] as Vec3;
    next[index] = rounded(value, 2);
    patchEntity(selectedEntity.id, { [key]: next } as Partial<StageEntity>);
  }, [patchEntity, selectedEntity]);

  const setEntityTransformMode = useCallback((mode: TransformMode) => {
    updateProject((current) => ({ ...current, transformMode: mode }));
    viewportRef.current?.setEntityTransformMode(mode);
  }, [updateProject]);

  const patchSkeleton = useCallback((boneName: string, axis: keyof SkeletonRotation, value: number) => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    const current = cloneSkeleton(selectedEntity.skeleton);
    current[boneName] = {
      name: boneName,
      rotation: { ...(current[boneName]?.rotation || {}), [axis]: rounded(value, 1) },
    };
    patchEntity(selectedEntity.id, { skeleton: current, posePresetId: null });
  }, [patchEntity, selectedEntity]);

  const applyPosePreset = useCallback((preset: PosePreset) => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    patchEntity(selectedEntity.id, { skeleton: cloneSkeleton(preset.skeleton), posePresetId: preset.id });
    setPropertyTab('general');
  }, [patchEntity, selectedEntity]);

  const replaceSelectedActorModel = useCallback((asset: DirectorAsset) => {
    if (!selectedEntity || selectedEntity.group !== 'characters' || asset.group !== 'characters') return;
    patchEntity(selectedEntity.id, {
      assetId: asset.id,
      kind: asset.kind,
      fileUrl: asset.fileUrl,
      thumbnailUrl: asset.thumbnailUrl,
      skeleton: undefined,
      posePresetId: null,
      handPosePresetId: null,
    });
    setPresetAssetId(asset.id);
  }, [patchEntity, selectedEntity]);

  const toggleSelectedAccessory = useCallback((asset: DirectorAsset) => {
    if (!selectedEntity || selectedEntity.group !== 'characters' || asset.group !== 'attachables') return;
    const current = selectedEntity.accessories || [];
    const accessories = current.some((item) => item.id === asset.id)
      ? current.filter((item) => item.id !== asset.id)
      : [...current, { id: asset.id, name: asset.name, fileUrl: asset.fileUrl }];
    patchEntity(selectedEntity.id, { accessories });
  }, [patchEntity, selectedEntity]);

  const selectEmotion = useCallback((asset: DirectorAsset) => {
    if (!selectedEntity || selectedEntity.group !== 'characters' || asset.group !== 'emotions') return;
    const isNone = asset.id.toLowerCase().includes('none') || asset.name.includes('无表情');
    const clear = isNone || selectedEntity.emotionAssetId === asset.id;
    patchEntity(selectedEntity.id, {
      emotionAssetId: clear ? null : asset.id,
      emotion: clear ? null : { id: asset.id, name: asset.name, fileUrl: asset.fileUrl },
    });
  }, [patchEntity, selectedEntity]);

  const applyHandPreset = useCallback((preset: HandPreset) => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    const next = { ...clearHandSkeleton(selectedEntity.skeleton, handSide), ...handPresetSkeleton(preset, handSide) };
    patchEntity(selectedEntity.id, { skeleton: next, handPosePresetId: preset.id });
  }, [handSide, patchEntity, selectedEntity]);

  const saveCurrentPose = useCallback(() => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    setCustomPosePresets((current) => [...current, {
      id: uid('custom-pose'),
      name: `自定义姿势 ${current.length + 1}`,
      keywords: 'custom saved pose',
      skeleton: cloneSkeleton(selectedEntity.skeleton),
    }]);
  }, [selectedEntity]);

  const saveCurrentHandPose = useCallback(() => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    const skeleton = Object.fromEntries(Object.entries(selectedEntity.skeleton || {}).filter(([name]) => HAND_BONE_PATTERN.test(name))) as SkeletonState;
    setCustomHandPresets((current) => [...current, { id: uid('custom-hand'), name: `自定义手势 ${current.length + 1}`, keywords: 'custom saved hand', skeleton }]);
  }, [selectedEntity]);

  const resetSelectedSkeleton = useCallback(() => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    patchEntity(selectedEntity.id, { skeleton: {}, posePresetId: null, handPosePresetId: null });
  }, [patchEntity, selectedEntity]);

  const mirrorSelectedPose = useCallback(() => {
    if (!selectedEntity || selectedEntity.group !== 'characters') return;
    patchEntity(selectedEntity.id, { skeleton: mirrorSkeleton(selectedEntity.skeleton), posePresetId: null, handPosePresetId: null });
  }, [patchEntity, selectedEntity]);

  const addAsset = useCallback((asset: DirectorAsset) => {
    const index = project.entities.length;
    const isActor = asset.group === 'characters';
    const entity: StageEntity = {
      id: uid(isActor ? 'actor' : 'object'),
      assetId: asset.id,
      kind: asset.kind,
      group: asset.group,
      name: isActor ? `演员${project.entities.filter((item) => item.group === 'characters').length + 1}` : asset.name,
      fileUrl: asset.fileUrl,
      thumbnailUrl: asset.thumbnailUrl,
      position: isActor
        ? [rounded((index % 4) * 0.7 - 0.6), 0, rounded(1.6 - Math.floor(index / 4) * 0.6)]
        : [rounded(((index % 3) - 1) * 1.5), 0, rounded(0.45 - Math.floor(index / 3) * 1.2)],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
    };
    updateProject((current) => ({ ...current, entities: [...current.entities, entity] }));
    setSelectedId(entity.id);
    setTopMode(isActor ? 'person' : 'object');
    setPropertyTab('general');
  }, [project.entities, updateProject]);

  const addPreset = useCallback(() => {
    const asset = library.find((item) => item.id === presetAssetId) || FALLBACK_ASSETS[0];
    addAsset(asset);
  }, [addAsset, library, presetAssetId]);

  const deleteSelected = useCallback(() => {
    if (!selectedEntity) return;
    updateProject((current) => ({ ...current, entities: current.entities.filter((entity) => entity.id !== selectedEntity.id) }));
    setSelectedId(project.entities.find((entity) => entity.id !== selectedEntity.id)?.id || '');
  }, [project.entities, selectedEntity, updateProject]);

  const captureAndSave = useCallback(async () => {
    const dataUrl = viewportRef.current?.capture();
    if (!dataUrl) return;
    setMessage('正在保存截图...');
    try {
      const imageUrl = await uploadDataUrl(dataUrl, 'director-stage-v2-flowcanvas');
      await onSave({ project, imageUrl, prompt, selectedId });
      setMessage('截图已输出到节点');
    } catch (error: any) {
      setMessage(error?.message || '截图保存失败');
    }
  }, [onSave, project, prompt, selectedId]);

  const closeAndSave = useCallback(() => {
    onDraftSave(project, selectedId);
    onClose();
  }, [onClose, onDraftSave, project, selectedId]);

  const actorCount = project.entities.filter((entity) => entity.group === 'characters').length;
  const objectCount = project.entities.filter((entity) => entity.group !== 'characters').length;
  const filteredPresets = useMemo(
    () => library.filter((item) => topMode === 'person' ? item.group === 'characters' : topMode === 'object' ? item.group !== 'characters' : item.group === 'characters'),
    [library, topMode],
  );

  const selectTopMode = useCallback((mode: TopMode) => {
    setTopMode(mode);
    setPropertyTab(mode === 'object' ? 'attachable' : 'general');
    if (mode === 'camera') {
      setSelectedId(project.activeCameraId);
      return;
    }
    const next = mode === 'person'
      ? project.entities.find((entity) => entity.group === 'characters')
      : project.entities.find((entity) => entity.group === 'props' || entity.group === 'uploads');
    if (next) setSelectedId(next.id);
    else if (mode === 'object') setSelectedId('');
  }, [project.entities]);

  const selectSceneItem = useCallback((id: string) => {
    setSelectedId(id);
    setPropertyTab('general');
    const camera = project.cameras.find((item) => item.id === id);
    if (camera) {
      setTopMode('camera');
      updateProject((current) => ({ ...current, camera, activeCameraId: id }));
      return;
    }
    const entity = project.entities.find((item) => item.id === id);
    if (entity) setTopMode(entity.group === 'characters' ? 'person' : 'object');
  }, [project.cameras, project.entities, updateProject]);

  useEffect(() => {
    if (filteredPresets.length === 0) return;
    if (!filteredPresets.some((asset) => asset.id === presetAssetId)) setPresetAssetId(filteredPresets[0].id);
  }, [filteredPresets, presetAssetId]);

  return createPortal(
    <div className="fixed inset-0 z-[1000] bg-[#111216] text-zinc-200" onMouseDown={(event) => event.stopPropagation()}>
      <div className="grid h-full grid-rows-[72px_minmax(0,1fr)]">
        <header className="flex items-center gap-4 border-b border-[#2d2f34] bg-[#1d1d22] px-6">
          <div className="text-xl font-extrabold text-zinc-100">3D 导演台</div>
          <button title="添加相机到场景" onClick={addCamera} className={`flex h-11 items-center gap-2 rounded-xl px-4 text-base font-bold ${topMode === 'camera' ? 'bg-[#303137] text-white' : 'bg-[#292a30] text-zinc-400'}`}><Camera size={18} />相机</button>
          <button onClick={() => selectTopMode('object')} className={`flex h-11 items-center gap-2 rounded-xl px-4 text-base font-bold ${topMode === 'object' ? 'bg-[#303137] text-white' : 'bg-[#292a30] text-zinc-400'}`}><Box size={18} />物体</button>
          <button onClick={() => selectTopMode('person')} className={`flex h-11 items-center gap-2 rounded-xl px-4 text-base font-bold ${topMode === 'person' ? 'bg-[#303137] text-white' : 'bg-[#292a30] text-zinc-400'}`}><User size={18} />人物</button>
          <button onClick={closeAndSave} className="ml-auto text-zinc-400 hover:text-white"><X size={24} /></button>
        </header>

        <main className="grid min-h-0 grid-cols-[442px_minmax(0,1fr)]">
          <aside className="grid min-h-0 grid-rows-[34%_190px_minmax(0,1fr)] border-r border-[#202226] bg-[#303437]">
            <SceneMap project={project} selectedId={selectedId} onSelect={selectSceneItem} onMove={moveSceneItem} />
            <section className="overflow-y-auto border-t border-[#25282b] bg-[#303437] text-zinc-400">
              <div className="flex h-10 items-center justify-between border-b border-[#25282b] px-4 text-sm font-bold text-zinc-200">
                <span>场景</span><span className="text-zinc-500">{project.entities.length + project.cameras.length} 个</span>
              </div>
              <div className="space-y-3 p-4 text-base font-bold">
                <div className="flex items-center gap-3"><Camera size={18} /><span className="flex-1">相机</span><span>{project.cameras.length}</span></div>
                {project.cameras.map((camera) => (
                  <div key={camera.id} className={`flex w-full items-center gap-2 pl-1 ${selectedId === camera.id ? 'text-indigo-300' : 'text-zinc-400'}`}>
                    <button type="button" onClick={() => selectSceneItem(camera.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left"><Camera size={16} /><span className="flex-1">{camera.name}</span><span className={`h-2 w-2 rounded-full ${project.activeCameraId === camera.id ? 'bg-indigo-400' : 'bg-zinc-600'}`} /></button>
                    <button type="button" title={camera.locked ? '解锁相机' : '锁定相机'} onClick={() => toggleLock(camera.id)} className="rounded p-1 hover:bg-white/10">{camera.locked ? <Lock size={18} /> : <Unlock size={18} />}</button>
                    <button type="button" title="删除相机" disabled={project.cameras.length <= 1} onClick={() => deleteSceneItem(camera.id)} className="rounded p-1 hover:bg-white/10 disabled:opacity-30"><Trash2 size={18} /></button>
                  </div>
                ))}
                <div className="flex items-center gap-3"><User size={18} /><span className="flex-1">人物</span><span>{actorCount}</span></div>
                {project.entities.filter((entity) => entity.group === 'characters').map((entity) => (
                  <div key={entity.id} className={`flex w-full items-center gap-2 pl-1 ${selectedId === entity.id ? 'text-indigo-300' : 'text-zinc-400'}`}>
                    <button type="button" onClick={() => selectSceneItem(entity.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left"><span className="h-3 w-3 rounded-full bg-zinc-200" /><span className="flex-1">{entity.name}</span></button>
                    <button type="button" title={entity.visible === false ? '显示人物' : '隐藏人物'} onClick={() => toggleVisibility(entity.id)} className="rounded p-1 hover:bg-white/10">{entity.visible === false ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                    <button type="button" title={entity.locked ? '解锁人物' : '锁定人物'} onClick={() => toggleLock(entity.id)} className="rounded p-1 hover:bg-white/10">{entity.locked ? <Lock size={18} /> : <Unlock size={18} />}</button>
                    <button type="button" title="删除人物" onClick={() => deleteSceneItem(entity.id)} className="rounded p-1 hover:bg-white/10"><Trash2 size={18} /></button>
                  </div>
                ))}
                {objectCount > 0 ? <div className="flex items-center gap-3"><Package size={18} /><span className="flex-1">物体</span><span>{objectCount}</span></div> : null}
                {project.entities.filter((entity) => entity.group !== 'characters').map((entity) => (
                  <div key={entity.id} className={`flex w-full items-center gap-2 pl-1 ${selectedId === entity.id ? 'text-indigo-300' : 'text-zinc-400'}`}>
                    <button type="button" onClick={() => selectSceneItem(entity.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left"><span className="h-3 w-3 bg-zinc-900" /><span className="flex-1 truncate">{entity.name}</span></button>
                    <button type="button" title={entity.visible === false ? '显示物体' : '隐藏物体'} onClick={() => toggleVisibility(entity.id)} className="rounded p-1 hover:bg-white/10">{entity.visible === false ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                    <button type="button" title={entity.locked ? '解锁物体' : '锁定物体'} onClick={() => toggleLock(entity.id)} className="rounded p-1 hover:bg-white/10">{entity.locked ? <Lock size={18} /> : <Unlock size={18} />}</button>
                    <button type="button" title="删除物体" onClick={() => deleteSceneItem(entity.id)} className="rounded p-1 hover:bg-white/10"><Trash2 size={18} /></button>
                  </div>
                ))}
              </div>
            </section>

            <section ref={propertyScrollRef} className="min-h-0 overflow-y-auto bg-[#373b3f] pb-4">
              <div className="sticky top-0 z-10 border-b border-[#292c30] bg-[#373b3f] px-2 pt-4">
                <div className="mb-4 text-3xl font-extrabold text-zinc-500">{isCameraSelected ? selectedCamera?.name : selectedEntity?.name || (topMode === 'object' ? '物体' : '场景')} Properties <span className="float-right text-base text-zinc-400">{isCameraSelected ? '相机' : selectedEntity?.group === 'characters' ? '人物' : '道具'}</span></div>
                <div className="flex border-b border-[#303337]">
                  <IconButton title="属性" active={propertyTab === 'general'} onClick={() => setPropertyTab('general')}><Menu size={28} /></IconButton>
                  {topMode === 'object' ? <IconButton title="模型" active={propertyTab === 'attachable'} onClick={() => setPropertyTab('attachable')}><Box size={28} /></IconButton> : null}
                  {topMode === 'person' ? <>
                    <IconButton title="手势" active={propertyTab === 'hand'} onClick={() => setPropertyTab('hand')}><Hand size={28} /></IconButton>
                    <IconButton title="姿势" active={propertyTab === 'pose'} onClick={() => setPropertyTab('pose')}><PersonStanding size={28} /></IconButton>
                    <IconButton title="群组" active={propertyTab === 'group'} onClick={() => setPropertyTab('group')}><UsersRound size={28} /></IconButton>
                    <IconButton title="配件" active={propertyTab === 'attachable'} onClick={() => setPropertyTab('attachable')}><Glasses size={28} /></IconButton>
                    <IconButton title="表情" active={propertyTab === 'emotion'} onClick={() => setPropertyTab('emotion')}><Smile size={28} /></IconButton>
                  </> : null}
                </div>
              </div>

              <div className={`space-y-3 p-3 ${selectedLocked ? 'pointer-events-none opacity-50' : ''}`}>
                {propertyTab === 'general' && selectedCamera ? (
                  <CameraProperties camera={selectedCamera} onPatch={patchCamera} />
                ) : null}

                {propertyTab === 'general' && !isCameraSelected ? (
                  <>
                    {topMode === 'person' ? <div className="grid grid-cols-[68px_1fr_46px] gap-2 text-base text-zinc-400">
                      <div className="flex items-center">预设</div>
                      <select value={presetAssetId} onChange={(event) => setPresetAssetId(event.target.value)} className="h-16 rounded bg-[#44484c] px-4 text-zinc-200 outline-none">
                        {filteredPresets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
                      </select>
                      <button onClick={addPreset} className="flex h-16 items-center justify-center rounded bg-[#44484c]"><Plus size={18} /></button>
                    </div> : null}
                    {selectedEntity ? (
                      <>
                        <Field label="X" value={selectedEntity.position[0]} onChange={(value) => patchSelectedVec('position', 0, value)} />
                        <Field label="Y" value={selectedEntity.position[1]} onChange={(value) => patchSelectedVec('position', 1, value)} />
                        <Field label="Z" value={selectedEntity.position[2]} onChange={(value) => patchSelectedVec('position', 2, value)} />
                        <Field label="旋转" value={selectedEntity.rotation[1]} onChange={(value) => patchSelectedVec('rotation', 1, value)} />
                        <Field label="缩放" value={selectedEntity.scale[0]} onChange={(value) => patchEntity(selectedEntity.id, { scale: [value, value, value] })} />
                        <div className="grid grid-cols-3 gap-2 pt-2">
                          <button onClick={() => setEntityTransformMode('translate')} className={`rounded py-3 font-bold ${project.transformMode === 'translate' ? 'bg-indigo-500 text-white' : 'bg-[#45494d] text-zinc-300'}`}>移动</button>
                          <button onClick={() => setEntityTransformMode('rotate')} className={`rounded py-3 font-bold ${project.transformMode === 'rotate' ? 'bg-indigo-500 text-white' : 'bg-[#45494d] text-zinc-300'}`}>旋转</button>
                          <button onClick={() => setEntityTransformMode('scale')} className={`rounded py-3 font-bold ${project.transformMode === 'scale' ? 'bg-indigo-500 text-white' : 'bg-[#45494d] text-zinc-300'}`}>缩放</button>
                        </div>
                        {selectedEntity.group === 'characters' ? <BoneControllerPanel entity={selectedEntity} onSkeletonPatch={patchSkeleton} onReset={resetSelectedSkeleton} /> : null}
                        <button onClick={deleteSelected} className="flex w-full items-center justify-center gap-2 rounded bg-[#4a2f35] py-3 font-bold text-rose-200"><Trash2 size={18} />删除选中</button>
                      </>
                    ) : null}
                  </>
                ) : null}

                {propertyTab === 'attachable' && topMode === 'object' ? <ObjectLibrary assets={library} onAdd={addAsset} /> : null}

                {propertyTab === 'pose' && selectedEntity ? (
                  <div className="space-y-2">
                    <button type="button" disabled={selectedEntity.group !== 'characters'} onClick={mirrorSelectedPose} className="flex h-10 w-full items-center justify-center gap-2 rounded bg-[#44484c] text-sm font-semibold text-zinc-300 hover:bg-[#50545a] disabled:opacity-40">
                      <RotateCcw size={15} /> Mirror Pose
                    </button>
                    <PresetGrid presets={[...customPosePresets, ...POSE_PRESETS]} selectedId={selectedEntity.posePresetId} onApply={applyPosePreset} onSave={saveCurrentPose} visual />
                  </div>
                ) : null}

                {propertyTab === 'hand' && selectedEntity ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      {(['Left', 'Right', 'Both'] as HandSide[]).map((side) => (
                        <button key={side} type="button" onClick={() => setHandSide(side)} className={`rounded border py-2 text-xs font-bold ${handSide === side ? 'border-indigo-300 bg-indigo-400/20 text-indigo-100' : 'border-white/10 bg-[#3f4245] text-zinc-300'}`}>{side === 'Left' ? '左手' : side === 'Right' ? '右手' : '双手'}</button>
                      ))}
                    </div>
                    <PresetGrid presets={[...customHandPresets, ...HAND_PRESETS]} selectedId={selectedEntity.handPosePresetId} onApply={applyHandPreset} onSave={saveCurrentHandPose} />
                  </div>
                ) : null}

                {propertyTab === 'group' && selectedEntity?.group === 'characters' ? (
                  <CharacterModelGrid assets={library} selectedAssetId={selectedEntity.assetId} onSelect={replaceSelectedActorModel} />
                ) : null}

                {propertyTab === 'attachable' && selectedEntity?.group === 'characters' ? (
                  <CharacterAssetGrid assets={library} group="attachables" selectedIds={(selectedEntity.accessories || []).map((item) => item.id)} onSelect={toggleSelectedAccessory} />
                ) : null}

                {propertyTab === 'emotion' && selectedEntity?.group === 'characters' ? (
                  <CharacterAssetGrid assets={library} group="emotions" selectedIds={selectedEntity.emotionAssetId ? [selectedEntity.emotionAssetId] : []} onSelect={selectEmotion} />
                ) : null}
              </div>
            </section>
          </aside>

          <section className="grid min-h-0 grid-rows-[minmax(0,1fr)_220px] bg-[#101114]">
            <div className="relative min-h-0 overflow-hidden bg-[#dedede]">
              <div className="absolute left-0 right-0 top-0 z-10 h-11 bg-[#0f1115]" />
              <StageViewport ref={viewportRef} project={project} selectedId={selectedId} onSelect={selectSceneItem} onEntityPatch={patchEntity} />
              {project.showLabels && selectedEntity ? <div className="pointer-events-none absolute left-1/2 top-[24%] rounded-md bg-zinc-700/80 px-3 py-1 text-sm font-bold text-white">{selectedEntity.name}</div> : null}
              {message ? <div className="absolute right-5 top-16 rounded bg-zinc-900/85 px-3 py-2 text-sm text-blue-100">{message}</div> : null}
            </div>
            <BottomCameraBar
              project={project}
              onPatch={patchCamera}
              onToggleLabels={() => updateProject((current) => ({ ...current, showLabels: !current.showLabels }))}
              onCapture={captureAndSave}
              onClose={closeAndSave}
            />
          </section>
        </main>
      </div>
    </div>,
    document.body,
  );
}

const DirectorStageV2FlowCanvasNode = (props: NodeProps) => {
  const update = useUpdateNodeData(props.id);
  const data = props.data as any;
  const [open, setOpen] = useState(false);
  const project = normalizeProject(data?.director3dV2Project);
  const previewUrl = typeof data?.imageUrl === 'string' ? data.imageUrl : '';
  const prompt = typeof data?.prompt === 'string' ? data.prompt : buildPrompt(project);
  const selectedId = typeof data?.director3dV2SelectedId === 'string' ? data.director3dV2SelectedId : project.entities[0]?.id || '';

  const saveDraft = useCallback((nextProject: DirectorProject, nextSelectedId: string) => {
    const nextPrompt = buildPrompt(nextProject);
    update({ director3dV2Project: nextProject, director3dV2SelectedId: nextSelectedId, prompt: nextPrompt, outputText: nextPrompt, text: nextPrompt });
  }, [update]);

  const saveOutput = useCallback(async ({ project: nextProject, imageUrl, prompt: nextPrompt, selectedId: nextSelectedId }: { project: DirectorProject; imageUrl: string; prompt: string; selectedId: string }) => {
    update({
      director3dV2Project: nextProject,
      director3dV2SelectedId: nextSelectedId,
      imageUrl,
      imageUrls: [imageUrl],
      urls: [imageUrl],
      prompt: nextPrompt,
      outputText: nextPrompt,
      text: nextPrompt,
      status: 'success',
      error: '',
    });
  }, [update]);

  return (
    <div
      className={`relative rounded-xl border-2 transition-all ${props.selected ? 'shadow-2xl' : 'border-white/15 hover:border-white/30'}`}
      style={{
        width: 276,
        background: 'rgba(24,24,28,.95)',
        backdropFilter: 'blur(8px)',
        borderColor: props.selected ? COLOR : undefined,
        boxShadow: props.selected ? `0 0 0 1px ${COLOR}, 0 18px 34px rgba(129,140,248,.18)` : undefined,
      }}
    >
      <Handle type="target" position={Position.Left} style={{ background: COLOR, border: 0 }} />
      <Handle type="source" position={Position.Right} style={{ background: COLOR, border: 0 }} />
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-md border border-indigo-300/45 bg-indigo-300/15 text-indigo-100"><Clapperboard size={15} /></div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-white">3D导演台V2</div>
          <div className="text-[10px] text-zinc-400">原版导演台布局 · {project.entities.length} 对象</div>
        </div>
      </div>
      <div className="space-y-2.5 p-3" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => setOpen(true)} className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-indigo-400 text-xs font-semibold text-white hover:bg-indigo-300"><Clapperboard size={14} />打开导演台</button>
        <div className="aspect-video overflow-hidden rounded-md border border-white/10 bg-[#dedede]">
          {previewUrl ? <img src={previewUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-[11px] text-zinc-500"><ImageIcon size={16} className="mr-1" />等待截图输出</div>}
        </div>
        <div className="rounded-md border border-white/10 bg-white/[.04] p-2 text-[10px] leading-relaxed text-zinc-400">{prompt.slice(0, 120)}</div>
      </div>
      {open ? <DirectorStageV2Workspace initialProject={project} initialSelectedId={selectedId} onClose={() => setOpen(false)} onSave={saveOutput} onDraftSave={saveDraft} /> : null}
    </div>
  );
};

export default memo(DirectorStageV2FlowCanvasNode);
