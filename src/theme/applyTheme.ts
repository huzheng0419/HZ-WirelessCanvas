import { getTemplateMode } from './defaultTemplates';
import type { ThemeMode, ThemeTemplate } from './types';

const TOKEN_CSS_MAP: Record<string, string> = {
  appBg: '--t8-bg-app',
  canvasBg: '--t8-bg-canvas',
  panelBg: '--t8-bg-panel',
  panelBgElevated: '--t8-bg-panel-elevated',
  panelBgMuted: '--t8-bg-panel-muted',
  nodeBg: '--t8-bg-node',
  nodeHeaderBg: '--t8-bg-node-header',
  textMain: '--t8-text-main',
  textMuted: '--t8-text-muted',
  textDim: '--t8-text-dim',
  border: '--t8-border',
  borderStrong: '--t8-border-strong',
  accent: '--t8-accent',
  accentHover: '--t8-accent-hover',
  accentText: '--t8-accent-text',
  secondary: '--t8-secondary',
  warning: '--t8-warning',
  danger: '--t8-danger',
  success: '--t8-success',
  shadowPanel: '--t8-shadow-panel',
  shadowButton: '--t8-shadow-button',
  shadowStrong: '--t8-shadow-strong',
  radiusPanel: '--t8-radius-panel',
  radiusButton: '--t8-radius-button',
  radiusNode: '--t8-radius-node',
  gridDot: '--t8-grid-dot',
  edge: '--t8-edge',
  edgeSelected: '--t8-edge-selected',
  selectionBg: '--t8-selection-bg',
  selectionBorder: '--t8-selection-border',
  portText: '--t8-port-text',
  portImage: '--t8-port-image',
  portVideo: '--t8-port-video',
  portAudio: '--t8-port-audio',
  fontFamily: '--t8-font-family',
  displayFont: '--t8-font-display',
};

export function applyThemeTemplate(template: ThemeTemplate, mode: ThemeMode) {
  const root = document.documentElement;
  const activeMode = getTemplateMode(template, mode);
  const tokens = activeMode.tokens as unknown as Record<string, string>;
  const visuals = template.visuals || {
    style: 'tech' as const,
    intensity: 'medium',
    iconPack: 'default',
    canvasPattern: 'circuit',
    nodeFrame: 'glass',
  };

  root.setAttribute('data-theme-template', template.id);
  root.setAttribute('data-theme-style', template.legacyStyle);
  root.setAttribute('data-theme-mode', mode);
  root.setAttribute('data-theme-visual', visuals.style);
  root.setAttribute('data-theme-intensity', visuals.intensity || 'medium');
  root.setAttribute('data-theme-icon-pack', visuals.iconPack || 'default');
  root.setAttribute('data-theme-canvas-pattern', visuals.canvasPattern || 'circuit');
  root.setAttribute('data-theme-node-frame', visuals.nodeFrame || 'glass');
  root.style.colorScheme = mode;

  Object.keys(TOKEN_CSS_MAP).forEach((key) => {
    if (tokens[key] !== undefined) {
      root.style.setProperty(TOKEN_CSS_MAP[key], tokens[key]);
    }
  });
}
