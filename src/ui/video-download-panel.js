import { downloadHistoryStore } from '../modules/batch-download.js';
import { gmStore } from '../core/storage.js';
import { copyToClipboard } from '../core/utils.js';
import { loadVideoDownloadContext, loadVideoDownloadStreams, loadVideoDownloadSubtitles } from '../modules/video-download.js';
import {
  deliverVideoDownload, getVideoDownloadCaption, saveVideoDownloadBlob, validateVideoRpcEndpoint,
  videoAriaCommand, videoDownloadName, videoDownloadZip,
} from '../modules/video-download-files.js';
import { mergeVideoDownload } from '../modules/video-download-merge.js';
import { loadVideoQueueFiles, runVideoDownloadQueue, selectedVideoDownloadFiles } from '../modules/video-download-queue.js';

const VIDEO_DOWNLOAD_PREFS_KEY = 'bsm:video-download';
const VIDEO_BATCH_LIMIT = 100;
const VIDEO_DOWNLOAD_DEFAULTS = {
  method: 'browser', template: '', endpoint: 'http://127.0.0.1:6800/jsonrpc', token: '', dir: '',
};

export function createVideoDownloadPanel(view, getCurrentHref = () => location.href) {
  view.innerHTML = `
    <fieldset class="bsm-video-fields">
      <legend class="bsm-video-sr-only">下载选项</legend>
      <div class="bsm-video-context">
        <strong data-download-title></strong>
        <button type="button" class="bsm-btn bsm-btn-sm" data-action="refresh">刷新资源</button>
      </div>
      <label data-part-field>分 P / 剧集 <select class="bsm-select" data-part></select></label>
      <div class="bsm-form-grid" data-media-fields>
        <label>格式 <select class="bsm-select" data-format>
          <option value="mp4">MP4</option><option value="dash">DASH（分轨）</option><option value="flv">FLV</option>
        </select></label>
        <label data-quality-field hidden>请求清晰度 <select class="bsm-select" data-quality>
          <option value="80">1080P</option><option value="64">720P</option><option value="32">480P</option>
          <option value="16">360P</option><option value="112">1080P 高码率</option>
          <option value="116">1080P 60帧</option><option value="120">4K</option><option value="127">8K</option>
        </select></label>
        <label data-video-field>视频清晰度 <select class="bsm-select" data-video></select></label>
        <label data-audio-field>音轨 <select class="bsm-select" data-audio></select></label>
      </div>
      <p class="bsm-video-note" data-track-status hidden></p>
      <div class="bsm-video-actions">
        <button type="button" class="bsm-btn bsm-btn-primary" data-action="video">下载视频</button>
        <button type="button" class="bsm-btn" data-action="audio">下载音频</button>
        <button type="button" class="bsm-btn" data-action="merge">合并下载</button>
      </div>
      <div class="bsm-video-actions">
        <button type="button" class="bsm-btn bsm-btn-sm" data-action="links">复制直链</button>
        <button type="button" class="bsm-btn bsm-btn-sm" data-action="command">复制 aria2 命令</button>
      </div>
      <div class="bsm-video-captions">
        <label data-subtitle-field>字幕语言 <select class="bsm-select" data-subtitle></select></label>
        <div class="bsm-video-actions">
          <button type="button" class="bsm-btn bsm-btn-sm" data-action="subtitle">下载字幕</button>
          <button type="button" class="bsm-btn bsm-btn-sm" data-action="danmaku">下载弹幕</button>
        </div>
      </div>
      <details class="bsm-video-details" data-batch hidden>
        <summary>批量下载 <span class="bsm-video-note" data-batch-count></span></summary>
        <div class="bsm-video-actions">
          <button type="button" class="bsm-btn bsm-btn-sm" data-action="select-all">全选</button>
          <button type="button" class="bsm-btn bsm-btn-sm" data-action="select-none">清空</button>
        </div>
        <div class="bsm-video-parts" data-batch-parts></div>
        <label>批量内容 <select class="bsm-select" data-batch-kind>
          <option value="both">视频和音频</option><option value="video">仅视频</option><option value="audio">仅音频</option>
          <option value="subtitle">字幕 ZIP</option><option value="danmaku">弹幕 ZIP</option>
        </select></label>
        <button type="button" class="bsm-btn bsm-btn-primary" data-action="batch">开始批量下载</button>
      </details>
      <details class="bsm-video-details" data-advanced>
        <summary>下载设置</summary><span role="status"></span>
        <label>下载方式 <select class="bsm-select" data-method>
          <option value="browser">浏览器</option><option value="blob">Blob（内存）</option><option value="rpc">本机 aria2 / Motrix</option>
        </select></label>
        <label>文件名模板 <input type="text" class="bsm-input" data-template maxlength="160" placeholder="默认按视频标题命名"></label>
        <p class="bsm-video-note">可用变量 {title}、{part}、{p}、{bv}、{av}、{ep}、{cid}</p>
        <div data-rpc hidden>
          <label>JSON-RPC 地址 <input type="url" class="bsm-input" data-endpoint></label>
          <label>RPC 密钥 <input type="password" class="bsm-input" data-token autocomplete="off" placeholder="留空使用已保存的密钥"></label>
          <label>保存目录 <input type="text" class="bsm-input" data-dir placeholder="使用下载器默认目录"></label>
          <div class="bsm-video-actions">
            <button type="button" class="bsm-btn bsm-btn-sm" data-action="save-rpc">保存 RPC 设置</button>
            <button type="button" class="bsm-btn bsm-btn-sm" data-action="clear-token">清除密钥</button>
          </div>
        </div>
      </details>
    </fieldset>
    <div class="bsm-video-feedback">
      <p class="bsm-video-note" role="status" data-download-status></p>
      <progress aria-label="当前文件进度" max="100" hidden></progress>
      <ul class="bsm-video-results" data-results hidden></ul>
      <div class="bsm-video-actions">
        <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-action="cancel" hidden>停止下载</button>
        <button type="button" class="bsm-btn bsm-btn-sm" data-action="retry" hidden>重试未完成项</button>
      </div>
    </div>
  `;
  const advanced = view.querySelector('[data-advanced]');
  const query = selector => view.querySelector(selector) || advanced.querySelector(selector);
  const button = action => query(`[data-action="${action}"]`);
  const partSelect = query('[data-part]');
  const formatSelect = query('[data-format]');
  const qualitySelect = query('[data-quality]');
  const videoSelect = query('[data-video]');
  const audioSelect = query('[data-audio]');
  const subtitleSelect = query('[data-subtitle]');
  const methodSelect = query('[data-method]');
  const templateInput = query('[data-template]');
  const tokenInput = query('[data-token]');
  const endpointInput = query('[data-endpoint]');
  const dirInput = query('[data-dir]');
  const status = query('[data-download-status]');
  const progress = query('progress');
  const results = query('[data-results]');
  const fieldset = query('fieldset');
  const batchParts = query('[data-batch-parts]');
  const prefs = { ...VIDEO_DOWNLOAD_DEFAULTS, ...gmStore.get(VIDEO_DOWNLOAD_PREFS_KEY, {}) };

  let route;
  let context;
  let streams;
  let subtitles = [];
  let picked = new Set();
  let generation = 0;
  let resourceRequest;
  let loadingContext = false;
  let loadingTracks = false;
  let subtitlePartId;
  let active;
  let lastJob;
  let deferredRoute;

  const selectedPart = () => context?.parts.find(part => part.id === partSelect.value);
  const selectedVideo = () => videoSelect.value === '' ? null : streams?.video[videoSelect.value];
  const selectedAudio = () => audioSelect.value === '' ? null : streams?.audio[audioSelect.value];
  const selectedSubtitle = () => subtitleSelect.value === '' ? null : subtitles[subtitleSelect.value];
  const format = () => formatSelect.value;
  const savePrefs = () => gmStore.set(VIDEO_DOWNLOAD_PREFS_KEY, prefs);
  methodSelect.value = prefs.method;
  templateInput.value = prefs.template;
  endpointInput.value = prefs.endpoint;
  dirInput.value = prefs.dir;

  const setStatus = (message, loaded, total) => {
    if (status.textContent !== message) status.textContent = message;
    progress.hidden = !total;
    if (total) progress.value = Math.min(100, Number(loaded || 0) * 100 / total);
  };

  function syncControls() {
    const dash = format() === 'dash';
    for (const option of formatSelect.options) option.disabled = route?.type === 'cheese' && option.value !== 'dash';
    const media = dash ? selectedVideo() || selectedAudio() : streams?.file?.extension === format();
    query('[data-quality-field]').hidden = dash;
    query('[data-video-field]').hidden = !dash;
    query('[data-audio-field]').hidden = !dash;
    query('[data-rpc]').hidden = methodSelect.value !== 'rpc';
    query('[data-part-field]').hidden = !context;
    query('[data-media-fields]').hidden = !context;
    query('[data-subtitle-field]').hidden = !subtitles.length;
    query('[data-batch]').hidden = !(context?.parts.length > 1);
    query('[data-batch-kind]').options[2].disabled = !dash;
    if (!dash && query('[data-batch-kind]').value === 'audio') query('[data-batch-kind]').value = 'both';
    query('[data-batch-count]').textContent = `已选 ${picked.size} / ${context?.parts.length || 0}`;
    fieldset.disabled = Boolean(active);
    partSelect.disabled = loadingContext;
    button('refresh').disabled = loadingContext;
    button('cancel').hidden = !active;
    button('retry').hidden = Boolean(active) || !lastJob?.jobs.some(job => job.status !== 'done');
    button('video').disabled = dash ? !selectedVideo() : !media;
    button('audio').hidden = !dash;
    button('audio').disabled = !selectedAudio();
    button('merge').hidden = !dash;
    button('merge').disabled = !(selectedVideo() && selectedAudio());
    button('links').disabled = !media;
    button('command').disabled = !media;
    button('subtitle').disabled = !selectedSubtitle();
    button('danmaku').disabled = loadingTracks || !selectedPart();
    button('batch').disabled = !picked.size || picked.size > VIDEO_BATCH_LIMIT || loadingTracks;
    button('batch').title = picked.size > VIDEO_BATCH_LIMIT ? '每批最多 ' + VIDEO_BATCH_LIMIT + ' 项' : '';
  }

  function replaceOptions(select, items, label, value, fallback = '暂无可用资源') {
    if (!items.length) select.replaceChildren(new Option(fallback, ''));
    else select.replaceChildren(...items.map((item, index) => new Option(label(item), value(item, index))));
  }

  function renderTracks() {
    replaceOptions(videoSelect, streams?.video || [], row => row.label, (_, index) => index);
    replaceOptions(audioSelect, streams?.audio || [], row => row.label, (_, index) => index);
    const aacIndex = streams?.audio.findIndex(row => row.extension === 'm4a') ?? -1;
    if (aacIndex >= 0) audioSelect.value = String(aacIndex);
    replaceOptions(subtitleSelect, subtitles, row => row.label, (_, index) => index, '暂无字幕');
    const trackStatus = query('[data-track-status]');
    trackStatus.hidden = format() === 'dash' || !streams?.file;
    trackStatus.textContent = streams?.file
      ? `实际返回 ${streams.file.extension.toUpperCase()} · ${streams.file.label}${streams.file.segments.length > 1 ? ` · ${streams.file.segments.length} 个片段` : ''}`
      : '';
    syncControls();
  }

  function renderParts() {
    replaceOptions(partSelect, context?.parts || [], part => part.title, part => part.id);
    if (context) partSelect.value = context.currentId;
    query('[data-download-title]').textContent = context?.title || '';
    const partRows = (context?.parts || []).map(part => {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = picked.has(part.id);
      checkbox.dataset.partId = part.id;
      label.append(checkbox, document.createTextNode(part.title));
      return label;
    });
    batchParts.replaceChildren(...partRows);
    syncControls();
  }

  function getPageState() {
    const pageWindow = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    return pageWindow.__INITIAL_STATE__ || {};
  }

  const startResourceRequest = () => {
    resourceRequest?.abort();
    resourceRequest = new AbortController();
    return resourceRequest.signal;
  };

  const currentRequest = version => version === generation && route?.href === getCurrentHref();

  async function refreshTracks() {
    const part = selectedPart();
    if (!part) return;
    const currentFormat = format();
    const quality = Number(qualitySelect.value);
    const version = ++generation;
    const signal = startResourceRequest();
    const reuseSubtitles = subtitlePartId === part.id;
    streams = null;
    if (!reuseSubtitles) subtitles = [];
    loadingTracks = true;
    renderTracks();
    setStatus('正在读取可用资源…');
    try {
      const [media, captions] = await Promise.allSettled([
        loadVideoDownloadStreams(part, currentFormat, quality, undefined, signal),
        reuseSubtitles ? subtitles : loadVideoDownloadSubtitles(part, undefined, signal),
      ]);
      if (!currentRequest(version)) return;
      streams = media.status === 'fulfilled' ? media.value : null;
      subtitles = captions.status === 'fulfilled' ? captions.value : [];
      subtitlePartId = captions.status === 'fulfilled' ? part.id : null;
      const messages = [];
      if (media.status === 'rejected') messages.push(media.reason.message);
      else if (currentFormat === 'dash' && !streams.video.length && !streams.audio.length) messages.push('B 站未返回 DASH 音视频轨');
      else if (currentFormat !== 'dash' && streams.file?.extension !== currentFormat) {
        messages.push('此播放项未返回所选格式，可切换格式后重试');
      }
      if (captions.status === 'rejected') messages.push('字幕信息暂不可用，可刷新资源重试');
      else if (!subtitles.length) messages.push('当前播放项没有可下载的字幕');
      setStatus(messages.join('。'));
    } finally {
      if (currentRequest(version)) {
        loadingTracks = false;
        renderTracks();
      }
    }
  }

  async function ensureContext({ force = false } = {}) {
    if (!route || loadingContext || active) return;
    if (context && !force) return;
    const requestRoute = route;
    const version = ++generation;
    const signal = startResourceRequest();
    loadingContext = true;
    context = null;
    picked = new Set();
    streams = null;
    subtitles = [];
    subtitlePartId = null;
    renderParts();
    renderTracks();
    setStatus('正在识别当前视频…');
    try {
      const data = await loadVideoDownloadContext(requestRoute, getPageState(), undefined, signal);
      if (!currentRequest(version)) return;
      context = data;
      picked = new Set([context.currentId]);
      renderParts();
    } catch (error) {
      if (currentRequest(version)) setStatus(`${error.message}。可点击「刷新资源」重试。`);
    } finally {
      if (currentRequest(version)) {
        loadingContext = false;
        syncControls();
      }
    }
    if (currentRequest(version) && context) await refreshTracks();
  }

  function renderJobs(group) {
    if (group !== lastJob) return;
    results.hidden = false;
    for (const job of group.jobs) {
      const text = { pending: '待处理', running: '处理中', failed: '失败', done: group.settings.method === 'rpc'
        && !['subtitle', 'danmaku', 'merge'].includes(group.settings.kind) ? '已提交给下载器' : '完成' }[job.status];
      job.row.textContent = `${job.part.title} · ${text}${job.error ? `，${job.error}` : ''}`;
      job.row.dataset.status = job.status;
    }
  }

  async function runJobs(group) {
    if (active || !group || route?.href !== getCurrentHref()) return;
    if (group.settings.method === 'rpc' && !['subtitle', 'danmaku', 'merge'].includes(group.settings.kind)) {
      try {
        validateVideoRpcEndpoint(group.settings.rpc.endpoint);
      } catch (error) {
        setStatus(error.message);
        return;
      }
    }
    const controller = new AbortController();
    active = controller;
    lastJob = group;
    results.replaceChildren(...group.jobs.map(job => job.row));
    renderJobs(group);
    syncControls();
    const report = (message, loaded, total) => {
      if (active === controller && group === lastJob) setStatus(message, loaded, total);
    };
    const { signal } = controller;
    const settings = group.settings;
    const sourceHref = route.href;

    try {
      const { paused } = await runVideoDownloadQueue(group.jobs, async job => {
        report(`处理：${job.part.title}`);
        if (settings.kind === 'subtitle' || settings.kind === 'danmaku') {
          const isSubtitle = settings.kind === 'subtitle';
          let subtitle = job.subtitle;
          if (isSubtitle && !subtitle) {
            const available = await loadVideoDownloadSubtitles(job.part, undefined, signal);
            subtitle = available.find(row => row.language === settings.language) || available[0];
            if (!subtitle) throw new Error('该播放项没有可下载的字幕');
          }
          const text = await getVideoDownloadCaption(job.part, subtitle, signal);
          signal.throwIfAborted();
          const name = isSubtitle ? `${job.name}.vtt` : `${job.name}.ass`;
          if (settings.batch) group.captions.set(name, text);
          else saveVideoDownloadBlob(new Blob([text], { type: isSubtitle ? 'text/vtt' : 'text/ass' }), name);
          return;
        }

        const files = job.initialFiles || await loadVideoQueueFiles(job.part, { ...settings, name: job.name }, signal);
        job.initialFiles = null;
        signal.throwIfAborted();
        if (settings.kind === 'merge') {
          const blob = await mergeVideoDownload(files[0], files[1], signal, report);
          signal.throwIfAborted();
          saveVideoDownloadBlob(blob, `${job.name}.mp4`);
          return;
        }

        for (const file of files) {
          if (job.completed.has(file.key)) continue;
          const previous = job.rpcTasks.get(file.key);
          if (settings.method === 'rpc') {
            file.gid = previous?.gid || Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');
            file.rpcAttempted = previous?.rpcAttempted;
            job.rpcTasks.set(file.key, file);
          }
          await deliverVideoDownload(file, settings.method, {
            rpc: settings.rpc, signal, onProgress: (loaded, total) => report(`下载：${file.name}`, loaded, total),
          });
          job.completed.add(file.key);
        }
      }, { signal, onChange: job => {
        renderJobs(group);
        if (job.status === 'done') {
          const rpc = settings.method === 'rpc' && !['subtitle', 'danmaku', 'merge'].includes(settings.kind);
          downloadHistoryStore.add({ id: job.part.id + ':' + settings.kind, title: job.name, url: sourceHref,
            source: '当前视频', submitted: rpc });
        }
      } });
      if (group !== lastJob) return;
      const done = group.jobs.filter(job => job.status === 'done').length;
      if (group.captions.size > group.savedCaptions) {
        saveVideoDownloadBlob(videoDownloadZip(group.captions), `${group.zipName}.zip`);
        group.savedCaptions = group.captions.size;
      }
      const state = paused ? '遇到 B 站限流，队列已暂停'
        : signal.aborted ? '已停止队列' : done === group.jobs.length ? '任务已处理' : '部分任务未完成';
      const detail = settings.kind === 'merge' && !done && !signal.aborted ? '。可分别下载视频和音频' : '';
      report(`${state}（${done} / ${group.jobs.length}）${detail}`);
    } catch (error) {
      report(error.message);
    } finally {
      if (active === controller) {
        active = null;
        syncControls();
        if (deferredRoute) {
          const next = deferredRoute;
          deferredRoute = null;
          setRoute(next.route, next.open);
        }
      }
    }
  }

  function handleStart(kind, batch = false) {
    if (active || !context || loadingTracks || route?.href !== getCurrentHref()) return;
    const parts = batch ? context.parts.filter(part => picked.has(part.id)) : [selectedPart()].filter(Boolean);
    if (!parts.length || parts.length > VIDEO_BATCH_LIMIT) return;
    if (batch && format() !== 'dash' && kind === 'audio') {
      setStatus('仅音频需要使用 DASH 格式');
      return;
    }
    const settings = {
      batch, kind, format: format(), method: methodSelect.value,
      quality: format() === 'dash' ? (selectedVideo()?.quality || 0) : (batch ? Number(qualitySelect.value) : streams?.file?.quality || 0),
      videoChoice: selectedVideo(), audioChoice: selectedAudio(), language: selectedSubtitle()?.language,
      rpc: { endpoint: prefs.endpoint, token: prefs.token, dir: prefs.dir },
    };
    try {
      const names = new Set();
      const jobs = parts.map(part => {
        const base = videoDownloadName(context, part, templateInput.value);
        let name = names.has(base.toLowerCase()) ? `${base} [${part.epId || part.cid}]` : base;
        for (let index = 2; names.has(name.toLowerCase()); index++) name = base + ' (' + index + ')';
        names.add(name.toLowerCase());
        const job = { part, name, status: 'pending', completed: new Set(), rpcTasks: new Map(), row: document.createElement('li') };
        if (!batch && kind === 'subtitle') job.subtitle = selectedSubtitle();
        else if (!batch && kind !== 'danmaku') {
          job.initialFiles = selectedVideoDownloadFiles(streams, { ...settings, video: selectedVideo(), audio: selectedAudio(), name });
        }
        return job;
      });
      const zipName = videoDownloadName({ ...context, parts: [parts[0]] }, parts[0]) + (kind === 'subtitle' ? '-字幕' : '-弹幕');
      void runJobs({ jobs, settings, zipName, captions: new Map(), savedCaptions: 0 });
    } catch (error) {
      setStatus(error.message);
    }
  }

  async function copyFiles(asCommand) {
    if (!context || !streams || route?.href !== getCurrentHref()) return;
    try {
      const part = selectedPart();
      const video = selectedVideo();
      const audio = selectedAudio();
      const files = selectedVideoDownloadFiles(streams, {
        format: format(), video, audio, kind: video && audio ? 'both' : audio ? 'audio' : 'video',
        name: videoDownloadName(context, part, templateInput.value),
      });
      const copied = await copyToClipboard(files.map(file => asCommand ? videoAriaCommand(file) : file.urls[0]).join('\n'));
      setStatus(copied ? (asCommand ? '已复制 aria2 命令' : '已复制直链') : '复制失败，请检查剪贴板权限');
    } catch (error) {
      setStatus(error.message);
    }
  }

  for (const select of [partSelect, formatSelect, qualitySelect]) select.addEventListener('change', () => void refreshTracks());
  for (const select of [videoSelect, audioSelect, subtitleSelect]) select.addEventListener('change', syncControls);
  templateInput.addEventListener('change', () => { prefs.template = templateInput.value; savePrefs(); });
  methodSelect.addEventListener('change', () => { prefs.method = methodSelect.value; savePrefs(); syncControls(); });
  batchParts.addEventListener('change', ({ target }) => {
    const id = target.dataset.partId;
    if (!id) return;
    if (target.checked) picked.add(id);
    else picked.delete(id);
    syncControls();
  });
  button('select-all').addEventListener('click', () => {
    picked = new Set(context.parts.slice(0, VIDEO_BATCH_LIMIT).map(part => part.id));
    for (const checkbox of batchParts.querySelectorAll('input')) checkbox.checked = picked.has(checkbox.dataset.partId);
    if (context.parts.length > VIDEO_BATCH_LIMIT) setStatus(`每批最多 ${VIDEO_BATCH_LIMIT} 项，已选择前 ${VIDEO_BATCH_LIMIT} 项`);
    syncControls();
  });
  button('select-none').addEventListener('click', () => {
    picked.clear();
    for (const checkbox of batchParts.querySelectorAll('input')) checkbox.checked = false;
    syncControls();
  });
  button('refresh').addEventListener('click', () => void ensureContext({ force: true }));
  for (const kind of ['video', 'audio', 'merge', 'subtitle', 'danmaku']) {
    button(kind).addEventListener('click', () => handleStart(kind));
  }
  button('batch').addEventListener('click', () => handleStart(query('[data-batch-kind]').value, true));
  button('links').addEventListener('click', () => void copyFiles(false));
  button('command').addEventListener('click', () => void copyFiles(true));
  button('cancel').addEventListener('click', () => active?.abort());
  button('retry').addEventListener('click', () => void runJobs(lastJob));
  button('clear-token').addEventListener('click', () => {
    prefs.token = '';
    tokenInput.value = '';
    savePrefs();
    setStatus('已清除 RPC 密钥');
    advanced.querySelector('[role=status]').textContent = '已清除 RPC 密钥';
  });
  button('save-rpc').addEventListener('click', () => {
    try {
      prefs.endpoint = validateVideoRpcEndpoint(endpointInput.value.trim());
      prefs.dir = dirInput.value.trim();
      prefs.token = tokenInput.value || prefs.token;
      tokenInput.value = '';
      savePrefs();
      setStatus('已保存 RPC 设置');
      advanced.querySelector('[role=status]').textContent = '已保存 RPC 设置';
    } catch (error) {
      advanced.querySelector('[role=status]').textContent = error.message;
    }
  });

  function setRoute(nextRoute, open) {
    if (active) {
      deferredRoute = { route: nextRoute, open };
      return;
    }
    if (route?.href === nextRoute?.href) {
      if (open && !context) void ensureContext();
      return;
    }
    generation++;
    resourceRequest?.abort();
    lastJob = null;
    if (nextRoute?.type === 'cheese') formatSelect.value = 'dash';
    else if (route?.type === 'cheese') formatSelect.value = 'mp4';
    route = nextRoute;
    context = null;
    loadingContext = false;
    loadingTracks = false;
    streams = null;
    subtitles = [];
    subtitlePartId = null;
    picked.clear();
    results.replaceChildren();
    results.hidden = true;
    renderParts();
    renderTracks();
    setStatus('');
    if (open) void ensureContext();
  }

  return {
    setRoute,
    advanced,
    open: () => void ensureContext(),
    openSettings() {
      const details = advanced;
      details.open = true;
      details.querySelector('summary').focus();
    },

  };
}
