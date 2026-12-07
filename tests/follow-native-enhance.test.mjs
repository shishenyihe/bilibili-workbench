import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  gmStore,
  settingsStore,
  UNFOLLOW_HISTORY_MAX,
  unfollowHistoryStore,
} from '../src/core/storage.js';
import {
  resolveOriginalTagIds,
  undoUnfollowRecord,
} from '../src/modules/follow-quick-unfollow.js';
import {
  computeRangeSelection,
  mergeCrossPageSelections,
} from '../src/modules/follow-pager.js';
import {
  buildFollowingsAiCSV,
  buildFollowingsAiJSON,
  classifyInactivityBucket,
  enrichFollowingsForExport,
  matchesInactivityFilter,
  summarizeInactivityBuckets,
} from '../src/modules/follow-classifier.js';
import { setRequestImplementation } from '../src/core/http.js';
import { upExtendedCache, WBI_KEY } from '../src/core/storage.js';
import { filterFollowings, hasCustomGroup, RELATION_ACT } from '../src/modules/follow.js';
import { resolveDefaultTabForRoute } from '../src/ui/shell.js';

describe('unfollowHistoryStore', () => {
  beforeEach(() => {
    gmStore._resetMemoryForTests();
  });

  it('adds records, deduplicates by mid (newest first), and filters non-positive tagIds', () => {
    unfollowHistoryStore.add({
      mid: '1001',
      uname: 'UP_A',
      tag: [0, 12, 34, 12],
      unfollowedAt: 1000,
    });
    unfollowHistoryStore.add({
      mid: '1002',
      uname: 'UP_B',
      tagIds: [-10, 0, 55],
      source: 'batch',
      unfollowedAt: 2000,
    });
    unfollowHistoryStore.add({
      mid: '1001',
      uname: 'UP_A_NEW',
      tagIds: [77],
      unfollowedAt: 3000,
    });

    const list = unfollowHistoryStore.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].mid, '1001');
    assert.equal(list[0].uname, 'UP_A_NEW');
    assert.deepEqual(list[0].tagIds, [77]);
    assert.equal(list[1].mid, '1002');
    assert.equal(list[1].source, 'batch');
    assert.deepEqual(list[1].tagIds, [55]);
  });

  it('caps history length at UNFOLLOW_HISTORY_MAX (200)', () => {
    const batch = [];
    for (let i = 1; i <= UNFOLLOW_HISTORY_MAX + 30; i++) {
      batch.push({ mid: String(10000 + i), uname: `UP_${i}`, unfollowedAt: i });
    }
    unfollowHistoryStore.addMany(batch);
    assert.equal(unfollowHistoryStore.count(), UNFOLLOW_HISTORY_MAX);
    assert.equal(unfollowHistoryStore.list()[0].mid, '10001');
  });

  it('supports remove, removeMany, and clear', () => {
    unfollowHistoryStore.addMany([
      { mid: '1', uname: 'A' },
      { mid: '2', uname: 'B' },
      { mid: '3', uname: 'C' },
    ]);
    unfollowHistoryStore.remove('2');
    assert.deepEqual(unfollowHistoryStore.list().map((x) => x.mid), ['1', '3']);
    unfollowHistoryStore.removeMany(['1']);
    assert.deepEqual(unfollowHistoryStore.list().map((x) => x.mid), ['3']);
    const removed = unfollowHistoryStore.clear();
    assert.equal(removed, 1);
    assert.equal(unfollowHistoryStore.count(), 0);
  });

  it('defaults enableNativeQuickUnfollow to true', () => {
    assert.equal(settingsStore.get('enableNativeQuickUnfollow'), true);
  });
});

describe('resolveOriginalTagIds & undoUnfollowRecord', () => {
  beforeEach(() => {
    gmStore._resetMemoryForTests();
  });

  it('prefers user.tag over cachedUser.tag over currentTagId and drops 0', () => {
    assert.deepEqual(
      resolveOriginalTagIds({
        user: { tag: [0, 88, 99] },
        cachedUser: { tag: [11] },
        currentTagId: 22,
      }),
      [88, 99],
    );
    assert.deepEqual(
      resolveOriginalTagIds({
        user: { tag: [0] },
        cachedUser: { tag: [0, 11] },
        currentTagId: 22,
      }),
      [11],
    );
    assert.deepEqual(
      resolveOriginalTagIds({
        user: null,
        cachedUser: null,
        currentTagId: 22,
      }),
      [22],
    );
    assert.deepEqual(
      resolveOriginalTagIds({
        user: null,
        cachedUser: null,
        currentTagId: 0,
      }),
      [],
    );
  });

  it('re-follows and restores original groups for normal follows', async () => {
    const calls = [];
    unfollowHistoryStore.add({ mid: '2001', uname: '画师A', tagIds: [15, 28], isWhisper: false });

    const res = await undoUnfollowRecord(
      { mid: '2001', uname: '画师A', tagIds: [15, 28], isWhisper: false },
      {
        modifyRelation: async (mid, act) => calls.push(['modify', mid, act]),
        moveGroups: async (mids, tags) => calls.push(['move', mids, tags]),
        historyStore: unfollowHistoryStore,
      },
    );

    assert.equal(res.restoredGroups, true);
    assert.equal(res.groupRestoreError, null);
    assert.deepEqual(calls, [
      ['modify', '2001', RELATION_ACT.FOLLOW],
      ['move', ['2001'], [15, 28]],
    ]);
    assert.equal(unfollowHistoryStore.count(), 0);
  });

  it('restores whisper follow with RELATION_ACT.WHISPER and skips group move', async () => {
    const calls = [];
    unfollowHistoryStore.add({ mid: '2002', uname: '悄悄UP', tagIds: [15], isWhisper: true });

    const res = await undoUnfollowRecord(
      { mid: '2002', uname: '悄悄UP', tagIds: [15], isWhisper: true },
      {
        modifyRelation: async (mid, act) => calls.push(['modify', mid, act]),
        moveGroups: async (mids, tags) => calls.push(['move', mids, tags]),
        historyStore: unfollowHistoryStore,
      },
    );

    assert.equal(res.restoredGroups, false);
    assert.deepEqual(calls, [['modify', '2002', RELATION_ACT.WHISPER]]);
    assert.equal(unfollowHistoryStore.count(), 0);
  });
});

describe('cross-page selection helpers & route default tab', () => {
  it('computes Shift-click range selection forward and backward', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    const s1 = computeRangeSelection(order, 'b', 'd', true, new Set(['b']));
    assert.deepEqual([...s1], ['b', 'c', 'd']);

    const s2 = computeRangeSelection(order, 'd', 'b', false, new Set(['a', 'b', 'c', 'd', 'e']));
    assert.deepEqual([...s2], ['a', 'e']);
  });

  it('merges native and paged selections with deduplication and accurate counts', () => {
    const merged = mergeCrossPageSelections(
      [{ mid: '1' }, { mid: '2' }],
      [{ mid: '2' }, { mid: '3' }, { mid: '4' }],
      'mid',
    );
    assert.equal(merged.nativeCount, 2);
    assert.equal(merged.pagedOnlyCount, 2);
    assert.deepEqual(merged.all.map((x) => x.mid), ['1', '2', '3', '4']);
  });

  it('treats default/negative/deleted tagIds as ungrouped in hasCustomGroup & filterFollowings', () => {
    const validGroupIds = new Set([101, 202]);
    assert.equal(hasCustomGroup({ tag: null }, validGroupIds), false);
    assert.equal(hasCustomGroup({ tag: [0] }, validGroupIds), false);
    assert.equal(hasCustomGroup({ tag: [-10] }, validGroupIds), false);
    assert.equal(hasCustomGroup({ tag: [999] }, validGroupIds), false);
    assert.equal(hasCustomGroup({ tag: [0, 101] }, validGroupIds), true);

    const list = [
      { mid: 1, uname: 'A', tag: null },
      { mid: 2, uname: 'B', tag: [0] },
      { mid: 3, uname: 'C', tag: [-10] },
      { mid: 4, uname: 'D', tag: [999] },
      { mid: 5, uname: 'E', tag: [101] },
    ];
    const ungrouped = filterFollowings(list, { groupId: 'ungrouped', validGroupIds });
    const grouped = filterFollowings(list, { groupId: 'grouped', validGroupIds });
    assert.deepEqual(ungrouped.map((u) => u.mid), [1, 2, 3, 4]);
    assert.deepEqual(grouped.map((u) => u.mid), [5]);
  });

  it('resolves default workbench tab based on current space pathname', () => {
    assert.equal(resolveDefaultTabForRoute('/123456/relation/follow'), 'follow');
    assert.equal(resolveDefaultTabForRoute('/123456/fans/follow'), 'follow');
    assert.equal(resolveDefaultTabForRoute('/123456/relation/fans'), 'follow');
    assert.equal(resolveDefaultTabForRoute('/123456/favlist'), 'favorites');
    assert.equal(resolveDefaultTabForRoute('/123456/video'), null);
  });
});

describe('inactivity bucketing & dynamic+video activity export', () => {
  const NOW_SEC = 1800000000;
  const NOW_MS = NOW_SEC * 1000;
  const daysAgo = (d) => NOW_SEC - d * 86400;

  it('classifies 1m / 3m / 6m / 1y / 2y / active / no_activity / unscanned accurately', () => {
    assert.equal(classifyInactivityBucket(null, NOW_MS).bucket, 'unscanned');
    assert.equal(classifyInactivityBucket({ latestVideoTs: 0, activityChecked: false }, NOW_MS).bucket, 'unscanned');
    assert.equal(classifyInactivityBucket({ latestVideoTs: 0, latestDynamicTs: 0, activityChecked: true }, NOW_MS).bucket, 'no_activity');
    assert.equal(classifyInactivityBucket({ latestVideoTs: daysAgo(29), activityChecked: true }, NOW_MS).bucket, 'active_1m');
    assert.equal(classifyInactivityBucket({ latestVideoTs: daysAgo(30), activityChecked: true }, NOW_MS).bucket, 'over_1m');
    assert.equal(classifyInactivityBucket({ latestDynamicTs: daysAgo(90), activityChecked: true }, NOW_MS).bucket, 'over_3m');
    assert.equal(classifyInactivityBucket({ latestVideoTs: daysAgo(180), activityChecked: true }, NOW_MS).bucket, 'over_6m');
    assert.equal(classifyInactivityBucket({ latestVideoTs: daysAgo(365), activityChecked: true }, NOW_MS).bucket, 'over_1y');
    assert.equal(classifyInactivityBucket({ latestVideoTs: daysAgo(730), activityChecked: true }, NOW_MS).bucket, 'over_2y');
    // Takes max of video and dynamic timestamps
    assert.equal(
      classifyInactivityBucket({ latestVideoTs: daysAgo(500), latestDynamicTs: daysAgo(10), activityChecked: true }, NOW_MS).bucket,
      'active_1m',
    );
  });

  it('supports cumulative gte_* inactivity filters and summarizes buckets in JSON/CSV', () => {
    const extOld2y = { latestVideoTs: daysAgo(800), activityChecked: true };
    const extOld6m = { latestVideoTs: daysAgo(200), activityChecked: true };
    const extActive = { latestDynamicTs: daysAgo(5), activityChecked: true };

    assert.equal(matchesInactivityFilter(extOld2y, 'gte_2y', NOW_MS), true);
    assert.equal(matchesInactivityFilter(extOld6m, 'gte_2y', NOW_MS), false);
    assert.equal(matchesInactivityFilter(extOld6m, 'gte_6m', NOW_MS), true);
    assert.equal(matchesInactivityFilter(extOld2y, 'gte_6m', NOW_MS), true);
    assert.equal(matchesInactivityFilter(extActive, 'gte_1m', NOW_MS), false);

    const followings = [
      { mid: 1, uname: '沉寂2年', mtime: daysAgo(900), tag: [] },
      { mid: 2, uname: '沉寂半年', mtime: daysAgo(400), tag: [] },
      { mid: 3, uname: '活跃画师', mtime: daysAgo(100), tag: [] },
    ];
    const extMap = new Map([
      ['1', extOld2y],
      ['2', extOld6m],
      ['3', extActive],
    ]);
    const summary = summarizeInactivityBuckets(followings, extMap, NOW_MS);
    assert.deepEqual(summary.over_2y.uids, ['1']);
    assert.deepEqual(summary.over_6m.uids, ['2']);
    assert.deepEqual(summary.active_1m.uids, ['3']);

    const json = buildFollowingsAiJSON(followings, {}, extMap, { uid: '99', scope: 'all', nowMs: NOW_MS });
    assert.equal(json.inactivityBuckets.over_2y.count, 1);
    assert.equal(json.users[0].inactivityBucket, 'over_2y');
    assert.equal(json.users[0].inactiveDays, 800);

    const csv = buildFollowingsAiCSV(followings, {}, extMap, { nowMs: NOW_MS });
    assert.match(csv, /最近投稿时间,最近动态时间,最近动作时间,沉寂天数,活跃度分类/);
    assert.match(csv, /超过 2 年无动作/);
  });

  it('merges arc/search and dynamic timestamps when includeDynamic is true', async (t) => {
    upExtendedCache.clear();
    gmStore.set(WBI_KEY, { img_key: 'a'.repeat(32), sub_key: 'b'.repeat(32), savedAt: Date.now() });
    setRequestImplementation(({ url, onload }) => {
      if (url.includes('/x/space/wbi/arc/search')) {
        onload({
          status: 200,
          response: {
            code: 0,
            data: {
              page: { count: 2 },
              list: { vlist: [{ title: '旧视频', created: 1700000000 }], tlist: {} },
            },
          },
        });
      } else if (url.includes('/x/polymer/web-dynamic/v1/feed/space')) {
        onload({
          status: 200,
          response: {
            code: 0,
            data: {
              items: [
                {
                  modules: {
                    module_author: { pub_ts: 1760000000 },
                    module_dynamic: { desc: { text: '发一张新画' } },
                  },
                },
              ],
            },
          },
        });
      }
    });
    t.after(() => {
      setRequestImplementation(null);
      upExtendedCache.clear();
    });

    const res = await enrichFollowingsForExport([{ mid: 5001, uname: '画师UP' }], {
      concurrency: 1,
      delayRange: [0, 0],
      includeDynamic: true,
      requireActivity: true,
    });
    const info = res.extendedMap.get('5001');
    assert.equal(info.latestVideoTs, 1700000000);
    assert.equal(info.latestDynamicTs, 1760000000);
    assert.equal(info.latestActivityTs, 1760000000);
    assert.equal(info.latestDynamicText, '发一张新画');
    assert.equal(info.activityChecked, true);
  });
});
