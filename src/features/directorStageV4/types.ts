export type Vec3 = { x: number; y: number; z: number };

export type DirectorAssetKind = 'character' | 'prop';
export type TransformMode = 'translate' | 'rotate' | 'scale';

export type DirectorAsset = {
  id: string;
  name: string;
  kind: DirectorAssetKind;
  source: 'a3d' | 'geometry' | 'library';
  modelPath: string;
  previewPath: string | null;
  defaultColor: string;
  posePresetIds: string[];
};

export type PosePreset = {
  id: string;
  name: string;
  animationPath: string;
  restPosePath?: string;
  sampleRatio: number;
  compatibleAssetIds: string[];
};

export type StageEntity = {
  id: string;
  assetId: string;
  name: string;
  kind: DirectorAssetKind;
  modelPath: string;
  color: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  visible: boolean;
  locked: boolean;
  posePresetId: string | null;
  posePath: string | null;
  planeImage: string | null;
};

export type StageEnvironment = {
  id: string;
  name: string;
  backgroundPath: string | null;
  previewPath: string | null;
};

export type StageLight = {
  id: string;
  kind: 'ambient' | 'directional' | 'point' | 'spot';
  name: string;
  color: string;
  intensity: number;
  enabled: boolean;
  position: Vec3;
  target: Vec3;
  distance: number;
  angle: number;
  penumbra: number;
};

export type CameraView = {
  position: Vec3;
  target: Vec3;
  fov: number;
};

export type CameraKeyframe = {
  id: string;
  timeMs: number;
  view: CameraView;
};

export type CameraShot = {
  id: string;
  name: string;
  view: CameraView;
  focalLengthMm: number;
  path: CameraKeyframe[];
};

export type CrowdGroup = {
  id: string;
  name: string;
  assetId: string;
  entityIds: string[];
  mode: 'formation' | 'crowd';
  columns: number;
  rows: number;
  centerRadius: number;
};

export type DirectorStageProject = {
  version: 4;
  entities: StageEntity[];
  lights: StageLight[];
  environment: StageEnvironment;
  cameraShots: CameraShot[];
  activeCameraShotId: string;
  isFreeView: boolean;
  selectedEntityId: string | null;
  selectedLightId: string | null;
  crowdGroups: CrowdGroup[];
  snapshot: {
    aspectRatio: '16:9' | '9:16' | '1:1' | '4:5' | '3:4' | '2:1' | '21:9';
    showMask: boolean;
  };
  showGroundGrid: boolean;
  updatedAt: number;
};

export type DirectorStageOutput = {
  imageUrl: string;
  promptText: string;
  project: DirectorStageProject;
};
