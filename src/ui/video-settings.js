import { settingsStore } from '../core/storage.js';
import { getBsmVideoPath } from '../modules/ip-location-routes.js';
import { ICONS } from './icons.js';
import { bindBsmTheme, BSM_COMMON_STYLES } from './styles.js';

const VIDEO_SETTINGS_CSS = `
  :host {
    position: fixed;
    right: max(22px, env(safe-area-inset-right));
    bottom: max(28px, env(safe-area-inset-bottom));
    z-index: 99900;
  }
  .bsm-video-ui .bsm-launcher {
    position: static;
    font-family: inherit;
  }
  .bsm-video-settings-panel {
    position: absolute;
    right: 0;
    bottom: calc(100% + 12px);
    display: grid;
    gap: 8px;
    width: min(248px, calc(100vw - 44px));
    padding: 14px;
    background: var(--bsm-surface);
    border: 1px solid var(--bsm-border);
    border-radius: 16px;
    box-shadow: var(--bsm-shadow);
  }
  .bsm-video-settings-panel h2 { font-size: 14px; font-weight: 700; }
  .bsm-video-settings-panel label, .bsm-video-settings-panel input { cursor: pointer; }
  @media (prefers-reduced-motion: reduce) {
    .bsm-video-ui .bsm-launcher { transition: none; }
    .bsm-video-ui .bsm-launcher:hover { transform: none; }
  }
`;

export function startVideoSettings(watchRouteChanges, { refreshIpLocations, refreshBvid }) {
  const host = document.createElement('div');
  host.id = 'bsm-video-settings';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>${BSM_COMMON_STYLES}${VIDEO_SETTINGS_CSS}</style>
    <div class="bsm-root bsm-video-ui">
      <button type="button" class="bsm-launcher" aria-expanded="false" aria-controls="video-display-settings">
        ${ICONS.settings} 视频设置
      </button>
      <section class="bsm-video-settings-panel" id="video-display-settings" aria-labelledby="video-display-title" hidden>
        <h2 id="video-display-title">视频显示</h2>
        <label class="bsm-switch-row">显示评论 IP 属地 <input type="checkbox" name="showVideoIpLocation"></label>
        <label class="bsm-switch-row">显示 BV 号 <input type="checkbox" name="showVideoBvid"></label>
      </section>
    </div>
  `;
  const applyTheme = bindBsmTheme(root.querySelector('.bsm-root'));
  const button = root.querySelector('button');
  const panel = root.querySelector('section');
  const inputs = root.querySelectorAll('input');
  const setOpen = (open) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      applyTheme();
      const settings = settingsStore.getAll();
      for (const input of inputs) input.checked = settings[input.name];
    }
  };

  button.addEventListener('click', () => setOpen(panel.hidden));
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    setOpen(false);
    button.focus();
  });
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !event.composedPath().includes(host)) setOpen(false);
  });
  panel.addEventListener('change', ({ target }) => {
    settingsStore.set(target.name, target.checked);
    if (target.name === 'showVideoIpLocation') refreshIpLocations?.();
    else refreshBvid();
  });

  const syncRoute = () => {
    if (getBsmVideoPath(location.hostname, location.pathname)) {
      if (!host.isConnected) document.body.append(host);
    } else {
      setOpen(false);
      host.remove();
    }
  };
  watchRouteChanges(syncRoute);
  syncRoute();
}
