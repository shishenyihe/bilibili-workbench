import { getDownloadRoute } from '../modules/video-download.js';
import { createSegmentedTabs, floatingPanelActions, isEditableKeyboardTarget } from './components.js';
import { ICONS } from './icons.js';
import { bindBsmTheme, BSM_STYLES } from './styles.js';
import { createVideoDownloadPanel } from './video-download-panel.js';
import { mountVideoBlockPanel } from './views/content-block-view.js';
import { mountSharedSettings } from './views/shared-settings-view.js';
import { createFloatingDock, getFloatingToolForPage } from './floating-dock.js';

const VIDEO_SETTINGS_CSS = `
  .bsm-video-settings-panel {
    position: fixed;
    z-index: 99901;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    width: min(var(--bsm-compact-panel-width), calc(100% - 16px));
    max-height: calc(100dvh - 16px);
    overflow: hidden;
    background: var(--bsm-surface);
    border: 1px solid var(--bsm-border);
    border-radius: 16px;
    box-shadow: var(--bsm-shadow);
  }
  .bsm-video-tool-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--bsm-border);
  }
  .bsm-video-tool-header h2 { flex: 1; }
  .bsm-video-tool-body { display: grid; align-content: start; gap: 12px; overflow: auto; padding: 12px 14px 14px; }
  .bsm-video-settings-panel h2 { font-size: 14px; font-weight: 700; }
  .bsm-video-settings-panel label, .bsm-video-settings-panel input[type="checkbox"] { cursor: pointer; }
  .bsm-video-context, .bsm-video-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .bsm-video-context { justify-content: space-between; gap: 8px; }
  .bsm-video-context strong { flex: 1 1 190px; overflow-wrap: anywhere; }
  .bsm-video-fields, .bsm-video-feedback, .bsm-video-display { display: grid; gap: 8px; }
  .bsm-video-fields { margin: 0; padding: 0; border: 0; min-width: 0; }
  .bsm-video-fields label { min-width: 0; }
  .bsm-video-fields label > :is(select, input:not([type="checkbox"])) { display: block; width: 100%; margin-top: 4px; }
  .bsm-video-note { color: var(--bsm-text-2); margin: 0; font-size: 12px; overflow-wrap: anywhere; }
  .bsm-video-note:empty, .bsm-video-actions:not(:has(button:not([hidden]))) { display: none; }
  .bsm-video-captions, .bsm-video-details { border-top: 1px solid var(--bsm-border); padding-top: 8px; }
  .bsm-video-captions { display: grid; gap: 8px; }
  .bsm-video-details > :not(summary), .bsm-video-details [data-rpc] > * { margin-top: 8px; }
  .bsm-video-details [data-rpc] > label { display: block; }
  .bsm-video-details summary { cursor: pointer; font-weight: 600; }
  .bsm-video-parts, .bsm-video-results {
    border-radius: 8px;
    background: var(--bsm-surface-2);
    max-height: 136px;
    overflow: auto;
    padding: 6px 8px;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .bsm-video-parts label { display: flex; align-items: baseline; gap: 6px; padding: 3px 0; }
  .bsm-video-results { padding-left: 26px; }
  .bsm-video-results [data-status="failed"] { color: var(--bsm-text); font-weight: 600; }
  .bsm-video-feedback progress { width: 100%; height: 8px; accent-color: var(--bsm-blue); }
  .bsm-video-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (max-width: 360px) {
    .bsm-video-fields .bsm-form-grid { grid-template-columns: minmax(0, 1fr); }
  }
`;

export function startVideoSettings(watchRouteChanges, { openBlockRules }) {
  const host = document.createElement('div');
  host.id = 'bsm-video-settings';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>${BSM_STYLES}${VIDEO_SETTINGS_CSS}</style>
    <div class="bsm-root bsm-video-ui">
      <button type="button" class="bsm-launcher bsm-dock-launcher" aria-label="打开视频工具"
        aria-expanded="false" aria-controls="bsm-video-tool" title="打开视频工具（Alt+M） · 拖动可贴边收起">
        ${ICONS.download}<span class="bsm-dock-label">视频工具</span>
      </button>
      <section class="bsm-video-settings-panel" id="bsm-video-tool"
        aria-labelledby="bsm-video-tool-title" role="dialog" hidden>
        <header class="bsm-video-tool-header">
          <button type="button" class="bsm-dock-grip" aria-label="移动视频工具面板" title="拖动面板或使用方向键 · Home / End 贴边"></button>
          <h2 id="bsm-video-tool-title">视频工具</h2>
          ${floatingPanelActions('视频工具')}
        </header>
        <div class="bsm-video-tool-body">
          <div data-video-tabs></div>
          <div data-video-download></div>
          <div class="bsm-video-display" data-video-block hidden></div>
          <div data-video-settings hidden></div>
        </div>
      </section>
    </div>
  `;
  bindBsmTheme(root.querySelector('.bsm-root'));
  const launcher = root.querySelector('.bsm-launcher');
  const panel = root.querySelector('section');
  const title = root.querySelector('h2');
  const closeButton = root.querySelector('[data-panel-close]');
  const settingsButton = root.querySelector('[data-panel-settings]');
  const downloadView = root.querySelector('[data-video-download]');
  const settingsView = root.querySelector('[data-video-settings]');
  const blocker = root.querySelector('[data-video-block]');
  const refreshBlock = mountVideoBlockPanel(blocker, openBlockRules);
  const download = createVideoDownloadPanel(downloadView);
  const tabs = createSegmentedTabs({
    ariaLabel: '视频工具选项',
    tabs: [
      { id: 'download', label: '下载' },
      { id: 'block', label: '屏蔽' },
    ],
    onChange: syncTab,
  });
  const tabHost = root.querySelector('[data-video-tabs]');
  tabHost.append(tabs.el);
  let downloadAvailable = false;
  let showingSettings = false;
  const syncSettings = mountSharedSettings(settingsView, {
    openDownloadSettings() {
      tabs.setActive('download', { silent: true });
      showSettings(false);
      download.openSettings();
    },
  });

  function syncTab() {
    const active = tabs.getActive();
    if (panel.hidden) return;
    downloadView.hidden = showingSettings || active !== 'download';
    blocker.hidden = showingSettings || active !== 'block';
    if (!downloadView.hidden) download.open();
    if (!blocker.hidden) refreshBlock();
  }

  function showSettings(show) {
    showingSettings = show;
    settingsView.hidden = !show;
    tabHost.hidden = show || !downloadAvailable;
    settingsButton.setAttribute('aria-pressed', String(show));
    title.textContent = show ? '视频工具设置' : '视频工具';
    if (show) syncSettings();
    syncTab();
    dock.refresh();
  }
  function openPanel(settings = false) {
    if (!host.isConnected) return;
    panel.hidden = false;
    launcher.setAttribute('aria-expanded', 'true');
    showSettings(settings);
    (settings ? settingsButton : closeButton).focus();
  }
  function closePanel(restoreFocus = true) {
    if (panel.hidden) return;
    panel.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    if (restoreFocus) launcher.focus();
  }
  const dock = createFloatingDock({
    launcher,
    panel,
    grip: root.querySelector('.bsm-dock-grip'),
    isOpen: () => !panel.hidden,
    onDock: closePanel,
  });

  launcher.addEventListener('click', () => {
    if (panel.hidden) openPanel();
    else closePanel();
  });
  closeButton.addEventListener('click', () => closePanel());
  settingsButton.addEventListener('click', () => showSettings(!showingSettings));
  root.addEventListener('keydown', event => {
    if (event.altKey && isEditableKeyboardTarget(event.target)) event.stopPropagation();
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    closePanel();
  });
  document.addEventListener('pointerdown', event => {
    if (event.isTrusted && !event.composedPath().includes(host)) closePanel(false);
  });

  const syncVideoToolRoute = () => {
    const hasVideoTool = getFloatingToolForPage(location.href) === 'video';
    const route = hasVideoTool ? getDownloadRoute(location.href) : null;
    if (route && !downloadAvailable) tabs.setActive('download', { silent: true });
    downloadAvailable = Boolean(route);
    settingsView.querySelector('[data-download-settings]').hidden = !downloadAvailable;
    if (!downloadAvailable) tabs.setActive('block', { silent: true });
    download.setRoute(route, !panel.hidden && !showingSettings && tabs.getActive() === 'download');
    if (hasVideoTool) {
      if (!host.isConnected) document.body.append(host);
      showSettings(showingSettings);
    } else {
      closePanel(false);
      host.remove();
    }
  };
  watchRouteChanges(syncVideoToolRoute);
  syncVideoToolRoute();
  return {
    open: openPanel,
    close: closePanel,
    isOpen: () => !panel.hidden,
    openSettings: () => openPanel(true),
    focusLauncher: () => launcher.focus(),
  };
}
