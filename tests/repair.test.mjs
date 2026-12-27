import test from 'node:test';
import assert from 'node:assert/strict';
import { batchDownloadQueue as q } from '../src/modules/batch-download.js';
import { resolveDefaultTabForRoute } from '../src/ui/shell.js';

test('活动和多语言视频页直达下载',()=>{
 for(const path of ['/festival/foo','/zh-Hans/video/BV1234567890','/en/list/123']) assert.equal(resolveDefaultTabForRoute(path),'download');
});
test('清队列保留去重但不污染当前统计，重新入队选中已存在项',()=>{
 q.clearQueue();q.downloadedIds.add('av2');
 q.addItems([{id:1}]);
 assert.equal(q.getSnapshot().counts.downloaded,0);
 q.setSelected('av1',false);
 q.addItems([{id:1},{id:2}]);
 assert.equal(q.getSnapshot().counts.selected,2);
 assert.equal(q.getSnapshot().counts.pending,1);
 q.clearQueue();
 assert.equal(q.getSnapshot().counts.downloaded,0);
});

import { BSM_STYLES } from '../src/ui/styles.js';
test('工作台不能遮挡抽屉、确认对话框与反馈消息', () => {
  const layers = ['backdrop','drawer-overlay','modal-overlay','toast-stack'].map(name => {
    const css = BSM_STYLES.split('.bsm-' + name + ' {').find(rule => rule.split('}')[0].includes('z-index:'));
    return Number(css.split('}')[0].match(/z-index:\s*(\d+)/)[1]);
  });
  assert.ok(layers.every((value, i) => !i || value > layers[i - 1]), layers.join(' < '));
});

import { undoUnfollowRecord } from '../src/modules/follow-quick-unfollow.js';
import { unfollowHistoryStore } from '../src/core/storage.js';
test('新取关记录保留原账号，换号后中止撤回', async () => {
  const [record] = unfollowHistoryStore.add({mid:'12', ownerMid:'321'});
  assert.equal(record.ownerMid,'321');
  let sent = false;
  await assert.rejects(undoUnfollowRecord(record, {
    getOwner: async () => '654',
    modifyRelation: async () => { sent = true; }
  }), /账号/);
  assert.equal(sent,false);
});
