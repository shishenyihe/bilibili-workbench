import { UI_PREFS_KEY, uiPrefsStore } from '../core/storage.js';
import { CONTENT_BLOCK_EXCLUDES, CONTENT_BLOCK_MATCHES } from '../modules/content-block.js';
import { getBsmVideoPath, getIpLocationRoute } from '../modules/ip-location-routes.js';
import { getDownloadRoute } from '../modules/video-download.js';

const DOCK_PREF = 'floatingToolsPlacement';
const DOCK_GAP = 8;
const DOCK_SNAP = 36;
const DOCK_DEFAULT = { side: 'left', x: 0, y: 0.56 };
const dockChanges = new EventTarget();
let watchesRemoteDock = false;

function saveDockPlacement(placement) {
  uiPrefsStore.set(DOCK_PREF, placement);
  dockChanges.dispatchEvent(new Event('change'));
}

export function resetFloatingDock() {
  saveDockPlacement({ ...DOCK_DEFAULT });
}

function matchesFloatingPage({ protocol, hostname, pathname }, pattern) {
  const [scheme, page] = pattern.split('://');
  if (scheme !== '*' && protocol !== scheme + ':') return false;
  const location = hostname + pathname;
  return page.endsWith('*') ? location.startsWith(page.slice(0, -1)) : location === page;
}

export function getFloatingToolForPage(href) {
  const url = new URL(href);
  const { hostname, pathname } = url;
  if (!['http:', 'https:'].includes(url.protocol) || CONTENT_BLOCK_EXCLUDES.some(pattern => matchesFloatingPage(url, pattern))) return null;
  if (hostname === 'space.bilibili.com') return 'space';
  if (getBsmVideoPath(hostname, pathname) || getDownloadRoute(href)) return 'video';
  if (getIpLocationRoute(hostname, pathname) || CONTENT_BLOCK_MATCHES.some(pattern => matchesFloatingPage(url, pattern))) return 'block';
  return null;
}

function clampDock(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function resolveDockPlacement(saved) {
  const side = [null, 'left', 'right'].includes(saved?.side) ? saved.side : DOCK_DEFAULT.side;
  const x = side === 'left' ? 0 : side === 'right' ? 1
    : Number.isFinite(saved?.x) ? clampDock(saved.x, 0, 1) : 0.5;
  const y = Number.isFinite(saved?.y) ? clampDock(saved.y, 0, 1) : DOCK_DEFAULT.y;
  return { side, x, y };
}

export function getDockDropPlacement(center, viewport, snap = true) {
  const x = center.x / viewport.width;
  const y = center.y / viewport.height;
  const side = !snap ? null : center.x <= DOCK_SNAP ? 'left'
    : center.x >= viewport.width - DOCK_SNAP ? 'right' : null;
  return resolveDockPlacement({ side, x, y });
}

function fitDockRect(center, size, viewport) {
  return {
    left: clampDock(center.x - size.width / 2, DOCK_GAP, viewport.width - size.width - DOCK_GAP),
    top: clampDock(center.y - size.height / 2, DOCK_GAP, viewport.height - size.height - DOCK_GAP),
    ...size,
  };
}

export function getDockButtonRect(placement, size, viewport) {
  const box = fitDockRect({ x: placement.x * viewport.width, y: placement.y * viewport.height }, size, viewport);
  if (placement.side) {
    box.left = placement.side === 'left' ? 0 : viewport.width - size.width;
  }
  return box;
}

export function getDockPanelRect(placement, anchor, size, viewport) {
  let x = placement.x * viewport.width;
  if (placement.side === 'left') x = anchor.left + anchor.width + DOCK_GAP + size.width / 2;
  if (placement.side === 'right') x = anchor.left - DOCK_GAP - size.width / 2;
  return fitDockRect({ x, y: placement.y * viewport.height }, size, viewport);
}

function getDockViewport() {
  return {
    width: document.documentElement.clientWidth || window.innerWidth,
    height: document.documentElement.clientHeight || window.innerHeight,
  };
}

function dockElementSize(element) {
  return { width: element.offsetWidth, height: element.offsetHeight };
}

function positionDockElement(element, rect) {
  element.style.left = `${rect.left}px`;
  element.style.top = `${rect.top}px`;
}

function bindDockDrag(handle, surface, onMove, onDrop, onCancel) {
  let drag;
  let ignoreClick = false;
  handle.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    const box = surface.getBoundingClientRect();
    ignoreClick = false;
    drag = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      center: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
      active: false,
    };
    handle.setPointerCapture(event.pointerId);
  });
  const displacement = event => ({ x: event.clientX - drag.startX, y: event.clientY - drag.startY });
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = displacement(event);
    if (!drag.active && Math.hypot(delta.x, delta.y) < 5) return;
    drag.active = true;
    ignoreClick = true;
    onMove(drag.center, delta);
  });
  handle.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = displacement(event);
    const { center, active } = drag;
    drag = null;
    if (active) onDrop(center, delta);
  });
  const cancel = event => {
    if (drag?.id !== event.pointerId) return;
    const active = drag.active;
    drag = null;
    if (active) onCancel();
  };
  handle.addEventListener('pointercancel', cancel);
  handle.addEventListener('lostpointercapture', cancel);
  handle.addEventListener('click', event => {
    if (!ignoreClick || event.detail === 0) return;
    ignoreClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

export function createFloatingDock({ launcher, rail = launcher, panel, grip, isOpen, onDock }) {
  let placement = resolveDockPlacement(uiPrefsStore.get(DOCK_PREF));
  let preview;

  function layout() {
    const current = preview || placement;
    const viewport = getDockViewport();
    launcher.dataset.dockSide = current.side || 'free';
    if (rail !== launcher) rail.dataset.dockSide = launcher.dataset.dockSide;
    let size = dockElementSize(rail);
    if (!size.width) size = { width: 26, height: 46 };
    const anchor = getDockButtonRect(current, size, viewport);
    positionDockElement(rail, anchor);
    if (isOpen()) positionDockElement(panel, getDockPanelRect(current, anchor, dockElementSize(panel), viewport));
  }

  function refresh() {
    preview = null;
    placement = resolveDockPlacement(uiPrefsStore.get(DOCK_PREF));
    layout();
  }

  function commit(next) {
    saveDockPlacement(next);
    if (next.side && isOpen()) onDock();
  }

  function onMove(center, delta) {
    preview = getDockDropPlacement({ x: center.x + delta.x, y: center.y + delta.y }, getDockViewport(), false);
    layout();
  }

  function onDropButton(center, delta) {
    commit(getDockDropPlacement({ x: center.x + delta.x, y: center.y + delta.y }, getDockViewport()));
  }

  function onDropPanel(center, delta) {
    const viewport = getDockViewport();
    const x = center.x + delta.x;
    const y = center.y + delta.y;
    const { width, height } = dockElementSize(panel);
    const box = fitDockRect({ x, y }, { width, height }, viewport);
    let side = null;
    if (delta.x < -DOCK_SNAP && x - width / 2 <= DOCK_SNAP) side = 'left';
    if (delta.x > DOCK_SNAP && x + width / 2 >= viewport.width - DOCK_SNAP) side = 'right';
    commit(resolveDockPlacement({
      side,
      x: (box.left + width / 2) / viewport.width,
      y: (box.top + height / 2) / viewport.height,
    }));
  }

  function bindMovementKeys(handle, surface, drop) {
    handle.addEventListener('keydown', event => {
      const movement = {
        ArrowLeft: { x: -24, y: 0 }, ArrowRight: { x: 24, y: 0 },
        ArrowUp: { x: 0, y: -24 }, ArrowDown: { x: 0, y: 24 },
      }[event.key];
      if (!movement && !['Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Home' || event.key === 'End') {
        commit(resolveDockPlacement({ side: event.key === 'Home' ? 'left' : 'right', y: placement.y }));
        return;
      }
      if (placement.side && handle === launcher && movement.x === 0) {
        commit(resolveDockPlacement({ ...placement, y: placement.y + movement.y / getDockViewport().height }));
        return;
      }
      const box = surface.getBoundingClientRect();
      const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      if (handle === launcher && placement.side) {
        movement.x *= 2;
      }
      drop(center, movement);
    });
  }

  bindDockDrag(launcher, rail, onMove, onDropButton, refresh);
  bindDockDrag(grip, panel, onMove, onDropPanel, refresh);
  bindMovementKeys(launcher, rail, onDropButton);
  bindMovementKeys(grip, panel, onDropPanel);
  dockChanges.addEventListener('change', refresh);
  if (!watchesRemoteDock && typeof GM_addValueChangeListener === 'function') {
    watchesRemoteDock = true;
    GM_addValueChangeListener(UI_PREFS_KEY, (_key, oldValue, newValue, remote) => {
      if (remote && JSON.stringify(oldValue?.[DOCK_PREF]) !== JSON.stringify(newValue?.[DOCK_PREF])) {
        dockChanges.dispatchEvent(new Event('change'));
      }
    });
  }
  window.addEventListener('resize', layout, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(layout);
    observer.observe(rail);
    observer.observe(panel);
  }
  layout();
  return { refresh };
}

export function mountEdgeDock({ root, icons, onOpenTab, onBackToTop }) {
  const dock = document.createElement('div');
  dock.className = 'bsm-edge-dock';
  dock.setAttribute('data-bsm-edge-dock', '1');
  dock.innerHTML = `
    <div class="bsm-edge-dock-tab" aria-hidden="true"></div>
    <div class="bsm-edge-dock-handle" title="按住上下拖动，或拖到屏幕左/右侧贴边"></div>
    <button type="button" class="bsm-edge-dock-btn primary" data-dock-act="open" title="打开哔哩工作台 (Alt+M)" aria-label="打开哔哩工作台">${icons.logo}</button>
    <button type="button" class="bsm-edge-dock-btn" data-dock-act="favorites" title="收藏管理" aria-label="收藏管理">${icons.star}</button>
    <button type="button" class="bsm-edge-dock-btn" data-dock-act="download" title="下载中心" aria-label="下载中心">${icons.download}</button>
    <button type="button" class="bsm-edge-dock-btn" data-dock-act="follow" title="关注管理" aria-label="关注管理">${icons.users}</button>
    <button type="button" class="bsm-edge-dock-btn" data-dock-act="block" title="内容过滤" aria-label="内容过滤">${icons.filter}</button>
    <button type="button" class="bsm-edge-dock-btn" data-dock-act="top" title="回到顶部" aria-label="回到顶部" hidden>↑</button>
  `;
  root.appendChild(dock);

  const handle = dock.querySelector('.bsm-edge-dock-handle');
  const topBtn = dock.querySelector('[data-dock-act="top"]');
  let collapseTimer = null;
  let dragging = false;
  let moved = false;

  const getSavedPos = () => {
    const p = resolveDockPlacement(uiPrefsStore.get(DOCK_PREF));
    return {
      side: p.side === 'right' ? 'right' : 'left',
      y: p.y,
    };
  };

  const applyPos = (pos) => {
    const vh = Math.max(240, window.innerHeight || 720);
    const topPx = Math.round(clampDock(pos.y * vh, 64, vh - 220));
    dock.style.top = `${topPx}px`;
    if (pos.side === 'left') {
      dock.style.left = '0px';
      dock.style.right = 'auto';
      dock.classList.add('is-left');
      dock.classList.remove('is-right');
    } else {
      dock.style.right = '0px';
      dock.style.left = 'auto';
      dock.classList.add('is-right');
      dock.classList.remove('is-left');
    }
  };

  applyPos(getSavedPos());

  const expand = () => {
    clearTimeout(collapseTimer);
    dock.classList.add('is-expanded');
  };
  const scheduleCollapse = (delay = 280) => {
    clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => {
      if (!dragging && !dock.matches(':hover') && !dock.matches(':focus-within')) {
        dock.classList.remove('is-expanded');
      }
    }, delay);
  };

  dock.addEventListener('mouseenter', expand);
  dock.addEventListener('mouseleave', () => scheduleCollapse(260));
  dock.addEventListener('focusin', expand);
  dock.addEventListener('focusout', () => scheduleCollapse(180));

  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  const onPointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const newLeft = clampDock(origLeft + dx, 8, Math.max(8, window.innerWidth - dock.offsetWidth - 8));
    const newTop = clampDock(origTop + dy, 48, Math.max(48, window.innerHeight - dock.offsetHeight - 16));
    dock.style.left = `${newLeft}px`;
    dock.style.right = 'auto';
    dock.style.top = `${newTop}px`;
  };

  const onPointerUp = () => {
    if (!dragging) return;
    dragging = false;
    dock.classList.remove('is-dragging');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    const rect = dock.getBoundingClientRect();
    const side = rect.left + rect.width / 2 < window.innerWidth / 2 ? 'left' : 'right';
    const y = clampDock(rect.top / Math.max(1, window.innerHeight), 0.08, 0.88);
    saveDockPlacement({ side, x: side === 'left' ? 0 : 1, y });
    applyPos({ side, y });
    scheduleCollapse(550);
  };

  handle.addEventListener('pointerdown', (e) => {
    dragging = true;
    moved = false;
    clearTimeout(collapseTimer);
    startX = e.clientX;
    startY = e.clientY;
    const rect = dock.getBoundingClientRect();
    origLeft = rect.left;
    origTop = rect.top;
    dock.classList.add('is-dragging', 'is-expanded');
    dock.style.left = `${origLeft}px`;
    dock.style.right = 'auto';
    dock.style.top = `${origTop}px`;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    e.preventDefault();
  });

  dock.addEventListener('click', (e) => {
    if (moved) {
      moved = false;
      return;
    }
    const btn = e.target.closest('button[data-dock-act]');
    if (!btn) return;
    const act = btn.dataset.dockAct;
    if (act === 'top') {
      onBackToTop?.();
    } else if (act === 'open') {
      onOpenTab?.(null);
    } else {
      onOpenTab?.(act);
    }
  });

  dockChanges.addEventListener('change', () => applyPos(getSavedPos()));
  if (!watchesRemoteDock && typeof GM_addValueChangeListener === 'function') {
    watchesRemoteDock = true;
    GM_addValueChangeListener(UI_PREFS_KEY, (_key, oldValue, newValue, remote) => {
      if (remote && JSON.stringify(oldValue?.[DOCK_PREF]) !== JSON.stringify(newValue?.[DOCK_PREF])) {
        dockChanges.dispatchEvent(new Event('change'));
      }
    });
  }
  window.addEventListener('resize', () => applyPos(getSavedPos()), { passive: true });

  return {
    el: dock,
    setVisible(visible) {
      dock.hidden = !visible;
    },
    setBackToTopVisible(visible) {
      topBtn.hidden = !visible;
    },
    focusPrimary() {
      dock.querySelector('[data-dock-act="open"]')?.focus();
    },
  };
}
