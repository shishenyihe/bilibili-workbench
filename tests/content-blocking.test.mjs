import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileBlockRules, parseBlockRuleImport, mergeBlockRuleImport, matchBlockedContent,
} from '../src/modules/content-block-rules.js';
import { getContentBlockPage, parseBlockMetric } from '../src/modules/content-block.js';

test('legacy import reports ignored keys, duplicates and invalid values', () => {
  const plan = parseBlockRuleImport(JSON.stringify({
    precise_uid: [123, '123', '123x'], titleCanonical: ['[', '^猫'], custom: ['x'],
    videoTag_preciseCombination: [['猫', '狗'], ['狗', '猫']],
  }));
  assert.deepEqual(plan.rules.precise_uid, ['123']);
  assert.deepEqual(plan.rules.titleCanonical, ['^猫']);
  assert.equal(plan.duplicates, 2);
  assert.equal(plan.invalid, 2);
  assert.deepEqual(plan.ignored, ['custom']);
});

test('import preserves unrelated rules and replaces only included types in overwrite mode', () => {
  const saved = { title: ['旧'], name: ['用户'] };
  const imported = { title: ['新'] };
  assert.deepEqual(mergeBlockRuleImport(saved, imported, false), { title: ['旧', '新'], name: ['用户'] });
  assert.deepEqual(mergeBlockRuleImport(saved, imported, true), { title: ['新'], name: ['用户'] });
});

test('whitelists precede keyword, UID, tag and range checks', () => {
  const rules = compileBlockRules({
    title: ['广告'], precise_uid: ['123'], precise_uid_white: ['123'],
    videoTag_preciseCombination: [['猫', '狗']], videoTag_combination_white: [['公益', '猫']],
  });
  const content = { kind: 'video', title: '广告', tags: ['猫', '狗'], plays: 9 };
  assert.equal(matchBlockedContent({ ...content, uid: '123' }, rules, { minPlays: 10 }), null);
  assert.equal(matchBlockedContent({ ...content, tags: ['猫', '公益'] }, rules), null);
  assert.equal(matchBlockedContent(content, rules).key, 'title');
  assert.equal(matchBlockedContent({ ...content, title: '' }, rules).key, 'videoTag_preciseCombination');
  assert.equal(matchBlockedContent({ kind: 'video', plays: 9 }, rules, { minPlays: 10 }).key, 'minPlays');
  assert.equal(matchBlockedContent({ kind: 'video', plays: 10 }, rules, { minPlays: 10 }), null);
  assert.equal(matchBlockedContent({ kind: 'video' }, rules, { minPlays: 10 }), null);
});

test('comment and danmaku matching stay scoped to their own content', () => {
  const rules = compileBlockRules({ commentOn: ['广告'], videoBarrageCanonical: ['^刷屏'], liveBarrage: ['直播'] });
  assert.equal(matchBlockedContent({ kind: 'video', text: '广告' }, rules), null);
  assert.equal(matchBlockedContent({ kind: 'comment', text: '这是广告' }, rules).key, 'commentOn');
  assert.equal(matchBlockedContent({ kind: 'videoBarrage', text: ' 刷屏 1' }, rules).key, 'videoBarrageCanonical');
  assert.equal(matchBlockedContent({ kind: 'liveBarrage', text: '刷屏 1' }, rules), null);
});

test('classifies page routes and parses displayed statistics without treating absent values as zero', () => {
  assert.equal(getContentBlockPage('https://www.bilibili.com/'), 'home');
  assert.equal(getContentBlockPage('https://search.bilibili.com/all'), 'search');
  assert.equal(getContentBlockPage('https://www.bilibili.com/en/video/BVabc'), 'video');
  assert.equal(getContentBlockPage('https://space.bilibili.com/42/dynamic'), 'space');
  assert.equal(getContentBlockPage('https://message.bilibili.com/pages/nav/header_sync'), null);
  assert.equal(parseBlockMetric('1.2万'), 12000);
  assert.equal(parseBlockMetric('01:05:03', true), 3903);
  assert.equal(parseBlockMetric(''), undefined);
});

test('API filtering preserves pagination and recursively keeps whitelisted replies', async () => {
  const { filterContentBlockResponse, getBlockResponseRoute } = await import('../src/modules/content-block-response.js');
  const href = 'https://api.bilibili.com/x/v2/reply/wbi/main?oid=123';
  assert.equal(getBlockResponseRoute(href, 'video'), 'comment');
  assert.equal(getBlockResponseRoute(href, 'home'), null);
  assert.equal(getBlockResponseRoute(href.replace('api.bilibili.com', 'api.bilibili.com.example.org'), 'video'), null);
  assert.equal(getBlockResponseRoute('https://api.bilibili.com/x/player/playurl?bvid=abc', 'video'), null);
  const reply = (mid, text, replies = []) => ({ member: { mid }, content: { message: text }, replies });
  const good = reply(1, '广告');
  const bad = reply(2, '广告');
  const payload = { code: 0, data: { cursor: { is_end: false }, replies: [reply(3, '内容', [good, bad]), bad] } };
  const rules = compileBlockRules({ commentOn: ['广告'], precise_uid_white: ['1'] });
  const filtered = filterContentBlockResponse(payload, 'comment', item => matchBlockedContent(item, rules));
  assert.deepEqual(filtered.data.replies, [reply(3, '内容', [good])]);
  assert.deepEqual(filtered.data.cursor, payload.data.cursor);
  assert.equal(payload.data.replies.length, 2);
  assert.equal(filterContentBlockResponse(payload, 'comment', () => false), null);
});

test('API filtering uses video tags, publication date and complete rate data', async () => {
  const { filterContentBlockResponse, getBlockResponseRoute } = await import('../src/modules/content-block-response.js');
  assert.equal(getBlockResponseRoute('https://api.bilibili.com/x/web-interface/wbi/search/type?search_type=video', 'search'), 'searchVideo');
  assert.equal(getBlockResponseRoute('https://api.live.bilibili.com/xlive/web-interface/v1/second/getList?area_id=1', 'live'), 'live');
  const missing = { title: '数据不完整', stat: { view: 100 } };
  const tagged = { title: '广告', tag: '猫,推广' };
  const dated = { title: '旧视频', pubdate: 100 };
  const lowRate = { title: '低点赞', stat: { view: 100, like: 1 } };
  const payload = { code: 0, data: { result: [missing, tagged, dated, lowRate], page: 4 } };
  const rules = compileBlockRules({ videoTag_preciseCombination: [['猫', '推广']] });
  const limits = { blockPublishedFrom: 90000, blockPublishedUntil: 110000, minLikeRate: 2 };
  const filtered = filterContentBlockResponse(payload, 'searchVideo', item => matchBlockedContent(item, rules, limits));
  assert.deepEqual(filtered.data.result, [missing]);
  assert.equal(filtered.data.page, 4);
});
