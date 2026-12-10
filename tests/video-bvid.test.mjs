import assert from 'node:assert/strict';
import test from 'node:test';
import { setRequestImplementation } from '../src/core/http.js';
import { startVideoBvid } from '../src/modules/video-bvid.js';

function videoPage(t, pathname, { anchors = false, scrollY = 0 } = {}) {
  const location = { hostname: 'www.bilibili.com', pathname };
  const row = {
    style: {},
    textContent: '',
    parentElement: null,
    get isConnected() { return this.parentElement !== null; },
    remove() { this.parentElement = null; },
  };
  const makeTitle = () => ({
    isConnected: true,
    closest: () => null,
    setAttribute() { this.spaced = true; },
    removeAttribute() { this.spaced = false; },
    getBoundingClientRect() { return { left: 40, bottom: 80 }; },
    after() { assert.fail('不能在 B 站标题树内插入节点'); },
  });
  const body = { append(element) { element.parentElement = body; } };
  let title = null;
  let enabled = true;
  let refresh;
  let onRouteChange;
  const window = Object.assign(new EventTarget(), {
    CSS: { supports: () => anchors },
    scrollX: 0,
    scrollY,
  });
  const addEvent = window.addEventListener.bind(window);
  window.addEventListener = (type, listener) => {
    assert.notEqual(type, 'scroll', 'BV 号由浏览器排版跟随滚动');
    addEvent(type, listener);
  };
  const globals = {
    location,
    document: {
      body,
      head: { append() {} },
      createElement: tag => tag === 'div' ? row : {},
      querySelector: () => title,
    },
    window,
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(callback) { refresh = callback; }
      observe() {}
      disconnect() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const updateDisplay = startVideoBvid((callback) => { onRouteChange = callback; }, () => enabled);
  return {
    row,
    body,
    setEnabled(value) {
      enabled = value;
      return updateDisplay();
    },
    addTitle() {
      if (title) title.isConnected = false;
      title = makeTitle();
      refresh();
      return title;
    },
    go(path) {
      location.pathname = path;
      onRouteChange();
    },
  };
}

function trackVideoRequests(t) {
  const requests = [];
  setRequestImplementation((request) => { requests.push(request); });
  t.after(() => setRequestImplementation(null));
  return requests;
}

async function completeVideoRequest(request, response) {
  request.onload({ status: 200, response });
  await new Promise(setImmediate);
}

test('BV 视频在标题加载后显示纯文本，并在标题重新挂载时移动同一行', (t) => {
  const requests = trackVideoRequests(t);
  const page = videoPage(t, '/video/BV17x411w7KC/');
  assert.equal(page.row.parentElement, null);
  assert.equal(page.addTitle().spaced, true);
  assert.equal(page.row.parentElement, page.body);
  assert.equal(page.row.style.top, '84px');
  assert.equal(page.row.textContent, 'BV17x411w7KC');
  page.go('/video/BV17x411w7KC');
  assert.equal(page.addTitle().spaced, true);
  assert.equal(page.row.parentElement, page.body);
  assert.equal(page.row.style.top, '84px');
  assert.equal(requests.length, 0);
  page.go('/video/BVshort');
  assert.equal(page.row.parentElement, null);
});

test('关闭 BV 显示会还原标题间距，并丢弃尚未返回的 AV 查询', async (t) => {
  const requests = trackVideoRequests(t);
  const page = videoPage(t, '/video/BV17x411w7KC/');
  const title = page.addTitle();
  await page.setEnabled(false);
  assert.equal(title.spaced, false);
  assert.equal(page.row.parentElement, null);
  page.go('/video/av170001/');
  assert.equal(requests.length, 0);
  const pending = page.setEnabled(true);
  await page.setEnabled(false);
  await completeVideoRequest(requests[0], { code: 0, data: { bvid: 'BV17x411w7KC' } });
  await pending;
  assert.equal(page.row.parentElement, null);
  page.go('/video/BV1GJ411x7h7/');
  await page.setEnabled(true);
  assert.equal(page.row.textContent, 'BV1GJ411x7h7');
  assert.equal(title.spaced, true);
});

test('支持 CSS 锚点时由浏览器将 BV 文字定位到标题下', (t) => {
  const page = videoPage(t, '/video/BV17x411w7KC/', { anchors: true, scrollY: 230 });
  page.addTitle();
  assert.equal(page.row.style.positionAnchor, '--bsm-video-title');
  assert.equal(page.row.style.position, 'absolute');
  assert.equal(page.row.style.top, 'calc(anchor(bottom) + 4px)');
  assert.equal(page.row.style.left, 'anchor(left)');
});

test('旧浏览器将当前滚动距离计入绝对坐标', (t) => {
  const page = videoPage(t, '/video/BV17x411w7KC/', { scrollY: 230 });
  page.addTitle();
  assert.equal(page.row.style.top, '314px');
  assert.equal(page.row.style.position, 'absolute');
});

test('AV 查询只更新当前视频，站内切换、返回和失败时均不显示旧 BV', async (t) => {
  const requests = trackVideoRequests(t);
  const page = videoPage(t, '/video/av170001/');
  const title = page.addTitle();
  assert.equal(new URL(requests[0].url).searchParams.get('aid'), '170001');
  assert.equal(page.row.parentElement, null);

  page.go('/video/BV1GJ411x7h7/');
  await completeVideoRequest(requests[0], { code: 0, data: { bvid: 'BV17x411w7KC' } });
  assert.equal(page.row.textContent, 'BV1GJ411x7h7');

  page.go('/video/av170001/');
  await completeVideoRequest(requests[1], { code: 0, data: { bvid: 'BV17x411w7KC' } });
  assert.equal(page.row.parentElement, page.body);
  assert.equal(title.spaced, true);
  assert.equal(page.row.textContent, 'BV17x411w7KC');
  page.go('/video/av170001');
  assert.equal(requests.length, 2);

  page.go('/video/av170002/');
  assert.equal(page.row.parentElement, null);
  await completeVideoRequest(requests[2], { code: -404 });
  assert.equal(page.row.parentElement, null);
});
