import { BVID_PATTERN } from '../core/utils.js';
import { getVideoInfo } from './fav-classifier.js';
import { getBsmVideoPath } from './ip-location-routes.js';

const VIDEO_TITLE_SELECTOR = '#viewbox_report .video-info-title, #viewbox_report h1, h1.video-title';
const BV_TITLE_ATTRIBUTE = 'data-bsm-bvid-title';
const BV_TITLE_ANCHOR = '--bsm-video-title';

function getVideoRouteId() {
  const videoPath = getBsmVideoPath(location.hostname, location.pathname);
  const id = videoPath.match(/^\/video\/([^/]+)\/?$/)?.[1] ?? '';
  return BVID_PATTERN.test(id) || /^av[0-9]+$/.test(id) ? id : '';
}

function findVideoTitleBlock() {
  const title = document.querySelector(VIDEO_TITLE_SELECTOR);
  if (!title) return null;
  return title.closest('.video-info-title') ?? title;
}

export function startVideoBvid(watchRouteChanges, isEnabled = () => true) {
  const supportsAnchors = window.CSS?.supports('top', 'anchor(bottom)');
  const row = document.createElement('div');
  row.id = 'bsm-video-bvid';
  Object.assign(row.style, {
    position: 'absolute',
    zIndex: '1',
    fontSize: '13px',
    lineHeight: '20px',
    color: 'var(--text2, #61666d)',
    userSelect: 'text',
  });
  const style = document.createElement('style');
  style.textContent = `[${BV_TITLE_ATTRIBUTE}] {
    margin-block-end: 24px;
    anchor-name: ${BV_TITLE_ANCHOR};
  }`;
  document.head.append(style);
  if (supportsAnchors) {
    Object.assign(row.style, {
      positionAnchor: BV_TITLE_ANCHOR,
      left: 'anchor(left)',
      top: 'calc(anchor(bottom) + 4px)',
    });
  }

  let videoId = '';
  let bvid = '';
  let routeVersion = 0;
  let mountedTitle = null;

  const placeRow = () => {
    if (!mountedTitle) return;
    const { left, bottom } = mountedTitle.getBoundingClientRect();
    const containingBlock = row.offsetParent;
    let originX = -window.scrollX;
    let originY = -window.scrollY;
    if (containingBlock && (containingBlock !== document.body || window.getComputedStyle(containingBlock).position !== 'static')) {
      const rect = containingBlock.getBoundingClientRect();
      originX = rect.left + containingBlock.clientLeft - containingBlock.scrollLeft;
      originY = rect.top + containingBlock.clientTop - containingBlock.scrollTop;
    }
    row.style.left = `${left - originX}px`;
    row.style.top = `${bottom - originY + 4}px`;
  };
  const titleResize = supportsAnchors ? null : new ResizeObserver(placeRow);

  const unmount = () => {
    titleResize?.disconnect();
    mountedTitle?.removeAttribute(BV_TITLE_ATTRIBUTE);
    mountedTitle = null;
    row.remove();
  };

  const render = () => {
    if (!bvid || (row.isConnected && mountedTitle?.isConnected)) return;
    if (getVideoRouteId() !== videoId) return;
    const title = findVideoTitleBlock();
    if (!title) {
      unmount();
      return;
    }
    unmount();
    mountedTitle = title;
    title.setAttribute(BV_TITLE_ATTRIBUTE, '');
    row.textContent = bvid;
    // Bilibili hydrates the server-rendered title tree. Keep our text outside that tree.
    document.body.append(row);
    if (titleResize) {
      placeRow();
      titleResize.observe(title);
    }
  };

  const titleObserver = new MutationObserver(render);
  const updateVideo = async () => {
    const id = isEnabled() ? getVideoRouteId() : '';
    if (id === videoId) return;
    videoId = id;
    const version = ++routeVersion;
    bvid = '';
    unmount();

    if (!id) {
      titleObserver.disconnect();
      return;
    }
    titleObserver.observe(document.body, { childList: true, subtree: true });
    if (BVID_PATTERN.test(id)) {
      bvid = id;
    } else {
      try {
        const detail = await getVideoInfo(id.slice(2));
        if (version !== routeVersion || getVideoRouteId() !== id) return;
        if (BVID_PATTERN.test(detail.bvid)) bvid = detail.bvid;
      } catch {
        return;
      }
    }
    render();
  };

  if (titleResize) window.addEventListener('resize', placeRow);
  watchRouteChanges(updateVideo);
  updateVideo();
  return updateVideo;
}
