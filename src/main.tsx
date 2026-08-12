import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { DirectorStageV4DetachedApp } from './features/directorStageV4/DirectorStageV4DetachedApp';
import './styles/index.css';
import './styles/theme-tech-cosmic.css';
import './styles/theme-neumorphism.css';

const isDirectorStageV4Window = new URLSearchParams(window.location.search).get('directorStageV4') === '1';

const rootApp = isDirectorStageV4Window ? <DirectorStageV4DetachedApp /> : <App />;

const app = import.meta.env.DEV && import.meta.env.VITE_T8_STRICT_MODE !== '1'
  ? rootApp
  : (
    <StrictMode>
      {rootApp}
    </StrictMode>
  );

createRoot(document.getElementById('root')!).render(app);
