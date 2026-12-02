export type ThemeMode = 'dark' | 'light';
export type LegacyThemeStyle = 'tech';
export type ThemeVisualStyle = 'tech' | 'rh' | 'fluent' | 'romantic-comic' | 'do-u-love-mi' | 'neumorphism';
export type ThemeIntensity = 'subtle' | 'medium' | 'strong';
export type ThemeMusicPreset = 'tech-pulse' | 'rh-pulse' | 'fluent-focus' | 'soft-drift';
export type ThemeMusicSource = 'synth' | 'url' | 'upload';

export interface ThemeTokens {
  appBg: string;
  canvasBg: string;
  panelBg: string;
  panelBgElevated: string;
  panelBgMuted: string;
  nodeBg: string;
  nodeHeaderBg: string;
  textMain: string;
  textMuted: string;
  textDim: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentHover: string;
  accentText: string;
  secondary: string;
  warning: string;
  danger: string;
  success: string;
  shadowPanel: string;
  shadowButton: string;
  shadowStrong: string;
  radiusPanel: string;
  radiusButton: string;
  radiusNode: string;
  gridDot: string;
  edge: string;
  edgeSelected: string;
  selectionBg: string;
  selectionBorder: string;
  portText: string;
  portImage: string;
  portVideo: string;
  portAudio: string;
  fontFamily: string;
  displayFont: string;
}

export interface ThemeModeDefinition {
  tokens: ThemeTokens;
}

export interface ThemeVisuals {
  style: ThemeVisualStyle;
  intensity?: ThemeIntensity;
  iconPack?: 'default' | 'fluent';
  canvasPattern?: 'circuit' | 'hub' | 'mica' | 'screentone' | 'soft-dots';
  nodeFrame?: 'glass' | 'hub-card' | 'acrylic' | 'lace-panel' | 'soft-embossed';
  headerMark?: string;
}

export interface ThemeMusic {
  title: string;
  preset: ThemeMusicPreset;
  source?: ThemeMusicSource;
  url?: string;
  hiddenTitle?: string;
  hiddenUrl?: string;
  hiddenVolume?: number;
  volume?: number;
  bpm?: number;
  copyrightNote?: string;
}

export interface ThemeTemplate {
  schema: 't8-theme-template';
  version: 1 | 2;
  id: string;
  name: string;
  description?: string;
  author?: string;
  builtIn?: boolean;
  legacyStyle: LegacyThemeStyle;
  visuals?: ThemeVisuals;
  music?: ThemeMusic;
  modes: Record<ThemeMode, ThemeModeDefinition>;
}

export const THEME_SCHEMA = 't8-theme-template' as const;
export const THEME_TEMPLATE_VERSION = 2 as const;
