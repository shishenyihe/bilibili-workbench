import assert from 'node:assert/strict';
import test from 'node:test';
import { safeParseJsonResponse, setRequestImplementation } from '../src/core/http.js';
import { gmStore, UI_PREFS_KEY, uiPrefsStore } from '../src/core/storage.js';
import { adaptiveCopyOrMove } from '../src/modules/fav-classifier.js';
import { extractUidsFromImportText } from '../src/modules/follow.js';
import { runWorkbenchTask } from '../src/ui/components.js';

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
