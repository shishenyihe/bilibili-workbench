import assert from 'node:assert/strict';
import test from 'node:test';
import { safeParseJsonResponse, setRequestImplementation } from '../src/core/http.js';
import { gmStore, SETTINGS_KEY, UI_PREFS_KEY, settingsStore, uiPrefsStore, watchSettingsChange } from '../src/core/storage.js';
import { adaptiveCopyOrMove } from '../src/modules/fav-classifier.js';
import { extractUidsFromImportText } from '../src/modules/follow.js';
import { createSegmentedTabs, runWorkbenchTask } from '../src/ui/components.js';
import { resolveWorkbenchTab, WORKBENCH_TAB_IDS } from '../src/ui/shell.js';

test('接口返回 HTML 时提示风控或登录过期，正常 JSON 仍可解析', () => {
  assert.throws(() => safeParseJsonResponse({ status: 200, responseText: '<!DOCTYPE html>' }), /非 JSON 页面/);
  assert.deepEqual(safeParseJsonResponse({ responseText: '{"code":0}' }), { code: 0 });
});

test('关注导入只读取 UID，兼容活跃度导出 JSON 和纯文本', () => {
  assert.deepEqual(extractUidsFromImportText(JSON.stringify({
    users: [{ mid: 123, follower: 456, latestActivityTs: 1700000000 }, { uid: '789' }, { follower: 456 }],
    count: 3,
  })), ['123', '789']);
  assert.deepEqual(extractUidsFromImportText('123，789\n123'), ['123', '789']);
  assert.throws(() => extractUidsFromImportText('{"users":'), /JSON 格式无效/);
});

test('收藏复制取消时直接退出，跳过重试和拆分写入', async (t) => {
  const documentBefore = globalThis.document;
  globalThis.document = { cookie: 'bili_jct=test' };
  let requests = 0;
  setRequestImplementation(({ onerror }) => {
    requests++;
    onerror(new Error('TASK_CANCELLED'));
  });
  t.after(() => {
    setRequestImplementation(null);
    if (documentBefore === undefined) delete globalThis.document;
    else globalThis.document = documentBefore;
  });
  await assert.rejects(adaptiveCopyOrMove({ srcFid: 10, tarFid: 20, aids: [42, 43], mid: 123 }), /TASK_CANCELLED/);
  assert.equal(requests, 1);
});

test('视图偏好支持默认值和局部更新', (t) => {
  t.after(() => gmStore.del(UI_PREFS_KEY));
  assert.equal(uiPrefsStore.get('favLayout', 'grid'), 'grid');
  uiPrefsStore.set('favLayout', 'list');
  uiPrefsStore.patch({ lastTab: 'follow' });
  assert.equal(uiPrefsStore.get('favLayout'), 'list');
  assert.equal(uiPrefsStore.get('lastTab'), 'follow');
});

test('共享设置通知保存前后的值，沿用已有设置并在重置时恢复显示开关', (t) => {
  gmStore.set(SETTINGS_KEY, { theme: 'dark', showVideoBvid: false });
  const updates = [];
  const unwatch = watchSettingsChange((current, previous) => updates.push({ current, previous }));
  t.after(() => {
    unwatch();
    gmStore.del(SETTINGS_KEY);
  });
  settingsStore.set('showVideoIpLocation', false);
  assert.equal(updates[0].previous.showVideoIpLocation, true);
  assert.equal(updates[0].current.showVideoIpLocation, false);
  assert.equal(updates[0].current.theme, 'dark');
  assert.equal(settingsStore.get('showVideoBvid'), false);
  settingsStore.reset();
  assert.equal(updates[1].current.showVideoBvid, true);
  assert.equal(updates[1].current.showVideoIpLocation, true);
  assert.equal(updates[1].current.theme, 'auto');
});

test('任务锁保留禁用状态，仅锁定可交互子区，并阻止重复运行', async () => {
  const primary = { disabled: true };
  const section = { inert: false, children: [primary] };
  const preLocked = { inert: true };
  const progress = { el: { inert: false }, remove() {} };
  const container = Object.assign(new EventTarget(), {
    dataset: {},
    children: [section, preLocked],
    classList: new Set(),
    prepend(node) { this.children.unshift(node); },
  });
  container.classList.remove = container.classList.delete;
  await runWorkbenchTask(container, async () => {
    assert.equal(section.inert, true);
    assert.equal(progress.el.inert, false);
    await runWorkbenchTask(container, () => assert.fail('重复运行'));
  }, { progress });
  assert.equal(section.inert, false);
  assert.equal(preLocked.inert, true);
  assert.equal(primary.disabled, true);
  assert.equal(container.dataset.busy, undefined);
});

test('工作台包含下载中心与内容过滤入口，旧的 fix/classifier 缓存回退至 favorites', () => {
  assert.deepEqual(WORKBENCH_TAB_IDS, ['favorites', 'download', 'follow', 'block', 'settings']);
  assert.equal(resolveWorkbenchTab('classifier'), 'favorites');
  assert.equal(resolveWorkbenchTab('fix'), 'favorites');
  assert.equal(resolveWorkbenchTab('follow'), 'follow');
  assert.equal(resolveWorkbenchTab('unknown', 'download'), 'download');
  assert.equal(resolveWorkbenchTab('unknown', 'fix'), 'favorites');
  assert.equal(resolveWorkbenchTab('unknown', 'classifier'), 'favorites');
});

test('Topbar 分段标签支持切换、静默同步与非法 ID 拦截', (t) => {
  const documentBefore = globalThis.document;
  const makeNode = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      children: [],
      textContent: '',
      classList: {
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains(name) { return classes.has(name); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, fn) { listeners.set(type, fn); },
      click() { listeners.get('click')?.(); },
    };
  };
  globalThis.document = { createElement: makeNode };
  t.after(() => {
    if (documentBefore === undefined) delete globalThis.document;
    else globalThis.document = documentBefore;
  });

  const changes = [];
  const tabs = createSegmentedTabs({
    ariaLabel: '收藏子视图',
    tabs: [
      { id: 'list', label: '收藏列表' },
      { id: 'ai', label: 'AI 分组' },
      { id: 'zones', label: '按分区分类' },
    ],
    active: 'list',
    onChange: (id) => changes.push(id),
  });
  assert.equal(tabs.getActive(), 'list');
  assert.equal(tabs.el.children[0].getAttribute('aria-pressed'), 'true');
  tabs.el.children[1].click();
  assert.equal(tabs.getActive(), 'ai');
  assert.deepEqual(changes, ['ai']);
  assert.equal(tabs.setActive('zones', { silent: true }), true);
  assert.equal(tabs.getActive(), 'zones');
  assert.deepEqual(changes, ['ai']);
  assert.equal(tabs.setActive('nonexistent'), false);
  assert.equal(tabs.getActive(), 'zones');
});
