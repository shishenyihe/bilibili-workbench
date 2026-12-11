import { escapeHTML } from '../core/utils.js';
import { ICONS } from './icons.js';

let toastContainer = null;

export function floatingPanelActions(name) {
  return `
    <div class="bsm-panel-actions">
      <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-sm" data-panel-settings
        aria-label="设置" aria-pressed="false" title="设置">${ICONS.settings}<span>设置</span></button>
      <button type="button" class="bsm-btn bsm-btn-ghost bsm-btn-sm" data-panel-close
        aria-label="关闭${name}" title="关闭${name}">${ICONS.close}</button>
    </div>`;
}

export function isEditableKeyboardTarget(target) {
  return Boolean(target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName));
}

function getRootContainer() {
  return document.getElementById('bsm-root') || document.body;
}

function bindDialogKeys(dialog, close) {
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.querySelectorAll(
      'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]',
    )).filter(element => element.tabIndex >= 0
      && !element.matches(':disabled') && !element.closest('[inert]') && element.getClientRects().length);
    const first = focusable[0];
    const last = focusable.at(-1);
    const from = document.activeElement;
    if (!first || from === dialog || (event.shiftKey ? from === first : from === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });
}

export function showToast(message, type = 'info', duration = 3200, options = null) {
  if (typeof document === 'undefined') return;
  if (!toastContainer || !document.body.contains(toastContainer)) {
    toastContainer = document.createElement('div');
    toastContainer.className = 'bsm-toast-stack';
    getRootContainer().appendChild(toastContainer);
  }
  const el = document.createElement('div');
  el.className = `bsm-toast ${type}`;

  const textSpan = document.createElement('span');
  textSpan.className = 'bsm-toast-text';
  textSpan.textContent = String(message);
  el.appendChild(textSpan);

  let closed = false;
  let timer = null;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  };

  if (options && typeof options === 'object' && options.actionLabel && typeof options.onAction === 'function') {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'bsm-toast-action';
    actionBtn.textContent = String(options.actionLabel);
    actionBtn.addEventListener('click', async () => {
      if (actionBtn.disabled) return;
      actionBtn.disabled = true;
      clearTimeout(timer);
      try {
        await options.onAction();
      } finally {
        dismiss();
      }
    });
    el.appendChild(actionBtn);
  }

  const scheduleDismiss = (ms = duration) => {
    clearTimeout(timer);
    timer = setTimeout(dismiss, ms);
  };
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => {
    if (!closed) scheduleDismiss(Math.min(duration, 1800));
  });

  toastContainer.appendChild(el);
  scheduleDismiss(duration);
  return { el, dismiss };
}

export function openModal({ title, bodyHTML = '', bodyNode = null, buttons = [], width = null }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'bsm-modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'bsm-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', title);
    modal.tabIndex = -1;
    const previousFocus = document.activeElement;
    if (width) modal.style.width = width;

    const header = document.createElement('div');
    header.className = 'bsm-modal-header';
    header.innerHTML = `<span>${escapeHTML(title)}</span>`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bsm-btn bsm-btn-ghost bsm-btn-sm';
    closeBtn.setAttribute('aria-label', '关闭对话框');
    closeBtn.innerHTML = ICONS.close;
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'bsm-modal-body';
    if (bodyNode) body.appendChild(bodyNode);
    else body.innerHTML = bodyHTML;

    const footer = document.createElement('div');
    footer.className = 'bsm-modal-footer';

    const close = (value = null) => {
      if (!overlay.isConnected) return;
      overlay.remove();
      resolve(value);
      if (previousFocus?.isConnected) previousFocus.focus();
    };

    closeBtn.addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(null);
    });
    bindDialogKeys(modal, close);

    for (const btnCfg of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bsm-btn ${btnCfg.variant ? `bsm-btn-${btnCfg.variant}` : ''}`;
      btn.textContent = btnCfg.label;
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        if (btnCfg.onClick) {
          btn.disabled = true;
          try {
            const result = await btnCfg.onClick({ modal, body, close });
            if (result !== false && !btnCfg.keepOpen) close(result);
          } catch (err) {
            showToast(err?.message || '操作失败', 'error', 4000);
          } finally {
            if (btn.isConnected) btn.disabled = false;
          }
        } else {
          close(btnCfg.value ?? true);
        }
      });
      footer.appendChild(btn);
    }

    modal.appendChild(header);
    modal.appendChild(body);
    if (buttons.length) modal.appendChild(footer);
    overlay.appendChild(modal);
    getRootContainer().appendChild(overlay);
    modal.focus();
  });
}

export function confirmDialog(title, message, { confirmText = '确认', danger = false } = {}) {
  return openModal({
    title,
    bodyHTML: `<div style="color:var(--bsm-text-2);white-space:pre-line;">${escapeHTML(message)}</div>`,
    buttons: [
      { label: '取消', value: false },
      { label: confirmText, variant: danger ? 'danger' : 'primary', value: true },
    ],
  });
}

export function openDrawer({ title, bodyNode }) {
  const overlay = document.createElement('div');
  overlay.className = 'bsm-drawer-overlay';

  const drawer = document.createElement('div');
  drawer.className = 'bsm-drawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-label', title);
  drawer.tabIndex = -1;
  const previousFocus = document.activeElement;

  const header = document.createElement('div');
  header.className = 'bsm-modal-header';
  header.innerHTML = `<span>${escapeHTML(title)}</span>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'bsm-btn bsm-btn-ghost bsm-btn-sm';
  closeBtn.setAttribute('aria-label', '关闭侧边栏');
  closeBtn.innerHTML = ICONS.close;
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'bsm-modal-body';
  body.style.flex = '1';
  if (bodyNode) body.appendChild(bodyNode);

  const close = () => {
    if (!overlay.isConnected) return;
    overlay.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  bindDialogKeys(drawer, close);

  drawer.appendChild(header);
  drawer.appendChild(body);
  overlay.appendChild(drawer);
  getRootContainer().appendChild(overlay);
  drawer.focus();
  return { overlay, drawer, body, close };
}

export function createDropdownMenu({ label, items = [], variant = '', align = 'right' }) {
  const wrap = document.createElement('div');
  wrap.className = 'bsm-dropdown';
  wrap.dataset.align = align;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'bsm-btn bsm-btn-sm' + (variant ? ` bsm-btn-${variant}` : '');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.textContent = `${label} ▾`;

  const menu = document.createElement('div');
  menu.className = 'bsm-dropdown-menu';
  menu.hidden = true;

  const itemEls = new Map();

  const closeMenu = () => {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onDocClick, true);
  };
  wrap.addEventListener('bsm-close-menu', closeMenu);
  const onDocClick = (event) => {
    if (!wrap.contains(event.target)) closeMenu();
  };
  const openMenu = () => {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', onDocClick, true);
  };

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu();
  });

  function renderItems(list) {
    menu.replaceChildren();
    itemEls.clear();
    for (const cfg of list) {
      if (cfg.node) {
        const node = cfg.node;
        node.classList.add('bsm-dropdown-item');
        if (node.matches('button')) node.addEventListener('click', closeMenu);
        menu.append(node);
        continue;
      }
      if (cfg.divider) {
        const hr = document.createElement('div');
        hr.className = 'bsm-dropdown-divider';
        menu.appendChild(hr);
        continue;
      }
      if (cfg.type === 'checkbox') {
        const row = document.createElement('label');
        row.className = 'bsm-dropdown-item bsm-dropdown-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(cfg.checked);
        cb.addEventListener('change', () => cfg.onChange?.(cb.checked));
        const span = document.createElement('span');
        span.textContent = cfg.label;
        row.append(cb, span);
        if (cfg.key) itemEls.set(cfg.key, { el: row, input: cb, labelEl: span });
        menu.appendChild(row);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bsm-dropdown-item' + (cfg.danger ? ' is-danger' : '');
      btn.textContent = cfg.label;
      if (cfg.disabled) btn.disabled = true;
      if (cfg.hidden) btn.hidden = true;
      if (cfg.title) btn.title = cfg.title;
      btn.addEventListener('click', () => {
        closeMenu();
        cfg.onClick?.();
      });
      if (cfg.key) itemEls.set(cfg.key, { el: btn });
      menu.appendChild(btn);
    }
  }

  renderItems(items);
  wrap.append(trigger, menu);
  return {
    el: wrap,
    trigger,
    menu,
    close: closeMenu,
    getItem(key) {
      return itemEls.get(key) || null;
    },
    setItemState(key, { label: nextLabel, disabled, hidden } = {}) {
      const entry = itemEls.get(key);
      if (!entry) return;
      if (nextLabel !== undefined) {
        if (entry.labelEl) entry.labelEl.textContent = nextLabel;
        else entry.el.textContent = nextLabel;
      }
      if (disabled !== undefined) entry.el.disabled = Boolean(disabled);
      if (hidden !== undefined) entry.el.hidden = Boolean(hidden);
    },
  };
}

export function createProgressPanel(label, controller = null) {
  const wrap = document.createElement('div');
  wrap.className = 'bsm-progress-wrap';
  wrap.innerHTML = `
    <div class="bsm-between">
      <div class="bsm-progress-text" style="font-weight:600;">${escapeHTML(label)}</div>
      <div class="bsm-row bsm-progress-controls"></div>
    </div>
    <div class="bsm-progress-track"><div class="bsm-progress-fill" style="width:0%"></div></div>
  `;

  const textEl = wrap.querySelector('.bsm-progress-text');
  const fillEl = wrap.querySelector('.bsm-progress-fill');
  const ctrlEl = wrap.querySelector('.bsm-progress-controls');

  if (controller) {
    const pauseBtn = document.createElement('button');
    pauseBtn.className = 'bsm-btn bsm-btn-sm';
    pauseBtn.textContent = '暂停';
    pauseBtn.addEventListener('click', () => {
      if (controller.paused) {
        controller.resume();
        pauseBtn.textContent = '暂停';
      } else {
        controller.pause();
        pauseBtn.textContent = '继续';
      }
    });
    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'bsm-btn bsm-btn-danger bsm-btn-sm';
    cancelBtn.textContent = '中止';
    cancelBtn.addEventListener('click', () => {
      controller.cancel();
      cancelBtn.disabled = true;
      pauseBtn.disabled = true;
    });
    ctrlEl.appendChild(pauseBtn);
    ctrlEl.appendChild(cancelBtn);
  }

  return {
    el: wrap,
    update(text, current = 0, total = 0) {
      textEl.textContent = text;
      const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
      fillEl.style.width = `${pct}%`;
    },
    remove() {
      wrap.remove();
    },
  };
}

export function workbenchButton(label, onClick, variant = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bsm-btn' + (variant ? ' bsm-btn-' + variant : '');
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

export function bindAutoLoadMore(button, onLoadMore) {
  if (!button || typeof onLoadMore !== 'function') return null;
  button.onclick = onLoadMore;
  if (typeof IntersectionObserver === 'undefined') return null;

  let pending = false;
  const trigger = () => {
    if (pending || button.hidden || !button.isConnected) return;
    pending = true;
    onLoadMore();
    setTimeout(() => {
      pending = false;
      if (!button.hidden && button.isConnected) {
        const root = button.closest('.bsm-view-body, .bsm-view-container');
        const btnRect = button.getBoundingClientRect();
        const bottomEdge = root ? root.getBoundingClientRect().bottom : window.innerHeight;
        if (btnRect.top <= bottomEdge + 260) {
          trigger();
        }
      }
    }, 80);
  };

  const scrollRoot = button.closest('.bsm-view-body, .bsm-view-container') || null;
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        trigger();
      }
    },
    { root: scrollRoot, rootMargin: '260px 0px' },
  );
  observer.observe(button);
  return observer;
}

export function createSegmentedTabs({ ariaLabel = '切换视图', tabs = [], active = '', onChange = null }) {
  const wrap = document.createElement('div');
  wrap.className = 'bsm-tabs bsm-topbar-seg';
  wrap.setAttribute('aria-label', ariaLabel);
  const buttons = new Map();
  let current = tabs.some((t) => t.id === active) ? active : (tabs[0]?.id || '');

  const syncDom = () => {
    for (const [id, btn] of buttons) {
      const isActive = id === current;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  };

  const setActive = (tabId, { silent = false } = {}) => {
    if (!buttons.has(tabId)) return false;
    const changed = tabId !== current;
    current = tabId;
    syncDom();
    if (!silent && changed) onChange?.(tabId);
    return true;
  };

  for (const tab of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bsm-tab';
    btn.dataset.subtab = tab.id;
    btn.textContent = tab.label;
    btn.addEventListener('click', () => setActive(tab.id));
    buttons.set(tab.id, btn);
    wrap.appendChild(btn);
  }
  syncDom();
  return {
    el: wrap,
    setActive,
    getActive: () => current,
  };
}

export function bindJsonDropInput({ view, dropZone, textarea, fileInput, triggerBtn, fileLabelEl = null, onTextLoaded = null }) {
  const loadFile = (file) => {
    if (!file) return;
    if (!/\.json$/i.test(file.name)) {
      showToast('请选择 .json 文件', 'warn');
      return;
    }
    const runner = async () => {
      const text = await file.text();
      textarea.value = text;
      if (fileLabelEl) fileLabelEl.textContent = `已载入：${file.name}`;
      textarea.dispatchEvent(new Event('input'));
      onTextLoaded?.(text, file.name);
    };
    if (view) void runWorkbenchTask(view, runner);
    else void runner();
  };

  if (triggerBtn && fileInput) {
    triggerBtn.addEventListener('click', () => fileInput.click());
  }
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) loadFile(file);
    });
  }
  const targets = [dropZone, textarea].filter(Boolean);
  for (const target of targets) {
    target.addEventListener('dragover', (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return;
      event.preventDefault();
      (dropZone || target).classList.add('bsm-drop-active');
    });
    target.addEventListener('dragleave', (event) => {
      if (dropZone && dropZone.contains(event.relatedTarget)) return;
      (dropZone || target).classList.remove('bsm-drop-active');
    });
    target.addEventListener('drop', (event) => {
      (dropZone || target).classList.remove('bsm-drop-active');
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      event.preventDefault();
      loadFile(file);
    });
  }
}

export function setWorkbenchOptions(select, options, placeholder = '请选择') {
  const selected = select.value;
  select.replaceChildren(new Option(placeholder, ''), ...options.map(([label, value]) => new Option(label, value)));
  if (options.some(([, value]) => String(value) === selected)) select.value = selected;
}

export async function runWorkbenchTask(container, task, { progress = null } = {}) {
  if (container.dataset.busy) return;
  const doc = container.ownerDocument;
  const previousFocus = doc?.activeElement;
  container.dataset.busy = 'true';
  container.classList.add('bsm-busy');
  container.dispatchEvent(new Event('bsm-task-state', { bubbles: true }));
  const lockedChildren = [...container.children]
    .filter((el) => el !== progress?.el && !el.inert)
    .map((el) => {
      el.inert = true;
      return el;
    });
  if (progress) container.prepend(progress.el);
  try {
    await task();
  } catch (err) {
    if (err?.message !== 'TASK_CANCELLED') showToast(err?.message || '操作失败', 'error', 5000);
  } finally {
    progress?.remove();
    for (const el of lockedChildren) el.inert = false;
    container.classList.remove('bsm-busy');
    delete container.dataset.busy;
    container.dispatchEvent(new Event('bsm-task-state', { bubbles: true }));
    if (doc && doc.activeElement === doc.body && previousFocus?.isConnected) previousFocus.focus();
  }
}
