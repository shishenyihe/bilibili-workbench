import { settingsStore, watchSettingsChange } from './core/storage.js';
import { startContentBlock } from './modules/content-block.js';
import { startContentBlockStorageSync } from './modules/content-block-rules.js';
import { startContentBlockResponse } from './modules/content-block-response.js';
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
import { getFloatingToolForPage } from './ui/floating-dock.js';
import { isEditableKeyboardTarget } from './ui/components.js';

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

function bindGlobalCommands(workbench) {
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('打开哔哩工作台', () => workbench.open());
    GM_registerMenuCommand('收藏管理', () => workbench.open('favorites', { tab: 'list' }));
    GM_registerMenuCommand('下载中心', () => workbench.open('download'));
    GM_registerMenuCommand('关注管理', () => workbench.open('follow', { tab: 'list' }));
    GM_registerMenuCommand('内容过滤', () => workbench.open('block'));
    GM_registerMenuCommand('脚本设置', () => workbench.openSettings());
  }
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.repeat || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (event.code !== 'KeyM' && event.key?.toLowerCase() !== 'm') || isEditableKeyboardTarget(event.target)) return;
    if (document.querySelector('#bsm-root :is(.bsm-modal-overlay, .bsm-drawer-overlay)')) return;
    event.preventDefault();
    if (workbench.isOpen()) workbench.close();
    else workbench.open();
  });
}

function startUserscript() {
  startContentBlock(watchPageRouteChanges);
  if (window.top !== window.self) return;
  if (document.getElementById('bsm-root')) return;

  const toolKind = getFloatingToolForPage(location.href);
  const workbench = createWorkbench({ hideLauncher: !toolKind });

  watchPageRouteChanges(() => {
    workbench.routeChanged();
    workbench.setLauncherVisible(Boolean(getFloatingToolForPage(location.href)));
  });

  bindGlobalCommands(workbench);

  if (location.hostname === 'space.bilibili.com') {
    if (settingsStore.get('enableNativeFavFix')) startNativeFavFixer();
    if (settingsStore.get('enableNativeInfiniteScroll')) startNativeFavPager();
    if (settingsStore.get('enableNativeFollowInfiniteScroll')) startNativeFollowPager();
    startNativeQuickUnfollow();
    watchSpaceRouteChanges(workbench);
  }

  let refreshBvid;
  if (location.hostname === 'www.bilibili.com') {
    const startVideo = () => {
      refreshBvid = startVideoBvid(watchPageRouteChanges, () => settingsStore.get('showVideoBvid'));
    };
    if (document.readyState === 'complete') startVideo();
    else window.addEventListener('load', startVideo, { once: true });
    watchSettingsChange((current, previous) => {
      if (current.showVideoIpLocation !== previous.showVideoIpLocation) refreshIpLocations?.();
      if (current.showVideoBvid !== previous.showVideoBvid) refreshBvid?.();
    });
  }
}

startContentBlockStorageSync();
startContentBlockResponse(watchPageRouteChanges);
const refreshIpLocations = startIpLocations(watchPageRouteChanges, () => settingsStore.get('showVideoIpLocation'));
if (document.readyState === 'interactive' || document.readyState === 'complete') startUserscript();
else document.addEventListener('DOMContentLoaded', startUserscript, { once: true });
