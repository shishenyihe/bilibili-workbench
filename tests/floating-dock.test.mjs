import test from 'node:test';
import assert from 'node:assert/strict';
import { gmStore, UI_PREFS_KEY, uiPrefsStore } from '../src/core/storage.js';
import {
  resolveDockPlacement, getDockButtonRect, getDockPanelRect, getDockDropPlacement, getFloatingToolForPage, resetFloatingDock,
} from '../src/ui/floating-dock.js';

const viewport = { width: 1200, height: 800 };
const button = { width: 26, height: 46 };
const panel = { width: 410, height: 510 };

test('initial dock stays at the left edge and malformed placement recovers', () => {
  const placement = resolveDockPlacement({ side: 'top', x: Infinity, y: null });
  assert.deepEqual(placement, { side: 'left', x: 0, y: 0.56 });
  assert.equal(getDockButtonRect(placement, button, viewport).left, 0);
});

test('free moves stay inside the viewport and drag releases snap to either side', () => {
  assert.deepEqual(getDockDropPlacement({ x: 20, y: 450 }, viewport), { side: 'left', x: 0, y: 0.5625 });
  assert.deepEqual(getDockDropPlacement({ x: 1180, y: 200 }, viewport), { side: 'right', x: 1, y: 0.25 });
  assert.deepEqual(getDockDropPlacement({ x: 650, y: 200 }, viewport), { side: null, x: 650 / 1200, y: 0.25 });
  const saved = resolveDockPlacement({ side: null, x: 4, y: -1 });
  assert.deepEqual(getDockButtonRect(saved, button, viewport), { left: 1166, top: 8, ...button });
});

test('panels open toward the viewport interior and keep their footer on screen', () => {
  const placement = { side: 'right', x: 1, y: 0.96 };
  const anchor = getDockButtonRect(placement, button, viewport);
  const rect = getDockPanelRect(placement, anchor, panel, viewport);
  assert.equal(rect.left + rect.width, anchor.left - 8);
  assert.equal(rect.top + rect.height, 792);
  const narrow = { width: 320, height: 480 };
  const widePanel = { width: 296, height: 430 };
  const left = { side: 'left', x: 0, y: 0.1 };
  const small = getDockPanelRect(left, getDockButtonRect(left, button, narrow), widePanel, narrow);
  assert.ok(small.left >= 8 && small.left + small.width <= 312);
  assert.ok(small.top >= 8 && small.top + small.height <= 472);
});

test('all supported page families use the dock and retain the appropriate tools', () => {
  const routes = [
    ['https://space.bilibili.com/42/favlist', 'space'],
    ['https://space.bilibili.com/42/relation/follow', 'space'],
    ['https://www.bilibili.com/', 'block'],
    ['https://www.bilibili.com/v/popular/all', 'block'],
    ['https://www.bilibili.com/history', 'block'],
    ['https://www.bilibili.com/blackboard/feed-topic.html', 'block'],
    ['https://www.bilibili.com/read/cv42/', 'block'],
    ['https://www.bilibili.com/en/video/BV1xx411c7mD', 'video'],
    ['https://www.bilibili.com/cheese/play/ep42', 'video'],
    ['https://www.bilibili.com/bangumi/play/ep42', 'video'],
    ['https://search.bilibili.com/all', 'block'],
    ['https://live.bilibili.com/42', 'block'],
    ['https://t.bilibili.com/', 'block'],
    ['https://manga.bilibili.com/detail/mc42', 'block'],
    ['https://message.bilibili.com/#/reply', 'block'],
    ['https://message.bilibili.com/pages/nav/header_sync', null],
    ['https://live.bilibili.com/blackboard/dropdown-menu.html', null],
    ['https://www.bilibili.com/correspond/example', null],
    ['https://example.com/video/', null],
  ];
  for (const [url, expected] of routes) assert.equal(getFloatingToolForPage(url), expected, url);
});

test('a dock rail with shortcut buttons stays inside the viewport', () => {
  const rail = { width: 26, height: 118 };
  const position = getDockButtonRect({ side: 'right', x: 1, y: 0.98 }, rail, viewport);
  assert.equal(position.left + position.width, viewport.width);
  assert.equal(position.top + position.height, viewport.height - 8);
});

test('恢复浮动入口位置保留其他视图偏好', (t) => {
  t.after(() => gmStore.del(UI_PREFS_KEY));
  uiPrefsStore.patch({ lastTab: 'follow', floatingToolsPlacement: { side: 'right', x: 1, y: 0.8 } });
  resetFloatingDock();
  assert.deepEqual(uiPrefsStore.get('floatingToolsPlacement'), { side: 'left', x: 0, y: 0.56 });
  assert.equal(uiPrefsStore.get('lastTab'), 'follow');
});
