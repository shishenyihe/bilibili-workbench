import {
  applyGroupingPlan, backupFavFolder, buildAiGroupingPrompt, buildCSVText, buildGroupingRetryPlan, enrichVideoDetails,
  getFavVideos, getUserFavLists, loadGroupingPlan, prepareGroupingPlan, readTagsForExport, runZoneClassification,
  sortVideosByFavTimeAsc, validateGroupingPlan,
} from '../../modules/fav-classifier.js';
import { exportAllFolders, exportSingleFolderJSON } from '../../modules/fav-manager.js';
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
import { copyToClipboard, downloadTextFile, getCurrentFavFidFromURL } from '../../core/utils.js';
import { gmStore, settingsStore } from '../../core/storage.js';
import { confirmDialog, createProgressPanel, runWorkbenchTask, setWorkbenchOptions, showToast } from '../components.js';

export function mountClassifierView(view, { getOwner }) {
  view.innerHTML = `
    <div class="bsm-tabs bsm-view-toolbar bsm-classifier-tabs" aria-label="分类方式">
      <button type="button" class="bsm-tab active" data-tab="ai" aria-pressed="true">收藏 AI 分组</button>
      <button type="button" class="bsm-tab" data-tab="follow-ai" aria-pressed="false">关注 AI 分组</button>
      <button type="button" class="bsm-tab" data-tab="zones" aria-pressed="false">按分区分类</button>
    </div>
    <div class="bsm-view-body">
    <section data-panel="ai">
      <div class="bsm-section">
        <h3>导出收藏供 AI 分组</h3>
        <label>来源收藏夹 <select class="bsm-select" data-source aria-label="AI 分组来源收藏夹"></select></label>
        <div class="bsm-row bsm-wrap">
          <label><input type="checkbox" data-tags> 包含视频标签</label>
          <button type="button" class="bsm-btn" data-export>导出 CSV</button>
          <button type="button" class="bsm-btn" data-export-json>导出 JSON</button>
          <button type="button" class="bsm-btn" data-export-all>导出全部 CSV</button>
          <button type="button" class="bsm-btn" data-export-all-json>导出全部 JSON</button>
          <button type="button" class="bsm-btn" data-copy-prompt>复制 AI 提示词</button>
          <button type="button" class="bsm-btn" data-refresh>刷新收藏夹</button>
        </div>
      </div>
      <div class="bsm-section" data-import-card>
        <h3>导入分组 JSON（兼容 v1/v2 分组方案与导出 JSON，自动按收藏时间从旧到新写入）</h3>
        <label class="bsm-field">选择 JSON 文件 <input type="file" accept=".json,application/json" data-file></label>
        <label class="bsm-field">或粘贴、拖入 JSON <textarea rows="6" class="bsm-textarea" data-plan spellcheck="false"></textarea></label>
        <div class="bsm-row bsm-wrap">
          <label>新建收藏夹 <select class="bsm-select" data-privacy><option value="1">私密</option><option value="0">公开</option></select></label>
          <label><input type="checkbox" data-strict-order> 严格逐条保序（~1.1s/条）</label>
          <button type="button" class="bsm-btn bsm-btn-blue" data-preview>预览分组</button>
          <button type="button" class="bsm-btn bsm-btn-primary" data-apply disabled>确认导入</button>
        </div>
        <div class="bsm-import-report" data-summary role="status"></div>
      </div>
      <section class="bsm-section" data-result hidden>
        <h3>导入结果</h3>
        <div data-result-text role="status" aria-live="polite"></div>
        <details data-errors hidden><summary>查看错误详情</summary><ul></ul></details>
        <div class="bsm-row bsm-wrap">
          <button type="button" class="bsm-btn" data-download>下载未导入 JSON</button>
          <button type="button" class="bsm-btn bsm-btn-primary" data-retry>重试未导入视频</button>
        </div>
      </section>
    </section>
    <section data-panel="follow-ai" hidden>
      <div class="bsm-section">
        <h3>导出关注供 AI 分组</h3>
        <div class="bsm-row bsm-wrap">
          <label>导出范围 <select class="bsm-select" data-follow-scope aria-label="关注 AI 导出范围"><option value="all">正在读取关注列表...</option></select></label>
          <span data-follow-status role="status"></span>
        </div>
        <div class="bsm-row bsm-wrap">
          <label><input type="checkbox" data-follow-extended> 附带 UP 主投稿分区、最近投稿与动态活跃时间（带 7 天缓存）</label>
          <label>本次补全上限 <input class="bsm-input bsm-count-input" type="number" min="0" placeholder="不限" title="留空或 0 表示不限，建议首次填 30~50 分批补全防风控" data-follow-extend-limit disabled></label>
          <button type="button" class="bsm-btn" data-follow-export-csv>导出 CSV</button>
          <button type="button" class="bsm-btn" data-follow-export-json>导出 JSON</button>
          <button type="button" class="bsm-btn" data-follow-copy-prompt>复制 AI 提示词</button>
          <button type="button" class="bsm-btn" data-follow-refresh>刷新关注数据</button>
        </div>
        <div class="bsm-row bsm-wrap" data-follow-export-output hidden>
          <span data-follow-export-info role="status"></span>
          <a class="bsm-btn bsm-btn-sm bsm-btn-blue" data-follow-manual-download rel="noopener">手动下载文件</a>
          <button type="button" class="bsm-btn bsm-btn-sm" data-follow-copy-content>复制全部内容</button>
        </div>
      </div>
      <div class="bsm-section">
        <h3>导入关注分组 JSON（支持多分组不覆盖，自动新建缺失分组）</h3>
        <label class="bsm-field">选择 JSON 文件 <input type="file" accept=".json,application/json" data-follow-file></label>
        <label class="bsm-field">或粘贴、拖入 JSON <textarea rows="6" class="bsm-textarea" data-follow-plan spellcheck="false"></textarea></label>
        <div class="bsm-row bsm-wrap">
          <label>写入方式 <select class="bsm-select" data-follow-mode>
            <option value="move">覆盖原分组（移动）</option>
            <option value="copy">保留原分组（追加/复制）</option>
          </select></label>
          <button type="button" class="bsm-btn bsm-btn-blue" data-follow-preview>预览分组</button>
          <button type="button" class="bsm-btn bsm-btn-primary" data-follow-apply disabled>确认导入</button>
        </div>
        <div class="bsm-import-report" data-follow-summary role="status"></div>
      </div>
      <section class="bsm-section" data-follow-result hidden>
        <h3>关注分组导入结果</h3>
        <div data-follow-result-text role="status" aria-live="polite"></div>
        <details data-follow-errors hidden><summary>查看错误详情</summary><ul></ul></details>
        <div class="bsm-row bsm-wrap">
          <button type="button" class="bsm-btn" data-follow-download>下载未导入 JSON</button>
          <button type="button" class="bsm-btn bsm-btn-primary" data-follow-retry>重试未导入分组</button>
        </div>
      </section>
    </section>
    <section class="bsm-section" data-panel="zones" hidden>
      <label>来源收藏夹 <select class="bsm-select" data-zone-source aria-label="分区分类来源收藏夹"></select></label>
      <div class="bsm-row bsm-wrap">
        <label>分类粒度 <select class="bsm-select" data-granularity><option value="main">主分区</option><option value="sub">子分区</option></select></label>
        <label>操作 <select class="bsm-select" data-mode><option value="copy">复制</option><option value="move">移动</option></select></label>
        <label>新建收藏夹 <select class="bsm-select" data-zone-privacy><option value="0">公开</option><option value="1">私密</option></select></label>
        <label>开始序号 <input class="bsm-input bsm-count-input" type="number" min="1" value="1" data-start></label>
        <label>处理上限 <input class="bsm-input bsm-count-input" type="number" min="1" data-count></label>
        <label><input type="checkbox" data-skip-details> 跳过分区详情读取</label>
      </div>
      <label class="bsm-field">自定义分组（每行：分组名 = 分区1, 分区2）
        <textarea rows="3" class="bsm-textarea" data-custom></textarea>
      </label>
      <div class="bsm-row bsm-wrap">
        <label><input type="checkbox" data-reuse checked> 复用已有同名自定义收藏夹</label>
        <label><input type="checkbox" data-auto checked> 自动分类其余视频</label>
        <label>备份收藏夹 <select class="bsm-select" data-backup-privacy><option value="1">私密</option><option value="0">公开</option></select></label>
      </div>
      <div class="bsm-row bsm-wrap">
        <button type="button" class="bsm-btn bsm-btn-primary" data-classify>执行分类</button>
        <button type="button" class="bsm-btn" data-backup>备份当前收藏夹</button>
        <button type="button" class="bsm-btn" data-refresh>刷新收藏夹</button>
      </div>
      <div data-zone-report role="status"></div>
    </section>
    </div>
  `;
  const el = (key) => view.querySelector('[data-' + key + ']');
  const input = el('plan');
  const privacy = el('privacy');
  const source = el('source');
  const zoneSource = el('zone-source');
  let owner = '';
  let preview = null;
  let lastResult = null;
  const queueKey = () => 'bsm:ai-import:pending:' + owner;
  const followQueueKey = () => 'bsm:follow-ai-import:pending:' + owner;
  let followModel = null;
  let followPreview = null;
  let followLastResult = null;
  let initialFoldersTask = null;

  privacy.value = String(settingsStore.get('defaultAiImportPrivacy'));
  el('zone-privacy').value = String(settingsStore.get('defaultClassifyPrivacy'));
  el('backup-privacy').value = String(settingsStore.get('defaultBackupPrivacy'));
  el('granularity').value = settingsStore.get('useMainZone') ? 'main' : 'sub';
  el('skip-details').checked = settingsStore.get('skipDetailFetch');
  el('count').value = settingsStore.get('maxProcessCount');

  function renderResult() {
    el('result').hidden = !lastResult;
    if (!lastResult) return;
    const { copied, restored, existing, failed, cancelled, interrupted, errors } = lastResult;
    el('result-text').textContent = interrupted
      ? `上次导入未完成核对，有 ${failed} 条待核对或重试。`
      : (cancelled ? '已中止。' : '') + `已复制 ${copied} 条，已恢复 ${restored} 条，原已收藏 ${existing} 条，待重试 ${failed} 条。`;
    el('download').hidden = !failed;
    el('retry').hidden = !failed;
    const details = el('errors');
    details.hidden = !errors.length;
    details.querySelector('ul').replaceChildren(...errors.map(({ group, message }) => {
      const li = document.createElement('li');
      li.textContent = group ? group + '：' + message : message;
      return li;
    }));
  }

  function clearPreview() {
    preview = null;
    el('apply').disabled = true;
    el('summary').textContent = '';
  }

  async function refreshFolders() {
    const mid = await getOwner();
    lastResult = gmStore.get('bsm:ai-import:pending:' + mid, mid === owner ? lastResult : null);
    owner = mid;
    renderResult();
    const folders = await getUserFavLists(owner);
    const options = folders.map((folder) => [folder.title + '（' + (folder.media_count ?? 0) + '）', folder.id]);
    for (const select of [source, zoneSource]) {
      setWorkbenchOptions(select, options, '选择收藏夹');
      if (!select.value && options.length) {
        select.value = folders.find((folder) => String(folder.id) === getCurrentFavFidFromURL())?.id ?? folders[0].id;
      }
    }
  }

  function runClassifierTask(label, task) {
    const controller = createPauseController();
    const progress = createProgressPanel(label, controller);
    return runWorkbenchTask(view, () => task(controller, progress), { progress });
  }

  function loadPreview(sources, controller, progress, recoverMissing = false) {
    return loadGroupingPlan(sources, {
      mid: owner,
      controller,
      recoverMissing,
      onProgress: ({ current, total }) => progress.update(`读取来源收藏夹 ${current}/${total}`, current, total),
    });
  }

  async function lockImport(task) {
    if (!navigator.locks) return task();
    return navigator.locks.request(queueKey(), { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('另一标签页正在导入，请等待导入结束');
      return task();
    });
  }

  async function applyImport(sources, selectedPrivacy, controller, progress, prepared, isRetry = false) {
    if (controller.cancelled) return;
    const fallback = prepared ?? prepareGroupingPlan(sources, new Map());
    const total = fallback.groups.reduce((sum, group) => sum + group.items.length, 0);
    const interrupted = {
      copied: 0, restored: 0, existing: 0, failed: total, interrupted: true, errors: [],
      retryPlan: buildGroupingRetryPlan(fallback.groups, selectedPrivacy),
    };
    gmStore.set(queueKey(), interrupted);
    try {
      const current = prepared ?? await loadPreview(sources, controller, progress, isRetry);
      lastResult = await applyGroupingPlan(current, {
        mid: owner,
        privacy: selectedPrivacy,
        strictOrder: el('strict-order').checked,
        controller,
        onProgress: ({ current: done, total: groups, groupName }) => {
          progress.update(`导入并核对 ${groupName}（${done}/${groups}）`, done, groups);
        },
      });
      if (lastResult.failed) gmStore.set(queueKey(), lastResult);
      else gmStore.del(queueKey());
    } catch (err) {
      lastResult = { ...interrupted, errors: [{ group: '', message: err.message }] };
      gmStore.set(queueKey(), lastResult);
    }
    clearPreview();
    renderResult();
  }

  function activateTab(tabName) {
    const targetTab = view.querySelector(`[data-tab="${tabName}"]`);
    if (!targetTab) return;
    for (const candidate of view.querySelectorAll('[data-tab]')) {
      const active = candidate === targetTab;
      candidate.classList.toggle('active', active);
      candidate.setAttribute('aria-pressed', String(active));
    }
    for (const panel of view.querySelectorAll('[data-panel]')) {
      panel.hidden = panel.dataset.panel !== tabName;
    }
    if (tabName === 'follow-ai' && !followModel) {
      const startFollowInit = () => {
        if (!followModel) {
          void runClassifierTask('读取关注列表', (controller, progress) => ensureFollowModel(controller, progress, false));
        }
      };
      if (view.dataset.busy && initialFoldersTask) {
        void initialFoldersTask.finally(startFollowInit);
      } else {
        startFollowInit();
      }
    }
  }

  for (const tab of view.querySelectorAll('[data-tab]')) tab.onclick = () => activateTab(tab.dataset.tab);
  for (const button of view.querySelectorAll('[data-refresh]')) {
    button.onclick = () => runWorkbenchTask(view, refreshFolders);
  }
  source.onchange = clearPreview;
  input.oninput = clearPreview;
  el('file').onchange = () => runWorkbenchTask(view, async () => {
    const file = el('file').files[0];
    if (file) {
      input.value = await file.text();
      clearPreview();
    }
    el('file').value = '';
  }).then(() => { el('apply').disabled = !preview; });

  el('preview').onclick = () => runClassifierTask('预览分组', async (controller, progress) => {
    owner = await getOwner();
    clearPreview();
    const plan = JSON.parse(input.value.replace(/^\uFEFF/, '').trim());
    const sources = validateGroupingPlan(plan, source.value);
    if (plan.privacy === 0 || plan.privacy === 1) privacy.value = String(plan.privacy);
    const prepared = await loadPreview(sources, controller, progress, plan.retry === true);
    if (controller.cancelled) return;
    const lines = prepared.groups.filter((group) => group.items.length).map((group) => {
      const missing = group.items.length - group.videos.length - group.restorableBvids.length;
      return `${group.name}：${group.videos.length} 条可复制，${group.restorableBvids.length} 条待恢复，${missing} 条在来源中未找到。`;
    });
    if (prepared.invalidBvidCount) lines.push(`跳过 ${prepared.invalidBvidCount} 个格式无效的 BV 号。`);
    const totalPending = prepared.groups.reduce((sum, g) => sum + g.videos.length + g.restorableBvids.length, 0);
    if (totalPending > 0) {
      const strictHint = el('strict-order').checked
        ? `（严格逐条保序，预计耗时约 ${Math.ceil((totalPending * 1.2) / 60)} 分钟）`
        : '（连续同源分批保序）';
      lines.push(`将按收藏时间从旧到新顺序写入，越新的在越后边${strictHint}。`);
    }
    lines.push(...prepared.errors.map(({ message }) => message));
    el('summary').textContent = lines.join('\n') || '方案中没有待导入的视频。';
    if (prepared.groups.some((group) => group.items.length)) {
      preview = { sources, prepared };
      el('apply').disabled = false;
    }
  }).then(() => { el('apply').disabled = !preview; });
  el('apply').onclick = () => runClassifierTask('导入分组', async (controller, progress) => {
    if (!preview) return;
    const selectedPrivacy = Number(privacy.value);
    await lockImport(async () => {
      const warning = gmStore.get(queueKey())?.failed ? '\n本次导入将替换之前保存的待重试记录。' : '';
      if (!await confirmDialog('确认导入分组', '将按预览结果写入目标收藏夹。' + warning, { confirmText: '开始导入' })) return;
      await applyImport(preview.sources, selectedPrivacy, controller, progress, preview.prepared);
    });
  });
  el('retry').onclick = () => runClassifierTask('重试未导入视频', (controller, progress) => lockImport(async () => {
    lastResult = gmStore.get(queueKey(), null);
    if (!lastResult?.failed) {
      renderResult();
      return;
    }
    const plan = lastResult.retryPlan;
    await applyImport(validateGroupingPlan(plan), plan.privacy, controller, progress, null, true);
  }));
  el('download').onclick = () => {
    if (!lastResult?.failed) return;
    downloadTextFile('bilibili_未导入视频.json', JSON.stringify(lastResult.retryPlan, null, 2), 'application/json;charset=utf-8');
  };

  el('export').onclick = () => runClassifierTask('导出当前收藏夹 CSV', async (controller, progress) => {
    const fid = source.value;
    if (!fid) throw new Error('请先选择来源收藏夹');
    const { videos } = await getFavVideos(fid, { controller, onProgress: ({ current, total }) => {
      progress.update(`读取收藏 ${current}/${total}`, current, total);
    } });
    if (el('tags').checked) await readTagsForExport(videos, { controller, onProgress: ({ current, total }) => {
      progress.update(`读取标签 ${current}/${total}`, current, total);
    } });
    await controller.waitIfPaused();
    downloadTextFile(`bilibili_${fid}.csv`, '\uFEFF' + buildCSVText(sortVideosByFavTimeAsc(videos), fid), 'text/csv;charset=utf-8');
  });
  el('export-json').onclick = () => runClassifierTask('导出当前收藏夹 JSON', async (controller, progress) => {
    const fid = source.value;
    if (!fid) throw new Error('请先选择来源收藏夹');
    const { info, videos } = await getFavVideos(fid, { controller, onProgress: ({ current, total }) => {
      progress.update(`读取收藏 ${current}/${total}`, current, total);
    } });
    if (el('tags').checked) await readTagsForExport(videos, { controller, onProgress: ({ current, total }) => {
      progress.update(`读取标签 ${current}/${total}`, current, total);
    } });
    await controller.waitIfPaused();
    const file = exportSingleFolderJSON(info || { id: fid, title: '收藏夹' }, videos);
    downloadTextFile(file.filename, file.content, file.mime);
  });
  el('export-all').onclick = () => runClassifierTask('导出全部收藏夹 CSV', async (controller, progress) => {
    const file = await exportAllFolders({
      mid: await getOwner(), format: 'csv', controller, includeTags: el('tags').checked,
      onProgress: ({ folderTitle, videoCurrent, videoTotal }) => {
        progress.update(`读取 ${folderTitle || '视频标签'} ${videoCurrent}/${videoTotal}`, videoCurrent, videoTotal);
      },
    });
    await controller.waitIfPaused();
    downloadTextFile(file.filename, file.content, file.mime);
  });
  el('export-all-json').onclick = () => runClassifierTask('导出全部收藏夹 JSON', async (controller, progress) => {
    const file = await exportAllFolders({
      mid: await getOwner(), format: 'json', controller, includeTags: el('tags').checked,
      onProgress: ({ folderTitle, videoCurrent, videoTotal }) => {
        progress.update(`读取 ${folderTitle || '视频标签'} ${videoCurrent}/${videoTotal}`, videoCurrent, videoTotal);
      },
    });
    await controller.waitIfPaused();
    downloadTextFile(file.filename, file.content, file.mime);
  });
  el('copy-prompt').onclick = async () => {
    if (await copyToClipboard(buildAiGroupingPrompt())) {
      showToast('已复制 AI 分类提示词', 'success');
    } else {
      showToast('复制失败，请检查剪贴板权限', 'error');
    }
  };

  async function readZoneVideos(controller, progress, limit = Infinity) {
    if (!zoneSource.value) throw new Error('请先选择来源收藏夹');
    return getFavVideos(zoneSource.value, { maxCount: limit, controller, onProgress: ({ current, total }) => {
      progress.update(`读取收藏 ${current}/${total}`, current, total);
    } });
  }

  el('classify').onclick = () => runClassifierTask('按分区分类', async (controller, progress) => {
    const start = el('start').valueAsNumber;
    const count = el('count').valueAsNumber;
    if (![start, count].every((value) => Number.isSafeInteger(value) && value > 0)) throw new Error('请填写有效的开始序号和处理上限');
    const mode = el('mode').value;
    const useMainZone = el('granularity').value === 'main';
    const customGroups = el('custom').value.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const [name, names] = line.split(/[=＝]/);
      const zones = names?.split(/[,，、]/).map((zone) => zone.trim()).filter(Boolean);
      if (!name.trim() || !zones?.length) throw new Error('自定义分组格式有误：' + line);
      return { name: name.trim(), zones, useExisting: el('reuse').checked };
    });
    const read = await readZoneVideos(controller, progress, start - 1 + count);
    const videos = read.videos.slice(start - 1);
    if (!videos.length) throw new Error('指定范围内没有视频');
    let enrichInfo = { failed: 0, rateLimited: false };
    if (!el('skip-details').checked) {
      enrichInfo = await enrichVideoDetails(videos, {
        concurrency: settingsStore.get('infoConcurrency') || 2,
        controller,
        useMainZone,
        onProgress: ({ current, total, failed, rateLimited }) => {
          const suffix = rateLimited ? '（已触发 412 限流并熔断）' : (failed ? `，失败 ${failed}` : '');
          progress.update(`读取分区详情 ${current}/${total}${suffix}`, current, total);
        },
      });
    }
    const readyCount = videos.filter((v) => !v._detailFailed && v.title !== '已失效视频' && Number(v.attr) !== 9).length;
    if (readyCount === 0) {
      throw new Error(
        enrichInfo.rateLimited
          ? '触发 B 站风控（HTTP 412），未能读取到视频分区，请等待 1~5 分钟后再试'
          : '未能获取到有效视频分区，已中止分类（避免误归入「未知分区」）',
      );
    }
    const warnLine = enrichInfo.failed
      ? `\n⚠️ 有 ${enrichInfo.failed} 条视频未能获取分区${enrichInfo.rateLimited ? '（已触发 412 限流并自动熔断）' : ''}，将自动跳过，不会误归入「未知分区」。`
      : '';
    if (!await confirmDialog('执行分区分类', `将${mode === 'move' ? '移动' : '复制'} ${readyCount} 条已获取分区的视频。${warnLine}`)) return;
    const result = await runZoneClassification({
      videos, sourceFid: zoneSource.value, mode, customGroups, useMainZone,
      autoClassifyRest: el('auto').checked, skipFailedDetails: true, privacy: Number(el('zone-privacy').value), controller,
      onProgress: ({ current, total, folderName }) => progress.update(folderName, current, total),
    });
    el('zone-report').textContent = `成功 ${result.succeeded} 条，跳过 ${result.skipped} 条，失败 ${result.failed} 条。`;
  });

  el('backup').onclick = () => runClassifierTask('备份当前收藏夹', async (controller, progress) => {
    const { videos, info } = await readZoneVideos(controller, progress);
    if (!await confirmDialog('备份当前收藏夹', `将创建新收藏夹并尝试复制 ${videos.length} 条视频。`)) return;
    const result = await backupFavFolder({
      sourceFid: zoneSource.value, sourceTitle: info?.title || '收藏夹',
      videos, controller, privacy: Number(el('backup-privacy').value),
    });
    el('zone-report').textContent = `已创建「${result.folderName}」，备份 ${result.succeeded.length} 条，失败 ${result.failed.length} 条。`;
  });

  // ==================== Follow AI Export & Grouping ====================
  const followScope = el('follow-scope');
  const followPlanInput = el('follow-plan');
  const followModeSelect = el('follow-mode');
  const followExtendedCheck = el('follow-extended');
  const followExtendLimit = el('follow-extend-limit');
  const followExportOutput = el('follow-export-output');
  const followExportInfo = el('follow-export-info');
  const followManualDownload = el('follow-manual-download');
  const followCopyContent = el('follow-copy-content');
  let lastFollowExportBlobUrl = '';
  let lastFollowExportContent = '';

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
    followExportInfo.textContent = `已生成：${filename}（${kb} KB，共 ${count} 人，若未自动下载请点右侧按钮）`;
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
    el('follow-status').textContent = `已加载 ${all.length} 位关注，${customGroups.length} 个自定义分组${data.fromCache ? '（缓存）' : ''}`;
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

  async function ensureFollowModel(controller, progress, force = false) {
    const mid = await getOwner();
    owner = mid;
    followLastResult = gmStore.get(followQueueKey(), followLastResult);
    renderFollowResult();
    if (!force && followModel && followModel.uid === mid) {
      populateFollowScopeOptions(followModel);
      return followModel;
    }
    followModel = await loadFollowings({
      uid: mid,
      force,
      controller,
      onProgress: ({ current, total }) => progress?.update(`读取关注 ${current}/${total}`, current, total),
    });
    populateFollowScopeOptions(followModel);
    return followModel;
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

  el('follow-refresh').onclick = () => runClassifierTask('刷新关注数据', async (controller, progress) => {
    clearFollowPreview();
    await ensureFollowModel(controller, progress, true);
    showToast('已刷新关注列表与分组', 'success');
  });
  el('follow-export-csv').onclick = () => runClassifierTask('导出关注 CSV', (controller, progress) => runFollowExport('csv', controller, progress));
  el('follow-export-json').onclick = () => runClassifierTask('导出关注 JSON', (controller, progress) => runFollowExport('json', controller, progress));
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
  el('follow-file').onchange = () => runWorkbenchTask(view, async () => {
    const file = el('follow-file').files[0];
    if (file) {
      followPlanInput.value = await file.text();
      clearFollowPreview();
    }
    el('follow-file').value = '';
  }).then(() => { el('follow-apply').disabled = !followPreview; });

  el('follow-preview').onclick = () => runClassifierTask('预览关注分组', async (controller, progress) => {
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
    await ensureFollowModel(controller, progress, true);
  }

  el('follow-apply').onclick = () => runClassifierTask('导入关注分组', async (controller, progress) => {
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

  el('follow-retry').onclick = () => runClassifierTask('重试未导入关注分组', async (controller, progress) => {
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

  for (const field of [input, followPlanInput]) {
    field.addEventListener('dragover', (event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      field.classList.add('bsm-drop-active');
    });
    field.addEventListener('dragleave', () => field.classList.remove('bsm-drop-active'));
    field.addEventListener('drop', (event) => {
      field.classList.remove('bsm-drop-active');
      const [file] = event.dataTransfer.files;
      if (!file) return;
      event.preventDefault();
      if (!/\.json$/i.test(file.name)) return showToast('请选择 .json 文件', 'warn');
      void runWorkbenchTask(view, async () => {
        field.value = await file.text();
        field.dispatchEvent(new Event('input'));
      });
    });
  }
  initialFoldersTask = runWorkbenchTask(view, refreshFolders);
  return {
    onOpen(options) {
      if (options?.tab) activateTab(options.tab);
    },
  };
}
