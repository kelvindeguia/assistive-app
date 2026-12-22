const { app, BrowserWindow, dialog, ipcMain, nativeImage, screen, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

const exec = promisify(execFile);
const isWindows = process.platform === 'win32';
const defaults = {
  theme: 'dark',
  accent: '#84e9bd',
  opacity: 100,
  hoverOpacity: true,
  hoverSpeed: 'normal',
  wheelSize: 416,
  layout: 'circle',
  collapseOnIdle: true,
  ballPosition: 'floating',
  material: 'glass',
};
const wheelMargin = 12;
const compactSize = 68;
const dockMargin = 12;
const managementSize = { width: 428, height: 520 };
const icons = new Map();
const busy = new Set();
const systemActions = new Set([
  'screenshot', 'record', 'lock', 'volume-up', 'volume-down', 'mute', 'play-pause', 'next-track',
]);
let capturePending = false;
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

function websiteURL(value) {
  let parsed;
  try {
    const address = value.trim();
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : 'https://' + address);
  } catch {
    throw new Error('Enter a valid website address.');
  }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.href.length > 2048) {
    throw new Error('Enter an HTTP or HTTPS website address without sign-in details.');
  }
  return parsed;
}

function makeWebsiteEntry(value, label, id = randomUUID()) {
  const address = websiteURL(value);
  const name = typeof label === 'string' ? label.trim() : '';
  if (name.length > 60) throw new Error('Use a name of up to 60 characters.');
  return { id, name: name || address.hostname.slice(0, 60), url: address.href, target: 'website:' + address.href };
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
    layout: ['circle', 'square', 'flower'].includes(candidate.layout) ? candidate.layout : defaults.layout,
    collapseOnIdle: typeof candidate.collapseOnIdle === 'boolean' ? candidate.collapseOnIdle : defaults.collapseOnIdle,
    ballPosition: candidate.ballPosition === 'lower-left' ? 'lower-left' : defaults.ballPosition,
  };
}

function isDocked() {
  return config.settings.collapseOnIdle && config.settings.ballPosition === 'lower-left';
}

function isPointerInWheel() {
  if (panel.isMinimized()) return false;
  const bounds = panel.getBounds();
  const cursor = screen.getCursorScreenPoint();
  const x = cursor.x - bounds.x;
  const y = cursor.y - bounds.y;
  if (isDocked() || config.settings.layout === 'square') {
    // Docked launchers include the path from the ball to the wheel.
    return x >= 0 && x < bounds.width && y >= 0 && y < bounds.height;
  }
  const radius = (Math.min(bounds.width, bounds.height) - wheelMargin) / 2;
  return Math.hypot(x - bounds.width / 2, y - bounds.height / 2) <= radius;
}

function resizePanel(mode) {
  const bounds = panel.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const diameter = config.settings.wheelSize + wheelMargin;
  const size = mode === 'panel' ? managementSize : {
    width: mode === 'compact' ? compactSize : diameter,
    height: mode === 'compact' ? compactSize : diameter,
  };
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  if (isDocked() && mode !== 'panel') {
    const x = area.x + Math.min(dockMargin, area.width - width);
    const y = area.y + Math.max(0, area.height - height - dockMargin);
    panel.setBounds({ x, y, width, height });
    return;
  }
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
  const defaultIcon = entry.url ? '' : await appIcon(entry);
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
  const duplicate = config.entries.some((saved) => saved.id !== entry.id &&
    (entry.url ? saved.url === entry.url : !saved.url && saved.target.toLowerCase() === entry.target.toLowerCase()));
  if (duplicate) throw new Error(entry.url ? 'This website is already in Quick Apps.' : 'This app is already in Quick Apps.');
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

async function quickAction(action) {
  if (!systemActions.has(action)) throw new Error('Unknown quick action.');
  if (!isWindows) throw new Error('Quick actions are available on Windows.');
  if (action !== 'record' && action !== 'screenshot') {
    await windowCommand('quick-action', action);
    return;
  }
  if (capturePending) return;
  capturePending = true;
  try {
    panel.minimize();
    // Let Windows remove the wheel from the desktop before opening the capture overlay.
    await delay(200);
    const windowsBuild = Number(process.getSystemVersion().split('.')[2]);
    const shortcut = action === 'record' && windowsBuild < 22000 ? 'game-bar' : action;
    await windowCommand('quick-action', shortcut);
  } catch (error) {
    if (!panel.isDestroyed()) panel.restore();
    throw error;
  } finally {
    capturePending = false;
  }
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
  handle('apps:save', async ({ id, name, file, appId, url, customIcon }) => {
    const existing = config.entries.find((entry) => entry.id === id);
    if (id && !existing) throw new Error('This app has already been removed.');
    let entry;
    if (url !== undefined) {
      entry = makeWebsiteEntry(url, name, existing?.id);
    } else if (typeof appId === 'string') {
      entry = makeRegisteredEntry(appId, name, existing);
    } else {
      entry = makeEntry(file, name, existing?.id);
    }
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
    const entry = config.entries.find((saved) => saved.id === id);
    if (!entry) throw new Error('This item has been removed.');
    if (entry.url) {
      if (action !== 'open') throw new Error('Use your browser to close a website tab.');
      await shell.openExternal(websiteURL(entry.url).href);
      return 'opened-website';
    }
    if (!isWindows) throw new Error('Opening and switching apps requires Windows.');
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
  handle('panel:quick-action', quickAction);
  handle('panel:appearance', (candidate) => {
    const settings = normalizePreferences(candidate);
    save({ ...config, settings });
    return settings;
  });
  handle('panel:mode', (wheel) => resizePanel(wheel === true ? 'wheel' : 'panel'));
  handle('panel:pointer-in-wheel', isPointerInWheel);
  handle('panel:compact', (compact) => {
    if (compact === true && (!config.settings.collapseOnIdle || panel.isMinimized() || isPointerInWheel())) return false;
    resizePanel(compact === true ? 'compact' : 'wheel');
    return true;
  });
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
    if (isDocked()) resizePanel('wheel');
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
