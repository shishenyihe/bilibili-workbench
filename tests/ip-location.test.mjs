import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUserscriptHeader } from '../build.mjs';
import { setRequestImplementation } from '../src/core/http.js';
import { getLocationArticle, watchArticleLocation } from '../src/modules/ip-location.js';
import { getBsmVideoPath, getIpLocationMatches, getIpLocationRoute } from '../src/modules/ip-location-routes.js';
import {
  installLitCommentLocations,
  installVueCommentLocations,
  patchLegacyCommentLocations,
} from '../src/modules/ip-location-comments.js';

test('属地路由及油猴匹配覆盖附件页面和指定语言路径', () => {
  const samples = [
    'www.bilibili.com/video/BV1cDC7z5EAJ/',
    'www.bilibili.com/en/video/BV1cDC7z5EAJ/',
    'www.bilibili.com/list/123',
    'www.bilibili.com/th/list/123',
    'www.bilibili.com/bangumi/play/ep123',
    'www.bilibili.com/ja/bangumi/play/ep123',
    'www.bilibili.com/cheese/play/ep123',
    'www.bilibili.com/festival/demo',
    'www.bilibili.com/v/topic/detail',
    'www.bilibili.com/zh-Hant/v/topic/detail/',
    'www.bilibili.com/blackboard/feed-topic.html',
    'www.bilibili.com/blackboard/demo',
    'www.bilibili.com/blackroom/ban/123',
    'www.bilibili.com/read/cv123',
    'www.bilibili.com/opus/123',
    'manga.bilibili.com/detail/mc123',
    'manga.bilibili.com/ru/detail/mc123',
    'live.bilibili.com/123',
    'space.bilibili.com/123/dynamic',
    't.bilibili.com/',
    't.bilibili.com/123',
  ];
  const matches = getIpLocationMatches();
  for (const sample of samples) {
    const { hostname, pathname } = new URL(`https://${sample}`);
    assert.ok(getIpLocationRoute(hostname, pathname), sample);
    assert.ok(matches.some(pattern => `https://${sample}`.startsWith(
      pattern.replace(/^\*:\/\//, 'https://').slice(0, -1)
    )), sample);
  }
  assert.equal(getIpLocationRoute('www.bilibili.com', '/blackboard/feed-topic.html').legacy, 'standard');
  assert.equal(getIpLocationRoute('www.bilibili.com', '/blackboard/demo').vue, true);
  assert.equal(getIpLocationRoute('www.bilibili.com', '/search'), undefined);
  assert.equal(getBsmVideoPath('www.bilibili.com', '/ja/video/av123/'), '/video/av123/');
  assert.equal(getBsmVideoPath('www.bilibili.com', '/opus/123'), '');
});

test('本地同步脚本匹配发布包的页面和启动时机，并保留本地脚本名', () => {
  const url = 'file:///Users/demo/Project%20Folder/dist/bilibili-space-manager.user.js';
  const release = buildUserscriptHeader();
  const local = buildUserscriptHeader({ localUrl: url });
  const rules = header => header.match(/^\/\/ @(?:match|run-at|grant|connect) .*$/gm);
  assert.deepEqual(rules(local), rules(release));
  assert.match(local, /\(本地开发自动同步版\)/);
  assert.match(release, /^\/\/ @name +\[Bilibili\] 空间全能管理器 \(关注管理 \+ 收藏管理 \+ 失效修复 \+ 智能分类\)$/m);
  assert.match(release, /^\/\/ @name:zh-CN +哔哩工作台（Bili Workbench）$/m);
  assert.match(release, /^\/\/ @namespace +bilibili-space-manager$/m);
  assert.doesNotMatch(local, /@name:zh-CN/);
  assert.ok(local.includes(`// @require      ${url}`));
  assert.match(local, /@run-at +document-start/);
});

test('现代评论在 load 后添加可选中的文本，保留原生属地和组件方法', () => {
  let onLoad;
  let scan;
  let nativeLocation;
  let enabled = true;
  let hiddenStyle;
  const createStyle = () => {
    const props = new Map();
    return {
      setProperty(name, value) { props.set(name, value); },
      getPropertyValue(name) { return props.get(name); },
    };
  };
  const date = { after(element) { this.nextSibling = element; } };
  const root = {
    append(style) {
      style.isConnected = true;
      hiddenStyle = style;
    },
    ownerDocument: {
      createElement() {
        return {
          style: createStyle(),
          setAttribute() {},
          remove() { date.nextSibling = null; },
        };
      },
    },
    querySelector(selector) {
      if (selector === '#pubdate') return date;
      if (selector === '#location') return nativeLocation;
      return date.nextSibling;
    },
  };
  class Comment {
    localName = 'bili-comment-action-buttons-renderer';
    shadowRoot = root;
    data = { reply_control: { location: 'IP属地：广东' } };
    update() { return 'original'; }
  }

  const renderer = new Comment();
  const update = renderer.update;
  const shadow = { querySelectorAll: () => [renderer] };
  const thread = { localName: 'bili-comment-thread-renderer', shadowRoot: shadow };
  const comments = { querySelectorAll: () => [], shadowRoot: { querySelectorAll: () => [thread] } };
  const doc = {
    readyState: 'loading',
    createElement(tag) {
      assert.equal(tag, 'style');
      return { remove() { this.isConnected = false; hiddenStyle = undefined; } };
    },
    querySelectorAll(selector) {
      assert.equal(selector, 'bili-comments');
      return [comments];
    },
    defaultView: {
      addEventListener(name, fn) { assert.equal(name, 'load'); onLoad = fn; },
      setInterval(fn) { scan = fn; },
    },
  };
  const refresh = installLitCommentLocations(doc, () => enabled);
  assert.equal(date.nextSibling, undefined);
  doc.readyState = 'complete';
  onLoad();
  const label = date.nextSibling;
  assert.equal(label.textContent, 'IP属地：广东');
  assert.equal(label.style.getPropertyValue('user-select'), 'text');
  assert.equal(renderer.update, update);
  renderer.data.reply_control.location = 'IP属地：浙江';
  scan();
  assert.equal(date.nextSibling, label);
  assert.equal(label.textContent, 'IP属地：浙江');
  enabled = false;
  refresh();
  assert.equal(date.nextSibling, null);
  assert.match(hiddenStyle.textContent, /#location.*display: none/);
  nativeLocation = { style: createStyle() };
  scan();
  assert.equal(nativeLocation.style.getPropertyValue('user-select'), undefined);
  enabled = true;
  refresh();
  assert.equal(hiddenStyle, undefined);
  assert.equal(date.nextSibling, null);
  assert.equal(nativeLocation.style.getPropertyValue('user-select'), 'text');
  nativeLocation = null;
  renderer.data = {};
  scan();
  assert.equal(date.nextSibling, null);
});

test('旧版评论和楼中楼使用纯文本转义，且不重复装饰', () => {
  class Comment {
    _createListCon() { return '<span class="reply-time">昨天</span>'; }
    _createSubReplyItem() { return '<span class="time">今天</span>'; }
  }
  patchLegacyCommentLocations(Comment, 'standard');
  patchLegacyCommentLocations(Comment, 'standard');
  const result = new Comment()._createListCon({ reply_control: { location: '<b>属地</b>' } });
  assert.match(result, /&lt;b&gt;属地&lt;\/b&gt;/);
  assert.equal(result.match(/data-bsm-ip-location/g).length, 1);
  assert.equal(new Comment()._createSubReplyItem({}), '<span class="time">今天</span>');
  class Compact {
    _createSubReplyItem() { return '<span class="time">今天</span>'; }
  }
  patchLegacyCommentLocations(Compact, 'compact');
  assert.match(new Compact()._createSubReplyItem({ reply_control: { location: 'IP属地：广东' } }), /IP属地：广东/);
});

function captureDomChanges(t) {
  const before = globalThis.MutationObserver;
  let callback;
  globalThis.MutationObserver = class {
    constructor(observer) { callback = observer; }
    observe() {}
    disconnect() {}
  };
  t.after(() => {
    if (before === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = before;
  });
  return changes => callback(changes);
}

test('活动页 Vue 评论未暴露 DOM 组件时仍能关联楼中楼属地', (t) => {
  const notify = captureDomChanges(t);
  let label;
  const time = {
    textContent: '今天',
    querySelector: () => label,
    append: (element) => { label = element; },
  };
  const page = { Proxy };
  const doc = { querySelectorAll: () => [], createElement: () => ({ setAttribute() {}, style: { setProperty() {} } }) };
  const row = {
    ownerDocument: doc,
    matches: () => true,
    closest: () => row,
    querySelector: () => time,
    querySelectorAll: () => [],
  };
  installVueCommentLocations(page, doc);
  const subReply = { reply_control: { location: 'IP属地：广东' } };
  const vnode = { el: null, props: { subReply } };
  const proxy = new page.Proxy({ _: { vnode } }, {});
  assert.equal(proxy._.vnode, vnode);
  vnode.el = row;
  assert.equal(label.textContent.trim(), 'IP属地：广东');
  const first = label;
  subReply.reply_control.location = 'IP属地：浙江';
  notify([{ addedNodes: [row] }]);
  assert.equal(label, first);
  assert.equal(label.textContent.trim(), 'IP属地：浙江');
});

test('专栏作者仅凭有效文章号查询，离开后忽略迟到的属地', async (t) => {
  captureDomChanges(t);
  assert.deepEqual(getLocationArticle('/read/cv42', null), {
    id: '42', selector: '.article-detail .publish-text', prepend: false,
  });
  assert.deepEqual(getLocationArticle('/opus/88', { detail: { basic: { article_type: 0, rid_str: '42' } } }), {
    id: '42', selector: '.opus-module-author__pub', prepend: true,
  });
  assert.equal(getLocationArticle('/opus/88', { detail: { basic: { article_type: 1, rid_str: '42' } } }), null);

  let request;
  setRequestImplementation((options) => { request = options; });
  t.after(() => setRequestImplementation(null));
  const doc = {
    querySelector(selector) {
      if (selector === '[data-bsm-article-location]') return null;
      assert.fail('导航后不应查找文章的 DOM');
    },
  };
  const page = { location: { pathname: '/read/cv42' } };
  const stop = watchArticleLocation(page, doc, page.location.pathname);
  t.after(stop);
  assert.equal(request.url, 'https://api.bilibili.com/x/article/viewinfo?id=42');
  page.location.pathname = '/read/cv43';
  request.onload({ status: 200, response: { code: 0, data: { location: '浙江' } } });
  await new Promise(setImmediate);
});
