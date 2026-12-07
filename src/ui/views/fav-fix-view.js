import { createPauseController } from '../../core/http.js';
import { debounce, downloadTextFile, getCurrentFavFidFromURL } from '../../core/utils.js';
import { favFixCache } from '../../core/storage.js';
import { getFavVideos, getUserFavLists } from '../../modules/fav-classifier.js';
import { scanMultipleFolders } from '../../modules/fav-manager.js';
import { fixInvalidVideos, isHiddenVideoItem, isInvalidVideoItem } from '../../modules/fav-fix.js';
import {
  bindAutoLoadMore, confirmDialog, createDropdownMenu, createProgressPanel, openModal, runWorkbenchTask, setWorkbenchOptions, showToast, workbenchButton,
} from '../components.js';

export function mountFavFixView(view, { getOwner, setHeaderActions }) {
  view.innerHTML = `
    <div class="bsm-view-toolbar">
      <div class="bsm-row bsm-wrap">
        <select class="bsm-select" data-folder aria-label="要修复的收藏夹"></select>
        <label><input type="checkbox" data-force> 重新查询已缓存视频</label>
        <label><input type="checkbox" data-refine> 补充分 P 和统计</label>
        <button type="button" class="bsm-btn bsm-btn-primary" data-fix>批量修复</button>
        <button type="button" class="bsm-btn" data-refresh>刷新收藏夹</button>
      </div>
    </div>
    <div class="bsm-view-body">
      <section class="bsm-section">
      <div data-report role="status"></div>
      <details data-found hidden><summary>查看失效与隐藏视频</summary><ul class="bsm-scroll-list"></ul></details>
      </section>
      <section class="bsm-section">
      <h3>修复缓存</h3>
      <div class="bsm-row bsm-wrap">
        <input class="bsm-input" type="search" data-search placeholder="按 AV 号或标题查找" aria-label="搜索修复缓存">
        <button type="button" class="bsm-btn" data-export>导出缓存 JSON</button>
        <button type="button" class="bsm-btn" data-import>导入缓存 JSON</button>
        <button type="button" class="bsm-btn bsm-btn-danger" data-clear>清空修复缓存</button>
      </div>
      <div class="bsm-scroll-list" data-cache></div>
      <button type="button" class="bsm-btn" data-more hidden>显示更多</button>
      </section>
    </div>`;
  const el = (key) => view.querySelector('[data-' + key + ']');
  let limit = 60;

  function renderCache() {
    const search = el('search').value.trim().toLowerCase();
    const matches = Object.entries(favFixCache.get()).filter(([id, data]) =>
      [id, data.title, data.author].some((value) => String(value || '').toLowerCase().includes(search)));
    el('cache').replaceChildren(...matches.slice(0, limit).map(([id, data]) => {
      const row = document.createElement('div');
      row.className = 'bsm-toolbar';
      const info = document.createElement('span');
      info.textContent = `av${id} · ${data.title || '未知标题'}${data.author ? ' · ' + data.author : ''}`;
      row.append(info, workbenchButton('删除', () => runWorkbenchTask(view, async () => {
        if (!await confirmDialog('删除修复缓存', `确定删除 av${id} 的缓存？`, { danger: true })) return;
        favFixCache.delete(id);
        renderCache();
      })));
      return row;
    }));
    if (!matches.length) el('cache').textContent = '没有匹配的修复缓存';
    el('more').hidden = matches.length <= limit;
  }

  async function reloadFixFolders() {
    const select = el('folder');
    const folders = await getUserFavLists(await getOwner());
    const options = [
      [`全部收藏夹（全账号扫描，共 ${folders.length} 个）`, '__ALL__'],
      ...folders.map(({ title, id }) => [title, id]),
    ];
    setWorkbenchOptions(select, options, '选择收藏夹');
    if (!select.value && folders.length) select.value = folders.find(({ id }) => String(id) === getCurrentFavFidFromURL())?.id ?? folders[0].id;
  }

  el('refresh').onclick = () => runWorkbenchTask(view, reloadFixFolders);
  el('search').oninput = debounce(() => { limit = 60; renderCache(); });
  bindAutoLoadMore(el('more'), () => { limit += 60; renderCache(); });
  el('fix').onclick = () => {
    const controller = createPauseController();
    const progress = createProgressPanel('读取收藏夹', controller);
    return runWorkbenchTask(view, async () => {
      const fid = el('folder').value;
      if (!fid) throw new Error('请先选择收藏夹');
      let videos = [];
      const isAll = fid === '__ALL__';
      if (isAll) {
        const folders = await getUserFavLists(await getOwner());
        const scanned = await scanMultipleFolders(folders, {
          controller,
          onProgress: ({ folderIndex, folderTotal, folderTitle, videoCurrent, videoTotal }) => {
            progress.update(`读取 ${folderTitle}（${folderIndex}/${folderTotal}，${videoCurrent}/${videoTotal}）`, folderIndex, folderTotal);
          },
        });
        videos = scanned.flatMap((s) => s.videos);
      } else {
        const res = await getFavVideos(fid, { controller, onProgress: ({ current, total }) => progress.update('读取视频', current, total) });
        videos = res.videos;
      }
      const invalid = videos.filter(isInvalidVideoItem);
      const hidden = videos.filter(isHiddenVideoItem);
      const uniqueInvalid = [...new Map(invalid.map((v) => [String(v.id), v])).values()];
      const results = await fixInvalidVideos(uniqueInvalid, {
        controller,
        forceRefresh: el('force').checked, refineDetails: el('refine').checked,
        onProgress: ({ done, total }) => progress.update(`查询失效视频 ${done}/${total}`, done, total),
      });
      const restored = [...results.values()].filter((record) => record?.archive === 'bp' || record?.archive === 'jj').length;
      el('report').textContent = `发现失效 ${invalid.length} 条（去重 ${uniqueInvalid.length} 条），已找到资料 ${restored} 条，发现隐藏 ${hidden.length} 条。`;
      el('found').hidden = !invalid.length && !hidden.length;
      el('found').querySelector('ul').replaceChildren(...[
        ...invalid.map((video) => `${isAll && video._folderTitle ? `[${video._folderTitle}] ` : ''}失效 · ${results.get(String(video.id))?.title || video.title} · av${video.id}`),
        ...hidden.map((video) => `${isAll && video._folderTitle ? `[${video._folderTitle}] ` : ''}隐藏 · ${video.title} · av${video.id}`),
      ].map((line) => {
        const li = document.createElement('li');
        li.textContent = line;
        return li;
      }));
      renderCache();
    }, { progress });
  };
  el('export').onclick = () => downloadTextFile('bilibili_favfix_cache.json', favFixCache.exportJSON(), 'application/json;charset=utf-8');
  el('clear').onclick = () => runWorkbenchTask(view, async () => {
    if (!await confirmDialog('清空修复缓存', '确定清空全部失效视频修复缓存？', { danger: true })) return;
    favFixCache.clear();
    renderCache();
  });
  el('import').onclick = () => runWorkbenchTask(view, async () => {
    const body = document.createElement('div');
    body.className = 'bsm-stack';
    body.innerHTML = `<label>选择缓存文件 <input type="file" accept=".json,application/json"></label>
      <label class="bsm-field">或粘贴缓存 JSON <textarea class="bsm-textarea" rows="7"></textarea></label>
      <label><input type="checkbox" checked> 合并到当前缓存</label>`;
    const [file, merge] = body.querySelectorAll('input');
    const field = body.querySelector('textarea');
    const values = await openModal({ title: '导入修复缓存', bodyNode: body, buttons: [
      { label: '继续', variant: 'primary', onClick: () => {
        if (!file.files.length && !field.value.trim()) return false;
        return { file: file.files[0], text: field.value.trim(), merge: merge.checked };
      } },
    ] });
    if (!values) return;
    const raw = (values.file ? await values.file.text() : values.text).trim();
    if (!values.merge && !raw.startsWith('+') &&
      !await confirmDialog('覆盖修复缓存', '确定用导入文件替换当前缓存？', { danger: true })) return;
    const result = favFixCache.importJSON(values.merge && !raw.startsWith('+') ? '+' + raw : raw);
    showToast(`已导入 ${result.count} 条修复记录`, 'success');
    renderCache();
  });
  setHeaderActions?.(createDropdownMenu({ label: '缓存操作', items: ['export', 'import', 'clear'].map((key) => ({ node: el(key) })) }).el);
  renderCache();
  void runWorkbenchTask(view, reloadFixFolders);
}
