import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
const appVersion = String(packageJson.version || '0.0.0');

const LOCAL_EXTENSIONS_MODULE = 'virtual:t8-local-extensions';
const LOCAL_EXTENSIONS_ENTRY = path.resolve(__dirname, 'local-private', 'extensions', 'frontend', 'index.tsx');
const EMPTY_EXTENSIONS_ENTRY = path.resolve(__dirname, 'src', 'extensions', 'emptyLocalExtensions.tsx');

function localExtensionsPlugin() {
  return {
    name: 't8-local-extensions',
    resolveId(id: string) {
      if (id !== LOCAL_EXTENSIONS_MODULE) return null;
      const disabled = process.env.T8_ENABLE_LOCAL_PRIVATE === '0'
        || process.env.T8_DISABLE_LOCAL_EXTENSIONS === '1';
      return !disabled && fs.existsSync(LOCAL_EXTENSIONS_ENTRY)
        ? LOCAL_EXTENSIONS_ENTRY
        : EMPTY_EXTENSIONS_ENTRY;
    },
  };
}

// Vite development server: frontend 11422, backend 18766.
export default defineConfig({
  plugins: [react(), localExtensionsPlugin()],
  cacheDir: 'tmp/vite-cache',
  assetsInclude: ['**/*.mid'],
  optimizeDeps: {
    include: [
      '@xyflow/react',
      'lucide-react',
      'react',
      'react-dom',
      'react-dom/client',
      'zustand',
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 11422,
    strictPort: true,
    host: '0.0.0.0',
    // 避免 vite 监听临时目录导致 EBUSY 崩溃（见 vite-dev.err.log）：
    // 编辑器/工具在做“原子写入”时，会在源码旁生成 *.tmpdir 临时目录并加锁，vite 监听这些
    // 临时文件会抛 `Error: EBUSY: resource busy or locked, watch '...\*.tmpdir\...'`。
    // 这里屏蔽所有 *.tmpdir 及后端任务临时目录，只监听真实源码；修改源码时 vite 不受影响。
    watch: {
      ignored: [
        '**/*.tmpdir/**',
        '**/*.tmp',
        '**/backend/**/*.tmpdir/**',
        '**/backend/**/.tmpdir/**',
        '**/backend/**/tmp/**',
        '**/backend/**/node_modules/**',
        '**/tmp/**',
        '**/dist/**',
        '**/dist_electron/**',
        '**/node_modules/**',
      ],
    },
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/components/Canvas.tsx',
        './src/components/nodes/ImageNode.tsx',
        './src/components/nodes/UploadNode.tsx',
        './src/components/nodes/OutputNode.tsx',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18766',
        changeOrigin: true,
        xfwd: true,
      },
      '/files': {
        target: 'http://127.0.0.1:18766',
        changeOrigin: true,
      },
      '/output': {
        target: 'http://127.0.0.1:18766',
        changeOrigin: true,
      },
      '/input': {
        target: 'http://127.0.0.1:18766',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three') || id.includes('node_modules/@react-three')) {
            return 'three-vendor';
          }
          if (id.includes('node_modules/@xyflow')) {
            return 'xyflow';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons';
          }
        },
      },
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_NAME__: JSON.stringify('HZ Wireless Canvas'),
  },
});
