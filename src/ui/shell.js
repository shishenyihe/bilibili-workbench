import { getDownloadRoute } from '../modules/video-download.js';
import { BSM_VERSION } from '../core/utils.js';
import { getSelfMid } from '../core/wbi.js';
import { settingsStore, uiPrefsStore } from '../core/storage.js';
import { isEditableKeyboardTarget } from './components.js';
import { ICONS } from './icons.js';
import { bindBsmTheme, injectBsmStyles } from './styles.js';
import { mountFollowView } from './views/follow-view.js';
import { mountFavManagerView } from './views/fav-manager-view.js';
import { mountDownloadCenterView } from './views/download-center-view.js';
import { mountSettingsView } from './views/settings-view.js';
import { mountContentBlockView } from './views/content-block-view.js';
import { mountEdgeDock } from './floating-dock.js';

export const WORKBENCH_TAB_IDS = ['favorites', 'download', 'follow', 'block', 'settings'];

export function resolveWorkbenchTab(key, fallback = 'favorites') {
  if (key === 'fix' || key === 'classifier') return 'favorites';
  if (WORKBENCH_TAB_IDS.includes(key)) return key;
  return WORKBENCH_TAB_IDS.includes(fallback) ? fallback : 'favorites';
}

export function resolveDefaultTabForRoute(pathname = typeof location !== 'undefined' ? location.pathname : '') {
  const path = String(pathname || '');
  if (/\/(?:relation|fans)\/(?:follow|fans)(?:\b|\/|\?|#|$)/.test(path)) return 'follow';
  if (/\/favlist(?:\b|\/|\?|#|$)/.test(path)) return 'favorites';
  if (getDownloadRoute('https://www.bilibili.com' + path)) return 'download';
  return null;
}

const THEME_CYCLE = ['auto', 'dark', 'amoled', 'light'];
const THEME_LABELS = { auto: '跟随系统', dark: '深色', amoled: 'AMOLED 纯黑', light: '浅色' };

export function createWorkbench({ hideLauncher = false } = {}) {
  injectBsmStyles();
  const root = document.createElement('div');
  root.id = 'bsm-root';
  root.className = 'bsm-root';
  root.innerHTML = `
    <div class="bsm-backdrop" inert>
      <div class="bsm-shell" id="bsm-workbench" role="dialog" aria-labelledby="bsm-view-title">
        <nav class="bsm-sidebar" aria-label="哔哩工作台">
          <div class="bsm-brand">
            <span class="bsm-brand-icon">${ICONS.logo}</span>
            <div>
              <div class="bsm-brand-title">哔哩工作台</div>
              <div class="bsm-brand-sub">v${BSM_VERSION} · Bilibili</div>
            </div>
          </div>
          <div class="bsm-sidebar-footer">
            <span>Alt+M 开关面板</span>
            <span class="bsm-kbd-hint">/ 搜索 · Ctrl+A 全选 · Esc 关闭</span>
          </div>
        </nav>
        <main class="bsm-main">
          <header class="bsm-topbar">
            <div class="bsm-topbar-left">
              <h2 class="bsm-topbar-title" id="bsm-view-title"></h2>
              <div class="bsm-topbar-tabs" data-topbar-tabs hidden></div>
              <div class="bsm-topbar-status" data-topbar-status></div>
            </div>
            <div class="bsm-topbar-right">
              <div class="bsm-topbar-actions" data-topbar-actions></div>
              <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-icon" data-theme-cycle title="切换主题" aria-label="切换主题">${ICONS.sun}</button>
              <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-icon" data-panel-close title="关闭 (Esc)" aria-label="关闭">${ICONS.close}</button>
            </div>
          </header>
          <div class="bsm-view-container"></div>
        </main>
      </div>
    </div>`;
  document.body.append(root);

  const backdrop = root.querySelector('.bsm-backdrop');
  const shell = root.querySelector('.bsm-shell');
  const sidebar = root.querySelector('nav');
  const title = root.querySelector('h2');
  const topbarTabs = root.querySelector('[data-topbar-tabs]');
  const topbarStatus = root.querySelector('[data-topbar-status]');
  const topbarActions = root.querySelector('[data-topbar-actions]');
  const content = root.querySelector('.bsm-view-container');
  const closeButton = root.querySelector('[data-panel-close]');
  const themeBtn = root.querySelector('[data-theme-cycle]');

  bindBsmTheme(root);

  function syncThemeButtonTitle() {
    const cur = settingsStore.get('theme') || 'auto';
    themeBtn.title = `切换主题（当前：${THEME_LABELS[cur] || cur}）`;
  }
  syncThemeButtonTitle();

  themeBtn.addEventListener('click', () => {
    const cur = settingsStore.get('theme') || 'auto';
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(cur) + 1) % THEME_CYCLE.length];
    settingsStore.set('theme', next);
    syncThemeButtonTitle();
  });

  const getOwner = async () => {
    const mid = await getSelfMid(true);
    if (!mid) throw new Error('无法读取登录用户，请登录 B 站后刷新页面');
    return mid;
  };

  const tabs = [
    ['favorites', '收藏管理', 'star', mountFavManagerView],
    ['download', '下载中心', 'download', mountDownloadCenterView],
    ['follow', '关注管理', 'users', mountFollowView],
    ['block', '内容过滤', 'filter', mountContentBlockView],
    ['settings', '设置', 'settings', mountSettingsView],
  ];

  const panels = new Map();
  const panelHooks = new Map();
  const headerTabNodes = new Map();
  const headerActionNodes = new Map();
  const headerStatusText = new Map();
  let active = resolveWorkbenchTab(uiPrefsStore.get('lastTab', 'favorites'));
  let lastTool = active === 'settings' ? 'favorites' : active;
  let returnFocus;

  const dock = mountEdgeDock({
    root,
    icons: ICONS,
    onOpenTab: (tabId) => {
      if (!tabId && !backdrop.inert) {
        close();
      } else {
        open(tabId || null);
      }
    },
    onBackToTop: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });
  dock.setVisible(!hideLauncher);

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
    if (key === 'fix') {
      return open('favorites', { ...(options || {}), tab: 'fix' });
    }
    const resolvedKey = key ? resolveWorkbenchTab(key) : (resolveDefaultTabForRoute() || lastTool);
    const tab = tabs.find(([id]) => id === resolvedKey) || tabs[0];
    const [tabId, label, , mount] = tab;
    const wasOpen = !backdrop.inert;
    closeOpenDropdowns();
    backdrop.inert = false;
    backdrop.classList.add('open');
    if (!wasOpen) returnFocus = options?.returnFocus;
    active = tabId;
    shell.dataset.view = tabId;
    if (tabId !== 'settings') {
      lastTool = tabId;
      uiPrefsStore.set('lastTab', tabId);
    }
    title.textContent = label;
    for (const button of sidebar.querySelectorAll('button.bsm-nav-item')) {
      const selected = button.dataset.view === tabId;
      button.classList.toggle('active', selected);
      if (selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    sidebar.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    for (const [id, panel] of panels) panel.hidden = id !== tabId;
    if (!panels.has(tabId)) {
      const panel = document.createElement('section');
      panel.className = 'bsm-workbench-view';
      content.append(panel);
      panels.set(tabId, panel);
      const setHeaderTabs = (node) => {
        if (node) headerTabNodes.set(tabId, node);
        else headerTabNodes.delete(tabId);
        if (active === tabId) syncTopbarForView(tabId);
      };
      const setHeaderActions = (...nodes) => {
        closeOpenDropdowns();
        headerActionNodes.set(tabId, nodes.filter(Boolean));
        if (active === tabId) syncTopbarForView(tabId);
      };
      const setHeaderStatus = (text) => {
        headerStatusText.set(tabId, String(text || ''));
        if (active === tabId) {
          topbarStatus.textContent = headerStatusText.get(tabId);
          topbarStatus.hidden = !topbarStatus.textContent;
        }
      };
      const hook = mount(panel, { getOwner, openView: open, setHeaderTabs, setHeaderActions, setHeaderStatus });
      if (hook) panelHooks.set(tabId, hook);
    }
    syncTopbarForView(tabId);
    if (!key && resolveDefaultTabForRoute()) {
      options = { ...options, tab: tabId === 'download' ? 'current' : 'list', fromRoute: true };
    }
    panelHooks.get(tabId)?.onOpen?.(options);
    sidebar.querySelector('.bsm-kbd-hint').textContent = ['favorites','follow'].includes(tabId)
      ? '/ 搜索 · Ctrl/⌘+A 全选 · Esc 返回' : tabId === 'block' ? '/ 搜索规则 · Esc 关闭' : 'Esc 关闭';
    if (!wasOpen) closeButton.focus();
  }

  function close(restoreFocus = true) {
    if (backdrop.inert) return;
    closeOpenDropdowns();
    backdrop.classList.remove('open');
    backdrop.inert = true;
    if (restoreFocus) {
      returnFocus?.();
    }
    returnFocus = null;
  }

  for (const [key, label, icon] of tabs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bsm-nav-item';
    button.dataset.view = key;
    button.innerHTML = ICONS[icon];
    button.append(label);
    button.onclick = () => open(key);
    sidebar.insertBefore(button, sidebar.lastElementChild);
  }

  const syncBackToTopVisibility = () => {
    const isScrollableList = location.hostname === 'space.bilibili.com' && Boolean(resolveDefaultTabForRoute());
    const threshold = Math.max(420, window.innerHeight * 0.85);
    dock.setBackToTopVisible(isScrollableList && window.scrollY >= threshold);
  };
  window.addEventListener('scroll', syncBackToTopVisibility, { passive: true });
  window.addEventListener('resize', syncBackToTopVisibility, { passive: true });
  syncBackToTopVisibility();

  closeButton.onclick = () => close();
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close(false);
  });

  window.addEventListener('keydown', (event) => {
    const key = String(event.key || '');
    const lower = key.toLowerCase();
    if (event.defaultPrevented || event.isComposing) return;
    if (root.querySelector('.bsm-modal-overlay, .bsm-drawer-overlay')) return;

    if (backdrop.inert) return;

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
    routeChanged() {
      if (!backdrop.inert) panelHooks.get(active)?.onRouteChange?.();
    },
    setLauncherVisible(visible) {
      dock.setVisible(visible);
    },
  };
}
