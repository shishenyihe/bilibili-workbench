import {
  changeContentBlockRule, compileBlockRules, isContentBlockPaused, logContentBlock,
  matchBlockedContent, readContentBlock, watchContentBlock,
} from './content-block-rules.js';

const blockHiddenAttribute = 'data-bsm-content-hidden';
const blockShortcutAttribute = 'data-bsm-content-shortcuts';
const blockStyleAttribute = 'data-bsm-content-style';

export const CONTENT_BLOCK_MATCHES = [
  '*://www.bilibili.com/*', '*://space.bilibili.com/*', '*://search.bilibili.com/*',
  '*://t.bilibili.com/*', '*://live.bilibili.com/*', '*://message.bilibili.com/*',
];

export const CONTENT_BLOCK_EXCLUDES = [
  '*://message.bilibili.com/pages/nav/header_sync*',
  '*://message.bilibili.com/pages/nav/index_new_pc_sync*',
  '*://live.bilibili.com/blackboard/dropdown-menu.html*',
  '*://live.bilibili.com/p/html/live-web-mng/*',
  '*://www.bilibili.com/correspond/*',
];

export function getContentBlockPage(href) {
  const { hostname, pathname } = new URL(href);
  if (hostname === 'message.bilibili.com') return /^\/pages\/nav\//.test(pathname) ? null : 'message';
  if (hostname === 'live.bilibili.com') return /^\/(?:blackboard|p\/html\/live-web-mng)\//.test(pathname) ? null : 'live';
  if (hostname === 'search.bilibili.com') return 'search';
  if (hostname === 't.bilibili.com') return 'dynamic';
  if (hostname === 'space.bilibili.com') return 'space';
  if (hostname !== 'www.bilibili.com') return null;
  const route = pathname.replace(/^\/[a-z]{2}(?:-[a-z]+)?(?=\/)/i, '');
  if (route === '/') return 'home';
  if (/^\/(video|list|bangumi\/play|cheese\/play|festival)(\/|$)/.test(route)) return 'video';
  if (/^\/(v\/popular|ranking)(\/|$)/.test(route)) return 'popular';
  if (/^\/(read|opus|v\/topic)(\/|$)/.test(route)) return 'article';
  if (/^\/history(\/|$)/.test(route) || route === '/account/history') return 'history';
  return null;
}

export function parseBlockMetric(value, duration = false) {
  const text = String(value ?? '').trim().replace(/,/g, '');
  if (duration && /^\d+(?::\d{2}){1,2}$/.test(text)) {
    return text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  }
  const match = /^(\d+(?:\.\d+)?)([万亿]?)$/.exec(text);
  if (!match) return undefined;
  const unit = { 万: 1e4, 亿: 1e8 };
  return Math.round(Number(match[1]) * (unit[match[2]] || 1));
}

function blockText(element) {
  return (element?.getAttribute('title') || element?.textContent || '').trim();
}

function blockField(root, selector) {
  // Read only the subject's own text. Quick actions live outside these fields.
  return blockText(root.querySelector(selector));
}

function blockLinkValue(link, host, matcher) {
  try {
    const url = new URL(link, location.href);
    if (url.hostname !== host) return undefined;
    return url.pathname.match(matcher)?.[1];
  } catch {
    return undefined;
  }
}

function blockUid(el) {
  const own = String(el?.getAttribute('data-mid') || el?.getAttribute('data-uid') || '');
  if (/^[1-9]\d*$/.test(own)) return own;
  const link = el?.matches('a[href]') ? el : el?.querySelector('a[href*="space.bilibili.com/"]');
  return link ? blockLinkValue(link.getAttribute('href'), 'space.bilibili.com', /^\/(\d+)(?:\/|$)/) : undefined;
}

function blockBvid(el) {
  const direct = el?.getAttribute('data-bvid');
  if (direct && /^bv[\da-z]{10}$/i.test(direct)) return 'BV' + direct.slice(2);
  const link = el?.matches('a[href]') ? el : el?.querySelector('a[href*="/video/BV"], a[href*="/video/bv"]');
  const bv = link ? blockLinkValue(link.getAttribute('href'), 'www.bilibili.com', /\/video\/(bv[\da-z]{10})(?:\/|$)/i) : undefined;
  return bv && 'BV' + bv.slice(2);
}

export function getBlockCurrentVideo() {
  const path = location.pathname.match(/\/video\/(bv[\da-z]{10})(?:\/|$)/i);
  const canonical = document.querySelector('link[rel="canonical"]')?.href;
  // An AV route may publish a canonical BV link. Never reuse a stale canonical URL on other routes.
  const selected = /\/(?:list|festival)\//.test(location.pathname) ? new URL(location.href).searchParams.get('bvid') : null;
  const bv = path?.[1] || (/^BV[\da-z]{10}$/i.test(selected || '') ? selected : null)
    || (/\/video\/av\d+\/?$/i.test(location.pathname)
    ? blockLinkValue(canonical, 'www.bilibili.com', /\/video\/(bv[\da-z]{10})(?:\/|$)/i) : undefined);
  const author = document.querySelector('.up-info-container .up-name, .video-info-container .up-name, .up-info-container a[href*="space.bilibili.com"]');
  return { bv: bv && 'BV' + bv.slice(2), uid: bv ? blockUid(author) : undefined };
}

const blockVideoCards = '.bili-video-card, .recommend-list-v1 .video-page-card-small, .video-list .video-list-item, .small-item, .upload-video-card, .bili-rank-list-video__item, .rank-list > li, #history_list > .history-record';
const blockVideoTitle = '.bili-video-card__info--tit, .bili-video-card__title, .rank-video-card__info--tit, .video-card-title, .title, a.title';
const blockVideoAuthor = '.bili-video-card__info--author, .bili-video-card__author, .upname, .up-name, .upper, .name';
const blockTopics = '.bili-dyn-topic, .bili-rich-text-topic, a[href*="/v/topic/detail"]';

function readBlockVideoCard(el) {
  const bv = blockBvid(el);
  const videoLink = el.querySelector('a[href*="/video/"]');
  const title = blockField(el, blockVideoTitle) || blockText(videoLink);
  if (!bv && (!videoLink || !title)) return null;
  const author = el.querySelector(blockVideoAuthor);
  const stats = [...el.querySelectorAll('.bili-video-card__stats--item, .bili-cover-card__stats span, .play-text, .danmaku-text')];
  const durationNode = el.querySelector('.bili-video-card__stats__duration, .duration, .bili-cover-card__duration');
  return {
    kind: 'video', title, bv, uid: blockUid(author) || blockUid(el), name: blockText(author).replace(/^UP\s*/, ''),
    description: blockField(el, '.bili-video-card__info--desc, .bili-video-card__subtitle'),
    tags: [...el.querySelectorAll('.bili-video-card__tags a, .bili-video-card__tags .tag')].map(blockText).filter(Boolean),
    duration: parseBlockMetric(blockText(durationNode), true),
    publishedAt: Date.parse(el.querySelector('time[datetime]')?.getAttribute('datetime')),
    plays: parseBlockMetric(blockText(stats[0])),
    danmaku: parseBlockMetric(blockText(stats[1])),
    actionHost: el.querySelector('.bili-video-card__info--bottom, .bili-video-card__details, .video-card__info, .info') || el,
  };
}

function readBlockComment(el) {
  const data = el.data;
  const member = data?.member;
  const root = el.shadowRoot || el;
  const author = root.querySelector('#user-name a, .sub-user-name, .user-name, .user > .name');
  const content = root.querySelector('#content bili-rich-text, #content, .reply-content, .content-warp, .con > .text, .text-con');
  const text = data?.content?.message || blockText(content);
  if (typeof text !== 'string' || (!content && !text)) return null;
  const img = root.querySelector('#user-level img, .level-link img');
  const ornament = root.querySelector('#ornament bili-comment-user-sailing-card');
  const ornamentSource = ornament?.shadowRoot?.querySelector('img')?.src;
  const ornamentParams = ornamentSource ? new URL(ornamentSource).searchParams : null;
  const domLevel = img?.getAttribute('src')?.match(/level[_-]?(\d)/i)?.[1];
  return {
    kind: 'comment', text, name: member?.uname || blockText(author),
    uid: member?.mid ? String(member.mid) : blockUid(author) || blockUid(el),
    level: parseBlockMetric(member?.is_senior_member === 1 ? 7 : member?.level_info?.current_level ?? domLevel),
    fanCard: member?.fans_detail?.medal_name, fanLevel: parseBlockMetric(member?.fans_detail?.level),
    pendant: member?.pendant?.name,
    decoration: ornamentParams?.get('item_id') || member?.pendant?.pid,
    decorationCollection: ornamentParams?.get('act_id'),
    content, commentLength: [...text].length,
    actionHost: root.querySelector('#main, .reply-info, .sub-reply-info') || root,
  };
}

function readBlockDynamic(el) {
  const text = blockField(el, '.bili-dyn-content__orig, .dyn-card-opus, .opus-module-content, .bili-rich-text, .dynamic-content');
  const dynamicVideo = blockField(el, '.bili-dyn-card-video__title, .dyn-card-opus__title');
  const author = el.querySelector('.bili-dyn-title__text, .bili-dyn-item__header, .opus-module-author');
  if (!text && !dynamicVideo) return null;
  return {
    kind: 'dynamic', text, dynamicVideo, name: blockText(author), uid: blockUid(author) || blockUid(el), bv: blockBvid(el),
    topics: [...el.querySelectorAll(blockTopics)].map(blockText).filter(Boolean),
  };
}

function readBlockLive(el) {
  const title = blockField(el, '.bili-live-card__info--tit, .room-title, .Item_roomTitle_ax3eD, .title');
  const anchor = el.querySelector('a[href*="live.bilibili.com/"]');
  const room = el.dataset.roomId || (anchor && blockLinkValue(anchor.getAttribute('href'), 'live.bilibili.com', /^\/(\d+)(?:\/|$)/));
  if (!title && !room) return null;
  const author = el.querySelector('.bili-live-card__info--uname, .room-anchor, .uname');
  const uid = blockUid(author) || blockUid(el);
  return {
    kind: 'live', liveTitle: title, room, uid, liveUid: uid, name: blockText(author),
    partition: blockField(el, '.area-name, .bili-live-card__info--area'), actionHost: author?.parentElement || el,
  };
}

function readBlockDanmaku(el, live) {
  const text = live ? el.getAttribute('data-danmaku') || blockField(el, '.danmaku-content, .chat-item-content, .chat-msg')
    : blockField(el, '.bili-danmaku-x-dm-content, .bpx-player-dm-content') || blockText(el);
  if (!text) return null;
  return {
    kind: live ? 'liveBarrage' : 'videoBarrage', text, uid: blockUid(el),
    name: el.getAttribute('data-uname') || blockField(el, '.user-name, .user-name-text, .chat-item-user'),
    fanCard: blockField(el, '.fans-medal-item .fans-medal-content, .fans-medal-content'),
    fanLevel: parseBlockMetric(blockField(el, '.fans-medal-level-font')),
  };
}

function readBlockProfile(el) {
  const name = blockField(el, '.relation-card-info__uname, .user-name, .username, .name, .uname');
  const uid = blockUid(el);
  return name || uid ? {
    kind: 'profile', name, uid, signature: blockField(el, '.relation-card-info__sign, .user-sign, .signature, .desc'),
  } : null;
}

function readBlockMessage(el) {
  const text = blockField(el, '.interaction-item__msg, .interaction-item__title');
  const author = el.querySelector('.interaction-item__uname');
  return text ? { kind: 'comment', text, name: blockText(author), uid: blockUid(author), commentLength: [...text].length } : null;
}

const blockDomAdapters = [
  [blockVideoCards, readBlockVideoCard],
  ['bili-comment-renderer, bili-comment-reply-renderer, .reply-item, .sub-reply-item, .comment-list > .list-item', readBlockComment],
  ['.bili-dyn-item, .opus-detail > .opus-module', readBlockDynamic, ['space', 'dynamic', 'article']],
  ['.bili-live-card, .room-card-wrapper, .room-card-ctnr, .live-room-cards > .video-list-item, #room-card-list > div', readBlockLive, ['home', 'search', 'live', 'video']],
  ['#chat-items > .chat-item, #chat-items > [data-danmaku]', el => readBlockDanmaku(el, true), ['live']],
  ['.bili-danmaku-x-dm, .bpx-player-row-dm-wrap, .bui-danmaku-item', el => readBlockDanmaku(el, false), ['video']],
  ['.info-card, .user-grid > a, .fans-main .items > .item, .follow-main .items > .item', readBlockProfile, ['search', 'space']],
  ['.reply-list > .interaction-item, .at-list > .interaction-item', readBlockMessage, ['message']],
  ['.trending-item, .bili-dyn-trending-item', el => ({ kind: 'hotSearch', text: blockText(el) })],
  ['.argue-msg, .video-argue', el => ({ kind: 'warning', warning: blockText(el) }), ['video']],
];

const blockDomStyles = `
  [${blockHiddenAttribute}] { display: none !important; }
  [${blockShortcutAttribute}] { display: inline-flex; align-items: center; gap: 4px; margin: 4px 0; flex-wrap: wrap; }
  [${blockShortcutAttribute}] button {
    font: inherit; font-size: 11px; line-height: 1.5; cursor: pointer;
    padding: 1px 6px; border-radius: 6px; color: inherit;
    border: 1px solid var(--bsm-border, #9499a0); background: transparent;
  }
`;

export function startContentBlock(watchRouteChanges) {
  const roots = new Set();
  const internalSelector = `#bsm-root, #bsm-video-settings, [${blockShortcutAttribute}]`;
  const observer = new MutationObserver(records => {
    if (records.some(({ target }) => {
      const el = target.nodeType === 1 ? target : target.parentElement;
      return !el?.closest(internalSelector);
    })) schedule();
  });
  const marked = new Map();
  const quick = new Map();
  const replacements = new Map();
  let timer;
  let page = getContentBlockPage(location.href);
  let settings;
  let rules;
  let scanAdapters;
  let replacementMap;
  let replacementPattern;

  function schedule() {
    if (timer || !page || !roots.size || !settings?.enabled || isContentBlockPaused()) return;
    timer = setTimeout(scan, 140);
  }

  function watchRoot(root) {
    if (roots.has(root)) return;
    roots.add(root);
    const style = document.createElement('style');
    style.setAttribute(blockStyleAttribute, '');
    style.textContent = blockDomStyles;
    (root === document ? document.head || document.documentElement : root).append(style);
    observer.observe(root === document ? document.body : root, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['href', 'title', 'data-bvid', 'data-mid', 'data-uid', 'data-danmaku', 'data-uname'],
    });
  }

  function addQuick(el, item) {
    const fields = [
      ['precise_uid', item.uid, '屏蔽用户'],
      ['precise_video_bv', item.bv, '屏蔽视频'],
      ['precise_liveRoomId', item.room, '屏蔽直播间'],
      ['commentOn', item.kind === 'comment' && item.text.length <= 300 ? item.text.replace(/\n/g, ' ') : '', '屏蔽评论内容'],
    ].filter(([, value]) => value);
    const fingerprint = JSON.stringify(fields);
    const previous = quick.get(el);
    if (previous?.host === item.actionHost && previous.fingerprint === fingerprint && previous.control.isConnected) return;
    previous?.control.remove();
    quick.delete(el);
    if (!fields.length) return;
    const control = document.createElement('span');
    control.setAttribute(blockShortcutAttribute, '');
    for (const [key, value, label] of fields) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        if (!window.confirm(`添加屏蔽规则？\n${label} · ${value}`)) return;
        try {
          changeContentBlockRule(key, value);
        } catch (error) {
          window.alert(error.message);
        }
      };
      control.append(button);
    }
    item.actionHost.append(control);
    quick.set(el, { control, host: item.actionHost, fingerprint });
  }

  function restoreCommentText(node, entry) {
    if (node.data === entry.after) node.data = entry.before;
  }

  function replaceCommentText(item, visited) {
    if (!item.content || !replacementPattern) return;
    const walker = document.createTreeWalker(item.content, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const previous = replacements.get(node);
      const before = previous?.after === node.data ? previous.before : node.data;
      const after = before.replace(replacementPattern, match => replacementMap.get(match));
      if (after !== node.data) node.data = after;
      if (before === after) replacements.delete(node);
      else {
        visited.add(node);
        replacements.set(node, { before, after });
      }
    }
  }

  function scan() {
    timer = null;
    if (!page || !settings.enabled || !settings.pages[page] || isContentBlockPaused() || document.hidden) return;
    const candidates = new Map();
    function visit(root) {
      watchRoot(root);
      for (const [selector, read] of scanAdapters) {
        for (const el of root.querySelectorAll(selector)) {
          if (candidates.has(el) || el.closest('#bsm-root, #bsm-video-settings')) continue;
          // Apply rules to the original comment before running local replacements.
          const item = read(el);
          if (item?.content && !el.data?.content?.message && replacements.size) {
            const walker = document.createTreeWalker(item.content, NodeFilter.SHOW_TEXT);
            let text = '';
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const entry = replacements.get(node);
              text += entry?.after === node.data ? entry.before : node.data;
            }
            item.text = text.trim();
            item.commentLength = [...item.text].length;
          }
          if (item) candidates.set(el, item);
        }
      }
      for (const el of root.querySelectorAll('bili-comments, bili-comment-thread-renderer, bili-comment-renderer, bili-comment-replies-renderer, bili-comment-reply-renderer')) {
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    }
    visit(document);
    const next = new Map();
    const visitedText = new Set();
    for (const [el, item] of candidates) {
      const reason = matchBlockedContent(item, rules, settings.limits);
      if (reason) {
        const id = JSON.stringify([reason, item.bv, item.uid, item.title, item.text, item.room, item.liveTitle]);
        el.setAttribute(blockHiddenAttribute, '');
        if (settings.log && marked.get(el) !== id) logContentBlock(item, reason);
        next.set(el, id);
      }
      if (!reason && item.kind === 'comment') replaceCommentText(item, visitedText);
      if (!reason && settings.shortcuts && item.actionHost) addQuick(el, item);
    }
    for (const [node, entry] of replacements) {
      if (visitedText.has(node)) continue;
      restoreCommentText(node, entry);
      replacements.delete(node);
    }
    const decorations = [];
    if (settings.hideAds && page === 'home') decorations.push('.adcard, .desktop-download-tip');
    if (settings.hideAds && page === 'live') decorations.push('#pay-note-panel-vm, .gift-control-panel .banner');
    if (settings.hideHotSearch && ['home', 'search', 'dynamic'].includes(page)) {
      decorations.push('.trending, .bili-dyn-trending, .trending-wrap');
    }
    for (const el of decorations.length ? document.querySelectorAll(decorations.join(',')) : []) {
      el.setAttribute(blockHiddenAttribute, '');
      next.set(el, 'decoration');
    }
    for (const el of marked.keys()) if (!next.has(el)) el.removeAttribute(blockHiddenAttribute);
    marked.clear();
    for (const [el, id] of next) marked.set(el, id);
    for (const [el, entry] of quick) {
      if (!el.isConnected || next.has(el) || !candidates.has(el) || !settings.shortcuts) {
        entry.control.remove();
        quick.delete(el);
      }
    }
    if ([...roots].some(root => root !== document && !root.host.isConnected)) {
      observer.disconnect();
      for (const root of roots) {
        if (root !== document && !root.host.isConnected) {
          root.querySelector(`[${blockStyleAttribute}]`)?.remove();
          roots.delete(root);
        }
      }
      for (const root of roots) observer.observe(root === document ? document.body : root, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['href', 'title', 'data-bvid', 'data-mid', 'data-uid', 'data-danmaku', 'data-uname'],
      });
    }
  }

  function refresh() {
    settings = readContentBlock();
    rules = compileBlockRules(settings.rules);
    replacementMap = new Map(settings.replacements);
    const words = [...replacementMap.keys()].filter(Boolean).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    replacementPattern = words.length ? new RegExp(words.join('|'), 'g') : null;
    scanAdapters = blockDomAdapters.filter(([, , pages]) => !pages || pages.includes(page));
    if (page && settings.pages[page] && settings.enabled && !isContentBlockPaused()
      && (rules.length || Object.keys(settings.limits).length || settings.shortcuts || settings.hideAds || settings.hideHotSearch || settings.replacements.length)) {
      watchRoot(document);
      schedule();
      return;
    }
    clearTimeout(timer);
    timer = null;
    observer.disconnect();
    for (const root of roots) root.querySelector(`[${blockStyleAttribute}]`)?.remove();
    roots.clear();
    for (const el of marked.keys()) el.removeAttribute(blockHiddenAttribute);
    marked.clear();
    for (const { control } of quick.values()) control.remove();
    quick.clear();
    for (const [node, entry] of replacements) restoreCommentText(node, entry);
    replacements.clear();
  }

  watchContentBlock(refresh);
  watchRouteChanges(() => {
    page = getContentBlockPage(location.href);
    refresh();
  });
  document.addEventListener('visibilitychange', schedule);
  // Comment components can attach a shadow root without altering their parent.
  for (const event of ['bili-comment-renderer', 'bili-comment-reply-renderer', 'bili-comments']) {
    window.customElements?.whenDefined(event).then(schedule);
  }
  refresh();
}
