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
import { createWorkbench } from './ui/shell.js';

function watchSpaceRouteChanges(workbench) {
  let lastHref = location.href;
  let wasFavlist = isFavlistPage();
  let wasFollow = isFollowListPage();

  const onRouteChange = () => {
    const currentHref = location.href;
    if (currentHref === lastHref) return;
    lastHref = currentHref;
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
  };

  const targetHistory =
    typeof unsafeWindow !== 'undefined' && unsafeWindow?.history ? unsafeWindow.history : history;
  for (const method of ['pushState', 'replaceState']) {
    const original = targetHistory[method];
    if (typeof original === 'function' && !original._bsmWrapped) {
      const wrapped = function (...args) {
        const ret = original.apply(this, args);
        setTimeout(onRouteChange, 0);
        return ret;
      };
      wrapped._bsmWrapped = true;
      targetHistory[method] = wrapped;
    }
  }
  window.addEventListener('popstate', () => setTimeout(onRouteChange, 0));
  setInterval(onRouteChange, 800);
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

if (document.body) startSpaceManager();
else document.addEventListener('DOMContentLoaded', startSpaceManager, { once: true });
