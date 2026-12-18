'use strict';

const api = window.quickApps;
const byId = (id) => document.getElementById(id);
const list = byId('app-list');
const search = byId('search');
const menu = byId('app-menu');
const editor = byId('editor');
const installed = byId('installed');
const file = byId('file');
const appName = byId('name');
const notice = byId('notice');
const closeItem = menu.querySelector('[data-action="close"]');

let entries = [];
let settings;
let runningPaths = null;
let refreshing = false;
let menuEntry;
let menuTrigger;
let editEntry;
let editorToken = 0;
let appearanceVersion = 0;
let noticeTimer;

function message(error) {
  return (error?.message || String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function showNotice(text) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4400);
}

function isOpen(entry) {
  return runningPaths?.has(entry.target.toLowerCase()) ?? false;
}

function paintStatus() {
  for (const row of list.children) {
    const open = runningPaths?.has(row.dataset.target) ?? false;
    const text = row.querySelector('.app-state');
    text.textContent = runningPaths === null ? 'Status unavailable' : open ? 'Open' : 'Closed';
    text.classList.toggle('is-open', open);
  }
  if (menuEntry) updateMenu();
}

function renderApps() {
  const query = search.value.trim().toLowerCase();
  const visible = entries.filter((entry) => entry.name.toLowerCase().includes(query));
  byId('app-count').textContent = entries.length === 1 ? '1 saved app' : entries.length + ' saved apps';
  list.replaceChildren();
  for (const entry of visible) {
    const row = byId('app-template').content.firstElementChild.cloneNode(true);
    const launch = row.querySelector('.app-launch');
    const more = row.querySelector('.app-more');
    const icon = row.querySelector('.app-icon');
    row.dataset.target = entry.target.toLowerCase();
    row.querySelector('.app-name').textContent = entry.name;
    launch.title = entry.name;
    launch.addEventListener('click', () => runAction(entry, 'open'));
    more.setAttribute('aria-label', entry.name + ' actions');
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', () => {
      if (menuEntry?.id === entry.id) {
        hideMenu(true);
        return;
      }
      const bounds = more.getBoundingClientRect();
      showMenu(entry, more, bounds.right, bounds.bottom + 4, true);
    });
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      showMenu(entry, more, event.clientX, event.clientY);
    });

    if (entry.icon) {
      const image = new Image();
      image.src = entry.icon;
      image.alt = '';
      icon.append(image);
    } else {
      icon.textContent = entry.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
      icon.setAttribute('aria-hidden', 'true');
    }
    list.append(row);
  }
  const filtered = query && entries.length > 0;
  byId('empty').hidden = visible.length > 0;
  byId('empty-title').textContent = filtered ? 'No matching apps' : 'Add your first app';
  byId('empty-description').textContent = filtered
    ? 'Try a different app name.'
    : 'Pick an installed app or browse for an executable.';
  paintStatus();
}

async function refreshRunning() {
  if (refreshing) return;
  refreshing = true;
  try {
    const paths = await api.getRunning();
    runningPaths = new Set(paths.map((target) => target.toLowerCase()));
  } catch {
    runningPaths = null;
  } finally {
    refreshing = false;
    paintStatus();
  }
}

async function runAction(entry, action) {
  try {
    const result = await api.appAction(entry.id, action);
    if (result === 'opened') showNotice('Opening ' + entry.name + '…');
    if (result === 'close-requested') showNotice('Close requested for ' + entry.name + '.');
    if (result === 'already-closed') showNotice(entry.name + ' has no open window.');
  } catch (error) {
    showNotice(message(error));
  } finally {
    await refreshRunning();
    setTimeout(refreshRunning, 1100);
  }
}

function updateMenu() {
  const open = isOpen(menuEntry);
  byId('open-label').textContent = open ? 'Switch to opened app' : 'Open app';
  closeItem.disabled = !open && runningPaths !== null;
}

function showMenu(entry, trigger, x, y, alignRight = false) {
  hideMenu();
  menuEntry = entry;
  menuTrigger = trigger;
  menuTrigger.setAttribute('aria-expanded', 'true');
  updateMenu();
  menu.hidden = false;
  const left = alignRight ? x - menu.offsetWidth : x;
  menu.style.left = Math.max(5, Math.min(left, innerWidth - menu.offsetWidth - 5)) + 'px';
  const top = y + menu.offsetHeight > innerHeight - 5 ? y - menu.offsetHeight - 6 : y;
  menu.style.top = Math.max(5, top) + 'px';
  menu.querySelector('button').focus();
  refreshRunning();
}

function hideMenu(restoreFocus = false) {
  if (menuTrigger) {
    menuTrigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuTrigger.focus();
  }
  menu.hidden = true;
  menuEntry = undefined;
  menuTrigger = undefined;
}

menu.addEventListener('click', async (event) => {
  const action = event.target.closest('button')?.dataset.action;
  const entry = menuEntry;
  if (!action || !entry) return;
  hideMenu(true);
  if (action === 'properties') {
    openEditor(entry);
  } else if (action === 'remove') {
    try {
      entries = (await api.removeApp(entry.id)).entries;
      renderApps();
      showNotice(entry.name + ' removed from Quick Apps.');
      byId('add-app').focus();
    } catch (error) {
      showNotice(message(error));
    }
  } else {
    await runAction(entry, action);
  }
});

menu.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' || event.key === 'Tab') {
    hideMenu(true);
    if (event.key === 'Escape') event.preventDefault();
  }
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
    buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
  }
});

document.addEventListener('pointerdown', (event) => {
  if (!menu.hidden && !menu.contains(event.target) && !menuTrigger?.contains(event.target)) hideMenu();
});
window.addEventListener('resize', () => hideMenu());

function editorError(text = '') {
  const error = byId('editor-error');
  error.textContent = text;
  error.hidden = !text;
}

function selectFile(app, replaceName) {
  file.value = app.file;
  file.title = app.file;
  if (replaceName || !appName.value.trim()) appName.value = app.name.slice(0, 60);
  byId('editor-save').disabled = false;
  editorError();
}

async function openEditor(entry) {
  editEntry = entry;
  const token = ++editorToken;
  byId('editor-title').textContent = entry ? 'Properties' : 'Add app';
  byId('editor-save').textContent = entry ? 'Save changes' : 'Add app';
  byId('editor-save').disabled = !entry;
  file.value = entry?.file ?? '';
  file.title = file.value;
  appName.value = entry?.name ?? '';
  byId('installed-section').hidden = !!entry;
  installed.replaceChildren(new Option('Loading installed apps…', ''));
  installed.disabled = true;
  editorError();
  editor.showModal();
  (entry ? appName : byId('browse')).focus();
  if (entry) return;

  try {
    const apps = await api.getInstalled();
    if (!editor.open || token !== editorToken) return;
    const existing = new Set(entries.map((saved) => saved.target.toLowerCase()));
    const available = apps.filter((app) => !existing.has(app.target.toLowerCase()));
    installed.replaceChildren(new Option(available.length ? 'Select an app…' : 'No additional apps found', ''));
    for (const app of available) installed.add(new Option(app.name, app.file));
    installed.disabled = available.length === 0;
  } catch {
    if (editor.open && token === editorToken) {
      installed.replaceChildren(new Option('Installed apps unavailable', ''));
    }
  }
}

installed.addEventListener('change', () => {
  if (installed.value) selectFile({ file: installed.value, name: installed.selectedOptions[0].textContent }, true);
});

byId('browse').addEventListener('click', async () => {
  const token = editorToken;
  try {
    const picked = await api.browse();
    if (picked && editor.open && token === editorToken) {
      installed.value = '';
      selectFile(picked, !editEntry);
      appName.focus();
    }
  } catch (error) {
    if (editor.open && token === editorToken) editorError(message(error));
  }
});

byId('editor-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  byId('editor-save').disabled = true;
  const token = editorToken;
  const editing = !!editEntry;
  try {
    const state = await api.saveApp({ id: editEntry?.id, name: appName.value, file: file.value });
    entries = state.entries;
    if (!editing) search.value = '';
    renderApps();
    if (editor.open && token === editorToken) editor.close();
    byId('add-app').focus();
    refreshRunning();
  } catch (error) {
    if (editor.open && token === editorToken) {
      editorError(message(error));
      byId('editor-save').disabled = false;
    }
  }
});
byId('editor-close').addEventListener('click', () => editor.close());
byId('editor-cancel').addEventListener('click', () => editor.close());

function setPage(name) {
  hideMenu();
  for (const page of ['library', 'appearance']) {
    const active = name === page;
    byId(page).hidden = !active;
    const button = byId(page + '-nav');
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function paintAppearance() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.material = settings.material;
  root.style.setProperty('--accent', settings.accent);
  const rgb = settings.accent.match(/[a-f0-9]{2}/gi).map((value) => {
    const channel = parseInt(value, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  root.style.setProperty('--on-accent', luminance > 0.179 ? '#000' : '#fff');

  for (const radio of document.querySelectorAll('input[type="radio"]')) {
    radio.checked = settings[radio.name] === radio.value;
  }
  for (const button of document.querySelectorAll('.swatch')) {
    button.setAttribute('aria-pressed', String(settings.accent.toLowerCase() === button.dataset.color));
  }
  byId('custom-color').value = settings.accent;
  byId('opacity').value = settings.opacity;
  byId('opacity-value').value = settings.opacity + '%';
}

async function changeAppearance(patch) {
  const older = settings;
  const version = ++appearanceVersion;
  settings = { ...settings, ...patch };
  paintAppearance();
  try {
    await api.saveAppearance(settings);
  } catch (error) {
    if (version === appearanceVersion) {
      settings = older;
      paintAppearance();
      showNotice(message(error));
    }
  }
}

for (const radio of document.querySelectorAll('input[type="radio"]')) {
  radio.addEventListener('change', () => changeAppearance({ [radio.name]: radio.value }));
}
for (const button of document.querySelectorAll('.swatch')) {
  button.addEventListener('click', () => changeAppearance({ accent: button.dataset.color }));
}
byId('custom-color').addEventListener('change', (event) => changeAppearance({ accent: event.target.value }));
byId('opacity').addEventListener('input', (event) => { byId('opacity-value').value = event.target.value + '%'; });
byId('opacity').addEventListener('change', (event) => changeAppearance({ opacity: Number(event.target.value) }));
byId('library-nav').addEventListener('click', () => setPage('library'));
byId('appearance-nav').addEventListener('click', () => setPage('appearance'));
byId('add-app').addEventListener('click', () => openEditor());
byId('window-close').addEventListener('click', () => api.close());
byId('minimize').addEventListener('click', () => api.minimize());
search.addEventListener('input', () => { hideMenu(); renderApps(); });

async function start() {
  const state = await api.getState();
  entries = state.entries;
  settings = state.settings;
  paintAppearance();
  renderApps();
  refreshRunning();
  window.addEventListener('focus', refreshRunning);
  setInterval(() => { if (!document.hidden) refreshRunning(); }, 4500);
}

start().catch((error) => showNotice(message(error)));
