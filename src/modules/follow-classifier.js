import { chunkArray, escapeCSV, formatDate, randomSleep } from '../core/utils.js';
import { settingsStore, UP_EXTENDED_CACHE_TTL, upExtendedCache } from '../core/storage.js';
import { biliGet, isRateLimitError, retryOperation, runWithConcurrency, waitDelaySeconds } from '../core/http.js';
import { getWbiSignedQuery } from '../core/wbi.js';
import {
  copyUsersToFollowGroups,
  createFollowGroup,
  fetchFollowGroups,
  hasCustomGroup,
  isInvalidAccount,
  isMutualFollow,
  isSpecialFollow,
  isWhisperFollow,
  moveUsersToFollowGroups,
} from './follow.js';

export const FOLLOW_GROUP_NAME_MAX_LEN = 16;

export const INACTIVITY_BUCKETS = [
  { key: 'over_2y', label: '超过 2 年无动作', minDays: 730 },
  { key: 'over_1y', label: '1~2 年无动作', minDays: 365 },
  { key: 'over_6m', label: '6 个月~1 年无动作', minDays: 180 },
  { key: 'over_3m', label: '3~6 个月无动作', minDays: 90 },
  { key: 'over_1m', label: '1~3 个月无动作', minDays: 30 },
  { key: 'active_1m', label: '1 个月内有动作', minDays: 0 },
  { key: 'no_activity', label: '从未发过视频/动态', minDays: Infinity },
  { key: 'unscanned', label: '未扫描', minDays: -1 },
];

const INACTIVITY_BUCKET_LABEL_MAP = new Map(INACTIVITY_BUCKETS.map((b) => [b.key, b.label]));

export function classifyInactivityBucket(ext, nowMs = Date.now()) {
  if (!ext || typeof ext !== 'object') {
    return { bucket: 'unscanned', label: INACTIVITY_BUCKET_LABEL_MAP.get('unscanned'), latestActivityTs: 0, inactiveDays: null };
  }
  const latestVideoTs = Number(ext.latestVideoTs || 0) || 0;
  const latestDynamicTs = Number(ext.latestDynamicTs || 0) || 0;
  const latestActivityTs = Math.max(Number(ext.latestActivityTs || 0) || 0, latestVideoTs, latestDynamicTs);

  if (latestActivityTs <= 0) {
    if (!ext.activityChecked) {
      return { bucket: 'unscanned', label: INACTIVITY_BUCKET_LABEL_MAP.get('unscanned'), latestActivityTs: 0, inactiveDays: null };
    }
    return { bucket: 'no_activity', label: INACTIVITY_BUCKET_LABEL_MAP.get('no_activity'), latestActivityTs: 0, inactiveDays: null };
  }

  const diffSec = Math.max(0, Math.floor(nowMs / 1000) - latestActivityTs);
  const inactiveDays = Math.floor(diffSec / 86400);
  let bucket = 'active_1m';
  if (inactiveDays >= 730) bucket = 'over_2y';
  else if (inactiveDays >= 365) bucket = 'over_1y';
  else if (inactiveDays >= 180) bucket = 'over_6m';
  else if (inactiveDays >= 90) bucket = 'over_3m';
  else if (inactiveDays >= 30) bucket = 'over_1m';

  return {
    bucket,
    label: INACTIVITY_BUCKET_LABEL_MAP.get(bucket),
    latestActivityTs,
    inactiveDays,
  };
}

export function matchesInactivityFilter(ext, filterKey = 'all', nowMs = Date.now()) {
  const key = String(filterKey || 'all');
  if (!key || key === 'all') return true;
  const info = classifyInactivityBucket(ext, nowMs);
  switch (key) {
    case 'gte_2y':
      return info.bucket === 'over_2y';
    case 'gte_1y':
      return info.bucket === 'over_2y' || info.bucket === 'over_1y';
    case 'gte_6m':
      return info.bucket === 'over_2y' || info.bucket === 'over_1y' || info.bucket === 'over_6m';
    case 'gte_3m':
      return info.bucket === 'over_2y' || info.bucket === 'over_1y' || info.bucket === 'over_6m' || info.bucket === 'over_3m';
    case 'gte_1m':
      return (
        info.bucket === 'over_2y' ||
        info.bucket === 'over_1y' ||
        info.bucket === 'over_6m' ||
        info.bucket === 'over_3m' ||
        info.bucket === 'over_1m'
      );
    default:
      return info.bucket === key;
  }
}

export function summarizeInactivityBuckets(followings = [], extendedMap = new Map(), nowMs = Date.now()) {
  const buckets = {};
  for (const def of INACTIVITY_BUCKETS) {
    buckets[def.key] = { key: def.key, label: def.label, count: 0, uids: [] };
  }
  for (const user of followings) {
    const uid = String(user?.mid || '').trim();
    if (!uid) continue;
    const ext = extendedMap instanceof Map ? extendedMap.get(uid) : extendedMap?.[uid];
    const { bucket } = classifyInactivityBucket(ext, nowMs);
    const slot = buckets[bucket] || buckets.unscanned;
    slot.uids.push(uid);
    slot.count++;
  }
  return buckets;
}

function getFollowRelationLabels(user) {
  const labels = [];
  if (isMutualFollow(user)) labels.push('互关');
  if (isSpecialFollow(user)) labels.push('特别关注');
  if (isWhisperFollow(user)) labels.push('悄悄关注');
  if (isInvalidAccount(user)) labels.push('已注销');
  return labels;
}

function getFollowGroupNames(user, tagMap = {}) {
  if (!Array.isArray(user?.tag) || !user.tag.length) return [];
  return user.tag
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0)
    .map((id) => tagMap[String(id)]?.name || String(id));
}

export function filterFollowingsByScope(followings = [], scope = 'all') {
  const s = String(scope || 'all');
  if (s === 'all') return [...followings];
  if (s === 'ungrouped') return followings.filter((u) => !hasCustomGroup(u));
  if (s === 'grouped') return followings.filter((u) => hasCustomGroup(u));
  if (s === 'special') return followings.filter((u) => isSpecialFollow(u));
  if (s === 'whisper') return followings.filter((u) => isWhisperFollow(u));
  const targetTag = Number(s);
  if (Number.isFinite(targetTag)) {
    return followings.filter((u) => Array.isArray(u?.tag) && u.tag.map(Number).includes(targetTag));
  }
  return [...followings];
}

async function fetchUpExportSummary(uid, { includeDynamic = false } = {}) {
  const id = String(uid);
  const query = await getWbiSignedQuery({ mid: id, ps: 1, pn: 1 });
  const arcRes = await biliGet(`https://api.bilibili.com/x/space/wbi/arc/search?${query}`, { timeout: 8000 });
  const arcCode = Number(arcRes?.code);
  if (arcCode === -412 || arcCode === -352 || arcCode === -509 || arcCode === -799) {
    const err = new Error(`触发 B 站接口限流 (code=${arcCode})`);
    err.rateLimited = true;
    throw err;
  }
  if (arcCode !== 0 || !arcRes?.data) {
    throw new Error(arcRes?.message || `读取 UP 主 ${id} 投稿信息失败 (code=${arcCode})`);
  }

  const latest = arcRes.data?.list?.vlist?.[0];
  const latestVideoTitle = String(latest?.title || '').trim();
  const latestVideoTs = Number(latest?.created || 0) || 0;
  const tlist = arcRes.data?.list?.tlist || {};
  const videoCategories = Object.values(tlist)
    .map((t) => ({ name: String(t?.name || '').trim(), count: Number(t?.count || 0) }))
    .filter((t) => t.name)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  const archiveCount = Number(arcRes.data?.page?.count || 0) || 0;

  let latestDynamicTs = 0;
  let latestDynamicText = '';
  if (includeDynamic) {
    const dynRes = await biliGet(
      `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?offset=&host_mid=${encodeURIComponent(id)}`,
      { timeout: 8000 },
    );
    const dynCode = Number(dynRes?.code);
    if (dynCode === -412 || dynCode === -352 || dynCode === -509 || dynCode === -799) {
      const err = new Error(`触发 B 站动态接口限流 (code=${dynCode})`);
      err.rateLimited = true;
      throw err;
    }
    if (dynCode === 0) {
      const items = Array.isArray(dynRes?.data?.items) ? dynRes.data.items : [];
      for (const item of items) {
        const ts = Number(item?.modules?.module_author?.pub_ts || 0) || 0;
        if (ts > latestDynamicTs) {
          latestDynamicTs = ts;
          const desc =
            item?.modules?.module_dynamic?.desc?.text ||
            item?.modules?.module_dynamic?.major?.archive?.title ||
            item?.modules?.module_dynamic?.major?.opus?.title ||
            item?.modules?.module_dynamic?.major?.opus?.summary?.text ||
            '';
          latestDynamicText = String(desc || '').trim().slice(0, 80);
        }
      }
    }
  }

  const latestActivityTs = Math.max(latestVideoTs, latestDynamicTs);
  return {
    uid: id,
    archiveCount,
    latestVideoTitle,
    latestVideoTs,
    latestDynamicTs,
    latestDynamicText,
    latestActivityTs,
    activityChecked: true,
    videoCategories,
    savedAt: Date.now(),
  };
}

export async function enrichFollowingsForExport(
  followings = [],
  {
    concurrency = 1,
    delayRange = [800, 1500],
    maxFetch = Infinity,
    maxConsecutiveFailures = 3,
    includeDynamic = false,
    requireActivity = false,
    controller = null,
    onProgress = null,
  } = {},
) {
  const extendedMap = new Map();
  const now = Date.now();
  const total = followings.length;
  const [minDelay, maxDelay] = Array.isArray(delayRange) ? delayRange : [800, 1500];
  const fetchCap = Number.isFinite(Number(maxFetch)) && Number(maxFetch) > 0 ? Number(maxFetch) : Infinity;
  const failureCap = Math.max(1, Number(maxConsecutiveFailures) || 3);

  let done = 0;
  let fetched = 0;
  let cached = 0;
  let failed = 0;
  let skippedByLimit = 0;
  let consecutiveFailures = 0;
  let rateLimited = false;
  let stopReason = ''; // '' | 'rate_limit' | 'consecutive_failures' | 'limit_reached'

  await runWithConcurrency(
    followings,
    Math.max(1, Number(concurrency) || 1),
    async (user) => {
      const uid = String(user?.mid || '').trim();
      if (!uid || isInvalidAccount(user)) {
        done++;
        onProgress?.({ current: done, total, fetched, cached, failed, rateLimited, stopReason });
        return;
      }

      const hit = upExtendedCache.get(uid);
      const cacheFresh = hit && now - Number(hit.savedAt || 0) < UP_EXTENDED_CACHE_TTL;
      const cacheHasActivity = !requireActivity || Boolean(hit?.activityChecked);
      if (cacheFresh && cacheHasActivity) {
        extendedMap.set(uid, hit);
        cached++;
        done++;
        onProgress?.({ current: done, total, fetched, cached, failed, rateLimited, stopReason });
        return;
      }

      if (rateLimited || stopReason) {
        if (stopReason === 'limit_reached') skippedByLimit++;
        else failed++;
        done++;
        onProgress?.({ current: done, total, fetched, cached, failed, rateLimited, stopReason });
        return;
      }

      if (fetched >= fetchCap) {
        stopReason = 'limit_reached';
        skippedByLimit++;
        done++;
        onProgress?.({ current: done, total, fetched, cached, failed, rateLimited, stopReason });
        return;
      }

      try {
        const info = await fetchUpExportSummary(uid, { includeDynamic });
        upExtendedCache.set(uid, info);
        extendedMap.set(uid, info);
        fetched++;
        consecutiveFailures = 0;
      } catch (err) {
        failed++;
        if (isRateLimitError(err)) {
          rateLimited = true;
          stopReason = 'rate_limit';
        } else {
          consecutiveFailures++;
          if (consecutiveFailures >= failureCap) {
            stopReason = 'consecutive_failures';
          }
        }
      }

      done++;
      onProgress?.({ current: done, total, fetched, cached, failed, rateLimited, stopReason });
      if (!rateLimited && !stopReason && maxDelay > 0) {
        await randomSleep(minDelay, maxDelay);
      }
    },
    controller,
  );

  return {
    extendedMap,
    fetched,
    cached,
    failed,
    skippedByLimit,
    remainingUncached: failed + skippedByLimit,
    rateLimited,
    stopReason,
  };
}

export function buildFollowAiGroupingPrompt(existingGroupNames = []) {
  const existingHint = existingGroupNames.length
    ? `当前已有关注分组参考（可复用或重新规划）：${existingGroupNames.join('、')}`
    : '';
  return [
    '你是一个 B 站关注列表整理助手。请根据我提供的关注 UP 主列表（CSV 或 JSON，包含 UID、昵称、简介、认证信息、当前分组、主要投稿分区、最近投稿标题等字段），将 UP 主合理归类到多个主题关注分组中。',
    existingHint,
    '',
    '要求：',
    `1. 每个分组名称长度必须在 1~${FOLLOW_GROUP_NAME_MAX_LEN} 个字符以内，语义清晰、不要重复，建议控制在 6~15 个分组以内（B 站自定义分组数量有限）。`,
    '2. 请只输出合法 JSON（不要夹杂多余解释文字），格式如下：',
    '{',
    '  "version": 1,',
    '  "type": "follow_groups",',
    '  "groups": [',
    '    { "name": "科技数码", "uids": ["123456", "789012"] },',
    '    { "name": "游戏攻略", "uids": ["345678"] }',
    '  ]',
    '}',
    '3. 同一个 UP 主如果跨领域，可以出现在多个分组中；已注销或无法归类的可归入「待清理」或「其他」分组。',
    '4. 不要遗漏有效 UP 主，不要编造不存在的 UID。',
  ]
    .filter((line, idx) => !(idx === 1 && !line))
    .join('\n');
}

export function buildFollowingsAiCSV(followings = [], tagMap = {}, extendedMap = new Map(), { nowMs = Date.now() } = {}) {
  const header = [
    'UID',
    '昵称',
    '简介',
    '认证信息',
    '当前分组',
    '关系状态',
    '关注时间',
    '关注时间戳',
    '主要投稿分区',
    '最近投稿标题',
    '投稿数',
    '粉丝数',
    '最近投稿时间',
    '最近动态时间',
    '最近动作时间',
    '沉寂天数',
    '活跃度分类',
  ];
  const rows = [header.join(',')];

  for (const user of followings) {
    const uid = String(user?.mid || '');
    const ext = extendedMap.get(uid);
    const activity = classifyInactivityBucket(ext, nowMs);
    const groupNames = getFollowGroupNames(user, tagMap).join(' | ');
    const relationLabels = getFollowRelationLabels(user).join(' | ');
    const mtime = Number(user?.mtime || 0) || 0;
    const mtimeText = mtime > 0 ? formatDate(mtime, true) : '';
    const categories = Array.isArray(ext?.videoCategories)
      ? ext.videoCategories.map((c) => `${c.name}(${c.count})`).join(' | ')
      : '';
    const latestVideoDate = ext?.latestVideoTs > 0 ? formatDate(ext.latestVideoTs, false) : '';
    const latestDynamicDate = ext?.latestDynamicTs > 0 ? formatDate(ext.latestDynamicTs, false) : '';
    const latestActivityDate = activity.latestActivityTs > 0 ? formatDate(activity.latestActivityTs, false) : '';
    const cols = [
      uid,
      user?.uname || '',
      user?.sign || '',
      user?.official_verify?.desc || '',
      groupNames,
      relationLabels,
      mtimeText,
      mtime ? String(mtime) : '',
      categories,
      ext?.latestVideoTitle || '',
      ext ? String(ext.archiveCount ?? '') : '',
      ext ? String(ext.follower ?? '') : '',
      latestVideoDate,
      latestDynamicDate,
      latestActivityDate,
      activity.inactiveDays !== null ? String(activity.inactiveDays) : '',
      activity.label || '',
    ];
    rows.push(cols.map(escapeCSV).join(','));
  }

  return rows.join('\r\n');
}

export function buildFollowingsAiJSON(
  followings = [],
  tagMap = {},
  extendedMap = new Map(),
  { uid = '', scope = 'all', nowMs = Date.now() } = {},
) {
  const users = followings.map((user) => {
    const id = String(user?.mid || '');
    const ext = extendedMap.get(id);
    const activity = classifyInactivityBucket(ext, nowMs);
    const entry = {
      mid: id,
      uname: user?.uname || '',
      sign: user?.sign || '',
      official: user?.official_verify?.desc || '',
      groups: getFollowGroupNames(user, tagMap),
      relations: getFollowRelationLabels(user),
      mtime: Number(user?.mtime || 0) || 0,
      mtimeText: Number(user?.mtime || 0) > 0 ? formatDate(user.mtime, true) : '',
    };
    if (ext) {
      entry.videoCategories = ext.videoCategories || [];
      entry.latestVideoTitle = ext.latestVideoTitle || '';
      entry.latestVideoTs = Number(ext.latestVideoTs || 0) || 0;
      entry.latestVideoDate = entry.latestVideoTs > 0 ? formatDate(entry.latestVideoTs, false) : '';
      entry.latestDynamicTs = Number(ext.latestDynamicTs || 0) || 0;
      entry.latestDynamicDate = entry.latestDynamicTs > 0 ? formatDate(entry.latestDynamicTs, false) : '';
      if (ext.latestDynamicText) entry.latestDynamicText = ext.latestDynamicText;
      entry.archiveCount = ext.archiveCount ?? 0;
      entry.follower = ext.follower ?? 0;
    }
    entry.latestActivityTs = activity.latestActivityTs;
    entry.latestActivityDate = activity.latestActivityTs > 0 ? formatDate(activity.latestActivityTs, false) : '';
    entry.inactiveDays = activity.inactiveDays;
    entry.inactivityBucket = activity.bucket;
    entry.inactivityLabel = activity.label;
    return entry;
  });

  const groupBuckets = new Map();
  for (const u of users) {
    const names = u.groups.length ? u.groups : ['未分组'];
    for (const name of names) {
      if (!groupBuckets.has(name)) groupBuckets.set(name, []);
      groupBuckets.get(name).push(u.mid);
    }
  }

  const inactivityBuckets = summarizeInactivityBuckets(followings, extendedMap, nowMs);

  return {
    version: 1,
    type: 'follow_export',
    exportedAt: new Date(nowMs).toISOString(),
    uid: String(uid || ''),
    scope: String(scope || 'all'),
    total: users.length,
    groups: [...groupBuckets.entries()].map(([name, uids]) => ({ name, uids })),
    inactivityBuckets,
    users,
  };
}

export function validateFollowGroupingPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new Error('关注分组方案必须是有效 JSON 对象');
  }

  const rawGroups = Array.isArray(plan.groups) ? plan.groups : null;
  if (!rawGroups || !rawGroups.length) {
    throw new Error('关注分组方案缺少非空 groups 数组');
  }

  const normalized = [];
  const mergedMap = new Map();
  let invalidUidCount = 0;

  for (const rawGroup of rawGroups) {
    const name = String(rawGroup?.name || rawGroup?.title || '').trim();
    if (!name || name.length > FOLLOW_GROUP_NAME_MAX_LEN) {
      throw new Error(`分组名称无效（需 1~${FOLLOW_GROUP_NAME_MAX_LEN} 个字符）: ${name || '(空)'}`);
    }
    const rawList = Array.isArray(rawGroup?.uids)
      ? rawGroup.uids
      : Array.isArray(rawGroup?.mids)
        ? rawGroup.mids
        : Array.isArray(rawGroup?.users)
          ? rawGroup.users
          : null;
    if (!rawList) {
      throw new Error(`分组「${name}」缺少 uids 数组`);
    }

    if (!mergedMap.has(name)) {
      const bucket = { name, uids: [], _seen: new Set() };
      mergedMap.set(name, bucket);
      normalized.push(bucket);
    }
    const target = mergedMap.get(name);
    for (const item of rawList) {
      const uid = String(typeof item === 'object' && item !== null ? (item.mid ?? item.uid ?? '') : item ?? '').trim();
      if (!/^\d+$/.test(uid)) {
        invalidUidCount++;
        continue;
      }
      if (!target._seen.has(uid)) {
        target._seen.add(uid);
        target.uids.push(uid);
      }
    }
  }

  const groups = normalized.map(({ name, uids }) => ({ name, uids })).filter((g) => g.uids.length > 0);
  if (!groups.length) {
    throw new Error('关注分组方案中没有有效的 UID');
  }

  return { groups, invalidUidCount };
}

export function prepareFollowGroupingPlan(groups = [], currentFollowings = [], existingGroups = []) {
  const followedMap = new Map();
  for (const u of currentFollowings) {
    if (u?.mid !== undefined && u?.mid !== null) {
      followedMap.set(String(u.mid), u);
    }
  }

  const existingByName = new Map();
  for (const g of existingGroups) {
    if (Number(g?.tagid) > 0 && g?.name) {
      existingByName.set(String(g.name).trim(), Number(g.tagid));
    }
  }

  const userGroupNames = new Map(); // uid -> Set<groupName>
  const unfollowedSet = new Set();
  const groupSummaries = [];
  const newGroupNames = [];

  for (const g of groups) {
    const name = String(g.name).trim();
    const matchedUids = [];
    const unfollowedUids = [];
    for (const rawUid of g.uids) {
      const uid = String(rawUid).trim();
      if (followedMap.has(uid)) {
        matchedUids.push(uid);
        if (!userGroupNames.has(uid)) userGroupNames.set(uid, new Set());
        userGroupNames.get(uid).add(name);
      } else {
        unfollowedUids.push(uid);
        unfollowedSet.add(uid);
      }
    }
    const exists = existingByName.has(name);
    if (!exists && matchedUids.length > 0 && !newGroupNames.includes(name)) {
      newGroupNames.push(name);
    }
    groupSummaries.push({
      name,
      exists,
      existingTagId: exists ? existingByName.get(name) : null,
      matchedUids,
      unfollowedUids,
    });
  }

  let multiGroupUserCount = 0;
  for (const set of userGroupNames.values()) {
    if (set.size > 1) multiGroupUserCount++;
  }

  const existingCustomCount = existingByName.size;
  return {
    groups: groupSummaries,
    userGroupNames,
    matchedUserCount: userGroupNames.size,
    multiGroupUserCount,
    unfollowedUids: [...unfollowedSet],
    newGroupNames,
    totalCustomGroupsAfter: existingCustomCount + newGroupNames.length,
  };
}

export function buildFollowGroupingRetryPlan(failedGroupEntries = new Map(), mode = 'move') {
  const groups = [];
  for (const [name, uidSet] of failedGroupEntries.entries()) {
    const uids = [...uidSet];
    if (uids.length) groups.push({ name, uids });
  }
  return {
    version: 1,
    type: 'follow_groups',
    retry: true,
    mode,
    groups,
  };
}

export async function applyFollowGroupingPlan(
  prepared,
  { mode = 'move', controller = null, onProgress = null, delaySeconds = null } = {},
) {
  const applyMode = mode === 'copy' ? 'copy' : 'move';
  const delay = delaySeconds !== null ? Number(delaySeconds) : Number(settingsStore.get('batchOperationDelay') || 0.5);
  const errors = [];
  const createdGroups = [];
  const failedByGroup = new Map();

  const markFailedForGroup = (groupName, uid) => {
    if (!failedByGroup.has(groupName)) failedByGroup.set(groupName, new Set());
    failedByGroup.get(groupName).add(String(uid));
  };

  let existingGroups = [];
  try {
    await controller?.waitIfPaused();
    existingGroups = await fetchFollowGroups();
  } catch (err) {
    if (!controller?.cancelled) errors.push({ group: '', message: err.message });
    for (const [uid, groupSet] of prepared.userGroupNames.entries()) {
      for (const name of groupSet) markFailedForGroup(name, uid);
    }
    return {
      updated: 0,
      failed: prepared.matchedUserCount,
      skippedUnfollowed: prepared.unfollowedUids.length,
      createdGroups,
      errors,
      retryPlan: buildFollowGroupingRetryPlan(failedByGroup, applyMode),
      cancelled: Boolean(controller?.cancelled),
    };
  }

  const groupNameToTagId = new Map();
  for (const g of existingGroups) {
    if (Number(g?.tagid) > 0 && g?.name) {
      groupNameToTagId.set(String(g.name).trim(), Number(g.tagid));
    }
  }

  // Step 1: Create any missing groups
  const neededGroupNames = [...new Set(prepared.groups.filter((g) => g.matchedUids.length > 0).map((g) => g.name))];
  for (const name of neededGroupNames) {
    if (controller?.cancelled) break;
    if (groupNameToTagId.has(name)) continue;
    try {
      await controller?.waitIfPaused();
      const created = await createFollowGroup(name);
      const tagId = Number(created?.tagid ?? created);
      if (!Number.isFinite(tagId) || tagId <= 0) {
        throw new Error(`创建分组「${name}」未返回有效 tagid`);
      }
      groupNameToTagId.set(name, tagId);
      createdGroups.push(name);
      if (delay > 0) await waitDelaySeconds(Math.min(delay, 0.4));
    } catch (err) {
      if (!controller?.cancelled) {
        errors.push({ group: name, message: `创建分组失败：${err.message}` });
      }
    }
  }

  // Step 2: Bucket users by their resolved sorted target tagIds so multi-group users never overwrite each other
  const comboBuckets = new Map(); // "id1,id2" -> { tagIds: number[], entries: Array<{ uid, groupNames }> }
  for (const [uid, groupSet] of prepared.userGroupNames.entries()) {
    const resolvedNames = [];
    const resolvedTagIds = [];
    for (const name of groupSet) {
      const tagId = groupNameToTagId.get(name);
      if (tagId) {
        resolvedNames.push(name);
        resolvedTagIds.push(tagId);
      } else {
        markFailedForGroup(name, uid);
      }
    }
    if (!resolvedTagIds.length) continue;
    const uniqueSortedTagIds = [...new Set(resolvedTagIds)].sort((a, b) => a - b);
    const key = uniqueSortedTagIds.join(',');
    if (!comboBuckets.has(key)) {
      comboBuckets.set(key, { tagIds: uniqueSortedTagIds, entries: [] });
    }
    comboBuckets.get(key).entries.push({ uid, groupNames: resolvedNames });
  }

  // Step 3: Batch write per tagIds combination (50 users per API call)
  const applyFn = applyMode === 'copy' ? copyUsersToFollowGroups : moveUsersToFollowGroups;
  const batches = [];
  for (const bucket of comboBuckets.values()) {
    for (const part of chunkArray(bucket.entries, 50)) {
      batches.push({ tagIds: bucket.tagIds, entries: part });
    }
  }

  const succeededUids = new Set();
  let processedEntries = 0;
  const totalEntries = [...comboBuckets.values()].reduce((sum, b) => sum + b.entries.length, 0);

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    if (controller?.cancelled) {
      for (const { uid, groupNames } of batch.entries) {
        for (const name of groupNames) markFailedForGroup(name, uid);
      }
      continue;
    }
    try {
      await controller?.waitIfPaused();
      await retryOperation(
        () => applyFn(batch.entries.map((e) => e.uid), batch.tagIds),
        { retries: 1 },
      );
      for (const { uid } of batch.entries) succeededUids.add(uid);
    } catch (err) {
      if (!controller?.cancelled) {
        errors.push({ group: batch.entries[0]?.groupNames?.join(' / ') || '', message: err.message });
      }
      for (const { uid, groupNames } of batch.entries) {
        for (const name of groupNames) markFailedForGroup(name, uid);
      }
    }
    processedEntries += batch.entries.length;
    onProgress?.({ current: processedEntries, total: totalEntries });
    if (i < batches.length - 1 && delay > 0 && !controller?.cancelled) {
      await waitDelaySeconds(delay);
    }
  }

  const failedUidSet = new Set();
  for (const uidSet of failedByGroup.values()) {
    for (const uid of uidSet) failedUidSet.add(uid);
  }

  return {
    updated: succeededUids.size,
    failed: failedUidSet.size,
    skippedUnfollowed: prepared.unfollowedUids.length,
    createdGroups,
    errors,
    retryPlan: buildFollowGroupingRetryPlan(failedByGroup, applyMode),
    cancelled: Boolean(controller?.cancelled),
  };
}
