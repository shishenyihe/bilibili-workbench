import { gmStore } from '../core/storage.js';
import { getDownloadRoute, loadVideoDownloadContext } from './video-download.js';
import { deliverVideoDownload, videoDownloadName } from './video-download-files.js';
import { loadVideoQueueFiles } from './video-download-queue.js';

export const BSM_DOWNLOAD_HISTORY_KEY = 'bsm:download_history';
const BATCH_VIDEO_DOWNLOAD_PREFS_KEY = 'bsm:video-download';
const MAX_HISTORY = 300;

export const downloadHistoryStore = {
  getAll() {
    const list = gmStore.get(BSM_DOWNLOAD_HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  },
  add(entry) {
    const id = String(entry?.id || entry?.bvid || entry?.avid || '').trim();
    if (!id) return;
    const prev = this.getAll().filter((it) => String(it.id) !== id);
    const next = [
      {
        id,
        title: String(entry.title || id),
        author: String(entry.author || ''),
        source: entry.source || '批量队列',
        submitted: Boolean(entry.submitted),
        url: String(entry.url || ''),
        downloadTime: Date.now(),
      },
      ...prev,
    ].slice(0, MAX_HISTORY);
    gmStore.set(BSM_DOWNLOAD_HISTORY_KEY, next);
  },
  clear() {
    gmStore.set(BSM_DOWNLOAD_HISTORY_KEY, []);
  },
};

function normalizeQueueVideo(item) {
  const bvid = String(item?.bvid || item?.bv_id || '').trim();
  const avid = String(item?._avid || item?.id || '').trim();
  const key = bvid || (avid ? `av${avid}` : '');
  if (!key) return null;
  const href = item?.url || `https://www.bilibili.com/video/${key}`;
  return {
    id: key,
    bvid,
    avid,
    title: String(item?._displayTitle || item?.title || key).trim(),
    author: String(item?._displayAuthor || item?.upper?.name || '').trim(),
    duration: Number(item?.duration || 0),
    href,
  };
}

class BilibiliBatchDownloadQueue {
  constructor() {
    this.items = [];
    this.selectedIds = new Set();
    this.downloadedIds = new Set();
    this.failedItems = {};
    this.itemStatuses = {};
    this.logs = [];
    this.running = false;
    this.paused = false;
    this.concurrency = 2;
    this.format = 'mp4';
    this.quality = 80;
    this.kind = 'both';
    this.submittedIds = new Set();
    this._abort = null;
    this._listeners = new Set();
    this._totalInRun = 0;
    this._doneInRun = 0;
  }

  on(event, fn) {
    if (event !== 'change' || typeof fn !== 'function') return () => {};
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit() {
    for (const fn of this._listeners) {
      try { fn(this.getSnapshot()); } catch { /* ignore */ }
    }
  }

  _log(message) {
    this.logs.push({ time: Date.now(), message: String(message) });
    if (this.logs.length > 200) this.logs.shift();
    this._emit();
  }

  addItems(rawItems, { select = true } = {}) {
    const existing = new Set(this.items.map((it) => it.id));
    let added = 0;
    for (const raw of Array.isArray(rawItems) ? rawItems : []) {
      const normalized = normalizeQueueVideo(raw);
      if (!normalized) continue;
      if (select) this.selectedIds.add(normalized.id);
      if (existing.has(normalized.id)) continue;
      existing.add(normalized.id);
      this.items.push(normalized);
      if (!this.itemStatuses[normalized.id]) {
        this.itemStatuses[normalized.id] = this.downloadedIds.has(normalized.id) ? 'success' : 'pending';
      }
      added++;
    }
    if (added === 0) this._emit();
    if (added > 0) {
      this._log(`已加入 ${added} 条视频到批量下载队列`);
      this._emit();
    }
    return added;
  }

  setSelected(id, checked) {
    if (checked) this.selectedIds.add(id);
    else this.selectedIds.delete(id);
    this._emit();
  }

  selectMany(ids, checked) {
    for (const id of ids) {
      if (checked) this.selectedIds.add(id);
      else this.selectedIds.delete(id);
    }
    this._emit();
  }

  clearQueue() {
    if (this.running) return;
    this.items = [];
    this.selectedIds.clear();
    this.failedItems = {};
    this.itemStatuses = {};
    this._totalInRun = 0;
    this._doneInRun = 0;
    this._emit();
  }

  resetProgress() {
    if (this.running) return;
    this.downloadedIds.clear();
    this.submittedIds.clear();
    this.failedItems = {};
    for (const it of this.items) this.itemStatuses[it.id] = 'pending';
    this._totalInRun = 0;
    this._doneInRun = 0;
    this._emit();
  }

  pause() {
    if (!this.running) return;
    this.paused = true;
    this._log('批量下载已暂停');
  }

  resume() {
    if (!this.running) return;
    this.paused = false;
    this._log('继续批量下载');
  }

  stop() {
    if (!this.running) return;
    this.paused = false;
    this._abort?.abort();
    this._log('正在停止批量下载...');
  }

  getSnapshot() {
    return {
      items: [...this.items],
      selectedIds: new Set(this.selectedIds),
      downloadedIds: new Set(this.downloadedIds),
      failedItems: { ...this.failedItems },
      itemStatuses: { ...this.itemStatuses },
      logs: [...this.logs],
      running: this.running,
      paused: this.paused,
      concurrency: this.concurrency,
      format: this.format,
      submittedIds: new Set(this.submittedIds),
      counts: {
        total: this.items.length,
        selected: this.selectedIds.size,
        pending: this.items.filter(it => this.selectedIds.has(it.id) && !this.downloadedIds.has(it.id)).length,
        submitted: this.items.filter(it => this.submittedIds.has(it.id)).length,
        downloaded: this.items.filter(it => this.downloadedIds.has(it.id)).length,
        failed: Object.keys(this.failedItems).length,
        totalInRun: this._totalInRun,
        doneInRun: this._doneInRun,
      },
    };
  }

  async _waitIfPaused(signal) {
    while (this.paused && !signal.aborted) {
      await new Promise((r) => setTimeout(r, 250));
    }
    signal.throwIfAborted();
  }

  async start({ concurrency = 2, format = 'mp4', quality = 80, kind = 'both', onlyFailed = false } = {}) {
    if (this.running) return;
    const targets = this.items.filter((it) => {
      if (onlyFailed) return Boolean(this.failedItems[it.id]);
      return this.selectedIds.has(it.id) && !this.downloadedIds.has(it.id);
    });
    if (!targets.length) {
      this._log('没有需要下载的选中视频');
      return;
    }

    const prefs = {
      method: 'browser',
      template: '',
      endpoint: 'http://127.0.0.1:6800/jsonrpc',
      token: '',
      dir: '',
      ...(gmStore.get(BATCH_VIDEO_DOWNLOAD_PREFS_KEY, {}) || {}),
    };

    this.concurrency = Math.max(1, Math.min(3, Number(concurrency) || 2));
    this.format = format;
    this.kind = format === 'dash' ? kind : 'video';
    this.quality = Number(quality) || 0;
    this.running = true;
    this.paused = false;
    this._abort = new AbortController();
    const { signal } = this._abort;
    this._totalInRun = targets.length;
    this._doneInRun = 0;
    this._log(`开始批量下载 ${targets.length} 条视频（并发 ${this.concurrency}，格式 ${this.format.toUpperCase()}）`);

    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length && !signal.aborted) {
        const item = targets[cursor++];
        try {
          await this._waitIfPaused(signal);
          this.itemStatuses[item.id] = 'running';
          delete this.failedItems[item.id];
          this._emit();

          const route = getDownloadRoute(item.href);
          if (!route) throw new Error('无法解析视频地址');
          const ctx = await loadVideoDownloadContext(route, {}, undefined, signal);
          const part = ctx.parts.find((p) => p.id === ctx.currentId) || ctx.parts[0];
          if (!part) throw new Error('未找到可用分 P');

          const baseName = videoDownloadName(ctx, part, prefs.template || '');
          const files = await loadVideoQueueFiles(part, {
            kind: this.kind,
            format: this.format,
            quality: this.quality,
            name: baseName,
          }, signal);
          signal.throwIfAborted();

          for (const file of files) {
            await deliverVideoDownload(file, prefs.method, {
              rpc: { endpoint: prefs.endpoint, token: prefs.token, dir: prefs.dir },
              signal,
            });
          }

          const submitted = prefs.method === 'rpc';
          if (submitted) this.submittedIds.add(item.id);
          this.downloadedIds.add(item.id);
          this.itemStatuses[item.id] = 'success';
          downloadHistoryStore.add({ submitted, id: item.id, title: item.title, author: item.author, url: item.href });
          this._log(`${submitted ? '已提交下载器' : '已完成'}：${item.title.slice(0, 32)}`);
        } catch (err) {
          if (signal.aborted || err?.name === 'AbortError') {
            this.itemStatuses[item.id] = 'pending';
            break;
          }
          this.itemStatuses[item.id] = 'failed';
          this.failedItems[item.id] = { message: err?.message || '下载失败' };
          this._log(`失败：${item.title.slice(0, 24)} (${err?.message || '未知错误'})`);
        } finally {
          this._doneInRun++;
          this._emit();
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(this.concurrency, targets.length) }, () => worker()));
    } finally {
      this.running = false;
      this.paused = false;
      this._abort = null;
      this._log(`本批${signal.aborted ? '已停止' : '结束'}：${prefs.method === 'rpc' ? '已提交' : '完成'} ${targets.filter(it => this.downloadedIds.has(it.id)).length}，失败 ${targets.filter(it => this.failedItems[it.id]).length}`);
      this._emit();
    }
  }
}

export const batchDownloadQueue = new BilibiliBatchDownloadQueue();
