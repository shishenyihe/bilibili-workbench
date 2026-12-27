import { escapeHTML, formatDate, getSpaceMid, normalizeImgUrl } from '../core/utils.js';
import { followCacheStore, settingsStore, unfollowHistoryStore } from '../core/storage.js';
import { getSelfMid } from '../core/wbi.js';
import {
  fetchFollowGroups,
  isWhisperFollow,
  modifySingleRelation,
  moveUsersToFollowGroups,
  RELATION_ACT,
} from './follow.js';
import { confirmDialog, openDrawer, showToast } from '../ui/components.js';
import { ICONS } from '../ui/icons.js';

let quPollTimer = null;
let quMutationObserver = null;
let quContextTimer = null;
let quSelfMid = '';
let quRootEl = null;
let quFabEl = null;
let quGroupsCache = null;
const quSessionUnfollowed = new Map(); // mid -> record

function quIsFollowListPage(pathname = typeof location !== 'undefined' ? location.pathname : '') {
  return /\/(?:relation|fans)\/follow(?:\b|\/|\?|#|$)/.test(String(pathname || ''));
}

function quExtractMidFromCard(el) {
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

function quFindFollowRoot() {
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
    const hasCard = [...node.children].some((child) => quExtractMidFromCard(child));
    if (hasCard) return node;
  }

  // Fallback for new Bilibili space UI: locate the shared grid/flex container holding UP space links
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
  if (bestRoot && [...bestRoot.children].some((child) => quExtractMidFromCard(child))) {
    return bestRoot;
  }
  return null;
}

function quReadCurrentTagIdFromPage() {
  try {
    const u = new URL(location.href);
    const tagidParam = u.searchParams.get('tagid');
    if (tagidParam !== null && /^\d+$/.test(tagidParam) && Number(tagidParam) > 0) {
      return Number(tagidParam);
    }
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined' && Array.isArray(quGroupsCache)) {
    const activeItems = document.querySelectorAll(
      '.vui_sidebar-item--active, .follow-sidenav .cur, .follow-sidenav .active, .relation-nav .active',
    );
    for (const item of activeItems) {
      if (item.closest('#bsm-root')) continue;
      const label = String(item.textContent || '').trim().replace(/\s*\d+\s*$/, '').trim();
      const matched = quGroupsCache.find((g) => String(g?.name || '').trim() === label);
      if (matched && Number(matched.tagid) > 0) return Number(matched.tagid);
    }
  }
  return null;
}

function quIsWhisperPage() {
  try {
    const u = new URL(location.href);
    if (u.searchParams.get('whisper') === '1' || location.pathname.includes('whisper')) return true;
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') {
    const activeItems = document.querySelectorAll(
      '.vui_sidebar-item--active, .follow-sidenav .cur, .follow-sidenav .active, .relation-nav .active',
    );
    for (const item of activeItems) {
      if (item.closest('#bsm-root')) continue;
      if (String(item.textContent || '').includes('悄悄关注')) return true;
    }
  }
  return false;
}

export function resolveOriginalTagIds({ user = null, cachedUser = null, currentTagId = null } = {}) {
  const pickPositive = (arr) =>
    [...new Set((Array.isArray(arr) ? arr : []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];

  const fromUser = pickPositive(user?.tagIds || user?.tag);
  if (fromUser.length) return fromUser;

  const fromCache = pickPositive(cachedUser?.tag);
  if (fromCache.length) return fromCache;

  const cur = Number(currentTagId);
  if (Number.isInteger(cur) && cur > 0) return [cur];

  return [];
}

function quLookupCachedUser(mid) {
  if (!quSelfMid || !mid) return null;
  try {
    const cached = followCacheStore.get(quSelfMid);
    if (!cached || !Array.isArray(cached.followings)) return null;
    return cached.followings.find((u) => String(u?.mid || '') === String(mid)) || null;
  } catch {
    return null;
  }
}

export function extractUserMetaFromFollowCard(card, userHint = null) {
  const mid = String(userHint?.mid || quExtractMidFromCard(card) || '').trim();
  const cachedUser = quLookupCachedUser(mid);

  let uname = String(userHint?.uname || '').trim();
  if (!uname && card) {
    const nameEl =
      card.querySelector('.bsm-follow-paged-name, .relation-card-info__uname, .fans-name, a[href*="space.bilibili.com/"] .text, a[href*="space.bilibili.com/"]') ||
      null;
    const rawText = String(nameEl?.getAttribute?.('title') || nameEl?.textContent || '').trim();
    if (rawText) uname = rawText;
  }
  if (!uname && cachedUser?.uname) uname = String(cachedUser.uname);

  let face = String(userHint?.face || '').trim();
  if (!face && card) {
    const img = card.querySelector('img[src]');
    if (img) face = String(img.getAttribute('src') || '').trim();
  }
  if (!face && cachedUser?.face) face = String(cachedUser.face);

  let sign = String(userHint?.sign || '').trim();
  if (!sign && card) {
    const signEl = card.querySelector('.bsm-follow-paged-sign, .relation-card-info__sign, .auth-description, .desc');
    if (signEl) sign = String(signEl.getAttribute('title') || signEl.textContent || '').trim();
  }
  if (!sign && cachedUser?.sign) sign = String(cachedUser.sign);

  const isWhisper = Boolean(
    userHint?.isWhisper ||
      isWhisperFollow(userHint) ||
      isWhisperFollow(cachedUser) ||
      quIsWhisperPage(),
  );

  const tagIds = resolveOriginalTagIds({
    user: userHint,
    cachedUser,
    currentTagId: quReadCurrentTagIdFromPage(),
  });

  return {
    mid,
    uname: uname || mid,
    face: normalizeImgUrl(face),
    sign,
    isWhisper,
    tagIds,
  };
}

export async function undoUnfollowRecord(
  record,
  {
    getOwner = () => getSelfMid(true),
    modifyRelation = modifySingleRelation,
    moveGroups = moveUsersToFollowGroups,
    historyStore = unfollowHistoryStore,
  } = {},
) {
  const mid = String(record?.mid || '').trim();
  if (!mid) throw new Error('无效的 UP 主 ID');
  if (record.ownerMid && String(await getOwner()) !== String(record.ownerMid)) {
    throw new Error('当前账号与取关时不一致，已停止撤回');
  }
  const isWhisper = Boolean(record?.isWhisper);
  await modifyRelation(mid, isWhisper ? RELATION_ACT.WHISPER : RELATION_ACT.FOLLOW);

  let restoredGroups = false;
  let groupRestoreError = null;
  const tagIds = Array.isArray(record?.tagIds)
    ? record.tagIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
    : [];

  if (!isWhisper && tagIds.length > 0) {
    try {
      await moveGroups([mid], tagIds);
      restoredGroups = true;
    } catch (err) {
      groupRestoreError = err;
    }
  }

  historyStore.remove(mid);
  quSessionUnfollowed.delete(mid);
  if (quSelfMid) followCacheStore.clear(quSelfMid);

  return { mid, restoredGroups, groupRestoreError };
}

export function markFollowCardUnfollowedState(mid, unfollowed, record = null) {
  const targetMid = String(mid || '').trim();
  if (!targetMid) return;
  if (unfollowed && record) {
    quSessionUnfollowed.set(targetMid, record);
  } else if (!unfollowed) {
    quSessionUnfollowed.delete(targetMid);
  }

  if (typeof document === 'undefined') return;
  const root = quRootEl?.isConnected ? quRootEl : quFindFollowRoot();
  if (!root) return;

  for (const child of root.children) {
    if (quExtractMidFromCard(child) !== targetMid) continue;
    child.classList.toggle('bsm-card-unfollowed', Boolean(unfollowed));

    const quickBtn = child.querySelector('[data-bsm-quick-unfollow-btn]');
    if (quickBtn) {
      quickBtn.classList.toggle('is-undo', Boolean(unfollowed));
      quickBtn.textContent = unfollowed ? '撤回' : '取关';
      quickBtn.title = unfollowed ? '撤销取关并恢复原分组' : '一键取消关注（可撤回）';
    }

    const pagedFollowBtn = child.querySelector('.bsm-follow-paged-btn');
    if (pagedFollowBtn) {
      pagedFollowBtn.classList.toggle('is-followed', !unfollowed);
      pagedFollowBtn.textContent = unfollowed ? '+ 关注' : (record?.isWhisper ? '悄悄关注' : '已关注');
    }
  }
}

export function refreshQuickUnfollowBadge() {
  if (typeof document === 'undefined') return;
  const count = unfollowHistoryStore.count();

  for (const btn of document.querySelectorAll('[data-bsm-unfollow-history-btn]')) {
    btn.textContent = `取关记录 (${count})`;
  }

  if (quFabEl && quFabEl.isConnected) {
    const label = `取关记录（${count}）`;
    quFabEl.setAttribute('aria-label', label);
    quFabEl.title = label;
    if (!quFabEl.classList.contains('bsm-dock-action')) quFabEl.textContent = label;
    const enabled = settingsStore.get('enableNativeQuickUnfollow');
    quFabEl.hidden = !quIsFollowListPage() || (!enabled && count === 0);
  }
}

export function recordBatchUnfollowHistory(records = []) {
  if (!Array.isArray(records) || !records.length) return;
  const now = Date.now();
  const normalized = records.map((rec) => ({
    ...rec,
    source: 'batch',
    unfollowedAt: rec.unfollowedAt || now,
  }));
  unfollowHistoryStore.addMany(normalized);
  for (const rec of normalized) {
    markFollowCardUnfollowedState(rec.mid, true, rec);
  }
  if (quSelfMid) followCacheStore.clear(quSelfMid);
  refreshQuickUnfollowBadge();
}

async function quPerformQuickUnfollow(card, userHint, btn) {
  const meta = extractUserMetaFromFollowCard(card, userHint);
  if (!meta.mid) return;
  btn.disabled = true;
  try {
    const ownerMid = await getSelfMid(true);
    if (!ownerMid || ownerMid !== quSelfMid || ownerMid !== getSpaceMid()) {
      throw new Error('无法确认当前账号，请刷新关注页再操作');
    }
    await modifySingleRelation(meta.mid, meta.isWhisper ? RELATION_ACT.UNWHISPER : RELATION_ACT.UNFOLLOW);
    const record = { ...meta, ownerMid, source: 'quick', unfollowedAt: Date.now() };
    unfollowHistoryStore.add(record);
    if (quSelfMid) followCacheStore.clear(quSelfMid);
    markFollowCardUnfollowedState(meta.mid, true, record);
    refreshQuickUnfollowBadge();

    showToast(`已取消关注 ${meta.uname}`, 'info', 5200, {
      actionLabel: '撤回',
      onAction: async () => {
        try {
          const res = await undoUnfollowRecord(record);
          markFollowCardUnfollowedState(meta.mid, false, record);
          refreshQuickUnfollowBadge();
          if (res.groupRestoreError) {
            showToast(`已重新关注 ${meta.uname}（恢复原分组失败）`, 'warn', 3600);
          } else if (res.restoredGroups) {
            showToast(`已撤回：重新关注 ${meta.uname} 并恢复原分组`, 'success', 3200);
          } else {
            showToast(`已撤回：重新关注 ${meta.uname}`, 'success', 3000);
          }
        } catch (err) {
          showToast(`撤回失败：${err?.message || '未知错误'}`, 'error', 4000);
        }
      },
    });
  } catch (err) {
    showToast(`取消关注失败：${err?.message || '请稍后重试'}`, 'error', 3800);
  } finally {
    btn.disabled = false;
  }
}

async function quPerformQuickUndo(mid, btn) {
  const record =
    quSessionUnfollowed.get(mid) ||
    unfollowHistoryStore.list().find((item) => item.mid === mid) || { mid, uname: mid, isWhisper: false, tagIds: [] };
  btn.disabled = true;
  try {
    const res = await undoUnfollowRecord(record);
    markFollowCardUnfollowedState(mid, false, record);
    refreshQuickUnfollowBadge();
    if (res.groupRestoreError) {
      showToast(`已重新关注 ${record.uname}（恢复原分组失败）`, 'warn', 3600);
    } else if (res.restoredGroups) {
      showToast(`已撤回：重新关注 ${record.uname} 并恢复原分组`, 'success', 3200);
    } else {
      showToast(`已撤回：重新关注 ${record.uname}`, 'success', 3000);
    }
  } catch (err) {
    showToast(`撤回失败：${err?.message || '请稍后重试'}`, 'error', 4000);
  } finally {
    btn.disabled = false;
  }
}

export function enhanceFollowCardWithQuickUnfollow(card, userHint = null) {
  if (!card || card.nodeType !== 1) return;
  if (!settingsStore.get('enableNativeQuickUnfollow')) return;
  const mid = String(userHint?.mid || quExtractMidFromCard(card) || '').trim();
  if (!mid) return;

  if (userHint) {
    card._bsmUserMeta = userHint;
  }

  let btn = card.querySelector('[data-bsm-quick-unfollow-btn]');
  if (!btn) {
    if (typeof getComputedStyle === 'function' && getComputedStyle(card).position === 'static') {
      card.classList.add('bsm-quick-unfollow-host');
    }
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bsm-quick-unfollow-btn';
    btn.setAttribute('data-bsm-quick-unfollow-btn', '1');
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (btn.disabled) return;
      const isUndo = btn.classList.contains('is-undo');
      if (isUndo) {
        void quPerformQuickUndo(mid, btn);
      } else {
        void quPerformQuickUnfollow(card, card._bsmUserMeta || userHint, btn);
      }
    });
    card.appendChild(btn);
  }

  const isUnfollowed = quSessionUnfollowed.has(mid);
  card.classList.toggle('bsm-card-unfollowed', isUnfollowed);
  btn.classList.toggle('is-undo', isUnfollowed);
  btn.textContent = isUnfollowed ? '撤回' : '取关';
  btn.title = isUnfollowed ? '撤销取关并恢复原分组' : '一键取消关注（可撤回）';
}

function quEnsureGroupsCache() {
  if (Array.isArray(quGroupsCache)) return Promise.resolve(quGroupsCache);
  return fetchFollowGroups()
    .then((groups) => {
      quGroupsCache = Array.isArray(groups) ? groups : [];
      return quGroupsCache;
    })
    .catch(() => {
      quGroupsCache = [];
      return quGroupsCache;
    });
}

export async function openUnfollowHistoryDrawer() {
  const groups = await quEnsureGroupsCache();
  const groupNameMap = new Map(groups.map((g) => [Number(g.tagid), String(g.name || '')]));

  const container = document.createElement('div');
  container.className = 'bsm-stack';

  const selectedMids = new Set();
  let keyword = '';

  container.innerHTML = `
    <div class="bsm-row bsm-wrap" style="gap:8px;">
      <input type="search" class="bsm-input" style="flex:1;min-width:160px;" placeholder="搜索昵称 / MID..." data-qu-search />
      <button type="button" class="bsm-btn bsm-btn-sm" data-qu-select-all>全选</button>
      <button type="button" class="bsm-btn bsm-btn-primary bsm-btn-sm" data-qu-batch-undo disabled>批量撤回</button>
      <button type="button" class="bsm-btn bsm-btn-danger bsm-btn-sm" data-qu-clear>清空</button>
    </div>
    <div class="bsm-muted" style="font-size:12px;" data-qu-summary></div>
    <div class="bsm-unfollow-history-list" data-qu-list></div>
  `;

  const searchInput = container.querySelector('[data-qu-search]');
  const selectAllBtn = container.querySelector('[data-qu-select-all]');
  const batchUndoBtn = container.querySelector('[data-qu-batch-undo]');
  const clearBtn = container.querySelector('[data-qu-clear]');
  const summaryEl = container.querySelector('[data-qu-summary]');
  const listEl = container.querySelector('[data-qu-list]');

  const getFiltered = () => {
    const all = unfollowHistoryStore.list();
    const kw = keyword.trim().toLowerCase();
    if (!kw) return all;
    return all.filter((item) => item.uname.toLowerCase().includes(kw) || item.mid.includes(kw));
  };

  const render = () => {
    const all = unfollowHistoryStore.list();
    const filtered = getFiltered();
    const existingSet = new Set(all.map((x) => x.mid));
    for (const m of [...selectedMids]) {
      if (!existingSet.has(m)) selectedMids.delete(m);
    }

    summaryEl.textContent = `共 ${all.length} 条记录（最多保留 200 条），当前显示 ${filtered.length} 条，已选 ${selectedMids.size} 条`;
    batchUndoBtn.disabled = selectedMids.size === 0;
    batchUndoBtn.textContent = selectedMids.size > 0 ? `批量撤回 (${selectedMids.size})` : '批量撤回';
    clearBtn.disabled = all.length === 0;
    selectAllBtn.disabled = filtered.length === 0;
    const allFilteredSelected = filtered.length > 0 && filtered.every((x) => selectedMids.has(x.mid));
    selectAllBtn.textContent = allFilteredSelected ? '取消全选' : '全选';

    listEl.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'bsm-empty';
      empty.textContent = all.length ? '没有匹配的取关记录' : '暂无取关记录';
      listEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement('div');
      row.className = 'bsm-unfollow-history-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedMids.has(item.mid);
      cb.onchange = () => {
        if (cb.checked) selectedMids.add(item.mid);
        else selectedMids.delete(item.mid);
        render();
      };

      const avatar = document.createElement('img');
      avatar.className = 'bsm-avatar';
      avatar.loading = 'lazy';
      if (/^https?:\/\//.test(item.face)) avatar.src = item.face;
      avatar.alt = '';

      const info = document.createElement('div');
      info.className = 'bsm-unfollow-history-info';
      const href = `https://space.bilibili.com/${encodeURIComponent(item.mid)}`;
      const tagBadges = item.tagIds
        .map((id) => groupNameMap.get(id) || `分组#${id}`)
        .map((name) => `<span class="bsm-follow-paged-badge">${escapeHTML(name)}</span>`)
        .join('');
      const sourceLabel = item.source === 'batch' ? '批量取关' : '一键取关';
      const whisperBadge = item.isWhisper ? '<span class="bsm-follow-paged-badge">悄悄关注</span>' : '';

      info.innerHTML = `
        <div class="bsm-row bsm-wrap" style="gap:6px;">
          <a href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer" class="bsm-unfollow-history-name">${escapeHTML(item.uname)}</a>
          ${whisperBadge}
          ${tagBadges}
        </div>
        <div class="bsm-muted" style="font-size:11.5px;">MID: ${escapeHTML(item.mid)} · ${escapeHTML(sourceLabel)} · ${escapeHTML(formatDate(Math.floor(item.unfollowedAt / 1000)))}</div>
      `;

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'bsm-btn bsm-btn-primary bsm-btn-sm';
      undoBtn.textContent = '撤回';
      undoBtn.onclick = async () => {
        if (undoBtn.disabled) return;
        undoBtn.disabled = true;
        undoBtn.textContent = '撤回中...';
        try {
          const res = await undoUnfollowRecord(item);
          markFollowCardUnfollowedState(item.mid, false, item);
          selectedMids.delete(item.mid);
          refreshQuickUnfollowBadge();
          render();
          if (res.groupRestoreError) {
            showToast(`已重新关注 ${item.uname}（恢复原分组失败）`, 'warn', 3600);
          } else if (res.restoredGroups) {
            showToast(`已撤回：重新关注 ${item.uname} 并恢复原分组`, 'success', 3000);
          } else {
            showToast(`已撤回：重新关注 ${item.uname}`, 'success', 2800);
          }
        } catch (err) {
          undoBtn.disabled = false;
          undoBtn.textContent = '撤回';
          showToast(`撤回失败：${err?.message || '请稍后重试'}`, 'error', 3800);
        }
      };

      row.append(cb, avatar, info, undoBtn);
      listEl.appendChild(row);
    }
  };

  searchInput.addEventListener('input', () => {
    keyword = searchInput.value;
    render();
  });

  selectAllBtn.onclick = () => {
    const filtered = getFiltered();
    const allSelected = filtered.length > 0 && filtered.every((x) => selectedMids.has(x.mid));
    for (const item of filtered) {
      if (allSelected) selectedMids.delete(item.mid);
      else selectedMids.add(item.mid);
    }
    render();
  };

  batchUndoBtn.onclick = async () => {
    const targets = unfollowHistoryStore.list().filter((item) => selectedMids.has(item.mid));
    if (!targets.length) return;
    batchUndoBtn.disabled = true;
    let ok = 0;
    let fail = 0;
    const delayMs = Math.max(150, Number(settingsStore.get('batchOperationDelay') || 0.5) * 1000);
    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      batchUndoBtn.textContent = `撤回中 ${i + 1}/${targets.length}`;
      try {
        await undoUnfollowRecord(item);
        markFollowCardUnfollowedState(item.mid, false, item);
        selectedMids.delete(item.mid);
        ok++;
      } catch {
        fail++;
      }
      if (i < targets.length - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    refreshQuickUnfollowBadge();
    render();
    showToast(`批量撤回完成：成功 ${ok} 人${fail ? `，失败 ${fail} 人` : ''}`, fail ? 'warn' : 'success', 4000);
  };

  clearBtn.onclick = async () => {
    if (!await confirmDialog('清空取关记录', '确定清空本地保存的全部取关记录？清空后无法再通过记录撤回。', { danger: true })) {
      return;
    }
    unfollowHistoryStore.clear();
    selectedMids.clear();
    refreshQuickUnfollowBadge();
    render();
    showToast('已清空取关记录', 'info', 2400);
  };

  render();
  return openDrawer({ title: '取关记录（可撤回）', bodyNode: container });
}

function quEnsureFab() {
  if (typeof document === 'undefined') return;
  if (quFabEl && quFabEl.isConnected) {
    refreshQuickUnfollowBadge();
    return;
  }
  const root = document.getElementById('bsm-root');
  const rail = root?.querySelector('[data-bsm-dock-rail]');
  quFabEl = document.createElement('button');
  quFabEl.type = 'button';
  quFabEl.className = rail ? 'bsm-unfollow-fab bsm-dock-action' : 'bsm-unfollow-fab';
  if (rail) quFabEl.innerHTML = ICONS.history;
  quFabEl.onclick = () => void openUnfollowHistoryDrawer();
  (rail || root || document.body).appendChild(quFabEl);
  refreshQuickUnfollowBadge();
}

export function scanFollowCardsForQuickUnfollow(root = null) {
  const targetRoot = root || quRootEl || quFindFollowRoot();
  if (!targetRoot || !settingsStore.get('enableNativeQuickUnfollow')) return;
  quRootEl = targetRoot;
  for (const child of targetRoot.children) {
    if (child.classList?.contains('bsm-pager-divider')) continue;
    if (!quExtractMidFromCard(child)) continue;
    enhanceFollowCardWithQuickUnfollow(child, child._bsmUserMeta || null);
  }
}

function quScanCards(root) {
  scanFollowCardsForQuickUnfollow(root);
}

async function quSyncContext() {
  if (!quIsFollowListPage()) return;
  if (!quSelfMid) {
    try {
      quSelfMid = await getSelfMid();
    } catch {
      quSelfMid = '';
    }
  }
  const vmid = getSpaceMid();
  const isSelf = Boolean(quSelfMid && vmid && quSelfMid === vmid);
  if (!isSelf) {
    if (quFabEl) quFabEl.hidden = true;
    return;
  }

  quEnsureFab();
  if (!settingsStore.get('enableNativeQuickUnfollow')) return;
  void quEnsureGroupsCache();

  const root = quFindFollowRoot();
  if (!root) return;
  quRootEl = root;
  quScanCards(root);

  if (quMutationObserver) quMutationObserver.disconnect();
  quMutationObserver = new MutationObserver(() => {
    quScanCards(root);
  });
  quMutationObserver.observe(root, { childList: true, subtree: false });
}

export function notifyNativeQuickUnfollowContextChange() {
  if (!quIsFollowListPage()) return;
  clearTimeout(quContextTimer);
  quContextTimer = setTimeout(() => {
    void quSyncContext();
  }, 260);
}

export function startNativeQuickUnfollow() {
  if (typeof document === 'undefined' || !quIsFollowListPage()) return;
  stopNativeQuickUnfollow();
  let tries = 0;
  quPollTimer = setInterval(() => {
    tries++;
    const root = quFindFollowRoot();
    if (!root) {
      if (tries > 25) {
        clearInterval(quPollTimer);
        quPollTimer = null;
        void quSyncContext();
      }
      return;
    }
    clearInterval(quPollTimer);
    quPollTimer = null;
    void quSyncContext();
  }, 500);
}

export function stopNativeQuickUnfollow() {
  if (quPollTimer) {
    clearInterval(quPollTimer);
    quPollTimer = null;
  }
  if (quMutationObserver) {
    quMutationObserver.disconnect();
    quMutationObserver = null;
  }
  clearTimeout(quContextTimer);
  if (typeof document !== 'undefined') {
    for (const btn of document.querySelectorAll('[data-bsm-quick-unfollow-btn]')) {
      btn.remove();
    }
    for (const host of document.querySelectorAll('.bsm-quick-unfollow-host')) {
      host.classList.remove('bsm-quick-unfollow-host');
    }
    for (const card of document.querySelectorAll('.bsm-card-unfollowed')) {
      card.classList.remove('bsm-card-unfollowed');
    }
  }
  if (quFabEl) {
    quFabEl.remove();
    quFabEl = null;
  }
  quRootEl = null;
}
