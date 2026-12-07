import assert from 'node:assert/strict';
import test from 'node:test';
import { createPauseController, setRequestImplementation } from '../src/core/http.js';
import { favFixCache, videoDetailCache } from '../src/core/storage.js';
import {
  applyGroupingPlan,
  buildCSVText,
  enrichVideoDetails,
  enrichZonesByPartitions,
  prepareGroupingPlan,
  runZoneClassification,
  sortVideosByFavTimeAsc,
  validateGroupingPlan,
} from '../src/modules/fav-classifier.js';
import { buildFoldersExportJSON, decorateFavVideos } from '../src/modules/fav-manager.js';

const first = 'BV17x411w7KC';
const second = 'BV1Q541167Qg';
const source = { sourceFid: '10', groups: [{ name: '分组', bvids: [first, second] }] };
const videos = new Map([[first, { id: 101, bvid: first }], [second, { id: 102, bvid: second }]]);

test('成功响应漏写视频时，导出的方案可以只重试未确认的条目', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test' };
  const target = new Set();
  const writes = [];
  let readCount = 0;
  setRequestImplementation(({ url, data, onload }) => {
    const reply = (data) => onload({ status: 200, response: { code: 0, data } });
    if (url.includes('list-all')) return reply({ list: [{ id: 20, title: '分组', attr: 1 }] });
    if (url.includes('/ids?')) {
      readCount++;
      return reply([...target].map((id) => ({ id })));
    }
    assert.match(url, /\/copy$/);
    const resources = new URLSearchParams(data).get('resources');
    writes.push(resources);
    target.add(writes.length === 1 ? 101 : 102);
    return reply(null);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });
  const prepared = prepareGroupingPlan([source], new Map([['10', videos]]));
  const result = await applyGroupingPlan(prepared, { mid: '5', privacy: 1 });
  assert.equal(result.copied, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.retryPlan.sources, [
    { sourceFid: '10', groups: [{ name: '分组', bvids: [second] }] },
  ]);
  const retry = prepareGroupingPlan(validateGroupingPlan(result.retryPlan), new Map([['10', videos]]));
  const recovered = await applyGroupingPlan(retry, { mid: '5', privacy: 1 });
  assert.deepEqual(writes, ['101:2,102:2', '102:2']);
  assert.equal(readCount, 4);
  assert.equal(recovered.failed, 0);
  assert.equal(recovered.copied, 1);
});

test('取消时保留未执行分组，从其他来源找到的同一条视频使用可用来源', async () => {
  const prepared = prepareGroupingPlan([
    source,
    { sourceFid: '11', groups: [{ name: '分组', bvids: [first] }] },
  ], new Map([['10', new Map()], ['11', videos]]));
  assert.equal(prepared.groups[0].videos[0]._sourceFid, '11');
  const controller = createPauseController();
  controller.cancel();
  const result = await applyGroupingPlan(prepared, { controller });
  assert.equal(result.cancelled, true);
  assert.equal(result.failed, 2);
  assert.deepEqual(result.retryPlan.sources.map(({ sourceFid }) => sourceFid), ['11', '10']);
});

test('目标写入后的核对失败时保留待重试视频，下一轮核对已有内容后跳过写入', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test' };
  let targetContainsVideo = false;
  let verifyAllowed = false;
  let writes = 0;
  setRequestImplementation(({ url, onload, onerror }) => {
    const reply = (data) => onload({ status: 200, response: { code: 0, data } });
    if (url.includes('list-all')) return reply({ list: [{ id: 20, title: '分组', attr: 1 }] });
    if (url.includes('/ids?')) {
      if (targetContainsVideo && !verifyAllowed) return onerror(new Error('读取目标收藏夹超时'));
      return reply(targetContainsVideo ? [{ id: 101 }] : null);
    }
    assert.match(url, /\/copy$/);
    writes++;
    targetContainsVideo = true;
    return reply(null);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });
  const original = [{ sourceFid: '10', groups: [{ name: '分组', bvids: [first] }] }];
  const result = await applyGroupingPlan(prepareGroupingPlan(original, new Map([['10', videos]])), { mid: '5' });
  assert.equal(result.copied, 0);
  assert.equal(result.failed, 1);
  assert.match(result.errors[0].message, /超时/);
  verifyAllowed = true;
  const retry = prepareGroupingPlan(validateGroupingPlan(result.retryPlan), new Map([['10', videos]]));
  const done = await applyGroupingPlan(retry, { mid: '5' });
  assert.equal(done.existing, 1);
  assert.equal(done.failed, 0);
  assert.equal(writes, 1);
});

test('私密导入遇到同名公开收藏夹时保留所有待导入条目', async (t) => {
  setRequestImplementation(({ url, onload }) => {
    assert.match(url, /list-all/);
    onload({ status: 200, response: { code: 0, data: { list: [{ id: 20, title: '分组', attr: 0 }] } } });
  });
  t.after(() => setRequestImplementation(null));
  const result = await applyGroupingPlan(prepareGroupingPlan([source], new Map([['10', videos]])), { mid: '5', privacy: 1 });
  assert.equal(result.failed, 2);
  assert.match(result.errors[0].message, /可见性/);
  assert.deepEqual(result.retryPlan.sources, [source]);
});

test('待重试的视频从来源移除后仍可按 BV 号恢复，并核对实际写入', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test' };
  let restoredAid = null;
  setRequestImplementation(({ url, data, onload }) => {
    const reply = (data) => onload({ status: 200, response: { code: 0, data } });
    if (url.includes('list-all')) return reply({ list: [{ id: 20, title: '分组', attr: 1 }] });
    if (url.includes('/ids?')) return reply(restoredAid ? [{ id: restoredAid }] : null);
    if (url.includes('/view?')) {
      assert.equal(new URL(url).searchParams.get('bvid'), second);
      return reply({ aid: 102 });
    }
    assert.match(url, /\/deal$/);
    const params = new URLSearchParams(data);
    assert.equal(params.get('add_media_ids'), '20');
    restoredAid = Number(params.get('rid'));
    return reply(null);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });
  const retryPlan = [{ sourceFid: '10', groups: [{ name: '分组', bvids: [second] }] }];
  const available = new Map([[first, videos.get(first)]]);
  const prepared = prepareGroupingPlan(retryPlan, new Map([['10', available]]), { recoverMissing: true });
  const result = await applyGroupingPlan(prepared, { mid: '5' });
  assert.equal(result.restored, 1);
  assert.equal(result.failed, 0);
});

test('导出 JSON 按收藏时间旧到新排序并包含可读时间，可直接重新导入', () => {
  const older = { id: 201, bvid: first, title: '旧视频', fav_time: 1700000100, upper: { mid: 1, name: 'UP1' } };
  const newer = { id: 202, bvid: second, title: '新视频', fav_time: 1700000900, upper: { mid: 2, name: 'UP2' } };
  const exported = buildFoldersExportJSON([
    { folder: { id: 30, title: '测试夹', attr: 0, media_count: 2 }, videos: [newer, older] },
  ]);
  assert.equal(exported.sortOrder, 'fav_time_asc');
  assert.deepEqual(exported.folders[0].videos.map((v) => v.bvid), [first, second]);
  assert.equal(exported.folders[0].videos[0].fav_time, 1700000100);
  assert.ok(exported.folders[0].videos[0].favTime.length >= 10);

  const sources = validateGroupingPlan(exported);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].sourceFid, '30');
  const prepared = prepareGroupingPlan(sources, new Map([['30', new Map([[second, newer], [first, older]])]]));
  assert.deepEqual(prepared.groups[0].items.map((i) => i.bvid), [first, second]);

  const csv = buildCSVText(sortVideosByFavTimeAsc([newer, older]), '30');
  assert.match(csv, /收藏时间,收藏时间戳/);
  assert.ok(csv.indexOf(first) < csv.indexOf(second));
});

test('跨来源导入按收藏时间升序交错切分批次，严格模式逐条按旧到新写入', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test' };
  const third = 'BV1xx411c7mD';
  const target = new Set();
  const writes = [];
  setRequestImplementation(({ url, data, onload }) => {
    const reply = (payload) => onload({ status: 200, response: { code: 0, data: payload } });
    if (url.includes('list-all')) return reply({ list: [{ id: 99, title: '合集', attr: 1 }] });
    if (url.includes('/ids?')) return reply([...target].map((id) => ({ id })));
    assert.match(url, /\/copy$/);
    const params = new URLSearchParams(data);
    const resources = params.get('resources');
    writes.push({ src: params.get('src_media_id'), resources });
    for (const pair of resources.split(',')) target.add(Number(pair.split(':')[0]));
    return reply(null);
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
  });

  const v1 = { id: 301, bvid: first, fav_time: 100 };
  const v2 = { id: 302, bvid: second, fav_time: 200 };
  const v3 = { id: 303, bvid: third, fav_time: 300 };
  const sources = [
    { sourceFid: '10', groups: [{ name: '合集', bvids: [third, first] }] },
    { sourceFid: '11', groups: [{ name: '合集', bvids: [second] }] },
  ];
  const videosBySource = new Map([
    ['10', new Map([[first, v1], [third, v3]])],
    ['11', new Map([[second, v2]])],
  ]);

  const prepared = prepareGroupingPlan(sources, videosBySource);
  assert.deepEqual(prepared.groups[0].items.map((i) => i.bvid), [first, second, third]);

  // Interleaved batch mode: 10(301) -> 11(302) -> 10(303)
  const batchRes = await applyGroupingPlan(prepared, { mid: '5', privacy: 1, strictOrder: false });
  assert.equal(batchRes.copied, 3);
  assert.deepEqual(writes, [
    { src: '10', resources: '301:2' },
    { src: '11', resources: '302:2' },
    { src: '10', resources: '303:2' },
  ]);

  // Strict single-item mode (with 0ms delay in test)
  target.clear();
  writes.length = 0;
  const sameSourcePrepared = prepareGroupingPlan(
    [{ sourceFid: '10', groups: [{ name: '合集', bvids: [third, first] }] }],
    new Map([['10', new Map([[first, v1], [third, v3]])]]),
  );
  const strictRes = await applyGroupingPlan(sameSourcePrepared, {
    mid: '5',
    privacy: 1,
    strictOrder: true,
    strictDelayMs: 0,
  });
  assert.equal(strictRes.copied, 2);
  assert.deepEqual(writes, [
    { src: '10', resources: '301:2' },
    { src: '10', resources: '303:2' },
  ]);
});

test('分区详情遇到 HTTP 412 立即熔断且不会把失败视频误分进未知分区', async (t) => {
  globalThis.document = { cookie: 'bili_jct=test' };
  globalThis.location = { pathname: '/5/favlist', href: 'https://space.bilibili.com/5/favlist' };
  let viewCalls = 0;
  const createdFolders = [];
  setRequestImplementation(({ url, data, onload }) => {
    if (url.includes('/web-interface/view')) {
      viewCalls++;
      if (viewCalls === 1) {
        return onload({ status: 200, response: { code: 0, data: { tid: 25, tname: 'MMD·3D' } } });
      }
      return onload({ status: 412, response: { code: -412, message: 'request was banned' } });
    }
    if (url.includes('list-all')) return onload({ status: 200, response: { code: 0, data: { list: [] } } });
    if (url.includes('folder/add')) {
      const title = new URLSearchParams(data).get('title');
      createdFolders.push(title);
      return onload({ status: 200, response: { code: 0, data: { id: 500 + createdFolders.length, title } } });
    }
    if (url.includes('/ids?')) return onload({ status: 200, response: { code: 0, data: [] } });
    if (url.includes('/copy')) return onload({ status: 200, response: { code: 0, data: null } });
    return onload({ status: 200, response: { code: 0, data: null } });
  });
  t.after(() => {
    setRequestImplementation(null);
    delete globalThis.document;
    delete globalThis.location;
  });

  const list = [
    { id: 8001, bvid: first, title: '视频1' },
    { id: 8002, bvid: second, title: '视频2' },
    { id: 8003, bvid: 'BV1xx411c7mD', title: '视频3' },
  ];
  const enriched = await enrichVideoDetails(list, { concurrency: 1, delayRange: [0, 0] });
  assert.equal(enriched.rateLimited, true);
  assert.equal(enriched.fetched, 1);
  assert.equal(enriched.failed, 2);
  // 遇到 412 后第 3 条不再继续发请求
  assert.equal(viewCalls, 2);
  assert.equal(list[0].classTname, '动画');
  assert.equal(list[1]._detailFailed, true);
  assert.equal(list[2]._detailFailed, true);

  const cls = await runZoneClassification({
    videos: list,
    sourceFid: '10',
    mode: 'copy',
    skipFailedDetails: true,
  });
  assert.equal(cls.succeeded, 1);
  assert.equal(cls.skipped, 2);
  assert.deepEqual(createdFolders, ['动画']);
});

test('官方分区批量反查零 view 请求补全主分区，列表装饰自动回填缓存且子分区可按需升级', async (t) => {
  videoDetailCache.clear();
  favFixCache.clear();
  let partitionCalls = 0;
  let viewCalls = 0;
  const tidCalls = [];
  setRequestImplementation(({ url, onload }) => {
    const reply = (data) => onload({ status: 200, response: { code: 0, data } });
    if (url.includes('/fav/resource/partition')) {
      partitionCalls++;
      return reply([
        { tid: 0, name: '全部分区', count: 3 },
        { tid: 1, name: '动画', count: 2 },
        { tid: 3, name: '音乐', count: 1 },
        { tid: 4, name: '游戏', count: 0 },
      ]);
    }
    if (url.includes('/fav/resource/list')) {
      const tid = Number(new URL(url).searchParams.get('tid'));
      tidCalls.push(tid);
      if (tid === 1) return reply({ medias: [{ id: 9101 }, { id: 9102 }], has_more: false });
      if (tid === 3) return reply({ medias: [{ id: 9103 }], has_more: false });
      return reply({ medias: [], has_more: false });
    }
    if (url.includes('/web-interface/view')) {
      viewCalls++;
      const aid = Number(new URL(url).searchParams.get('aid'));
      if (aid === 9101) return reply({ tid: 25, tname: 'MMD·3D' });
      return reply({ tid: 28, tname: '原创音乐' });
    }
    return reply(null);
  });
  t.after(() => {
    setRequestImplementation(null);
    videoDetailCache.clear();
    favFixCache.clear();
  });

  const rawList = [
    { id: 9101, bvid: first, title: '动画视频A' },
    { id: 9102, bvid: second, title: '动画视频B' },
    { id: 9103, bvid: 'BV1xx411c7mD', title: '音乐视频C' },
  ];

  const fastRes = await enrichZonesByPartitions(rawList, { mediaId: '500', upMid: '10086', delayRange: [0, 0] });
  assert.equal(fastRes.usedPartitions, true);
  assert.equal(fastRes.matched, 3);
  assert.equal(fastRes.remaining, 0);
  assert.equal(partitionCalls, 1);
  assert.equal(viewCalls, 0);
  assert.deepEqual(tidCalls, [1, 3]);
  assert.deepEqual(rawList.map((v) => v.classTname), ['动画', '动画', '音乐']);

  // 重新渲染不含 tname/tid 的原始列表时，decorateFavVideos 零请求回填 videoDetailCache 和 favFixCache
  favFixCache.set('9104', { archive: 'bp', title: '已修复科技视频', tid: 188 });
  const freshRaw = [
    { id: 9101, bvid: first, title: '动画视频A' },
    { id: 9103, bvid: 'BV1xx411c7mD', title: '音乐视频C' },
    { id: 9104, title: '已失效视频', attr: 9 },
  ];
  const decorated = decorateFavVideos(freshRaw, { folderId: '500', folderTitle: '测试夹' });
  assert.deepEqual(decorated.map((v) => v.classTname), ['动画', '音乐', '科技']);

  // 精细子分区模式对 isMainOnly 缓存按需升级，且遵守 maxFetch 上限
  const subTargets = decorated.slice(0, 2);
  const subRes = await enrichVideoDetails(subTargets, {
    concurrency: 1,
    useMainZone: false,
    maxFetch: 1,
    delayRange: [0, 0],
  });
  assert.equal(viewCalls, 1);
  assert.equal(subRes.fetched, 1);
  assert.equal(subRes.limitReached, true);
  assert.equal(subRes.skippedLimit, 1);
  assert.equal(subTargets[0].classTname, 'MMD·3D');
});
