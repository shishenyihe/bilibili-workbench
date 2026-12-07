import { escapeHTML, getSpaceMid, normalizeImgUrl } from '../core/utils.js';
import { followCacheStore, settingsStore, unfollowHistoryStore } from '../core/storage.js';
import { biliGet, isRateLimitError } from '../core/http.js';
import { getSelfMid } from '../core/wbi.js';
import {
  batchUnfollowUsers,
  copyUsersToFollowGroups,
  fetchFollowGroups,
  isInvalidAccount,
  isMutualFollow,
  isSpecialFollow,
  isVipUser,
  isWhisperFollow,
  modifySingleRelation,
  moveUsersToFollowGroups,
  RELATION_ACT,
} from './follow.js';
import { confirmDialog, openModal, showToast } from '../ui/components.js';
import {
  enhanceFollowCardWithQuickUnfollow,
  extractUserMetaFromFollowCard,
  openUnfollowHistoryDrawer,
  recordBatchUnfollowHistory,
  refreshQuickUnfollowBadge,
  scanFollowCardsForQuickUnfollow,
} from './follow-quick-unfollow.js';

let followPagerPollTimer = null;
let followPagerObserver = null;
let followPagerMutationObserver = null;
let followPagerBatchObserver = null;
let followPagerBatchSyncTimer = null;
let followPagerClickHandler = null;
let followPagerContextTimer = null;
let followPagerCooldownTimer = null;
let followPagerLastLoadAt = 0;
let followPagerReqSeq = 0;
let followPagerBarEl = null;
let followPagerSentinelEl = null;
let followPagerRootEl = null;
let followPagerBatchBarEl = null;
let followPagerGroupsCache = null;
let followPagerSelfMid = '';
let followPagerCardTemplate = null;

const followPagerUsersByMid = new Map(); // mid -> api user
const followPagerSelectedMids = new Set(); // paged selected mids
let followPagerLastCheckedMid = '';

const followPagerState = {
  contextKey: '',
  vmid: '',
  isSelf: false,
  mode: 'all', // 'all' | 'tag' | 'whisper' | 'search'
  tagid: null,
  orderType: '',
  keyword: '',
  pageSize: 24,
  startPage: 1,
  loadedPage: 1,
  totalCount: 0,
  hasMore: true,
  loading: false,
  paused: false,
  error: '',
  batchMode: false,
  seenMids: new Set(),
};

export function computeRangeSelection(orderedKeys, anchorKey, targetKey, checked, currentSet = new Set()) {
  const next = new Set(currentSet);
  const target = String(targetKey || '');
  if (!target) return next;
  const anchor = String(anchorKey || '');
  const startIdx = anchor ? orderedKeys.indexOf(anchor) : -1;
  const endIdx = orderedKeys.indexOf(target);
  if (startIdx >= 0 && endIdx >= 0) {
    const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    for (let i = lo; i <= hi; i++) {
      if (checked) next.add(orderedKeys[i]);
      else next.delete(orderedKeys[i]);
    }
  } else if (checked) {
    next.add(target);
  } else {
    next.delete(target);
  }
  return next;
}

export function mergeCrossPageSelections(nativeItems = [], pagedItems = [], keyField = 'mid') {
  const seen = new Set();
  const all = [];
  let nativeCount = 0;
  let pagedOnlyCount = 0;
  for (const item of nativeItems) {
    const k = String(item?.[keyField] || '').trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    all.push(item);
    nativeCount++;
  }
  for (const item of pagedItems) {
    const k = String(item?.[keyField] || '').trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    all.push(item);
    pagedOnlyCount++;
  }
  return { all, nativeCount, pagedOnlyCount };
}

export function isFollowListPage(pathname = typeof location !== 'undefined' ? location.pathname : '') {
  return /\/(?:relation|fans)\/follow(?:\b|\/|\?|#|$)/.test(String(pathname || ''));
}

export function buildNativeFollowApiUrl({
  vmid,
  pn = 1,
  ps = 24,
  mode = 'all',
  tagid = null,
  orderType = '',
  keyword = '',
}) {
  const kw = String(keyword || '').trim();
  if (kw) {
    const params = new URLSearchParams({
      vmid: String(vmid),
      pn: String(pn),
      ps: String(ps),
      name: kw,
    });
    return `https://api.bilibili.com/x/relation/followings/search?${params.toString()}`;
  }
  if (mode === 'whisper') {
    const params = new URLSearchParams({
      pn: String(pn),
      ps: String(ps),
    });
    return `https://api.bilibili.com/x/relation/whispers?${params.toString()}`;
  }
  if (mode === 'tag' && tagid !== null && tagid !== undefined && String(tagid) !== '') {
    const params = new URLSearchParams({
      mid: String(vmid),
      tagid: String(tagid),
      pn: String(pn),
      ps: String(ps),
    });
    return `https://api.bilibili.com/x/relation/tag?${params.toString()}`;
  }
  const params = new URLSearchParams({
    vmid: String(vmid),
    pn: String(pn),
    ps: String(ps),
    order: 'desc',
  });
  if (orderType) params.set('order_type', String(orderType));
  return `https://api.bilibili.com/x/relation/followings?${params.toString()}`;
}

export async function fetchNativeFollowPage({
  vmid,
  pn = 1,
  ps = 24,
  mode = 'all',
  tagid = null,
  orderType = '',
  keyword = '',
}) {
  const url = buildNativeFollowApiUrl({ vmid, pn, ps, mode, tagid, orderType, keyword });
  const res = await biliGet(url);
  const code = Number(res?.code);
  if (code === -412 || code === -352 || code === -509) {
    const err = new Error(`触发 B 站接口限流 (code=${code})`);
    err.rateLimited = true;
    throw err;
  }
  if (code === 22115) {
    throw new Error('该用户已设置隐私，无法查看关注列表');
  }
  if (code !== 0) {
    throw new Error(res?.message || `加载第 ${pn} 页失败 (code=${code})`);
  }
  const list = Array.isArray(res?.data)
    ? res.data
    : Array.isArray(res?.data?.list)
      ? res.data.list
      : [];
  const total = Number(res?.data?.total ?? 0) || 0;
  return {
    list,
    total,
    hasMore: list.length >= ps && (total === 0 || pn * ps < total),
  };
}

function extractMidFromFollowCard(el) {
  if (!el) return '';
  const dataMid = el.getAttribute?.('data-bsm-mid') || el.getAttribute?.('data-mid');
  if (dataMid && /^\d+$/.test(dataMid)) return dataMid;
  const links = el.querySelectorAll?.('a[href*="space.bilibili.com/"]') || [];
  for (const link of links) {
    const m = String(link.getAttribute('href') || '').match(/space\.bilibili\.com\/(\d+)/);
    if (m) return m[1];
  }
  return '';
}

function findNativeFollowRoot() {
  if (typeof document === 'undefined') return null;

  const directSelectors = [
    '.follow-main .relations',
    '.relation-content .relations',
    '.relations',
    '.follow-list',
    'ul.relation-list',
    '.relation-list',
  ];
  for (const sel of directSelectors) {
    const node = document.querySelector(sel);
    if (!node || node.closest('#bsm-root')) continue;
    const cards = [...node.children].filter(
      (child) => child.getAttribute?.('data-bsm-follow-paged') !== '1' && extractMidFromFollowCard(child),
    );
    if (cards.length > 0) {
      return { root: node, isNewUI: node.tagName !== 'UL', nativeCardCount: cards.length };
    }
  }

  // Fallback: locate the shared container holding UP space links inside main content
  const parentCounts = new Map();
  const anchors = document.querySelectorAll('a[href*="space.bilibili.com/"]');
  for (const a of anchors) {
    if (a.closest('#bsm-root, header, nav, .bili-header, .h-inner, .n-inner')) continue;
    if (!/space\.bilibili\.com\/\d+/.test(a.getAttribute('href') || '')) continue;
    let card = a;
    for (let depth = 0; depth < 6 && card.parentElement; depth++) {
      const parent = card.parentElement;
      if (parent === document.body || parent === document.documentElement) break;
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
      const isGridOrList =
        parent.tagName === 'UL' ||
        style?.display === 'grid' ||
        (style?.display === 'flex' && style?.flexWrap === 'wrap');
      if (isGridOrList && parent.children.length >= 2) {
        parentCounts.set(parent, (parentCounts.get(parent) || 0) + 1);
        break;
      }
      card = parent;
    }
  }

  let bestRoot = null;
  let bestScore = 0;
  for (const [parent, score] of parentCounts.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestRoot = parent;
    }
  }
  if (bestRoot) {
    const cards = [...bestRoot.children].filter(
      (child) => child.getAttribute?.('data-bsm-follow-paged') !== '1' && extractMidFromFollowCard(child),
    );
    if (cards.length > 0) {
      return { root: bestRoot, isNewUI: bestRoot.tagName !== 'UL', nativeCardCount: cards.length };
    }
  }
  return null;
}

function getNativeFollowCurrentPage() {
  if (typeof document === 'undefined') return 1;
  const active = document.querySelector(
    '.vui_pagenation--btn-num.vui_button--active-blue, .vui_pagenation--btn-num.active, .be-pager-item-active',
  );
  const textNum = Number(active?.textContent?.trim() || 0);
  if (Number.isInteger(textNum) && textNum > 0) return textNum;
  try {
    const pn = Number(new URL(location.href).searchParams.get('pn') || 0);
    if (Number.isInteger(pn) && pn > 0) return pn;
  } catch {
    // ignore
  }
  return 1;
}

function readNativeFollowOrderType() {
  if (typeof document === 'undefined') return '';
  const activeEls = document.querySelectorAll(
    '.follow-main .vui_button--active, .follow-main .vui_button--active-blue, .follow-tabs .active, .follow-header .active, .radio-filter__item--active',
  );
  for (const el of activeEls) {
    const text = el.textContent?.trim() || '';
    if (text.includes('最常访问')) return 'attention';
    if (text.includes('最近关注')) return '';
  }
  return '';
}

function readNativeFollowKeyword() {
  if (typeof document === 'undefined') return '';
  const inputs = document.querySelectorAll(
    '.follow-header input, .follow-main input, .relation-header input, .relation-content input',
  );
  for (const input of inputs) {
    if (input.closest('#bsm-root')) continue;
    const type = String(input.type || 'text').toLowerCase();
    if (type !== 'text' && type !== 'search') continue;
    const ph = String(input.getAttribute('placeholder') || '');
    if (ph.includes('视频') || ph.includes('动态') || ph.includes('页')) continue;
    return String(input.value || '').trim();
  }
  return '';
}

async function ensureFollowGroupsCache(isSelf) {
  if (!isSelf) return [];
  if (Array.isArray(followPagerGroupsCache)) return followPagerGroupsCache;
  try {
    followPagerGroupsCache = await fetchFollowGroups();
  } catch {
    followPagerGroupsCache = [];
  }
  return followPagerGroupsCache;
}

async function resolveNativeFollowFilter(isSelf) {
  try {
    const u = new URL(location.href);
    const tagidParam = u.searchParams.get('tagid');
    if (tagidParam !== null && /^-?\d+$/.test(tagidParam)) {
      return { mode: 'tag', tagid: Number(tagidParam) };
    }
    if (u.searchParams.get('whisper') === '1' || location.pathname.includes('whisper')) {
      return { mode: 'whisper', tagid: null };
    }
    if (u.searchParams.get('special') === '1') {
      return { mode: 'tag', tagid: -10 };
    }
  } catch {
    // ignore
  }

  if (typeof document !== 'undefined') {
    const activeSideItems = document.querySelectorAll(
      '.vui_sidebar-item--active, .follow-sidenav .cur, .follow-sidenav .active, .relation-nav .active, [class*="sidebar"] [class*="active"]',
    );
    for (const item of activeSideItems) {
      if (item.closest('#bsm-root')) continue;
      const rawText = String(item.textContent || '').trim();
      const label = rawText.replace(/\s*\d+\s*$/, '').trim();
      if (!label) continue;
      if (label.includes('全部关注')) return { mode: 'all', tagid: null };
      if (label.includes('特别关注')) return { mode: 'tag', tagid: -10 };
      if (label.includes('悄悄关注')) return { mode: 'whisper', tagid: null };
      if (label.includes('默认分组')) return { mode: 'tag', tagid: 0 };
      const groups = await ensureFollowGroupsCache(isSelf);
      const matched = groups.find((g) => String(g?.name || '').trim() === label);
      if (matched) return { mode: 'tag', tagid: Number(matched.tagid) };
    }
  }

  return { mode: 'all', tagid: null };
}

function collectNativeFollowMids(root) {
  const set = new Set();
  if (!root) return set;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-follow-paged') === '1') continue;
    const mid = extractMidFromFollowCard(child);
    if (mid) set.add(mid);
  }
  return set;
}

function clearFollowPagedElements(root = followPagerRootEl) {
  if (root) {
    for (const el of root.querySelectorAll('[data-bsm-follow-paged="1"]')) {
      el.remove();
    }
  }
  followPagerUsersByMid.clear();
  followPagerSelectedMids.clear();
  followPagerLastCheckedMid = '';
  updateFollowBatchBarUI();
}

function getOrderedPagedFollowMids(root = followPagerRootEl) {
  if (!root) return [...followPagerUsersByMid.keys()];
  const mids = [];
  for (const card of root.querySelectorAll('[data-bsm-follow-paged="1"][data-bsm-mid]')) {
    const mid = card.getAttribute('data-bsm-mid');
    if (mid) mids.push(mid);
  }
  return mids;
}

function syncPagedFollowCheckboxUI(root = followPagerRootEl) {
  if (!root) return;
  for (const card of root.querySelectorAll('[data-bsm-follow-paged="1"][data-bsm-mid]')) {
    const mid = card.getAttribute('data-bsm-mid');
    const checked = Boolean(mid && followPagerSelectedMids.has(mid));
    card.classList.toggle('is-selected', checked);
    const cb = card.querySelector('[data-bsm-paged-cb]');
    if (cb) cb.checked = checked;
  }
}

function isNativeCheckboxNodeChecked(card) {
  const input = card.querySelector('input[type="checkbox"]:not([data-bsm-paged-cb])');
  if (input) return Boolean(input.checked);
  const custom = card.querySelector(
    '.vui_checkbox--checked, .vui_checkbox.is-checked, .checkbox.is-checked, [role="checkbox"][aria-checked="true"], [class*="checkbox"][class*="checked"], [class*="check"][class*="active"]',
  );
  return Boolean(custom);
}

function hasVisibleNativeCheckbox(card) {
  const el = card.querySelector(
    'input[type="checkbox"]:not([data-bsm-paged-cb]), .vui_checkbox, [role="checkbox"], [class*="checkbox"]',
  );
  if (!el) return false;
  if (typeof getComputedStyle === 'function') {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
  }
  return true;
}

function detectNativeFollowBatchMode(root = followPagerRootEl) {
  if (!root || !followPagerState.isSelf) return false;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-follow-paged') === '1') continue;
    if (!extractMidFromFollowCard(child)) continue;
    if (hasVisibleNativeCheckbox(child)) return true;
  }
  const scope = root.closest('.follow-main, .relation-content, main') || root.parentElement;
  if (scope) {
    const text = String(scope.textContent || '');
    if (/已选择\s*\d+\s*个关注/.test(text)) return true;
  }
  return false;
}

function collectNativeSelectedFollowUsers(root = followPagerRootEl) {
  const selected = [];
  if (!root) return selected;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-follow-paged') === '1') continue;
    const mid = extractMidFromFollowCard(child);
    if (!mid) continue;
    if (isNativeCheckboxNodeChecked(child)) {
      selected.push(extractUserMetaFromFollowCard(child));
    }
  }
  return selected;
}

function collectNativeFollowCardStats(root = followPagerRootEl) {
  let total = 0;
  let checked = 0;
  if (!root) return { total, checked };
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-follow-paged') === '1') continue;
    if (!extractMidFromFollowCard(child)) continue;
    total++;
    if (isNativeCheckboxNodeChecked(child)) checked++;
  }
  return { total, checked };
}

function collectCrossPageSelectedFollowUsers() {
  const nativeSelected = collectNativeSelectedFollowUsers(followPagerRootEl);
  const pagedSelected = [];
  for (const mid of followPagerSelectedMids) {
    const user = followPagerUsersByMid.get(mid);
    if (user) {
      pagedSelected.push(extractUserMetaFromFollowCard(null, user));
    } else {
      pagedSelected.push({ mid, uname: mid, face: '', sign: '', isWhisper: false, tagIds: [] });
    }
  }
  return mergeCrossPageSelections(nativeSelected, pagedSelected, 'mid');
}

async function openFollowGroupPickerModal(mode, users) {
  let groups = [];
  try {
    groups = await fetchFollowGroups();
  } catch (err) {
    showToast(`获取关注分组失败：${err?.message || '未知错误'}`, 'error', 3800);
    return;
  }
  const usableGroups = groups.filter((g) => Number(g.tagid) !== -10);
  const bodyNode = document.createElement('div');
  bodyNode.className = 'bsm-stack';
  const selectedTags = new Set();

  const desc = document.createElement('div');
  desc.className = 'bsm-muted';
  desc.style.fontSize = '12.5px';
  desc.textContent =
    mode === 'copy'
      ? `将已选的 ${users.length} 位 UP 主复制到以下分组（可多选，不选则归入默认分组）：`
      : `将已选的 ${users.length} 位 UP 主移动到以下分组（会替换原有分组，不选则移回默认分组）：`;
  bodyNode.appendChild(desc);

  const listWrap = document.createElement('div');
  listWrap.className = 'bsm-stack';
  listWrap.style.gap = '6px';
  for (const g of usableGroups) {
    const label = document.createElement('label');
    label.className = 'bsm-switch-row';
    label.style.cursor = 'pointer';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.onchange = () => {
      if (cb.checked) selectedTags.add(Number(g.tagid));
      else selectedTags.delete(Number(g.tagid));
    };
    const text = document.createElement('span');
    text.textContent = `${g.name} (${g.count ?? 0})`;
    label.append(text, cb);
    listWrap.appendChild(label);
  }
  bodyNode.appendChild(listWrap);

  const confirmed = await openModal({
    title: mode === 'copy' ? '跨页复制到分组' : '跨页移动到分组',
    bodyNode,
    buttons: [
      { label: '取消', value: false },
      { label: mode === 'copy' ? '确认复制' : '确认移动', variant: 'primary', value: true },
    ],
  });
  if (!confirmed) return;

  const mids = users.map((u) => u.mid);
  const tagIds = [...selectedTags];
  try {
    if (mode === 'copy') {
      await copyUsersToFollowGroups(mids, tagIds.length ? tagIds : [0]);
      showToast(`已将 ${mids.length} 位 UP 主复制到目标分组`, 'success', 3400);
    } else {
      await moveUsersToFollowGroups(mids, tagIds.length ? tagIds : [0]);
      showToast(`已将 ${mids.length} 位 UP 主移动到目标分组`, 'success', 3400);
    }
    if (followPagerSelfMid) followCacheStore.clear(followPagerSelfMid);
  } catch (err) {
    showToast(`分组操作失败：${err?.message || '请稍后重试'}`, 'error', 4000);
  }
}

async function runCrossPageBatchUnfollow(users, btn) {
  if (!users.length) return;
  const okConfirm = await confirmDialog(
    '跨页批量取消关注',
    `确定取消关注已选的 ${users.length} 位 UP 主？\n取消后会自动记录到「取关记录」，可随时单条或批量撤回并恢复原分组。`,
    { confirmText: `确认取关 (${users.length})`, danger: true },
  );
  if (!okConfirm) return;

  btn.disabled = true;
  const origText = btn.textContent;
  try {
    const res = await batchUnfollowUsers(users, {
      onProgress: ({ done, total }) => {
        btn.textContent = `取关中 ${done}/${total}`;
      },
    });
    const okSet = new Set(res.ok);
    const succeededUsers = users.filter((u) => okSet.has(String(u.mid)));
    if (succeededUsers.length) {
      recordBatchUnfollowHistory(succeededUsers);
      for (const u of succeededUsers) {
        followPagerSelectedMids.delete(String(u.mid));
      }
      syncPagedFollowCheckboxUI(followPagerRootEl);
      updateFollowBatchBarUI();
    }
    showToast(
      `批量取关完成：成功 ${res.ok.length} 人${res.failed.length ? `，失败 ${res.failed.length} 人` : ''}`,
      res.failed.length ? 'warn' : 'success',
      4500,
      succeededUsers.length
        ? {
            actionLabel: '查看记录',
            onAction: () => openUnfollowHistoryDrawer(),
          }
        : null,
    );
  } catch (err) {
    showToast(`批量取关失败：${err?.message || '未知错误'}`, 'error', 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function ensureFollowBatchBar() {
  if (typeof document === 'undefined') return null;
  if (followPagerBatchBarEl && followPagerBatchBarEl.isConnected) return followPagerBatchBarEl;
  const host = document.getElementById('bsm-root') || document.body;
  followPagerBatchBarEl = document.createElement('div');
  followPagerBatchBarEl.className = 'bsm-native-batch-bar';
  followPagerBatchBarEl.hidden = true;
  followPagerBatchBarEl.innerHTML = `
    <div class="bsm-native-batch-summary" data-bsm-batch-summary>跨页批量：已选 0 人</div>
    <div class="bsm-native-batch-actions">
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-batch-all>全选拼接页</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-batch-invert>反选拼接页</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-batch-clear>清空拼接</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-batch-copy disabled>复制到分组</button>
      <button type="button" class="bsm-btn bsm-btn-sm" data-bsm-batch-move disabled>移动到分组</button>
      <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-bsm-batch-unfollow disabled>批量取关</button>
    </div>
  `;

  followPagerBatchBarEl.querySelector('[data-bsm-batch-all]').onclick = () => {
    const allMids = getOrderedPagedFollowMids(followPagerRootEl);
    const allSelected = allMids.length > 0 && allMids.every((m) => followPagerSelectedMids.has(m));
    for (const m of allMids) {
      if (allSelected) followPagerSelectedMids.delete(m);
      else followPagerSelectedMids.add(m);
    }
    syncPagedFollowCheckboxUI(followPagerRootEl);
    updateFollowBatchBarUI();
  };
  followPagerBatchBarEl.querySelector('[data-bsm-batch-invert]').onclick = () => {
    const allMids = getOrderedPagedFollowMids(followPagerRootEl);
    for (const m of allMids) {
      if (followPagerSelectedMids.has(m)) followPagerSelectedMids.delete(m);
      else followPagerSelectedMids.add(m);
    }
    syncPagedFollowCheckboxUI(followPagerRootEl);
    updateFollowBatchBarUI();
  };
  followPagerBatchBarEl.querySelector('[data-bsm-batch-clear]').onclick = () => {
    followPagerSelectedMids.clear();
    followPagerLastCheckedMid = '';
    syncPagedFollowCheckboxUI(followPagerRootEl);
    updateFollowBatchBarUI();
  };
  followPagerBatchBarEl.querySelector('[data-bsm-batch-copy]').onclick = () => {
    const { all } = collectCrossPageSelectedFollowUsers();
    if (all.length) void openFollowGroupPickerModal('copy', all);
  };
  followPagerBatchBarEl.querySelector('[data-bsm-batch-move]').onclick = () => {
    const { all } = collectCrossPageSelectedFollowUsers();
    if (all.length) void openFollowGroupPickerModal('move', all);
  };
  const unfollowBtn = followPagerBatchBarEl.querySelector('[data-bsm-batch-unfollow]');
  unfollowBtn.onclick = () => {
    const { all } = collectCrossPageSelectedFollowUsers();
    if (all.length) void runCrossPageBatchUnfollow(all, unfollowBtn);
  };

  host.appendChild(followPagerBatchBarEl);
  return followPagerBatchBarEl;
}

function updateFollowBatchBarUI() {
  if (!followPagerBatchBarEl) return;
  const active = Boolean(followPagerState.isSelf && followPagerState.batchMode && isFollowListPage());
  const hasPaged = followPagerUsersByMid.size > 0;
  const { all, nativeCount, pagedOnlyCount } = active
    ? collectCrossPageSelectedFollowUsers()
    : { all: [], nativeCount: 0, pagedOnlyCount: 0 };

  followPagerBatchBarEl.hidden = !active || (!hasPaged && all.length === 0);
  if (followPagerBatchBarEl.hidden) return;

  const summaryEl = followPagerBatchBarEl.querySelector('[data-bsm-batch-summary]');
  summaryEl.textContent = `跨页批量：已选 ${all.length} 人（原生 ${nativeCount} + 拼接 ${pagedOnlyCount}，支持 Shift 连选）`;

  const allPagedMids = getOrderedPagedFollowMids(followPagerRootEl);
  const allBtn = followPagerBatchBarEl.querySelector('[data-bsm-batch-all]');
  const allPagedSelected = allPagedMids.length > 0 && allPagedMids.every((m) => followPagerSelectedMids.has(m));
  allBtn.disabled = allPagedMids.length === 0;
  allBtn.textContent = allPagedSelected ? '取消拼接全选' : `全选拼接页 (${allPagedMids.length})`;

  followPagerBatchBarEl.querySelector('[data-bsm-batch-invert]').disabled = allPagedMids.length === 0;
  followPagerBatchBarEl.querySelector('[data-bsm-batch-clear]').disabled = followPagerSelectedMids.size === 0;
  followPagerBatchBarEl.querySelector('[data-bsm-batch-copy]').disabled = all.length === 0;
  followPagerBatchBarEl.querySelector('[data-bsm-batch-move]').disabled = all.length === 0;
  followPagerBatchBarEl.querySelector('[data-bsm-batch-unfollow]').disabled = all.length === 0;
}

function syncFollowBatchModeState(root = followPagerRootEl) {
  if (!root) return;
  const nextBatch = detectNativeFollowBatchMode(root);
  const changed = nextBatch !== followPagerState.batchMode;
  followPagerState.batchMode = nextBatch;
  if (nextBatch) {
    root.setAttribute('data-bsm-batch-active', '1');
    ensureFollowBatchBar();
  } else {
    root.removeAttribute('data-bsm-batch-active');
    if (changed) {
      followPagerSelectedMids.clear();
      followPagerLastCheckedMid = '';
      syncPagedFollowCheckboxUI(root);
    }
  }
  updateFollowBatchBarUI();
}

function scheduleFollowBatchSync() {
  clearTimeout(followPagerBatchSyncTimer);
  followPagerBatchSyncTimer = setTimeout(() => {
    syncFollowBatchModeState(followPagerRootEl);
  }, 60);
}

function getFollowButtonText(user, followed) {
  if (!followed) return '+ 关注';
  if (isWhisperFollow(user)) return '悄悄关注';
  if (isMutualFollow(user)) return '已互粉';
  return '已关注';
}

function captureNativeFollowCardTemplate(root) {
  if (!root) return null;
  let fallbackCandidate = null;
  for (const child of root.children) {
    if (child.getAttribute?.('data-bsm-follow-paged') === '1') continue;
    if (!extractMidFromFollowCard(child)) continue;
    if (!fallbackCandidate) fallbackCandidate = child;
    if (!child.classList?.contains('bsm-card-unfollowed')) {
      const tpl = child.cloneNode(true);
      for (const node of tpl.querySelectorAll(
        '[data-bsm-quick-unfollow-btn], .bsm-follow-paged-check, [class*="pendent"], .bili-avatar-pendent-dom, .bili-avatar-icon, [class*="verify-icon"], [class*="official-icon"]',
      )) {
        node.remove();
      }
      // Remove only floating menu popups (never remove the follow button or its wrapper)
      for (const popup of tpl.querySelectorAll('[class*="popover-content"], [class*="dropdown-menu"], [class*="popper"]')) {
        if (!popup.querySelector('button') && !/已关注|已互粉|悄悄关注/.test(String(popup.textContent || ''))) {
          popup.remove();
        }
      }
      // Remove native batch checkboxes from template so we mount our managed cross-page checkbox cleanly
      for (const cb of tpl.querySelectorAll('input[type="checkbox"], .vui_checkbox, [role="checkbox"]')) {
        const wrapper = cb.closest('label') || cb;
        if (wrapper !== tpl) wrapper.remove();
      }
      tpl.classList.remove('bsm-card-unfollowed', 'is-selected', 'selected');
      return tpl;
    }
  }
  if (!fallbackCandidate) return null;
  const tpl = fallbackCandidate.cloneNode(true);
  for (const node of tpl.querySelectorAll('[data-bsm-quick-unfollow-btn], .bsm-follow-paged-check')) {
    node.remove();
  }
  tpl.classList.remove('bsm-card-unfollowed', 'is-selected', 'selected');
  return tpl;
}

function replaceButtonLabelPreservingIcon(btn, text) {
  const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
  let textNode = null;
  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue && walker.currentNode.nodeValue.trim()) {
      textNode = walker.currentNode;
      break;
    }
  }
  if (textNode) {
    textNode.nodeValue = ` ${text}`;
  } else {
    btn.textContent = text;
  }
}

function attachPagedCardInteractions(card, user, { canToggleFollow, followBtn }) {
  const mid = String(user?.mid || '');
  card._bsmUserMeta = user;
  if (mid) followPagerUsersByMid.set(mid, user);

  const cb = card.querySelector('[data-bsm-paged-cb]');
  const toggleCardSelection = (nextChecked, shiftKey = false) => {
    if (!mid) return;
    if (shiftKey && followPagerLastCheckedMid && followPagerLastCheckedMid !== mid) {
      const ordered = getOrderedPagedFollowMids(followPagerRootEl);
      const updated = computeRangeSelection(ordered, followPagerLastCheckedMid, mid, nextChecked, followPagerSelectedMids);
      followPagerSelectedMids.clear();
      for (const m of updated) followPagerSelectedMids.add(m);
    } else if (nextChecked) {
      followPagerSelectedMids.add(mid);
    } else {
      followPagerSelectedMids.delete(mid);
    }
    followPagerLastCheckedMid = mid;
    syncPagedFollowCheckboxUI(followPagerRootEl);
    updateFollowBatchBarUI();
  };

  if (cb) {
    cb.checked = followPagerSelectedMids.has(mid);
    card.classList.toggle('is-selected', cb.checked);
    cb.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleCardSelection(cb.checked, event.shiftKey);
    });
  }

  card.addEventListener('click', (event) => {
    if (!followPagerState.batchMode) return;
    if (event.target.closest('a, button, input, label')) return;
    const nextChecked = !followPagerSelectedMids.has(mid);
    toggleCardSelection(nextChecked, event.shiftKey);
  });

  if (canToggleFollow && mid && followBtn) {
    followBtn.classList.add('bsm-follow-paged-btn', 'is-followed');
    let followed = true;
    const isWhisper = isWhisperFollow(user);
    replaceButtonLabelPreservingIcon(followBtn, getFollowButtonText(user, followed));
    followBtn.onclick = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (followBtn.disabled) return;
      followBtn.disabled = true;
      const nextFollowed = !followed;
      const act = nextFollowed
        ? (isWhisper ? RELATION_ACT.WHISPER : RELATION_ACT.FOLLOW)
        : (isWhisper ? RELATION_ACT.UNWHISPER : RELATION_ACT.UNFOLLOW);
      try {
        await modifySingleRelation(mid, act);
        followed = nextFollowed;
        followBtn.classList.toggle('is-followed', followed);
        replaceButtonLabelPreservingIcon(followBtn, getFollowButtonText(user, followed));
        if (followPagerSelfMid) followCacheStore.clear(followPagerSelfMid);
      } catch (err) {
        followBtn.title = err?.message || '操作失败';
      } finally {
        followBtn.disabled = false;
      }
    };
  }

  if (canToggleFollow && mid) {
    enhanceFollowCardWithQuickUnfollow(card, user);
  }
}

function createClonedNativeFollowCard(template, user, { canToggleFollow, pn }) {
  if (!template) return null;
  const mid = String(user?.mid || '');
  const href = `https://space.bilibili.com/${encodeURIComponent(mid)}`;
  const invalid = isInvalidAccount(user);
  const vip = isVipUser(user);
  const face = normalizeImgUrl(user?.face || '');
  const uname = String(user?.uname || mid).trim() || mid;
  const signText = String(user?.sign || '').trim() || '这个人没有填简介啊~~~';

  const card = template.cloneNode(true);
  card.setAttribute('data-bsm-follow-paged', '1');
  card.setAttribute('data-bsm-mid', mid);
  card.dataset.bsmPn = String(pn);
  card.classList.add('bsm-follow-cloned-card');
  if (invalid) card.classList.add('is-invalid');

  // Update all space links
  const spaceLinks = [...card.querySelectorAll('a[href*="space.bilibili.com/"]')];
  for (const link of spaceLinks) {
    link.setAttribute('href', href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }

  // Update avatar image (also remove <picture><source srcset> so browser doesn't stick to template avatar)
  for (const srcEl of card.querySelectorAll('picture source, source[srcset]')) {
    srcEl.remove();
  }
  const avatarImg =
    card.querySelector('.bili-avatar-img, [class*="avatar"] img, img[src*="bfs/face"], img[src*="noface"]') ||
    card.querySelector('img');
  if (avatarImg && /^https?:\/\//.test(face)) {
    avatarImg.setAttribute('src', face);
    avatarImg.removeAttribute('srcset');
    avatarImg.removeAttribute('data-src');
    avatarImg.removeAttribute('data-lazy-src');
    avatarImg.setAttribute('loading', 'lazy');
    avatarImg.setAttribute('alt', uname);
    if (avatarImg.parentElement?.style?.backgroundImage) {
      avatarImg.parentElement.style.backgroundImage = '';
    }
  }

  // Find and update username node
  const nameNode =
    card.querySelector('.relation-card-info__uname, .fans-name, [class*="uname"], [class*="user-name"]') ||
    spaceLinks.find((a) => String(a.textContent || '').trim().length > 0);
  if (!avatarImg || !nameNode) return null;

  nameNode.textContent = uname;
  nameNode.setAttribute('title', uname);
  nameNode.style.color = vip ? '#fb7299' : '';
  nameNode.style.textDecoration = invalid ? 'line-through' : '';
  nameNode.style.opacity = invalid ? '0.65' : '';
  for (const cls of [...nameNode.classList]) {
    if (/vip|pink/i.test(cls)) nameNode.classList.remove(cls);
  }

  // Find and update sign node
  const signNode = card.querySelector(
    '.relation-card-info__sign, .auth-description, [class*="sign"], [class*="desc"], [class*="intro"]',
  );
  if (signNode && signNode !== nameNode) {
    signNode.textContent = signText;
    signNode.setAttribute('title', signText);
  }

  // Find native follow button (prefer innermost button matching follow text)
  const candidateBtns = [...card.querySelectorAll('button, [role="button"], [class*="follow-btn"], [class*="relation-btn"]')];
  const followBtn =
    candidateBtns.find((b) => !b.querySelector('button') && /关注|互粉/.test(String(b.textContent || ''))) ||
    candidateBtns.find((b) => /关注|互粉/.test(String(b.textContent || ''))) ||
    candidateBtns[0] ||
    null;
  if (followBtn && !canToggleFollow) {
    followBtn.style.display = 'none';
  }

  // Mount cross-page batch checkbox at the start of the card
  const checkLabel = document.createElement('label');
  checkLabel.className = 'bsm-follow-paged-check';
  checkLabel.title = '批量选择（支持 Shift 区间连选）';
  checkLabel.innerHTML = '<input type="checkbox" data-bsm-paged-cb />';
  card.prepend(checkLabel);

  attachPagedCardInteractions(card, user, { canToggleFollow, followBtn });
  return card;
}

function createPagedFollowCardElement(user, { isNewUI, canToggleFollow, pn }) {
  const cloned = createClonedNativeFollowCard(followPagerCardTemplate, user, { canToggleFollow, pn });
  if (cloned) return cloned;

  const mid = String(user?.mid || '');
  const href = `https://space.bilibili.com/${encodeURIComponent(mid)}`;
  const invalid = isInvalidAccount(user);
  const vip = isVipUser(user);
  const face = normalizeImgUrl(user?.face || '');
  const signText = String(user?.sign || '').trim() || '这个人没有填简介啊~~~';
  const tags = [];
  if (isSpecialFollow(user)) tags.push('特别关注');
  if (isMutualFollow(user)) tags.push('互关');
  if (isWhisperFollow(user)) tags.push('悄悄关注');

  const card = document.createElement(isNewUI ? 'div' : 'li');
  card.className = `bsm-follow-paged-card${invalid ? ' is-invalid' : ''}`;
  card.setAttribute('data-bsm-follow-paged', '1');
  card.setAttribute('data-bsm-mid', mid);
  card.dataset.bsmPn = String(pn);

  const badgeHtml = tags.length
    ? `<span class="bsm-follow-paged-badge">${escapeHTML(tags[0])}</span>`
    : '';

  card.innerHTML = `
    <label class="bsm-follow-paged-check" title="批量选择（支持 Shift 区间连选）">
      <input type="checkbox" data-bsm-paged-cb />
    </label>
    <a class="bsm-follow-paged-avatar" href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer">
      ${/^https?:\/\//.test(face) ? `<img loading="lazy" src="${escapeHTML(face)}" alt="" />` : ''}
    </a>
    <div class="bsm-follow-paged-info">
      <div class="bsm-follow-paged-name-row">
        <a class="bsm-follow-paged-name${vip ? ' is-vip' : ''}${invalid ? ' is-invalid' : ''}" href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML(user?.uname || mid)}">${escapeHTML(user?.uname || mid)}</a>
        ${badgeHtml}
      </div>
      <div class="bsm-follow-paged-sign" title="${escapeHTML(signText)}">${escapeHTML(signText)}</div>
      <div class="bsm-follow-paged-actions"></div>
    </div>
  `;

  let followBtn = null;
  if (canToggleFollow && mid) {
    const actionsEl = card.querySelector('.bsm-follow-paged-actions');
    followBtn = document.createElement('button');
    followBtn.type = 'button';
    followBtn.textContent = `☰ ${getFollowButtonText(user, true)}`;
    actionsEl.appendChild(followBtn);
  }

  attachPagedCardInteractions(card, user, { canToggleFollow, followBtn });
  return card;
}

function updateFollowPagerBarUI() {
  if (!followPagerBarEl) return;
  const statusEl = followPagerBarEl.querySelector('[data-follow-pager-status]');
  const pauseBtn = followPagerBarEl.querySelector('[data-follow-pager-pause]');
  const nextBtn = followPagerBarEl.querySelector('[data-follow-pager-next]');
  const clearBtn = followPagerBarEl.querySelector('[data-follow-pager-clear]');

  const totalPages = followPagerState.totalCount > 0
    ? Math.max(1, Math.ceil(followPagerState.totalCount / Math.max(1, followPagerState.pageSize)))
    : 0;
  const pageSpan = followPagerState.loadedPage > followPagerState.startPage
    ? `第 ${followPagerState.startPage} ~ ${followPagerState.loadedPage} 页`
    : `第 ${followPagerState.startPage} 页`;
  const totalLabel = totalPages ? ` / 共 ${totalPages} 页` : '';

  if (followPagerState.loading) {
    statusEl.textContent = `关注翻页拼接：正在加载第 ${followPagerState.loadedPage + 1} 页...`;
  } else if (followPagerState.error) {
    statusEl.textContent = `关注翻页拼接：${followPagerState.error}`;
  } else if (!followPagerState.hasMore) {
    statusEl.textContent = `关注翻页拼接：已加载全部（${pageSpan}${totalLabel}）`;
  } else if (followPagerState.paused) {
    statusEl.textContent = `关注翻页拼接已暂停（当前 ${pageSpan}${totalLabel}）`;
  } else {
    statusEl.textContent = `关注翻页拼接已开启（当前 ${pageSpan}${totalLabel}，向下滚动自动拼接下一页）`;
  }

  pauseBtn.textContent = followPagerState.paused ? '继续自动加载' : '暂停自动加载';
  nextBtn.disabled = followPagerState.loading || !followPagerState.hasMore;
  clearBtn.hidden = followPagerState.loadedPage <= followPagerState.startPage;
}

function ensureFollowPagerBar(root) {
  if (!root || !root.parentElement) return;
  if (followPagerBarEl && followPagerBarEl.isConnected && followPagerBarEl.parentElement === root.parentElement) return;
  if (followPagerBarEl) followPagerBarEl.remove();
  if (followPagerSentinelEl) followPagerSentinelEl.remove();

  followPagerBarEl = document.createElement('div');
  followPagerBarEl.className = 'bsm-pager-bar';
  followPagerBarEl.innerHTML = `
    <span data-follow-pager-status>关注翻页拼接已就绪</span>
    <div class="bsm-pager-bar-actions">
      <button type="button" class="bsm-pager-btn" data-bsm-unfollow-history-btn>取关记录 (${unfollowHistoryStore.count()})</button>
      <button type="button" class="bsm-pager-btn" data-follow-pager-pause>暂停自动加载</button>
      <button type="button" class="bsm-pager-btn" data-follow-pager-next>加载下一页</button>
      <button type="button" class="bsm-pager-btn" data-follow-pager-clear hidden>清除拼接</button>
    </div>
  `;
  followPagerBarEl.querySelector('[data-bsm-unfollow-history-btn]').onclick = () => void openUnfollowHistoryDrawer();
  followPagerBarEl.querySelector('[data-follow-pager-pause]').onclick = () => {
    followPagerState.paused = !followPagerState.paused;
    updateFollowPagerBarUI();
    if (!followPagerState.paused && followPagerState.hasMore) {
      const rect = followPagerSentinelEl?.getBoundingClientRect();
      if (rect && rect.top < window.innerHeight + 320) void loadNextNativeFollowPage();
    }
  };
  followPagerBarEl.querySelector('[data-follow-pager-next]').onclick = () => void loadNextNativeFollowPage();
  followPagerBarEl.querySelector('[data-follow-pager-clear]').onclick = () => {
    followPagerReqSeq++;
    clearFollowPagedElements(root);
    followPagerState.loadedPage = followPagerState.startPage;
    followPagerState.hasMore = true;
    followPagerState.loading = false;
    followPagerState.error = '';
    followPagerState.seenMids = collectNativeFollowMids(root);
    updateFollowPagerBarUI();
  };

  followPagerSentinelEl = document.createElement('div');
  followPagerSentinelEl.className = 'bsm-pager-sentinel';
  followPagerSentinelEl.style.cssText = 'height:1px;width:100%;pointer-events:none;';

  root.insertAdjacentElement('afterend', followPagerBarEl);
  followPagerBarEl.insertAdjacentElement('afterend', followPagerSentinelEl);

  if (followPagerObserver) followPagerObserver.disconnect();
  if (typeof IntersectionObserver !== 'undefined') {
    followPagerObserver = new IntersectionObserver(
      (entries) => {
        if (!settingsStore.get('enableNativeFollowInfiniteScroll')) return;
        if (followPagerState.paused || followPagerState.loading || !followPagerState.hasMore) return;
        if (followPagerState.seenMids.size === 0) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          const waitMs = Math.max(0, 800 - (Date.now() - followPagerLastLoadAt));
          if (waitMs > 0) {
            clearTimeout(followPagerCooldownTimer);
            followPagerCooldownTimer = setTimeout(() => {
              if (!followPagerState.paused && !followPagerState.loading && followPagerState.hasMore) {
                void loadNextNativeFollowPage();
              }
            }, waitMs);
          } else {
            void loadNextNativeFollowPage();
          }
        }
      },
      { rootMargin: '320px 0px' },
    );
    followPagerObserver.observe(followPagerSentinelEl);
  }
}

async function syncFollowPagerContext(forceReset = false) {
  if (!settingsStore.get('enableNativeFollowInfiniteScroll') || !isFollowListPage()) return;
  const found = findNativeFollowRoot();
  if (!found) return;
  const { root, isNewUI, nativeCardCount } = found;
  followPagerRootEl = root;
  ensureFollowPagerBar(root);

  const vmid = getSpaceMid();
  if (!followPagerSelfMid) {
    try {
      followPagerSelfMid = await getSelfMid();
    } catch {
      followPagerSelfMid = '';
    }
  }
  const isSelf = Boolean(followPagerSelfMid && vmid && followPagerSelfMid === vmid);
  const page = getNativeFollowCurrentPage();
  const orderType = readNativeFollowOrderType();
  const keyword = readNativeFollowKeyword();
  const filter = keyword ? { mode: 'search', tagid: null } : await resolveNativeFollowFilter(isSelf);
  const key = `${vmid}|${page}|${filter.mode}|${filter.tagid ?? ''}|${orderType}|${keyword}`;

  if (!forceReset && key === followPagerState.contextKey) {
    updateFollowPagerBarUI();
    return;
  }

  followPagerReqSeq++;
  clearFollowPagedElements(root);
  const inferredPs = page === 1 && (nativeCardCount === 24 || nativeCardCount === 20 || nativeCardCount === 50)
    ? nativeCardCount
    : (isNewUI ? 24 : 20);

  followPagerState.contextKey = key;
  followPagerState.vmid = vmid;
  followPagerState.isSelf = isSelf;
  followPagerState.mode = filter.mode;
  followPagerState.tagid = filter.tagid;
  followPagerState.orderType = orderType;
  followPagerState.keyword = keyword;
  followPagerState.pageSize = inferredPs;
  followPagerState.startPage = page;
  followPagerState.loadedPage = page;
  followPagerState.totalCount = 0;
  followPagerState.hasMore = Boolean(vmid);
  followPagerState.loading = false;
  followPagerState.error = '';
  followPagerState.seenMids = collectNativeFollowMids(root);
  followPagerCardTemplate = captureNativeFollowCardTemplate(root);
  updateFollowPagerBarUI();
  syncFollowBatchModeState(root);
  if (isSelf) scanFollowCardsForQuickUnfollow(root);
  refreshQuickUnfollowBadge();
}

export async function loadNextNativeFollowPage() {
  if (!settingsStore.get('enableNativeFollowInfiniteScroll') || !isFollowListPage()) return;
  if (followPagerState.loading || !followPagerState.hasMore) return;

  const found = findNativeFollowRoot();
  if (!found) return;
  const { root, isNewUI } = found;
  followPagerRootEl = root;

  if (!followPagerState.vmid) {
    await syncFollowPagerContext(true);
    if (!followPagerState.vmid) return;
  }

  const nextPn = followPagerState.loadedPage + 1;
  // Bilibili caps viewing others' followings at 5 pages when not self
  if (!followPagerState.isSelf && followPagerState.mode === 'all' && nextPn > 5) {
    followPagerState.hasMore = false;
    updateFollowPagerBarUI();
    return;
  }

  const expectedContext = followPagerState.contextKey;
  const reqSeq = ++followPagerReqSeq;

  followPagerState.loading = true;
  followPagerState.error = '';
  followPagerLastLoadAt = Date.now();
  updateFollowPagerBarUI();

  try {
    const page = await fetchNativeFollowPage({
      vmid: followPagerState.vmid,
      pn: nextPn,
      ps: followPagerState.pageSize,
      mode: followPagerState.mode,
      tagid: followPagerState.tagid,
      orderType: followPagerState.orderType,
      keyword: followPagerState.keyword,
    });
    if (reqSeq !== followPagerReqSeq || expectedContext !== followPagerState.contextKey) return;

    if (page.total > 0) {
      followPagerState.totalCount = page.total;
    }

    const freshUsers = [];
    for (const u of page.list) {
      const mid = String(u?.mid || '');
      if (!mid || followPagerState.seenMids.has(mid)) continue;
      followPagerState.seenMids.add(mid);
      freshUsers.push(u);
    }

    if (freshUsers.length) {
      const divider = document.createElement(isNewUI ? 'div' : 'li');
      divider.className = 'bsm-pager-divider';
      divider.setAttribute('data-bsm-follow-paged', '1');
      divider.textContent = `第 ${nextPn} 页`;
      root.appendChild(divider);

      if (!followPagerCardTemplate) {
        followPagerCardTemplate = captureNativeFollowCardTemplate(root);
      }
      const canToggleFollow = followPagerState.isSelf;
      for (const user of freshUsers) {
        root.appendChild(createPagedFollowCardElement(user, { isNewUI, canToggleFollow, pn: nextPn }));
      }
      syncFollowBatchModeState(root);
    }

    followPagerState.loadedPage = nextPn;
    followPagerState.hasMore = Boolean(page.hasMore) && page.list.length > 0;
  } catch (err) {
    if (reqSeq !== followPagerReqSeq) return;
    if (isRateLimitError(err)) {
      followPagerState.paused = true;
      followPagerState.error = '触发 B 站风控（HTTP 412），已自动暂停，请等待 1~3 分钟后点击「继续自动加载」';
    } else {
      followPagerState.error = err.message || '加载失败，可点击「加载下一页」重试';
    }
  } finally {
    if (reqSeq === followPagerReqSeq) {
      followPagerState.loading = false;
      updateFollowPagerBarUI();
    }
  }
}

export function notifyNativeFollowPagerContextChange() {
  if (!settingsStore.get('enableNativeFollowInfiniteScroll') || !isFollowListPage()) return;
  clearTimeout(followPagerContextTimer);
  followPagerContextTimer = setTimeout(() => {
    void syncFollowPagerContext(false);
  }, 260);
}

export function startNativeFollowPager() {
  if (typeof document === 'undefined' || !isFollowListPage()) return;
  if (!settingsStore.get('enableNativeFollowInfiniteScroll')) return;

  stopNativeFollowPager();
  let tries = 0;
  followPagerPollTimer = setInterval(() => {
    tries++;
    const found = findNativeFollowRoot();
    if (!found) {
      if (tries > 25) {
        clearInterval(followPagerPollTimer);
        followPagerPollTimer = null;
      }
      return;
    }
    clearInterval(followPagerPollTimer);
    followPagerPollTimer = null;
    followPagerRootEl = found.root;
    void syncFollowPagerContext(true);

    followPagerMutationObserver = new MutationObserver((mutations) => {
      const hasNativeChange = mutations.some((m) =>
        [...m.addedNodes, ...m.removedNodes].some(
          (node) => node.nodeType === 1 && node.getAttribute?.('data-bsm-follow-paged') !== '1',
        ),
      );
      if (hasNativeChange) {
        notifyNativeFollowPagerContextChange();
      }
    });
    followPagerMutationObserver.observe(found.root, { childList: true, subtree: false });

    const batchWatchTarget = found.root.closest('.follow-main, .relation-content') || found.root.parentElement || found.root;
    if (followPagerBatchObserver) followPagerBatchObserver.disconnect();
    followPagerBatchObserver = new MutationObserver(() => {
      scheduleFollowBatchSync();
    });
    followPagerBatchObserver.observe(batchWatchTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-checked'],
    });

    if (followPagerClickHandler) {
      document.removeEventListener('click', followPagerClickHandler, true);
    }
    followPagerClickHandler = (event) => {
      if (!followPagerRootEl || !isFollowListPage()) return;
      const target = event.target;
      if (!target || target.closest?.('#bsm-root')) return;

      const labelEl = target.closest?.('label, button, [role="checkbox"], [class*="select-all"], [class*="check-all"]');
      const labelText = String(labelEl?.textContent || '').trim();
      const clickedSelectAll = labelText === '全选' || /^全选\b/.test(labelText);

      if (clickedSelectAll && followPagerState.isSelf) {
        setTimeout(() => {
          syncFollowBatchModeState(followPagerRootEl);
          if (!followPagerState.batchMode) return;
          const stats = collectNativeFollowCardStats(followPagerRootEl);
          const allNativeChecked = stats.total > 0 && stats.checked === stats.total;
          const allMids = getOrderedPagedFollowMids(followPagerRootEl);
          if (allNativeChecked) {
            for (const m of allMids) followPagerSelectedMids.add(m);
          } else if (stats.checked === 0) {
            followPagerSelectedMids.clear();
          }
          syncPagedFollowCheckboxUI(followPagerRootEl);
          updateFollowBatchBarUI();
        }, 80);
      } else {
        scheduleFollowBatchSync();
      }
    };
    document.addEventListener('click', followPagerClickHandler, true);
  }, 600);
}

export function stopNativeFollowPager() {
  followPagerReqSeq++;
  if (followPagerPollTimer) {
    clearInterval(followPagerPollTimer);
    followPagerPollTimer = null;
  }
  if (followPagerObserver) {
    followPagerObserver.disconnect();
    followPagerObserver = null;
  }
  if (followPagerMutationObserver) {
    followPagerMutationObserver.disconnect();
    followPagerMutationObserver = null;
  }
  if (followPagerBatchObserver) {
    followPagerBatchObserver.disconnect();
    followPagerBatchObserver = null;
  }
  if (followPagerClickHandler && typeof document !== 'undefined') {
    document.removeEventListener('click', followPagerClickHandler, true);
    followPagerClickHandler = null;
  }
  clearTimeout(followPagerBatchSyncTimer);
  clearTimeout(followPagerContextTimer);
  clearTimeout(followPagerCooldownTimer);
  if (followPagerRootEl) {
    followPagerRootEl.removeAttribute('data-bsm-batch-active');
  }
  clearFollowPagedElements(followPagerRootEl || findNativeFollowRoot()?.root);
  if (followPagerBatchBarEl) {
    followPagerBatchBarEl.remove();
    followPagerBatchBarEl = null;
  }
  if (followPagerBarEl) {
    followPagerBarEl.remove();
    followPagerBarEl = null;
  }
  if (followPagerSentinelEl) {
    followPagerSentinelEl.remove();
    followPagerSentinelEl = null;
  }
  followPagerState.contextKey = '';
  followPagerState.loading = false;
  followPagerState.error = '';
  followPagerState.batchMode = false;
  followPagerCardTemplate = null;
}
