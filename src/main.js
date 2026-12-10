import { settingsStore } from './core/storage.js';
import {
  isFavlistPage,
  notifyNativeFavContextChange,
  startNativeFavFixer,
  stopNativeFavFixer,
} from './modules/fav-fix.js';
import {
  notifyNativeFavPagerContextChange,
  startNativeFavPager,
  stopNativeFavPager,
} from './modules/fav-pager.js';
import {
  isFollowListPage,
  notifyNativeFollowPagerContextChange,
  startNativeFollowPager,
  stopNativeFollowPager,
} from './modules/follow-pager.js';
import {
  notifyNativeQuickUnfollowContextChange,
  startNativeQuickUnfollow,
  stopNativeQuickUnfollow,
} from './modules/follow-quick-unfollow.js';
import { startIpLocations } from './modules/ip-location.js';
import { startVideoBvid } from './modules/video-bvid.js';
import { createWorkbench } from './ui/shell.js';
import { startVideoSettings } from './ui/video-settings.js';

const pageRouteListeners = new Set();

function watchPageRouteChanges(onRouteChange) {
  pageRouteListeners.add(onRouteChange);
  if (pageRouteListeners.size > 1) return;

  let lastHref = location.href;
  const checkRoute = () => {
    const currentHref = location.href;
    if (currentHref === lastHref) return;
    lastHref = currentHref;
    for (const listener of pageRouteListeners) listener();
  };

  const scheduleRouteCheck = () => setTimeout(checkRoute, 0);
  window.navigation?.addEventListener('currententrychange', scheduleRouteCheck);
  window.addEventListener('popstate', scheduleRouteCheck);
  setInterval(checkRoute, 800);
}

function watchSpaceRouteChanges(workbench) {
  let wasFavlist = isFavlistPage();
  let wasFollow = isFollowListPage();

  watchPageRouteChanges(() => {
    workbench?.syncBackToTopVisibility?.();
    const nowFavlist = isFavlistPage();
    if (nowFavlist && !wasFavlist) {
      if (settingsStore.get('enableNativeFavFix')) startNativeFavFixer();
      if (settingsStore.get('enableNativeInfiniteScroll')) startNativeFavPager();
    } else if (!nowFavlist && wasFavlist) {
      stopNativeFavFixer();
      stopNativeFavPager();
    } else if (nowFavlist) {
      notifyNativeFavContextChange();
      notifyNativeFavPagerContextChange();
    }
    wasFavlist = nowFavlist;

    const nowFollow = isFollowListPage();
    if (nowFollow && !wasFollow) {
      if (settingsStore.get('enableNativeFollowInfiniteScroll')) startNativeFollowPager();
      startNativeQuickUnfollow();
    } else if (!nowFollow && wasFollow) {
      stopNativeFollowPager();
      stopNativeQuickUnfollow();
    } else if (nowFollow) {
      notifyNativeFollowPagerContextChange();
      notifyNativeQuickUnfollowContextChange();
    }
    wasFollow = nowFollow;
  });
}

function startSpaceManager() {
  if (document.getElementById('bsm-root')) return;
  const workbench = createWorkbench();
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('打开空间管理器', () => workbench.open());
    GM_registerMenuCommand('收藏管理', () => workbench.open('favorites', { tab: 'list' }));
    GM_registerMenuCommand('收藏 AI 分组', () => workbench.open('favorites', { tab: 'ai' }));
    GM_registerMenuCommand('收藏按分区分类', () => workbench.open('favorites', { tab: 'zones' }));
    GM_registerMenuCommand('关注管理', () => workbench.open('follow', { tab: 'list' }));
    GM_registerMenuCommand('关注 AI 分组', () => workbench.open('follow', { tab: 'ai' }));
  }
  if (settingsStore.get('enableNativeFavFix')) startNativeFavFixer();
  if (settingsStore.get('enableNativeInfiniteScroll')) startNativeFavPager();
  if (settingsStore.get('enableNativeFollowInfiniteScroll')) startNativeFollowPager();
  startNativeQuickUnfollow();
  watchSpaceRouteChanges(workbench);
}

function startUserscript() {
  if (location.hostname === 'space.bilibili.com') {
    startSpaceManager();
  } else if (location.hostname === 'www.bilibili.com') {
    let refreshBvid;
    const startVideo = () => {
      refreshBvid = startVideoBvid(watchPageRouteChanges, () => settingsStore.get('showVideoBvid'));
    };
    startVideoSettings(watchPageRouteChanges, {
      refreshIpLocations,
      refreshBvid: () => refreshBvid?.(),
    });
    if (document.readyState === 'complete') startVideo();
    else window.addEventListener('load', startVideo, { once: true });
  }
}

const refreshIpLocations = startIpLocations(watchPageRouteChanges, () => settingsStore.get('showVideoIpLocation'));
if (document.readyState === 'interactive' || document.readyState === 'complete') startUserscript();
else document.addEventListener('DOMContentLoaded', startUserscript, { once: true });
