import {
  bv2av,
  copyToClipboard,
  decodeHTMLEntities,
  escapeHTML,
  formatDate,
  formatDuration,
  getCurrentFavFidFromURL,
  getSpaceMid,
  normalizeImgUrl,
  sleep,
} from '../core/utils.js';
import { FAVFIX_CATEGORIES } from '../core/zones.js';
import { favFixCache, FAVFIX_TITLE_GUESS_SUFFIX, settingsStore } from '../core/storage.js';
import { biliGet, externalGetJSON } from '../core/http.js';

export function isInvalidVideoItem(video) {
  if (!video) return false;
  return video.title === '已失效视频' || Number(video.attr) === 9 || Number(video.attr) === 1;
}

export function isHiddenVideoItem(video) {
  if (!video) return false;
  return Boolean(video._isHidden || (video.rights && Number(video.rights.autoplay) === 0));
}

export function getArchiveUrl(avid, archiveType) {
  if (archiveType === 'bp') return `https://www.biliplus.com/video/av${avid}/`;
  if (archiveType === 'jj') return `https://www.jijidown.com/api/v1/video/get_info?id=${avid}`;
  return `https://www.biliplus.com/video/av${avid}/`;
}

export function buildVideoDetailTooltip(media, fixed = null) {
  const avid = String(media?.id || media?.aid || (media?.bvid ? bv2av(media.bvid) : ''));
  const bvid = media?.bvid || '';
  const title = fixed?.title || media?.title || '未知标题';
  const author = (media?.upper?.name && media.upper.name !== '账号已注销')
    ? media.upper.name
    : (fixed?.author || media?.upper?.name || '未知UP主');
  const mid = media?.upper?.mid || '';
  const intro = media?.intro || '无简介';
  const tid = fixed?.tid || media?.tid || 0;
  const catName = FAVFIX_CATEGORIES[tid] || media?.tname || (tid ? `分区#${tid}` : '未知分区');
  const duration = formatDuration(media?.duration || 0);
  const pubtime = formatDate(media?.pubtime || 0, true);
  const favtime = formatDate(media?.fav_time || 0, true);
  const parts = Array.isArray(fixed?.parts) && fixed.parts.length
    ? fixed.parts
    : (Array.isArray(media?.pages) ? media.pages.map((p) => p.title || p.part || '') : []);

  const lines = [
    `AV号：av${avid}`,
    bvid ? `BV号：${bvid}` : '',
    `标题：${title}`,
    `UP主：${author}${mid ? ` (https://space.bilibili.com/${mid})` : ''}`,
    `分区：${catName}`,
    `时长：${duration} | 投稿：${pubtime} | 收藏：${favtime}`,
    `简介：${intro}`,
  ].filter(Boolean);

  if (parts.length > 0) {
    lines.push(`分P (${parts.length})：${parts.slice(0, 10).map((p, i) => `P${i + 1} ${p}`).join(' / ')}`);
  }

  const stat = media?.cnt_info || {};
  const play = stat.play ?? '-';
  const collect = stat.collect ?? '-';
  const danmaku = stat.danmaku ?? '-';
  const thumbUp = fixed?.thumb_up || stat.thumb_up || '-';
  const coin = fixed?.coin || '-';
  const reply = fixed?.reply || '-';
  lines.push(`数据：播放 ${play} | 收藏 ${collect} | 弹幕 ${danmaku} | 点赞 ${thumbUp} | 投币 ${coin} | 评论 ${reply}`);

  if (Number(media?.attr) === 9) lines.push('状态：UP主自行删除');
  else if (Number(media?.attr) === 1) lines.push('状态：其他原因失效');
  else if (isHiddenVideoItem(media)) lines.push('状态：被UP主隐藏（仅自己可见）');

  return lines.join('\n');
}

export async function queryBiliplusBatch(avids, { chunkSize = 50, controller = null } = {}) {
  const unique = [...new Set(avids.map((x) => String(x)).filter(Boolean))];
  if (!unique.length) return { hits: new Map(), missed: [], rateLimited: false };
  const hits = new Map();
  const missed = [];
  let rateLimited = false;
  const step = Math.max(1, Number(chunkSize) || 50);

  for (let i = 0; i < unique.length; i += step) {
    if (controller) await controller.waitIfPaused();
    const batch = unique.slice(i, i + step);
    if (rateLimited) {
      missed.push(...batch);
      continue;
    }
    const url = `https://www.biliplus.com/api/aidinfo?aid=${batch.join(',')}`;
    const res = await externalGetJSON(url);
    if (Number(res?.code) === -503) {
      rateLimited = true;
      missed.push(...batch);
      continue;
    }
    const data = res?.data || {};
    for (const avid of batch) {
      const info = data[avid];
      if (info && info.title) {
        hits.set(avid, {
          archive: 'bp',
          title: decodeHTMLEntities(info.title).trim(),
          pic: info.pic ? normalizeImgUrl(info.pic) : '',
          author: info.author || '',
        });
      } else {
        missed.push(avid);
      }
    }
    if (i + step < unique.length) await sleep(200);
  }
  return { hits, missed, rateLimited };
}

export async function refineBiliplusDetail(avid, retry = 0) {
  const url = `https://www.biliplus.com/api/view?id=${encodeURIComponent(avid)}`;
  const res = await externalGetJSON(url);
  if (Number(res?.code) === -503) {
    if (retry < 2) {
      await sleep(10000);
      return refineBiliplusDetail(avid, retry + 1);
    }
    return null;
  }
  if (!res || Number(res.code) !== 0 && !res.title && !res.list) return null;
  const parts = Array.isArray(res.list) ? res.list.map((p) => p.part || p.title || '').filter(Boolean) : [];
  const ff = res?.v2_app_api?.first_frame ? normalizeImgUrl(res.v2_app_api.first_frame) : '';
  const detail = {
    title: res.title ? decodeHTMLEntities(res.title).trim() : '',
    pic: res.pic ? normalizeImgUrl(res.pic) : '',
    ff,
    author: res.author || '',
    parts,
    tid: Number(res.tid) || 0,
    thumb_up: Number(res?.v2_app_api?.stat?.like) || 0,
    coin: Number(res.coins || res?.v2_app_api?.stat?.coin) || 0,
    reply: Number(res.review || res?.v2_app_api?.stat?.reply) || 0,
  };
  if (detail.title) favFixCache.update(avid, 'title', detail.title);
  if (detail.pic) favFixCache.update(avid, 'pic', detail.pic);
  if (detail.ff) favFixCache.update(avid, 'ff', detail.ff);
  if (detail.author) favFixCache.update(avid, 'author', detail.author);
  if (detail.parts.length) favFixCache.update(avid, 'parts', detail.parts);
  if (detail.tid) favFixCache.update(avid, 'tid', detail.tid);
  if (detail.thumb_up) favFixCache.update(avid, 'thumb_up', detail.thumb_up);
  if (detail.coin) favFixCache.update(avid, 'coin', detail.coin);
  if (detail.reply) favFixCache.update(avid, 'reply', detail.reply);
  return favFixCache.get(avid);
}

export async function queryJijidownSingle(avid, { isDecisive = true, isForPic = false } = {}) {
  const url = `https://www.jijidown.com/api/v1/video/get_info?id=${encodeURIComponent(avid)}`;
  const res = await externalGetJSON(url);
  if (!res || Number(res.code) === 0 || res.upid === undefined) {
    return { status: 'rate_limited', data: null };
  }
  const notFound =
    Number(res.upid) === -1 ||
    Number(res.upid) === 0 ||
    !res.title ||
    res.title === '视频已失效' ||
    res.title === '已失效视频';
  if (notFound) {
    if (isDecisive) {
      favFixCache.update(avid, 'archive', 'nohit');
    }
    return { status: 'nohit', data: favFixCache.get(avid) || { archive: 'nohit' } };
  }

  const pic = res.img ? normalizeImgUrl(res.img) : '';
  if (isForPic) {
    if (pic) favFixCache.update(avid, 'pic', pic);
    return { status: 'hit', data: favFixCache.get(avid) };
  }

  favFixCache.update(avid, 'archive', 'jj');
  favFixCache.update(avid, 'title', res.title);
  if (pic) favFixCache.update(avid, 'pic', pic);
  if (res.up) favFixCache.update(avid, 'author', res.up);
  return { status: 'hit', data: favFixCache.get(avid) };
}

export function applyGuessedTitleFromMedia(media) {
  const avid = String(media?.id || media?.aid || (media?.bvid ? bv2av(media.bvid) : ''));
  if (!avid) return null;
  if (media?.pages?.length === 1 && media.pages[0]?.title) {
    const guessed = `${media.pages[0].title}${FAVFIX_TITLE_GUESS_SUFFIX}`;
    favFixCache.update(avid, 'title', guessed);
  }
  return favFixCache.get(avid);
}

export async function fixInvalidVideos(videos, { forceRefresh = false, refineDetails = false, controller = null, onProgress = null } = {}) {
  const results = new Map();
  const toQuery = [];

  for (const v of videos) {
    const avid = String(v?.id || v?.aid || (v?.bvid ? bv2av(v.bvid) : ''));
    if (!avid) continue;
    applyGuessedTitleFromMedia(v);
    const cached = favFixCache.get(avid);
    if (!forceRefresh && cached && cached.archive !== undefined) {
      results.set(avid, cached);
    } else {
      toQuery.push({ avid, video: v });
    }
  }

  if (onProgress) onProgress({ done: results.size, total: videos.length, stage: 'cache' });
  if (!toQuery.length) return results;

  // Step 1: Biliplus batch
  let missedAvids = toQuery.map((x) => x.avid);
  try {
    const bpRes = await queryBiliplusBatch(missedAvids, { controller });
    missedAvids = bpRes.missed;
    for (const [avid, info] of bpRes.hits.entries()) {
      if (controller) await controller.waitIfPaused();
      favFixCache.update(avid, 'archive', 'bp');
      favFixCache.update(avid, 'title', info.title);
      if (info.pic) favFixCache.update(avid, 'pic', info.pic);
      if (info.author) favFixCache.update(avid, 'author', info.author);
      // Secondary Jijidown lookup if cover is not bfs/archive
      if (info.pic && !/bfs\/archive/i.test(info.pic)) {
        try {
          await queryJijidownSingle(avid, { isDecisive: false, isForPic: true });
        } catch {
          // ignore
        }
      }
      if (refineDetails) {
        try {
          await refineBiliplusDetail(avid);
        } catch {
          // ignore
        }
      }
      results.set(avid, favFixCache.get(avid));
    }
  } catch (err) {
    if (err?.message === 'TASK_CANCELLED') throw err;
    // Fallback all to Jijidown
  }

  if (onProgress) onProgress({ done: results.size, total: videos.length, stage: 'biliplus' });

  // Step 2: Jijidown fallback for missed avids
  for (const avid of missedAvids) {
    if (controller) await controller.waitIfPaused();
    try {
      const jjRes = await queryJijidownSingle(avid, { isDecisive: true });
      if (jjRes.data) results.set(avid, jjRes.data);
    } catch {
      results.set(avid, favFixCache.get(avid) || { archive: 'error' });
    }
    if (onProgress) onProgress({ done: results.size, total: videos.length, stage: 'jijidown' });
  }

  return results;
}

export function mergeHiddenVideos(publicMedias = [], privateMedias = []) {
  const pubIds = new Set(publicMedias.map((m) => String(m?.id || m?.aid || '')));
  const merged = publicMedias.map((m) => ({
    ...m,
    _isHidden: Boolean(m?.rights && Number(m.rights.autoplay) === 0),
  }));
  for (const pm of privateMedias) {
    const pid = String(pm?.id || pm?.aid || '');
    if (pid && !pubIds.has(pid)) {
      merged.push({ ...pm, _isHidden: true });
      pubIds.add(pid);
    }
  }
  return merged;
}

export async function fetchPageHiddenVideos(fid, pn = 1, ps = 20) {
  const pubUrl = `https://api.bilibili.com/medialist/gateway/base/spaceDetail?media_id=${encodeURIComponent(fid)}&pn=${pn}&ps=${ps}&order=mtime&type=0&jsonp=jsonp`;
  const priUrl = `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${encodeURIComponent(fid)}&pn=${pn}&ps=${ps}&order=mtime&type=0&platform=web`;
  const [pubRes, priRes] = await Promise.allSettled([biliGet(pubUrl), biliGet(priUrl)]);
  const pubMedias = pubRes.status === 'fulfilled' && pubRes.value?.code === 0 ? (pubRes.value?.data?.medias || []) : [];
  const priMedias = priRes.status === 'fulfilled' && priRes.value?.code === 0 ? (priRes.value?.data?.medias || []) : [];
  if (!pubMedias.length) {
    return priMedias.map((m) => ({ ...m, _isHidden: Boolean(m?.rights && Number(m.rights.autoplay) === 0) }));
  }
  return mergeHiddenVideos(pubMedias, priMedias);
}

// ==================== Native Bilibili Favlist Page Auto-Fixer (Zero jQuery) ====================

let nativeObserver = null;
let nativeDebounceTimer = null;
let nativePollTimer = null;
let nativePassSeq = 0;
let lastHiddenCheckedKey = '';

export function isFavlistPage() {
  if (typeof location === 'undefined') return false;
  return /space\.bilibili\.com\/\d+\/favlist/i.test(location.href);
}

export function findNativeFavRoot() {
  if (typeof document === 'undefined') return null;
  const newRoot = document.querySelector('div.fav-list-main div.items');
  if (newRoot) return { root: newRoot, isNewUI: true };
  const oldRoot = document.querySelector('ul.fav-video-list.content');
  if (oldRoot) return { root: oldRoot, isNewUI: false };
  return null;
}

export function getNativeCurrentPage() {
  if (typeof document === 'undefined') return 1;
  const selectors = [
    '.vui_pagenation--btn-num.vui_button--active-blue',
    '.vui_pagenation--btn-num.vui_button--active',
    '.bili-pagination .vui_button--active',
    '.be-pager-item-active',
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    const num = Number.parseInt(el?.textContent?.trim() || '', 10);
    if (Number.isInteger(num) && num > 0) return num;
  }
  return 1;
}

function getCardElements(root, isNewUI) {
  const list = isNewUI
    ? [...root.querySelectorAll(':scope > div')]
    : [...root.querySelectorAll('li.small-item')];
  return list.filter(
    (el) =>
      !el.classList.contains('bsm-native-hidden-card') &&
      !el.classList.contains('bsm-pager-divider') &&
      el.getAttribute('data-bsm-paged') !== '1',
  );
}

export function extractBvidFromCard(card, isNewUI) {
  if (!isNewUI) {
    const attrBv = card.getAttribute('data-aid') || '';
    if (/^BV/i.test(attrBv)) return attrBv;
  }
  const link = card.querySelector('a[href*="/video/"]');
  const href = link?.getAttribute('href') || '';
  const m = href.match(/(BV[0-9A-Za-z]{10})/);
  return m ? m[1] : '';
}

export function isNativeCardInvalid(card, isNewUI) {
  if (!isNewUI) return card.classList.contains('disabled');
  const titleLink = card.querySelector('.bili-video-card__title a, .bsm-paged-title, a[title]');
  return titleLink?.textContent?.trim() === '已失效视频';
}

export function applyNativeCardFix(card, isNewUI, avid, bvid, fixed) {
  if (!fixed) return;
  const titleEl = isNewUI
    ? card.querySelector('.bili-video-card__title a, .bsm-paged-title')
    : card.querySelector('a.title, .bsm-paged-title');
  const coverLink = card.querySelector('a[href*="/video/"], a.cover');
  const imgEl = card.querySelector('img');

  if (!isNewUI) card.classList.remove('disabled');
  card.setAttribute('data-bsm-fixed', '1');

  if (titleEl && fixed.title) {
    titleEl.textContent = fixed.title;
    titleEl.title = fixed.title;
    titleEl.style.color = '#999';
    titleEl.style.textDecoration = 'line-through';
    if (fixed.archive && fixed.archive !== 'nohit') {
      titleEl.setAttribute('href', getArchiveUrl(avid, fixed.archive));
      titleEl.setAttribute('target', '_blank');
    }
  }
  if (imgEl && fixed.pic) {
    imgEl.src = normalizeImgUrl(fixed.pic);
  }
  if (coverLink && !coverLink.dataset.bsmCopyBound) {
    coverLink.dataset.bsmCopyBound = '1';
    const infoText = `AV号：av${avid}\nBV号：${bvid}\n标题：${fixed.title || '未知'}\nUP主：${fixed.author || '未知'}`;
    coverLink.title = `${infoText}\n(点击复制基础信息)`;
    coverLink.addEventListener('click', (e) => {
      if (e.altKey) {
        e.preventDefault();
        copyToClipboard(infoText);
      }
    });
  }
  // Subtle badge on card
  if (!card.querySelector('.bsm-native-badge')) {
    const badge = document.createElement('span');
    badge.className = 'bsm-native-badge';
    badge.textContent = fixed.archive === 'nohit' ? '未找到存档' : `已修复(${fixed.archive || 'cache'})`;
    badge.style.cssText =
      'position:absolute;top:6px;left:6px;z-index:9;padding:2px 6px;border-radius:4px;font-size:11px;font-weight:600;background:rgba(251,114,153,.92);color:#fff;pointer-events:none;';
    card.style.position = card.style.position || 'relative';
    card.appendChild(badge);
  }
}

export function createHiddenVideoCardElement(hm, isNewUI, { fid = '', pn = 1, paged = false } = {}) {
  const cardEl = document.createElement(isNewUI ? 'div' : 'li');
  cardEl.className = 'bsm-native-hidden-card';
  cardEl.dataset.bsmFid = String(fid);
  cardEl.dataset.bsmPn = String(pn);
  if (paged) cardEl.setAttribute('data-bsm-paged', '1');
  cardEl.style.cssText =
    'border:2px solid #fa2;border-radius:8px;padding:8px;background:rgba(255,170,34,.08);position:relative;';
  cardEl.innerHTML = `
    <a href="https://www.bilibili.com/video/${escapeHTML(hm.bvid)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;color:inherit;">
      <img src="${escapeHTML(normalizeImgUrl(hm.cover))}" style="width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:6px;" />
      <div style="margin-top:6px;font-size:13px;font-weight:600;line-height:1.4;">${escapeHTML(hm.title)}</div>
      <div style="margin-top:4px;font-size:12px;color:#888;">UP: ${escapeHTML(hm.upper?.name || '未知')} · 被UP隐藏</div>
    </a>
  `;
  return cardEl;
}

export function clearStaleNativeHiddenCards(root, currentFid, currentPn) {
  if (!root) return 0;
  let removed = 0;
  const fidStr = String(currentFid || '');
  const pnStr = String(currentPn || 1);
  for (const el of root.querySelectorAll('.bsm-native-hidden-card:not([data-bsm-paged="1"])')) {
    if (el.dataset.bsmFid !== fidStr || el.dataset.bsmPn !== pnStr) {
      el.remove();
      removed++;
    }
  }
  return removed;
}

export async function runNativeFavFixPass() {
  if (!settingsStore.get('enableNativeFavFix') || !isFavlistPage()) return;
  const found = findNativeFavRoot();
  if (!found) return;
  const { root, isNewUI } = found;
  const passSeq = ++nativePassSeq;
  const fid = getCurrentFavFidFromURL();
  const currentPn = getNativeCurrentPage();

  // Always clear hidden cards belonging to any previous folder or page immediately
  clearStaleNativeHiddenCards(root, fid, currentPn);

  const cards = getCardElements(root, isNewUI);
  const invalidEntries = [];

  for (const card of cards) {
    if (card.getAttribute('data-bsm-fixed') === '1') continue;
    if (!isNativeCardInvalid(card, isNewUI)) continue;
    const bvid = extractBvidFromCard(card, isNewUI);
    const avid = bvid ? bv2av(bvid) : '';
    if (!avid) continue;
    invalidEntries.push({ card, avid, bvid });
  }

  if (invalidEntries.length) {
    const fixedMap = await fixInvalidVideos(
      invalidEntries.map((e) => ({ id: e.avid, bvid: e.bvid, title: '已失效视频' })),
      { forceRefresh: false, refineDetails: false },
    );
    if (passSeq !== nativePassSeq) return;
    for (const entry of invalidEntries) {
      const fixed = fixedMap.get(entry.avid);
      if (fixed && entry.card.isConnected) {
        applyNativeCardFix(entry.card, isNewUI, entry.avid, entry.bvid, fixed);
      }
    }
  }

  // Also check hidden videos on current (fid, page)
  const hiddenKey = fid ? `${fid}:${currentPn}` : '';
  if (fid && lastHiddenCheckedKey !== hiddenKey) {
    try {
      const pageMedias = await fetchPageHiddenVideos(fid, currentPn, 20);
      // Guard against stale async response after user switched folder or page
      if (passSeq !== nativePassSeq || getCurrentFavFidFromURL() !== fid || getNativeCurrentPage() !== currentPn) {
        return;
      }
      const latestFound = findNativeFavRoot();
      if (!latestFound) return;
      const latestRoot = latestFound.root;
      clearStaleNativeHiddenCards(latestRoot, fid, currentPn);
      lastHiddenCheckedKey = hiddenKey;

      const hiddenList = pageMedias.filter((m) => m._isHidden);
      if (hiddenList.length) {
        const latestCards = getCardElements(latestRoot, latestFound.isNewUI);
        const existingBvids = new Set(latestCards.map((c) => extractBvidFromCard(c, latestFound.isNewUI)).filter(Boolean));
        const existingHiddenBvids = new Set(
          [...latestRoot.querySelectorAll('.bsm-native-hidden-card:not([data-bsm-paged="1"])')]
            .map((c) => extractBvidFromCard(c, latestFound.isNewUI))
            .filter(Boolean),
        );
        const firstDivider = latestRoot.querySelector('.bsm-pager-divider');
        for (const hm of hiddenList) {
          if (!hm.bvid || existingBvids.has(hm.bvid) || existingHiddenBvids.has(hm.bvid)) continue;
          const cardEl = createHiddenVideoCardElement(hm, latestFound.isNewUI, { fid, pn: currentPn });
          if (firstDivider) latestRoot.insertBefore(cardEl, firstDivider);
          else latestRoot.appendChild(cardEl);
        }
      }
    } catch {
      // ignore non-critical hidden lookup errors
    }
  }
}

export function notifyNativeFavContextChange() {
  nativePassSeq++;
  lastHiddenCheckedKey = '';
  const found = findNativeFavRoot();
  if (found) {
    clearStaleNativeHiddenCards(found.root, getCurrentFavFidFromURL(), getNativeCurrentPage());
  }
  if (!settingsStore.get('enableNativeFavFix') || !isFavlistPage()) return;
  clearTimeout(nativeDebounceTimer);
  nativeDebounceTimer = setTimeout(() => runNativeFavFixPass(), 350);
}

export function startNativeFavFixer() {
  if (typeof document === 'undefined' || !isFavlistPage()) return;
  if (!settingsStore.get('enableNativeFavFix')) return;

  stopNativeFavFixer();
  let tries = 0;
  nativePollTimer = setInterval(() => {
    tries++;
    const found = findNativeFavRoot();
    if (!found) {
      if (tries > 20) {
        clearInterval(nativePollTimer);
        nativePollTimer = null;
      }
      return;
    }
    clearInterval(nativePollTimer);
    nativePollTimer = null;
    const delayMs = Math.max(500, Number(settingsStore.get('nativeFavFixDelay') || 2) * 1000);
    clearTimeout(nativeDebounceTimer);
    nativeDebounceTimer = setTimeout(() => runNativeFavFixPass(), delayMs);

    nativeObserver = new MutationObserver(() => {
      if (!settingsStore.get('enableNativeFavFix')) return;
      clearTimeout(nativeDebounceTimer);
      nativeDebounceTimer = setTimeout(() => runNativeFavFixPass(), Math.min(delayMs, 800));
    });
    nativeObserver.observe(found.root, { childList: true, subtree: false });
  }, 600);
}

export function stopNativeFavFixer() {
  nativePassSeq++;
  lastHiddenCheckedKey = '';
  if (nativePollTimer) {
    clearInterval(nativePollTimer);
    nativePollTimer = null;
  }
  if (nativeObserver) {
    nativeObserver.disconnect();
    nativeObserver = null;
  }
  clearTimeout(nativeDebounceTimer);
  const found = findNativeFavRoot();
  if (found && !isFavlistPage()) {
    for (const el of found.root.querySelectorAll('.bsm-native-hidden-card:not([data-bsm-paged="1"])')) {
      el.remove();
    }
  }
}
