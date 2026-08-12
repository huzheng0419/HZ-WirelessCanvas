const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { startFigmaBridgeOnAppStart } = require('./utils/figmaBridge');

const app = express();

// ========== middleware ==========
const LOCAL_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
app.use(cors({
  origin(origin, cb) {
    cb(null, !origin || LOCAL_ORIGIN_RE.test(origin));
  },
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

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
app.use('/files/output', express.static(config.OUTPUT_DIR));
app.use('/files/input', express.static(config.INPUT_DIR));
app.use('/files/thumbnails', express.static(config.THUMBNAILS_DIR));
app.use('/asset-files/director3d-v2/user', express.static(path.join(config.DATA_DIR, 'director3d-v2', 'user')));
app.use('/output', express.static(config.OUTPUT_DIR));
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
const historyRouter = require('./routes/history');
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
app.use('/api/history', historyRouter);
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
  app.get(/^\/(?!api\/|files\/|input\/|output\/|assets\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.sendFile(path.join(config.FRONTEND_DIST, 'index.html'));
  });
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
