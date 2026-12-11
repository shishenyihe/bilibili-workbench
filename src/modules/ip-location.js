import { biliGet } from '../core/http.js';
import { getIpLocationRoute } from './ip-location-routes.js';
import {
  installLegacyCommentLocations,
  installLitCommentLocations,
  installVueCommentLocations,
  patchLegacyCommentLocations,
  syncLocationLabel,
} from './ip-location-comments.js';

export function getLocationArticle(pathname, state) {
  const cv = pathname.match(/^\/(?:read|opus)\/cv([0-9]+)\/?$/)?.[1];
  if (cv) return { id: cv, selector: '.article-detail .publish-text', prepend: false };

  const basic = state?.detail?.basic;
  if (!pathname.startsWith('/opus/') || basic?.article_type !== 0) return null;
  const id = String(basic.rid_str ?? '');
  if (!/^[0-9]+$/.test(id)) return null;
  return { id, selector: '.opus-module-author__pub', prepend: true };
}

export function watchArticleLocation(page, doc, pathname, previousState, onArticleState) {
  let article;
  let label = '';
  let disconnected = false;
  let stateTimer;
  let deadline;
  const isCurrent = () => !disconnected && page.location.pathname === pathname;
  const render = () => {
    if (!isCurrent()) return;
    if (label) {
      syncLocationLabel(doc, article.selector, label, { prepend: article.prepend, article: true });
      return;
    }
    if (article) return;
    const state = page.__INITIAL_STATE__;
    article = getLocationArticle(pathname, state !== previousState ? state : undefined);
    if (article) {
      onArticleState?.(state);
      clearInterval(stateTimer);
      clearTimeout(deadline);
      const url = `https://api.bilibili.com/x/article/viewinfo?id=${article.id}`;
      biliGet(url, { headers: { Referer: 'https://www.bilibili.com/' } }).then(response => {
        if (!isCurrent()) return;
        const text = response?.data?.location;
        if (response?.code !== 0 || typeof text !== 'string' || !text.trim()) {
          observer.disconnect();
          return;
        }
        label = article.prepend ? `${text.trim()} ·\u00a0` : ` · ${text.trim()}`;
        render();
      }).catch(() => observer.disconnect());
    }
  };

  const observer = new MutationObserver(render);
  observer.observe(doc, { childList: true, subtree: true });
  stateTimer = setInterval(render, 250);
  deadline = setTimeout(() => {
    clearInterval(stateTimer);
    if (!article) observer.disconnect();
  }, 15000);
  render();
  return () => {
    disconnected = true;
    clearInterval(stateTimer);
    clearTimeout(deadline);
    observer.disconnect();
    syncLocationLabel(doc, '', '', { article: true });
  };
}

export function startIpLocations(watchRouteChanges, showVideoIpLocation = () => true) {
  const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
  const { hostname } = location;
  const getRoute = () => getIpLocationRoute(hostname, location.pathname);
  if (!getRoute() && hostname !== 'www.bilibili.com') return;

  let legacyInstalled = false;
  let vueInstalled = false;
  let articlePath = '';
  let articleState;
  let stopArticle = () => {};

  const install = (feature, start) => {
    try {
      start();
    } catch (error) {
      console.warn(`[BSM] IP 属地${feature}初始化失败`, error);
    }
  };

  const update = () => {
    const route = getRoute();
    if (legacyInstalled) {
      install('旧版评论', () => patchLegacyCommentLocations(page.bbComment, route?.legacy));
    } else if (route?.legacy) {
      legacyInstalled = true;
      install('旧版评论', () => installLegacyCommentLocations(page, () => getRoute()?.legacy));
    }
    if (route?.vue && !vueInstalled) {
      vueInstalled = true;
      install('活动页评论', () => installVueCommentLocations(page, document));
    }

    const nextArticle = route?.article ? location.pathname : '';
    if (nextArticle === articlePath) return;
    const previousState = articlePath && articleState;
    stopArticle();
    articlePath = nextArticle;
    if (nextArticle) {
      install('专栏', () => {
        stopArticle = watchArticleLocation(page, document, nextArticle, previousState, (state) => {
          articleState = state;
        });
      });
    }
  };

  let refreshComments;
  const sync = () => {
    if (getRoute() && !refreshComments) {
      install('评论', () => {
        refreshComments = installLitCommentLocations(document, () => !getRoute()?.video || showVideoIpLocation());
      });
    }
    update();
    refreshComments?.();
  };
  sync();
  watchRouteChanges(sync);
  return () => refreshComments?.();
}
