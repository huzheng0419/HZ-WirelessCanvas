// preload.cjs — 暴露最小信息给 BrowserWindow 渲染进程
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('t8pc', {
  getInfo: () => ipcRenderer.invoke('t8pc:get-info'),
  openExternal: (url) => ipcRenderer.invoke('t8pc:open-external', url),
  clipboard: {
    readImage: () => ipcRenderer.invoke('t8pc:clipboard:read-image'),
  },
  license: {
    getStatus: () => ipcRenderer.invoke('t8pc:license:status'),
    activate: (token) => ipcRenderer.invoke('t8pc:license:activate', token),
    deactivate: () => ipcRenderer.invoke('t8pc:license:deactivate'),
    copyMachineCode: () => ipcRenderer.invoke('t8pc:license:copy-machine-code'),
  },
  parseAuth: {
    login: (profileId) => ipcRenderer.invoke('t8pc:parse-auth:login', profileId),
    getCookie: (profileId) => ipcRenderer.invoke('t8pc:parse-auth:get-cookie', profileId),
    listSaved: (profileId) => ipcRenderer.invoke('t8pc:parse-auth:list-saved', profileId),
    save: (profileId, cookieText, meta) => ipcRenderer.invoke('t8pc:parse-auth:save', profileId, cookieText, meta),
    load: (profileId) => ipcRenderer.invoke('t8pc:parse-auth:load', profileId),
    clear: (profileId) => ipcRenderer.invoke('t8pc:parse-auth:clear', profileId),
  },
  updater: {
    getStatus: () => ipcRenderer.invoke('t8pc:updater:status'),
    check: () => ipcRenderer.invoke('t8pc:updater:check'),
    download: () => ipcRenderer.invoke('t8pc:updater:download'),
    install: () => ipcRenderer.invoke('t8pc:updater:install'),
    onStatus: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('t8pc:updater-status', listener);
      return () => ipcRenderer.removeListener('t8pc:updater-status', listener);
    },
  },
  directorStageV4: {
    open: (payload) => ipcRenderer.invoke('t8pc:director-stage-v4:open', payload),
    getContext: () => ipcRenderer.invoke('t8pc:director-stage-v4:context'),
    patch: (payload) => ipcRenderer.invoke('t8pc:director-stage-v4:patch', payload),
    transcode: (payload) => ipcRenderer.invoke('t8pc:director-stage-v4:transcode', payload),
    onContext: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('t8pc:director-stage-v4:context', listener);
      return () => ipcRenderer.removeListener('t8pc:director-stage-v4:context', listener);
    },
    onPatch: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('t8pc:director-stage-v4:patch', listener);
      return () => ipcRenderer.removeListener('t8pc:director-stage-v4:patch', listener);
    },
    onClosed: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('t8pc:director-stage-v4:closed', listener);
      return () => ipcRenderer.removeListener('t8pc:director-stage-v4:closed', listener);
    },
  },
});
