import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/index.css';
import './styles/theme-tech-cosmic.css';
import './styles/theme-neumorphism.css';

const isDirectorStageV4Window = new URLSearchParams(window.location.search).get('directorStageV4') === '1';

const DirectorStageV4DetachedApp = lazy(() => import('./features/directorStageV4/DirectorStageV4DetachedApp')
  .then(({ DirectorStageV4DetachedApp }) => ({ default: DirectorStageV4DetachedApp })));
const rootApp = isDirectorStageV4Window
  ? <Suspense fallback={null}><DirectorStageV4DetachedApp /></Suspense>
  : <App />;

const app = import.meta.env.DEV && import.meta.env.VITE_T8_STRICT_MODE !== '1'
  ? rootApp
  : (
    <StrictMode>
      {rootApp}
    </StrictMode>
  );

createRoot(document.getElementById('root')!).render(app);
