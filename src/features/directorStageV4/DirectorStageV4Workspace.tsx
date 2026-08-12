import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Camera, Circle, Clapperboard, Download, Eye, EyeOff, Film, Grid3X3,
  Lightbulb, Lock, Move3D, Pause, Play, Plus, Rotate3D, Save, Scale3D,
  Trash2, Unlock, Users, Video, X,
} from 'lucide-react';
import { DIRECTOR_ASSETS, POSE_PRESETS, STAGE_ENVIRONMENTS } from './catalog';
import { uploadFileBlob } from '../../services/imageOps';
import { buildPrompt, cloneVec, createCameraShot, createDefaultProject, createEntity, focalToFov, fovToFocal, makeId, normalizeProject } from './project';
import type { CameraView, DirectorStageOutput, DirectorStageProject, StageEntity, StageEnvironment, TransformMode, Vec3 } from './types';

type Props = {
  initialProject?: unknown;
  connectedImages?: string[];
  onChange?: (project: DirectorStageProject) => void;
  onOutput?: (output: DirectorStageOutput) => void | Promise<void>;
  onClose: () => void;
  onRequestDetach?: () => void;
  detached?: boolean;
};

type Runtime = {
  THREE: any;
  renderer: any;
  scene: any;
  camera: any;
  orbit: any;
  transform: any;
  entityRoot: any;
  lightRoot: any;
  grid: any;
  objects: Map<string, any>;
  frame: number;
};

const panel = 'border-white/10 bg-[#17191d]';
const button = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.045] px-2.5 text-xs text-white/74 transition hover:border-white/20 hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-35';
const iconButton = `${button} w-8 px-0`;
const input = 'h-8 rounded-md border border-white/10 bg-black/20 px-2 text-xs text-white/82 outline-none focus:border-cyan-400/55';
const tabButton = 'h-8 rounded-md px-3 text-xs font-medium transition';

function disposeObject(object: any) {
  object?.traverse?.((child: any) => {
    child.geometry?.dispose?.();
    if (Array.isArray(child.material)) child.material.forEach((material: any) => material?.dispose?.());
    else child.material?.dispose?.();
  });
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function interpolateView(a: CameraView, b: CameraView, amount: number): CameraView {
  const mix = (x: number, y: number) => x + (y - x) * amount;
  return {
    position: { x: mix(a.position.x, b.position.x), y: mix(a.position.y, b.position.y), z: mix(a.position.z, b.position.z) },
    target: { x: mix(a.target.x, b.target.x), y: mix(a.target.y, b.target.y), z: mix(a.target.z, b.target.z) },
    fov: mix(a.fov, b.fov),
  };
}

function geometryFor(THREE: any, modelPath: string) {
  if (modelPath.endsWith('sphere')) return new THREE.SphereGeometry(0.55, 40, 28);
  if (modelPath.endsWith('cylinder')) return new THREE.CylinderGeometry(0.48, 0.48, 1.25, 36);
  if (modelPath.endsWith('cone')) return new THREE.ConeGeometry(0.55, 1.35, 36);
  if (modelPath.endsWith('plane')) return new THREE.PlaneGeometry(1.8, 1.2);
  if (modelPath.endsWith('torus')) return new THREE.TorusGeometry(0.52, 0.15, 20, 52);
  return new THREE.BoxGeometry(1, 1, 1);
}

function NumberField({ value, onChange, step = 0.1 }: { value: number; onChange: (value: number) => void; step?: number }) {
  return <input className={`${input} w-[72px]`} type="number" value={Number(value.toFixed(3))} step={step} onChange={(event) => onChange(Number(event.target.value) || 0)} />;
}

function VecFields({ value, onChange, step = 0.1 }: { value: Vec3; onChange: (value: Vec3) => void; step?: number }) {
  return <div className="grid grid-cols-3 gap-1">
    {(['x', 'y', 'z'] as const).map((axis) => <label key={axis} className="relative"><span className="absolute left-2 top-2 text-[10px] uppercase text-white/34">{axis}</span><input className={`${input} w-full pl-5`} type="number" value={Number(value[axis].toFixed(3))} step={step} onChange={(event) => onChange({ ...value, [axis]: Number(event.target.value) || 0 })} /></label>)}
  </div>;
}

export function DirectorStageV4Workspace({ initialProject, connectedImages = [], onChange, onOutput, onClose, onRequestDetach, detached = false }: Props) {
  const [project, setProject] = useState<DirectorStageProject>(() => normalizeProject(initialProject ?? createDefaultProject()));
  const [leftTab, setLeftTab] = useState<'assets' | 'environment' | 'library'>('assets');
  const [mode, setMode] = useState<TransformMode>('translate');
  const [status, setStatus] = useState('导演台已就绪');
  const [recording, setRecording] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(true);
  const [loadingCount, setLoadingCount] = useState(0);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<Runtime | null>(null);
  const projectRef = useRef(project);
  const onChangeRef = useRef(onChange);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const animationInputRef = useRef<HTMLInputElement | null>(null);
  onChangeRef.current = onChange;

  const selected = useMemo(() => project.entities.find((entity) => entity.id === project.selectedEntityId) ?? null, [project.entities, project.selectedEntityId]);
  const activeShot = useMemo(() => project.cameraShots.find((shot) => shot.id === project.activeCameraShotId) ?? project.cameraShots[0], [project.activeCameraShotId, project.cameraShots]);
  const compatiblePoses = useMemo(() => selected ? POSE_PRESETS.filter((pose) => pose.compatibleAssetIds.includes(selected.assetId)) : [], [selected]);
  const promptText = useMemo(() => buildPrompt(project), [project]);
  const canvasInputEnvironments = useMemo<StageEnvironment[]>(() => connectedImages.map((url, index) => ({ id: `canvas-input-${index}-${encodeURIComponent(url).slice(-48)}`, name: `画布输入 ${index + 1}`, backgroundPath: url, previewPath: url })), [connectedImages]);

  const commit = useCallback((next: DirectorStageProject | ((current: DirectorStageProject) => DirectorStageProject)) => {
    const current = projectRef.current;
    const resolved = typeof next === 'function' ? next(current) : next;
    const stamped = { ...resolved, updatedAt: Date.now() };
    projectRef.current = stamped;
    setProject(stamped);
    queueMicrotask(() => onChangeRef.current?.(stamped));
  }, []);

  const patchEntity = useCallback((id: string, patch: Partial<StageEntity>) => {
    commit((current) => ({ ...current, entities: current.entities.map((entity) => entity.id === id ? { ...entity, ...patch } : entity) }));
  }, [commit]);

  const applyCameraView = useCallback((view: CameraView) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.camera.position.set(view.position.x, view.position.y, view.position.z);
    runtime.camera.fov = view.fov;
    runtime.camera.updateProjectionMatrix();
    runtime.orbit.target.set(view.target.x, view.target.y, view.target.z);
    runtime.orbit.update();
  }, []);

  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    (async () => {
      const canvas = canvasRef.current;
      const viewport = viewportRef.current;
      if (!canvas || !viewport) return;
      const THREE = await import('three');
      const [{ OrbitControls }, { TransformControls }] = await Promise.all([
        import('three/examples/jsm/controls/OrbitControls.js'),
        import('three/examples/jsm/controls/TransformControls.js'),
      ]);
      if (disposed) return;
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#16181b');
      const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 500);
      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = true;
      orbit.dampingFactor = 0.08;
      orbit.screenSpacePanning = true;
      const transform = new TransformControls(camera, renderer.domElement);
      transform.addEventListener('dragging-changed', (event: any) => { orbit.enabled = !event.value; });
      transform.addEventListener('mouseUp', () => {
        const object = transform.object;
        const id = object?.userData?.directorEntityId;
        if (!id) return;
        patchEntity(id, {
          position: { x: object.position.x, y: object.position.y, z: object.position.z },
          rotation: { x: object.rotation.x * 180 / Math.PI, y: object.rotation.y * 180 / Math.PI, z: object.rotation.z * 180 / Math.PI },
          scale: { x: object.scale.x, y: object.scale.y, z: object.scale.z },
        });
      });
      scene.add(transform.getHelper());
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#24272c', roughness: 0.92, metalness: 0.02 }));
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);
      const grid = new THREE.GridHelper(80, 80, '#57606a', '#31363c');
      grid.position.y = 0.002;
      scene.add(grid);
      const entityRoot = new THREE.Group();
      const lightRoot = new THREE.Group();
      scene.add(entityRoot, lightRoot);
      runtimeRef.current = { THREE, renderer, scene, camera, orbit, transform, entityRoot, lightRoot, grid, objects: new Map(), frame: 0 };
      setRuntimeReady(true);
      applyCameraView(activeShot?.view ?? { position: { x: 4.8, y: 3.1, z: 6.2 }, target: { x: 0, y: 1.15, z: 0 }, fov: 42 });
      orbit.addEventListener('end', () => {
        const current = projectRef.current;
        if (!current.isFreeView) return;
        const view: CameraView = { position: { x: camera.position.x, y: camera.position.y, z: camera.position.z }, target: { x: orbit.target.x, y: orbit.target.y, z: orbit.target.z }, fov: camera.fov };
        const shot = current.cameraShots.find((item) => item.id === current.activeCameraShotId);
        if (shot) commit({ ...current, cameraShots: current.cameraShots.map((item) => item.id === shot.id ? { ...item, view, focalLengthMm: fovToFocal(view.fov) } : item) });
      });
      const resize = () => {
        const rect = viewport.getBoundingClientRect();
        const width = Math.max(320, Math.round(rect.width));
        const height = Math.max(240, Math.round(rect.height));
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(viewport);
      resize();
      const animate = () => {
        const runtime = runtimeRef.current;
        if (!runtime || disposed) return;
        runtime.orbit.update();
        runtime.renderer.render(runtime.scene, runtime.camera);
        runtime.frame = requestAnimationFrame(animate);
      };
      animate();
    })().catch((error) => { console.error(error); setStatus(`3D 初始化失败：${error?.message ?? error}`); });
    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      const runtime = runtimeRef.current;
      if (runtime) {
        cancelAnimationFrame(runtime.frame);
        runtime.objects.forEach(disposeObject);
        runtime.transform?.dispose?.();
        runtime.orbit?.dispose?.();
        runtime.renderer?.dispose?.();
      }
      runtimeRef.current = null;
    };
  // The runtime is intentionally initialized once; state is synchronized by the effects below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.transform.setMode(mode);
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const rebuild = async () => {
      setLoadingCount(project.entities.length);
      runtime.transform.detach();
      while (runtime.entityRoot.children.length) {
        const child = runtime.entityRoot.children.pop();
        disposeObject(child);
      }
      runtime.objects.clear();
      const [{ FBXLoader }, { GLTFLoader }, { clone }] = await Promise.all([
        import('three/examples/jsm/loaders/FBXLoader.js'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/utils/SkeletonUtils.js'),
      ]);
      const fbx = new FBXLoader();
      const gltf = new GLTFLoader();
      for (const entity of project.entities) {
        if (cancelled) return;
        let content: any;
        try {
          if (entity.modelPath.startsWith('primitive://')) {
            const material = new runtime.THREE.MeshStandardMaterial({ color: entity.planeImage ? '#ffffff' : entity.color, roughness: 0.62, metalness: 0.05, side: runtime.THREE.DoubleSide });
            if (entity.modelPath.endsWith('plane') && entity.planeImage) {
              const texture = await new runtime.THREE.TextureLoader().loadAsync(entity.planeImage);
              texture.colorSpace = runtime.THREE.SRGBColorSpace;
              material.map = texture;
              material.needsUpdate = true;
            }
            content = new runtime.THREE.Mesh(geometryFor(runtime.THREE, entity.modelPath), material);
            content.position.y = entity.modelPath.endsWith('plane') ? 0.65 : 0.5;
          } else if (/\.gl(?:b|tf)(?:[?#].*)?$/i.test(entity.modelPath)) {
            content = clone((await gltf.loadAsync(entity.modelPath)).scene);
          } else {
            content = clone(await fbx.loadAsync(entity.modelPath));
            const box = new runtime.THREE.Box3().setFromObject(content);
            const height = Math.max(0.001, box.max.y - box.min.y);
            content.scale.setScalar(1.72 / height);
            content.updateMatrixWorld(true);
            const normalized = new runtime.THREE.Box3().setFromObject(content);
            content.position.y -= normalized.min.y;
          }
          const object = new runtime.THREE.Group();
          object.add(content);
          object.userData.directorEntityId = entity.id;
          object.traverse((child: any) => {
            child.userData.directorEntityId = entity.id;
            if (child.isMesh) { child.castShadow = true; child.receiveShadow = true; }
          });
          object.visible = entity.visible;
          object.position.x += entity.position.x;
          object.position.y += entity.position.y;
          object.position.z += entity.position.z;
          object.rotation.set(entity.rotation.x * Math.PI / 180, entity.rotation.y * Math.PI / 180, entity.rotation.z * Math.PI / 180);
          object.scale.multiply(new runtime.THREE.Vector3(entity.scale.x, entity.scale.y, entity.scale.z));
          if (entity.posePresetId || entity.posePath) {
            const pose = POSE_PRESETS.find((item) => item.id === entity.posePresetId);
            const posePath = entity.posePath || pose?.animationPath;
            if (posePath) {
              try {
                const animation = await fbx.loadAsync(posePath);
                const clip = animation.animations?.[0];
                if (clip) {
                  const mixer = new runtime.THREE.AnimationMixer(content);
                  const action = mixer.clipAction(clip);
                  action.play();
                  mixer.setTime(clip.duration * (pose?.sampleRatio ?? 0.2));
                  action.paused = true;
                  object.userData.directorMixer = mixer;
                }
              } catch (error) { console.warn('[DirectorStageV4] pose load failed', error); }
            }
          }
          runtime.entityRoot.add(object);
          runtime.objects.set(entity.id, object);
          setLoadingCount((count) => Math.max(0, count - 1));
        } catch (error) {
          console.error('[DirectorStageV4] model load failed', entity.modelPath, error);
          setLoadingCount((count) => Math.max(0, count - 1));
        }
      }
      const selectedObject = project.selectedEntityId ? runtime.objects.get(project.selectedEntityId) : null;
      if (selectedObject && !project.entities.find((entity) => entity.id === project.selectedEntityId)?.locked) runtime.transform.attach(selectedObject);
    };
    void rebuild();
    return () => { cancelled = true; };
  }, [project.entities, project.selectedEntityId, runtimeReady]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    while (runtime.lightRoot.children.length) runtime.lightRoot.remove(runtime.lightRoot.children[0]);
    project.lights.filter((light) => light.enabled).forEach((light) => {
      const color = new runtime.THREE.Color(light.color);
      let object: any;
      if (light.kind === 'ambient') object = new runtime.THREE.AmbientLight(color, light.intensity);
      else if (light.kind === 'point') object = new runtime.THREE.PointLight(color, light.intensity, light.distance || 0);
      else if (light.kind === 'spot') object = new runtime.THREE.SpotLight(color, light.intensity, light.distance || 0, light.angle, light.penumbra);
      else object = new runtime.THREE.DirectionalLight(color, light.intensity);
      object.position.set(light.position.x, light.position.y, light.position.z);
      if (object.target) { object.target.position.set(light.target.x, light.target.y, light.target.z); runtime.lightRoot.add(object.target); }
      object.castShadow = light.kind !== 'ambient';
      runtime.lightRoot.add(object);
    });
  }, [project.lights, runtimeReady]);

  useEffect(() => {
    let cancelled = false;
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.grid.visible = project.showGroundGrid;
    if (!project.environment.backgroundPath) { runtime.scene.background = new runtime.THREE.Color('#16181b'); return; }
    new runtime.THREE.TextureLoader().loadAsync(project.environment.backgroundPath).then((texture: any) => {
      if (cancelled) { texture.dispose(); return; }
      texture.mapping = runtime.THREE.EquirectangularReflectionMapping;
      texture.colorSpace = runtime.THREE.SRGBColorSpace;
      runtime.scene.background = texture;
      runtime.scene.environment = texture;
    }).catch((error: unknown) => console.warn('[DirectorStageV4] environment load failed', error));
    return () => { cancelled = true; };
  }, [project.environment, project.showGroundGrid, runtimeReady]);

  const addAsset = (assetId: string) => {
    const asset = DIRECTOR_ASSETS.find((item) => item.id === assetId);
    if (!asset) return;
    const entity = createEntity(asset, project.entities.length);
    commit({ ...project, entities: [...project.entities, entity], selectedEntityId: entity.id, selectedLightId: null, isFreeView: true });
  };

  const importModel = async (file: File) => {
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!extension || !['glb', 'gltf', 'fbx'].includes(extension)) {
      setStatus('仅支持 GLB、GLTF 或 FBX 模型');
      return;
    }
    try {
      setStatus(`正在导入 ${file.name}…`);
      const modelPath = await uploadFileBlob(file, `director-v4-${Date.now()}-${file.name}`);
      const entity: StageEntity = {
        id: makeId('entity'),
        assetId: `library-${Date.now()}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        kind: 'prop',
        modelPath,
        color: '#d8dde6',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        visible: true,
        locked: false,
        posePresetId: null,
        posePath: null,
        planeImage: null,
      };
      commit((current) => ({ ...current, entities: [...current.entities, entity], selectedEntityId: entity.id, selectedLightId: null }));
      setStatus(`${file.name} 已加入模型库和场景`);
    } catch (error: any) {
      setStatus(`模型导入失败：${error?.message ?? error}`);
    }
  };

  const importAnimation = async (file: File) => {
    if (!selected || !file.name.toLowerCase().endsWith('.fbx')) {
      setStatus(selected ? '自定义动作仅支持 FBX' : '请先选择一个角色');
      return;
    }
    try {
      setStatus(`正在导入动作 ${file.name}…`);
      const posePath = await uploadFileBlob(file, `director-v4-pose-${Date.now()}-${file.name}`);
      patchEntity(selected.id, { posePresetId: null, posePath });
      setStatus('自定义动作已应用');
    } catch (error: any) {
      setStatus(`动作导入失败：${error?.message ?? error}`);
    }
  };

  const deleteSelected = () => {
    if (!selected) return;
    const entities = project.entities.filter((entity) => entity.id !== selected.id);
    commit({ ...project, entities, selectedEntityId: entities[0]?.id ?? null });
  };

  const addCrowd = (assetId: string) => {
    const asset = DIRECTOR_ASSETS.find((item) => item.id === assetId && item.kind === 'character');
    if (!asset) return;
    const start = project.entities.length;
    const members = Array.from({ length: 12 }, (_, index) => ({ ...createEntity(asset, start + index), position: { x: (index % 4 - 1.5) * 1.25, y: 0, z: (Math.floor(index / 4) + 1) * -1.25 } }));
    commit({ ...project, entities: [...project.entities, ...members], crowdGroups: [...project.crowdGroups, { id: makeId('crowd'), name: `${asset.name} 群演`, assetId, entityIds: members.map((item) => item.id), mode: 'formation', columns: 4, rows: 3, centerRadius: 3 }], selectedEntityId: members[0].id });
  };

  const saveSnapshot = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setStatus('正在生成截图…');
    const [ratioWidth, ratioHeight] = project.snapshot.aspectRatio.split(':').map(Number);
    const targetRatio = ratioWidth / ratioHeight;
    const sourceRatio = canvas.width / canvas.height;
    let sx = 0;
    let sy = 0;
    let sw = canvas.width;
    let sh = canvas.height;
    if (sourceRatio > targetRatio) {
      sw = Math.round(sh * targetRatio);
      sx = Math.round((canvas.width - sw) / 2);
    } else {
      sh = Math.round(sw / targetRatio);
      sy = Math.round((canvas.height - sh) / 2);
    }
    const outputCanvas = document.createElement('canvas');
    outputCanvas.width = sw;
    outputCanvas.height = sh;
    outputCanvas.getContext('2d')?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    const dataUrl = outputCanvas.toDataURL('image/png');
    await onOutput?.({ imageUrl: dataUrl, promptText, project: projectRef.current });
    setStatus('截图已发送到画布节点输出');
  };

  const addShot = () => {
    const runtime = runtimeRef.current;
    const view = runtime ? { position: { x: runtime.camera.position.x, y: runtime.camera.position.y, z: runtime.camera.position.z }, target: { x: runtime.orbit.target.x, y: runtime.orbit.target.y, z: runtime.orbit.target.z }, fov: runtime.camera.fov } : activeShot.view;
    const shot = createCameraShot(project.cameraShots.length + 1, view);
    commit({ ...project, cameraShots: [...project.cameraShots, shot], activeCameraShotId: shot.id, isFreeView: false });
  };

  const selectShot = (id: string) => {
    const shot = project.cameraShots.find((item) => item.id === id);
    if (!shot) return;
    commit({ ...project, activeCameraShotId: id, isFreeView: false });
    applyCameraView(shot.view);
  };

  const addKeyframe = () => {
    const runtime = runtimeRef.current;
    if (!runtime || !activeShot) return;
    const view = { position: { x: runtime.camera.position.x, y: runtime.camera.position.y, z: runtime.camera.position.z }, target: { x: runtime.orbit.target.x, y: runtime.orbit.target.y, z: runtime.orbit.target.z }, fov: runtime.camera.fov };
    const last = activeShot.path.at(-1);
    const keyframe = { id: makeId('key'), timeMs: last ? last.timeMs + 1000 : 0, view };
    commit({ ...project, cameraShots: project.cameraShots.map((shot) => shot.id === activeShot.id ? { ...shot, path: [...shot.path, keyframe] } : shot) });
  };

  const playPath = useCallback((after?: () => void) => {
    if (!activeShot || activeShot.path.length < 2) return;
    setPlaying(true);
    const keys = [...activeShot.path].sort((a, b) => a.timeMs - b.timeMs);
    const start = performance.now();
    const duration = keys.at(-1)!.timeMs;
    const tick = () => {
      const elapsed = Math.min(duration, performance.now() - start);
      let rightIndex = keys.findIndex((key) => key.timeMs >= elapsed);
      if (rightIndex < 1) rightIndex = 1;
      const left = keys[rightIndex - 1];
      const right = keys[Math.min(rightIndex, keys.length - 1)];
      const amount = Math.min(1, Math.max(0, (elapsed - left.timeMs) / Math.max(1, right.timeMs - left.timeMs)));
      applyCameraView(interpolateView(left.view, right.view, amount));
      if (elapsed < duration) requestAnimationFrame(tick);
      else { setPlaying(false); after?.(); }
    };
    requestAnimationFrame(tick);
  }, [activeShot, applyCameraView]);

  const toggleRecording = () => {
    if (recording) { recorderRef.current?.stop(); return; }
    const canvas = canvasRef.current;
    if (!canvas || !activeShot || activeShot.path.length < 2) { setStatus('至少添加两个镜头关键帧后才能录制'); return; }
    const stream = canvas.captureStream(30);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    chunksRef.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, { type: mimeType });
      setRecording(false);
      const desktop = window.t8pc?.directorStageV4;
      if (desktop) {
        try {
          setStatus('正在转码 MP4…');
          const result = await desktop.transcode({ webmBytes: Array.from(new Uint8Array(await blob.arrayBuffer())), outputFileName: `导演台V4-${Date.now()}.mp4`, targetDurationMs: activeShot.path.at(-1)?.timeMs });
          setStatus(result.canceled ? '已取消导出' : result.success ? `MP4 已导出：${result.path ?? ''}` : 'MP4 导出失败');
        } catch (error: any) {
          setStatus(`MP4 导出失败：${error?.message ?? error}`);
        }
      } else {
        downloadBlob(blob, `导演台V4-${Date.now()}.webm`);
        setStatus('WebM 录像已导出');
      }
    };
    recorderRef.current = recorder;
    recorder.start(250);
    setRecording(true);
    playPath(() => recorder.state !== 'inactive' && recorder.stop());
  };

  const selectEntity = (id: string) => commit({ ...project, selectedEntityId: id, selectedLightId: null });

  return <div className="fixed inset-0 z-[10000] flex min-h-0 flex-col overflow-hidden bg-[#0f1012] text-white" data-director-stage-v4>
    <header className={`flex h-12 shrink-0 items-center justify-between border-b px-3 ${panel}`}>
      <div className="flex min-w-0 items-center gap-3"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-400/12 text-cyan-300"><Clapperboard size={18} /></div><div><div className="text-sm font-semibold">导演台V4</div><div className="text-[11px] text-white/42">{recording ? '正在录制' : playing ? '正在播放镜头轨迹' : `${project.entities.length} 个对象 · ${project.cameraShots.length} 个镜头`}</div></div></div>
      <div className="flex items-center gap-1.5">
        <button className={button} onClick={() => commit({ ...project, showGroundGrid: !project.showGroundGrid })}><Grid3X3 size={14} />{project.showGroundGrid ? '隐藏网格' : '显示网格'}</button>
        <select className={input} value={project.snapshot.aspectRatio} onChange={(event) => commit({ ...project, snapshot: { ...project.snapshot, aspectRatio: event.target.value as any } })}>{['16:9', '9:16', '1:1', '4:5', '3:4', '2:1', '21:9'].map((ratio) => <option key={ratio}>{ratio}</option>)}</select>
        <button className={button} onClick={() => void saveSnapshot()}><Save size={14} />截图到画布</button>
        {!detached && onRequestDetach ? <button className={button} onClick={onRequestDetach}><Box size={14} />独立窗口</button> : null}
        <button className={iconButton} onClick={onClose} title="关闭导演台"><X size={17} /></button>
      </div>
    </header>

    <div className="flex min-h-0 flex-1">
      <aside className={`flex w-[300px] shrink-0 flex-col border-r ${panel}`}>
        <div className="flex gap-1 border-b border-white/8 p-2">{([['assets', '资产'], ['environment', '环境'], ['library', '模型库']] as const).map(([key, label]) => <button key={key} className={`${tabButton} ${leftTab === key ? 'bg-white/10 text-white' : 'text-white/48 hover:bg-white/5 hover:text-white/75'}`} onClick={() => setLeftTab(key)}>{label}</button>)}</div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {leftTab === 'assets' ? <><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/38">A3D 角色</div><div className="grid grid-cols-2 gap-2">{DIRECTOR_ASSETS.filter((asset) => asset.source === 'a3d').map((asset) => <div key={asset.id} className="group overflow-hidden rounded-lg border border-white/10 bg-black/18"><button className="block w-full text-left" onClick={() => addAsset(asset.id)}><div className="h-24 bg-white/[0.03]">{asset.previewPath ? <img src={asset.previewPath} className="h-full w-full object-cover" /> : null}</div><div className="px-2 py-1.5 text-xs font-medium">{asset.name}</div></button><button className="mx-2 mb-2 text-[10px] text-cyan-300/70 hover:text-cyan-200" onClick={() => addCrowd(asset.id)}><Users size={11} className="mr-1 inline" />创建群演</button></div>)}</div><div className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-wider text-white/38">基础几何体</div><div className="grid grid-cols-3 gap-2">{DIRECTOR_ASSETS.filter((asset) => asset.source === 'geometry').map((asset) => <button key={asset.id} className="flex h-20 flex-col items-center justify-center gap-2 rounded-lg border border-white/10 bg-black/18 text-xs text-white/66 hover:border-cyan-400/35 hover:bg-cyan-400/5 hover:text-white" onClick={() => addAsset(asset.id)}>{asset.id.includes('sphere') ? <Circle size={25} /> : <Box size={25} />}{asset.name}</button>)}</div></> : null}
          {leftTab === 'environment' ? <div className="space-y-4">{canvasInputEnvironments.length ? <section><div className="mb-2 flex items-center justify-between"><span className="text-[11px] font-semibold uppercase tracking-wider text-white/38">画布输入环境</span><span className="text-[10px] text-cyan-200/60">{canvasInputEnvironments.length} 张</span></div><div className="grid grid-cols-2 gap-2">{canvasInputEnvironments.map((environment) => <button key={environment.id} className={`overflow-hidden rounded-lg border text-left ${project.environment.backgroundPath === environment.backgroundPath ? 'border-cyan-400/60 bg-cyan-400/8' : 'border-white/10 bg-black/18'}`} onClick={() => commit({ ...project, environment })}><div className="flex h-24 items-center justify-center bg-[#22252a]"><img src={environment.previewPath ?? environment.backgroundPath ?? ''} className="h-full w-full object-cover" /></div><div className="px-2 py-2 text-xs">{environment.name}</div></button>)}</div></section> : <div className="rounded-lg border border-dashed border-white/12 px-3 py-4 text-xs text-white/38">连接上游图片节点后，图片会出现在这里，可直接选为导演台环境。</div>}<section><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/38">内置环境</div><div className="grid grid-cols-2 gap-2">{STAGE_ENVIRONMENTS.map((environment) => <button key={environment.id} className={`overflow-hidden rounded-lg border text-left ${project.environment.id === environment.id ? 'border-cyan-400/60 bg-cyan-400/8' : 'border-white/10 bg-black/18'}`} onClick={() => commit({ ...project, environment })}><div className="flex h-24 items-center justify-center bg-[#22252a]">{environment.previewPath ? <img src={environment.previewPath} className="h-full w-full object-cover" /> : <Grid3X3 size={30} className="text-white/30" />}</div><div className="px-2 py-2 text-xs">{environment.name}</div></button>)}</div></section></div> : null}
          {leftTab === 'library' ? <div className="space-y-3"><input ref={modelInputRef} className="hidden" type="file" accept=".glb,.gltf,.fbx" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importModel(file); event.target.value = ''; }} /><input ref={animationInputRef} className="hidden" type="file" accept=".fbx" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importAnimation(file); event.target.value = ''; }} /><div className="rounded-lg border border-dashed border-white/15 p-4 text-center"><Box className="mx-auto mb-2 text-white/32" /><div className="text-xs text-white/62">导入 GLB、GLTF 或 FBX 模型</div><button className={`${button} mt-3`} onClick={() => modelInputRef.current?.click()}><Plus size={13} />导入模型</button></div><button className={`${button} w-full`} onClick={() => animationInputRef.current?.click()} disabled={!selected}><Film size={13} />为选中角色导入 FBX 动作</button><button className="text-xs text-cyan-300/75 hover:text-cyan-200" onClick={() => window.open('https://sketchfab.com/features/free-3d-models', '_blank', 'noopener,noreferrer')}>浏览 Sketchfab 免费模型</button></div> : null}
          {connectedImages.length ? <div className="mt-5"><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/38">画布输入</div><div className="grid grid-cols-2 gap-2">{connectedImages.map((url, index) => <img key={`${url}-${index}`} src={url} className="h-20 w-full rounded-md border border-white/10 object-cover" />)}</div></div> : null}
        </div>
      </aside>

      <main className="relative min-w-0 flex-1 bg-[#111316]" ref={viewportRef}>
        <canvas ref={canvasRef} className="h-full w-full" onPointerDown={(event) => {
          const runtime = runtimeRef.current;
          if (!runtime || runtime.transform.dragging) return;
          const rect = canvasRef.current!.getBoundingClientRect();
          const pointer = new runtime.THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
          const ray = new runtime.THREE.Raycaster();
          ray.setFromCamera(pointer, runtime.camera);
          const id = ray.intersectObjects(runtime.entityRoot.children, true).map((hit: any) => hit.object?.userData?.directorEntityId).find(Boolean);
          if (id) selectEntity(id);
        }} />
        <div className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/10 bg-black/45 px-2 py-1 text-[11px] text-white/55 backdrop-blur">{loadingCount ? `正在加载 ${loadingCount} 个对象…` : status}</div>
        <div className="absolute right-3 top-3 flex rounded-lg border border-white/10 bg-black/55 p-1 backdrop-blur">{([['translate', Move3D], ['rotate', Rotate3D], ['scale', Scale3D]] as const).map(([value, Icon]) => <button key={value} className={`flex h-8 w-8 items-center justify-center rounded-md ${mode === value ? 'bg-cyan-400/18 text-cyan-200' : 'text-white/48 hover:bg-white/8 hover:text-white'}`} onClick={() => setMode(value)}><Icon size={16} /></button>)}</div>
        {project.snapshot.showMask ? <div className="pointer-events-none absolute inset-7 m-auto max-h-[calc(100%-56px)] max-w-[calc(100%-56px)] border border-white/45 shadow-[0_0_0_9999px_rgba(0,0,0,.16)]" style={{ aspectRatio: project.snapshot.aspectRatio.replace(':', ' / ') }} /> : null}
      </main>

      <aside className={`flex w-[320px] shrink-0 flex-col border-l ${panel}`}>
        <div className="border-b border-white/8 px-3 py-3"><div className="text-xs font-semibold">属性</div><div className="mt-1 truncate text-[11px] text-white/38">{selected?.name ?? '未选择对象'}</div></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {selected ? <div className="space-y-4">
            <div className="flex gap-2"><input className={`${input} min-w-0 flex-1`} value={selected.name} onChange={(event) => patchEntity(selected.id, { name: event.target.value })} /><button className={iconButton} onClick={() => patchEntity(selected.id, { visible: !selected.visible })}>{selected.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button><button className={iconButton} onClick={() => patchEntity(selected.id, { locked: !selected.locked })}>{selected.locked ? <Lock size={14} /> : <Unlock size={14} />}</button><button className={`${iconButton} text-red-300`} onClick={deleteSelected}><Trash2 size={14} /></button></div>
            <section><div className="mb-2 text-[11px] text-white/42">位置</div><VecFields value={selected.position} onChange={(position) => patchEntity(selected.id, { position })} /></section>
            <section><div className="mb-2 text-[11px] text-white/42">旋转</div><VecFields value={selected.rotation} step={1} onChange={(rotation) => patchEntity(selected.id, { rotation })} /></section>
            <section><div className="mb-2 text-[11px] text-white/42">缩放</div><VecFields value={selected.scale} onChange={(scale) => patchEntity(selected.id, { scale })} /></section>
            <section><div className="mb-2 text-[11px] text-white/42">颜色</div><input type="color" value={selected.color} onChange={(event) => patchEntity(selected.id, { color: event.target.value })} className="h-8 w-full rounded border border-white/10 bg-transparent" /></section>
            {selected.modelPath === 'primitive://plane' && connectedImages.length ? <section><div className="mb-2 text-[11px] text-white/42">平面图像</div><div className="grid grid-cols-3 gap-2">{connectedImages.map((url, index) => <button key={`${url}-${index}`} className={`overflow-hidden rounded border ${selected.planeImage === url ? 'border-cyan-300' : 'border-white/10'}`} onClick={() => patchEntity(selected.id, { planeImage: url })}><img src={url} className="h-14 w-full object-cover" /></button>)}</div></section> : null}
            {compatiblePoses.length ? <section><div className="mb-2 text-[11px] text-white/42">角色动作</div><select className={`${input} w-full`} value={selected.posePresetId ?? ''} onChange={(event) => patchEntity(selected.id, { posePresetId: event.target.value || null, posePath: null })}><option value="">原始姿势</option>{compatiblePoses.map((pose) => <option key={pose.id} value={pose.id}>{pose.name}</option>)}</select></section> : null}
          </div> : <div className="flex h-36 flex-col items-center justify-center text-xs text-white/35"><Move3D className="mb-2" />在视口或对象列表选择对象</div>}
          <div className="mt-6 border-t border-white/8 pt-4"><div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold">对象</span><span className="text-[10px] text-white/35">{project.entities.length}</span></div><div className="space-y-1">{project.entities.map((entity) => <button key={entity.id} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${entity.id === project.selectedEntityId ? 'bg-cyan-400/12 text-cyan-100' : 'text-white/55 hover:bg-white/5 hover:text-white'}`} onClick={() => selectEntity(entity.id)}><Box size={13} /><span className="min-w-0 flex-1 truncate">{entity.name}</span>{entity.locked ? <Lock size={11} /> : null}</button>)}</div></div>
          <div className="mt-6 border-t border-white/8 pt-4"><div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold">灯光</span><button className={iconButton} onClick={() => commit({ ...project, lights: [...project.lights, { id: makeId('light'), kind: 'point', name: `点光 ${project.lights.length + 1}`, color: '#ffffff', intensity: 2, enabled: true, position: { x: 2, y: 3, z: 2 }, target: { x: 0, y: 1, z: 0 }, distance: 0, angle: Math.PI / 5, penumbra: 0.25 }] })}><Plus size={13} /></button></div>{project.lights.map((light) => <div key={light.id} className="mb-2 rounded-md border border-white/8 bg-black/15 p-2"><div className="mb-2 flex items-center gap-2"><Lightbulb size={13} className="text-amber-300" /><span className="flex-1 text-xs">{light.name}</span><input type="checkbox" checked={light.enabled} onChange={(event) => commit({ ...project, lights: project.lights.map((item) => item.id === light.id ? { ...item, enabled: event.target.checked } : item) })} /></div><div className="flex items-center gap-2 text-[10px] text-white/40">强度<NumberField value={light.intensity} onChange={(intensity) => commit({ ...project, lights: project.lights.map((item) => item.id === light.id ? { ...item, intensity } : item) })} /></div></div>)}</div>
        </div>
      </aside>
    </div>

    <footer className={`shrink-0 border-t ${panel} ${timelineExpanded ? 'h-[168px]' : 'h-11'}`}>
      <div className="flex h-11 items-center gap-2 border-b border-white/8 px-3"><button className={iconButton} onClick={() => setTimelineExpanded((value) => !value)}><Film size={15} /></button><span className="mr-2 text-xs font-semibold">镜头轨道</span><button className={button} onClick={addShot}><Plus size={13} />添加镜头</button><button className={button} onClick={addKeyframe} disabled={!activeShot}><Camera size={13} />添加关键帧</button><button className={iconButton} onClick={() => playPath()} disabled={playing || !activeShot || activeShot.path.length < 2}>{playing ? <Pause size={14} /> : <Play size={14} />}</button><button className={`${button} ${recording ? 'border-red-400/50 bg-red-500/15 text-red-200' : ''}`} onClick={toggleRecording}><Video size={14} />{recording ? '停止录制' : '录制'}</button><span className="ml-auto max-w-[42%] truncate text-[11px] text-white/36">{promptText}</span></div>
      {timelineExpanded ? <div className="flex h-[123px] min-w-0 gap-2 overflow-x-auto p-3">{project.cameraShots.map((shot) => <button key={shot.id} className={`relative w-[180px] shrink-0 rounded-lg border p-3 text-left ${shot.id === project.activeCameraShotId ? 'border-cyan-400/60 bg-cyan-400/8' : 'border-white/10 bg-black/18 hover:border-white/20'}`} onClick={() => selectShot(shot.id)}><div className="flex items-center gap-2"><Clapperboard size={14} /><span className="truncate text-xs font-semibold">{shot.name}</span></div><div className="mt-2 text-[10px] text-white/38">{Math.round(shot.focalLengthMm)}mm · FOV {shot.view.fov.toFixed(1)}°</div><div className="mt-2 flex gap-1">{shot.path.map((keyframe) => <span key={keyframe.id} className="h-2 w-2 rounded-full bg-cyan-300/70" title={`${keyframe.timeMs}ms`} />)}</div></button>)}</div> : null}
    </footer>
  </div>;
}
