import { chunkArray, getCSRFToken, getSpaceMid, randomSleep } from '../core/utils.js';
import { followCacheStore, settingsStore } from '../core/storage.js';
import { biliGet, biliPostForm, retryOperation, waitDelaySeconds } from '../core/http.js';
import { getSelfMid, getWbiSignedQuery } from '../core/wbi.js';

export const RELATION_ACT = {
  FOLLOW: 1,
  UNFOLLOW: 2,
  WHISPER: 3,
  UNWHISPER: 4,
  BLOCK: 5,
  UNBLOCK: 6,
};

export function isInvalidAccount(user) {
  return Boolean(user && (user.uname === '账号已注销' || (user.face && user.face.includes('noface'))));
}

export function isMutualFollow(user) {
  return Number(user?.attribute) === 6;
}

export function isWhisperFollow(user) {
  return Number(user?.attribute) === 1;
}

export function isSpecialFollow(user) {
  return Number(user?.special) === 1;
}

export function isVipUser(user) {
  return Number(user?.vip?.vipStatus) === 1 && Number(user?.vip?.vipType) > 0;
}

export function isVerifiedUser(user) {
  return Number(user?.official_verify?.type ?? -1) >= 0;
}

export function hasCustomGroup(user, validGroupIds = null) {
  if (!Array.isArray(user?.tag) || !user.tag.length) return false;
  return user.tag.some((id) => {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) return false;
    if (validGroupIds && validGroupIds.size > 0) return validGroupIds.has(n);
    return true;
  });
}

export function isFollowedRecently(user, days = 60) {
  const mtime = Number(user?.mtime || 0);
  if (!mtime) return false;
  return Date.now() / 1000 - mtime <= days * 86400;
}

export function isFollowedLongAgo(user, days = 730) {
  const mtime = Number(user?.mtime || 0);
  if (!mtime) return false;
  return Date.now() / 1000 - mtime >= days * 86400;
}

export async function fetchFollowGroups() {
  const res = await biliGet('https://api.bilibili.com/x/relation/tags');
  if (Number(res?.code) !== 0) {
    throw new Error(res?.message || `获取关注分组失败 (code=${res?.code})`);
  }
  return Array.isArray(res?.data) ? res.data : [];
}

export async function fetchRelationStat(uid) {
  const res = await biliGet(`https://api.bilibili.com/x/relation/stat?vmid=${encodeURIComponent(uid)}`);
  if (Number(res?.code) !== 0) return { following: 0, whisper: 0, black: 0, follower: 0 };
  return res.data || { following: 0, whisper: 0, black: 0, follower: 0 };
}

function requireCsrf() {
  const csrf = getCSRFToken();
  if (!csrf) throw new Error('未检测到登录凭证 (bili_jct)，请登录 B 站后刷新页面');
  return csrf;
}

export async function createFollowGroup(tagName) {
  const csrf = requireCsrf();
  const res = await biliPostForm('https://api.bilibili.com/x/relation/tag/create', {
    tag: String(tagName).trim(),
    csrf,
  });
  if (Number(res?.code) !== 0) throw new Error(res?.message || '创建分组失败');
  return res.data;
}

export async function renameFollowGroup(tagId, tagName) {
  const csrf = requireCsrf();
  const res = await biliPostForm('https://api.bilibili.com/x/relation/tag/update', {
    tagid: String(tagId),
    name: String(tagName).trim(),
    csrf,
  });
  if (Number(res?.code) !== 0) throw new Error(res?.message || '重命名分组失败');
  return res.data;
}

export async function deleteFollowGroup(tagId) {
  const csrf = requireCsrf();
  const res = await biliPostForm('https://api.bilibili.com/x/relation/tag/del', {
    tagid: String(tagId),
    csrf,
  });
  if (Number(res?.code) !== 0) throw new Error(res?.message || '删除分组失败');
  return res.data;
}

export async function moveUsersToFollowGroups(uids, tagIds) {
  const csrf = requireCsrf();
  const fids = uids.map((id) => String(id)).join(',');
  const tagids = (tagIds && tagIds.length ? tagIds : [0]).map((id) => String(id)).join(',');
  const res = await biliPostForm('https://api.bilibili.com/x/relation/tags/addUsers', {
    fids,
    tagids,
    csrf,
  });
  if (Number(res?.code) !== 0) throw new Error(res?.message || '修改分组失败');
  return res;
}

export async function copyUsersToFollowGroups(uids, tagIds) {
  const csrf = requireCsrf();
  const fids = uids.map((id) => String(id)).join(',');
  const tagids = (tagIds && tagIds.length ? tagIds : [0]).map((id) => String(id)).join(',');
  const res = await biliPostForm('https://api.bilibili.com/x/relation/tags/copyUsers', {
    fids,
    tagids,
    csrf,
  });
  if (Number(res?.code) !== 0) throw new Error(res?.message || '复制到分组失败');
  return res;
}

export async function modifySingleRelation(uid, act) {
  const csrf = requireCsrf();
  const res = await biliPostForm('https://api.bilibili.com/x/relation/modify', {
    fid: String(uid),
    act: String(act),
    re_src: '11',
    csrf,
  });
  if (Number(res?.code) !== 0) {
    throw new Error(res?.message || `操作失败 (code=${res?.code})`);
  }
  return res;
}

export async function batchModifyRelation(uids, act, { delaySeconds = null, controller = null, onProgress = null } = {}) {
  const csrf = requireCsrf();
  const delay = delaySeconds !== null ? delaySeconds : Number(settingsStore.get('batchOperationDelay') || 0.5);
  const chunks = chunkArray(uids.map((id) => String(id)), 50);
  const ok = [];
  const failed = [];

  for (let i = 0; i < chunks.length; i++) {
    if (controller) await controller.waitIfPaused();
    const chunk = chunks[i];
    try {
      const res = await biliPostForm('https://api.bilibili.com/x/relation/batch/modify', {
        fids: chunk.join(','),
        act: String(act),
        re_src: '11',
        csrf,
      });
      if (Number(res?.code) === 0) {
        const failedSet = new Set((res?.data?.failed_fids || []).map((x) => String(x)));
        for (const id of chunk) {
          if (failedSet.has(id)) failed.push(id);
          else ok.push(id);
        }
      } else {
        failed.push(...chunk);
      }
    } catch {
      failed.push(...chunk);
    }
    if (onProgress) onProgress({ done: ok.length + failed.length, total: uids.length });
    if (i < chunks.length - 1) await waitDelaySeconds(delay);
  }
  return { ok, failed };
}

export async function batchUnfollowUsers(usersOrUids, { delaySeconds = null, controller = null, onProgress = null } = {}) {
  const delay = delaySeconds !== null ? delaySeconds : Number(settingsStore.get('batchOperationDelay') || 0.5);
  const ok = [];
  const failed = [];

  for (let i = 0; i < usersOrUids.length; i++) {
    if (controller) await controller.waitIfPaused();
    const item = usersOrUids[i];
    const uid = typeof item === 'object' ? String(item.mid) : String(item);
    const whisper = typeof item === 'object' ? isWhisperFollow(item) : false;
    try {
      await modifySingleRelation(uid, whisper ? RELATION_ACT.UNWHISPER : RELATION_ACT.UNFOLLOW);
      ok.push(uid);
    } catch {
      failed.push(uid);
    }
    if (onProgress) onProgress({ done: i + 1, total: usersOrUids.length });
    if (i < usersOrUids.length - 1) await waitDelaySeconds(delay);
  }
  return { ok, failed };
}

export async function loadFollowings({
  uid = null,
  force = false,
  controller = null,
  onProgress = null,
} = {}) {
  const spaceUid = String(uid || getSpaceMid());
  const selfUid = await getSelfMid(true);
  const isSelf = Boolean(selfUid && spaceUid && selfUid === spaceUid);

  const stat = await fetchRelationStat(spaceUid);
  const groups = isSelf ? await fetchFollowGroups() : [];
  const tagMap = {};
  for (const g of groups) tagMap[String(g.tagid)] = g;

  // Check local cache for self space
  if (isSelf && !force) {
    const cached = followCacheStore.get(spaceUid);
    if (
      cached &&
      Array.isArray(cached.followings) &&
      cached.stat?.following === stat.following &&
      cached.stat?.whisper === stat.whisper
    ) {
      return {
        uid: spaceUid,
        selfUid,
        isSelf,
        stat,
        groups,
        tagMap,
        followings: cached.followings,
        fromCache: true,
      };
    }
  }

  const followings = [];
  const seen = new Set();
  const pageSize = 50;
  let pn = 1;
  let total = stat.following || 0;
  let fetchIncomplete = false;

  while (true) {
    if (controller) await controller.waitIfPaused();
    const res = await retryOperation(() =>
      biliGet(
        `https://api.bilibili.com/x/relation/followings?vmid=${encodeURIComponent(spaceUid)}&pn=${pn}&ps=${pageSize}&order=desc&order_type=attention`,
      ),
    );
    const code = Number(res?.code);
    if (code === 22115) throw new Error('该用户已设置隐私，无法查看关注列表');
    if (code !== 0) {
      fetchIncomplete = true;
      break;
    }
    const list = Array.isArray(res?.data?.list) ? res.data.list : [];
    total = Number(res?.data?.total) || total;
    if (!list.length) break;
    for (const u of list) {
      const id = String(u.mid);
      if (!seen.has(id)) {
        seen.add(id);
        followings.push(u);
      }
    }
    if (onProgress) onProgress({ current: followings.length, total: total + (isSelf ? stat.whisper || 0 : 0) });
    if (list.length < pageSize) break;
    if (!isSelf && pn >= 5) break; // Bilibili caps viewing others' followings at 250
    pn++;
    await randomSleep(80, 160);
  }

  // Fetch whisper followings if self
  if (isSelf && stat.whisper > 0) {
    let wpn = 1;
    while (true) {
      if (controller) await controller.waitIfPaused();
      try {
        const res = await biliGet(
          `https://api.bilibili.com/x/relation/whispers?pn=${wpn}&ps=${pageSize}&order=desc&order_type=attention`,
        );
        if (Number(res?.code) !== 0) {
          fetchIncomplete = true;
          break;
        }
        const list = Array.isArray(res?.data?.list) ? res.data.list : [];
        if (!list.length) break;
        for (const u of list) {
          const id = String(u.mid);
          if (!seen.has(id)) {
            seen.add(id);
            followings.push({ ...u, attribute: 1 });
          }
        }
        if (onProgress) onProgress({ current: followings.length, total: total + (stat.whisper || 0) });
        if (list.length < pageSize) break;
        wpn++;
        await randomSleep(80, 160);
      } catch {
        fetchIncomplete = true;
        break;
      }
    }
  }

  if (isSelf && !fetchIncomplete) {
    followCacheStore.set(spaceUid, { stat, followings });
  }

  return {
    uid: spaceUid,
    selfUid,
    isSelf,
    stat,
    groups,
    tagMap,
    followings,
    fromCache: false,
  };
}

export async function fetchUpExtendedInfo(uid) {
  const [cardRes, statRes] = await Promise.allSettled([
    biliGet(`https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(uid)}`),
    fetchRelationStat(uid),
  ]);

  const card = cardRes.status === 'fulfilled' && Number(cardRes.value?.code) === 0 ? cardRes.value.data : null;
  const stat = statRes.status === 'fulfilled' ? statRes.value : null;

  let latestVideo = null;
  let videoCategories = [];
  try {
    const query = await getWbiSignedQuery({ mid: uid, ps: 1, pn: 1 });
    const arcRes = await biliGet(`https://api.bilibili.com/x/space/wbi/arc/search?${query}`);
    if (Number(arcRes?.code) === 0) {
      latestVideo = arcRes?.data?.list?.vlist?.[0] || null;
      const tlist = arcRes?.data?.list?.tlist || {};
      videoCategories = Object.values(tlist)
        .map((t) => ({ name: t.name, count: t.count }))
        .sort((a, b) => b.count - a.count);
    }
  } catch {
    // non-fatal
  }

  let latestDynamicTs = 0;
  try {
    const dynRes = await biliGet(
      `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?offset=&host_mid=${encodeURIComponent(uid)}`,
    );
    const items = dynRes?.data?.items || [];
    for (const item of items) {
      const ts = Number(item?.modules?.module_author?.pub_ts || 0);
      if (ts > latestDynamicTs) latestDynamicTs = ts;
    }
  } catch {
    // non-fatal
  }

  return {
    uid: String(uid),
    follower: stat?.follower ?? card?.follower ?? 0,
    following: stat?.following ?? card?.card?.attention ?? 0,
    archiveCount: card?.archive_count ?? 0,
    level: card?.card?.level_info?.current_level ?? 0,
    sign: card?.card?.sign || '',
    official: card?.card?.Official?.title || '',
    latestVideo,
    videoCategories,
    latestDynamicTs,
  };
}

export function filterFollowings(followings, filters = {}) {
  const includeKw = String(filters.includeKeyword || '').trim().toLowerCase();
  const excludeKw = String(filters.excludeKeyword || '').trim().toLowerCase();
  const groupId = String(filters.groupId ?? 'all'); // 'all' | 'ungrouped' | 'grouped' | '<tagid>'
  const vipFilter = String(filters.vip ?? 'all'); // 'all' | 'none' | 'monthly' | 'annual'
  const verifyFilter = String(filters.verify ?? 'all'); // 'all' | 'none' | 'personal' | 'org'
  const invalidFilter = String(filters.invalid ?? 'all'); // 'all' | 'only' | 'exclude'
  const specialFilter = String(filters.special ?? 'all'); // 'all' | 'only' | 'exclude'
  const mutualFilter = String(filters.mutual ?? 'all'); // 'all' | 'only' | 'exclude'
  const whisperFilter = String(filters.whisper ?? 'all'); // 'all' | 'only' | 'exclude'
  const afterTs = filters.afterDate ? new Date(filters.afterDate).getTime() / 1000 : 0;
  const beforeTs = filters.beforeDate ? new Date(filters.beforeDate).getTime() / 1000 + 86399 : Infinity;

  return followings.filter((u) => {
    const inv = isInvalidAccount(u);
    if (invalidFilter === 'only' && !inv) return false;
    if (invalidFilter === 'exclude' && inv) return false;

    const spec = isSpecialFollow(u);
    if (specialFilter === 'only' && !spec) return false;
    if (specialFilter === 'exclude' && spec) return false;

    const mut = isMutualFollow(u);
    if (mutualFilter === 'only' && !mut) return false;
    if (mutualFilter === 'exclude' && mut) return false;

    const whisp = isWhisperFollow(u);
    if (whisperFilter === 'only' && !whisp) return false;
    if (whisperFilter === 'exclude' && whisp) return false;

    // Fixed legacy VIP filter: vipType 1 = 月度, 2 = 年度, vipStatus 1 = 生效
    const vStatus = Number(u?.vip?.vipStatus || 0);
    const vType = Number(u?.vip?.vipType || 0);
    if (vipFilter === 'none' && vStatus === 1 && vType > 0) return false;
    if (vipFilter === 'monthly' && !(vStatus === 1 && vType === 1)) return false;
    if (vipFilter === 'annual' && !(vStatus === 1 && vType === 2)) return false;

    // Fixed legacy official_verify filter: -1 = 未认证, 0 = 个人认证, 1 = 机构认证
    const verifyType = Number(u?.official_verify?.type ?? -1);
    if (verifyFilter === 'none' && verifyType >= 0) return false;
    if (verifyFilter === 'personal' && verifyType !== 0) return false;
    if (verifyFilter === 'org' && verifyType !== 1) return false;

    const validGroupIds = filters.validGroupIds instanceof Set ? filters.validGroupIds : null;
    if (groupId === 'ungrouped' && hasCustomGroup(u, validGroupIds)) return false;
    if (groupId === 'grouped' && !hasCustomGroup(u, validGroupIds)) return false;
    if (groupId !== 'all' && groupId !== 'ungrouped' && groupId !== 'grouped') {
      const targetTag = Number(groupId);
      if (!Array.isArray(u.tag) || !u.tag.map(Number).includes(targetTag)) return false;
    }

    const mtime = Number(u.mtime || 0);
    if (afterTs > 0 && mtime < afterTs) return false;
    if (Number.isFinite(beforeTs) && mtime > beforeTs) return false;

    const text = [u.uname, u.sign, u.official_verify?.desc, String(u.mid)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (includeKw && !text.includes(includeKw)) return false;
    if (excludeKw && text.includes(excludeKw)) return false;

    return true;
  });
}

export function sortFollowings(followings, sortBy = 'mtime_desc', checkedSet = new Set()) {
  const list = [...followings];
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
  switch (sortBy) {
    case 'mtime_asc':
      return list.sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
    case 'name_asc':
      return list.sort((a, b) => collator.compare(a.uname || '', b.uname || ''));
    case 'checked_first':
      return list.sort((a, b) => Number(checkedSet.has(String(b.mid))) - Number(checkedSet.has(String(a.mid))));
    case 'vip_first':
      return list.sort((a, b) => Number(isVipUser(b)) - Number(isVipUser(a)));
    case 'vip_last':
      return list.sort((a, b) => Number(isVipUser(a)) - Number(isVipUser(b)));
    case 'verify_first':
      return list.sort((a, b) => Number(isVerifiedUser(b)) - Number(isVerifiedUser(a)));
    case 'verify_last':
      return list.sort((a, b) => Number(isVerifiedUser(a)) - Number(isVerifiedUser(b)));
    case 'invalid_first':
      return list.sort((a, b) => Number(isInvalidAccount(b)) - Number(isInvalidAccount(a)));
    case 'special_first':
      return list.sort((a, b) => Number(isSpecialFollow(b)) - Number(isSpecialFollow(a)));
    case 'mutual_first':
      return list.sort((a, b) => Number(isMutualFollow(b)) - Number(isMutualFollow(a)));
    case 'mtime_desc':
    default:
      return list.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  }
}

export function quickSelectFollowings(followings, currentChecked, rule, mode = 'add') {
  const next = new Set(currentChecked);
  const predicates = {
    whisper: isWhisperFollow,
    invalid: isInvalidAccount,
    long_ago: (u) => isFollowedLongAgo(u, 730),
    recent: (u) => isFollowedRecently(u, 60),
    vip: isVipUser,
    verified: isVerifiedUser,
    special: isSpecialFollow,
    mutual: isMutualFollow,
    grouped: hasCustomGroup,
  };
  const fn = predicates[rule];
  if (!fn) return next;
  for (const u of followings) {
    if (fn(u)) {
      if (mode === 'add') next.add(String(u.mid));
      else next.delete(String(u.mid));
    }
  }
  return next;
}

export function exportFollowingsData(followings, tagMap = {}, mode = 'uids') {
  if (mode === 'uids') {
    return followings.map((u) => String(u.mid)).join(',');
  }
  if (mode === 'simple_json') {
    return JSON.stringify(
      followings.map((u) => ({
        mid: u.mid,
        name: u.uname,
        tag: (u.tag || []).map((id) => tagMap[String(id)]?.name || String(id)),
      })),
      null,
      2,
    );
  }
  return JSON.stringify(followings, null, 2);
}

export function parseUidListInput(raw) {
  return [...new Set(String(raw || '').split(/[\s,，;；]+/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)))];
}

export function extractUidsFromImportText(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  if (text.startsWith('[') || text.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('JSON 格式无效，请检查内容后重试');
    }
    const collected = [];
    const pickFromItem = (item) => {
      if (item === null || item === undefined) return;
      if (typeof item === 'object') {
        const id = String(item.mid ?? item.uid ?? '').trim();
        if (/^\d+$/.test(id)) collected.push(id);
      } else {
        const id = String(item).trim();
        if (/^\d+$/.test(id)) collected.push(id);
      }
    };
    if (Array.isArray(parsed)) {
      parsed.forEach(pickFromItem);
    } else if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.users)) parsed.users.forEach(pickFromItem);
      else if (Array.isArray(parsed.list)) parsed.list.forEach(pickFromItem);
      else if (Array.isArray(parsed.groups)) {
        for (const g of parsed.groups) {
          const list = g?.uids || g?.mids || g?.users || [];
          if (Array.isArray(list)) list.forEach(pickFromItem);
        }
      }
    }
    return [...new Set(collected)];
  }
  return parseUidListInput(text);
}
