import { DIRECTOR_ASSETS, STAGE_ENVIRONMENTS } from './catalog';
import type { CameraShot, CameraView, DirectorAsset, DirectorStageProject, StageEntity, StageLight, Vec3 } from './types';

export const SENSOR_WIDTH_MM = 36;

export function makeId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function cloneVec(value: Vec3): Vec3 {
  return { x: value.x, y: value.y, z: value.z };
}

export function focalToFov(focalLengthMm: number) {
  return (2 * Math.atan(SENSOR_WIDTH_MM / (2 * Math.max(8, focalLengthMm))) * 180) / Math.PI;
}

export function fovToFocal(fov: number) {
  return SENSOR_WIDTH_MM / (2 * Math.tan((Math.max(1, Math.min(120, fov)) * Math.PI) / 360));
}

export const DEFAULT_CAMERA_VIEW: CameraView = {
  position: { x: 4.8, y: 3.1, z: 6.2 },
  target: { x: 0, y: 1.15, z: 0 },
  fov: 42,
};

export function createCameraShot(index = 1, view = DEFAULT_CAMERA_VIEW): CameraShot {
  return {
    id: makeId('shot'),
    name: `镜头 ${index}`,
    view: { position: cloneVec(view.position), target: cloneVec(view.target), fov: view.fov },
    focalLengthMm: Math.round(fovToFocal(view.fov)),
    path: [],
  };
}

export function createEntity(asset: DirectorAsset, index = 0): StageEntity {
  return {
    id: makeId('entity'),
    assetId: asset.id,
    name: `${asset.name} ${index + 1}`,
    kind: asset.kind,
    modelPath: asset.modelPath,
    color: asset.defaultColor,
    position: { x: (index % 4) * 1.1 - 1.65, y: 0, z: Math.floor(index / 4) * 1.1 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    visible: true,
    locked: false,
    posePresetId: asset.posePresetIds[0] ?? null,
    posePath: null,
    planeImage: null,
  };
}

export function createDefaultLights(): StageLight[] {
  return [
    { id: 'ambient', kind: 'ambient', name: '环境光', color: '#ffffff', intensity: 0.55, enabled: true, position: { x: 0, y: 3, z: 0 }, target: { x: 0, y: 0, z: 0 }, distance: 0, angle: Math.PI / 5, penumbra: 0.25 },
    { id: 'key', kind: 'directional', name: '主光', color: '#fff2d8', intensity: 2.4, enabled: true, position: { x: 3.8, y: 5.2, z: 3.2 }, target: { x: 0, y: 1, z: 0 }, distance: 0, angle: Math.PI / 5, penumbra: 0.25 },
  ];
}

export function createDefaultProject(): DirectorStageProject {
  const mannequin = DIRECTOR_ASSETS.find((asset) => asset.id === 'mannequin')!;
  const entity = createEntity(mannequin, 0);
  const shot = createCameraShot();
  return {
    version: 4,
    entities: [entity],
    lights: createDefaultLights(),
    environment: STAGE_ENVIRONMENTS[0],
    cameraShots: [shot],
    activeCameraShotId: shot.id,
    isFreeView: true,
    selectedEntityId: entity.id,
    selectedLightId: null,
    crowdGroups: [],
    snapshot: { aspectRatio: '16:9', showMask: true },
    showGroundGrid: true,
    updatedAt: Date.now(),
  };
}

const finite = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const vec = (value: any, fallback: Vec3): Vec3 => ({ x: finite(value?.x, fallback.x), y: finite(value?.y, fallback.y), z: finite(value?.z, fallback.z) });

export function normalizeProject(raw: unknown): DirectorStageProject {
  const fallback = createDefaultProject();
  if (!raw || typeof raw !== 'object') return fallback;
  const value = raw as any;
  const entities: StageEntity[] = Array.isArray(value.entities) ? value.entities.slice(0, 500).map((entity: any, index: number) => {
    const asset = DIRECTOR_ASSETS.find((item) => item.id === entity?.assetId) ?? DIRECTOR_ASSETS[3];
    const base = createEntity(asset, index);
    return { ...base, ...entity, id: String(entity?.id || base.id), name: String(entity?.name || base.name), position: vec(entity?.position, base.position), rotation: vec(entity?.rotation, base.rotation), scale: vec(entity?.scale, base.scale) } as StageEntity;
  }) : fallback.entities;
  const shots = Array.isArray(value.cameraShots) && value.cameraShots.length ? value.cameraShots : fallback.cameraShots;
  return {
    ...fallback,
    ...value,
    version: 4,
    entities,
    lights: Array.isArray(value.lights) ? value.lights : fallback.lights,
    environment: value.environment && typeof value.environment === 'object' ? value.environment : fallback.environment,
    cameraShots: shots,
    activeCameraShotId: shots.some((shot: any) => shot.id === value.activeCameraShotId) ? value.activeCameraShotId : shots[0].id,
    selectedEntityId: entities.some((entity) => entity.id === value.selectedEntityId) ? value.selectedEntityId : entities[0]?.id ?? null,
    updatedAt: Date.now(),
  };
}

export function buildPrompt(project: DirectorStageProject) {
  const visible = project.entities.filter((entity) => entity.visible);
  const shot = project.cameraShots.find((item) => item.id === project.activeCameraShotId);
  const subjects = visible.map((entity) => `${entity.name} 位于 (${entity.position.x.toFixed(1)}, ${entity.position.y.toFixed(1)}, ${entity.position.z.toFixed(1)})`).join('；');
  return [
    `3D导演台场景，${project.environment.name}`,
    subjects || '空场景',
    shot ? `${shot.name}，${Math.round(shot.focalLengthMm)}mm 镜头，FOV ${shot.view.fov.toFixed(1)}°` : '自由视角',
    `${project.lights.filter((light) => light.enabled).length} 盏启用灯光`,
  ].join('；');
}
