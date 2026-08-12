import { createContext, useContext } from 'react';

export type EdgePathMode = 'step' | 'curve';

const EdgePathModeContext = createContext<EdgePathMode>('step');

export const EdgePathModeProvider = EdgePathModeContext.Provider;

export function useEdgePathMode(): EdgePathMode {
  return useContext(EdgePathModeContext);
}
