/**
 * Preload bridge: the only surface the page can call. Everything is a narrow,
 * typed call into the main process — no Node objects reach the renderer.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('viewer', {
  initialFile: () => ipcRenderer.invoke('app:initial-file'),
  openDialog: () => ipcRenderer.invoke('dialog:open'),
  readFile: filePath => ipcRenderer.invoke('file:read', filePath),
  recent: () => ipcRenderer.invoke('recent:list'),
  clearRecent: () => ipcRenderer.invoke('recent:clear'),
  openExternal: url => ipcRenderer.invoke('shell:external', url),
  openPath: target => ipcRenderer.invoke('shell:open-path', target),
  setTitle: title => ipcRenderer.invoke('window:title', title),
  setZoom: factor => ipcRenderer.invoke('window:zoom', factor),
  setWindowTheme: state => ipcRenderer.invoke('window:theme', state),
  appInfo: () => ipcRenderer.invoke('app:info'),
  find: (text, options) => ipcRenderer.invoke('find:start', text, options),
  stopFind: () => ipcRenderer.invoke('find:stop'),
  pathForFile: file => webUtils.getPathForFile(file),
  onOpenFile: listener => ipcRenderer.on('open-file', (_event, filePath) => listener(filePath)),
  onFileChanged: listener => ipcRenderer.on('file-changed', (_event, filePath) => listener(filePath)),
  onFindResult: listener => ipcRenderer.on('find-result', (_event, result) => listener(result)),
})
