import {
  bv2av,
  escapeHTML,
  formatDate,
  formatDuration,
  formatNumber,
  getCurrentFavFidFromURL,
  normalizeImgUrl,
} from '../core/utils.js';
import { settingsStore } from '../core/storage.js';
import { biliGet, isRateLimitError } from '../core/http.js';
import {
  applyNativeCardFix,
  extractBvidFromCard,
  findNativeFavRoot,
  fixInvalidVideos,
  getNativeCurrentPage,
  isFavlistPage,
  isHiddenVideoItem,
  isInvalidVideoItem,
} from './fav-fix.js';
import {
  adaptiveCopyOrMove,
  batchDeleteResources,
  getUserFavLists,
} from './fav-classifier.js';
import { getSelfMid } from '../core/wbi.js';
import { confirmDialog, openModal, showToast } from '../ui/components.js';
import { computeRangeSelection, mergeCrossPageSelections } from './follow-pager.js';

let pagerPollTimer = null;
let pagerObserver = null;
let pagerMutationObserver = null;
let pagerBatchObserver = null;
let pagerBatchSyncTimer = null;
let pagerClickHandler = null;
let pagerContextTimer = null;
let pagerCooldownTimer = null;
let pagerLastLoadAt = 0;
let pagerReqSeq = 0;
let pagerDefaultFid = '';
let pagerBarEl = null;
let pagerSentinelEl = null;
let pagerRootEl = null;
let pagerBatchBarEl = null;
let pagerSelfMid = '';

const favPagerMediasByAid = new Map(); // avid -> { avid, bvid, title }
const favPagerSelectedAids = new Set();
let favPagerLastCheckedAid = '';

const pagerState = {
  contextKey: '',
  fid: '',
  order: 'mtime',
  keyword: '',
  startPage: 1,
  loadedPage: 1,
  totalCount: 0,
  hasMore: true,
  loading: false,
  paused: false,
  error: '',
  batchMode: false,
  seenBvids: new Set(),
};

function readNativeFavOrder() {
  if (typeof document === 'undefined') return 'mtime';
  const activeCandidates = document.querySelectorAll(
    '.fav-list-header-filter .vui_button--active, .fav-list-header-filter .vui_button--active-blue, .fav-filters .active, .be-dropdown-item.active, .radio-filter__item--active',
  );
  for (const el of activeCandidates) {
    const text = el.textContent?.trim() || '';
    if (text.includes('最多播放')) return 'view';
    if (text.includes('最近投稿')) return 'pubtime';
    if (text.includes('最近收藏')) return 'mtime';
  }
  return 'mtime';
}

function readNativeFavKeyword() {
  if (typeof document === 'undefined') return '';
  const input = document.querySelector(
    '.fav-list-main input[placeholder*="关键词"], .fav-list-header input[type="text"], .search-input input',
  );
  return String(input?.value || '').trim();
}

async function resolveCurrentPagerFid() {
  const fromUrl = getCurrentFavFidFromURL();
  if (fromUrl) return fromUrl;
  if (pagerDefaultFid) return pagerDefaultFid;
  try {
    const folders = await getUserFavLists();
    if (folders.length) {
      pagerDefaultFid = String(folders[0].id);
      return pagerDefaultFid;
    }
  } catch {
    // ignore
  }
  return '';
}

export async function fetchNativeFavPageWithOptions(fid, pn = 1, ps = 20, { order = 'mtime', keyword = '' } = {}) {
  const params = new URLSearchParams({
    media_id: String(fid),
    pn: String(pn),
    ps: String(ps),
    order: String(order || 'mtime'),
    type: '0',
    platform: 'web',
  });
  if (keyword) params.set('keyword', keyword);
  const res = await biliGet(`https://api.bilibili.com/x/v3/fav/resource/list?${params.toString()}`);
  if (Number(res?.code) !== 0) {
    throw new Error(res?.message || `加载第 ${pn} 页失败 (code=${res?.code})`);
  }
  return {
    info: res?.data?.info || null,
    medias: Array.isArray(res?.data?.medias) ? res.data.medias : [],
    hasMore: Boolean(res?.data?.has_more),
  };
}

function createPagedVideoCardElement(media, isNewUI, { fid, pn }) {
  const bvid = media.bvid || '';
  const avid = String(media.id || media.aid || (bvid ? bv2av(bvid) : ''));
  const href = bvid
    ? `https://www.bilibili.com/video/${encodeURIComponent(bvid)}`
    : `https://www.bilibili.com/video/av${encodeURIComponent(avid)}`;
  const hidden = isHiddenVideoItem(media);
  const invalid = isInvalidVideoItem(media);
  const playText = formatNumber(media.cnt_info?.play ?? 0);
  const danmakuText = formatNumber(media.cnt_info?.danmaku ?? 0);
  const durationText = formatDuration(media.duration || 0);
  const favDateText = media.fav_time ? `收藏于 ${formatDate(media.fav_time)}` : '';
  const upName = media.upper?.name || '未知UP主';

  const card = document.createElement(isNewUI ? 'div' : 'li');
  card.className = `bsm-paged-card${hidden ? ' is-hidden' : ''}${invalid && !isNewUI ? ' disabled' : ''}`;
  card.setAttribute('data-bsm-paged', '1');
  card.dataset.bsmFid = String(fid);
  card.dataset.bsmPn = String(pn);
  if (avid) card.setAttribute('data-bsm-avid', avid);
  if (bvid) card.setAttribute('data-aid', bvid);

  card.innerHTML = `
    <label class="bsm-fav-paged-check" title="批量选择（支持 Shift 区间连选）">
      <input type="checkbox" data-bsm-fav-paged-cb />
    </label>
    <a class="bsm-paged-cover-wrap" href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer">
      <img loading="lazy" src="${escapeHTML(normalizeImgUrl(media.cover))}" alt="" />
      <div class="bsm-paged-cover-stats">
        <span>▶ ${escapeHTML(playText)} · 弹 ${escapeHTML(danmakuText)}</span>
        <span>${escapeHTML(durationText)}</span>
      </div>
    </a>
    <a class="bsm-paged-title" href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML(media.title || '')}">${escapeHTML(media.title || '未知标题')}</a>
    <div class="bsm-paged-meta">${escapeHTML(upName)}${favDateText ? ' · ' + escapeHTML(favDateText) : ''}${hidden ? ' · 被UP隐藏' : ''}</div>
  `;

  if (avid) {
    favPagerMediasByAid.set(avid, { avid, bvid, title: media.title || '未知标题' });
  }

  const cb = card.querySelector('[data-bsm-fav-paged-cb]');
  const toggleFavCardSelection = (nextChecked, shiftKey = false) => {
    if (!avid) return;
    if (shiftKey && favPagerLastCheckedAid && favPagerLastCheckedAid !== avid) {
      const ordered = getOrderedPagedFavAids(pagerRootEl);
      const updated = computeRangeSelection(ordered, favPagerLastCheckedAid, avid, nextChecked, favPagerSelectedAids);
      favPagerSelectedAids.clear();
      for (const id of updated) favPagerSelectedAids.add(id);
    } else if (nextChecked) {
      favPagerSelectedAids.add(avid);
    } else {
      favPagerSelectedAids.delete(avid);
    }
    favPagerLastCheckedAid = avid;
    syncPagedFavCheckboxUI(pagerRootEl);
    updateFavBatchBarUI();
  };

  if (cb) {
    cb.checked = favPagerSelectedAids.has(avid);
    card.classList.toggle('is-selected', cb.checked);
    cb.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleFavCardSelection(cb.checked, event.shiftKey);
    });
  }

  card.addEventListener('click', (event) => {
    if (!pagerState.batchMode) return;
    if (event.target.closest('a, button, input, label')) return;
    const nextChecked = !favPagerSelectedAids.has(avid);
    toggleFavCardSelection(nextChecked, event.shiftKey);
  });

  return card;
}

function clearPagedElements(root = pagerRootEl) {
  if (root) {
    for (const el of root.querySelectorAll('[data-bsm-paged="1"]')) {
      el.remove();
    }
  }
  favPagerMediasByAid.clear();
  favPagerSelectedAids.clear();
  favPagerLastCheckedAid = '';
  updateFavBatchBarUI();
}

function getOrderedPagedFavAids(root = pagerRootEl) {
  if (!root) return [...favPagerMediasByAid.keys()];
  const aids = [];
  for (const card of root.querySelectorAll('.bsm-paged-card[data-bsm-avid]')) {
    const aid = card.getAttribute('data-bsm-avid');
    if (aid) aids.push(aid);
  }
  return aids;
}

function syncPagedFavCheckboxUI(root = pagerRootEl) {
  if (!root) return;
  for (const card of root.querySelectorAll('.bsm-paged-card[data-bsm-avid]')) {
    const aid = card.getAttribute('data-bsm-avid');
    const checked = Boolean(aid && favPagerSelectedAids.has(aid));
    card.classList.toggle('is-selected', checked);
    const cb = card.querySelector('[data-bsm-fav-paged-cb]');
    if (cb) cb.checked = checked;
  }
}

function isNativeFavCardChecked(card) {
  const input = card.querySelector('input[type="checkbox"]:not([data-bsm-fav-paged-cb])');
  if (input) return Boolean(input.checked);
  if (card.classList?.contains('selected') || card.classList?.contains('is-selected')) return true;
  const custom = card.querySelector(
    '.vui_checkbox--checked, .vui_checkbox.is-checked, .checkbox.is-checked, .video-check.checked, .icon-video-selected, [role="checkbox"][aria-checked="true"], [class*="checkbox"][class*="checked"], [class*="select"][class*="active"]',
  );
  return Boolean(custom);
}

function detectNativeFavBatchMode(root = pagerRootEl) {
  if (!root) return false;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-paged') === '1' || child.classList?.contains('bsm-pager-divider')) continue;
    const el = child.querySelector(
      'input[type="checkbox"]:not([data-bsm-fav-paged-cb]), .vui_checkbox, .video-check, [role="checkbox"], [class*="checkbox"]',
    );
    if (el) {
      const st = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
      if (!st || (st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0)) {
        return true;
      }
    }
  }
  const scope = root.closest('.fav-list-main, .fav-content, main') || root.parentElement;
  if (scope) {
    const text = String(scope.textContent || '');
    if (/已选择\s*\d+\s*个视频/.test(text) || /取消批量/.test(text)) return true;
  }
  return false;
}

function extractNativeFavAid(card, isNewUI) {
  const bvid = extractBvidFromCard(card, isNewUI);
  if (bvid) {
    const aid = bv2av(bvid);
    if (aid) return { avid: String(aid), bvid };
  }
  const dataAid = card.getAttribute?.('data-aid') || '';
  if (/^\d+$/.test(dataAid)) return { avid: dataAid, bvid: '' };
  return { avid: '', bvid: '' };
}

function collectNativeFavSelectedItems(root = pagerRootEl) {
  const found = findNativeFavRoot();
  const isNewUI = Boolean(found?.isNewUI);
  const selected = [];
  if (!root) return selected;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-paged') === '1' || child.classList?.contains('bsm-pager-divider')) continue;
    if (!isNativeFavCardChecked(child)) continue;
    const { avid, bvid } = extractNativeFavAid(child, isNewUI);
    if (avid) selected.push({ avid, bvid });
  }
  return selected;
}

function collectNativeFavCardStats(root = pagerRootEl) {
  const found = findNativeFavRoot();
  const isNewUI = Boolean(found?.isNewUI);
  let total = 0;
  let checked = 0;
  if (!root) return { total, checked };
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-paged') === '1' || child.classList?.contains('bsm-pager-divider')) continue;
    const { avid } = extractNativeFavAid(child, isNewUI);
    if (!avid) continue;
    total++;
    if (isNativeFavCardChecked(child)) checked++;
  }
  return { total, checked };
}

function collectCrossPageSelectedFavItems() {
  const nativeItems = collectNativeFavSelectedItems(pagerRootEl);
  const pagedItems = [];
  for (const aid of favPagerSelectedAids) {
    const meta = favPagerMediasByAid.get(aid);
    pagedItems.push(meta || { avid: aid, bvid: '', title: '' });
  }
  return mergeCrossPageSelections(nativeItems, pagedItems, 'avid');
}

async function openFavFolderPickerModal(mode, items) {
  const srcFid = pagerState.fid;
  if (!srcFid) {
    showToast('未能识别当前收藏夹 ID', 'error', 3200);
    return;
  }
  let folders = [];
  try {
    folders = await getUserFavLists();
  } catch (err) {
    showToast(`获取收藏夹列表失败：${err?.message || '未知错误'}`, 'error', 3600);
    return;
  }
  const candidates = folders.filter((f) => String(f.id) !== String(srcFid));
  if (!candidates.length) {
    showToast('没有其他可选目标收藏夹', 'warn', 3000);
    return;
  }

  const bodyNode = document.createElement('div');
  bodyNode.className = 'bsm-stack';
  const desc = document.createElement('div');
  desc.className = 'bsm-muted';
  desc.style.fontSize = '12.5px';
  desc.textContent =
    mode === 'move'
      ? `选择目标收藏夹，将已选的 ${items.length} 个视频移动过去：`
      : `选择目标收藏夹，将已选的 ${items.length} 个视频复制过去：`;

  const select = document.createElement('select');
  select.className = 'bsm-select';
  for (const f of candidates) {
    select.appendChild(new Option(`${f.title} (${f.media_count ?? 0})`, String(f.id)));
  }
  bodyNode.append(desc, select);

  const ok = await openModal({
    title: mode === 'move' ? '跨页移动到收藏夹' : '跨页复制到收藏夹',
    bodyNode,
    buttons: [
      { label: '取消', value: false },
      { label: mode === 'move' ? '确认移动' : '确认复制', variant: 'primary', value: true },
    ],
  });
  if (!ok) return;

  const tarFid = select.value;
  if (!tarFid) return;
  if (!pagerSelfMid) {
    try {
      pagerSelfMid = await getSelfMid();
    } catch {
      pagerSelfMid = '';
    }
  }
  try {
    const aids = items.map((x) => x.avid);
    const res = await adaptiveCopyOrMove({
      mode,
      srcFid,
      tarFid,
      aids,
      mid: pagerSelfMid || null,
      batchSize: Number(settingsStore.get('operationBatchSize') || 12),
    });
    const okCount = res?.succeeded?.length ?? aids.length;
    const failCount = res?.failed?.length ?? 0;
    if (mode === 'move' && okCount > 0) {
      const movedSet = new Set((res?.succeeded || aids).map(String));
      for (const id of movedSet) {
        favPagerSelectedAids.delete(id);
        favPagerMediasByAid.delete(id);
        pagerRootEl?.querySelector(`.bsm-paged-card[data-bsm-avid="${id}"]`)?.remove();
      }
      updateFavBatchBarUI();
    }
    showToast(
      `${mode === 'move' ? '移动' : '复制'}完成：成功 ${okCount} 个${failCount ? `，失败 ${failCount} 个` : ''}`,
      failCount ? 'warn' : 'success',
      3800,
    );
  } catch (err) {
    showToast(`操作失败：${err?.message || '请稍后重试'}`, 'error', 4000);
  }
}

async function runCrossPageBatchUnfav(items, btn) {
  const srcFid = pagerState.fid;
  if (!srcFid || !items.length) return;
  const ok = await confirmDialog(
    '跨页批量取消收藏',
    `确定将已选的 ${items.length} 个视频从当前收藏夹中移除？`,
    { confirmText: `确认移除 (${items.length})`, danger: true },
  );
  if (!ok) return;

  btn.disabled = true;
  const origText = btn.textContent;
  try {
    const aids = items.map((x) => x.avid);
    const batchSize = Math.max(1, Number(settingsStore.get('operationBatchSize') || 12));
    let done = 0;
    for (let i = 0; i < aids.length; i += batchSize) {
      const chunk = aids.slice(i, i + batchSize);
      btn.textContent = `移除中 ${done}/${aids.length}`;
      await batchDeleteResources({ mediaId: srcFid, aids: chunk });
      done += chunk.length;
      for (const id of chunk) {
        favPagerSelectedAids.delete(String(id));
        favPagerMediasByAid.delete(String(id));
        pagerRootEl?.querySelector(`.bsm-paged-card[data-bsm-avid="${id}"]`)?.remove();
      }
    }
    updateFavBatchBarUI();
    showToast(`已从当前收藏夹移除 ${done} 个视频`, 'success', 3400);
  } catch (err) {
    showToast(`批量移除失败：${err?.message || '请稍后重试'}`, 'error', 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function ensureFavBatchBar() {
  if (typeof document === 'undefined') return null;
  if (pagerBatchBarEl && pagerBatchBarEl.isConnected) return pagerBatchBarEl;
  const host = document.getElementById('bsm-root') || document.body;
  pagerBatchBarEl = document.createElement('div');
  pagerBatchBarEl.className = 'bsm-native-batch-bar';
  pagerBatchBarEl.hidden = true;
  pagerBatchBarEl.innerHTML = `
    <div class="bsm-native-batch-summary" data-bsm-fav-batch-summary>跨页批量：已选 0 个视频</div>
    <div class="bsm-native-batch-actions">
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-fav-batch-all>全选拼接页</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-fav-batch-invert>反选拼接页</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-fav-batch-clear>清空拼接</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-fav-batch-copy disabled>复制到收藏夹</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-fav-batch-move disabled>移动到收藏夹</button>
      <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-bsm-fav-batch-del disabled>取消收藏</button>
    </div>
  `;

  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-all]').onclick = () => {
    const allAids = getOrderedPagedFavAids(pagerRootEl);
    const allSelected = allAids.length > 0 && allAids.every((id) => favPagerSelectedAids.has(id));
    for (const id of allAids) {
      if (allSelected) favPagerSelectedAids.delete(id);
      else favPagerSelectedAids.add(id);
    }
    syncPagedFavCheckboxUI(pagerRootEl);
    updateFavBatchBarUI();
  };
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-invert]').onclick = () => {
    const allAids = getOrderedPagedFavAids(pagerRootEl);
    for (const id of allAids) {
      if (favPagerSelectedAids.has(id)) favPagerSelectedAids.delete(id);
      else favPagerSelectedAids.add(id);
    }
    syncPagedFavCheckboxUI(pagerRootEl);
    updateFavBatchBarUI();
  };
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-clear]').onclick = () => {
    favPagerSelectedAids.clear();
    favPagerLastCheckedAid = '';
    syncPagedFavCheckboxUI(pagerRootEl);
    updateFavBatchBarUI();
  };
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-copy]').onclick = () => {
    const { all } = collectCrossPageSelectedFavItems();
    if (all.length) void openFavFolderPickerModal('copy', all);
  };
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-move]').onclick = () => {
    const { all } = collectCrossPageSelectedFavItems();
    if (all.length) void openFavFolderPickerModal('move', all);
  };
  const delBtn = pagerBatchBarEl.querySelector('[data-bsm-fav-batch-del]');
  delBtn.onclick = () => {
    const { all } = collectCrossPageSelectedFavItems();
    if (all.length) void runCrossPageBatchUnfav(all, delBtn);
  };

  host.appendChild(pagerBatchBarEl);
  return pagerBatchBarEl;
}

function updateFavBatchBarUI() {
  if (!pagerBatchBarEl) return;
  const active = Boolean(pagerState.batchMode && isFavlistPage());
  const hasPaged = favPagerMediasByAid.size > 0;
  const { all, nativeCount, pagedOnlyCount } = active
    ? collectCrossPageSelectedFavItems()
    : { all: [], nativeCount: 0, pagedOnlyCount: 0 };

  pagerBatchBarEl.hidden = !active || (!hasPaged && all.length === 0);
  if (pagerBatchBarEl.hidden) return;

  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-summary]').textContent =
    `跨页批量：已选 ${all.length} 个视频（原生 ${nativeCount} + 拼接 ${pagedOnlyCount}，支持 Shift 连选）`;

  const allPagedAids = getOrderedPagedFavAids(pagerRootEl);
  const allBtn = pagerBatchBarEl.querySelector('[data-bsm-fav-batch-all]');
  const allPagedSelected = allPagedAids.length > 0 && allPagedAids.every((id) => favPagerSelectedAids.has(id));
  allBtn.disabled = allPagedAids.length === 0;
  allBtn.textContent = allPagedSelected ? '取消拼接全选' : `全选拼接页 (${allPagedAids.length})`;

  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-invert]').disabled = allPagedAids.length === 0;
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-clear]').disabled = favPagerSelectedAids.size === 0;
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-copy]').disabled = all.length === 0;
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-move]').disabled = all.length === 0;
  pagerBatchBarEl.querySelector('[data-bsm-fav-batch-del]').disabled = all.length === 0;
}

function syncFavBatchModeState(root = pagerRootEl) {
  if (!root) return;
  const nextBatch = detectNativeFavBatchMode(root);
  const changed = nextBatch !== pagerState.batchMode;
  pagerState.batchMode = nextBatch;
  if (nextBatch) {
    root.setAttribute('data-bsm-fav-batch-active', '1');
    ensureFavBatchBar();
  } else {
    root.removeAttribute('data-bsm-fav-batch-active');
    if (changed) {
      favPagerSelectedAids.clear();
      favPagerLastCheckedAid = '';
      syncPagedFavCheckboxUI(root);
    }
  }
  updateFavBatchBarUI();
}

function scheduleFavBatchSync() {
  clearTimeout(pagerBatchSyncTimer);
  pagerBatchSyncTimer = setTimeout(() => {
    syncFavBatchModeState(pagerRootEl);
  }, 60);
}

function collectNativeCardBvids(root, isNewUI) {
  const set = new Set();
  if (!root) return set;
  const selector = isNewUI ? ':scope > div' : 'li.small-item';
  for (const el of root.querySelectorAll(selector)) {
    if (el.getAttribute('data-bsm-paged') === '1' || el.classList.contains('bsm-pager-divider')) continue;
    const bv = extractBvidFromCard(el, isNewUI);
    if (bv) set.add(bv);
  }
  return set;
}

function updatePagerBarUI() {
  if (!pagerBarEl) return;
  const statusEl = pagerBarEl.querySelector('[data-pager-status]');
  const pauseBtn = pagerBarEl.querySelector('[data-pager-pause]');
  const nextBtn = pagerBarEl.querySelector('[data-pager-next]');
  const clearBtn = pagerBarEl.querySelector('[data-pager-clear]');

  const totalPages = pagerState.totalCount > 0 ? Math.max(1, Math.ceil(pagerState.totalCount / 20)) : 0;
  const pageSpan = pagerState.loadedPage > pagerState.startPage
    ? `第 ${pagerState.startPage} ~ ${pagerState.loadedPage} 页`
    : `第 ${pagerState.startPage} 页`;
  const totalLabel = totalPages ? ` / 共 ${totalPages} 页` : '';

  if (pagerState.loading) {
    statusEl.textContent = `无缝翻页：正在加载第 ${pagerState.loadedPage + 1} 页...`;
  } else if (pagerState.error) {
    statusEl.textContent = `无缝翻页：${pagerState.error}`;
  } else if (!pagerState.hasMore) {
    statusEl.textContent = `无缝翻页：已加载全部（${pageSpan}${totalLabel}）`;
  } else if (pagerState.paused) {
    statusEl.textContent = `无缝翻页已暂停（当前 ${pageSpan}${totalLabel}）`;
  } else {
    statusEl.textContent = `无缝翻页已开启（当前 ${pageSpan}${totalLabel}，向下滚动自动拼接下一页）`;
  }

  pauseBtn.textContent = pagerState.paused ? '继续自动加载' : '暂停自动加载';
  nextBtn.disabled = pagerState.loading || !pagerState.hasMore;
  clearBtn.hidden = pagerState.loadedPage <= pagerState.startPage;
}

function ensurePagerBar(root) {
  if (!root || !root.parentElement) return;
  if (pagerBarEl && pagerBarEl.isConnected && pagerBarEl.parentElement === root.parentElement) return;
  if (pagerBarEl) pagerBarEl.remove();
  if (pagerSentinelEl) pagerSentinelEl.remove();

  pagerBarEl = document.createElement('div');
  pagerBarEl.className = 'bsm-pager-bar';
  pagerBarEl.innerHTML = `
    <span data-pager-status>无缝翻页已就绪</span>
    <div class="bsm-pager-bar-actions">
      <button type="button" class="bsm-pager-btn" data-pager-pause>暂停自动加载</button>
      <button type="button" class="bsm-pager-btn" data-pager-next>加载下一页</button>
      <button type="button" class="bsm-pager-btn" data-pager-clear hidden>清除拼接</button>
    </div>
  `;
  pagerBarEl.querySelector('[data-pager-pause]').onclick = () => {
    pagerState.paused = !pagerState.paused;
    updatePagerBarUI();
    if (!pagerState.paused && pagerState.hasMore) {
      const rect = pagerSentinelEl?.getBoundingClientRect();
      if (rect && rect.top < window.innerHeight + 320) void loadNextNativeFavPage();
    }
  };
  pagerBarEl.querySelector('[data-pager-next]').onclick = () => void loadNextNativeFavPage();
  pagerBarEl.querySelector('[data-pager-clear]').onclick = () => {
    pagerReqSeq++;
    clearPagedElements(root);
    pagerState.loadedPage = pagerState.startPage;
    pagerState.hasMore = true;
    pagerState.loading = false;
    pagerState.error = '';
    const found = findNativeFavRoot();
    pagerState.seenBvids = collectNativeCardBvids(root, Boolean(found?.isNewUI));
    updatePagerBarUI();
  };

  pagerSentinelEl = document.createElement('div');
  pagerSentinelEl.className = 'bsm-pager-sentinel';
  pagerSentinelEl.style.cssText = 'height:1px;width:100%;pointer-events:none;';

  root.insertAdjacentElement('afterend', pagerBarEl);
  pagerBarEl.insertAdjacentElement('afterend', pagerSentinelEl);

  if (pagerObserver) pagerObserver.disconnect();
  if (typeof IntersectionObserver !== 'undefined') {
    pagerObserver = new IntersectionObserver(
      (entries) => {
        if (!settingsStore.get('enableNativeInfiniteScroll')) return;
        if (pagerState.paused || pagerState.loading || !pagerState.hasMore) return;
        if (pagerState.seenBvids.size === 0) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          const waitMs = Math.max(0, 800 - (Date.now() - pagerLastLoadAt));
          if (waitMs > 0) {
            clearTimeout(pagerCooldownTimer);
            pagerCooldownTimer = setTimeout(() => {
              if (!pagerState.paused && !pagerState.loading && pagerState.hasMore) {
                void loadNextNativeFavPage();
              }
            }, waitMs);
          } else {
            void loadNextNativeFavPage();
          }
        }
      },
      { rootMargin: '320px 0px' },
    );
    pagerObserver.observe(pagerSentinelEl);
  }
}

async function syncPagerContext(forceReset = false) {
  if (!settingsStore.get('enableNativeInfiniteScroll') || !isFavlistPage()) return;
  const found = findNativeFavRoot();
  if (!found) return;
  const { root, isNewUI } = found;
  pagerRootEl = root;
  ensurePagerBar(root);

  const fid = await resolveCurrentPagerFid();
  const page = getNativeCurrentPage();
  const order = readNativeFavOrder();
  const keyword = readNativeFavKeyword();
  const key = `${fid}|${page}|${order}|${keyword}`;

  if (!forceReset && key === pagerState.contextKey) {
    updatePagerBarUI();
    return;
  }

  pagerReqSeq++;
  clearPagedElements(root);
  pagerState.contextKey = key;
  pagerState.fid = fid;
  pagerState.order = order;
  pagerState.keyword = keyword;
  pagerState.startPage = page;
  pagerState.loadedPage = page;
  pagerState.totalCount = 0;
  pagerState.hasMore = Boolean(fid);
  pagerState.loading = false;
  pagerState.error = '';
  pagerState.seenBvids = collectNativeCardBvids(root, isNewUI);
  updatePagerBarUI();
  syncFavBatchModeState(root);
}

export async function loadNextNativeFavPage() {
  if (!settingsStore.get('enableNativeInfiniteScroll') || !isFavlistPage()) return;
  if (pagerState.loading || !pagerState.hasMore) return;

  const found = findNativeFavRoot();
  if (!found) return;
  const { root, isNewUI } = found;
  pagerRootEl = root;

  if (!pagerState.fid) {
    await syncPagerContext(true);
    if (!pagerState.fid) return;
  }

  const nextPn = pagerState.loadedPage + 1;
  const fid = pagerState.fid;
  const order = pagerState.order;
  const keyword = pagerState.keyword;
  const expectedContext = pagerState.contextKey;
  const reqSeq = ++pagerReqSeq;

  pagerState.loading = true;
  pagerState.error = '';
  pagerLastLoadAt = Date.now();
  updatePagerBarUI();

  try {
    const page = await fetchNativeFavPageWithOptions(fid, nextPn, 20, { order, keyword });
    if (reqSeq !== pagerReqSeq || expectedContext !== pagerState.contextKey) return;

    if (page.info?.media_count) {
      pagerState.totalCount = Number(page.info.media_count) || 0;
    }

    const freshMedias = [];
    for (const m of page.medias) {
      const bv = m?.bvid || '';
      if (bv && pagerState.seenBvids.has(bv)) continue;
      if (bv) pagerState.seenBvids.add(bv);
      freshMedias.push(m);
    }

    if (freshMedias.length) {
      const divider = document.createElement(isNewUI ? 'div' : 'li');
      divider.className = 'bsm-pager-divider';
      divider.setAttribute('data-bsm-paged', '1');
      divider.textContent = `第 ${nextPn} 页`;
      root.appendChild(divider);

      const invalidTargets = [];
      for (const media of freshMedias) {
        const card = createPagedVideoCardElement(media, isNewUI, { fid, pn: nextPn });
        root.appendChild(card);
        if (settingsStore.get('enableNativeFavFix') && isInvalidVideoItem(media)) {
          const avid = String(media.id || media.aid || (media.bvid ? bv2av(media.bvid) : ''));
          if (avid) invalidTargets.push({ card, media, avid, bvid: media.bvid || '' });
        }
      }
      syncFavBatchModeState(root);

      if (invalidTargets.length) {
        void fixInvalidVideos(
          invalidTargets.map((item) => item.media),
          { forceRefresh: false, refineDetails: false },
        ).then((fixedMap) => {
          if (reqSeq !== pagerReqSeq) return;
          for (const item of invalidTargets) {
            const fixed = fixedMap.get(item.avid);
            if (fixed && item.card.isConnected) {
              applyNativeCardFix(item.card, isNewUI, item.avid, item.bvid, fixed);
            }
          }
        }).catch(() => {});
      }
    }

    pagerState.loadedPage = nextPn;
    pagerState.hasMore = Boolean(page.hasMore) && page.medias.length > 0;
  } catch (err) {
    if (reqSeq !== pagerReqSeq) return;
    if (isRateLimitError(err)) {
      pagerState.paused = true;
      pagerState.error = '触发 B 站风控（HTTP 412），已自动暂停，请等待 1~3 分钟后点击「继续自动加载」';
    } else {
      pagerState.error = err.message || '加载失败，可点击「加载下一页」重试';
    }
  } finally {
    if (reqSeq === pagerReqSeq) {
      pagerState.loading = false;
      updatePagerBarUI();
    }
  }
}

export function notifyNativeFavPagerContextChange() {
  if (!settingsStore.get('enableNativeInfiniteScroll') || !isFavlistPage()) return;
  clearTimeout(pagerContextTimer);
  pagerContextTimer = setTimeout(() => {
    void syncPagerContext(false);
  }, 260);
}

export function startNativeFavPager() {
  if (typeof document === 'undefined' || !isFavlistPage()) return;
  if (!settingsStore.get('enableNativeInfiniteScroll')) return;

  stopNativeFavPager();
  let tries = 0;
  pagerPollTimer = setInterval(() => {
    tries++;
    const found = findNativeFavRoot();
    if (!found) {
      if (tries > 25) {
        clearInterval(pagerPollTimer);
        pagerPollTimer = null;
      }
      return;
    }
    clearInterval(pagerPollTimer);
    pagerPollTimer = null;
    pagerRootEl = found.root;
    void syncPagerContext(true);

    pagerMutationObserver = new MutationObserver((mutations) => {
      // Only react to native Vue updates (ignore our own appended cards/dividers)
      const hasNativeChange = mutations.some((m) =>
        [...m.addedNodes, ...m.removedNodes].some(
          (node) => node.nodeType === 1 && node.getAttribute?.('data-bsm-paged') !== '1' && !node.classList?.contains('bsm-native-hidden-card'),
        ),
      );
      if (hasNativeChange) {
        notifyNativeFavPagerContextChange();
      }
    });
    pagerMutationObserver.observe(found.root, { childList: true, subtree: false });

    const batchWatchTarget = found.root.closest('.fav-list-main, .fav-content') || found.root.parentElement || found.root;
    if (pagerBatchObserver) pagerBatchObserver.disconnect();
    pagerBatchObserver = new MutationObserver(() => {
      scheduleFavBatchSync();
    });
    pagerBatchObserver.observe(batchWatchTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-checked'],
    });

    if (pagerClickHandler) {
      document.removeEventListener('click', pagerClickHandler, true);
    }
    pagerClickHandler = (event) => {
      if (!pagerRootEl || !isFavlistPage()) return;
      const target = event.target;
      if (!target || target.closest?.('#bsm-root')) return;

      const labelEl = target.closest?.('label, button, [role="checkbox"], [class*="select-all"], [class*="check-all"]');
      const labelText = String(labelEl?.textContent || '').trim();
      const clickedSelectAll = labelText === '全选' || /^全选\b/.test(labelText);

      if (clickedSelectAll) {
        setTimeout(() => {
          syncFavBatchModeState(pagerRootEl);
          if (!pagerState.batchMode) return;
          const stats = collectNativeFavCardStats(pagerRootEl);
          const allNativeChecked = stats.total > 0 && stats.checked === stats.total;
          const allAids = getOrderedPagedFavAids(pagerRootEl);
          if (allNativeChecked) {
            for (const id of allAids) favPagerSelectedAids.add(id);
          } else if (stats.checked === 0) {
            favPagerSelectedAids.clear();
          }
          syncPagedFavCheckboxUI(pagerRootEl);
          updateFavBatchBarUI();
        }, 80);
      } else {
        scheduleFavBatchSync();
      }
    };
    document.addEventListener('click', pagerClickHandler, true);
  }, 600);
}

export function stopNativeFavPager() {
  pagerReqSeq++;
  if (pagerPollTimer) {
    clearInterval(pagerPollTimer);
    pagerPollTimer = null;
  }
  if (pagerObserver) {
    pagerObserver.disconnect();
    pagerObserver = null;
  }
  if (pagerMutationObserver) {
    pagerMutationObserver.disconnect();
    pagerMutationObserver = null;
  }
  if (pagerBatchObserver) {
    pagerBatchObserver.disconnect();
    pagerBatchObserver = null;
  }
  if (pagerClickHandler && typeof document !== 'undefined') {
    document.removeEventListener('click', pagerClickHandler, true);
    pagerClickHandler = null;
  }
  clearTimeout(pagerBatchSyncTimer);
  clearTimeout(pagerContextTimer);
  clearTimeout(pagerCooldownTimer);
  if (pagerRootEl) {
    pagerRootEl.removeAttribute('data-bsm-fav-batch-active');
  }
  clearPagedElements(pagerRootEl || findNativeFavRoot()?.root);
  if (pagerBatchBarEl) {
    pagerBatchBarEl.remove();
    pagerBatchBarEl = null;
  }
  if (pagerBarEl) {
    pagerBarEl.remove();
    pagerBarEl = null;
  }
  if (pagerSentinelEl) {
    pagerSentinelEl.remove();
    pagerSentinelEl = null;
  }
  pagerState.contextKey = '';
  pagerState.loading = false;
  pagerState.error = '';
  pagerState.batchMode = false;
}
