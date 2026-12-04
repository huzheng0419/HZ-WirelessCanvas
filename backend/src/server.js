const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { sendManagedOutput } = require('./utils/outputStorage');
const { startFigmaBridgeOnAppStart } = require('./utils/figmaBridge');

const app = express();
const JSON_BODY_LIMIT = '200mb';

// ========== middleware ==========
const LOCAL_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
app.use(cors({
  origin(origin, cb) {
    cb(null, !origin || LOCAL_ORIGIN_RE.test(origin));
  },
}));
app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

// access log (skip static file requests to avoid console.log overhead)
const LOG_VERBOSE = process.env.T8_LOG_VERBOSE === '1';
app.use((req, _res, next) => {
  if (LOG_VERBOSE || (req.method !== 'GET' || !req.path.startsWith('/files/'))) {
    const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    console.log("[" + t + "] " + req.method + " " + req.path);
  }
  next();
});

// ========== static resources ==========
app.use('/files/output', sendManagedOutput, express.static(config.OUTPUT_DIR));
app.use('/files/input', express.static(config.INPUT_DIR));
app.use('/files/thumbnails', express.static(config.THUMBNAILS_DIR));
app.use('/asset-files/director3d-v2/user', express.static(path.join(config.DATA_DIR, 'director3d-v2', 'user')));
app.use('/output', sendManagedOutput, express.static(config.OUTPUT_DIR));
app.use('/input', express.static(config.INPUT_DIR));

// ========== health check ==========
app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    service: 't8-penguin-canvas-backend',
    version: config.APP_VERSION,
    port: config.PORT,
    time: new Date().toISOString(),
  });
});

// ========== routes ==========
const canvasRouter = require('./routes/canvas');
const settingsRouter = require('./routes/settings');
const proxyRouter = require('./routes/proxy');
const filesRouter = require('./routes/files');
const imageOpsRouter = require('./routes/imageOps');
const resourcesRouter = require('./routes/resources');
const themesRouter = require('./routes/themes');
const eagleRouter = require('./routes/eagle');
const figmaRouter = require('./routes/figma');
const externalProvidersRouter = require('./routes/externalProviders');
const aiWatermarkRouter = require('./routes/aiWatermark');
const cloudUploadsRouter = require('./routes/cloudUploads');
const volcengineAssetsRouter = require('./routes/volcengineAssets');
const parseHubRouter = require('./routes/parseHub');
const director3dV2Router = require('./routes/director3dV2');
const directorProjectsRouter = require('./routes/directorProjects');
const historyRouter = require('./routes/history');
const mcpRouter = require('./routes/mcp');
const scriptRouter = require('./routes/script');
const { createAgentSkillRouter } = require('./routes/agentSkills');
const { registerLocalExtensions } = require('./extensions/localExtensions');

app.use('/api/canvas', canvasRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/proxy', proxyRouter);
app.use('/api/proxy/external', externalProvidersRouter);
app.use('/api/files', filesRouter);
app.use('/api/image', imageOpsRouter);
app.use('/api/resources', resourcesRouter);
app.use('/api/themes', themesRouter);
app.use('/api/eagle', eagleRouter);
app.use('/api/figma', figmaRouter);
app.use('/api/ai-watermark', aiWatermarkRouter);
app.use('/api/cloud-uploads', cloudUploadsRouter);
app.use('/api/volcengine-assets', volcengineAssetsRouter);
app.use('/api/parsehub', parseHubRouter);
app.use('/api/director3d-v2', director3dV2Router);
app.use('/api/director-projects', directorProjectsRouter);
app.use('/api/history', historyRouter);
app.use('/api/mcp', mcpRouter);
app.use('/api/script', scriptRouter);
app.use('/api/agent-skills', createAgentSkillRouter(config.DATA_DIR));
registerLocalExtensions(app, { config, express, logger: console });

// ========== frontend static ==========
// Keep the built UI available on the backend port in local development too.
// Vite still serves the live development UI on its own port when it is running.
if (config.FRONTEND_DIST && fs.existsSync(config.FRONTEND_DIST)) {
  app.use(express.static(config.FRONTEND_DIST, {
    etag: false,
    lastModified: false,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return;
      }
      if (/\.(js|css)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    },
  }));
  app.use('/assets', (_req, res) => res.set('Cache-Control', 'no-store').status(404).end());
  app.get(/^\/(?!api\/|files\/|input\/|output\/|assets\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.sendFile(path.join(config.FRONTEND_DIST, 'index.html'));
  });
} else {
  // 没有 dist/ 时上面整块都不会注册，表现是**每个页面都 404**，日志里一个字都没有 ——
  // 排查时会误以为服务没起来。真实踩过：启动脚本把 dist 挪走重建、重建中途失败，
  // 后端就在没有 dist 的情况下起来了。这里明确喊一声，别让人对着 404 猜。
  console.warn('[frontend] dist 目录不存在，静态页面不会托管（每个页面都会 404）');
  console.warn(`[frontend] 期望路径: ${config.FRONTEND_DIST}`);
  console.warn('[frontend] 先跑一次 scripts/run-canvas.ps1 重建前端，或直接用 11422 的 vite dev');
}

// ========== start ==========
const PORT = config.PORT;
const HOST = config.HOST;

app.listen(PORT, HOST, () => {
  console.log('==================================================');
  console.log('T8-penguin-canvas backend');
  console.log('==================================================');
  console.log("Server started: http://" + HOST + ":" + PORT);
  console.log("  env: " + config.NODE_ENV);
  console.log("  data: " + config.DATA_DIR);
  console.log("  output: " + config.OUTPUT_DIR);
  console.log('  Press Ctrl+C to stop...');
  console.log('--------------------------------------------------');
  startFigmaBridgeOnAppStart(console);
});
