import { BSM_VERSION } from '../core/utils.js';
import { getSelfMid } from '../core/wbi.js';
import { settingsStore, uiPrefsStore } from '../core/storage.js';
import { ICONS } from './icons.js';
import { injectBsmStyles } from './styles.js';
import { mountFollowView } from './views/follow-view.js';
import { mountFavManagerView } from './views/fav-manager-view.js';
import { mountFavFixView } from './views/fav-fix-view.js';
import { mountSettingsView } from './views/settings-view.js';

export const WORKBENCH_TAB_IDS = ['favorites', 'follow', 'fix', 'settings'];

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

function isEditableKeyboardTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function createWorkbench() {
  injectBsmStyles();
  const root = document.createElement('div');
  root.id = 'bsm-root';
  root.className = 'bsm-root';
  root.innerHTML = `
    <button type="button" class="bsm-back-to-top" title="回到顶部" aria-label="回到顶部" hidden>↑ 顶部</button>
    <button type="button" class="bsm-launcher" title="打开空间管理器 (Alt+M)">${ICONS.logo} 空间管理器</button>
    <div class="bsm-backdrop" inert>
      <div class="bsm-shell" role="dialog" aria-modal="true" aria-labelledby="bsm-view-title">
        <nav class="bsm-sidebar" aria-label="空间管理器">
          <div class="bsm-brand"><span class="bsm-brand-icon">${ICONS.logo}</span><span class="bsm-brand-title">空间管理器</span></div>
          <div class="bsm-sidebar-footer">
            <span>v${BSM_VERSION}</span>
            <span class="bsm-kbd-hint">/ 搜索 · Ctrl+A 全选 · Esc 返回</span>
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
              <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-sm" data-close aria-label="关闭工作台">${ICONS.close}</button>
            </div>
          </header>
          <div class="bsm-view-container"></div>
        </main>
      </div>
    </div>`;
  document.body.append(root);

  const backToTop = root.querySelector('.bsm-back-to-top');
  const launcher = root.querySelector('.bsm-launcher');
  const backdrop = root.querySelector('.bsm-backdrop');
  const sidebar = root.querySelector('nav');
  const title = root.querySelector('h2');
  const topbarTabs = root.querySelector('[data-topbar-tabs]');
  const topbarStatus = root.querySelector('[data-topbar-status]');
  const topbarActions = root.querySelector('[data-topbar-actions]');
  const content = root.querySelector('.bsm-view-container');
  const closeButton = root.querySelector('[data-close]');
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => {
    const theme = settingsStore.get('theme');
    root.dataset.theme = theme === 'auto' ? (colorScheme.matches ? 'dark' : 'light') : theme;
  };
  const getOwner = async () => {
    const mid = await getSelfMid();
    if (!mid) throw new Error('无法读取登录用户，请登录 B 站后刷新页面');
    return mid;
  };
  const tabs = [
    ['favorites', '收藏管理', 'star', mountFavManagerView],
    ['follow', '关注管理', 'users', mountFollowView],
    ['fix', '失效修复', 'wrench', mountFavFixView],
    ['settings', '设置', 'settings', mountSettingsView],
  ];
  const panels = new Map();
  const panelHooks = new Map();
  const headerTabNodes = new Map();
  const headerActionNodes = new Map();
  const headerStatusText = new Map();
  let active = resolveWorkbenchTab(uiPrefsStore.get('lastTab', 'favorites'));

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
    const resolvedKey = key || resolveDefaultTabForRoute() || uiPrefsStore.get('lastTab', active) || active;
    const tab = tabs.find(([id]) => id === resolvedKey);
    if (!tab) return open('favorites');
    const [, label, , mount] = tab;
    const wasOpen = !backdrop.inert;
    closeOpenDropdowns();
    backdrop.inert = false;
    backdrop.classList.add('open');
    active = resolvedKey;
    uiPrefsStore.set('lastTab', resolvedKey);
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
      const hook = mount(panel, { getOwner, applyTheme, openView: open, setHeaderTabs, setHeaderActions, setHeaderStatus });
      if (hook) panelHooks.set(resolvedKey, hook);
    }
    syncTopbarForView(resolvedKey);
    panelHooks.get(resolvedKey)?.onOpen?.(options);
    if (!wasOpen) closeButton.focus();
  }

  function close() {
    closeOpenDropdowns();
    backdrop.classList.remove('open');
    backdrop.inert = true;
    launcher.focus();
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
  launcher.onclick = () => open();
  backToTop.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const syncBackToTopVisibility = () => {
    const isScrollableList = Boolean(resolveDefaultTabForRoute());
    const threshold = Math.max(420, window.innerHeight * 0.85);
    backToTop.hidden = !isScrollableList || window.scrollY < threshold;
  };
  window.addEventListener('scroll', syncBackToTopVisibility, { passive: true });
  window.addEventListener('resize', syncBackToTopVisibility, { passive: true });
  syncBackToTopVisibility();

  closeButton.onclick = close;
  backdrop.onclick = (event) => { if (event.target === backdrop) close(); };

  window.addEventListener('keydown', (event) => {
    const key = String(event.key || '');
    const lower = key.toLowerCase();
    if (root.querySelector('.bsm-modal-overlay, .bsm-drawer-overlay')) return;

    if (event.altKey && !event.ctrlKey && !event.metaKey && lower === 'm') {
      if (isEditableKeyboardTarget(event.target)) return;
      event.preventDefault();
      if (backdrop.inert) open();
      else close();
      return;
    }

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

  colorScheme.addEventListener('change', applyTheme);
  applyTheme();
  return { open, close, syncBackToTopVisibility };
}
