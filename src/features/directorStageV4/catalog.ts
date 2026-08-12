import type { DirectorAsset, PosePreset, StageEnvironment } from './types';

const ROOT = '/vendor/a3d';
const CHARACTERS = `${ROOT}/characters`;
const XBOT_POSES = `${CHARACTERS}/xbot/extra-poses`;
const SKYBOX = `${ROOT}/demoAssets/skybox`;

export const A3D_NOTICE = {
  sourceUrl: 'https://github.com/n0neye/A3D',
  sourceCommit: 'fc396833aebcb4fea785c587caad1b314f6cf8f8',
  licensePath: `${ROOT}/LICENSE-AGPL-3.0.txt`,
  noticePath: `${ROOT}/NOTICE.md`,
};

export const POSE_PRESETS: PosePreset[] = [
  { id: 'lily-idle', name: '自然站立', animationPath: `${CHARACTERS}/lily/animations/Idle.fbx`, sampleRatio: 0.15, compatibleAssetIds: ['lily'] },
  { id: 'lily-walking', name: '行走', animationPath: `${CHARACTERS}/lily/animations/Walking.fbx`, sampleRatio: 0.35, compatibleAssetIds: ['lily'] },
  { id: 'lily-fast-run', name: '快速奔跑', animationPath: `${CHARACTERS}/lily/animations/Fast%20Run.fbx`, sampleRatio: 0.28, compatibleAssetIds: ['lily'] },
  { id: 'lily-jump', name: '跳跃', animationPath: `${CHARACTERS}/lily/animations/Jump.fbx`, sampleRatio: 0.45, compatibleAssetIds: ['lily'] },
  { id: 'lily-sitting-idle', name: '坐姿待机', animationPath: `${CHARACTERS}/lily/animations/Sitting%20Idle.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['lily'] },
  { id: 'lily-female-laying', name: '女性躺姿', animationPath: `${CHARACTERS}/lily/animations/Female%20Laying%20Pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['lily'] },
  { id: 'lily-male-laying', name: '男性躺姿', animationPath: `${CHARACTERS}/lily/animations/Male%20Laying%20Pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['lily'] },
  { id: 'xbot-walking', name: '行走', animationPath: `${CHARACTERS}/xbot/animations/Walking.fbx`, sampleRatio: 0.35, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-fast-run', name: '快速奔跑', animationPath: `${CHARACTERS}/xbot/animations/Fast%20Run.fbx`, sampleRatio: 0.28, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-jump', name: '跳跃', animationPath: `${CHARACTERS}/xbot/animations/Jump.fbx`, sampleRatio: 0.45, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-sitting', name: '坐姿', animationPath: `${XBOT_POSES}/sitting.fbx`, restPosePath: `${XBOT_POSES}/rest-pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-female-dance', name: '女性舞姿', animationPath: `${CHARACTERS}/xbot/animations/Female%20Dance%20Pose.fbx`, sampleRatio: 0.25, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-cross-legged-sitting', name: '盘腿坐姿', animationPath: `${XBOT_POSES}/cross-legged-sitting.fbx`, restPosePath: `${XBOT_POSES}/rest-pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-relaxed-lying', name: '放松躺姿', animationPath: `${XBOT_POSES}/relaxed-lying.fbx`, restPosePath: `${XBOT_POSES}/rest-pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-side-lying', name: '侧躺', animationPath: `${XBOT_POSES}/side-lying.fbx`, restPosePath: `${XBOT_POSES}/rest-pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['xbot'] },
  { id: 'xbot-lying', name: '平躺', animationPath: `${XBOT_POSES}/lying.fbx`, restPosePath: `${XBOT_POSES}/rest-pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['xbot'] },
  { id: 'mixamo-walking', name: '行走', animationPath: `${CHARACTERS}/_mixamo_animations/Walking.fbx`, sampleRatio: 0.35, compatibleAssetIds: ['mannequin'] },
  { id: 'mixamo-running', name: '奔跑', animationPath: `${CHARACTERS}/_mixamo_animations/Running.fbx`, sampleRatio: 0.28, compatibleAssetIds: ['mannequin'] },
  { id: 'mixamo-sitting-idle', name: '坐姿待机', animationPath: `${CHARACTERS}/_mixamo_animations/Sitting%20Idle.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['mannequin'] },
  { id: 'mixamo-sitting', name: '坐姿', animationPath: `${CHARACTERS}/_mixamo_animations/Sitting.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['mannequin'] },
  { id: 'mixamo-male-sitting', name: '男性坐姿', animationPath: `${CHARACTERS}/_mixamo_animations/Male%20Sitting%20Pose.fbx`, sampleRatio: 0.2, compatibleAssetIds: ['mannequin'] },
  { id: 'mixamo-jump', name: '跳跃', animationPath: `${CHARACTERS}/_mixamo_animations/Jump.fbx`, sampleRatio: 0.45, compatibleAssetIds: ['mannequin'] },
];

export const DIRECTOR_ASSETS: DirectorAsset[] = [
  { id: 'lily', name: 'Lily', kind: 'character', source: 'a3d', modelPath: `${CHARACTERS}/lily/lily_Breathing%20Idle_w_skin.fbx`, previewPath: `${CHARACTERS}/thumbs/lily.webp`, defaultColor: '#e0bca2', posePresetIds: POSE_PRESETS.filter((pose) => pose.compatibleAssetIds.includes('lily')).map((pose) => pose.id) },
  { id: 'xbot', name: 'Xbot', kind: 'character', source: 'a3d', modelPath: `${CHARACTERS}/xbot/xbot_Idle.fbx`, previewPath: `${CHARACTERS}/thumbs/xbot.webp`, defaultColor: '#b7c7d8', posePresetIds: POSE_PRESETS.filter((pose) => pose.compatibleAssetIds.includes('xbot')).map((pose) => pose.id) },
  { id: 'mannequin', name: 'Mannequin', kind: 'character', source: 'a3d', modelPath: `${CHARACTERS}/mannequin_man_idle/mannequin_embeded_1024_white.fbx`, previewPath: `${CHARACTERS}/thumbs/mannequin.webp`, defaultColor: '#d8d8d8', posePresetIds: POSE_PRESETS.filter((pose) => pose.compatibleAssetIds.includes('mannequin')).map((pose) => pose.id) },
  { id: 'geometry-box', name: '立方体', kind: 'prop', source: 'geometry', modelPath: 'primitive://box', previewPath: null, defaultColor: '#d8dde6', posePresetIds: [] },
  { id: 'geometry-sphere', name: '球体', kind: 'prop', source: 'geometry', modelPath: 'primitive://sphere', previewPath: null, defaultColor: '#d7e5df', posePresetIds: [] },
  { id: 'geometry-cylinder', name: '圆柱体', kind: 'prop', source: 'geometry', modelPath: 'primitive://cylinder', previewPath: null, defaultColor: '#e4dccf', posePresetIds: [] },
  { id: 'geometry-cone', name: '圆锥体', kind: 'prop', source: 'geometry', modelPath: 'primitive://cone', previewPath: null, defaultColor: '#e4d3d3', posePresetIds: [] },
  { id: 'geometry-plane', name: '平面', kind: 'prop', source: 'geometry', modelPath: 'primitive://plane', previewPath: null, defaultColor: '#d6d9cf', posePresetIds: [] },
  { id: 'geometry-torus', name: '圆环', kind: 'prop', source: 'geometry', modelPath: 'primitive://torus', previewPath: null, defaultColor: '#d9d5e8', posePresetIds: [] },
];

export const STAGE_ENVIRONMENTS: StageEnvironment[] = [
  { id: 'studio-grid', name: '网格摄影棚', backgroundPath: null, previewPath: null },
  { id: 'skybox-1', name: '摄影棚', backgroundPath: `${SKYBOX}/1.jpg`, previewPath: `${SKYBOX}/1_thumb.webp` },
  { id: 'skybox-6', name: '日落', backgroundPath: `${SKYBOX}/6.jpg`, previewPath: `${SKYBOX}/6_thumb.webp` },
  { id: 'skybox-8', name: '城市', backgroundPath: `${SKYBOX}/8.jpg`, previewPath: `${SKYBOX}/8_thumb.webp` },
  { id: 'skybox-hdri-21', name: 'HDRI 21', backgroundPath: `${SKYBOX}/HDRI2_21_output.jpg`, previewPath: `${SKYBOX}/HDRI2_21_output_thumb.webp` },
];
