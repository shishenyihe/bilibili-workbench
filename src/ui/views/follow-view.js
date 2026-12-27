import {
  batchModifyRelation, batchUnfollowUsers, copyUsersToFollowGroups, createFollowGroup, deleteFollowGroup,
  exportFollowingsData, fetchUpExtendedInfo, filterFollowings, isInvalidAccount, isMutualFollow, isSpecialFollow,
  isVipUser, isVerifiedUser, isWhisperFollow, loadFollowings, modifySingleRelation, moveUsersToFollowGroups,
  extractUidsFromImportText, parseUidListInput, quickSelectFollowings, RELATION_ACT, renameFollowGroup, sortFollowings,
} from '../../modules/follow.js';
import {
  buildFollowingsAiJSON,
  classifyInactivityBucket,
  enrichFollowingsForExport,
  matchesInactivityFilter,
  summarizeInactivityBuckets,
} from '../../modules/follow-classifier.js';
import { computeRangeSelection } from '../../modules/follow-pager.js';
import { openUnfollowHistoryDrawer, recordBatchUnfollowHistory } from '../../modules/follow-quick-unfollow.js';
import { createPauseController, runWithConcurrency } from '../../core/http.js';
import { chunkArray, debounce, downloadTextFile, formatDate, getSpaceMid, normalizeImgUrl } from '../../core/utils.js';
import { settingsStore, uiPrefsStore, unfollowHistoryStore, UP_EXTENDED_CACHE_TTL, upExtendedCache } from '../../core/storage.js';
import { ICONS } from '../icons.js';
import {
  bindAutoLoadMore, confirmDialog, createDropdownMenu, createProgressPanel, createSegmentedTabs, openDrawer, openModal,
  runWorkbenchTask, setWorkbenchOptions, showToast, workbenchButton,
} from '../components.js';
import { mountFollowAiPanel } from './follow-ai-panel.js';

function createSpaceLink(mid) {
  const link = document.createElement('a');
  link.href = 'https://space.bilibili.com/' + encodeURIComponent(mid);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

export function mountFollowView(view, { getOwner, setHeaderTabs, setHeaderActions, setHeaderStatus } = {}) {
  view.innerHTML = `
    <div class="bsm-subview" data-subpanel="list">
      <div class="bsm-split-view">
        <aside class="bsm-rail" aria-label="关注分组列表">
          <div class="bsm-rail-header">
            <span class="bsm-rail-title">关注分组</span>
            <div class="bsm-rail-actions">
              <button type="button" class="bsm-icon-btn" data-reload-follows title="刷新关注列表" aria-label="刷新关注列表">${ICONS.refresh}</button>
              <button type="button" class="bsm-icon-btn" data-new title="新建关注分组" aria-label="新建关注分组" hidden>${ICONS.plus}</button>
            </div>
          </div>
          <div class="bsm-rail-uid-bar" data-uid-bar>
            <div class="bsm-rail-uid-summary">
              <span class="bsm-rail-uid-label" data-uid-label>我的关注</span>
              <div class="bsm-row" style="gap:4px;">
                <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-sm" data-back-self hidden>回本人</button>
                <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-sm" data-toggle-uid>切换</button>
              </div>
            </div>
            <div class="bsm-rail-uid-editor" data-uid-editor hidden>
              <input class="bsm-input" inputmode="numeric" data-uid placeholder="输入空间 UID" aria-label="空间 UID">
              <button type="button" class="bsm-btn bsm-btn-primary bsm-btn-sm" data-load>读取</button>
            </div>
          </div>
          <div class="bsm-rail-list" data-group-rail></div>
        </aside>
        <div class="bsm-split-main">
          <div class="bsm-filter-bar">
            <div class="bsm-filter-row">
              <input type="search" class="bsm-input bsm-search-input" data-filter="includeKeyword" placeholder="搜索昵称、UID、签名" aria-label="搜索关注">
              <select class="bsm-select" data-activity-filter aria-label="按沉寂时间筛选">
                <option value="all">全部活跃度</option>
                <option value="gte_1m">超过 1 个月无动作（含更久）</option>
                <option value="gte_3m">超过 3 个月无动作（含更久）</option>
                <option value="gte_6m">超过 6 个月无动作（含更久）</option>
                <option value="gte_1y">超过 1 年无动作（含更久）</option>
                <option value="gte_2y">超过 2 年无动作</option>
                <option value="no_activity">从未发过视频/动态</option>
                <option value="over_1m">仅 1~3 个月无动作</option>
                <option value="over_3m">仅 3~6 个月无动作</option>
                <option value="over_6m">仅 6 个月~1 年无动作</option>
                <option value="over_1y">仅 1~2 年无动作</option>
                <option value="active_1m">1 个月内有动作</option>
                <option value="unscanned">未扫描</option>
              </select>
              <select class="bsm-select" data-sort aria-label="排序">
                <option value="mtime_desc">最近关注</option>
                <option value="mtime_asc">最早关注</option>
                <option value="name_asc">昵称</option>
                <option value="checked_first">已选优先</option>
                <option value="inactive_first">沉寂最久优先</option>
              </select>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-filter-toggle" data-toggle-advanced aria-expanded="false">${ICONS.filter} 高级筛选</button>
            </div>
            <div class="bsm-advanced-filters" data-filters hidden>
              <input type="search" class="bsm-input" data-filter="excludeKeyword" placeholder="排除关键字" aria-label="排除关键字">
              <label>起始日 <input type="date" class="bsm-input" data-filter="afterDate"></label>
              <label>截止日 <input type="date" class="bsm-input" data-filter="beforeDate"></label>
            </div>
            <div class="bsm-activity-pills" data-activity-pills hidden></div>
          </div>
          <div class="bsm-list-subbar">
            <div class="bsm-list-subbar-left">
              <label class="bsm-inline-check"><input type="checkbox" data-select-all> 全选筛选</label>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-btn-ghost" data-invert>反选</button>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-btn-ghost" data-between>间选</button>
              <select class="bsm-select" style="padding:3px 7px;font-size:12px;" data-quick aria-label="快捷选择条件">
                <option value="">快捷选择</option><option value="mutual">互关</option><option value="invalid">失效账号</option><option value="recent">最近关注</option>
                <option value="long_ago">两年前关注</option><option value="special">特别关注</option><option value="whisper">悄悄关注</option>
                <option value="vip">大会员</option><option value="verified">认证账号</option><option value="grouped">有分组</option>
              </select>
              <button type="button" class="bsm-btn bsm-btn-sm" data-add-quick>加选</button>
              <button type="button" class="bsm-btn bsm-btn-sm" data-remove-quick>减选</button>
            </div>
            <div class="bsm-list-subbar-stats" data-count role="status"></div>
          </div>
          <div class="bsm-view-body">
            <div class="bsm-user-list" data-results></div>
            <button type="button" class="bsm-btn" data-more hidden>显示更多</button>
          </div>
          <div class="bsm-view-dock bsm-dock-contextual" data-dock hidden>
            <div class="bsm-dock-group">
              <button type="button" class="bsm-dock-pill" data-selection aria-pressed="false"></button>
              <button type="button" class="bsm-btn bsm-btn-sm" data-visible-only hidden>仅保留可见项</button>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-btn-ghost" data-clear>清空</button>
            </div>
            <div class="bsm-dock-group" data-manage hidden>
              <select class="bsm-select" data-target aria-label="目标关注分组"></select>
              <button type="button" class="bsm-btn bsm-btn-sm" data-move>移动到分组</button>
              <button type="button" class="bsm-btn bsm-btn-sm" data-copy>复制到分组</button>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-btn-danger" data-unfollow>取消关注所选</button>
            </div>
            <button type="button" class="bsm-btn bsm-btn-sm" data-experimental hidden></button>
          </div>
        </div>
      </div>
    </div>
    <div class="bsm-subview" data-subpanel="ai" hidden></div>
    <div hidden data-header-staging>
      <button type="button" class="bsm-btn bsm-btn-sm" data-scan-activity title="扫描当前列表 UP 主的最近投稿与动态时间（带 7 天缓存）">扫描活跃度</button>
      <button type="button" class="bsm-btn" data-uids>导出 UID</button>
      <button type="button" class="bsm-btn" data-json>导出 JSON</button>
      <button type="button" class="bsm-btn" data-full>导出完整 JSON</button>
      <button type="button" class="bsm-btn" data-import>导入关注</button>
      <button type="button" class="bsm-btn bsm-btn-danger" data-unfollow-by-id>按 UID 取消关注</button>
    </div>
  `;

  const headerControls = new Map();
  const listPanel = view.querySelector('[data-subpanel="list"]');
  const headerStaging = view.querySelector('[data-header-staging]');
  const el = (key) => headerControls.get(key) || listPanel.querySelector('[data-' + key + ']') || headerStaging?.querySelector('[data-' + key + ']');
  const headerControl = (key) => {
    const node = headerStaging?.querySelector('[data-' + key + ']') || el(key);
    headerControls.set(key, node);
    return node;
  };
  const filters = {
    vip: ['大会员', [['未开通', 'none'], ['月度', 'monthly'], ['年度', 'annual']]],
    verify: ['认证', [['未认证', 'none'], ['个人认证', 'personal'], ['机构认证', 'org']]],
    invalid: ['失效账号', [['仅失效', 'only'], ['排除失效', 'exclude']]],
    mutual: ['互关', [['仅互关', 'only'], ['排除互关', 'exclude']]],
    whisper: ['悄悄关注', [['仅悄悄关注', 'only'], ['排除悄悄关注', 'exclude']]],
    special: ['特别关注', [['仅特别关注', 'only'], ['排除特别关注', 'exclude']]],
  };
  for (const [key, [label, options]] of Object.entries(filters)) {
    const select = document.createElement('select');
    select.dataset.filter = key;
    select.setAttribute('aria-label', label);
    select.className = 'bsm-select';
    select.append(new Option('全部' + label, 'all'), ...options.map(([text, value]) => new Option(text, value)));
    el('filters').append(select);
  }

  let activeSubTab = 'list';
  let currentGroupKey = 'all';
  let model = { followings: [], groups: [], tagMap: {}, isSelf: false, uid: '', selfUid: '' };
  let checked = new Set();
  let onlySelected = false;
  let lastCheckedMid = '';
  let dragSelecting = false;
  let dragTargetChecked = true;
  let dragSuppressClick = false;
  let limit = 60;
  let listHeaderNodes = [];
  let initialLoadTask = null;
  const extended = new Map();

  setHeaderStatus?.('');
  el('uid').value = getSpaceMid();
  const sort = el('sort');
  sort.append(...[
    ['大会员优先', 'vip_first'], ['非大会员优先', 'vip_last'], ['认证优先', 'verify_first'], ['未认证优先', 'verify_last'],
    ['失效优先', 'invalid_first'], ['特别关注优先', 'special_first'], ['互关优先', 'mutual_first'],
  ].map(([label, value]) => new Option(label, value)));

  function getValidGroupIds(data = model) {
    return new Set(
      (data.groups || []).map((g) => Number(g.tagid)).filter((id) => Number.isInteger(id) && id > 0),
    );
  }

  function syncAdvancedFilterBadge() {
    const advControls = [...el('filters').querySelectorAll('[data-filter]')];
    const hasActive = advControls.some((ctrl) => (ctrl.tagName === 'SELECT' ? ctrl.value !== 'all' : Boolean(ctrl.value)));
    el('toggle-advanced').classList.toggle('has-active', hasActive);
  }

  function getActivityExt(mid) {
    const id = String(mid || '');
    const mem = extended.get(id);
    if (mem && (mem.activityChecked || mem.latestActivityTs || mem.latestDynamicTs || mem.latestVideoTs)) {
      return mem;
    }
    const cached = upExtendedCache.get(id);
    if (cached && Date.now() - Number(cached.savedAt || 0) < UP_EXTENDED_CACHE_TTL) {
      return cached;
    }
    return mem || null;
  }

  function buildActivityMapForList(list = model.followings) {
    const map = new Map();
    for (const u of list) {
      const id = String(u?.mid || '');
      const ext = getActivityExt(id);
      if (ext) map.set(id, ext);
    }
    return map;
  }

  function renderActivityPills() {
    const pillsEl = el('activity-pills');
    const actMap = buildActivityMapForList(model.followings);
    const scannedCount = [...actMap.values()].filter((x) => x?.activityChecked || x?.latestActivityTs > 0).length;
    pillsEl.hidden = scannedCount === 0;
    if (pillsEl.hidden) return;

    const summary = summarizeInactivityBuckets(model.followings, actMap);
    const curFilter = el('activity-filter').value || 'all';
    const items = [
      ['over_2y', `>2年 (${summary.over_2y.count})`],
      ['over_1y', `1~2年 (${summary.over_1y.count})`],
      ['over_6m', `6月~1年 (${summary.over_6m.count})`],
      ['over_3m', `3~6月 (${summary.over_3m.count})`],
      ['over_1m', `1~3月 (${summary.over_1m.count})`],
      ['no_activity', `无内容 (${summary.no_activity.count})`],
      ['active_1m', `1月内活跃 (${summary.active_1m.count})`],
      ['unscanned', `未扫描 (${summary.unscanned.count})`],
    ];
    pillsEl.replaceChildren();
    for (const [key, text] of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bsm-activity-pill${curFilter === key ? ' active' : ''}`;
      btn.textContent = text;
      btn.onclick = () => {
        el('activity-filter').value = curFilter === key ? 'all' : key;
        limit = 60;
        renderFollows();
      };
      pillsEl.appendChild(btn);
    }
  }

  function visibleFollows() {
    const values = Object.fromEntries([...view.querySelectorAll('[data-filter]')].map((input) => [input.dataset.filter, input.value]));
    values.groupId = currentGroupKey || 'all';
    values.validGroupIds = getValidGroupIds();
    const actFilter = el('activity-filter').value || 'all';
    let users = filterFollowings(onlySelected ? model.followings.filter(({ mid }) => checked.has(String(mid))) : model.followings, values);
    if (actFilter !== 'all') {
      users = users.filter((u) => matchesInactivityFilter(getActivityExt(u.mid), actFilter));
    }
    if (sort.value === 'inactive_first') {
      return [...users].sort((a, b) => {
        const ia = classifyInactivityBucket(getActivityExt(a.mid));
        const ib = classifyInactivityBucket(getActivityExt(b.mid));
        const score = (info) => {
          if (info.bucket === 'no_activity') return 999999;
          if (info.bucket === 'unscanned') return -1;
          return info.inactiveDays ?? 0;
        };
        return score(ib) - score(ia);
      });
    }
    if (sort.value.startsWith('extended:')) {
      const field = sort.value.slice('extended:'.length);
      return users.sort((a, b) => {
        const score = (id) => Number(extended.get(String(id))?.[field] || 0);
        return score(b.mid) - score(a.mid);
      });
    }
    return sortFollowings(users, sort.value, checked);
  }

  function renderGroupRail() {
    const rail = el('group-rail');
    rail.replaceChildren();
    const validGroupIds = getValidGroupIds();
    const allCount = model.followings.length;
    const ungroupedCount = filterFollowings(model.followings, { groupId: 'ungrouped', validGroupIds }).length;
    const groupedCount = filterFollowings(model.followings, { groupId: 'grouped', validGroupIds }).length;
    const customGroups = (model.groups || []).filter(({ tagid }) => Number(tagid) > 0);

    const makeRow = ({ key, label, count, group = null }) => {
      const canManage = Boolean(group && model.isSelf);
      const item = document.createElement('div');
      item.className = 'bsm-rail-item' + (String(currentGroupKey) === String(key) ? ' active' : '') + (canManage ? '' : ' no-actions');
      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'bsm-rail-item-btn';
      mainBtn.title = label;
      mainBtn.setAttribute('aria-pressed', String(String(currentGroupKey) === String(key)));
      const nameSpan = document.createElement('span');
      nameSpan.className = 'bsm-rail-item-name';
      nameSpan.textContent = label;
      mainBtn.append(nameSpan);
      mainBtn.onclick = () => {
        if (String(currentGroupKey) === String(key)) return;
        currentGroupKey = String(key);
        limit = 60;
        renderGroupRail();
        renderFollows();
      };
      const countSpan = document.createElement('span');
      countSpan.className = 'bsm-rail-item-count';
      countSpan.textContent = String(count);
      item.append(mainBtn, countSpan);

      if (canManage) {
        const actions = document.createElement('div');
        actions.className = 'bsm-rail-item-actions';
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'bsm-icon-btn';
        renameBtn.title = '重命名分组';
        renameBtn.setAttribute('aria-label', '重命名分组 ' + group.name);
        renameBtn.innerHTML = ICONS.edit;
        renameBtn.onclick = (e) => {
          e.stopPropagation();
          void handleRenameGroup(group);
        };
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'bsm-icon-btn is-danger';
        deleteBtn.title = '删除分组';
        deleteBtn.setAttribute('aria-label', '删除分组 ' + group.name);
        deleteBtn.innerHTML = ICONS.trash;
        deleteBtn.onclick = (e) => {
          e.stopPropagation();
          void handleDeleteGroup(group);
        };
        actions.append(renameBtn, deleteBtn);
        item.append(actions);
      }
      return item;
    };

    rail.append(
      makeRow({ key: 'all', label: '全部关注', count: allCount }),
      makeRow({ key: 'ungrouped', label: '未分组', count: ungroupedCount }),
      makeRow({ key: 'grouped', label: '已分组', count: groupedCount }),
    );
    if (customGroups.length) {
      const divider = document.createElement('div');
      divider.className = 'bsm-rail-divider';
      rail.append(divider);
      for (const group of customGroups) {
        const count = filterFollowings(model.followings, { groupId: String(group.tagid), validGroupIds }).length;
        rail.append(makeRow({ key: String(group.tagid), label: group.name, count, group }));
      }
    }
  }

  function syncUidHeader() {
    const uidBar = el('uid-bar');
    const isOther = Boolean(model.uid && !model.isSelf);
    uidBar.classList.toggle('is-other', isOther);
    el('uid-label').textContent = model.uid
      ? (model.isSelf ? `我的关注` : `空间 ${model.uid}`)
      : '未加载空间';
    el('uid-label').title = model.uid ? `UID: ${model.uid}` : '';
    el('back-self').hidden = !(isOther && model.selfUid);
  }

  async function showUp(user) {
    const body = document.createElement('div');
    body.className = 'bsm-stack';
    const description = document.createElement('div');
    description.textContent = user.sign || '暂无签名';
    const link = createSpaceLink(user.mid);
    link.className = 'bsm-btn bsm-btn-blue bsm-space-button';
    link.textContent = '打开空间';
    const detail = document.createElement('div');
    const renderDetail = async () => {
      const id = String(user.mid);
      const data = extended.get(id) ?? await fetchUpExtendedInfo(id);
      const latestVideoTs = data.latestVideo?.created || 0;
      const latestDynamicTs = data.latestDynamicTs || 0;
      const merged = {
        ...data,
        latestVideoTs,
        latestDynamicTs,
        latestActivityTs: Math.max(latestVideoTs, latestDynamicTs),
        activityChecked: true,
      };
      extended.set(id, merged);
      detail.replaceChildren();
      const summary = document.createElement('div');
      summary.textContent = `等级 ${data.level} · 粉丝 ${data.follower} · 关注 ${data.following} · 投稿 ${data.archiveCount}`;
      detail.append(summary);
      for (const value of [data.official, data.videoCategories[0]?.name, data.latestDynamicTs && '最近动态 ' + formatDate(data.latestDynamicTs)].filter(Boolean)) {
        const line = document.createElement('div');
        line.textContent = value;
        detail.append(line);
      }
      if (data.latestVideo?.bvid) {
        const latest = document.createElement('a');
        latest.href = 'https://www.bilibili.com/video/' + encodeURIComponent(data.latestVideo.bvid);
        latest.target = '_blank';
        latest.rel = 'noopener noreferrer';
        latest.textContent = '最近投稿 · ' + data.latestVideo.title;
        detail.append(latest);
      }
    };
    const plugins = typeof unsafeWindow === 'undefined' ? null : unsafeWindow.FoManPlugins;
    const history = plugins?.RememberFollows?.get?.(Number(user.mid));
    if (history) {
      const item = document.createElement('div');
      item.textContent = `关注记录 · ${formatDate(history.timestamp)} · ${history.upName || ''} · ${history.videoName || ''}`;
      body.append(item);
    }
    body.append(description, detail, link, workbenchButton('读取主页数据', () => runWorkbenchTask(body, renderDetail)));
    if (model.isSelf) {
      const action = isWhisperFollow(user) ? RELATION_ACT.UNWHISPER : RELATION_ACT.UNFOLLOW;
      body.append(workbenchButton('取消关注', () => runWorkbenchTask(body, async () => {
        if (!await confirmDialog('取消关注', '确定取消关注「' + user.uname + '」？', { danger: true })) return;
        await modifySingleRelation(user.mid, action);
        recordBatchUnfollowHistory([{
          mid: String(user.mid),
          uname: user.uname || String(user.mid),
          face: normalizeImgUrl(user.face || ''),
          sign: user.sign || '',
          isWhisper: isWhisperFollow(user),
          tagIds: (user.tag || []).map(Number).filter((t) => Number.isInteger(t) && t > 0),
        }]);
        showToast('已更新关注状态（可在取关记录撤回）', 'success');
        drawer.close();
        await runFollowTask('刷新关注列表', refreshFollows, true);
      })));
    }
    const drawer = openDrawer({ title: user.uname || String(user.mid), bodyNode: body });
    if (settingsStore.get('autoExtendUserInfo')) void runWorkbenchTask(body, renderDetail);
  }

  function updateFollowCount(list) {
    const shown = list.length;
    el('count').textContent = `共 ${model.followings.length} 人 · 筛选 ${shown} 人`;
    const visibleChecked = list.filter(({ mid }) => checked.has(String(mid))).length;
    const selectAllBox = el('select-all');
    selectAllBox.checked = shown > 0 && visibleChecked === shown;
    selectAllBox.indeterminate = visibleChecked > 0 && visibleChecked < shown;
    const selection = el('selection');
    el('visible-only').hidden = checked.size === visibleChecked;
    selection.textContent = `已选 ${checked.size} / 筛选 ${shown} 人` + (checked.size > visibleChecked ? ` · 隐藏 ${checked.size - visibleChecked}` : '');
    selection.classList.toggle('active', onlySelected);
    selection.setAttribute('aria-pressed', String(onlySelected));
    selection.disabled = !checked.size && !onlySelected;
    el('dock').hidden = !checked.size && !onlySelected;
    for (const key of ['clear', 'move', 'copy', 'unfollow']) el(key).disabled = !checked.size;
  }

  function applyRowSelection(id, nextChecked, shiftKey = false, list = null) {
    if (shiftKey && lastCheckedMid && lastCheckedMid !== id) {
      const ordered = (list || visibleFollows()).map((u) => String(u.mid));
      checked = computeRangeSelection(ordered, lastCheckedMid, id, nextChecked, checked);
      lastCheckedMid = id;
      renderFollows();
      return;
    }
    if (nextChecked) checked.add(id);
    else checked.delete(id);
    lastCheckedMid = id;
  }

  window.addEventListener('mouseup', () => {
    if (dragSelecting) {
      dragSelecting = false;
      el('results').style.userSelect = '';
      if (onlySelected && dragSuppressClick) renderFollows();
      setTimeout(() => { dragSuppressClick = false; }, 0);
    }
  });

  function renderFollows() {
    syncAdvancedFilterBadge();
    renderActivityPills();
    const list = visibleFollows();
    updateFollowCount(list);
    el('more').hidden = list.length <= limit;
    el('results').replaceChildren(...list.slice(0, limit).map((user) => {
      const id = String(user.mid);
      const row = document.createElement('div');
      row.className = 'bsm-user-row';
      row.dataset.mid = id;
      row.classList.toggle('selected', checked.has(id));
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked.has(id);
      input.setAttribute('aria-label', '选择 ' + (user.uname || id));
      input.onclick = (event) => {
        event.stopPropagation();
        if (event.shiftKey && lastCheckedMid && lastCheckedMid !== id) {
          applyRowSelection(id, input.checked, true, list);
          return;
        }
        applyRowSelection(id, input.checked, false, list);
        row.classList.toggle('selected', input.checked);
        if (onlySelected && !checked.has(id) && !dragSelecting) renderFollows();
        else updateFollowCount(list);
      };
      const avatarLink = createSpaceLink(id);
      const avatarLabel = '打开 ' + (user.uname || id) + ' 的空间（新标签页）';
      avatarLink.className = 'bsm-avatar-link';
      avatarLink.setAttribute('aria-label', avatarLabel);
      avatarLink.title = avatarLabel;
      const avatar = document.createElement('img');
      avatar.className = 'bsm-avatar';
      avatar.alt = '';
      avatar.loading = 'lazy';
      const face = normalizeImgUrl(user.face);
      if (/^https?:\/\//.test(face)) avatar.src = face;
      avatarLink.append(avatar);
      const alias = (typeof unsafeWindow === 'undefined' ? null : unsafeWindow.FoManPlugins?.UpAlias)?.provider?.getAlias?.(Number(id), '');
      const name = workbenchButton((user.uname || id) + (alias ? ' · ' + alias : ''), () => showUp(user), 'ghost');
      if (isInvalidAccount(user)) name.style.textDecoration = 'line-through';
      const meta = document.createElement('span');
      const actInfo = classifyInactivityBucket(getActivityExt(id));
      const actLabel =
        actInfo.bucket === 'unscanned'
          ? ''
          : actInfo.latestActivityTs > 0
            ? `最近动作 ${formatDate(actInfo.latestActivityTs)} (${actInfo.label})`
            : actInfo.label;
      meta.textContent = [
        id, formatDate(user.mtime), ...(user.tag || []).map((tag) => model.tagMap[tag]?.name),
        actLabel,
        isWhisperFollow(user) && '悄悄关注', isMutualFollow(user) && '互关', isSpecialFollow(user) && '特别关注',
        isVipUser(user) && '大会员', isVerifiedUser(user) && '已认证',
      ].filter(Boolean).join(' · ');
      row.onmousedown = (event) => {
        if (event.button !== 0 || event.shiftKey) return;
        if (event.target.closest('button, input, a')) return;
        dragSelecting = true;
        dragTargetChecked = !checked.has(id);
        dragSuppressClick = false;
        el('results').style.userSelect = 'none';
      };
      row.onmouseenter = () => {
        if (!dragSelecting) return;
        dragSuppressClick = true;
        applyRowSelection(id, dragTargetChecked, false, list);
        input.checked = dragTargetChecked;
        row.classList.toggle('selected', dragTargetChecked);
        if (onlySelected && !checked.has(id) && !dragSelecting) renderFollows();
        else updateFollowCount(list);
      };
      row.onclick = (event) => {
        if (dragSuppressClick) return;
        if (event.target.closest('button, input, a')) return;
        const nextChecked = !checked.has(id);
        if (event.shiftKey && lastCheckedMid && lastCheckedMid !== id) {
          applyRowSelection(id, nextChecked, true, list);
          return;
        }
        applyRowSelection(id, nextChecked, false, list);
        input.checked = nextChecked;
        row.classList.toggle('selected', nextChecked);
        if (onlySelected && !checked.has(id) && !dragSelecting) renderFollows();
        else updateFollowCount(list);
      };
      row.append(input, avatarLink, name, meta);
      return row;
    }));
    if (!list.length) {
      const activity = el('activity-filter');
      const inputs = [...view.querySelectorAll('[data-filter]')];
      const filtered = currentGroupKey !== 'all' || [...inputs, activity].some(({ value }) => value && value !== 'all');
      el('results').textContent = model.followings.length ? '没有符合条件的用户' : '列表暂无用户';
      if (filtered) el('results').append(workbenchButton('清除筛选', () => {
        currentGroupKey = 'all';
        renderGroupRail();
        for (const input of [...inputs, activity]) input.value = input.tagName === 'SELECT' ? 'all' : '';
        onFilterChange();
      }, 'ghost'));
    }
  }

  function applyLoadedModel(loaded) {
    model = loaded;
    checked = new Set();
    onlySelected = false;
    lastCheckedMid = '';
    limit = 60;
    const customGroups = (model.groups || []).filter(({ tagid }) => Number(tagid) > 0);
    if (!['all', 'ungrouped', 'grouped'].includes(currentGroupKey)
      && !customGroups.some(({ tagid }) => String(tagid) === String(currentGroupKey))) {
      currentGroupKey = 'all';
    }
    const groupOptions = customGroups.map(({ name, tagid }) => [name, tagid]);
    setWorkbenchOptions(el('target'), [['默认分组', 0], ...groupOptions], '目标分组');
    el('manage').hidden = !model.isSelf;
    el('new').hidden = !model.isSelf;
    for (const key of ['import', 'unfollow-by-id']) el(key).hidden = !model.isSelf;
    const experimental = settingsStore.get('enableFollowExperimentals');
    el('experimental').hidden = !experimental || !model.selfUid;
    el('experimental').textContent = model.isSelf ? '批量拉黑' : '批量关注';
    sort.querySelectorAll('option[value^="extended:"]').forEach((option) => option.remove());
    if (experimental) sort.append(...[
      ['粉丝最多', 'follower'], ['最近投稿优先', 'latestVideoTs'], ['最近动态优先', 'latestDynamicTs'],
    ].map(([label, field]) => new Option(label, 'extended:' + field)));
    restoreSort();
    syncUidHeader();
    renderGroupRail();
    renderFollows();
    followAiPanel.setViewingContext({ isSelf: model.isSelf, viewingUid: model.uid, selfUid: model.selfUid });
    if (model.isSelf) followAiPanel.syncSelfModel(model);
  }

  async function refreshFollows(controller, progress, force = true) {
    let uid = el('uid').value.trim();
    if (!uid && getOwner) {
      uid = String(await getOwner());
      el('uid').value = uid;
    }
    if (!/^\d+$/.test(uid)) throw new Error('请输入有效的空间 UID');
    const loaded = await loadFollowings({
      uid,
      force,
      controller,
      onProgress: ({ current, total }) => progress.update(`读取关注 ${current}/${total}`, current, total),
    });
    applyLoadedModel(loaded);
  }

  async function checkFollowAccount() {
    if (getOwner && model.selfUid && String(await getOwner()) === String(model.selfUid)) return;
    checked.clear();
    renderFollows();
    throw new Error('当前登录账号已变更，请刷新关注列表再操作');
  }

  function runFollowTask(label, task, cancellable = false) {
    const controller = cancellable ? createPauseController() : null;
    const progress = createProgressPanel(label, controller);
    return runWorkbenchTask(view, () => task(controller, progress), { progress });
  }

  function editGroup(title, initial = '') {
    const field = document.createElement('input');
    field.className = 'bsm-input';
    field.setAttribute('aria-label', '关注分组名称');
    field.value = initial;
    return openModal({
      title,
      bodyNode: field,
      buttons: [{ label: '保存', variant: 'primary', onClick: () => field.value.trim() || false }],
    });
  }

  function handleRenameGroup(group) {
    return runFollowTask('重命名关注分组', async (controller, progress) => {
      const name = await editGroup('重命名关注分组', group?.name || '');
      if (!name) return;
      await checkFollowAccount();
      await renameFollowGroup(group.tagid, name);
      await refreshFollows(controller, progress);
    });
  }

  function handleDeleteGroup(group) {
    return runFollowTask('删除关注分组', async (controller, progress) => {
      if (!await confirmDialog('删除关注分组', '确定删除「' + group.name + '」？', { danger: true })) return;
      await checkFollowAccount();
      await deleteFollowGroup(group.tagid);
      if (String(currentGroupKey) === String(group.tagid)) currentGroupKey = 'all';
      await refreshFollows(controller, progress);
    });
  }

  // Mount integrated Follow AI sub-panel
  const followAiPanel = mountFollowAiPanel(view.querySelector('[data-subpanel="ai"]'), {
    view,
    getOwner,
    getPendingInitialTask: () => initialLoadTask,
    onSelfFollowMutated: (freshModel) => {
      if (freshModel && (model.isSelf || !model.uid || String(model.uid) === String(freshModel.uid))) {
        el('uid').value = String(freshModel.uid);
        applyLoadedModel(freshModel);
      }
    },
  });

  function syncTopbarActionsForTab() {
    if (!setHeaderActions) return;
    if (activeSubTab === 'list') setHeaderActions(...listHeaderNodes);
    else setHeaderActions();
  }

  function activateSubTab(tabId) {
    const resolved = tabId === 'ai' || tabId === 'follow-ai' ? 'ai' : 'list';
    activeSubTab = resolved;
    subTabs.setActive(resolved, { silent: true });
    for (const panel of view.querySelectorAll('[data-subpanel]')) {
      panel.hidden = panel.dataset.subpanel !== resolved;
    }
    syncTopbarActionsForTab();
    if (resolved === 'ai') {
      followAiPanel.setViewingContext({ isSelf: model.isSelf, viewingUid: model.uid, selfUid: model.selfUid });
      followAiPanel.ensureLoaded();
    }
  }

  const subTabs = createSegmentedTabs({
    ariaLabel: '关注管理子视图',
    tabs: [
      { id: 'list', label: '关注列表' },
      { id: 'ai', label: 'AI 分组' },
    ],
    active: 'list',
    onChange: activateSubTab,
  });
  setHeaderTabs?.(subTabs.el);

  // Rail UID switcher
  el('toggle-uid').onclick = () => {
    const editor = el('uid-editor');
    editor.hidden = !editor.hidden;
    if (!editor.hidden) {
      el('uid').focus();
      el('uid').select();
    }
  };
  el('back-self').onclick = () => {
    if (!model.selfUid) return;
    el('uid').value = String(model.selfUid);
    el('uid-editor').hidden = true;
    void runFollowTask('读取关注列表', (controller, progress) => refreshFollows(controller, progress, false), true);
  };
  el('load').onclick = () => {
    el('uid-editor').hidden = true;
    void runFollowTask('读取关注列表', (controller, progress) => refreshFollows(controller, progress, true), true);
  };
  el('uid').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      el('load').click();
    }
  });
  el('reload-follows').onclick = () => runFollowTask('刷新关注列表', (controller, progress) => refreshFollows(controller, progress, true), true);

  // Advanced filter collapse toggle
  el('toggle-advanced').onclick = () => {
    const box = el('filters');
    box.hidden = !box.hidden;
    el('toggle-advanced').setAttribute('aria-expanded', String(!box.hidden));
  };

  const onFilterChange = () => { limit = 60; renderFollows(); };
  const delayedFilter = debounce(onFilterChange);
  for (const control of view.querySelectorAll('[data-filter], [data-activity-filter]')) {
    control.addEventListener(control.type === 'search' ? 'input' : 'change',
      control.type === 'search' ? delayedFilter : onFilterChange);
  }

  el('scan-activity').onclick = () => runFollowTask('扫描 UP 主活跃度', async (controller, progress) => {
    const targets = visibleFollows().filter((u) => !isInvalidAccount(u));
    if (!targets.length) throw new Error('当前筛选列表没有可扫描的 UP 主');

    const limitField = document.createElement('input');
    limitField.type = 'number';
    limitField.min = '0';
    limitField.value = '50';
    limitField.className = 'bsm-input';
    limitField.placeholder = '0 或留空表示不限';
    const bodyNode = document.createElement('div');
    bodyNode.className = 'bsm-stack';
    bodyNode.innerHTML = `<div class="bsm-muted" style="font-size:12.5px;">将综合检查当前筛选出的 ${targets.length} 位 UP 主的最近投稿与空间动态时间（结果缓存 7 天，下次自动跳过已扫描项）。为防触发 B 站风控，建议每次分批扫描 40~80 人：</div>`;
    const labelWrap = document.createElement('label');
    labelWrap.className = 'bsm-field';
    labelWrap.textContent = '本次最多新扫描人数（0 或留空表示不限）';
    labelWrap.appendChild(limitField);
    bodyNode.appendChild(labelWrap);

    const confirmed = await openModal({
      title: '扫描 UP 主活跃度',
      bodyNode,
      buttons: [
        { label: '取消', value: false },
        { label: '开始扫描', variant: 'primary', value: true },
      ],
    });
    if (!confirmed) return;

    const rawLimit = Number(limitField.value);
    const maxFetch = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : Infinity;
    const res = await enrichFollowingsForExport(targets, {
      concurrency: 1,
      delayRange: [800, 1400],
      maxFetch,
      maxConsecutiveFailures: 3,
      includeDynamic: true,
      requireActivity: true,
      controller,
      onProgress: ({ current, total, cached, fetched, failed, stopReason }) => {
        const suffix =
          stopReason === 'rate_limit'
            ? '（已触发限流并熔断）'
            : stopReason === 'limit_reached'
              ? '（已达本次上限）'
              : failed
                ? `，失败 ${failed}`
                : '';
        progress.update(`扫描活跃度 ${current}/${total}（缓存 ${cached}，新扫描 ${fetched}）${suffix}`, current, total);
      },
    });
    for (const [uid, info] of res.extendedMap.entries()) {
      extended.set(uid, info);
    }
    renderFollows();
    if (res.stopReason === 'rate_limit') {
      showToast(`触发 B 站限流已熔断（新扫描 ${res.fetched}，缓存 ${res.cached}，剩余 ${res.remainingUncached} 稍后可续扫）`, 'warn', 5500);
    } else if (res.stopReason === 'limit_reached') {
      showToast(`本次已扫描 ${res.fetched} 人（命中缓存 ${res.cached}，剩余 ${res.remainingUncached} 下次点击自动续扫）`, 'success', 4800);
    } else {
      showToast(`活跃度扫描完成：新扫描 ${res.fetched} 人，命中缓存 ${res.cached} 人`, 'success', 4000);
    }
  }, true);

  bindAutoLoadMore(el('more'), () => { limit += 60; renderFollows(); });
  el('select-all').onchange = () => {
    const adding = el('select-all').checked;
    for (const user of visibleFollows()) {
      const id = String(user.mid);
      if (adding) checked.add(id);
      else checked.delete(id);
    }
    renderFollows();
  };
  el('visible-only').onclick = () => {
    checked = new Set(visibleFollows().map(user => String(user.mid)).filter(id => checked.has(id)));
    onlySelected = false;
    renderFollows();
  };
  el('clear').onclick = () => { checked.clear(); onlySelected = false; lastCheckedMid = ''; renderFollows(); };
  el('invert').onclick = () => {
    for (const { mid } of visibleFollows()) {
      const id = String(mid);
      if (checked.has(id)) checked.delete(id);
      else checked.add(id);
    }
    renderFollows();
  };
  el('between').onclick = () => {
    const list = visibleFollows();
    const indices = list.flatMap(({ mid }, index) => checked.has(String(mid)) ? [index] : []);
    if (indices.length < 2) {
      showToast('请先勾选至少 2 位用户再使用间选', 'info', 2600);
      return;
    }
    for (let i = 1; i < indices.length; i += 2) {
      list.slice(indices[i - 1], indices[i] + 1).forEach(({ mid }) => checked.add(String(mid)));
    }
    renderFollows();
  };
  el('selection').onclick = () => { onlySelected = !onlySelected; renderFollows(); };

  for (const [key, mode] of [['add-quick', 'add'], ['remove-quick', 'remove']]) {
    el(key).onclick = () => {
      const rule = el('quick').value;
      if (!rule) {
        showToast('请先在左侧「快捷选择」下拉框中选择条件', 'warn', 2600);
        return;
      }
      checked = quickSelectFollowings(visibleFollows(), checked, rule, mode);
      renderFollows();
    };
  }

  const restoreSort = () => {
    const saved = uiPrefsStore.get('followSort', sort.value);
    if ([...sort.options].some(({ value }) => value === saved)) sort.value = saved;
  };
  restoreSort();
  sort.onchange = () => {
    uiPrefsStore.set('followSort', sort.value);
    limit = 60;
    const pending = sort.value.startsWith('extended:')
      ? visibleFollows().filter(({ mid }) => !extended.has(String(mid))) : [];
    if (!pending.length) return renderFollows();
    return runFollowTask('排序关注列表', async (controller, progress) => {
      let count = 0;
      await runWithConcurrency(pending, settingsStore.get('infoConcurrency'), async ({ mid }) => {
        const data = await fetchUpExtendedInfo(mid);
        extended.set(String(mid), { ...data, latestVideoTs: data.latestVideo?.created || 0 });
        progress.update('读取主页数据 ' + ++count + '/' + pending.length, count, pending.length);
      }, controller);
      renderFollows();
    }, true);
  };

  for (const [key, format, mime] of [
    ['uids', 'uids', 'text/plain;charset=utf-8'], ['json', 'simple_json', 'application/json;charset=utf-8'], ['full', 'full_json', 'application/json;charset=utf-8'],
  ]) {
    el(key).onclick = () => {
      const users = checked.size ? model.followings.filter((user) => checked.has(String(user.mid))) : visibleFollows();
      if (!users.length) return showToast('当前没有可导出的用户');
      if (key === 'json') {
        const actMap = buildActivityMapForList(users);
        if (actMap.size > 0) {
          const payload = buildFollowingsAiJSON(users, model.tagMap, actMap, { uid: model.uid || el('uid').value, scope: el('activity-filter').value || 'all' });
          downloadTextFile('bilibili_followings_activity.json', JSON.stringify(payload, null, 2), mime);
          return;
        }
      }
      downloadTextFile('bilibili_followings' + (key === 'uids' ? '.txt' : key === 'full' ? '_details.json' : '.json'), exportFollowingsData(users, model.tagMap, format), mime);
    };
  }

  for (const [key, label, apply] of [['move', '移动到分组', moveUsersToFollowGroups], ['copy', '复制到分组', copyUsersToFollowGroups]]) {
    el(key).onclick = () => runFollowTask(label, async (controller, progress) => {
      const group = el('target').value;
      if (!checked.size || group === '') throw new Error('请选择用户和目标分组');
      if (!await confirmDialog(label, `将处理 ${checked.size} 位用户。`)) return;
      await checkFollowAccount();
      for (const part of chunkArray([...checked], 50)) await apply(part, [group]);
      await refreshFollows(controller, progress);
    });
  }

  el('new').onclick = () => runFollowTask('新建关注分组', async (controller, progress) => {
    const name = await editGroup('新建关注分组');
    if (!name) return;
    await checkFollowAccount();
    await createFollowGroup(name);
    await refreshFollows(controller, progress);
  });

  async function unfollowSelected(users, controller, progress) {
    if (!users.length) throw new Error('请先选择用户');
    if (!await confirmDialog('取消关注', `确定取消关注 ${users.length} 位用户？`, { danger: true })) return;
    await checkFollowAccount();
    const result = await batchUnfollowUsers(users, {
      onProgress: ({ done, total }) => progress.update(`已处理 ${done}/${total}`, done, total),
    });
    const okSet = new Set(result.ok);
    const succeededUsers = users
      .filter((u) => okSet.has(String(u.mid)))
      .map((u) => ({
        mid: String(u.mid),
        ownerMid: model.selfUid,
        uname: u.uname || String(u.mid),
        face: normalizeImgUrl(u.face || ''),
        sign: u.sign || '',
        isWhisper: isWhisperFollow(u),
        tagIds: (u.tag || []).map(Number).filter((t) => Number.isInteger(t) && t > 0),
      }));
    if (succeededUsers.length) recordBatchUnfollowHistory(succeededUsers);
    showToast(`成功 ${result.ok.length} 人（已写入取关记录），失败 ${result.failed.length} 人`, result.failed.length ? 'warn' : 'success');
    await refreshFollows(controller, progress);
  }

  el('unfollow').onclick = () => runFollowTask('取消关注所选用户', (controller, progress) => {
    return unfollowSelected(model.followings.filter((user) => checked.has(String(user.mid))), controller, progress);
  });

  el('unfollow-by-id').onclick = () => runFollowTask('按 UID 取消关注', async (controller, progress) => {
    const field = document.createElement('textarea');
    field.className = 'bsm-textarea';
    field.setAttribute('aria-label', '要取消关注的 UID 列表');
    const raw = await openModal({
      title: '粘贴要取消关注的 UID',
      bodyNode: field,
      buttons: [{ label: '继续', variant: 'primary', onClick: () => field.value.trim() || false }],
    });
    if (!raw) return;
    const ids = new Set(parseUidListInput(raw));
    await unfollowSelected(model.followings.filter((user) => ids.has(String(user.mid))), controller, progress);
  });

  el('experimental').onclick = () => runFollowTask(el('experimental').textContent, async (controller, progress) => {
    if (!checked.size) throw new Error('请先选择用户');
    const label = el('experimental').textContent;
    if (!await confirmDialog(label, `确定处理 ${checked.size} 位用户？`, { danger: model.isSelf })) return;
    const action = model.isSelf ? RELATION_ACT.BLOCK : RELATION_ACT.FOLLOW;
    await checkFollowAccount();
    const result = await batchModifyRelation([...checked], action, {
      onProgress: ({ done, total }) => progress.update(`已处理 ${done}/${total}`, done, total),
    });
    showToast(`成功 ${result.ok.length} 人，失败 ${result.failed.length} 人`, result.failed.length ? 'warn' : 'success');
    await refreshFollows(controller, progress);
  });

  el('import').onclick = () => runFollowTask('导入关注', async (controller, progress) => {
    const field = document.createElement('textarea');
    field.className = 'bsm-textarea';
    field.placeholder = '粘贴 UID 列表或导出的 JSON';
    field.setAttribute('aria-label', field.placeholder);
    const raw = await openModal({
      title: '导入关注',
      bodyNode: field,
      buttons: [{ label: '继续', variant: 'primary', onClick: () => field.value.trim() || false }],
    });
    if (!raw) return;
    const uids = extractUidsFromImportText(raw);
    if (!uids.length) throw new Error('没有可导入的 UID');
    const known = new Set(model.followings.map(({ mid }) => String(mid)));
    const pending = uids.filter((id) => id !== model.selfUid && !known.has(id));
    if (!pending.length) return showToast('没有新的 UID 需要关注');
    if (!await confirmDialog('导入关注', `将关注 ${pending.length} 位用户。`)) return;
    await checkFollowAccount();
    const result = await batchModifyRelation(pending, RELATION_ACT.FOLLOW, {
      onProgress: ({ done, total }) => progress.update(`已处理 ${done}/${total}`, done, total),
    });
    showToast(`成功 ${result.ok.length} 人，失败 ${result.failed.length} 人`, result.failed.length ? 'warn' : 'success');
    await refreshFollows(controller, progress);
  });

  if (setHeaderActions) {
    const history = workbenchButton('取关记录', openUnfollowHistoryDrawer);
    const exportMenu = createDropdownMenu({
      label: '导出',
      items: ['uids', 'json', 'full'].map((key) => ({ node: headerControl(key) })),
    });
    const moreMenu = createDropdownMenu({
      label: '更多',
      items: [
        { node: history },
        { divider: true },
        ...['import', 'unfollow-by-id'].map((key) => ({ node: headerControl(key) })),
      ],
    });
    for (const key of ['import', 'unfollow-by-id']) el(key).hidden = true;
    moreMenu.trigger.addEventListener('click', () => {
      history.textContent = '取关记录 (' + unfollowHistoryStore.count() + ')';
    });
    listHeaderNodes = [headerControl('scan-activity'), exportMenu.el, moreMenu.el];
    view.querySelector('[data-header-staging]')?.remove();
    syncTopbarActionsForTab();
  }

  renderGroupRail();
  renderFollows();
  initialLoadTask = runFollowTask('读取关注列表', (controller, progress) => refreshFollows(controller, progress, false), true);

  const search = view.querySelector('[data-filter="includeKeyword"]');
  return {
    onOpen(options) {
      if (options?.tab) activateSubTab(options.tab);
    },
    focusSearch() {
      if (activeSubTab !== 'list') return false;
      search.focus();
      search.select();
      return true;
    },
    selectAll() {
      if (activeSubTab !== 'list') return false;
      const list = visibleFollows();
      if (!list.length) return false;
      list.forEach((user) => checked.add(String(user.mid)));
      renderFollows();
      return true;
    },
    clearSelection() {
      if (activeSubTab !== 'list' || (!checked.size && !onlySelected)) return false;
      el('clear').click();
      return true;
    },
  };
}
