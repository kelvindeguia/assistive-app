const { app, BrowserWindow, dialog, ipcMain, nativeImage, screen, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const isWindows = process.platform === 'win32';
const defaults = {
  theme: 'dark',
  accent: '#84e9bd',
  opacity: 100,
  hoverOpacity: true,
  hoverSpeed: 'normal',
  wheelSize: 416,
  material: 'glass',
};
const wheelMargin = 12;
const managementSize = { width: 428, height: 520 };
const icons = new Map();
const busy = new Set();
let panel;
let configPath;
let config;
let installedPromise;
let catalog = new Map();

function executablePath(file) {
  if (!isWindows || typeof file !== 'string' || !path.isAbsolute(file) || file.startsWith('\\\\.\\')) {
    throw new Error('Select a Windows executable or shortcut.');
  }
  const extension = path.extname(file).toLowerCase();
  let target = file;
  if (extension === '.lnk') {
    target = shell.readShortcutLink(file).target;
  } else if (extension !== '.exe') {
    throw new Error('Choose an .exe or .lnk file.');
  }
  if (path.extname(target).toLowerCase() !== '.exe' || !path.isAbsolute(target)) {
    throw new Error('This shortcut does not point to a desktop executable.');
  }
  const resolved = fs.realpathSync.native(target);
  if (!fs.statSync(resolved).isFile()) {
    throw new Error('The executable file could not be found.');
  }
  return resolved;
}

function makeEntry(file, label, id = randomUUID()) {
  let target;
  try {
    target = executablePath(file);
  } catch (error) {
    if (error.code) {
      throw new Error('The executable or shortcut could not be read.');
    }
    throw error;
  }
  const name = typeof label === 'string' ? label.trim() : '';
  if (name.length > 60) throw new Error('Use a name of up to 60 characters.');
  return { id, name: name || path.basename(file, path.extname(file)), file, target };
}

function seedEntries() {
  if (!isWindows) return [];
  const windows = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    [path.join(windows, 'explorer.exe'), 'File Explorer'],
    ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((directory) =>
      [path.join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), 'Microsoft Edge']),
  ];
  const entries = new Map();
  for (const [file, name] of candidates) {
    try {
      const entry = makeEntry(file, name);
      entries.set(entry.target.toLowerCase(), entry);
    } catch {
      // A default app can be missing on this Windows installation.
    }
  }
  return [...entries.values()];
}

function normalizePreferences(candidate = {}) {
  return {
    theme: ['dark', 'light'].includes(candidate.theme) ? candidate.theme : defaults.theme,
    accent: /^#[0-9a-f]{6}$/i.test(candidate.accent) ? candidate.accent : defaults.accent,
    opacity: Number.isFinite(candidate.opacity)
      ? Math.round(Math.min(100, Math.max(20, candidate.opacity)))
      : defaults.opacity,
    hoverOpacity: typeof candidate.hoverOpacity === 'boolean' ? candidate.hoverOpacity : defaults.hoverOpacity,
    hoverSpeed: ['fast', 'normal', 'slow'].includes(candidate.hoverSpeed) ? candidate.hoverSpeed : defaults.hoverSpeed,
    wheelSize: Number.isFinite(candidate.wheelSize)
      ? Math.round(Math.min(560, Math.max(320, candidate.wheelSize)))
      : defaults.wheelSize,
    material: ['glass', 'normal'].includes(candidate.material) ? candidate.material : defaults.material,
  };
}

function resizePanel(wheel) {
  const bounds = panel.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const diameter = config.settings.wheelSize + wheelMargin;
  const width = Math.min(wheel ? diameter : managementSize.width, area.width);
  const height = Math.min(wheel ? diameter : managementSize.height, area.height);
  const x = Math.max(area.x, Math.min(Math.round(bounds.x + (bounds.width - width) / 2), area.x + area.width - width));
  const y = Math.max(area.y, Math.min(Math.round(bounds.y + (bounds.height - height) / 2), area.y + area.height - height));
  panel.setBounds({ x, y, width, height });
}

function validatedIcon(value) {
  if (typeof value !== 'string' || value.length > 64 * 1024 || !/^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i.test(value)) {
    throw new Error('Choose a supported image for the app icon.');
  }
  const image = nativeImage.createFromDataURL(value);
  const { width, height } = image.getSize();
  if (width !== 96 || height !== 96) throw new Error('The custom app icon could not be read.');
  return value;
}

function save(next) {
  const temp = configPath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(temp, configPath);
  config = next;
}

function loadConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!Array.isArray(data.entries)) throw new Error('Invalid saved app list');
    return { entries: data.entries, settings: normalizePreferences(data.settings) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    save({ entries: seedEntries(), settings: { ...defaults } });
    return config;
  }
}

function helperPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'window-helper.exe')
    : path.join(__dirname, '..', 'build', 'window-helper.exe');
}

async function windowCommand(...args) {
  try {
    const { stdout } = await exec(helperPath(), args, { windowsHide: true, timeout: 6000 });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(error.stderr?.trim() || 'Windows app controls were unavailable.');
  }
}

function appIcon(entry) {
  if (!icons.has(entry.target)) {
    icons.set(entry.target, (async () => {
      if (isWindows) {
        const image = await windowCommand('icon', entry.target).catch(() => '');
        if (image) return image;
      }
      if (entry.appId) return '';
      for (const file of new Set([entry.target, entry.file])) {
        try {
          const icon = await app.getFileIcon(file, { size: 'normal' });
          if (!icon.isEmpty()) return icon.toDataURL();
        } catch {
          // An app may have been moved or uninstalled.
        }
      }
      return '';
    })());
  }
  return icons.get(entry.target);
}

async function withIcon(entry) {
  const defaultIcon = await appIcon(entry);
  return { ...entry, defaultIcon, icon: entry.customIcon || defaultIcon };
}

async function getState() {
  const snapshot = config;
  return {
    settings: snapshot.settings,
    entries: await Promise.all(snapshot.entries.map(withIcon)),
  };
}

function checkDuplicate(entry) {
  if (config.entries.some((saved) => saved.id !== entry.id && saved.target.toLowerCase() === entry.target.toLowerCase())) {
    throw new Error('This app is already in Quick Apps.');
  }
}

async function listShortcuts(directory) {
  let children;
  try {
    children = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = await Promise.all(children.map(async (child) => {
    const file = path.join(directory, child.name);
    if (child.isDirectory()) return listShortcuts(file);
    return child.isFile() && path.extname(file).toLowerCase() === '.lnk' ? [file] : [];
  }));
  return files.flat();
}

async function registeredStartApps() {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -InputObject @(Get-StartApps | Select-Object Name, AppID) -Compress";
  const { stdout } = await exec(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script,
  ], { windowsHide: true, timeout: 10000 });
  const apps = JSON.parse(stdout);
  return Array.isArray(apps) ? apps : [];
}

async function installedApps() {
  if (!isWindows) return [];
  const roots = [process.env.APPDATA, process.env.ProgramData].filter(Boolean);
  const [registered, ...groups] = await Promise.all([
    registeredStartApps().catch(() => []),
    ...roots.map((root) => listShortcuts(path.join(root, 'Microsoft', 'Windows', 'Start Menu', 'Programs'))),
  ]);
  const shortcuts = new Map();
  for (const file of groups.flat()) {
    try {
      const entry = makeEntry(file);
      if (!shortcuts.has(entry.name.toLowerCase())) shortcuts.set(entry.name.toLowerCase(), entry);
    } catch {
      // Registered apps may have a shortcut without a desktop executable.
    }
  }

  const result = new Map();
  function add(entry) {
    const identity = entry.target.toLowerCase();
    if (result.has(identity)) return;
    result.set(identity, entry);
  }

  for (const { Name: name, AppID: appId } of registered) {
    if (typeof name !== 'string' || !name || typeof appId !== 'string' || !appId || appId.includes('\0')) continue;
    let shortcut = shortcuts.get(name.toLowerCase());
    if (path.isAbsolute(appId)) {
      try {
        shortcut ??= makeEntry(appId, name.slice(0, 60));
      } catch {
        continue;
      }
    }
    if (shortcut && !appId.includes('!')) {
      add(shortcut);
    } else {
      add({ name, appId, target: 'app:' + appId });
    }
  }
  if (!result.size) {
    for (const shortcut of shortcuts.values()) add(shortcut);
  }
  catalog = result;
  return [...catalog.values()].sort((first, second) => first.name.localeCompare(second.name));
}

function makeRegisteredEntry(appId, name, existing) {
  const entry = catalog.get(('app:' + appId).toLowerCase());
  if (!entry && existing?.appId !== appId) throw new Error('Choose this app again from the Start menu list.');
  if (typeof name !== 'string' || name.trim().length > 60) throw new Error('Use a name of up to 60 characters.');
  return {
    id: existing?.id || randomUUID(),
    name: name.trim() || entry?.name || existing.name,
    appId: entry?.appId || existing.appId,
    target: entry?.target || existing.target,
  };
}

function registerHandlers() {
  function handle(channel, callback) {
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== panel.webContents || event.senderFrame !== panel.webContents.mainFrame) {
        throw new Error('This request is not available outside Quick Apps.');
      }
      return callback(...args);
    });
  }
  handle('apps:state', getState);
  handle('apps:running', async () => isWindows ? windowCommand('list') : []);
  handle('apps:installed', () => {
    installedPromise ??= installedApps().finally(() => { installedPromise = undefined; });
    return installedPromise;
  });
  handle('apps:preview', async (target) => {
    const entry = typeof target === 'string' && catalog.get(target.toLowerCase());
    if (!entry) throw new Error('Choose this app again from the Start menu list.');
    return withIcon(entry);
  });
  handle('apps:browse', async () => {
    const result = await dialog.showOpenDialog(panel, {
      title: 'Choose a Windows app',
      properties: ['openFile', 'dontAddToRecent'],
      filters: [{ name: 'Windows apps and shortcuts', extensions: ['exe', 'lnk'] }],
    });
    return result.canceled ? null : withIcon(makeEntry(result.filePaths[0]));
  });
  handle('apps:save', async ({ id, name, file, appId, customIcon }) => {
    const existing = config.entries.find((entry) => entry.id === id);
    if (id && !existing) throw new Error('This app has already been removed.');
    const entry = typeof appId === 'string'
      ? makeRegisteredEntry(appId, name, existing)
      : makeEntry(file, name, existing?.id);
    checkDuplicate(entry);
    if (customIcon === undefined && existing?.customIcon) {
      entry.customIcon = existing.customIcon;
    } else if (customIcon != null) {
      entry.customIcon = validatedIcon(customIcon);
    }
    const entries = [...config.entries];
    if (existing) {
      entries[entries.indexOf(existing)] = entry;
    } else {
      entries.push(entry);
    }
    save({ ...config, entries });
    return getState();
  });
  handle('apps:remove', (id) => {
    save({ ...config, entries: config.entries.filter((entry) => entry.id !== id) });
    return getState();
  });
  handle('apps:action', async (id, action) => {
    if (!isWindows) throw new Error('Opening and switching apps requires Windows.');
    const entry = config.entries.find((saved) => saved.id === id);
    if (!entry) throw new Error('This app has been removed.');
    if (busy.has(id)) return;
    busy.add(id);
    try {
      if (action === 'close') {
        return await windowCommand('close', entry.target) ? 'close-requested' : 'already-closed';
      }
      if (action !== 'open') throw new Error('Unknown action.');
      if (await windowCommand('focus', entry.target)) return 'focused';
      if (entry.appId) {
        await windowCommand('launch', entry.appId);
        return 'opened';
      }
      const currentTarget = executablePath(entry.file);
      if (currentTarget.toLowerCase() !== entry.target.toLowerCase()) {
        throw new Error('This shortcut has changed. Review and save it in Properties.');
      }
      const error = await shell.openPath(entry.file);
      if (error) throw new Error(error);
      return 'opened';
    } finally {
      busy.delete(id);
    }
  });
  handle('panel:appearance', (candidate) => {
    const settings = normalizePreferences(candidate);
    save({ ...config, settings });
    return settings;
  });
  handle('panel:mode', (wheel) => resizePanel(wheel === true));
  handle('panel:minimize', () => panel.minimize());
  handle('panel:close', () => panel.close());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!panel || panel.isDestroyed()) return;
    if (panel.isMinimized()) panel.restore();
    panel.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.quickapps.assistant');
    configPath = path.join(app.getPath('userData'), 'quick-apps.json');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    config = loadConfig();
    panel = new BrowserWindow({
      width: config.settings.wheelSize + wheelMargin,
      height: config.settings.wheelSize + wheelMargin,
      resizable: false,
      maximizable: false,
      transparent: true,
      hasShadow: false,
      frame: false,
      alwaysOnTop: true,
      autoHideMenuBar: true,
      backgroundColor: '#00000000',
      show: false,
      title: 'Quick Apps',
      icon: path.join(__dirname, '..', 'build', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
      },
    });
    registerHandlers();
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.webContents.on('will-navigate', (event) => event.preventDefault());
    panel.once('ready-to-show', () => panel.show());
    return panel.loadFile(path.join(__dirname, 'index.html'));
  }).catch((error) => {
    dialog.showErrorBox('Quick Apps could not start', error.message);
    app.quit();
  });

  app.on('window-all-closed', () => app.quit());
}
