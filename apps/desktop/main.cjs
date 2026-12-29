// SPDX-License-Identifier: AGPL-3.0-only
// Electron desktop shell for FluidForge (built in CI for Linux, Windows, macOS).

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'FluidForge — Multi-Domain CAD & Simulator',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const rendererIndex = path.join(__dirname, 'renderer', 'index.html');
  const devDistIndex = path.join(__dirname, '..', '..', 'packages', 'ui', 'dist', 'index.html');
  const entry = fs.existsSync(rendererIndex) ? rendererIndex : devDistIndex;

  if (process.env.FLUIDFORGE_DEV_URL) {
    mainWindow.loadURL(process.env.FLUIDFORGE_DEV_URL);
  } else {
    mainWindow.loadFile(entry);
  }

  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New Project', accelerator: 'CmdOrCtrl+N', click: () => mainWindow?.webContents.send('menu-action', 'new') },
        { label: 'Open Project / .circ...', accelerator: 'CmdOrCtrl+O', click: () => mainWindow?.webContents.send('menu-action', 'open') },
        { label: 'Save Project...', accelerator: 'CmdOrCtrl+S', click: () => mainWindow?.webContents.send('menu-action', 'save') },
        { type: 'separator' },
        { label: 'Export SVG...', click: () => mainWindow?.webContents.send('menu-action', 'export-svg') },
        { label: 'Export PDF...', click: () => mainWindow?.webContents.send('menu-action', 'export-pdf') },
        { label: 'Export DXF...', click: () => mainWindow?.webContents.send('menu-action', 'export-dxf') },
        { label: 'Export FluidSIM .circ...', click: () => mainWindow?.webContents.send('menu-action', 'export-circ') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => mainWindow?.webContents.send('menu-action', 'undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', click: () => mainWindow?.webContents.send('menu-action', 'redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { label: 'Delete', accelerator: 'Delete', click: () => mainWindow?.webContents.send('menu-action', 'delete') },
      ],
    },
    {
      label: 'Simulation',
      submenu: [
        { label: 'Start / Resume', accelerator: 'F9', click: () => mainWindow?.webContents.send('menu-action', 'sim-play') },
        { label: 'Pause', accelerator: 'F8', click: () => mainWindow?.webContents.send('menu-action', 'sim-pause') },
        { label: 'Stop & Reset', accelerator: 'F5', click: () => mainWindow?.webContents.send('menu-action', 'sim-stop') },
        { label: 'Single Step', accelerator: 'F10', click: () => mainWindow?.webContents.send('menu-action', 'sim-step') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom Fit', accelerator: 'CmdOrCtrl+0', click: () => mainWindow?.webContents.send('menu-action', 'zoom-fit') },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About FluidForge',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About FluidForge',
              message: 'FluidForge v1.0.0',
              detail: 'Free and open-source multi-domain CAD & engineering simulator.\nLicensed under GNU AGPL-3.0-only.',
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('dialog:openFile', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'FluidForge & Circuit Files', extensions: ['ffprj', 'json', 'circ', 'fsprj', 'dxf'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const data = fs.readFileSync(filePath);
  return { name: path.basename(filePath), bytes: Array.from(data) };
});

ipcMain.handle('dialog:saveFile', async (_event, payload) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: payload.defaultName || 'project.ffprj',
  });
  if (result.canceled || !result.filePath) return false;
  fs.writeFileSync(result.filePath, Buffer.from(payload.bytes));
  return true;
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
