import { downloadTextFile } from '../../core/utils.js';
import { DEFAULT_SETTINGS, favFixCache, settingsStore, tagCache, upExtendedCache, videoDetailCache, followCacheStore, unfollowHistoryStore } from '../../core/storage.js';
import { startNativeFavFixer, stopNativeFavFixer } from '../../modules/fav-fix.js';
import { startNativeFavPager, stopNativeFavPager } from '../../modules/fav-pager.js';
import { startNativeFollowPager, stopNativeFollowPager } from '../../modules/follow-pager.js';
import { refreshQuickUnfollowBadge, startNativeQuickUnfollow, stopNativeQuickUnfollow } from '../../modules/follow-quick-unfollow.js';
import { favSnapshotStore } from '../../modules/fav-snapshot.js';
import { confirmDialog, runWorkbenchTask, showToast, workbenchButton } from '../components.js';
import { mountSharedSettings } from './shared-settings-view.js';

export function mountSettingsView(view, { setHeaderActions, openView }) {
  view.innerHTML = `
    <div class="bsm-view-body">
      <section class="bsm-section">
        <h3>通用设置</h3>
        <div data-shared-settings></div>
      </section>
      <p class="bsm-muted">以下空间与批量参数调整后，请点击右上角「保存空间设置」。</p><div data-settings></div>
      <section class="bsm-section">
        <h3>配置备份与恢复</h3>
        <div class="bsm-row bsm-wrap">
          <button type="button" class="bsm-btn bsm-btn-sm" data-export-cfg>导出配置 JSON</button>
          <button type="button" class="bsm-btn bsm-btn-sm" data-import-cfg>导入配置 JSON</button>
          <input type="file" accept="application/json,.json" data-import-file hidden>
        </div>
      </section>
      <section class="bsm-section">
        <h3>缓存与本地快照管理</h3>
        <div class="bsm-stack" data-cache></div>
      </section>
    </div>
    <div class="bsm-view-dock" data-setting-actions>
      <button type="button" class="bsm-btn bsm-btn-primary" data-save>保存空间设置</button>
      <button type="button" class="bsm-btn" data-reset>恢复默认设置</button>
    </div>`;
  const settings = view.querySelector('[data-settings]');
  const privacy = [['公开', 0], ['私密', 1]];
  const sectionStart = new Map([
    ['enableNativeFavFix', '原生页面增强'],
    ['batchOperationDelay', '批量操作与分区分类'],
    ['autoExtendUserInfo', '关注管理'],
    ['defaultClassifyPrivacy', '收藏夹默认权限'],
  ]);
  let fields;
  for (const [label, key, type, spec] of [
    ['在原生收藏夹开启自动修复', 'enableNativeFavFix', 'checkbox'],
    ['在原生收藏夹开启下拉自动拼接下一页', 'enableNativeInfiniteScroll', 'checkbox'],
    ['在原生关注页开启下拉自动拼接下一页', 'enableNativeFollowInfiniteScroll', 'checkbox'],
    ['在原生关注页显示一键取消关注按钮', 'enableNativeQuickUnfollow', 'checkbox'],
    ['原生修复延迟（秒）', 'nativeFavFixDelay', 'number', [0, 30, 0.1]],
    ['关注批量操作间隔（秒）', 'batchOperationDelay', 'number', [0, 30, 0.1]],
    ['收藏写入每批数量', 'operationBatchSize', 'number', [1, 50, 1]],
    ['视频详情并发数', 'infoConcurrency', 'number', [1, 12, 1]],
    ['分区分类处理上限', 'maxProcessCount', 'number', [1, 10000, 1]],
    ['分区分类默认跳过详情读取', 'skipDetailFetch', 'checkbox'],
    ['默认按主分区分类', 'useMainZone', 'checkbox'],
    ['打开 UP 主详情时自动读取主页数据', 'autoExtendUserInfo', 'checkbox'],
    ['启用关注管理实验功能', 'enableFollowExperimentals', 'checkbox'],
    ['分区新建收藏夹', 'defaultClassifyPrivacy', 'select', privacy],
    ['AI 导入新建收藏夹', 'defaultAiImportPrivacy', 'select', privacy],
    ['备份新建收藏夹', 'defaultBackupPrivacy', 'select', privacy],
  ]) {
    if (sectionStart.has(key)) {
      const section = document.createElement('section');
      section.className = 'bsm-section';
      const heading = document.createElement('h3');
      heading.textContent = sectionStart.get(key);
      fields = document.createElement('div');
      fields.className = 'bsm-settings-grid';
      section.append(heading, fields);
      settings.append(section);
    }
    const field = document.createElement('label');
    field.className = 'bsm-switch-row';
    field.textContent = label;
    const input = document.createElement(type === 'select' ? 'select' : 'input');
    input.dataset.setting = key;
    if (type === 'select') {
      input.className = 'bsm-select';
      input.append(...spec.map(([text, value]) => new Option(text, value)));
    } else {
      input.type = type;
      if (type === 'number') {
        input.className = 'bsm-input bsm-count-input';
        [input.min, input.max, input.step] = spec;
        input.required = true;
      }
    }
    field.append(input);
    fields.append(field);
  }

  function populateSettings() {
    for (const input of settings.querySelectorAll('[data-setting]')) {
      const value = settingsStore.get(input.dataset.setting);
      if (input.type === 'checkbox') input.checked = value;
      else input.value = String(value);
    }
  }

  function refreshSettingEffects() {
    stopNativeFavFixer();
    stopNativeFavPager();
    stopNativeFollowPager();
    stopNativeQuickUnfollow();
    if (settingsStore.get('enableNativeFavFix')) startNativeFavFixer();
    if (settingsStore.get('enableNativeInfiniteScroll')) startNativeFavPager();
    if (settingsStore.get('enableNativeFollowInfiniteScroll')) startNativeFollowPager();
    startNativeQuickUnfollow();
  }

  view.querySelector('[data-save]').onclick = () => {
    const values = {};
    for (const input of settings.querySelectorAll('[data-setting]')) {
      if (!input.reportValidity()) return;
      const key = input.dataset.setting;
      if (input.type === 'checkbox') values[key] = input.checked;
      else if (typeof DEFAULT_SETTINGS[key] === 'number') values[key] = Number(input.value);
      else values[key] = input.value;
    }
    settingsStore.patch(values);
    refreshSettingEffects();
    showToast('已保存空间设置', 'success');
  };
  view.querySelector('[data-reset]').onclick = () => runWorkbenchTask(view, async () => {
    if (!await confirmDialog('恢复默认设置', '将主题、视频显示选项和空间管理设置恢复为默认值？')) return;
    settingsStore.reset();
    populateSettings();
    refreshSettingEffects();
    showToast('已恢复默认设置', 'success');
  });

  const importInput = view.querySelector('[data-import-file]');
  view.querySelector('[data-export-cfg]').onclick = () => {
    const payload = {
      schema: 'bilibili-workbench-config@1',
      exportedAt: new Date().toISOString(),
      settings: settingsStore.getAll(),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`bilibili-workbench-config-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    showToast('已导出配置 JSON', 'success');
  };
  view.querySelector('[data-import-cfg]').onclick = () => importInput.click();
  importInput.onchange = async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
      if (!incoming || typeof incoming !== 'object') throw new Error('配置文件格式无效');
      const patch = {};
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (Object.prototype.hasOwnProperty.call(incoming, key)) patch[key] = incoming[key];
      }
      settingsStore.patch(patch);
      populateSettings();
      syncShared();
      refreshSettingEffects();
      showToast(`已导入 ${Object.keys(patch).length} 项设置`, 'success');
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'error');
    }
  };

  async function renderCacheControls() {
    const cacheList = view.querySelector('[data-cache]');
    const snapshotCount = await favSnapshotStore.count().catch(() => 0);
    cacheList.replaceChildren();
    for (const [name, count, clear, extraAction] of [
      ['本地收藏快照（IndexedDB）', snapshotCount, () => favSnapshotStore.clear(), async () => {
        const all = await favSnapshotStore.exportJSON();
        const stamp = new Date().toISOString().slice(0, 10);
        downloadTextFile(`bilibili-fav-snapshots-${stamp}.json`, all, 'application/json;charset=utf-8');
        showToast(`已导出 ${JSON.parse(all).items.length} 条快照`, 'success');
      }],
      ['失效修复', Object.keys(favFixCache.get()).length, () => favFixCache.clear()],
      ['视频详情', videoDetailCache.size(), () => videoDetailCache.clear()],
      ['视频标签', tagCache.size(), () => tagCache.clear()],
      ['UP 主扩展信息', upExtendedCache.size(), () => upExtendedCache.clear()],
      ['关注列表', null, () => followCacheStore.clear()],
      ['取关记录', unfollowHistoryStore.count(), () => { unfollowHistoryStore.clear(); refreshQuickUnfollowBadge(); }],
    ]) {
      const row = document.createElement('div');
      row.className = 'bsm-toolbar';
      row.append(name + (count === null ? '' : '（' + count + ' 条）'));
      if (extraAction) {
        row.append(workbenchButton('导出', () => runWorkbenchTask(view, extraAction)));
      }
      row.append(workbenchButton('清除', () => runWorkbenchTask(view, async () => {
        if (!await confirmDialog('清除缓存', '确定清除「' + name + '」缓存？', { danger: true })) return;
        await clear();
        await renderCacheControls();
      })));
      cacheList.append(row);
    }
  }
  const syncShared = mountSharedSettings(view.querySelector('[data-shared-settings]'), { openDownloadSettings: () => openView('download', { tab: 'config' }) });
  populateSettings();
  void renderCacheControls();
  if (setHeaderActions) {
    setHeaderActions(view.querySelector('[data-reset]'), view.querySelector('[data-save]'));
    view.querySelector('[data-setting-actions]').remove();
  }
  return { onOpen: () => { syncShared(); void renderCacheControls(); } };
}
