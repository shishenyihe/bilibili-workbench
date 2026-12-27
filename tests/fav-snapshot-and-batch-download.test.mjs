import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLocalSnapshotsToVideos, favSnapshotStore } from '../src/modules/fav-snapshot.js';
import { batchDownloadQueue, downloadHistoryStore } from '../src/modules/batch-download.js';

test('收藏本地快照支持保存、读取及失效视频元信息回填', async (t) => {
  await favSnapshotStore.clear();
  t.after(async () => {
    await favSnapshotStore.clear();
  });

  const saved = await favSnapshotStore.saveValidVideos([
    {
      bvid: 'BV1xx411c7mD',
      id: 170001,
      title: '经典测试视频',
      cover: 'cover-a.jpg',
      upper: { name: '测试UP', mid: 1001 },
      duration: 125,
    },
    {
      bvid: 'BV1invalid000',
      id: 170002,
      title: '已失效视频',
      _isInvalid: true,
    },
  ]);
  assert.equal(saved, 1);
  assert.equal(await favSnapshotStore.count(), 1);

  const snapshotMap = await favSnapshotStore.getAllMap();
  const list = [
    { bvid: 'BV1xx411c7mD', id: 170001, _avid: '170001', title: '已失效视频', _displayTitle: '已失效视频', _isInvalid: true },
    { bvid: 'BV1normal123', id: 170003, _avid: '170003', title: '正常视频', _displayTitle: '正常视频', _isInvalid: false },
  ];
  const merged = applyLocalSnapshotsToVideos(list, snapshotMap);
  assert.equal(merged[0]._displayTitle, '经典测试视频');
  assert.equal(merged[0]._displayAuthor, '测试UP');
  assert.equal(merged[0]._fromSnapshot, true);
  assert.equal(merged[1]._fromSnapshot, undefined);
});

test('批量下载队列支持去重入队、勾选与清空，下载历史支持记录与清空', (t) => {
  batchDownloadQueue.clearQueue();
  downloadHistoryStore.clear();
  t.after(() => {
    batchDownloadQueue.clearQueue();
    downloadHistoryStore.clear();
  });

  const added = batchDownloadQueue.addItems([
    { bvid: 'BV1aa1111111', title: '视频 A', author: 'UP A' },
    { bvid: 'BV1bb2222222', title: '视频 B', author: 'UP B' },
    { bvid: 'BV1aa1111111', title: '重复视频 A', author: 'UP A' },
  ]);
  assert.equal(added, 2);

  let snap = batchDownloadQueue.getSnapshot();
  assert.equal(snap.counts.total, 2);
  assert.equal(snap.counts.selected, 2);

  batchDownloadQueue.setSelected('BV1aa1111111', false);
  snap = batchDownloadQueue.getSnapshot();
  assert.equal(snap.counts.selected, 1);

  downloadHistoryStore.add({ id: 'BV1aa1111111', title: '视频 A', author: 'UP A' });
  const hist = downloadHistoryStore.getAll();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].id, 'BV1aa1111111');

  downloadHistoryStore.clear();
  assert.equal(downloadHistoryStore.getAll().length, 0);
});
