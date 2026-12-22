'use strict';

const api = window.quickApps;
const byId = (id) => document.getElementById(id);
const list = byId('app-list');
const search = byId('search');
const wheelSlices = byId('wheel-slices');
const stage = byId('stage');
const wheel = byId('wheel');
const idleBall = byId('idle-ball');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const idleDelay = 1400;
const foldDurations = { fast: 110, normal: 190, slow: 360 };
const squareSlots = [[50, 17], [83, 17], [83, 50], [83, 83], [50, 83], [17, 83], [17, 50], [17, 17]];
const slotsPerPage = 8;
const slotAngle = 360 / slotsPerPage;
const quickActions = [
  ['screenshot', 'Screenshot', 'screenshot'],
  ['record', 'Screen record', 'record'],
  ['volume-up', 'Volume up', 'volume', '+'],
  ['volume-down', 'Volume down', 'volume', '−'],
  ['mute', 'Mute or unmute', 'volume', '×'],
  ['next-track', 'Next track', 'next'],
  ['play-pause', 'Play or pause', 'play'],
  ['lock', 'Lock screen', 'lock'],
];
const menu = byId('app-menu');
const editor = byId('editor');
const picker = byId('app-picker');
const pickerSearch = byId('picker-search');
const pickerResults = byId('picker-results');
const pickerStatus = byId('picker-status');
const pickerBrowse = byId('picker-browse');
const pickerWebsite = byId('picker-website');
const websiteAddress = byId('website-url');
const file = byId('file');
const appName = byId('name');
const iconFile = byId('icon-file');
const chooseIcon = byId('choose-icon');
const resetIcon = byId('reset-icon');
const iconPreview = byId('editor-icon-preview');
const notice = byId('notice');
const closeItem = menu.querySelector('[data-action="close"]');

let entries = [];
let wheelPage = 0;
let showQuickActions = false;
let settings;
let runningPaths = null;
let refreshing = false;
let menuEntry;
let menuTrigger;
let editEntry;
let selectedApp;
let pickerApps = [];
let pickerToken = 0;
let pickerBusy = false;
let draftIcon = null;
let readingIcon = false;
let editorToken = 0;
let appearanceVersion = 0;
let noticeTimer;
let idleTimer;
let collapseTimer;
let nativeHover = false;
let pointerCheck;

function message(error) {
  return (error?.message || String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function showNotice(text) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
    scheduleCollapse();
  }, 4400);
}

function foldDuration() {
  return reducedMotion.matches ? 0 : foldDurations[settings.hoverSpeed] ?? foldDurations.normal;
}

function setWheelState(state) {
  stage.dataset.wheelState = state;
}

function canCollapse() {
  return settings?.collapseOnIdle && !wheel.hidden && !document.hidden && !nativeHover &&
    !wheel.matches(':hover') && !idleBall.matches(':hover') && menu.hidden && notice.hidden &&
    !picker.open && !editor.open && !(document.hasFocus() && stage.querySelector(':focus-visible'));
}

function refreshNativeHover() {
  if ((!settings?.collapseOnIdle && !settings?.hoverOpacity) || wheel.hidden || document.hidden) {
    return Promise.resolve(false);
  }
  pointerCheck ??= api.isPointerInWheel().then((over) => {
    if (wheel.hidden || document.hidden || over === nativeHover) return over;
    nativeHover = over;
    stage.dataset.nativeHover = String(over);
    if (over && stage.dataset.wheelState === 'closing') expandWheel();
    scheduleCollapse();
    return over;
  }).catch(() => false).finally(() => { pointerCheck = undefined; });
  return pointerCheck;
}

function scheduleCollapse() {
  clearTimeout(idleTimer);
  if (stage.dataset.wheelState !== 'expanded' || !canCollapse()) return;
  idleTimer = setTimeout(async () => {
    if (!canCollapse() || await refreshNativeHover() || !canCollapse() || stage.dataset.wheelState !== 'expanded') return;
    setWheelState('closing');
    idleBall.hidden = false;
    collapseTimer = setTimeout(async () => {
      if (!canCollapse()) {
        expandWheel();
        return;
      }
      setWheelState('ball');
      wheel.hidden = true;
      try {
        if (!await api.setCompactMode(true)) expandWheel();
      } catch (error) {
        expandWheel();
        showNotice(message(error));
      }
    }, foldDuration());
  }, idleDelay);
}

async function expandWheel(restoreFocus = false) {
  const state = stage.dataset.wheelState;
  if (state !== 'closing' && state !== 'ball') return;
  clearTimeout(collapseTimer);
  setWheelState('opening');
  try {
    if (state === 'ball') await api.setCompactMode(false);
  } catch (error) {
    setWheelState('ball');
    showNotice(message(error));
    return;
  }
  wheel.hidden = false;
  idleBall.hidden = true;
  if (restoreFocus) byId('wheel-add').focus();
  setTimeout(() => {
    if (stage.dataset.wheelState !== 'opening') return;
    setWheelState('expanded');
    scheduleCollapse();
  }, foldDuration());
}

stage.addEventListener('pointerenter', () => {
  clearTimeout(idleTimer);
  if (stage.dataset.wheelState === 'closing') expandWheel();
});
stage.addEventListener('pointerleave', scheduleCollapse);
wheel.addEventListener('pointerenter', () => clearTimeout(idleTimer));
wheel.addEventListener('pointerleave', scheduleCollapse);
stage.addEventListener('focusin', scheduleCollapse);
stage.addEventListener('focusout', () => queueMicrotask(scheduleCollapse));
document.addEventListener('visibilitychange', scheduleCollapse);
window.addEventListener('blur', scheduleCollapse);
idleBall.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') expandWheel(); });
idleBall.addEventListener('click', (event) => expandWheel(event.detail === 0));
for (const dialog of [editor, picker]) dialog.addEventListener('close', scheduleCollapse);

function isOpen(entry) {
  return runningPaths?.has(entry.target.toLowerCase()) ?? false;
}

function paintStatus() {
  for (const row of list.children) {
    const open = runningPaths?.has(row.dataset.target) ?? false;
    const text = row.querySelector('.app-state');
    if (row.dataset.website) {
      text.textContent = 'Website';
      continue;
    }
    text.textContent = runningPaths === null ? 'Status unavailable' : open ? 'Open' : 'Closed';
    text.classList.toggle('is-open', open);
  }
  for (const slice of wheelSlices.querySelectorAll('button[data-target]')) {
    const open = runningPaths?.has(slice.dataset.target) ?? false;
    slice.classList.toggle('is-open', open);
    const name = slice.querySelector('.wheel-name').textContent;
    slice.setAttribute('aria-label', open ? name + ', open' : name);
  }
  if (menuEntry) updateMenu();
}

function renderApps() {
  const query = search.value.trim().toLowerCase();
  const visible = entries.filter((entry) => entry.name.toLowerCase().includes(query) || entry.url?.toLowerCase().includes(query));
  byId('app-count').textContent = entries.length === 1 ? '1 saved item' : entries.length + ' saved items';
  list.replaceChildren();
  for (const entry of visible) {
    const row = byId('app-template').content.firstElementChild.cloneNode(true);
    const launch = row.querySelector('.app-launch');
    const more = row.querySelector('.app-more');
    const icon = row.querySelector('.app-icon');
    row.dataset.target = entry.target.toLowerCase();
    if (entry.url) row.dataset.website = 'true';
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

    paintIcon(icon, entry);
    list.append(row);
  }
  const filtered = query && entries.length > 0;
  byId('empty').hidden = visible.length > 0;
  byId('empty-title').textContent = filtered ? 'No matching apps' : 'Add your first app';
  byId('empty-description').textContent = filtered
    ? 'Try a different app name.'
    : 'Pin an app or website to the wheel.';
  paintStatus();
}

function paintIcon(icon, entry) {
  function showFallback() {
    if (entry.url !== undefined) {
      const globe = document.createElement('span');
      globe.className = 'glyph glyph-website';
      icon.replaceChildren(globe);
      return;
    }
    const seed = Array.from(entry.target).reduce((hue, character) =>
      (hue * 31 + character.codePointAt(0)) % 360, 0);
    icon.classList.add('app-icon-fallback');
    icon.style.setProperty('--icon-tint', 'hsl(' + seed + ' 70% 59%)');
    icon.textContent = entry.name.split(/\s+/).slice(0, 2)
      .map((word) => Array.from(word)[0]).join('').toUpperCase();
  }

  icon.setAttribute('aria-hidden', 'true');
  if (!entry.icon) {
    showFallback();
    return;
  }
  const image = new Image();
  image.alt = '';
  image.addEventListener('error', () => {
    if (image.parentElement === icon) showFallback();
  }, { once: true });
  image.src = entry.icon;
  icon.append(image);
}

function wheelPoint(angle, radius) {
  const radians = angle * Math.PI / 180;
  return [50 + radius * Math.sin(radians), 50 - radius * Math.cos(radians)];
}

function sliceShape(index) {
  const start = index * slotAngle + 1;
  const end = (index + 1) * slotAngle - 1;
  const outer = [];
  const inner = [];
  for (let step = 0; step <= 10; step++) {
    const angle = start + (end - start) * step / 10;
    outer.push(wheelPoint(angle, 47));
    inner.unshift(wheelPoint(angle, 19));
  }
  return polygon([...outer, ...inner]);
}

function polygon(points) {
  return 'polygon(' + points.map(([x, y]) => x.toFixed(2) + '% ' + y.toFixed(2) + '%').join(', ') + ')';
}

function petalShape(angle) {
  const points = Array.from({ length: 32 }, (_, step) => {
    const phase = step * Math.PI / 16;
    const radial = 32.5 + 16.5 * Math.cos(phase);
    const tangent = (8 + 3.8 * radial / 33) * Math.sin(phase);
    const [x, y] = wheelPoint(angle, radial);
    const [dx, dy] = wheelPoint(angle + 90, tangent);
    return [x + dx - 50, y + dy - 50];
  });
  return polygon(points);
}

function wheelSlice(index, interactive) {
  const slice = document.createElement(interactive ? 'button' : 'div');
  const content = document.createElement('span');
  const angle = (index + 0.5) * slotAngle;
  const [x, y] = wheelPoint(angle, 33);
  const [gridX, gridY] = squareSlots[index];
  slice.className = 'wheel-slice';
  slice.style.setProperty('--slice-shape', sliceShape(index));
  slice.style.setProperty('--petal-shape', petalShape(angle));
  slice.style.setProperty('--grid-x', gridX + '%');
  slice.style.setProperty('--grid-y', gridY + '%');
  slice.style.setProperty('--slice-x', x + '%');
  slice.style.setProperty('--slice-y', y + '%');
  content.className = 'wheel-slice-content';
  slice.append(content);
  if (interactive) slice.type = 'button';
  return { slice, content };
}

function renderActionSlices() {
  for (const [index, [action, label, symbol, marker]] of quickActions.entries()) {
    const { slice, content } = wheelSlice(index, true);
    const icon = document.createElement('span');
    const glyph = document.createElement('span');
    const name = document.createElement('span');
    icon.className = 'app-icon action-icon';
    icon.setAttribute('aria-hidden', 'true');
    glyph.className = 'glyph glyph-action-' + symbol;
    if (marker) glyph.textContent = marker;
    icon.append(glyph);
    name.className = 'wheel-name';
    name.textContent = label;
    content.append(icon, name);
    slice.title = label;
    slice.addEventListener('click', async () => {
      try {
        await api.quickAction(action);
      } catch (error) {
        showNotice(message(error));
      }
    });
    wheelSlices.append(slice);
  }
}

function renderWheel() {
  const toggle = byId('wheel-quick-actions');
  toggle.setAttribute('aria-pressed', String(showQuickActions));
  toggle.title = showQuickActions ? 'Back to pinned items' : 'Quick actions';
  byId('wheel-title').textContent = showQuickActions ? 'Quick Actions' : 'Quick Apps';
  wheelSlices.setAttribute('aria-label', showQuickActions ? 'Quick actions' : 'Pinned apps and websites');
  wheelSlices.replaceChildren();
  if (showQuickActions) {
    byId('wheel-pages').hidden = true;
    renderActionSlices();
    return;
  }

  const pages = Math.max(1, Math.ceil(entries.length / slotsPerPage));
  wheelPage = Math.min(wheelPage, pages - 1);
  byId('wheel-pages').hidden = pages === 1;
  byId('wheel-previous').disabled = wheelPage === 0;
  byId('wheel-next').disabled = wheelPage === pages - 1;
  byId('wheel-page').textContent = (wheelPage + 1) + ' / ' + pages;
  for (let index = 0; index < slotsPerPage; index++) {
    const entry = entries[wheelPage * slotsPerPage + index];
    const { slice, content } = wheelSlice(index, !!entry);
    if (entry) {
      const icon = document.createElement('span');
      const name = document.createElement('span');
      icon.className = 'app-icon';
      name.className = 'wheel-name';
      name.textContent = entry.name;
      paintIcon(icon, entry);
      content.append(icon, name);
      slice.dataset.target = entry.target.toLowerCase();
      slice.title = entry.name + ' · Right-click for actions';
      slice.setAttribute('aria-haspopup', 'menu');
      slice.setAttribute('aria-expanded', 'false');
      slice.addEventListener('click', () => runAction(entry, 'open'));
      slice.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        showMenu(entry, slice, event.clientX, event.clientY);
      });
      slice.addEventListener('keydown', (event) => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const bounds = content.getBoundingClientRect();
        showMenu(entry, slice, bounds.right, bounds.bottom + 5);
      });
    } else {
      slice.classList.add('wheel-slice-empty');
      slice.setAttribute('aria-hidden', 'true');
    }
    wheelSlices.append(slice);
  }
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
  byId('open-label').textContent = menuEntry.url ? 'Open website' : open ? 'Switch to opened app' : 'Open app';
  closeItem.hidden = !!menuEntry.url;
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
  scheduleCollapse();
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
      renderWheel();
      showNotice(entry.name + ' removed from Quick Apps.');
      focusAddButton();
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

function selectApp(app, replaceName) {
  selectedApp = app;
  const website = typeof app.url === 'string';
  byId('editor-source').hidden = website;
  byId('editor-website').hidden = !website;
  byId('editor-icon-label').textContent = website ? 'Website icon' : 'App icon';
  websiteAddress.value = app.url || '';
  websiteAddress.required = website;
  appName.required = !website;
  appName.placeholder = website ? 'Use the website name' : '';
  file.value = website ? '' : app.file || 'Windows Start menu';
  file.title = app.file || app.appId || '';
  if (replaceName || !appName.value.trim()) appName.value = app.name.slice(0, 60);
  byId('editor-save').disabled = readingIcon;
  paintEditorIcon();
  editorError();
}

function openEditor(entry, newApp) {
  editEntry = entry;
  ++editorToken;
  const website = typeof (entry || newApp).url === 'string';
  const addLabel = website ? 'Add website' : 'Add app';
  byId('editor-title').textContent = entry ? 'Properties' : addLabel;
  byId('editor-save').textContent = entry ? 'Save changes' : addLabel;
  draftIcon = entry?.customIcon ?? null;
  readingIcon = false;
  iconFile.value = '';
  chooseIcon.disabled = false;
  selectApp(entry || newApp, true);
  editor.showModal();
  (website ? websiteAddress : entry ? appName : byId('editor-save')).focus();
}

function renderPicker() {
  const query = pickerSearch.value.trim().toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean);
  const matches = pickerApps.filter((app) => {
    const name = app.name.toLowerCase();
    const acronym = name.split(/[^\p{L}\p{N}]+/u).map(word => word[0]).join('');
    const executable = app.file?.split(/[\\/]/).at(-1).toLowerCase() || '';
    const key = [name, acronym, executable, app.appId?.toLowerCase()].join(' ');
    return terms.every(term => key.includes(term));
  });
  if (query) {
    matches.sort((left, right) => Number(right.name.toLowerCase().startsWith(query)) -
      Number(left.name.toLowerCase().startsWith(query)));
  }
  pickerResults.replaceChildren();
  for (const app of matches) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const label = document.createElement('span');
    const source = document.createElement('span');
    button.type = 'button';
    label.textContent = app.name;
    source.textContent = app.appId ? 'Windows app' : 'Desktop app';
    source.className = 'picker-source';
    button.append(label, source);
    button.addEventListener('click', () => chooseFromPicker(() => api.previewApp(app.target)));
    row.append(button);
    pickerResults.append(row);
  }
  pickerStatus.textContent = matches.length ? '' : query ? 'No apps match your search.' : 'No additional apps found.';
}

async function openPicker() {
  const token = ++pickerToken;
  pickerWebsite.disabled = false;
  pickerApps = [];
  pickerBusy = false;
  pickerSearch.value = '';
  pickerResults.replaceChildren();
  pickerStatus.textContent = 'Loading installed apps…';
  pickerBrowse.disabled = false;
  picker.showModal();
  pickerSearch.focus();
  try {
    const apps = await api.getInstalled();
    if (!picker.open || token !== pickerToken) return;
    const existing = new Set(entries.map((app) => app.target.toLowerCase()));
    pickerApps = apps.filter((app) => !existing.has(app.target.toLowerCase()));
    if (!pickerBusy) renderPicker();
  } catch {
    if (picker.open && token === pickerToken && !pickerBusy) pickerStatus.textContent = 'Installed apps are unavailable. You can still browse for an executable.';
  }
}

async function chooseFromPicker(select) {
  if (pickerBusy) return;
  const token = pickerToken;
  pickerBusy = true;
  pickerBrowse.disabled = true;
  pickerWebsite.disabled = true;
  pickerStatus.textContent = 'Loading app details…';
  try {
    const app = await select();
    if (!picker.open || token !== pickerToken) return;
    if (app) {
      picker.close();
      openEditor(null, app);
    } else {
      renderPicker();
    }
  } catch (error) {
    if (picker.open && token === pickerToken) pickerStatus.textContent = message(error);
  } finally {
    if (picker.open && token === pickerToken) {
      pickerBusy = false;
      pickerBrowse.disabled = false;
      pickerWebsite.disabled = false;
    }
  }
}

pickerSearch.addEventListener('input', () => { if (!pickerBusy) renderPicker(); });
pickerSearch.addEventListener('keydown', (event) => {
  const first = pickerResults.querySelector('button');
  if (event.key === 'ArrowDown' && first) {
    event.preventDefault();
    first.focus();
  }
  if (event.key === 'Enter' && first) {
    event.preventDefault();
    first.click();
  }
});
byId('picker-close').addEventListener('click', () => picker.close());
pickerBrowse.addEventListener('click', () => chooseFromPicker(() => api.browse()));
pickerWebsite.addEventListener('click', () => {
  picker.close();
  openEditor(null, { name: '', url: '', target: 'website:' });
});

byId('browse').addEventListener('click', async () => {
  const token = editorToken;
  try {
    const picked = await api.browse();
    if (picked && editor.open && token === editorToken) {
      selectApp(picked, !editEntry);
      appName.focus();
    }
  } catch (error) {
    if (editor.open && token === editorToken) editorError(message(error));
  }
});

function paintEditorIcon() {
  iconPreview.replaceChildren();
  iconPreview.classList.remove('app-icon-fallback');
  paintIcon(iconPreview, {
    name: appName.value.trim() || 'App',
    target: selectedApp.target,
    url: selectedApp.url,
    icon: draftIcon || selectedApp.defaultIcon || '',
  });
  resetIcon.disabled = !draftIcon || readingIcon;
}

async function readIcon(imageFile) {
  if (imageFile.size > 8 * 1024 * 1024) throw new Error('Choose an image up to 8 MB.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(imageFile);
  } catch {
    throw new Error('Choose a PNG, JPG, WebP, or ICO image.');
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const scale = 96 / Math.max(bitmap.width, bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (96 - width) / 2, (96 - height) / 2, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close();
  }
}

appName.addEventListener('input', paintEditorIcon);
chooseIcon.addEventListener('click', () => iconFile.click());
iconFile.addEventListener('change', async () => {
  const imageFile = iconFile.files[0];
  if (!imageFile) return;
  const token = editorToken;
  iconFile.value = '';
  readingIcon = true;
  chooseIcon.disabled = true;
  resetIcon.disabled = true;
  byId('editor-save').disabled = true;
  editorError();
  try {
    const image = await readIcon(imageFile);
    if (editor.open && token === editorToken) draftIcon = image;
  } catch (error) {
    if (editor.open && token === editorToken) editorError(message(error));
  } finally {
    if (editor.open && token === editorToken) {
      readingIcon = false;
      chooseIcon.disabled = false;
      byId('editor-save').disabled = !selectedApp;
      paintEditorIcon();
    }
  }
});
resetIcon.addEventListener('click', () => {
  draftIcon = null;
  paintEditorIcon();
  editorError();
  chooseIcon.focus();
});

byId('editor-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (readingIcon) return;
  byId('editor-save').disabled = true;
  const token = editorToken;
  const editing = !!editEntry;
  try {
    const state = await api.saveApp({
      id: editEntry?.id, name: appName.value, file: selectedApp.file,
      appId: selectedApp.appId, customIcon: draftIcon,
      url: typeof selectedApp.url === 'string' ? websiteAddress.value : undefined,
    });
    entries = state.entries;
    if (!editing) {
      showQuickActions = false;
      search.value = '';
      wheelPage = Math.floor((entries.length - 1) / slotsPerPage);
    }
    renderApps();
    renderWheel();
    if (editor.open && token === editorToken) editor.close();
    focusAddButton();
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

function focusAddButton() {
  byId(byId('wheel').hidden ? 'add-app' : 'wheel-add').focus();
}

function setPage(name) {
  hideMenu();
  byId('panel').hidden = name === 'wheel';
  wheel.hidden = name !== 'wheel';
  idleBall.hidden = true;
  clearTimeout(collapseTimer);
  nativeHover = false;
  stage.dataset.nativeHover = 'false';
  setWheelState('expanded');
  api.setWheelMode(name === 'wheel').catch((error) => showNotice(message(error)));
  for (const page of ['library', 'appearance']) {
    const active = name === page;
    byId(page).hidden = !active;
    const button = byId(page + '-nav');
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  scheduleCollapse();
}

function paintAppearance() {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.material = settings.material;
  root.dataset.layout = settings.layout ?? 'circle';
  const ballPosition = settings.ballPosition ?? 'floating';
  root.dataset.ballPosition = settings.collapseOnIdle ? ballPosition : 'floating';
  byId('ball-position').hidden = !settings.collapseOnIdle;
  byId('collapse-on-idle').checked = settings.collapseOnIdle === true;
  root.style.setProperty('--accent', settings.accent);
  root.style.setProperty('--idle-opacity', settings.opacity / 100);
  root.style.setProperty('--fold-duration', (foldDurations[settings.hoverSpeed] ?? foldDurations.normal) + 'ms');
  root.dataset.hoverOpacity = String(settings.hoverOpacity);
  root.dataset.hoverSpeed = settings.hoverSpeed;
  byId('hover-opacity').checked = settings.hoverOpacity;
  const rgb = settings.accent.match(/[a-f0-9]{2}/gi).map((value) => {
    const channel = parseInt(value, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  root.style.setProperty('--on-accent', luminance > 0.179 ? '#000' : '#fff');

  for (const radio of document.querySelectorAll('input[type="radio"]')) {
    const value = radio.name === 'ballPosition' ? ballPosition : settings[radio.name];
    radio.checked = value === radio.value;
  }
  for (const button of document.querySelectorAll('.swatch')) {
    button.setAttribute('aria-pressed', String(settings.accent.toLowerCase() === button.dataset.color));
  }
  byId('custom-color').value = settings.accent;
  byId('opacity').value = settings.opacity;
  byId('opacity-value').value = settings.opacity + '%';
  byId('wheel-size').value = settings.wheelSize;
  byId('wheel-size-value').value = settings.wheelSize + ' px';
  scheduleCollapse();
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
byId('hover-opacity').addEventListener('change', (event) => changeAppearance({ hoverOpacity: event.target.checked }));
byId('wheel-size').addEventListener('input', (event) => { byId('wheel-size-value').value = event.target.value + ' px'; });
byId('wheel-size').addEventListener('change', (event) => changeAppearance({ wheelSize: Number(event.target.value) }));
byId('collapse-on-idle').addEventListener('change', (event) => changeAppearance({ collapseOnIdle: event.target.checked }));
byId('library-nav').addEventListener('click', () => setPage('library'));
byId('appearance-nav').addEventListener('click', () => setPage('appearance'));
byId('add-app').addEventListener('click', openPicker);
byId('wheel-add').addEventListener('click', openPicker);
byId('wheel-quick-actions').addEventListener('click', () => {
  hideMenu();
  showQuickActions = !showQuickActions;
  renderWheel();
});
byId('wheel-library').addEventListener('click', () => {
  setPage('library');
  search.focus();
});
byId('wheel-appearance').addEventListener('click', () => {
  setPage('appearance');
  byId('appearance-nav').focus();
});
byId('back-wheel').addEventListener('click', () => {
  setPage('wheel');
  byId('wheel-library').focus();
});
for (const button of document.querySelectorAll('[data-window-action]')) {
  button.addEventListener('click', () => {
    if (button.dataset.windowAction === 'close') api.close();
    else api.minimize();
  });
}
for (const [id, direction] of [['wheel-previous', -1], ['wheel-next', 1]]) {
  byId(id).addEventListener('click', (event) => {
    hideMenu();
    wheelPage += direction;
    renderWheel();
    if (event.currentTarget.disabled) {
      byId(direction === 1 ? 'wheel-previous' : 'wheel-next').focus();
    }
  });
}
search.addEventListener('input', () => { hideMenu(); renderApps(); });

async function start() {
  const state = await api.getState();
  entries = state.entries;
  settings = state.settings;
  paintAppearance();
  renderApps();
  renderWheel();
  refreshRunning();
  window.addEventListener('focus', refreshRunning);
  setInterval(() => { if (!document.hidden) refreshRunning(); }, 4500);
  setInterval(refreshNativeHover, 200);
}

start().catch((error) => showNotice(message(error)));
