import { BSM_VERSION } from '../core/utils.js';
import { getSelfMid } from '../core/wbi.js';
import { uiPrefsStore } from '../core/storage.js';
import { floatingPanelActions, isEditableKeyboardTarget } from './components.js';
import { ICONS } from './icons.js';
import { bindBsmTheme, injectBsmStyles } from './styles.js';
import { mountFollowView } from './views/follow-view.js';
import { mountFavManagerView } from './views/fav-manager-view.js';
import { mountFavFixView } from './views/fav-fix-view.js';
import { mountSettingsView } from './views/settings-view.js';
import { mountCompactSettingsView } from './views/shared-settings-view.js';
import { mountContentBlockView } from './views/content-block-view.js';
import { createFloatingDock } from './floating-dock.js';

export const WORKBENCH_TAB_IDS = ['favorites', 'follow', 'fix', 'block', 'settings'];

export function resolveWorkbenchTab(key, fallback = 'favorites') {
  if (WORKBENCH_TAB_IDS.includes(key)) return key;
  return WORKBENCH_TAB_IDS.includes(fallback) ? fallback : 'favorites';
}

export function resolveDefaultTabForRoute(pathname = typeof location !== 'undefined' ? location.pathname : '') {
  const path = String(pathname || '');
  if (/\/(?:relation|fans)\/(?:follow|fans)(?:\b|\/|\?|#|$)/.test(path)) return 'follow';
  if (/\/favlist(?:\b|\/|\?|#|$)/.test(path)) return 'favorites';
  return null;
}

export function createWorkbench({ blockOnly = false, hideLauncher = false } = {}) {
  injectBsmStyles();
  const name = blockOnly ? '内容屏蔽' : '空间管理器';
  const root = document.createElement('div');
  root.id = 'bsm-root';
  root.className = 'bsm-root';
  root.innerHTML = `
    <div class="bsm-dock-rail" data-bsm-dock-rail>
      <button type="button" class="bsm-launcher bsm-dock-launcher"
        aria-label="打开${name}" aria-expanded="false" aria-controls="bsm-workbench"
        title="打开${name}（Alt+M） · 拖动可贴边收起">
        ${ICONS.logo}<span class="bsm-dock-label">${name}</span>
      </button>
      <button type="button" class="bsm-back-to-top bsm-dock-action" title="回到顶部" aria-label="回到顶部" hidden>↑</button>
    </div>
    <div class="bsm-backdrop bsm-floating-backdrop" inert>
      <div class="bsm-shell bsm-floating-workbench ${blockOnly ? 'bsm-floating-block' : 'bsm-floating-space'}" id="bsm-workbench"
        role="dialog" aria-labelledby="bsm-view-title">
        <nav class="bsm-sidebar" aria-label="${name}" ${blockOnly ? 'hidden' : ''}>
          <div class="bsm-brand"><span class="bsm-brand-icon">${ICONS.logo}</span><span class="bsm-brand-title">${name}</span></div>
          <div class="bsm-sidebar-footer">
            <span>v${BSM_VERSION}</span>
            <span class="bsm-kbd-hint">/ 搜索 · Ctrl+A 全选 · Esc 返回</span>
          </div>
        </nav>
        <main class="bsm-main">
          <header class="bsm-topbar">
            <div class="bsm-topbar-left">
              <button type="button" class="bsm-dock-grip" aria-label="移动${name}面板" title="拖动面板或使用方向键 · Home / End 贴边"></button>
              <h2 class="bsm-topbar-title" id="bsm-view-title"></h2>
              <div class="bsm-topbar-tabs" data-topbar-tabs hidden></div>
              <div class="bsm-topbar-status" data-topbar-status></div>
            </div>
            <div class="bsm-topbar-right">
              <div class="bsm-topbar-actions" data-topbar-actions></div>
              ${floatingPanelActions(name)}
            </div>
          </header>
          <div class="bsm-view-container"></div>
        </main>
      </div>
    </div>`;
  document.body.append(root);

  const backToTop = root.querySelector('.bsm-back-to-top');
  const launcher = root.querySelector('.bsm-launcher');
  const rail = root.querySelector('[data-bsm-dock-rail]');
  rail.hidden = hideLauncher;
  const backdrop = root.querySelector('.bsm-backdrop');
  const shell = root.querySelector('.bsm-shell');
  const sidebar = root.querySelector('nav');
  const title = root.querySelector('h2');
  const topbarTabs = root.querySelector('[data-topbar-tabs]');
  const topbarStatus = root.querySelector('[data-topbar-status]');
  const topbarActions = root.querySelector('[data-topbar-actions]');
  const content = root.querySelector('.bsm-view-container');
  const closeButton = root.querySelector('[data-panel-close]');
  const settingsButton = root.querySelector('[data-panel-settings]');
  const dock = createFloatingDock({
    launcher,
    rail,
    panel: shell,
    grip: root.querySelector('.bsm-dock-grip'),
    isOpen: () => !backdrop.inert,
    onDock: close,
  });
  bindBsmTheme(root);
  const getOwner = async () => {
    const mid = await getSelfMid();
    if (!mid) throw new Error('无法读取登录用户，请登录 B 站后刷新页面');
    return mid;
  };
  const tabs = [
    ['favorites', '收藏管理', 'star', mountFavManagerView],
    ['follow', '关注管理', 'users', mountFollowView],
    ['fix', '失效修复', 'wrench', mountFavFixView],
    ['block', '内容屏蔽', 'filter', mountContentBlockView],
    ['settings', '设置', 'settings', blockOnly ? mountCompactSettingsView : mountSettingsView],
  ].filter(([id]) => !blockOnly || id === 'block' || id === 'settings');
  const panels = new Map();
  const panelHooks = new Map();
  const headerTabNodes = new Map();
  const headerActionNodes = new Map();
  const headerStatusText = new Map();
  let active = resolveWorkbenchTab(uiPrefsStore.get('lastTab', 'favorites'));
  let lastTool = blockOnly ? 'block' : active === 'settings' ? 'favorites' : active;
  let returnFocus;

  function syncHeaderBusy() {
    const busy = Boolean(panels.get(active)?.dataset.busy);
    topbarActions.inert = busy;
    topbarTabs.inert = busy;
  }
  content.addEventListener('bsm-task-state', syncHeaderBusy);

  function syncTopbarForView(viewId) {
    const tabNode = headerTabNodes.get(viewId) || null;
    topbarTabs.replaceChildren(...(tabNode ? [tabNode] : []));
    topbarTabs.hidden = !tabNode;
    topbarStatus.textContent = headerStatusText.get(viewId) || '';
    topbarStatus.hidden = !topbarStatus.textContent;
    const nodes = headerActionNodes.get(viewId) || [];
    topbarActions.replaceChildren(...nodes);
    syncHeaderBusy();
  }

  function closeOpenDropdowns() {
    let closedAny = false;
    for (const menu of root.querySelectorAll('.bsm-dropdown-menu:not([hidden])')) {
      const trigger = menu.previousElementSibling;
      if (menu.contains(document.activeElement)) trigger?.focus();
      menu.parentElement?.dispatchEvent(new Event('bsm-close-menu'));
      closedAny = true;
    }
    return closedAny;
  }

  function open(key = null, options = null) {
    const resolvedKey = key || (blockOnly ? 'block' : resolveDefaultTabForRoute() || lastTool);
    const tab = tabs.find(([id]) => id === resolvedKey);
    if (!tab) return open('favorites');
    const [, label, , mount] = tab;
    const wasOpen = !backdrop.inert;
    closeOpenDropdowns();
    backdrop.inert = false;
    backdrop.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    if (!wasOpen) returnFocus = options?.returnFocus;
    active = resolvedKey;
    shell.dataset.view = resolvedKey;
    if (resolvedKey !== 'settings') {
      lastTool = resolvedKey;
      if (!blockOnly) uiPrefsStore.set('lastTab', resolvedKey);
    }
    settingsButton.setAttribute('aria-pressed', String(resolvedKey === 'settings'));
    title.textContent = label;
    for (const button of sidebar.querySelectorAll('button')) {
      const selected = button.dataset.view === resolvedKey;
      button.classList.toggle('active', selected);
      if (selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    sidebar.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    for (const [id, panel] of panels) panel.hidden = id !== resolvedKey;
    if (!panels.has(resolvedKey)) {
      const panel = document.createElement('section');
      panel.className = 'bsm-workbench-view';
      content.append(panel);
      panels.set(resolvedKey, panel);
      const setHeaderTabs = (node) => {
        if (node) headerTabNodes.set(resolvedKey, node);
        else headerTabNodes.delete(resolvedKey);
        if (active === resolvedKey) syncTopbarForView(resolvedKey);
      };
      const setHeaderActions = (...nodes) => {
        closeOpenDropdowns();
        headerActionNodes.set(resolvedKey, nodes.filter(Boolean));
        if (active === resolvedKey) syncTopbarForView(resolvedKey);
      };
      const setHeaderStatus = (text) => {
        headerStatusText.set(resolvedKey, String(text || ''));
        if (active === resolvedKey) {
          topbarStatus.textContent = headerStatusText.get(resolvedKey);
          topbarStatus.hidden = !topbarStatus.textContent;
        }
      };
      const hook = mount(panel, { getOwner, openView: open, setHeaderTabs, setHeaderActions, setHeaderStatus });
      if (hook) panelHooks.set(resolvedKey, hook);
    }
    syncTopbarForView(resolvedKey);
    panelHooks.get(resolvedKey)?.onOpen?.(options);
    dock.refresh();
    if (!wasOpen) (resolvedKey === 'settings' ? settingsButton : closeButton).focus();
  }

  function close(restoreFocus = true) {
    if (backdrop.inert) return;
    closeOpenDropdowns();
    backdrop.classList.remove('open');
    backdrop.inert = true;
    launcher.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      if (!rail.hidden) launcher.focus();
      else returnFocus?.();
    }
    returnFocus = null;
  }

  for (const [key, label, icon] of tabs.filter(([id]) => !blockOnly && id !== 'settings')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bsm-nav-item';
    button.dataset.view = key;
    button.innerHTML = ICONS[icon];
    button.append(label);
    button.onclick = () => open(key);
    sidebar.insertBefore(button, sidebar.lastElementChild);
  }
  launcher.onclick = () => {
    if (!backdrop.inert) close();
    else open();
  };
  backToTop.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const syncBackToTopVisibility = () => {
    const isScrollableList = !blockOnly && Boolean(resolveDefaultTabForRoute());
    const threshold = Math.max(420, window.innerHeight * 0.85);
    backToTop.hidden = !isScrollableList || window.scrollY < threshold;
  };
  window.addEventListener('scroll', syncBackToTopVisibility, { passive: true });
  window.addEventListener('resize', syncBackToTopVisibility, { passive: true });
  syncBackToTopVisibility();

  closeButton.onclick = () => close();
  settingsButton.onclick = () => open(active === 'settings' ? lastTool : 'settings');
  document.addEventListener('pointerdown', event => {
    if (event.isTrusted && !backdrop.inert && !event.composedPath().includes(root)) close(false);
  });

  window.addEventListener('keydown', (event) => {
    const key = String(event.key || '');
    const lower = key.toLowerCase();
    if (root.querySelector('.bsm-modal-overlay, .bsm-drawer-overlay')) return;

    if (backdrop.inert || !event.composedPath().includes(root)) return;

    if (key === 'Escape') {
      if (closeOpenDropdowns()) {
        event.preventDefault();
        return;
      }
      if (!panels.get(active)?.dataset.busy && panelHooks.get(active)?.clearSelection?.()) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      close();
      return;
    }

    if (panels.get(active)?.dataset.busy || isEditableKeyboardTarget(event.target)) return;

    if (key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (panelHooks.get(active)?.focusSearch?.()) {
        event.preventDefault();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && lower === 'a') {
      if (panelHooks.get(active)?.selectAll?.()) {
        event.preventDefault();
      }
    }
  });

  return {
    open,
    close,
    isOpen: () => !backdrop.inert,
    openSettings: () => open('settings'),
    syncBackToTopVisibility,
    setLauncherVisible(visible) {
      if (rail.hidden === !visible) return;
      rail.hidden = !visible;
      dock.refresh();
    },
  };
}
