import { loadFollowings } from '../../modules/follow.js';
import {
  applyFollowGroupingPlan,
  buildFollowAiGroupingPrompt,
  buildFollowingsAiCSV,
  buildFollowingsAiJSON,
  enrichFollowingsForExport,
  filterFollowingsByScope,
  prepareFollowGroupingPlan,
  validateFollowGroupingPlan,
} from '../../modules/follow-classifier.js';
import { createPauseController } from '../../core/http.js';
import { copyToClipboard, downloadTextFile } from '../../core/utils.js';
import { gmStore } from '../../core/storage.js';
import { ICONS } from '../icons.js';
import {
  bindJsonDropInput, confirmDialog, createProgressPanel, runWorkbenchTask, showToast,
} from '../components.js';

export function mountFollowAiPanel(panel, { view, getOwner, getPendingInitialTask, onSelfFollowMutated }) {
  panel.innerHTML = `
    <div class="bsm-panel-scroll">
      <div class="bsm-context-banner" data-other-uid-banner hidden></div>
      <div class="bsm-step-grid">
        <section class="bsm-step-card">
          <div class="bsm-step-header">
            <span class="bsm-step-badge">1</span>
            <div>
              <div class="bsm-step-title">导出关注与 AI 提示词</div>
              <div class="bsm-step-desc">导出当前账号的关注清单并复制提示词，交给 AI 生成分组方案</div>
            </div>
          </div>
          <label class="bsm-field">
            <span>导出范围</span>
            <select class="bsm-select" data-follow-scope aria-label="关注 AI 导出范围">
              <option value="all">正在读取关注列表...</option>
            </select>
          </label>
          <div class="bsm-muted" style="font-size:12px;" data-follow-status role="status"></div>
          <label class="bsm-inline-check">
            <input type="checkbox" data-follow-extended>
            附带 UP 主投稿分区、最近投稿与动态活跃时间（带 7 天缓存）
          </label>
          <label class="bsm-field">
            <span>本次补全上限（留空或 0 表示不限，首次建议 30~50 防风控）</span>
            <input class="bsm-input" type="number" min="0" placeholder="不限" data-follow-extend-limit disabled>
          </label>
          <div class="bsm-row bsm-wrap">
            <button type="button" class="bsm-btn bsm-btn-blue" data-follow-export-csv>${ICONS.download} 导出 CSV</button>
            <button type="button" class="bsm-btn" data-follow-export-json>${ICONS.download} 导出 JSON</button>
          </div>
          <div class="bsm-step-divider"></div>
          <div class="bsm-row bsm-wrap">
            <button type="button" class="bsm-btn" data-follow-copy-prompt>${ICONS.copy} 复制 AI 提示词</button>
            <button type="button" class="bsm-btn bsm-btn-ghost" data-follow-refresh>${ICONS.refresh} 刷新关注数据</button>
          </div>
          <div class="bsm-export-fallback" data-follow-export-output hidden>
            <span data-follow-export-info role="status"></span>
            <div class="bsm-row bsm-wrap">
              <a class="bsm-btn bsm-btn-sm bsm-btn-blue" data-follow-manual-download rel="noopener">手动下载文件</a>
              <button type="button" class="bsm-btn bsm-btn-sm" data-follow-copy-content>复制全部内容</button>
            </div>
          </div>
        </section>

        <section class="bsm-step-card">
          <div class="bsm-step-header">
            <span class="bsm-step-badge is-blue">2</span>
            <div>
              <div class="bsm-step-title">导入关注分组 JSON</div>
              <div class="bsm-step-desc">支持多分组聚合不覆盖，缺失的自定义分组将自动新建</div>
            </div>
          </div>
          <div class="bsm-file-dropzone" data-follow-dropzone>
            <div class="bsm-file-dropzone-row">
              <div class="bsm-row">
                <button type="button" class="bsm-btn bsm-btn-sm" data-follow-pick-file>${ICONS.upload} 选择 JSON 文件</button>
                <span class="bsm-file-dropzone-hint" data-follow-file-label>或将 .json 文件拖入此处 / 直接粘贴</span>
              </div>
              <input type="file" accept=".json,application/json" data-follow-file hidden>
            </div>
            <textarea rows="7" class="bsm-textarea" data-follow-plan placeholder="粘贴 AI 生成的关注分组 JSON，或拖入 .json 文件..." spellcheck="false"></textarea>
          </div>
          <div class="bsm-row bsm-wrap">
            <label>写入方式 <select class="bsm-select" data-follow-mode>
              <option value="move">覆盖原分组（移动）</option>
              <option value="copy">保留原分组（追加/复制）</option>
            </select></label>
            <button type="button" class="bsm-btn bsm-btn-blue" data-follow-preview>预览分组</button>
            <button type="button" class="bsm-btn bsm-btn-primary" data-follow-apply disabled>确认导入</button>
          </div>
          <div class="bsm-import-report" data-follow-summary role="status"></div>
          <section class="bsm-result-box" data-follow-result hidden>
            <h4>关注分组导入结果</h4>
            <div data-follow-result-text role="status" aria-live="polite"></div>
            <details data-follow-errors hidden><summary>查看错误详情</summary><ul></ul></details>
            <div class="bsm-row bsm-wrap">
              <button type="button" class="bsm-btn bsm-btn-sm" data-follow-download>下载未导入 JSON</button>
              <button type="button" class="bsm-btn bsm-btn-sm bsm-btn-primary" data-follow-retry>重试未导入分组</button>
            </div>
          </section>
        </section>
      </div>
    </div>
  `;

  const el = (key) => panel.querySelector('[data-' + key + ']');
  const followScope = el('follow-scope');
  const followPlanInput = el('follow-plan');
  const followModeSelect = el('follow-mode');
  const followExtendedCheck = el('follow-extended');
  const followExtendLimit = el('follow-extend-limit');
  const followExportOutput = el('follow-export-output');
  const followExportInfo = el('follow-export-info');
  const followManualDownload = el('follow-manual-download');
  const followCopyContent = el('follow-copy-content');
  const otherBanner = el('other-uid-banner');

  let owner = '';
  let followModel = null;
  let followPreview = null;
  let followLastResult = null;
  let lastFollowExportBlobUrl = '';
  let lastFollowExportContent = '';

  const followQueueKey = () => 'bsm:follow-ai-import:pending:' + owner;

  function runPanelTask(label, task) {
    const controller = createPauseController();
    const progress = createProgressPanel(label, controller);
    return runWorkbenchTask(view, () => task(controller, progress), { progress });
  }

  followManualDownload.addEventListener('click', (e) => e.stopPropagation());
  followCopyContent.onclick = async () => {
    if (!lastFollowExportContent) return;
    if (await copyToClipboard(lastFollowExportContent)) {
      showToast('已复制导出内容到剪贴板，可直接粘贴给 AI', 'success');
    } else {
      showToast('复制失败，请点击「手动下载文件」', 'error');
    }
  };

  function setLastFollowExportFile(filename, content, mime, count) {
    if (lastFollowExportBlobUrl) URL.revokeObjectURL(lastFollowExportBlobUrl);
    const blob = new Blob([content], { type: mime });
    lastFollowExportBlobUrl = URL.createObjectURL(blob);
    lastFollowExportContent = content;
    followManualDownload.href = lastFollowExportBlobUrl;
    followManualDownload.download = filename;
    const kb = (blob.size / 1024).toFixed(1);
    followExportInfo.textContent = `已生成：${filename}（${kb} KB，共 ${count} 人，若未自动下载请点下方按钮）`;
    followExportOutput.hidden = false;
  }

  followExtendedCheck.onchange = () => {
    followExtendLimit.disabled = !followExtendedCheck.checked;
  };

  function clearFollowPreview() {
    followPreview = null;
    el('follow-apply').disabled = true;
    el('follow-summary').textContent = '';
  }

  function populateFollowScopeOptions(data) {
    const all = data.followings || [];
    const currentScope = followScope.value || 'all';
    const ungroupedCount = filterFollowingsByScope(all, 'ungrouped').length;
    const specialCount = filterFollowingsByScope(all, 'special').length;
    const whisperCount = filterFollowingsByScope(all, 'whisper').length;
    const customGroups = (data.groups || []).filter((g) => Number(g.tagid) > 0);
    const entries = [
      [`全部关注（${all.length}）`, 'all'],
      [`仅未分组（${ungroupedCount}）`, 'ungrouped'],
      [`特别关注（${specialCount}）`, 'special'],
      [`悄悄关注（${whisperCount}）`, 'whisper'],
      ...customGroups.map((g) => {
        const cnt = filterFollowingsByScope(all, String(g.tagid)).length;
        return [`${g.name}（${cnt}）`, String(g.tagid)];
      }),
    ];
    followScope.replaceChildren(...entries.map(([label, value]) => new Option(label, value)));
    followScope.value = entries.some(([, value]) => value === currentScope) ? currentScope : 'all';
    el('follow-status').textContent = `当前账号 UID ${data.uid} · 已加载 ${all.length} 位关注，${customGroups.length} 个自定义分组${data.fromCache ? '（缓存）' : ''}`;
  }

  function renderFollowResult() {
    el('follow-result').hidden = !followLastResult;
    if (!followLastResult) return;
    const { updated, skippedUnfollowed, failed, createdGroups = [], cancelled, errors = [] } = followLastResult;
    const createdText = createdGroups.length ? `，新建分组 ${createdGroups.length} 个（${createdGroups.join('、')}）` : '';
    el('follow-result-text').textContent =
      (cancelled ? '已中止。' : '') +
      `已更新 ${updated} 位 UP 主分组${createdText}，跳过未关注 ${skippedUnfollowed} 人，待重试 ${failed} 人。`;
    el('follow-download').hidden = !failed;
    el('follow-retry').hidden = !failed;
    const details = el('follow-errors');
    details.hidden = !errors.length;
    details.querySelector('ul').replaceChildren(...errors.map(({ group, message }) => {
      const li = document.createElement('li');
      li.textContent = group ? group + '：' + message : message;
      return li;
    }));
  }

  function syncSelfModel(data) {
    if (!data?.isSelf || !data.uid) return;
    owner = String(data.uid);
    followModel = data;
    followLastResult = gmStore.get(followQueueKey(), followLastResult);
    populateFollowScopeOptions(followModel);
    renderFollowResult();
  }

  function setViewingContext({ isSelf, viewingUid, selfUid }) {
    const showNotice = Boolean(!isSelf && viewingUid);
    otherBanner.hidden = !showNotice;
    if (showNotice) {
      const targetSelf = selfUid || owner || '当前登录账号';
      otherBanner.textContent = `当前关注列表正在查看他人空间（UID ${viewingUid}）。AI 分组固定操作本人账号（${targetSelf}），不会改变列表页的浏览对象。`;
    }
  }

  async function ensureFollowModel(controller, progress, force = false) {
    const mid = String(await getOwner());
    owner = mid;
    followLastResult = gmStore.get(followQueueKey(), followLastResult);
    renderFollowResult();
    if (!force && followModel && String(followModel.uid) === mid) {
      populateFollowScopeOptions(followModel);
      return followModel;
    }
    followModel = await loadFollowings({
      uid: mid,
      force,
      controller,
      onProgress: ({ current, total }) => progress?.update(`读取本人关注 ${current}/${total}`, current, total),
    });
    populateFollowScopeOptions(followModel);
    return followModel;
  }

  function ensureLoaded() {
    if (followModel) return;
    const startInit = () => {
      if (!followModel) {
        void runPanelTask('读取关注列表', (controller, progress) => ensureFollowModel(controller, progress, false));
      }
    };
    const pendingTask = getPendingInitialTask?.();
    if (view.dataset.busy && pendingTask) {
      void pendingTask.finally(startInit);
    } else {
      startInit();
    }
  }

  async function runFollowExport(format, controller, progress) {
    const data = await ensureFollowModel(controller, progress, false);
    const scope = followScope.value || 'all';
    const targetUsers = filterFollowingsByScope(data.followings, scope);
    if (!targetUsers.length) throw new Error('当前导出范围内没有关注 UP 主');

    let extendedMap = new Map();
    let enrichInfo = null;
    if (followExtendedCheck.checked) {
      const rawLimit = Number(followExtendLimit.value);
      const maxFetch = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : Infinity;
      enrichInfo = await enrichFollowingsForExport(targetUsers, {
        concurrency: 1,
        delayRange: [800, 1500],
        maxFetch,
        maxConsecutiveFailures: 3,
        includeDynamic: true,
        requireActivity: true,
        controller,
        onProgress: ({ current, total, cached, fetched, failed, stopReason }) => {
          const suffix = stopReason === 'rate_limit'
            ? '（已触发限流并熔断）'
            : stopReason === 'consecutive_failures'
              ? '（连续失败已熔断）'
              : stopReason === 'limit_reached'
                ? '（已达本次补全上限）'
                : (failed ? `，失败 ${failed}` : '');
          progress.update(`读取 UP 主投稿信息 ${current}/${total}（缓存 ${cached}，新抓取 ${fetched}）${suffix}`, current, total);
        },
      });
      extendedMap = enrichInfo.extendedMap;
    }

    await controller.waitIfPaused();
    const scopeSuffix = scope === 'all' ? 'all' : scope;
    let filename = '';
    let content = '';
    let mime = '';
    if (format === 'csv') {
      filename = `bilibili_followings_${scopeSuffix}.csv`;
      content = '\uFEFF' + buildFollowingsAiCSV(targetUsers, data.tagMap, extendedMap);
      mime = 'text/csv;charset=utf-8';
    } else {
      filename = `bilibili_followings_${scopeSuffix}.json`;
      const jsonObj = buildFollowingsAiJSON(targetUsers, data.tagMap, extendedMap, { uid: data.uid, scope });
      content = JSON.stringify(jsonObj, null, 2);
      mime = 'application/json;charset=utf-8';
    }
    setLastFollowExportFile(filename, content, mime, targetUsers.length);
    downloadTextFile(filename, content, mime);

    if (enrichInfo?.stopReason === 'rate_limit') {
      showToast(`触发 B 站限流已自动熔断并生成 ${filename}（新补全 ${enrichInfo.fetched} 人，缓存 ${enrichInfo.cached} 人，剩余 ${enrichInfo.remainingUncached} 人稍后可继续导出补全）`, 'warn', 6000);
    } else if (enrichInfo?.stopReason === 'consecutive_failures') {
      showToast(`连续请求失败已自动熔断并生成 ${filename}（新补全 ${enrichInfo.fetched} 人，缓存 ${enrichInfo.cached} 人，剩余 ${enrichInfo.remainingUncached} 人稍后可重试）`, 'warn', 6000);
    } else if (enrichInfo?.stopReason === 'limit_reached') {
      showToast(`已生成 ${filename}（共 ${targetUsers.length} 人，本次补全 ${enrichInfo.fetched} 人，缓存 ${enrichInfo.cached} 人，剩余 ${enrichInfo.remainingUncached} 人下次导出自动续传）`, 'success', 5500);
    } else {
      showToast(`已导出 ${targetUsers.length} 位关注 UP 主 → ${filename}`, 'success', 4500);
    }
  }

  el('follow-refresh').onclick = () => runPanelTask('刷新关注数据', async (controller, progress) => {
    clearFollowPreview();
    const fresh = await ensureFollowModel(controller, progress, true);
    onSelfFollowMutated?.(fresh);
    showToast('已刷新关注列表与分组', 'success');
  });
  el('follow-export-csv').onclick = () => runPanelTask('导出关注 CSV', (controller, progress) => runFollowExport('csv', controller, progress));
  el('follow-export-json').onclick = () => runPanelTask('导出关注 JSON', (controller, progress) => runFollowExport('json', controller, progress));
  el('follow-copy-prompt').onclick = async () => {
    const existingNames = (followModel?.groups || []).filter((g) => Number(g.tagid) > 0).map((g) => g.name);
    if (await copyToClipboard(buildFollowAiGroupingPrompt(existingNames))) {
      showToast('已复制关注 AI 分组提示词', 'success');
    } else {
      showToast('复制失败，请检查剪贴板权限', 'error');
    }
  };

  followPlanInput.oninput = clearFollowPreview;
  followModeSelect.onchange = clearFollowPreview;
  bindJsonDropInput({
    view,
    dropZone: el('follow-dropzone'),
    textarea: followPlanInput,
    fileInput: el('follow-file'),
    triggerBtn: el('follow-pick-file'),
    fileLabelEl: el('follow-file-label'),
    onTextLoaded: () => {
      clearFollowPreview();
      el('follow-apply').disabled = !followPreview;
    },
  });

  el('follow-preview').onclick = () => runPanelTask('预览关注分组', async (controller, progress) => {
    clearFollowPreview();
    const data = await ensureFollowModel(controller, progress, false);
    const plan = JSON.parse(followPlanInput.value.replace(/^\uFEFF/, '').trim());
    if (plan.mode === 'move' || plan.mode === 'copy') followModeSelect.value = plan.mode;
    const { groups, invalidUidCount } = validateFollowGroupingPlan(plan);
    const prepared = prepareFollowGroupingPlan(groups, data.followings, data.groups);

    const lines = prepared.groups.map((g) => {
      const tag = g.exists ? '复用分组' : '新建分组';
      const skip = g.unfollowedUids.length ? `，未关注跳过 ${g.unfollowedUids.length} 人` : '';
      return `${g.name}（${tag}）：匹配 ${g.matchedUids.length} 人${skip}`;
    });
    if (prepared.multiGroupUserCount > 0) {
      lines.push(`其中 ${prepared.multiGroupUserCount} 位 UP 主归属多个分组，将合并一次性写入避免覆盖。`);
    }
    if (prepared.unfollowedUids.length > 0) {
      lines.push(`共 ${prepared.unfollowedUids.length} 个 UID 当前未关注，将自动跳过。`);
    }
    if (invalidUidCount > 0) {
      lines.push(`跳过 ${invalidUidCount} 个格式无效的 UID。`);
    }
    if (prepared.newGroupNames.length > 0) {
      lines.push(`将新建 ${prepared.newGroupNames.length} 个分组（导入后自定义分组共 ${prepared.totalCustomGroupsAfter} 个）。`);
    }
    el('follow-summary').textContent = lines.join('\n') || '方案中没有可写入的关注分组。';
    if (prepared.matchedUserCount > 0) {
      followPreview = { prepared, mode: followModeSelect.value };
      el('follow-apply').disabled = false;
    }
  }).then(() => { el('follow-apply').disabled = !followPreview; });

  async function executeFollowImport(prepared, mode, controller, progress) {
    const result = await applyFollowGroupingPlan(prepared, {
      mode,
      controller,
      onProgress: ({ current, total }) => progress.update(`写入关注分组 ${current}/${total}`, current, total),
    });
    followLastResult = result;
    if (result.failed) gmStore.set(followQueueKey(), result);
    else gmStore.del(followQueueKey());
    renderFollowResult();
    const fresh = await ensureFollowModel(controller, progress, true);
    onSelfFollowMutated?.(fresh);
  }

  el('follow-apply').onclick = () => runPanelTask('导入关注分组', async (controller, progress) => {
    if (!followPreview) return;
    const modeLabel = followPreview.mode === 'copy' ? '保留原分组并追加到新分组' : '覆盖原分组（移动）';
    const ok = await confirmDialog(
      '确认导入关注分组',
      `将按「${modeLabel}」更新 ${followPreview.prepared.matchedUserCount} 位 UP 主的分组${followPreview.prepared.newGroupNames.length ? `，并新建 ${followPreview.prepared.newGroupNames.length} 个分组` : ''}。`,
      { confirmText: '开始导入' },
    );
    if (!ok) return;
    await executeFollowImport(followPreview.prepared, followPreview.mode, controller, progress);
    clearFollowPreview();
  });

  el('follow-retry').onclick = () => runPanelTask('重试未导入关注分组', async (controller, progress) => {
    followLastResult = gmStore.get(followQueueKey(), followLastResult);
    if (!followLastResult?.failed || !followLastResult?.retryPlan?.groups?.length) {
      renderFollowResult();
      return;
    }
    const data = await ensureFollowModel(controller, progress, true);
    const { groups } = validateFollowGroupingPlan(followLastResult.retryPlan);
    const prepared = prepareFollowGroupingPlan(groups, data.followings, data.groups);
    await executeFollowImport(prepared, followLastResult.retryPlan.mode || 'move', controller, progress);
  });

  el('follow-download').onclick = () => {
    if (!followLastResult?.failed || !followLastResult?.retryPlan) return;
    downloadTextFile(
      'bilibili_未导入关注分组.json',
      JSON.stringify(followLastResult.retryPlan, null, 2),
      'application/json;charset=utf-8',
    );
  };

  return { syncSelfModel, setViewingContext, ensureLoaded };
}
