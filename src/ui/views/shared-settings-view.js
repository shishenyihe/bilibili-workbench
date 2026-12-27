import { settingsStore, watchSettingsChange } from '../../core/storage.js';
import { resetFloatingDock } from '../floating-dock.js';

export function mountSharedSettings(view, { openDownloadSettings } = {}) {
  view.innerHTML = `
    <div class="bsm-shared-settings">
      <p>这些设置适用于脚本支持的所有页面，更改后即时生效。</p>
      <label class="bsm-switch-row">主题
        <select class="bsm-select" name="theme">
          <option value="auto">跟随系统</option>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
          <option value="amoled">AMOLED 纯黑</option>
        </select>
      </label>
      <label class="bsm-switch-row">普通视频页显示评论 IP 属地 <input type="checkbox" name="showVideoIpLocation"></label>
      <label class="bsm-switch-row">普通视频页显示 BV 号 <input type="checkbox" name="showVideoBvid"></label>
      <div class="bsm-shared-settings-actions">
        <button type="button" class="bsm-btn bsm-btn-sm" data-reset-dock>恢复浮动入口位置</button>
        ${openDownloadSettings ? '<button type="button" class="bsm-btn bsm-btn-sm" data-download-settings>打开下载设置</button>' : ''}
        <p role="status" data-settings-status></p>
      </div>
    </div>`;
  const fields = view.querySelectorAll('select, input');
  const status = view.querySelector('[data-settings-status]');
  const render = (values = settingsStore.getAll()) => {
    for (const field of fields) {
      if (field.type === 'checkbox') field.checked = values[field.name];
      else field.value = values[field.name];
    }
  };
  for (const field of fields) {
    field.addEventListener('change', () => {
      status.textContent = '';
      settingsStore.set(field.name, field.type === 'checkbox' ? field.checked : field.value);
    });
  }
  view.querySelector('[data-reset-dock]').onclick = () => {
    resetFloatingDock();
    status.textContent = '已恢复到左侧默认位置';
  };
  if (openDownloadSettings) view.querySelector('[data-download-settings]').onclick = openDownloadSettings;
  watchSettingsChange(render);
  render();
  return render;
}

export function mountCompactSettingsView(view) {
  const body = document.createElement('div');
  body.className = 'bsm-view-body';
  view.append(body);
  const syncShared = mountSharedSettings(body);
  return { onOpen: () => syncShared() };
}
