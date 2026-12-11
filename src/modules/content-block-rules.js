import { gmStore } from '../core/storage.js';

// Rule names in the import format follow 哔哩哔哩屏蔽增强器 2.21 by byhgz.
const BLOCK_CONTENT_SETTINGS_KEY = 'bsm:content-block';
const BLOCK_RULE_LIMIT = 10000;
const BLOCK_RULE_VALUE_LIMIT = 300;

export const BLOCK_RULE_TYPES = [
  ['precise_uid_white', '用户 UID 白名单', 'uid', 'id', true],
  ['videoTag_combination_white', '视频标签组合白名单', 'tags', 'combination', true],
  ['precise_uid', '用户 UID', 'uid', 'id'],
  ['precise_name', '用户名（精确）', 'name', 'exact'],
  ['name', '用户名（关键词）', 'name', 'keyword'],
  ['nameCanonical', '用户名（正则）', 'name', 'regex'],
  ['precise_video_bv', '视频 BV 号', 'bv', 'bv'],
  ['title', '视频标题（关键词）', 'title', 'keyword'],
  ['titleCanonical', '视频标题（正则）', 'title', 'regex'],
  ['precise_videoTag', '视频标签（精确）', 'tags', 'exact'],
  ['videoTag', '视频标签（关键词）', 'tags', 'keyword'],
  ['videoTagCanonical', '视频标签（正则）', 'tags', 'regex'],
  ['videoTag_preciseCombination', '视频标签组合', 'tags', 'combination'],
  ['videoDesc', '视频简介（关键词）', 'description', 'keyword'],
  ['videoDescCanonical', '视频简介（正则）', 'description', 'regex'],
  ['commentOn', '评论内容（关键词）', 'comment', 'keyword'],
  ['commentOnCanonical', '评论内容（正则）', 'comment', 'regex'],
  ['dynamic', '动态正文（关键词）', 'dynamic', 'keyword'],
  ['dynamicCanonical', '动态正文（正则）', 'dynamic', 'regex'],
  ['dynamic_video', '动态视频标题（关键词）', 'dynamicVideo', 'keyword'],
  ['dynamic_videoCanonical', '动态视频标题（正则）', 'dynamicVideo', 'regex'],
  ['precise_tag', '动态话题（精确）', 'topics', 'exact'],
  ['tag', '动态话题（关键词）', 'topics', 'keyword'],
  ['tagCanonical', '动态话题（正则）', 'topics', 'regex'],
  ['liveTitle', '直播标题（关键词）', 'liveTitle', 'keyword'],
  ['liveTitleCanonical', '直播标题（正则）', 'liveTitle', 'regex'],
  ['precise_live_uid', '直播主播 UID', 'liveUid', 'id'],
  ['precise_liveRoomId', '直播间号', 'room', 'id'],
  ['precise_partition', '直播分区', 'partition', 'exact'],
  ['liveBarrage', '直播弹幕（关键词）', 'liveBarrage', 'keyword'],
  ['liveBarrageCanonical', '直播弹幕（正则）', 'liveBarrage', 'regex'],
  ['videoBarrage', '视频弹幕（关键词）', 'videoBarrage', 'keyword'],
  ['videoBarrageCanonical', '视频弹幕（正则）', 'videoBarrage', 'regex'],
  ['hotSearchKey', '热搜（关键词）', 'hotSearch', 'keyword'],
  ['hotSearchKeyCanonical', '热搜（正则）', 'hotSearch', 'regex'],
  ['signature', '用户签名（关键词）', 'signature', 'keyword'],
  ['signatureCanonical', '用户签名（正则）', 'signature', 'regex'],
  ['precise_fanCard', '粉丝牌名', 'fanCard', 'exact'],
  ['precise_avatarPendantName', '头像挂件名（精确）', 'pendant', 'exact'],
  ['avatarPendantName', '头像挂件名（关键词）', 'pendant', 'keyword'],
  ['argue_msg', '争议提示（关键词）', 'warning', 'keyword'],
  ['argue_msg_precise', '争议提示（精确）', 'warning', 'exact'],
  ['precise_decoration_id', '装扮 ID', 'decoration', 'id'],
  ['precise_decoration_collection_id', '装扮收藏集 ID', 'decorationCollection', 'id'],
].map(([key, label, field, mode, allow = false]) => ({ key, label, field, mode, allow }));

const blockRuleTypes = new Map(BLOCK_RULE_TYPES.map(type => [type.key, type]));

export const BLOCK_METRICS = [
  { key: 'duration', label: '视频时长（秒）', min: 'minDuration', max: 'maxDuration' },
  { key: 'plays', label: '播放量', min: 'minPlays', max: 'maxPlays' },
  { key: 'danmaku', label: '弹幕量', min: 'minDanmaku', max: 'maxDanmaku' },
  { key: 'level', label: '评论用户等级', min: 'minLevel', max: 'maxLevel' },
  { key: 'fanLevel', label: '粉丝牌等级', min: 'minFanLevel', max: 'maxFanLevel' },
  { key: 'commentLength', label: '评论字数', min: 'minCommentLength', max: 'maxCommentLength' },
  { key: 'likeRate', label: '点赞率（%）', min: 'minLikeRate', max: 'maxLikeRate', step: 0.01 },
  { key: 'interactionRate', label: '互动率（%）', min: 'minInteractionRate', max: 'maxInteractionRate', step: 0.01 },
];

export const BLOCK_PAGES = {
  home: '首页', search: '搜索', video: '视频与番剧', popular: '热门与排行榜',
  space: '个人空间', dynamic: '动态', live: '直播', article: '专栏与帖子', message: '消息', history: '历史记录',
};

const blockPageDefaults = Object.fromEntries(Object.keys(BLOCK_PAGES).map(key => [key, true]));
const contentBlockEvents = new EventTarget();
let contentBlockPaused = false;
const contentBlockLog = [];

function readBlockText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeBlockRule(type, value) {
  if (type.mode === 'combination') {
    if (!Array.isArray(value) || value.length > 25) return null;
    const tags = value.map(readBlockText);
    if (tags.some(tag => !tag || tag.length > BLOCK_RULE_VALUE_LIMIT)) return null;
    const unique = [...new Set(tags)].sort();
    return unique.length > 1 ? unique : null;
  }
  if (type.mode === 'id' && Number.isSafeInteger(value)) value = String(value);
  const text = readBlockText(value);
  if (!text || text.length > BLOCK_RULE_VALUE_LIMIT) return null;
  if (type.mode === 'id') return /^[1-9]\d{0,19}$/.test(text) ? text : null;
  if (type.mode === 'bv') return /^bv[\da-z]{10}$/i.test(text) ? 'BV' + text.slice(2) : null;
  if (type.mode === 'regex') {
    try { new RegExp(text); } catch { return null; }
  }
  return text;
}

function blockRuleIdentity(type, value) {
  if (type.mode === 'keyword') return value.toLowerCase();
  return JSON.stringify(value);
}

export function parseBlockRuleImport(text) {
  if (text.length > 2 * 1024 * 1024) throw new Error('规则文件超过 2 MiB');
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('规则文件需要是 JSON 对象');
  const rules = {};
  const ignored = [];
  let invalid = 0;
  let duplicates = 0;
  let count = 0;
  for (const [key, values] of Object.entries(data)) {
    const type = blockRuleTypes.get(key);
    if (!type) {
      ignored.push(key);
      continue;
    }
    if (!Array.isArray(values)) {
      invalid++;
      continue;
    }
    const seen = new Set();
    for (const raw of values) {
      const value = normalizeBlockRule(type, raw);
      if (value === null) {
        invalid++;
        continue;
      }
      const id = blockRuleIdentity(type, value);
      if (seen.has(id)) {
        duplicates++;
        continue;
      }
      if (++count > BLOCK_RULE_LIMIT) throw new Error('规则数量超过 10,000 条');
      seen.add(id);
      (rules[key] ||= []).push(value);
    }
  }
  return { rules, ignored, invalid, duplicates, count };
}

export function mergeBlockRuleImport(saved, imported, replace) {
  const rules = { ...saved };
  for (const [key, values] of Object.entries(imported)) {
    const type = blockRuleTypes.get(key);
    const old = replace ? [] : saved[key] || [];
    const seen = new Set(old.map(value => blockRuleIdentity(type, value)));
    rules[key] = [...old];
    for (const value of values) {
      const id = blockRuleIdentity(type, value);
      if (seen.has(id)) continue;
      seen.add(id);
      rules[key].push(value);
    }
  }
  if (Object.values(rules).reduce((count, values) => count + values.length, 0) > BLOCK_RULE_LIMIT) {
    throw new Error('保存后的规则数量超过 10,000 条');
  }
  return rules;
}

export function compileBlockRules(rules) {
  return BLOCK_RULE_TYPES.flatMap(type => {
    const values = rules[type.key];
    if (!Array.isArray(values) || !values.length) return [];
    const compiled = values.flatMap(value => {
      try {
        return [{ value, query: type.mode === 'regex' ? new RegExp(value) : type.mode === 'keyword' ? value.toLowerCase() : value }];
      } catch {
        return [];
      }
    });
    const exact = ['id', 'bv', 'exact'].includes(type.mode)
      ? new Map(compiled.map(({ value }) => [value, { key: type.key, value }]))
      : null;
    return [{ ...type, compiled, exact }];
  });
}

export function matchBlockedContent(item, rules, limits = {}) {
  for (const rule of rules) {
    const raw = rule.field === 'title' && item.kind !== 'video' ? undefined
      : rule.field === 'comment' && item.kind === 'comment' ? item.text
      : rule.field === item.kind && ['dynamic', 'hotSearch', 'videoBarrage', 'liveBarrage'].includes(item.kind) ? item.text
      : item[rule.field];
    const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
    if (!values.length) continue;
    let match;
    if (rule.exact) {
      match = values.map(value => rule.exact.get(String(value))).find(Boolean);
    } else if (rule.mode === 'combination') {
      match = rule.compiled.find(({ query }) => query.every(tag => values.includes(tag)));
    } else if (rule.mode === 'regex') {
      const subjects = values.map(value => String(value).slice(0, 1000).replace(/\s/g, ''));
      match = rule.compiled.find(({ query }) => subjects.some(value => query.test(value)));
    } else {
      const subjects = values.map(value => String(value).toLowerCase());
      match = rule.compiled.find(({ query }) => subjects.some(value => value.includes(query)));
    }
    if (match) return rule.allow ? null : { key: rule.key, value: match.value };
  }
  if (item.kind === 'video' && Number.isFinite(item.publishedAt)
    && Number.isFinite(limits.blockPublishedFrom) && Number.isFinite(limits.blockPublishedUntil)
    && item.publishedAt >= limits.blockPublishedFrom && item.publishedAt < limits.blockPublishedUntil) {
    return { key: 'publishedAt', label: '投稿日期', value: new Date(item.publishedAt).toLocaleDateString() };
  }
  for (const metric of BLOCK_METRICS) {
    const value = item[metric.key];
    if (!Number.isFinite(value)) continue;
    for (const [key, compare] of [[metric.min, value < limits[metric.min]], [metric.max, value > limits[metric.max]]]) {
      if (Number.isFinite(limits[key]) && compare) return { key, value: limits[key], label: metric.label };
    }
  }
  return null;
}

export function readContentBlock() {
  const saved = gmStore.get(BLOCK_CONTENT_SETTINGS_KEY, {});
  return {
    enabled: saved.enabled !== false,
    shortcuts: saved.shortcuts === true,
    hideAds: saved.hideAds === true,
    hideHotSearch: saved.hideHotSearch === true,
    log: saved.log === true,
    responseFilter: saved.responseFilter === true,
    pages: { ...blockPageDefaults, ...saved.pages },
    rules: saved.rules || {},
    limits: saved.limits || {},
    replacements: Array.isArray(saved.replacements) ? saved.replacements : [],
  };
}

export function updateContentBlock(change) {
  const next = { ...readContentBlock(), ...change };
  gmStore.set(BLOCK_CONTENT_SETTINGS_KEY, next);
  contentBlockEvents.dispatchEvent(new Event('change'));
}

export function watchContentBlock(callback) {
  contentBlockEvents.addEventListener('change', callback);
  return () => contentBlockEvents.removeEventListener('change', callback);
}

export function startContentBlockStorageSync() {
  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(BLOCK_CONTENT_SETTINGS_KEY, (_key, _old, _value, remote) => {
      if (remote) contentBlockEvents.dispatchEvent(new Event('change'));
    });
  }
}

export function changeContentBlockRule(key, raw, remove = false) {
  const type = blockRuleTypes.get(key);
  const value = type && normalizeBlockRule(type, raw);
  if (value == null) throw new Error('规则内容无效');
  const { rules } = readContentBlock();
  const current = rules[key] || [];
  const id = blockRuleIdentity(type, value);
  const exists = current.some(rule => blockRuleIdentity(type, rule) === id);
  if (remove ? !exists : exists) return false;
  const next = remove
    ? { ...rules, [key]: current.filter(rule => blockRuleIdentity(type, rule) !== id) }
    : mergeBlockRuleImport(rules, { [key]: [value] }, false);
  updateContentBlock({ rules: next });
  return true;
}

export function isContentBlockPaused() {
  return contentBlockPaused;
}

export function toggleContentBlockPause() {
  contentBlockPaused = !contentBlockPaused;
  contentBlockEvents.dispatchEvent(new Event('change'));
}

export function logContentBlock(item, reason) {
  const label = blockRuleTypes.get(reason.key)?.label || reason.label || reason.key;
  const subject = String(item.title || item.liveTitle || item.text || item.name || item.bv || '').slice(0, 200);
  contentBlockLog.unshift({ time: Date.now(), label, subject, reason: reason.value });
  if (contentBlockLog.length > 100) contentBlockLog.pop();
}

export function getContentBlockLog() {
  return [...contentBlockLog];
}

export function clearContentBlockLog() {
  contentBlockLog.length = 0;
}
