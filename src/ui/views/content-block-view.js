import { downloadTextFile, escapeHTML } from '../../core/utils.js';
import {
  BLOCK_METRICS, BLOCK_PAGES, BLOCK_RULE_TYPES, changeContentBlockRule, clearContentBlockLog,
  getContentBlockLog, isContentBlockPaused, mergeBlockRuleImport, parseBlockRuleImport,
  readContentBlock, toggleContentBlockPause, updateContentBlock, watchContentBlock,
} from '../../modules/content-block-rules.js';
import { getBlockCurrentVideo } from '../../modules/content-block.js';
import { createSegmentedTabs, showToast } from '../components.js';

export function mountContentBlockView(view, { setHeaderTabs, setHeaderStatus }) {
  view.innerHTML = `
    <div class="bsm-view-body bsm-content-block-body">
      <section class="bsm-section" data-quick-block></section>
      <section data-block-panel="rules">
        <form class="bsm-section" data-rule-form>
          <div class="bsm-form-grid">
            <label>规则类型 <select class="bsm-select" data-rule-type>${BLOCK_RULE_TYPES.map(type =>
              `<option value="${type.key}">${type.label}</option>`).join('')}</select></label>
            <label>规则内容 <textarea class="bsm-input" rows="3" required data-rule-values placeholder="每行一条"></textarea></label>
          </div>
          <div class="bsm-content-block-actions">
            <button class="bsm-btn bsm-btn-primary" type="submit">添加规则</button>
            <button class="bsm-btn" type="button" data-add-import>导入 JSON</button>
            <button class="bsm-btn" type="button" data-export>导出 JSON</button>
            <input type="file" accept=".json,application/json" data-import-file hidden>
          </div>
        </form>
        <section class="bsm-section" data-import-section hidden>
          <label>规则 JSON <textarea class="bsm-input" rows="4" data-import-json></textarea></label>
          <div class="bsm-content-block-actions">
            <button class="bsm-btn" type="button" data-preview>预览导入</button>
            <button class="bsm-btn bsm-btn-primary" type="button" data-append hidden>追加规则</button>
            <button class="bsm-btn bsm-btn-danger" type="button" data-overwrite hidden>覆盖导入类型</button>
          </div>
          <p class="bsm-content-block-status" data-import-status role="status"></p>
        </section>
        <section class="bsm-section">
          <div class="bsm-content-block-actions">
            <input type="search" class="bsm-input" placeholder="搜索规则" aria-label="搜索规则" data-rule-search>
            <select class="bsm-select" aria-label="筛选规则类型" data-rule-filter>
              <option value="">全部类型</option>
              ${BLOCK_RULE_TYPES.map(type => `<option value="${type.key}">${type.label}</option>`).join('')}
            </select>
            <button class="bsm-btn bsm-btn-danger" type="button" data-remove-selected disabled>删除所选</button>
          </div>
          <p class="bsm-content-block-status" data-rule-status role="status"></p>
          <div class="bsm-content-block-list" data-rule-list></div>
          <button class="bsm-btn" type="button" data-more-rules hidden>显示更多</button>
        </section>
      </section>
      <section data-block-panel="limits" hidden>
        <form class="bsm-section" data-limit-form>
          <p class="bsm-content-block-status">留空表示不限。页面提供数值时应用过滤条件。</p>
          <div class="bsm-content-block-limits">
            ${BLOCK_METRICS.map(({ label, min, max, step = 1 }) => `
              <fieldset>
                <legend>${label}</legend>
                <label>最小值 <input type="number" min="0" step="${step}" class="bsm-input" name="${min}"></label>
                <label>最大值 <input type="number" min="0" step="${step}" class="bsm-input" name="${max}"></label>
              </fieldset>`).join('')}
          </div>
          <div class="bsm-content-block-limits">
            <fieldset>
              <legend>隐藏指定投稿日期内的视频</legend>
              <label>起始日 <input type="date" class="bsm-input" data-published-from></label>
              <label>截止日 <input type="date" class="bsm-input" data-published-until></label>
            </fieldset>
          </div>
          <button class="bsm-btn bsm-btn-primary" type="submit">保存过滤条件</button>
          <p class="bsm-content-block-status" data-limit-status role="status"></p>
        </form>
        <form class="bsm-section" data-replace-form>
          <label>评论文字替换 <textarea class="bsm-input" rows="4" data-replacements placeholder="每行一条，例如 旧文字 => 新文字"></textarea></label>
          <button class="bsm-btn" type="submit">保存替换</button>
          <p class="bsm-content-block-status" data-replace-status role="status"></p>
        </form>
      </section>
      <section data-block-panel="pages" hidden>
        <div class="bsm-section bsm-content-block-switches" data-block-settings>
          <label class="bsm-switch-row">启用内容屏蔽 <input type="checkbox" name="enabled"></label>
          <label class="bsm-switch-row">显示条目快捷屏蔽按钮 <input type="checkbox" name="shortcuts"></label>
          <label class="bsm-switch-row">隐藏首页广告卡片和直播推广区域 <input type="checkbox" name="hideAds"></label>
          <label class="bsm-switch-row">隐藏热搜列表 <input type="checkbox" name="hideHotSearch"></label>
          <label class="bsm-switch-row">过滤首页、搜索、评论及直播列表的接口结果（实验） <input type="checkbox" name="responseFilter"></label>
          <label class="bsm-switch-row">记录当前标签页的屏蔽命中 <input type="checkbox" name="log"></label>
        </div>
        <div class="bsm-section bsm-content-block-switches" data-block-pages>
          ${Object.entries(BLOCK_PAGES).map(([key, label]) => `
            <label class="bsm-switch-row">${label} <input type="checkbox" name="${key}"></label>`).join('')}
        </div>
      </section>
      <section data-block-panel="log" hidden>
        <div class="bsm-section">
          <div class="bsm-content-block-actions">
            <button type="button" class="bsm-btn" data-refresh-log>刷新记录</button>
            <button type="button" class="bsm-btn" data-clear-log>清空记录</button>
          </div>
          <p class="bsm-content-block-status">查看当前标签页最近 100 条规则命中。</p>
          <div class="bsm-content-block-list" data-block-log></div>
        </div>
      </section>
    </div>`;
  const find = selector => view.querySelector(selector);
  const ruleType = find('[data-rule-type]');
  const ruleValues = find('[data-rule-values]');
  const search = find('[data-rule-search]');
  const filter = find('[data-rule-filter]');
  const ruleList = find('[data-rule-list]');
  const ruleStatus = find('[data-rule-status]');
  const importStatus = find('[data-import-status]');
  const importJson = find('[data-import-json]');
  const append = find('[data-append]');
  const overwrite = find('[data-overwrite]');
  const limitForm = find('[data-limit-form]');
  const publishedFrom = find('[data-published-from]');
  const publishedUntil = find('[data-published-until]');
  const replacementInput = find('[data-replacements]');
  const selected = new Map();
  let importPlan;
  let visible = 100;

  function renderLog() {
    const entries = getContentBlockLog();
    find('[data-block-log]').innerHTML = entries.length ? entries.map(entry => `
      <div class="bsm-content-block-row">
        <span>${escapeHTML(entry.subject || '页面条目')}</span>
        <small>${escapeHTML(entry.label)} · ${escapeHTML(String(entry.reason))} · ${new Date(entry.time).toLocaleTimeString()}</small>
      </div>`).join('') : '当前标签页暂无命中记录';
  }

  const tabs = createSegmentedTabs({
    ariaLabel: '内容屏蔽选项',
    tabs: [
      { id: 'pages', label: '作用页面' }, { id: 'limits', label: '过滤条件' },
      { id: 'rules', label: '规则管理' }, { id: 'log', label: '屏蔽记录' },
    ],
    onChange(id) {
      for (const panel of view.querySelectorAll('[data-block-panel]')) panel.hidden = panel.dataset.blockPanel !== id;
      if (id === 'log') renderLog();
    },
  });
  setHeaderTabs(tabs.el);
  for (const panel of view.querySelectorAll('[data-block-panel]')) panel.hidden = panel.dataset.blockPanel !== 'pages';
  const refreshQuick = mountVideoBlockPanel(find('[data-quick-block]'), () => tabs.setActive('rules'));

  function renderRules() {
    const { rules } = readContentBlock();
    const keyword = search.value.trim().toLowerCase();
    const entries = BLOCK_RULE_TYPES.flatMap(type => (rules[type.key] || []).map(value => {
      const text = Array.isArray(value) ? value.join(' + ') : value;
      return { type, value, text, id: JSON.stringify([type.key, value]) };
    }));
    const ids = new Set(entries.map(row => row.id));
    for (const id of selected.keys()) if (!ids.has(id)) selected.delete(id);
    const matches = entries.filter(({ type, text }) => (!filter.value || type.key === filter.value)
      && (!keyword || text.toLowerCase().includes(keyword) || type.label.includes(keyword)));
    ruleStatus.textContent = `共 ${entries.length} 条 · 匹配 ${matches.length} 条 · 已选 ${selected.size} 条`;
    setHeaderStatus(`${entries.length} 条规则`);
    find('[data-remove-selected]').disabled = !selected.size;
    find('[data-more-rules]').hidden = matches.length <= visible;
    ruleList.replaceChildren();
    if (!matches.length) {
      ruleList.textContent = entries.length ? '没有匹配的规则' : '添加关键词、UID 或 BV 号开始屏蔽';
      return;
    }
    for (const { type, value, text, id } of matches.slice(0, visible)) {
      const row = document.createElement('label');
      row.className = 'bsm-content-block-row';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selected.has(id);
      check.onchange = () => {
        if (check.checked) selected.set(id, { key: type.key, value });
        else selected.delete(id);
        ruleStatus.textContent = `共 ${entries.length} 条 · 匹配 ${matches.length} 条 · 已选 ${selected.size} 条`;
        find('[data-remove-selected]').disabled = !selected.size;
      };
      const label = document.createElement('span');
      label.textContent = text;
      const detail = document.createElement('small');
      detail.textContent = type.label;
      row.append(check, label, detail);
      ruleList.append(row);
    }
  }

  function renderSettings() {
    const settings = readContentBlock();
    for (const input of view.querySelectorAll('[data-block-settings] input')) input.checked = settings[input.name];
    for (const input of view.querySelectorAll('[data-block-pages] input')) input.checked = settings.pages[input.name];
    for (const input of limitForm.querySelectorAll('input[name]')) input.value = settings.limits[input.name] ?? '';
    const localDate = time => {
      if (!Number.isFinite(time)) return '';
      const date = new Date(time);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    };
    publishedFrom.value = localDate(settings.limits.blockPublishedFrom);
    publishedUntil.value = localDate(settings.limits.blockPublishedUntil - 1);
    replacementInput.value = settings.replacements.map(([from, to]) => `${from} => ${to}`).join('\n');
  }

  function resetPreview() {
    importPlan = null;
    append.hidden = overwrite.hidden = true;
    importStatus.textContent = '';
  }

  ruleType.onchange = () => {
    const type = BLOCK_RULE_TYPES.find(entry => entry.key === ruleType.value);
    ruleValues.placeholder = type.mode === 'combination' ? '每行一组，标签用逗号分隔' : '每行一条';
  };
  find('[data-rule-form]').onsubmit = event => {
    event.preventDefault();
    const type = BLOCK_RULE_TYPES.find(entry => entry.key === ruleType.value);
    const lines = ruleValues.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const values = type.mode === 'combination' ? lines.map(line => line.split(/[,，]/)) : lines;
    try {
      const plan = parseBlockRuleImport(JSON.stringify({ [type.key]: values }));
      if (!plan.count || plan.invalid) throw new Error(`检查输入格式，无效规则 ${plan.invalid} 条`);
      const { rules } = readContentBlock();
      const next = mergeBlockRuleImport(rules, plan.rules, false);
      const added = next[type.key].length - (rules[type.key]?.length || 0);
      if (added) updateContentBlock({ rules: next });
      ruleValues.value = '';
      showToast(added ? `已添加 ${added} 条规则` : '规则已存在');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };
  search.oninput = filter.onchange = () => { visible = 100; renderRules(); };
  find('[data-more-rules]').onclick = () => { visible += 100; renderRules(); };
  find('[data-remove-selected]').onclick = () => {
    const { rules } = readContentBlock();
    const next = Object.fromEntries(Object.entries(rules).map(([key, values]) => [
      key, values.filter(value => !selected.has(JSON.stringify([key, value]))),
    ]));
    selected.clear();
    updateContentBlock({ rules: next });
    showToast('已删除所选规则');
  };
  find('[data-export]').onclick = () => {
    downloadTextFile('bilibili-content-block-rules.json', JSON.stringify(readContentBlock().rules, null, 2), 'application/json;charset=utf-8');
  };
  find('[data-add-import]').onclick = () => {
    const section = find('[data-import-section]');
    section.hidden = !section.hidden;
    if (!section.hidden) importJson.focus();
  };
  const file = find('[data-import-file]');
  const fileButton = document.createElement('button');
  fileButton.type = 'button';
  fileButton.className = 'bsm-btn';
  fileButton.textContent = '选择文件';
  fileButton.onclick = () => file.click();
  find('[data-preview]').before(fileButton);
  file.onchange = async () => {
    const input = file.files?.[0];
    file.value = '';
    if (!input) return;
    resetPreview();
    try {
      if (input.size > 2 * 1024 * 1024) throw new Error('规则文件超过 2 MiB');
      importJson.value = await input.text();
      find('[data-preview]').click();
    } catch (error) {
      importStatus.textContent = error.message;
    }
  };
  importJson.oninput = resetPreview;
  find('[data-preview]').onclick = () => {
    resetPreview();
    try {
      importPlan = parseBlockRuleImport(importJson.value);
      const { rules } = readContentBlock();
      const merged = mergeBlockRuleImport(rules, importPlan.rules, false);
      const added = Object.keys(importPlan.rules).reduce((sum, key) => sum + merged[key].length - (rules[key]?.length || 0), 0);
      const skipped = importPlan.ignored.length ? ` · 未识别类型 ${importPlan.ignored.join('、')}` : '';
      importStatus.textContent = `可导入 ${importPlan.count} 条 · 追加新增 ${added} 条 · 重复 ${importPlan.duplicates + importPlan.count - added} 条 · 无效 ${importPlan.invalid} 条${skipped}`;
      append.hidden = overwrite.hidden = !importPlan.count;
    } catch (error) {
      importStatus.textContent = error.message;
    }
  };
  function applyImport(replace) {
    if (!importPlan?.count) return;
    if (replace && !window.confirm('覆盖文件中包含的规则类型？其他类型的规则会保留。')) return;
    try {
      const next = mergeBlockRuleImport(readContentBlock().rules, importPlan.rules, replace);
      updateContentBlock({ rules: next });
      resetPreview();
      importStatus.textContent = '已导入规则';
    } catch (error) {
      importStatus.textContent = error.message;
    }
  }
  append.onclick = () => applyImport(false);
  overwrite.onclick = () => applyImport(true);
  limitForm.onsubmit = event => {
    event.preventDefault();
    const limits = {};
    const status = find('[data-limit-status]');
    for (const input of limitForm.querySelectorAll('input[name]')) if (input.value !== '') limits[input.name] = input.valueAsNumber;
    if (publishedFrom.value || publishedUntil.value) {
      const first = new Date(`${publishedFrom.value}T00:00:00`);
      const last = new Date(`${publishedUntil.value}T00:00:00`);
      if (!Number.isFinite(+first) || !Number.isFinite(+last) || first > last) {
        status.textContent = '请选择有效的起始日和截止日';
        return;
      }
      last.setDate(last.getDate() + 1);
      limits.blockPublishedFrom = +first;
      limits.blockPublishedUntil = +last;
    }
    for (const { min, max, label } of BLOCK_METRICS) {
      if (limits[min] > limits[max]) {
        status.textContent = `${label}的最小值不能大于最大值`;
        return;
      }
    }
    updateContentBlock({ limits });
    status.textContent = '已保存过滤条件';
  };
  find('[data-replace-form]').onsubmit = event => {
    event.preventDefault();
    const rows = replacementInput.value.split(/\r?\n/).filter(line => line.trim());
    const replacements = rows.map(row => {
      const split = row.indexOf('=>');
      return split === -1 ? ['', ''] : [row.slice(0, split).trim(), row.slice(split + 2).trim()];
    });
    const status = find('[data-replace-status]');
    if (replacements.length > 100 || replacements.some(([from, to]) => !from || from.length > 200 || to.length > 200)) {
      status.textContent = '请使用「原文字 => 替换文字」，最多 100 条，每段不超过 200 字。';
      return;
    }
    updateContentBlock({ replacements });
    status.textContent = '已保存替换';
  };
  find('[data-block-settings]').onchange = ({ target }) => updateContentBlock({ [target.name]: target.checked });
  find('[data-block-pages]').onchange = ({ target }) => {
    updateContentBlock({ pages: { ...readContentBlock().pages, [target.name]: target.checked } });
  };
  find('[data-refresh-log]').onclick = renderLog;
  find('[data-clear-log]').onclick = () => { clearContentBlockLog(); renderLog(); };
  watchContentBlock(() => { renderRules(); renderSettings(); });
  return {
    onRouteChange: refreshQuick,
    onOpen() { refreshQuick(); renderRules(); renderSettings(); if (tabs.getActive() === 'log') renderLog(); },
    focusSearch() { tabs.setActive('rules'); search.focus(); search.select(); return true; },
  };
}

export function mountVideoBlockPanel(view, openRules) {
  view.innerHTML = `
    <div class="bsm-video-actions">
      <button class="bsm-btn bsm-btn-sm" type="button" data-block-video>屏蔽此视频</button>
      <button class="bsm-btn bsm-btn-sm" type="button" data-block-author>屏蔽此 UP 主</button>
      <button class="bsm-btn bsm-btn-sm" type="button" data-block-pause>暂停本页过滤</button>
      <button class="bsm-btn bsm-btn-sm" type="button" data-block-manage>管理规则</button>
    </div>
    <p class="bsm-video-note" role="status" data-block-status></p>
    <button class="bsm-btn bsm-btn-sm" type="button" data-block-undo hidden>撤销添加</button>`;
  const find = selector => view.querySelector(selector);
  const video = find('[data-block-video]');
  const author = find('[data-block-author]');
  const pause = find('[data-block-pause]');
  const undo = find('[data-block-undo]');
  const status = find('[data-block-status]');
  let lastAdded;
  let route;

  function sync() {
    if (route !== location.href) {
      route = location.href;
      status.textContent = '';
      lastAdded = null;
      undo.hidden = true;
    }
    const ids = getBlockCurrentVideo();
    video.hidden = !ids.bv;
    author.hidden = !ids.uid;
    pause.textContent = isContentBlockPaused() ? '恢复本页过滤' : '暂停本页过滤';
  }
  function add(key, value) {
    if (!value) { sync(); return; }
    try {
      const added = changeContentBlockRule(key, value);
      status.textContent = added ? `已添加本地屏蔽规则 · ${value}` : '这条规则已存在';
      if (added) lastAdded = [key, value];
      undo.hidden = !lastAdded;
    } catch (error) {
      status.textContent = error.message;
    }
  }
  video.onclick = () => add('precise_video_bv', getBlockCurrentVideo().bv);
  author.onclick = () => add('precise_uid', getBlockCurrentVideo().uid);
  pause.onclick = () => { toggleContentBlockPause(); sync(); };
  find('[data-block-manage]').onclick = openRules;
  undo.onclick = () => {
    if (!lastAdded) return;
    const removed = changeContentBlockRule(...lastAdded, true);
    status.textContent = removed ? '已撤销添加' : '规则已移除';
    lastAdded = null;
    undo.hidden = true;
  };
  watchContentBlock(sync);
  return sync;
}
