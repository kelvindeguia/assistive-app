const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quickApps', {
  getState: () => ipcRenderer.invoke('apps:state'),
  getRunning: () => ipcRenderer.invoke('apps:running'),
  getInstalled: () => ipcRenderer.invoke('apps:installed'),
  previewApp: (target) => ipcRenderer.invoke('apps:preview', target),
  browse: () => ipcRenderer.invoke('apps:browse'),
  saveApp: (entry) => ipcRenderer.invoke('apps:save', entry),
  removeApp: (id) => ipcRenderer.invoke('apps:remove', id),
  appAction: (id, action) => ipcRenderer.invoke('apps:action', id, action),
  quickAction: (action) => ipcRenderer.invoke('panel:quick-action', action),
  saveAppearance: (settings) => ipcRenderer.invoke('panel:appearance', settings),
  isPointerInWheel: () => ipcRenderer.invoke('panel:pointer-in-wheel'),
  setCompactMode: (compact) => ipcRenderer.invoke('panel:compact', compact),
  setWheelMode: (wheel) => ipcRenderer.invoke('panel:mode', wheel),
  minimize: () => ipcRenderer.invoke('panel:minimize'),
  close: () => ipcRenderer.invoke('panel:close'),
});
