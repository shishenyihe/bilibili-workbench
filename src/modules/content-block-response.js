import {
  compileBlockRules, isContentBlockPaused, logContentBlock, matchBlockedContent,
  readContentBlock, watchContentBlock,
} from './content-block-rules.js';
import { getContentBlockPage, parseBlockMetric } from './content-block.js';

export function getBlockResponseRoute(href, page) {
  const url = new URL(href);
  if (url.protocol !== 'https:') return null;
  if (url.hostname === 'api.live.bilibili.com') {
    return page === 'live' && url.pathname === '/xlive/web-interface/v1/second/getList' ? 'live' : null;
  }
  if (url.hostname !== 'api.bilibili.com') return null;
  if (page === 'home' && url.pathname === '/x/web-interface/wbi/index/top/feed/rcmd') return 'home';
  if (page === 'search' && url.pathname === '/x/web-interface/wbi/search/type') {
    const type = url.searchParams.get('search_type');
    if (type === 'video' || type === 'live') return type === 'video' ? 'searchVideo' : 'searchLive';
  }
  if (['video', 'article', 'dynamic', 'space'].includes(page) && url.searchParams.has('oid')
    && ['/x/v2/reply/wbi/main', '/x/v2/reply/main', '/x/v2/reply/reply'].includes(url.pathname)) return 'comment';
  return null;
}

function blockResponseText(value) {
  return typeof value === 'string' ? value.replace(/<\/?em(?:\s+[^>]*)?>/gi, '').trim() : '';
}

function blockResponseID(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

function blockResponseVideo(item) {
  const duration = item.duration;
  const plays = parseBlockMetric(item.stat?.view ?? item.play);
  const likes = parseBlockMetric(item.stat?.like);
  const danmaku = parseBlockMetric(item.stat?.danmaku ?? item.video_review);
  const comments = parseBlockMetric(item.stat?.reply);
  const pubdate = Number(item.pubdate);
  const tagList = item.tag || item.tags;
  return {
    kind: 'video', title: blockResponseText(item.title), description: blockResponseText(item.description || item.desc),
    bv: item.bvid, uid: blockResponseID(item.owner?.mid ?? item.mid),
    name: blockResponseText(item.owner?.name ?? item.author ?? item.uname),
    duration: typeof duration === 'number' ? duration : parseBlockMetric(duration, true),
    plays, danmaku,
    publishedAt: pubdate > 0 ? pubdate * 1000 : undefined,
    likeRate: plays > 0 && Number.isFinite(likes) ? likes / plays * 100 : undefined,
    interactionRate: plays > 0 && Number.isFinite(comments) && Number.isFinite(danmaku) ? (comments + danmaku) / plays * 100 : undefined,
    tags: typeof tagList === 'string' ? tagList.split(',').map(tag => tag.trim()).filter(Boolean)
      : Array.isArray(tagList) ? tagList.map(tag => typeof tag === 'string' ? tag : tag?.tag_name).filter(Boolean)
      : [],
  };
}

function blockResponseLive(item) {
  const uid = blockResponseID(item.uid ?? item.up_id ?? item.anchor_id);
  return {
    kind: 'live', uid, liveUid: uid, room: blockResponseID(item.roomid ?? item.room_id),
    liveTitle: blockResponseText(item.title), name: blockResponseText(item.uname ?? item.anchor_name),
    partition: item.area_name,
  };
}

function blockResponseComment(item) {
  const member = item.member;
  const text = typeof item.content?.message === 'string' ? item.content.message : '';
  return {
    kind: 'comment', text, commentLength: [...text].length, uid: blockResponseID(member?.mid),
    name: member?.uname, level: parseBlockMetric(member?.is_senior_member === 1 ? 7 : member?.level_info?.current_level),
    fanCard: member?.fans_detail?.medal_name, fanLevel: parseBlockMetric(member?.fans_detail?.level),
    pendant: member?.pendant?.name, decoration: blockResponseID(member?.pendant?.pid),
  };
}

export function filterContentBlockResponse(payload, route, decide) {
  if (payload?.code !== 0 || !payload.data || typeof payload.data !== 'object') return null;
  const data = { ...payload.data };
  let changed = false;
  const filterList = (list, read, depth) => {
    if (!Array.isArray(list)) return list;
    return list.flatMap(entry => {
      if (!entry || typeof entry !== 'object') return [entry];
      if (decide(read(entry))) {
        changed = true;
        return [];
      }
      return depth && Array.isArray(entry.replies)
        ? [{ ...entry, replies: filterList(entry.replies, read, depth - 1) }]
        : [entry];
    });
  };
  switch (route) {
    case 'home': data.item = filterList(data.item, blockResponseVideo, 0); break;
    case 'searchVideo': data.result = filterList(data.result, blockResponseVideo, 0); break;
    case 'searchLive': data.result = filterList(data.result, blockResponseLive, 0); break;
    case 'live': data.list = filterList(data.list, blockResponseLive, 0); break;
    case 'comment':
      for (const key of ['replies', 'top_replies']) data[key] = filterList(data[key], blockResponseComment, 3);
      break;
  }
  return changed ? { ...payload, data } : null;
}

export function startContentBlockResponse(watchRouteChanges, page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window) {
  const original = page.fetch;
  if (typeof original !== 'function') return;
  let installed = false;
  let enabled = false;
  let rules;
  let settings;
  let pageType;

  async function contentBlockFetch(...args) {
    const pending = Reflect.apply(original, this, args);
    return pending.then(async response => {
      if (!enabled || !response.ok) return response;
      try {
        const route = getBlockResponseRoute(response.url, pageType);
        if (!route || !response.headers.get('content-type')?.includes('json')) return response;
        const snapshot = settings;
        const body = await response.clone().json();
        if (!enabled || settings !== snapshot || route !== getBlockResponseRoute(response.url, pageType)) return response;
        const filtered = filterContentBlockResponse(body, route, item => {
          const reason = matchBlockedContent(item, rules, snapshot.limits);
          if (reason && snapshot.log) logContentBlock(item, reason);
          return reason;
        });
        if (!filtered) return response;
        const headers = new page.Headers(response.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');
        const next = new page.Response(JSON.stringify(filtered), { status: response.status, statusText: response.statusText, headers });
        for (const property of ['url', 'redirected', 'type']) {
          Object.defineProperty(next, property, { value: response[property] });
        }
        return next;
      } catch {
        return response;
      }
    });
  }

  const refresh = () => {
    pageType = getContentBlockPage(location.href);
    settings = readContentBlock();
    enabled = Boolean(settings.enabled && settings.responseFilter && settings.pages[pageType] && !isContentBlockPaused());
    if (!enabled) {
      if (installed && page.fetch === contentBlockFetch) page.fetch = original;
      installed = false;
      return;
    }
    rules = compileBlockRules(settings.rules);
    if (installed || page.fetch !== original) return;
    try {
      page.fetch = contentBlockFetch;
      installed = page.fetch === contentBlockFetch;
    } catch {
      // Some script managers isolate the page context. DOM filtering still applies.
    }
  };
  watchContentBlock(refresh);
  watchRouteChanges(refresh);
  refresh();
}
