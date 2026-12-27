import { escapeHTML, formatDate } from '../../core/utils.js';
import { batchDownloadQueue, downloadHistoryStore } from '../../modules/batch-download.js';
import { getDownloadRoute } from '../../modules/video-download.js';
import { createVideoDownloadPanel } from '../video-download-panel.js';
import { confirmDialog, createSegmentedTabs, showToast } from '../components.js';

export function mountDownloadCenterView(view, { setHeaderTabs, setHeaderStatus }) {
  let subTab = getDownloadRoute(location.href) ? 'current' : 'queue';
  let search = '';
  let quality = batchDownloadQueue.quality;
  let kind = 'both';
  let concurrency = batchDownloadQueue.concurrency || 2;
  let format = batchDownloadQueue.format || 'mp4';

  view.innerHTML = `
    <div class="bsm-subview" data-subpanel="current" hidden>
      <div class="bsm-panel-scroll">
        <div class="bsm-card" data-current-host></div>
      </div>
    </div>
    <div class="bsm-subview" data-subpanel="queue" hidden>
      <div class="bsm-panel-scroll bsm-stack">
        <div class="bsm-card" data-queue-controls></div>
        <div class="bsm-card" data-queue-list>
          <div class="bsm-between" style="margin-bottom:8px">
            <input type="search" class="bsm-input" style="width:280px" data-q-search placeholder="搜索队列中的视频标题 / UP 主 / BV 号...">
            <div class="bsm-row">
              <button type="button" class="bsm-btn bsm-btn-sm" data-act="sel-all">全选筛选</button>
              <button type="button" class="bsm-btn bsm-btn-sm" data-act="sel-none">取消全选</button>
            </div>
          </div>
          <div data-q-table></div>
        </div>
        <div data-q-logs></div>
      </div>
    </div>
    <div class="bsm-subview" data-subpanel="config" hidden>
      <div class="bsm-panel-scroll"><div class="bsm-card" data-config></div></div>
    </div>
    <div class="bsm-subview" data-subpanel="history" hidden>
      <div class="bsm-panel-scroll">
        <div class="bsm-card" data-history-card></div>
      </div>
    </div>
  `;

  const currentHost = view.querySelector('[data-current-host]');
  const controlsCard = view.querySelector('[data-queue-controls]');
  const tableWrap = view.querySelector('[data-q-table]');
  const logsWrap = view.querySelector('[data-q-logs]');
  const historyCard = view.querySelector('[data-history-card]');
  const searchInput = view.querySelector('[data-q-search]');

  // Mount existing full-featured Bilibili single/multi-part video download panel inside "current" tab
  const currentPanelWrap = document.createElement('div');
  const currentEmpty = document.createElement('div');
  currentEmpty.className = 'bsm-empty-box';
  currentEmpty.innerHTML = `
    <div style="font-size:14px;font-weight:600;color:var(--bsm-text)">当前页面不是视频播放页</div>
    <div class="bsm-muted">打开任意 B 站视频（BV/AV）、番剧、课程或播放列表页面即可在此解析音视频、字幕与弹幕；或在「收藏管理」中勾选视频推送到「批量队列」。</div>
  `;
  currentHost.append(currentPanelWrap, currentEmpty);
  const videoPanel = createVideoDownloadPanel(currentPanelWrap);

  view.querySelector('[data-config]').append(videoPanel.advanced);
  videoPanel.advanced.open = true;

  function syncCurrentRoute() {
    const route = getDownloadRoute(location.href);
    currentPanelWrap.hidden = !route;
    currentEmpty.hidden = Boolean(route);
    videoPanel.setRoute(route, subTab === 'current' && Boolean(route));
  }

  function renderQueue() {
    const state = batchDownloadQueue.getSnapshot();
    const filtered = state.items.filter((it) => {
      if (!search.trim()) return true;
      const kw = search.trim().toLowerCase();
      return (
        String(it.title || '').toLowerCase().includes(kw) ||
        String(it.author || '').toLowerCase().includes(kw) ||
        String(it.id || '').toLowerCase().includes(kw)
      );
    });

    const pct = state.running && state.counts.totalInRun > 0
      ? Math.min(100, Math.round((state.counts.doneInRun / state.counts.totalInRun) * 100))
      : state.counts.total > 0
        ? Math.min(100, Math.round((state.counts.downloaded / state.counts.total) * 100))
        : 0;

    setHeaderStatus?.(state.items.length ? `队列 ${state.items.length} · 完成 ${state.counts.downloaded - state.counts.submitted} · 已提交 ${state.counts.submitted}` : '');

    controlsCard.innerHTML = `
      <div class="bsm-between bsm-wrap" style="margin-bottom:10px">
        <div class="bsm-row bsm-wrap">
          <button type="button" class="bsm-btn bsm-btn-primary bsm-btn-sm" data-act="start" ${state.running || !state.counts.pending ? 'disabled' : ''}>开始下载 (${state.counts.pending})</button>
          ${
            state.running
              ? `<button type="button" class="bsm-btn bsm-btn-sm" data-act="toggle-pause">${state.paused ? '继续' : '暂停'}</button>
                 <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-act="stop">停止</button>`
              : ''
          }
          <button type="button" class="bsm-btn bsm-btn-sm" data-act="retry-failed" ${state.counts.failed && !state.running ? '' : 'disabled'}>重试失败 (${state.counts.failed})</button>
          <button type="button" class="bsm-btn bsm-btn-sm" data-act="clear" ${state.running ? 'disabled' : ''}>清空队列</button>
          <button type="button" class="bsm-btn bsm-btn-sm" data-act="reset-progress" ${state.running ? 'disabled' : ''}>重置进度</button>
        </div>
        <div class="bsm-row bsm-wrap">
          <label class="bsm-muted">格式
            <select class="bsm-select" data-role="q-format" ${state.running ? 'disabled' : ''}>
              <option value="mp4" ${format === 'mp4' ? 'selected' : ''}>MP4</option>
              <option value="dash" ${format === 'dash' ? 'selected' : ''}>DASH</option>
            </select>
          </label>
          <label class="bsm-muted" ${format === 'dash' ? '' : 'hidden'}>分轨
            <select class="bsm-select" data-role="q-kind" ${state.running ? 'disabled' : ''}>
              <option value="both">视频和音频（不合并）</option><option value="video">仅视频</option><option value="audio">仅音频</option>
            </select>
          </label>
          <label class="bsm-muted" ${format === 'dash' && kind === 'audio' ? 'hidden' : ''}>画质
            <select class="bsm-select" data-role="q-quality" ${state.running ? 'disabled' : ''}>
              <option value="0">自动</option><option value="80">1080P</option><option value="64">720P</option>
              <option value="32">480P</option><option value="16">360P</option><option value="120">4K</option>
            </select>
          </label>
          <label class="bsm-muted">并发数
            <select class="bsm-select" data-role="q-concurrency">
              ${[1, 2, 3].map((n) => `<option value="${n}" ${concurrency === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </label>
        </div>
      </div>
      <div class="bsm-progress-track"><div class="bsm-progress-fill" style="width:${pct}%"></div></div>
      <div class="bsm-between bsm-muted" style="margin-top:6px;font-size:11.5px">
        <span>总计 ${state.counts.total} · 已选 ${state.counts.selected} · 完成 ${state.counts.downloaded - state.counts.submitted} · 已提交 ${state.counts.submitted} · 失败 ${state.counts.failed}</span>
        <span>${pct}%</span>
      </div>
      ${
        state.items.length
          ? `<div class="bsm-matrix" style="margin-top:8px">
              ${state.items.map((it) => {
                const rawSt = state.itemStatuses[it.id] || (state.downloadedIds.has(it.id) ? 'success' : state.failedItems[it.id] ? 'failed' : 'pending');
                const cls = rawSt === 'running' ? 'downloading' : rawSt === 'success' ? 'done' : rawSt;
                return `<span class="bsm-matrix-cell ${cls}" title="${escapeHTML(it.title)}"></span>`;
              }).join('')}
            </div>`
          : ''
      }
    `;

    controlsCard.querySelector('[data-role="q-format"]')?.addEventListener('change', (e) => {
      format = e.target.value;
      renderQueue();
    });
    const qualitySelect = controlsCard.querySelector('[data-role="q-quality"]');
    qualitySelect.value = String(quality);
    qualitySelect.onchange = () => { quality = Number(qualitySelect.value); };
    const kindSelect = controlsCard.querySelector('[data-role="q-kind"]');
    kindSelect.value = kind;
    kindSelect.onchange = () => { kind = kindSelect.value; renderQueue(); };
    controlsCard.querySelector('[data-role="q-concurrency"]')?.addEventListener('change', (e) => {
      concurrency = Number(e.target.value) || 2;
    });

    tableWrap.innerHTML = filtered.length
      ? `<div style="max-height:300px;overflow:auto">
          <table class="bsm-table">
            <thead><tr><th style="width:28px"></th><th>视频标题</th><th>UP 主</th><th>编号</th><th>状态</th></tr></thead>
            <tbody>
              ${filtered.map((it) => {
                const checked = state.selectedIds.has(it.id);
                const st = state.itemStatuses[it.id] || (state.downloadedIds.has(it.id) ? 'success' : state.failedItems[it.id] ? 'failed' : 'pending');
                const badge = {
                  pending: '<span class="bsm-badge">待下载</span>',
                  running: '<span class="bsm-badge bsm-badge-blue">下载中</span>',
                  success: state.submittedIds.has(it.id) ? '已提交下载器' : '<span class="bsm-badge bsm-badge-green">已完成</span>',
                  failed: `<span class="bsm-badge bsm-badge-red" title="${escapeHTML(state.failedItems[it.id]?.message || '')}">失败</span>`,
                }[st] || st;
                return `
                  <tr>
                    <td><input type="checkbox" data-toggle-id="${escapeHTML(it.id)}" ${checked ? 'checked' : ''}></td>
                    <td><a href="${escapeHTML(it.href)}" target="_blank" rel="noopener noreferrer">${escapeHTML(it.title.slice(0, 52))}</a></td>
                    <td class="bsm-muted">${escapeHTML(it.author || '-')}</td>
                    <td class="bsm-muted">${escapeHTML(it.id)}</td>
                    <td>${badge}</td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`
      : state.items.length ? '<div class="bsm-empty-box">没有匹配的作品，清除搜索即可查看全部任务。搜索不会清除勾选。</div>'
      : '<div class="bsm-empty-box">批量下载队列为空。可在「收藏管理」勾选视频后点击「加入下载队列」。</div>';

    logsWrap.innerHTML = state.logs.length
      ? `<div class="bsm-card">
          <div class="bsm-section-title" style="margin-bottom:6px">任务日志</div>
          <div style="max-height:110px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--bsm-text-2)">
            ${state.logs.slice(-25).reverse().map((l) => `<div>[${formatDate(l.time, 'HH:mm:ss')}] ${escapeHTML(l.message)}</div>`).join('')}
          </div>
        </div>`
      : '';
  }

  function renderHistory() {
    const list = downloadHistoryStore.getAll();
    historyCard.innerHTML = `
      <div class="bsm-between" style="margin-bottom:10px">
        <strong style="font-size:13.5px">本地下载记录 (${list.length})</strong>
        <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-clear-hist>清空记录</button>
      </div>
      ${
        list.length
          ? `<table class="bsm-table">
              <thead><tr><th>编号</th><th>标题</th><th>UP 主</th><th>来源与状态</th><th>时间</th></tr></thead>
              <tbody>
                ${list.map((h) => `
                  <tr>
                    <td>${escapeHTML(h.id)}</td>
                    <td>${h.url ? `<a href="${escapeHTML(h.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(h.title)}</a>` : escapeHTML(h.title)}</td>
                    <td class="bsm-muted">${escapeHTML(h.author || '-')}</td>
                    <td class="bsm-muted">${escapeHTML(h.source || '批量队列')} · ${h.submitted ? '已提交' : '完成'}</td>
                    <td>${formatDate(h.downloadTime, 'YYYY-MM-DD HH:mm')}</td>
                  </tr>`).join('')}
              </tbody>
            </table>`
          : '<div class="bsm-empty-box">暂无下载记录</div>'
      }
    `;
    historyCard.querySelector('[data-clear-hist]')?.addEventListener('click', async () => {
      if (!await confirmDialog('清空记录', '清除全部本地下载记录？不删除文件。', { danger: true })) return;
      downloadHistoryStore.clear();
      showToast('已清空下载记录', 'info');
      renderHistory();
    });
  }

  function activateSubTab(tabId) {
    subTab = ['current', 'queue', 'history', 'config'].includes(tabId) ? tabId : 'current';
    tabs.setActive(subTab, { silent: true });
    for (const panel of view.querySelectorAll('[data-subpanel]')) {
      panel.hidden = panel.dataset.subpanel !== subTab;
    }
    setHeaderStatus?.('');
    if (subTab === 'current') syncCurrentRoute();
    else if (subTab === 'queue') renderQueue();
    else if (subTab === 'history') renderHistory();
  }

  const tabs = createSegmentedTabs({
    ariaLabel: '下载中心子视图',
    tabs: [
      { id: 'current', label: '当前页视频' },
      { id: 'queue', label: '批量队列' },
      { id: 'history', label: '下载记录' },
      { id: 'config', label: '下载设置' },
    ],
    active: subTab,
    onChange: activateSubTab,
  });
  setHeaderTabs?.(tabs.el);

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    renderQueue();
  });

  view.addEventListener('change', (ev) => {
    const id = ev.target?.dataset?.toggleId;
    if (id) batchDownloadQueue.setSelected(id, ev.target.checked);
  });

  view.addEventListener('click', async (ev) => {
    const act = ev.target?.closest?.('[data-act]')?.dataset?.act;
    if (!act) return;
    const state = batchDownloadQueue.getSnapshot();
    const filtered = state.items.filter((it) => {
      if (!search.trim()) return true;
      const kw = search.trim().toLowerCase();
      return String(it.title || '').toLowerCase().includes(kw) || String(it.author || '').toLowerCase().includes(kw) || String(it.id || '').toLowerCase().includes(kw);
    });
    if ((act === 'start' || act === 'retry-failed') && search.trim()) {
      const retry = act === 'retry-failed';
      const visible = filtered.filter(({ id }) => retry ? state.failedItems[id] :
        state.selectedIds.has(id) && !state.downloadedIds.has(id)).length;
      const total = retry ? state.counts.failed : state.counts.pending;
      if (total > visible && !await confirmDialog('确认下载范围',
        `即将处理 ${total} 条，其中 ${total - visible} 条被搜索条件隐藏。继续下载全部任务？`)) return;
    }
    if (act === 'start') {
      batchDownloadQueue.start({ concurrency, format, quality, kind }).catch((err) => showToast(err.message, 'error'));
    } else if (act === 'toggle-pause') {
      if (state.paused) batchDownloadQueue.resume();
      else batchDownloadQueue.pause();
    } else if (act === 'stop') {
      batchDownloadQueue.stop();
    } else if (act === 'retry-failed') {
      batchDownloadQueue.start({ concurrency, format, quality, kind, onlyFailed: true }).catch((err) => showToast(err.message, 'error'));
    } else if (act === 'clear') {
      if (state.items.length && await confirmDialog('清空队列', '移除队列中所有作品？保留下载历史及已处理标记。')) batchDownloadQueue.clearQueue();
    } else if (act === 'reset-progress') {
      if (await confirmDialog('重置下载进度', '确定清除当前队列的已完成与失败标记？', { danger: true })) {
        batchDownloadQueue.resetProgress();
      }
    } else if (act === 'sel-all') {
      batchDownloadQueue.selectMany(filtered.map((it) => it.id), true);
    } else if (act === 'sel-none') {
      batchDownloadQueue.selectMany(filtered.map((it) => it.id), false);
    }
  });

  batchDownloadQueue.on('change', () => {
    if (subTab === 'queue') renderQueue();
  });

  activateSubTab(subTab);

  return {
    onRouteChange() { if (subTab === 'current') syncCurrentRoute(); },
    onOpen(options) {
      if (options?.tab) activateSubTab(options.tab);
      else if (subTab === 'current') syncCurrentRoute();
      else if (subTab === 'queue') renderQueue();
      else if (subTab === 'history') renderHistory();
    },
    focusSearch() {
      if (subTab !== 'queue') return false;
      searchInput.focus();
      searchInput.select();
      return true;
    },
  };
}
