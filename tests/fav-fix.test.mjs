import assert from 'node:assert/strict';
import test from 'node:test';
import { clearStaleNativeHiddenCards, mergeHiddenVideos } from '../src/modules/fav-fix.js';

function createMockHiddenCard(fid, pn, paged = false) {
  let removed = false;
  return {
    dataset: { bsmFid: String(fid), bsmPn: String(pn) },
    paged,
    get removed() {
      return removed;
    },
    remove() {
      removed = true;
    },
  };
}

test('切换收藏夹或翻页时，自动清除不属于当前 (fid, page) 的隐藏视频卡片', () => {
  const oldFolderCard = createMockHiddenCard('1001', 1);
  const oldPageCard = createMockHiddenCard('2002', 1);
  const currentCard = createMockHiddenCard('2002', 2);
  const cards = [oldFolderCard, oldPageCard, currentCard];

  const mockRoot = {
    querySelectorAll(selector) {
      assert.equal(selector, '.bsm-native-hidden-card:not([data-bsm-paged="1"])');
      return cards.filter((c) => !c.paged && !c.removed);
    },
  };

  const removedCount = clearStaleNativeHiddenCards(mockRoot, '2002', 2);
  assert.equal(removedCount, 2);
  assert.equal(oldFolderCard.removed, true);
  assert.equal(oldPageCard.removed, true);
  assert.equal(currentCard.removed, false);
});

test('mergeHiddenVideos 正确识别并合并仅私有接口返回的被 UP 隐藏视频', () => {
  const pub = [{ id: 1, bvid: 'BV17x411w7KC', rights: { autoplay: 1 } }];
  const pri = [
    { id: 1, bvid: 'BV17x411w7KC', rights: { autoplay: 1 } },
    { id: 2, bvid: 'BV1Q541167Qg', title: '互动视频', rights: { autoplay: 0 } },
  ];
  const merged = mergeHiddenVideos(pub, pri);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]._isHidden, false);
  assert.equal(merged[1]._isHidden, true);
});
