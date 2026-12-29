// SPDX-License-Identifier: AGPL-3.0-only
// Secure context-isolated preload bridge for FluidForge Desktop.

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fluidforgeDesktop', {
  isDesktop: true,
  openFile: () => ipcRenderer.invoke('dialog:openFile'),
  saveFile: (defaultName, bytes) => ipcRenderer.invoke('dialog:saveFile', { defaultName, bytes }),
  onMenuAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('menu-action', listener);
    return () => ipcRenderer.removeListener('menu-action', listener);
  },
});
