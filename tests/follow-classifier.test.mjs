import assert from 'node:assert/strict';
import test from 'node:test';
import { setRequestImplementation } from '../src/core/http.js';
import { gmStore, upExtendedCache, WBI_KEY } from '../src/core/storage.js';
import {
  applyFollowGroupingPlan,
  buildFollowAiGroupingPrompt,
  buildFollowingsAiCSV,
  buildFollowingsAiJSON,
  enrichFollowingsForExport,
  filterFollowingsByScope,
  prepareFollowGroupingPlan,
  validateFollowGroupingPlan,
} from '../src/modules/follow-classifier.js';
import {
  buildNativeFollowApiUrl,
  fetchNativeFollowPage,
  isFollowListPage,
} from '../src/modules/follow-pager.js';

const sampleFollowings = [
  {
    mid: 1001,
    uname: '科技UP',
    sign: '聊数码,写代码',
    official_verify: { type: 0, desc: '知名科技UP主' },
    tag: [10],
    attribute: 6,
    special: 1,
    mtime: 1700000000,
  },
  {
    mid: 1002,
    uname: '游戏UP',
    sign: '每天打游戏',
    official_verify: { type: -1, desc: '' },
    tag: [],
    attribute: 2,
    special: 0,
    mtime: 1710000000,
  },
  {
    mid: 1003,
    uname: '跨界UP',
    sign: '科技与游戏',
    official_verify: { type: -1, desc: '' },
    tag: [0],
    attribute: 1,
    special: 0,
    mtime: 1720000000,
  },
];

const sampleTagMap = {
  10: { tagid: 10, name: '科技数码' },
};

test('filterFollowingsByScope 按全部、未分组、特别关注、悄悄关注与指定分组筛选', () => {
  assert.equal(filterFollowingsByScope(sampleFollowings, 'all').length, 3);
  assert.deepEqual(
    filterFollowingsByScope(sampleFollowings, 'ungrouped').map((u) => u.mid),
    [1002, 1003],
  );
  assert.deepEqual(
    filterFollowingsByScope(sampleFollowings, 'special').map((u) => u.mid),
    [1001],
  );
  assert.deepEqual(
    filterFollowingsByScope(sampleFollowings, 'whisper').map((u) => u.mid),
    [1003],
  );
  assert.deepEqual(
    filterFollowingsByScope(sampleFollowings, '10').map((u) => u.mid),
    [1001],
  );
});

test('buildFollowingsAiCSV 与 buildFollowingsAiJSON 输出扩展字段并兼容回导校验', () => {
  const extended = new Map([
    [
      '1001',
      {
        follower: 123456,
        archiveCount: 88,
        latestVideoTitle: '新款显卡评测',
        videoCategories: [{ name: '科技', count: 60 }, { name: '数码', count: 28 }],
      },
    ],
  ]);

  const csv = buildFollowingsAiCSV(sampleFollowings, sampleTagMap, extended);
  assert.match(csv, /^UID,昵称,简介,认证信息,当前分组,关系状态,关注时间,关注时间戳,主要投稿分区,最近投稿标题,投稿数,粉丝数/);
  assert.match(csv, /"聊数码,写代码"/);
  assert.match(csv, /科技\(60\) \| 数码\(28\)/);
  assert.match(csv, /新款显卡评测/);

  const jsonObj = buildFollowingsAiJSON(sampleFollowings, sampleTagMap, extended, { uid: '999', scope: 'all' });
  assert.equal(jsonObj.total, 3);
  assert.equal(jsonObj.users[0].latestVideoTitle, '新款显卡评测');
  const validated = validateFollowGroupingPlan(jsonObj);
  assert.equal(validated.groups.length, 2); // 科技数码 + 未分组

  const prompt = buildFollowAiGroupingPrompt(['科技数码']);
  assert.match(prompt, /科技数码/);
  assert.match(prompt, /1~16/);
});

test('validateFollowGroupingPlan 校验分组名长度、过滤非法 UID 并合并同名分组', () => {
  const { groups, invalidUidCount } = validateFollowGroupingPlan({
    version: 1,
    groups: [
      { name: '科技', uids: ['1001', 'bad', 1001] },
      { name: '科技', uids: ['1003'] },
      { name: '游戏', users: [{ mid: 1002 }] },
    ],
  });
  assert.equal(invalidUidCount, 1);
  assert.deepEqual(groups, [
    { name: '科技', uids: ['1001', '1003'] },
    { name: '游戏', uids: ['1002'] },
  ]);

  assert.throws(
    () => validateFollowGroupingPlan({ version: 1, groups: [{ name: '一二三四五六七八九十一二三四五六七', uids: ['1001'] }] }),
    /1~16/,
  );
});

test('prepareFollowGroupingPlan 与 applyFollowGroupingPlan 支持多分组聚合不覆盖并自动新建分组', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test_csrf' };
  const calls = [];
  setRequestImplementation(({ url, data, onload }) => {
    const reply = (payload) => onload({ status: 200, response: { code: 0, data: payload } });
    if (url.includes('/x/relation/tags?')) return reply([{ tagid: 10, name: '科技数码' }]);
    if (url.includes('/x/relation/tags') && !url.includes('addUsers') && !url.includes('copyUsers')) {
      return reply([{ tagid: 10, name: '科技数码' }]);
    }
    if (url.includes('/x/relation/tag/create')) {
      const tag = new URLSearchParams(data).get('tag');
      calls.push({ type: 'create', tag });
      return reply({ tagid: 20 });
    }
    if (url.includes('/x/relation/tags/addUsers')) {
      const params = new URLSearchParams(data);
      calls.push({ type: 'move', fids: params.get('fids'), tagids: params.get('tagids') });
      return reply(null);
    }
    throw new Error('Unexpected URL: ' + url);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });

  const { groups } = validateFollowGroupingPlan({
    version: 1,
    groups: [
      { name: '科技数码', uids: ['1001', '1003', '9999'] },
      { name: '游戏攻略', uids: ['1002', '1003'] },
    ],
  });
  const prepared = prepareFollowGroupingPlan(groups, sampleFollowings, [{ tagid: 10, name: '科技数码' }]);
  assert.equal(prepared.matchedUserCount, 3);
  assert.equal(prepared.multiGroupUserCount, 1);
  assert.deepEqual(prepared.unfollowedUids, ['9999']);
  assert.deepEqual(prepared.newGroupNames, ['游戏攻略']);

  const result = await applyFollowGroupingPlan(prepared, { mode: 'move', delaySeconds: 0 });
  assert.equal(result.updated, 3);
  assert.equal(result.failed, 0);
  assert.equal(result.skippedUnfollowed, 1);
  assert.deepEqual(result.createdGroups, ['游戏攻略']);
  assert.equal(calls.filter((c) => c.type === 'create').length, 1);
  // 1003 must be written with both tagids "10,20" in a single call
  const multiCall = calls.find((c) => c.type === 'move' && c.fids === '1003');
  assert.ok(multiCall);
  assert.equal(multiCall.tagids, '10,20');
});

test('applyFollowGroupingPlan 部分写入失败时生成可重试的 retryPlan', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test_csrf' };
  let failCopy = true;
  setRequestImplementation(({ url, onload }) => {
    const reply = (payload) => onload({ status: 200, response: { code: 0, data: payload } });
    if (url.includes('/x/relation/tags') && !url.includes('copyUsers')) {
      return reply([{ tagid: 10, name: '科技数码' }]);
    }
    if (url.includes('/x/relation/tags/copyUsers')) {
      if (failCopy) return onload({ status: 200, response: { code: -500, message: '服务繁忙' } });
      return reply(null);
    }
    throw new Error('Unexpected URL: ' + url);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });

  const prepared = prepareFollowGroupingPlan(
    [{ name: '科技数码', uids: ['1001'] }],
    sampleFollowings,
    [{ tagid: 10, name: '科技数码' }],
  );
  const first = await applyFollowGroupingPlan(prepared, { mode: 'copy', delaySeconds: 0 });
  assert.equal(first.failed, 1);
  assert.equal(first.retryPlan.mode, 'copy');
  assert.deepEqual(first.retryPlan.groups, [{ name: '科技数码', uids: ['1001'] }]);

  failCopy = false;
  const retryPrepared = prepareFollowGroupingPlan(
    validateFollowGroupingPlan(first.retryPlan).groups,
    sampleFollowings,
    [{ tagid: 10, name: '科技数码' }],
  );
  const second = await applyFollowGroupingPlan(retryPrepared, { mode: first.retryPlan.mode, delaySeconds: 0 });
  assert.equal(second.failed, 0);
  assert.equal(second.updated, 1);
});

test('enrichFollowingsForExport 仅请求 arc/search，遇到 -799 立即熔断且不污染缓存', async (t) => {
  upExtendedCache.clear();
  gmStore.set(WBI_KEY, { img_key: 'a'.repeat(32), sub_key: 'b'.repeat(32), savedAt: Date.now() });
  upExtendedCache.set('1001', {
    uid: '1001',
    archiveCount: 10,
    latestVideoTitle: '缓存视频',
    videoCategories: [{ name: '科技', count: 10 }],
    savedAt: Date.now(),
  });
  const urls = [];
  setRequestImplementation(({ url, onload }) => {
    urls.push(url);
    onload({ status: 200, response: { code: -799, message: '请求过于频繁，请稍后再试' } });
  });
  t.after(() => {
    setRequestImplementation(null);
    upExtendedCache.clear();
  });

  const res = await enrichFollowingsForExport(sampleFollowings, { concurrency: 1, delayRange: [0, 0] });
  assert.equal(res.cached, 1);
  assert.equal(res.rateLimited, true);
  assert.equal(res.stopReason, 'rate_limit');
  assert.equal(res.extendedMap.get('1001')?.latestVideoTitle, '缓存视频');
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/x\/space\/wbi\/arc\/search/);
  assert.equal(upExtendedCache.get('1002'), undefined);
});

test('enrichFollowingsForExport 支持本次补全上限与连续超时熔断', async (t) => {
  upExtendedCache.clear();
  gmStore.set(WBI_KEY, { img_key: 'a'.repeat(32), sub_key: 'b'.repeat(32), savedAt: Date.now() });
  upExtendedCache.set('1001', {
    uid: '1001',
    archiveCount: 5,
    latestVideoTitle: '已缓存',
    videoCategories: [],
    savedAt: Date.now(),
  });
  let calls = 0;
  setRequestImplementation(({ onload }) => {
    calls++;
    onload({
      status: 200,
      response: {
        code: 0,
        data: {
          page: { count: 12 },
          list: { vlist: [{ title: '最新投稿' }], tlist: { 4: { name: '游戏', count: 12 } } },
        },
      },
    });
  });
  t.after(() => {
    setRequestImplementation(null);
    upExtendedCache.clear();
  });

  // maxFetch=1 should skip cached 1001, fetch 1002, and stop before 1003
  const capped = await enrichFollowingsForExport(sampleFollowings, {
    concurrency: 1,
    delayRange: [0, 0],
    maxFetch: 1,
  });
  assert.equal(capped.cached, 1);
  assert.equal(capped.fetched, 1);
  assert.equal(capped.skippedByLimit, 1);
  assert.equal(capped.stopReason, 'limit_reached');
  assert.equal(calls, 1);

  // Consecutive timeouts should trip circuit breaker without hanging
  upExtendedCache.clear();
  let timeoutCalls = 0;
  setRequestImplementation(({ ontimeout }) => {
    timeoutCalls++;
    ontimeout();
  });
  const timedOut = await enrichFollowingsForExport(sampleFollowings, {
    concurrency: 1,
    delayRange: [0, 0],
    maxConsecutiveFailures: 2,
  });
  assert.equal(timedOut.stopReason, 'consecutive_failures');
  assert.equal(timeoutCalls, 2);
});

test('follow-pager 路由匹配、API 构造与数组/对象分页响应解析', async (t) => {
  assert.equal(isFollowListPage('/323409858/relation/follow'), true);
  assert.equal(isFollowListPage('/323409858/fans/follow'), true);
  assert.equal(isFollowListPage('/323409858/favlist'), false);

  assert.match(
    buildNativeFollowApiUrl({ vmid: '323409858', pn: 2, ps: 24, mode: 'all', orderType: 'attention' }),
    /\/x\/relation\/followings\?vmid=323409858&pn=2&ps=24&order=desc&order_type=attention/,
  );
  assert.match(
    buildNativeFollowApiUrl({ vmid: '323409858', pn: 2, ps: 24, mode: 'tag', tagid: -10 }),
    /\/x\/relation\/tag\?mid=323409858&tagid=-10&pn=2&ps=24/,
  );
  assert.match(
    buildNativeFollowApiUrl({ vmid: '323409858', pn: 2, ps: 24, mode: 'whisper' }),
    /\/x\/relation\/whispers\?pn=2&ps=24/,
  );
  assert.match(
    buildNativeFollowApiUrl({ vmid: '323409858', pn: 1, ps: 24, keyword: '狐兔' }),
    /\/x\/relation\/followings\/search\?vmid=323409858&pn=1&ps=24&name=/,
  );

  // Test tag endpoint returning array directly
  setRequestImplementation(({ onload }) => {
    onload({ status: 200, response: { code: 0, data: [{ mid: 1, uname: 'A' }, { mid: 2, uname: 'B' }] } });
  });
  t.after(() => setRequestImplementation(null));

  const tagPage = await fetchNativeFollowPage({ vmid: '323409858', pn: 1, ps: 2, mode: 'tag', tagid: 10 });
  assert.equal(tagPage.list.length, 2);
  assert.equal(tagPage.hasMore, true);
});
