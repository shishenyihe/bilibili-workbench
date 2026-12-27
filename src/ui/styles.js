import { settingsStore, watchSettingsChange } from '../core/storage.js';
import { BSM_DESIGN_TOKENS_CSS } from './design-tokens.js';

export const BSM_STYLE_ID = 'bsm-global-styles';

export const BSM_COMMON_STYLES = `
${BSM_DESIGN_TOKENS_CSS}

.bsm-root [hidden] { display: none !important; }
.bsm-root h2, .bsm-root h3 { margin: 0; }
.bsm-root :focus-visible { outline: 2px solid var(--bsm-blue); outline-offset: 2px; }

.bsm-root *, .bsm-root *::before, .bsm-root *::after {
  box-sizing: border-box;
}

/* Unified Floating Edge-Tucking Dock (Matches Douyin Workbench 1:1) */
.bsm-edge-dock {
  position: fixed !important;
  z-index: 2147483000 !important;
  display: flex !important;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 6px;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border-strong);
  border-radius: 14px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(14px);
  user-select: none;
  opacity: 0.68;
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease, box-shadow 0.18s ease;
}
.bsm-edge-dock::before {
  content: "";
  position: absolute;
  inset: -8px -10px;
  z-index: -1;
}
.bsm-edge-dock.is-left {
  border-left: none;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  transform: translateX(calc(-100% + 8px));
}
.bsm-edge-dock.is-right {
  border-right: none;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  transform: translateX(calc(100% - 8px));
}
.bsm-edge-dock.is-left.is-expanded {
  border-left: 1px solid var(--bsm-border-strong);
  border-radius: 14px;
  transform: translateX(6px);
  opacity: 1;
}
.bsm-edge-dock.is-right.is-expanded {
  border-right: 1px solid var(--bsm-border-strong);
  border-radius: 14px;
  transform: translateX(-6px);
  opacity: 1;
}
.bsm-edge-dock.is-dragging {
  border-radius: 14px;
  transform: none !important;
  transition: none !important;
  opacity: 1;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.42);
}
.bsm-edge-dock-tab {
  position: absolute;
  top: 50%;
  width: 3px;
  height: 36px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--bsm-pink), var(--bsm-blue));
  transform: translateY(-50%);
  pointer-events: none;
  transition: opacity 0.16s ease;
}
.bsm-edge-dock.is-left .bsm-edge-dock-tab { right: 2px; }
.bsm-edge-dock.is-right .bsm-edge-dock-tab { left: 2px; }
.bsm-edge-dock.is-expanded .bsm-edge-dock-tab,
.bsm-edge-dock.is-dragging .bsm-edge-dock-tab { opacity: 0; }
.bsm-edge-dock-handle {
  width: 24px;
  height: 6px;
  border-radius: 99px;
  background: var(--bsm-border-strong);
  cursor: grab;
  opacity: 0.25;
  transition: opacity 0.16s ease;
}
.bsm-edge-dock.is-expanded .bsm-edge-dock-handle,
.bsm-edge-dock.is-dragging .bsm-edge-dock-handle { opacity: 1; }
.bsm-edge-dock.is-dragging .bsm-edge-dock-handle { cursor: grabbing; }
.bsm-edge-dock-btn {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  border: none;
  background: transparent;
  color: var(--bsm-text-2);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: none;
  opacity: 0.2;
  transition: all 0.15s ease;
}
.bsm-edge-dock.is-expanded .bsm-edge-dock-btn,
.bsm-edge-dock.is-dragging .bsm-edge-dock-btn {
  pointer-events: auto;
  opacity: 1;
}
.bsm-edge-dock-btn:hover {
  background: var(--bsm-pink-soft);
  color: var(--bsm-pink);
}
.bsm-edge-dock-btn.primary {
  background: linear-gradient(135deg, var(--bsm-pink), var(--bsm-blue));
  color: #fff;
}
.bsm-edge-dock-btn.primary:hover { filter: brightness(1.08); color: #fff; }

/* Floating launcher pill */
.bsm-launcher {
  position: fixed;
  right: 22px;
  bottom: 28px;
  z-index: 99900;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid rgba(251, 114, 153, 0.35);
  border-radius: 999px;
  background: linear-gradient(135deg, #FB7299 0%, #F25D8E 55%, #00AEEC 130%);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(251, 114, 153, 0.35);
  transition: transform 0.18s ease, box-shadow 0.18s ease;
  user-select: none;
}
.bsm-launcher:hover {
  transform: translateY(-2px);
  box-shadow: 0 12px 28px rgba(251, 114, 153, 0.45);
}

.bsm-root .bsm-dock-launcher {
  inset: auto;
  touch-action: none;
  font-family: inherit;
  white-space: nowrap;
  cursor: grab;
  transition: background-color 0.15s ease, box-shadow 0.15s ease;
}
.bsm-root .bsm-dock-launcher:hover { transform: none; }
.bsm-root .bsm-dock-launcher:active, .bsm-dock-grip:active { cursor: grabbing; }
.bsm-dock-launcher svg { flex: none; }
.bsm-root .bsm-dock-launcher:is([data-dock-side="left"], [data-dock-side="right"]) {
  width: 26px;
  height: 46px;
  justify-content: center;
  padding: 0;
  gap: 0;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface);
  color: var(--bsm-text-2);
  box-shadow: var(--bsm-card-shadow);
}
.bsm-root .bsm-dock-launcher[data-dock-side="left"] {
  border-left: 0;
  border-radius: 0 10px 10px 0;
}
.bsm-root .bsm-dock-launcher[data-dock-side="right"] {
  border-right: 0;
  border-radius: 10px 0 0 10px;
}
.bsm-dock-launcher:not([data-dock-side="free"]) .bsm-dock-label { display: none; }
.bsm-dock-launcher:not([data-dock-side="free"]) svg { width: 15px; height: 15px; }
.bsm-root .bsm-dock-launcher:hover:not([data-dock-side="free"]) { color: var(--bsm-blue); }
.bsm-dock-rail {
  position: fixed;
  z-index: 99900;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.bsm-dock-rail[data-dock-side="left"] { align-items: flex-start; }
.bsm-dock-rail[data-dock-side="right"] { align-items: flex-end; }
.bsm-dock-rail .bsm-dock-launcher { position: static; }
.bsm-dock-rail .bsm-dock-action {
  position: static;
  display: grid;
  place-items: center;
  width: 26px;
  height: 32px;
  padding: 0;
  border-radius: 8px;
  line-height: 1;
  box-shadow: var(--bsm-card-shadow);
}
.bsm-dock-rail[data-dock-side="left"] .bsm-dock-action { border-left: 0; border-radius: 0 8px 8px 0; }
.bsm-dock-rail[data-dock-side="right"] .bsm-dock-action { border-right: 0; border-radius: 8px 0 0 8px; }
.bsm-dock-rail .bsm-dock-action:hover { transform: none; }
.bsm-dock-grip {
  display: inline-grid;
  place-items: center;
  width: 26px;
  min-height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--bsm-text-3);
  cursor: grab;
  touch-action: none;
  flex: none;
}
.bsm-dock-grip::before {
  content: "";
  width: 10px;
  height: 14px;
  background: radial-gradient(circle, currentColor 1px, transparent 1.5px) 0 0 / 5px 4px;
}
.bsm-dock-grip:hover { background-color: var(--bsm-surface-2); color: var(--bsm-text); }
@media (prefers-reduced-motion: reduce) {
  .bsm-root .bsm-dock-launcher { transition: none; }
}

.bsm-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bsm-surface-2);
}
.bsm-panel-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}
.bsm-root .bsm-panel-actions [aria-pressed="true"] {
  color: var(--bsm-blue);
  background: var(--bsm-blue-soft);
}
.bsm-shared-settings { display: grid; gap: 10px; }
.bsm-shared-settings p { margin: 0; color: var(--bsm-text-2); font-size: 12px; }
.bsm-shared-settings-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
`;

export const BSM_STYLES = `
${BSM_COMMON_STYLES}
.bsm-wrap { flex-wrap: wrap; }
.bsm-count-input { width: 85px; }
.bsm-import-report { white-space: pre-line; color: var(--bsm-text-2); font-size: 12.5px; }
.bsm-import-report:empty { display: none; }
.bsm-scroll-list { max-height: 420px; overflow: auto; }
.bsm-result-list { padding-left: 24px; }
.bsm-root a { color: var(--bsm-text); }
.bsm-root a:hover { color: var(--bsm-blue); }
.bsm-root button { flex-shrink: 0; }
.bsm-settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 8px 20px; }
@media (max-width: 720px) {
  .bsm-root .bsm-backdrop { padding: 0; }
  .bsm-root .bsm-shell {
    width: 100%;
    height: 100dvh;
    border-radius: 0;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
  }
  .bsm-root .bsm-sidebar { flex-direction: row; overflow-x: auto; padding: 8px; border-right: none; border-bottom: 1px solid var(--bsm-border); }
  .bsm-root .bsm-brand, .bsm-root .bsm-sidebar-footer { display: none; }
  .bsm-root .bsm-nav-item { width: auto; flex: none; white-space: nowrap; }
  .bsm-root .bsm-topbar { height: auto; min-height: 52px; flex-wrap: wrap; padding: 7px 12px; gap: 4px; }
  .bsm-root .bsm-topbar-right { margin-left: auto; }
  .bsm-root .bsm-topbar-status { display: none; }
  .bsm-root .bsm-view-toolbar { padding: 10px 12px; }
  .bsm-root .bsm-view-body { padding: 12px; }
  .bsm-root .bsm-view-dock { padding: 8px 12px; }
  .bsm-root .bsm-user-row { grid-template-columns: 24px 42px minmax(0, 1fr); }
  .bsm-root .bsm-user-row > span { grid-column: 3; }
  .bsm-root .bsm-modal { max-width: 96vw; }
  .bsm-root .bsm-drawer { width: min(460px, 100vw); }
}

/* Unified centered modal backdrop & workbench (Matches Douyin Workbench 1:1) */
.bsm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483100;
  background: rgba(8, 10, 16, 0.62);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s ease;
}
.bsm-backdrop.open {
  opacity: 1;
  pointer-events: auto;
}

.bsm-shell {
  width: min(1240px, calc(100vw - 36px));
  height: min(820px, calc(100vh - 36px));
  background: var(--bsm-bg);
  border: 1px solid var(--bsm-border-strong);
  border-radius: var(--bsm-radius-shell);
  box-shadow: var(--bsm-shadow);
  display: grid;
  grid-template-columns: var(--bsm-sidebar-w) minmax(0, 1fr);
  overflow: hidden;
  position: relative;
}

/* Sidebar */
.bsm-sidebar {
  background: var(--bsm-surface);
  border-right: 1px solid var(--bsm-border);
  display: flex;
  flex-direction: column;
  padding: 16px 12px;
  gap: 6px;
}

.bsm-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px 14px;
  border-bottom: 1px solid var(--bsm-border);
  margin-bottom: 8px;
}
.bsm-brand-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--bsm-pink), var(--bsm-blue));
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.bsm-brand-title {
  font-size: 14px;
  font-weight: 700;
  line-height: 1.2;
}
.bsm-brand-sub {
  font-size: 11px;
  color: var(--bsm-text-3);
}

.bsm-nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--bsm-text-2);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, color 0.15s;
}
.bsm-nav-item:hover {
  background: var(--bsm-surface-2);
  color: var(--bsm-text);
}
.bsm-nav-item.active {
  background: var(--bsm-pink-soft);
  color: var(--bsm-pink);
  font-weight: 600;
}

.bsm-sidebar-footer {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--bsm-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  color: var(--bsm-text-3);
}
.bsm-kbd-hint {
  font-size: 10.5px;
  color: var(--bsm-text-3);
  opacity: 0.85;
  line-height: 1.4;
}

/* Main panel */
.bsm-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bsm-bg);
}

.bsm-topbar {
  height: 52px;
  padding: 0 18px;
  background: var(--bsm-surface);
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}
.bsm-topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.bsm-topbar-title {
  font-size: 15px;
  font-weight: 700;
  white-space: nowrap;
}
.bsm-topbar-status {
  font-size: 12px;
  color: var(--bsm-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bsm-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.bsm-topbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bsm-view-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
}

.bsm-workbench-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* Integrated flush workbench zones */
.bsm-view-toolbar {
  max-height: 42%;
  overflow: auto;
  flex-shrink: 0;
  padding: 10px 18px;
  background: var(--bsm-surface);
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bsm-view-body {
  background: var(--bsm-surface);
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px 20px;
}
.bsm-view-dock {
  max-height: 34%;
  overflow: auto;
  flex-shrink: 0;
  padding: 9px 18px;
  background: var(--bsm-surface);
  border-top: 1px solid var(--bsm-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.bsm-dock-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.bsm-dock-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
  color: var(--bsm-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.14s, background 0.14s, color 0.14s;
}
.bsm-dock-pill:hover {
  border-color: var(--bsm-blue);
  color: var(--bsm-blue);
}
.bsm-dock-pill.active {
  border-color: var(--bsm-pink);
  background: var(--bsm-pink-soft);
  color: var(--bsm-pink);
}

/* Content blocking */
.bsm-content-block-body > section { min-width: 0; }
.bsm-content-block-body .bsm-section { display: grid; gap: 10px; }
.bsm-content-block-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.bsm-content-block-actions input[type="search"] { flex: 1 1 170px; }
.bsm-content-block-body :is(select, textarea) { max-width: 100%; }
.bsm-content-block-body textarea { display: block; width: 100%; margin-top: 5px; }
.bsm-content-block-body .bsm-form-grid select { display: block; margin-top: 5px; }
.bsm-content-block-status { margin: 0; color: var(--bsm-text-2); font-size: 12px; overflow-wrap: anywhere; }
.bsm-content-block-status:empty { display: none; }
.bsm-content-block-list { display: grid; min-width: 0; }
.bsm-content-block-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--bsm-border);
}
.bsm-content-block-row span { flex: 1 1 auto; overflow-wrap: anywhere; min-width: 0; }
.bsm-content-block-row small { color: var(--bsm-text-2); text-align: right; flex: 0 1 auto; }
.bsm-content-block-row input { flex: none; }
.bsm-content-block-limits { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 218px), 1fr)); gap: 8px; }
.bsm-content-block-limits fieldset {
  min-width: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  border: 1px solid var(--bsm-border);
  border-radius: 8px;
}
.bsm-content-block-limits input { display: block; margin-top: 4px; width: 100%; min-width: 0; }
.bsm-content-block-switches .bsm-switch-row { justify-content: space-between; }

/* Flush section inside scrollable body (replaces floating stacked cards) */
.bsm-section {
  padding: 16px 0;
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bsm-section:first-child {
  padding-top: 4px;
}
.bsm-section:last-child {
  border-bottom: none;
}
.bsm-section-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--bsm-text);
}

/* Dropdown menu */
.bsm-dropdown {
  position: relative;
  display: inline-flex;
}
.bsm-dropdown-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  min-width: 176px;
  padding: 5px;
  border-radius: 10px;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
  z-index: 99960;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.bsm-dropdown[data-align="left"] .bsm-dropdown-menu {
  right: auto;
  left: 0;
}
.bsm-dropdown-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--bsm-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.bsm-dropdown-item:hover:not(:disabled) {
  background: var(--bsm-surface-2);
}
.bsm-dropdown-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.bsm-dropdown-item.is-danger {
  color: var(--bsm-red);
}
.bsm-dropdown-item.is-danger:hover:not(:disabled) {
  background: var(--bsm-red-soft);
}
.bsm-dropdown-check {
  cursor: pointer;
  user-select: none;
}
.bsm-dropdown-divider {
  height: 1px;
  margin: 4px 2px;
  background: var(--bsm-border);
}

/* Busy view visual feedback */
.bsm-busy > :not(.bsm-progress-wrap) {
  opacity: 0.65;
  pointer-events: none;
}

/* Card quick actions & clickable filter chips */
.bsm-card-quick-actions {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 3;
  display: flex;
  gap: 4px;
  opacity: 0;
  transition: opacity 0.14s ease;
}
.bsm-video-card:hover .bsm-card-quick-actions,
.bsm-video-card:focus-within .bsm-card-quick-actions,
.bsm-video-row:hover .bsm-card-quick-actions,
.bsm-video-row:focus-within .bsm-card-quick-actions {
  opacity: 1;
}
.bsm-card-quick-actions .bsm-btn { font-size: 11px; min-height: 22px; padding: 2px 7px; }
.bsm-card-quick-btn {
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: rgba(24, 25, 28, 0.78);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
  line-height: 1.5;
}
.bsm-card-quick-btn:hover {
  background: var(--bsm-blue);
  color: #fff;
}
.bsm-chip-btn {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
  color: var(--bsm-text-2);
  font-size: 11px;
  cursor: pointer;
  transition: border-color 0.12s, color 0.12s;
}
.bsm-chip-btn:hover {
  border-color: var(--bsm-blue);
  color: var(--bsm-blue);
}
.bsm-chip-btn.is-warn {
  border-color: rgba(217, 119, 6, 0.35);
  background: var(--bsm-amber-soft);
  color: var(--bsm-amber);
}
.bsm-chip-btn.is-danger {
  border-color: rgba(220, 38, 38, 0.35);
  background: var(--bsm-red-soft);
  color: var(--bsm-red);
}
.bsm-chip-btn.is-ok {
  border-color: rgba(22, 163, 74, 0.35);
  background: var(--bsm-green-soft);
  color: var(--bsm-green);
}

/* Drag-and-drop highlight for JSON textarea */
.bsm-drop-active {
  border-color: var(--bsm-blue) !important;
  background: var(--bsm-blue-soft) !important;
}

.bsm-empty-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 20px;
  color: var(--bsm-text-3);
  text-align: center;
}

/* Buttons */
.bsm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface);
  color: var(--bsm-text);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}
.bsm-btn:hover:not(:disabled) {
  border-color: var(--bsm-blue);
  color: var(--bsm-blue);
}
.bsm-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.bsm-btn-primary {
  background: var(--bsm-pink);
  border-color: var(--bsm-pink);
  color: #fff;
}
.bsm-btn-primary:hover:not(:disabled) {
  background: var(--bsm-pink-hover);
  border-color: var(--bsm-pink-hover);
  color: #fff;
}
.bsm-btn-blue {
  background: var(--bsm-blue);
  border-color: var(--bsm-blue);
  color: #fff;
}
.bsm-btn-blue:hover:not(:disabled) {
  background: var(--bsm-blue-hover);
  border-color: var(--bsm-blue-hover);
  color: #fff;
}
.bsm-root .bsm-space-button,
.bsm-root .bsm-space-button:hover {
  color: #10212a;
  text-decoration: none;
  font-weight: 600;
}
.bsm-btn-danger {
  background: var(--bsm-red-soft);
  border-color: rgba(220, 38, 38, 0.35);
  color: var(--bsm-red);
}
.bsm-btn-danger:hover:not(:disabled) {
  background: var(--bsm-red);
  border-color: var(--bsm-red);
  color: #fff;
}
.bsm-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--bsm-text-2);
}
.bsm-btn-ghost:hover:not(:disabled) {
  background: var(--bsm-surface-2);
  color: var(--bsm-text);
}
.bsm-btn-sm {
  padding: 4px 9px;
  font-size: 12px;
  border-radius: 6px;
}

/* Inputs */
.bsm-input, .bsm-select, .bsm-textarea {
  padding: 7px 10px;
  border: 1px solid var(--bsm-border);
  border-radius: 8px;
  background: var(--bsm-surface);
  color: var(--bsm-text);
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.15s;
}
.bsm-input:focus, .bsm-select:focus, .bsm-textarea:focus {
  border-color: var(--bsm-blue);
}
.bsm-textarea {
  width: 100%;
  min-height: 110px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* Cards & Panels */
.bsm-card {
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 12px;
  padding: 14px 16px;
  box-shadow: var(--bsm-card-shadow);
}
.bsm-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.bsm-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bsm-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.bsm-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Badges */
.bsm-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--bsm-surface-2);
  color: var(--bsm-text-2);
}
.bsm-badge-pink { background: var(--bsm-pink-soft); color: var(--bsm-pink); }
.bsm-badge-blue { background: var(--bsm-blue-soft); color: var(--bsm-blue); }
.bsm-badge-green { background: var(--bsm-green-soft); color: var(--bsm-green); }
.bsm-badge-amber { background: var(--bsm-amber-soft); color: var(--bsm-amber); }
.bsm-badge-red { background: var(--bsm-red-soft); color: var(--bsm-red); }

/* Stats strip */
.bsm-stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.bsm-stat-box {
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 10px;
  padding: 10px 14px;
}
.bsm-stat-label {
  font-size: 11.5px;
  color: var(--bsm-text-3);
}
.bsm-stat-value {
  font-size: 20px;
  font-weight: 700;
  margin-top: 2px;
}

/* Fav Manager 2-column layout */
.bsm-fav-layout {
  display: grid;
  grid-template-columns: 230px 1fr;
  gap: 14px;
  align-items: start;
}
.bsm-folder-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 620px;
  overflow-y: auto;
}
.bsm-folder-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--bsm-text);
  cursor: pointer;
  text-align: left;
  width: 100%;
  transition: background 0.14s, border-color 0.14s;
}
.bsm-folder-item:hover {
  background: var(--bsm-surface-2);
}
.bsm-folder-item.active {
  background: var(--bsm-pink-soft);
  border-color: rgba(251, 114, 153, 0.35);
  color: var(--bsm-pink);
  font-weight: 600;
}

/* Video grid & list */
.bsm-video-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
  gap: 12px;
}
.bsm-video-card {
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 10px;
  overflow: hidden;
  transition: transform 0.14s, border-color 0.14s;
  display: flex;
  flex-direction: column;
  position: relative;
}
.bsm-video-card:hover {
  border-color: var(--bsm-blue);
  transform: translateY(-2px);
}
.bsm-video-card.selected {
  border-color: var(--bsm-pink);
  box-shadow: 0 0 0 2px var(--bsm-pink-soft);
}
.bsm-video-card.hidden-video {
  border-color: var(--bsm-amber);
}
.bsm-video-thumb {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  background: var(--bsm-surface-2);
  overflow: hidden;
  cursor: pointer;
}
.bsm-video-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bsm-video-duration {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  font-size: 11px;
}
.bsm-video-check {
  position: absolute;
  top: 7px;
  left: 7px;
  width: 18px;
  height: 18px;
  accent-color: var(--bsm-pink);
  cursor: pointer;
  z-index: 2;
}
.bsm-video-body {
  padding: 9px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
}
.bsm-video-title {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  cursor: pointer;
}
.bsm-video-title.invalid {
  color: var(--bsm-text-3);
  text-decoration: line-through;
}
.bsm-video-meta {
  font-size: 11.5px;
  color: var(--bsm-text-3);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

/* Video List Row */
.bsm-video-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bsm-video-row {
  position: relative;
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  padding: 8px 10px;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 10px;
}
.bsm-video-row.selected {
  border-color: var(--bsm-pink);
  background: var(--bsm-pink-soft);
}
.bsm-video-row img {
  width: 100px;
  height: 62px;
  object-fit: cover;
  border-radius: 6px;
}

/* Follow List Row */
.bsm-user-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bsm-user-row {
  display: grid;
  grid-template-columns: 24px 42px minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  padding: 9px 12px;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.14s, background 0.14s;
}
.bsm-user-row .bsm-btn { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: left; }
.bsm-user-row:hover {
  border-color: var(--bsm-blue);
}
.bsm-user-row.selected {
  border-color: var(--bsm-pink);
  background: var(--bsm-pink-soft);
}
.bsm-avatar-link {
  display: inline-flex;
  width: fit-content;
  border-radius: 50%;
}
.bsm-avatar-link:hover {
  outline: 2px solid var(--bsm-blue);
  outline-offset: 2px;
}
.bsm-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  object-fit: cover;
  background: var(--bsm-surface-2);
}

/* Floating Batch Bar */
.bsm-batch-bar {
  position: sticky;
  bottom: 12px;
  z-index: 20;
  margin-top: 14px;
  padding: 10px 16px;
  border-radius: 12px;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-pink);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

/* Progress bar */
.bsm-progress-wrap {
  flex-shrink: 0;
  background: var(--bsm-surface);
  border-bottom: 1px solid var(--bsm-blue);
  padding: 9px 18px;
}
.bsm-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: var(--bsm-surface-2);
  overflow: hidden;
  margin-top: 8px;
}
.bsm-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--bsm-pink), var(--bsm-blue));
  transition: width 0.2s ease;
}

/* Tabs */
.bsm-tabs {
  display: inline-flex;
  background: var(--bsm-surface-2);
  padding: 3px;
  border-radius: 10px;
  gap: 4px;
}
.bsm-tab {
  padding: 6px 14px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--bsm-text-2);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.bsm-tab.active {
  background: var(--bsm-surface);
  color: var(--bsm-pink);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

/* Sub-modal & Drawer */
.bsm-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483200;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.bsm-modal {
  width: min(560px, 94vw);
  max-height: 85vh;
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 14px;
  box-shadow: var(--bsm-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.bsm-modal-header {
  padding: 14px 18px;
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 15px;
  font-weight: 700;
}
.bsm-modal-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bsm-modal-footer {
  padding: 12px 18px;
  border-top: 1px solid var(--bsm-border);
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.bsm-drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483150;
  background: rgba(0, 0, 0, 0.35);
  display: flex;
  justify-content: flex-end;
}
.bsm-drawer {
  width: min(440px, 92vw);
  height: 100%;
  background: var(--bsm-surface);
  border-left: 1px solid var(--bsm-border);
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
}

/* Toast */
.bsm-toast-stack {
  position: fixed;
  top: 80px;
  right: 22px;
  z-index: 2147483300;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}
.bsm-toast {
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--bsm-surface);
  color: var(--bsm-text);
  border: 1px solid var(--bsm-border);
  border-left: 4px solid var(--bsm-blue);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
  font-size: 12.5px;
  font-weight: 500;
  max-width: 390px;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.bsm-toast-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.bsm-toast-action {
  flex-shrink: 0;
  padding: 3px 10px;
  border-radius: 6px;
  border: 1px solid var(--bsm-blue);
  background: var(--bsm-blue-soft);
  color: var(--bsm-blue);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.14s ease;
}
.bsm-toast-action:hover:not(:disabled) {
  background: var(--bsm-blue);
  color: #fff;
}
.bsm-toast-action:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.bsm-toast.success { border-left-color: var(--bsm-green); }
.bsm-toast.error { border-left-color: var(--bsm-red); }
.bsm-toast.warn { border-left-color: var(--bsm-amber); }

/* Empty state */
.bsm-empty {
  text-align: center;
  padding: 46px 20px;
  color: var(--bsm-text-3);
}

/* Form group */
.bsm-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.bsm-field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--bsm-text-2);
}
/* Native Favlist Infinite Pager */
.bsm-pager-divider {
  grid-column: 1 / -1;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 10px 0 4px;
  color: #9499a0;
  font-size: 12px;
  font-weight: 600;
}
.bsm-pager-divider::before,
.bsm-pager-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(148, 153, 160, 0.28);
}
.bsm-paged-card {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 8px;
  transition: transform 0.14s ease;
}
.bsm-paged-card.is-hidden {
  border: 2px solid #fa2;
  padding: 6px;
  background: rgba(255, 170, 34, 0.08);
}
.bsm-paged-cover-wrap {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: 6px;
  overflow: hidden;
  background: #f1f2f3;
}
.bsm-paged-cover-wrap img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bsm-paged-cover-stats {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 14px 8px 5px;
  background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.72));
  color: #fff;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  pointer-events: none;
}
.bsm-paged-title {
  margin-top: 8px;
  font-size: 14px;
  line-height: 1.4;
  color: inherit;
  text-decoration: none;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.bsm-paged-title:hover {
  color: #00aeec;
}
.bsm-paged-meta {
  margin-top: 4px;
  font-size: 12px;
  color: #9499a0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bsm-pager-bar {
  margin: 14px 0 6px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid rgba(148, 153, 160, 0.28);
  background: rgba(148, 153, 160, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12.5px;
  color: #61666d;
}
.bsm-pager-bar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bsm-pager-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(148, 153, 160, 0.45);
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}
.bsm-pager-btn:hover:not(:disabled) {
  border-color: #00aeec;
  color: #00aeec;
}
.bsm-pager-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Native Follow List Infinite Pager (seamless native-matched fallback + cloned cards) */
.bsm-follow-paged-card {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  padding: 14px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  transition: background 0.14s ease, box-shadow 0.14s ease;
}
.bsm-follow-paged-card:hover {
  background: rgba(148, 153, 160, 0.06);
}
.bsm-follow-cloned-card {
  position: relative;
}
.bsm-follow-cloned-card.is-selected {
  border-radius: 10px;
  box-shadow: 0 0 0 2px rgba(0, 174, 236, 0.35);
}
.bsm-follow-paged-avatar {
  flex-shrink: 0;
  width: 68px;
  height: 68px;
  border-radius: 50%;
  overflow: hidden;
  background: rgba(148, 153, 160, 0.16);
  display: block;
}
.bsm-follow-paged-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bsm-follow-paged-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bsm-follow-paged-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.bsm-follow-paged-name {
  font-size: 16px;
  font-weight: 500;
  line-height: 1.35;
  color: inherit;
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bsm-follow-paged-name:hover {
  color: #00aeec;
}
.bsm-follow-paged-name.is-vip {
  color: #fb7299;
}
.bsm-follow-paged-name.is-invalid {
  opacity: 0.65;
  text-decoration: line-through;
}
.bsm-follow-paged-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  color: #00aeec;
  background: rgba(0, 174, 236, 0.12);
}
.bsm-follow-paged-sign {
  font-size: 12px;
  line-height: 1.45;
  color: #9499a0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bsm-follow-paged-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.bsm-follow-paged-card .bsm-follow-paged-btn {
  padding: 5px 16px;
  border-radius: 6px;
  border: none;
  background: #f1f2f3;
  color: #61666d;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  transition: all 0.14s ease;
}
.bsm-follow-paged-card .bsm-follow-paged-btn:hover:not(:disabled) {
  background: #e3e5e7;
  color: #18191c;
}
.bsm-follow-paged-btn:not(.is-followed) {
  background: #00aeec !important;
  border-color: #00aeec !important;
  color: #fff !important;
}
.bsm-follow-paged-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

/* Quick unfollow button & unfollowed card state */
.bsm-quick-unfollow-host,
.bsm-follow-paged-card {
  position: relative;
}
.bsm-quick-unfollow-btn {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 4;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 153, 160, 0.32);
  background: rgba(255, 255, 255, 0.88);
  color: #757b84;
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
  transition: all 0.14s ease;
}
.bsm-quick-unfollow-btn:hover:not(:disabled) {
  border-color: #f43f5e;
  background: #f43f5e;
  color: #fff;
}
.bsm-quick-unfollow-btn.is-undo {
  border-color: #00aeec;
  background: #00aeec;
  color: #fff;
  opacity: 1 !important;
  filter: none !important;
}
.bsm-quick-unfollow-btn.is-undo:hover:not(:disabled) {
  border-color: #0095cc;
  background: #0095cc;
  color: #fff;
}
.bsm-quick-unfollow-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.bsm-card-unfollowed > :not(.bsm-quick-unfollow-btn) {
  opacity: 0.45;
  filter: grayscale(0.55);
  transition: opacity 0.16s ease, filter 0.16s ease;
}

/* Cross-page batch checkboxes */
.bsm-follow-paged-check {
  display: none;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  align-self: center;
  padding: 4px;
  cursor: pointer;
}
[data-bsm-batch-active="1"] .bsm-follow-paged-check {
  display: inline-flex;
}
.bsm-follow-paged-check input[type="checkbox"],
.bsm-fav-paged-check input[type="checkbox"] {
  width: 17px;
  height: 17px;
  accent-color: #00aeec;
  cursor: pointer;
  margin: 0;
}
.bsm-follow-paged-card.is-selected,
.bsm-paged-card.is-selected {
  border-color: #00aeec !important;
  box-shadow: 0 0 0 2px rgba(0, 174, 236, 0.22);
}
.bsm-fav-paged-check {
  display: none;
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 6;
  padding: 4px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  cursor: pointer;
}
[data-bsm-fav-batch-active="1"] .bsm-fav-paged-check {
  display: inline-flex;
}

/* Floating cross-page batch action bar */
.bsm-native-batch-bar {
  position: fixed;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  z-index: 99910;
  max-width: min(92vw, 760px);
  padding: 10px 16px;
  border-radius: 12px;
  background: var(--bsm-surface);
  color: var(--bsm-text);
  border: 1px solid var(--bsm-blue);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
}
.bsm-native-batch-bar[hidden] {
  display: none;
}
.bsm-native-batch-summary {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--bsm-text);
}
.bsm-native-batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

/* Floating Back-to-top & Unfollow history pills */
.bsm-back-to-top,
.bsm-unfollow-fab {
  position: fixed;
  right: 22px;
  z-index: 99895;
  padding: 7px 13px;
  border-radius: 999px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface);
  color: var(--bsm-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
  transition: transform 0.16s ease, border-color 0.16s ease, color 0.16s ease;
  user-select: none;
}
.bsm-unfollow-fab {
  bottom: 76px;
}
.bsm-back-to-top {
  bottom: 118px;
}
.bsm-back-to-top[hidden],
.bsm-unfollow-fab[hidden] {
  display: none;
}
.bsm-back-to-top:hover,
.bsm-unfollow-fab:hover {
  transform: translateY(-2px);
  border-color: var(--bsm-blue);
  color: var(--bsm-blue);
}

/* Unfollow history drawer list */
.bsm-unfollow-history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bsm-unfollow-history-item {
  display: grid;
  grid-template-columns: 18px 38px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
}
.bsm-unfollow-history-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bsm-unfollow-history-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--bsm-text);
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bsm-unfollow-history-name:hover {
  color: var(--bsm-blue);
}

/* Workbench inactivity bucket pills */
.bsm-activity-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.bsm-activity-pills[hidden] {
  display: none;
}
.bsm-activity-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
  color: var(--bsm-text-2);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.14s ease;
}
.bsm-activity-pill:hover {
  border-color: var(--bsm-blue);
  color: var(--bsm-blue);
}
.bsm-activity-pill.active {
  border-color: var(--bsm-pink);
  background: var(--bsm-pink-soft);
  color: var(--bsm-pink);
  font-weight: 600;
}

/* ==================== Redesigned Workbench Spatial System ==================== */
.bsm-topbar-tabs {
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
.bsm-topbar-seg {
  padding: 2px;
  border-radius: 9px;
  gap: 2px;
}
.bsm-topbar-seg .bsm-tab {
  padding: 4px 11px;
  font-size: 12px;
  border-radius: 7px;
  transition: background 0.14s, color 0.14s, box-shadow 0.14s;
}
.bsm-topbar-seg .bsm-tab:hover:not(.active) {
  color: var(--bsm-text);
}

.bsm-subview {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* Split list view (inner folder/group rail + main content) */
.bsm-split-view {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 216px minmax(0, 1fr);
  overflow: hidden;
  background: var(--bsm-bg);
}

.bsm-rail {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bsm-surface);
  border-right: 1px solid var(--bsm-border);
  overflow: hidden;
}
.bsm-rail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 10px 8px 12px;
  border-bottom: 1px solid var(--bsm-border);
  flex-shrink: 0;
}
.bsm-rail-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--bsm-text-2);
  letter-spacing: 0.02em;
}
.bsm-rail-actions {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.bsm-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--bsm-text-2);
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}
.bsm-icon-btn:hover:not(:disabled) {
  background: var(--bsm-surface-2);
  color: var(--bsm-text);
}
.bsm-icon-btn.is-danger:hover:not(:disabled) {
  background: var(--bsm-red-soft);
  color: var(--bsm-red);
}
.bsm-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.bsm-rail-uid-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
  flex-shrink: 0;
}
.bsm-rail-uid-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  color: var(--bsm-text-2);
}
.bsm-rail-uid-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: var(--bsm-text);
}
.bsm-rail-uid-bar.is-other .bsm-rail-uid-label {
  color: var(--bsm-blue);
}
.bsm-rail-uid-editor {
  display: flex;
  align-items: center;
  gap: 5px;
}
.bsm-rail-uid-editor .bsm-input {
  flex: 1;
  min-width: 0;
  padding: 4px 7px;
  font-size: 12px;
}

.bsm-rail-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.bsm-rail-divider {
  height: 1px;
  margin: 5px 6px;
  background: var(--bsm-border);
  flex-shrink: 0;
}
.bsm-rail-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--bsm-text-2);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
  user-select: none;
}
.bsm-rail-item:hover {
  background: var(--bsm-surface-2);
  color: var(--bsm-text);
}
.bsm-rail-item.active {
  background: var(--bsm-pink-soft);
  border-color: rgba(251, 114, 153, 0.28);
  color: var(--bsm-pink);
  font-weight: 600;
}
.bsm-rail-item-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.bsm-rail-item-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bsm-rail-item-lock {
  display: inline-flex;
  align-items: center;
  opacity: 0.7;
  flex-shrink: 0;
}
.bsm-rail-item-count {
  font-size: 11px;
  font-weight: 500;
  color: var(--bsm-text-3);
  flex-shrink: 0;
}
.bsm-rail-item.active .bsm-rail-item-count {
  color: var(--bsm-pink);
  opacity: 0.85;
}
.bsm-rail-item-actions {
  display: none;
  align-items: center;
  gap: 1px;
  flex-shrink: 0;
}
.bsm-rail-item:hover .bsm-rail-item-actions,
.bsm-rail-item:focus-within .bsm-rail-item-actions,
.bsm-rail-item.active .bsm-rail-item-actions {
  display: inline-flex;
}
.bsm-rail-item:hover .bsm-rail-item-count,
.bsm-rail-item:focus-within .bsm-rail-item-count,
.bsm-rail-item.active .bsm-rail-item-count {
  display: none;
}
.bsm-rail-item.no-actions:hover .bsm-rail-item-count,
.bsm-rail-item.no-actions:focus-within .bsm-rail-item-count,
.bsm-rail-item.no-actions.active .bsm-rail-item-count {
  display: inline;
}
.bsm-rail-item-actions .bsm-icon-btn {
  width: 22px;
  height: 22px;
}

/* Right content column of split view */
.bsm-split-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bsm-surface);
}
.bsm-filter-bar {
  flex-shrink: 0;
  padding: 9px 16px;
  background: var(--bsm-surface);
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.bsm-filter-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
.bsm-filter-row .bsm-search-input {
  flex: 1 1 190px;
  min-width: 150px;
}
.bsm-advanced-filters {
  padding-top: 6px;
  border-top: 1px dashed var(--bsm-border);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
.bsm-filter-toggle {
  position: relative;
}
.bsm-filter-toggle.has-active::after {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bsm-pink);
  margin-left: 2px;
}
.bsm-layout-toggle {
  display: inline-flex;
  background: var(--bsm-surface-2);
  border: 1px solid var(--bsm-border);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
}
.bsm-layout-toggle button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--bsm-text-2);
  cursor: pointer;
}
.bsm-layout-toggle button.active {
  background: var(--bsm-surface);
  color: var(--bsm-pink);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

/* Compact selection + stats utility subbar */
.bsm-list-subbar {
  flex-shrink: 0;
  padding: 6px 16px;
  background: var(--bsm-bg);
  border-bottom: 1px solid var(--bsm-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 12px;
}
.bsm-list-subbar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.bsm-list-subbar-stats {
  color: var(--bsm-text-3);
  font-size: 12px;
  white-space: nowrap;
}
.bsm-inline-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--bsm-text-2);
  cursor: pointer;
  user-select: none;
}

/* Contextual bottom dock (only shown when selection > 0) */
.bsm-view-dock.bsm-dock-contextual {
  background: var(--bsm-surface);
  border-top: 1px solid var(--bsm-pink);
  box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.08);
  padding: 8px 16px;
}
.bsm-root[data-theme="dark"] .bsm-view-dock.bsm-dock-contextual {
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.35);
}

/* 2-column stepped card layout for AI Grouping & Zone Classification */
.bsm-panel-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 24px;
  background: var(--bsm-bg);
}
.bsm-context-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  margin-bottom: 14px;
  border-radius: 10px;
  border: 1px solid rgba(0, 174, 236, 0.3);
  background: var(--bsm-blue-soft);
  color: var(--bsm-text);
  font-size: 12.5px;
}
.bsm-step-grid {
  display: grid;
  grid-template-columns: minmax(310px, 4fr) minmax(0, 6fr);
  gap: 16px;
  align-items: start;
}
.bsm-step-grid.is-zone {
  grid-template-columns: minmax(0, 6fr) minmax(300px, 4fr);
}
.bsm-step-card {
  background: var(--bsm-surface);
  border: 1px solid var(--bsm-border);
  border-radius: 12px;
  padding: 16px 18px;
  box-shadow: var(--bsm-card-shadow);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bsm-step-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--bsm-border);
}
.bsm-step-badge {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--bsm-pink-soft);
  color: var(--bsm-pink);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.bsm-step-badge.is-blue {
  background: var(--bsm-blue-soft);
  color: var(--bsm-blue);
}
.bsm-step-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--bsm-text);
}
.bsm-step-desc {
  font-size: 12px;
  color: var(--bsm-text-3);
  margin-top: 1px;
}
.bsm-step-divider {
  height: 1px;
  background: var(--bsm-border);
  margin: 2px 0;
}
.bsm-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}
.bsm-form-grid .bsm-field {
  min-width: 0;
}
.bsm-form-grid .bsm-select,
.bsm-form-grid .bsm-input {
  width: 100%;
}

/* Themed JSON file dropzone */
.bsm-file-dropzone {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1.5px dashed var(--bsm-border);
  background: var(--bsm-surface-2);
  transition: border-color 0.15s, background 0.15s;
}
.bsm-file-dropzone-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.bsm-file-dropzone-hint {
  font-size: 12px;
  color: var(--bsm-text-3);
}
.bsm-file-dropzone .bsm-textarea {
  background: var(--bsm-surface);
  min-height: 140px;
}
.bsm-export-fallback {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bsm-surface-2);
  border: 1px solid var(--bsm-border);
  font-size: 12px;
  color: var(--bsm-text-2);
}
.bsm-result-box {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--bsm-border);
  background: var(--bsm-surface-2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bsm-result-box h4 {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
.bsm-muted {
  color: var(--bsm-text-3);
}

@media (max-width: 960px) {
  .bsm-root .bsm-step-grid,
  .bsm-root .bsm-step-grid.is-zone {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 900px) {
  .bsm-root .bsm-split-view {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .bsm-root .bsm-rail {
    border-right: none;
    border-bottom: 1px solid var(--bsm-border);
    max-height: 148px;
  }
  .bsm-root .bsm-rail-list {
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 6px 10px;
    gap: 6px;
  }
  .bsm-root .bsm-rail-divider {
    width: 1px;
    height: auto;
    margin: 2px 2px;
  }
  .bsm-root .bsm-rail-item {
    flex: 0 0 auto;
    max-width: 220px;
  }
  .bsm-root .bsm-topbar {
    height: auto;
    min-height: 52px;
    flex-wrap: wrap;
    padding: 7px 14px;
    gap: 6px;
  }
  .bsm-root .bsm-topbar-left {
    flex-wrap: wrap;
  }
}

@media (max-width: 560px) {
  .bsm-root .bsm-form-grid {
    grid-template-columns: 1fr;
  }
}
.bsm-root .bsm-floating-workbench {
  position: absolute;
  width: min(780px, calc(100% - 16px));
  height: min(650px, calc(100% - 16px));
  border-radius: 16px;
}
.bsm-root .bsm-floating-space {
  width: min(1200px, 88%, calc(100% - 16px));
  height: min(820px, 86%, calc(100% - 16px));
}
.bsm-root .bsm-floating-block { grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.bsm-root .bsm-floating-block[data-view="settings"] {
  width: min(var(--bsm-compact-panel-width), calc(100% - 16px));
  height: auto;
  max-height: calc(100% - 16px);
}
@media (max-width: 720px) {
  .bsm-root .bsm-floating-space { width: calc(100% - 16px); }
}
.bsm-root .bsm-floating-backdrop {
  background: transparent;
  backdrop-filter: none;
  pointer-events: none;
  visibility: hidden;
}
.bsm-root .bsm-floating-backdrop.open { visibility: visible; }
.bsm-floating-backdrop.open > .bsm-floating-workbench { pointer-events: auto; }

/* Unified Download Matrix & Table */
.bsm-matrix {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 96px;
  overflow: auto;
}
.bsm-matrix-cell {
  width: 11px;
  height: 11px;
  border-radius: 3px;
  background: var(--bsm-surface-2);
}
.bsm-matrix-cell.downloading { background: var(--bsm-blue); }
.bsm-matrix-cell.done { background: var(--bsm-green); }
.bsm-matrix-cell.failed { background: var(--bsm-red); }
.bsm-matrix-cell.skipped { background: var(--bsm-amber); }
.bsm-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.bsm-table th, .bsm-table td {
  padding: 8px 9px;
  border-bottom: 1px solid var(--bsm-border);
  text-align: left;
  vertical-align: middle;
}
.bsm-table th { color: var(--bsm-text-2); font-weight: 600; }
.bsm-btn-icon { width: 30px; height: 30px; padding: 0; }
.bsm-root[data-theme="amoled"] .bsm-view-dock.bsm-dock-contextual {
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.55);
}
@media (min-width: 721px) {
  .bsm-nav-item[data-view="settings"] { margin-top: auto; }
  .bsm-sidebar-footer { margin-top: 6px; }
}
.bsm-root [data-advanced] > summary { font-size: 15px; font-weight: 600; cursor: pointer; }
.bsm-root [data-advanced] label, .bsm-root .bsm-video-fields > label {
  display: flex; gap: 12px; align-items: center; margin: 12px 0; flex-wrap: wrap;
}
.bsm-root [data-advanced] .bsm-input { flex: 1; min-width: 180px; }
.bsm-root .bsm-video-fields { border: 0; min-width: 0; padding: 0; }
.bsm-root .bsm-video-actions, .bsm-root .bsm-video-context { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }
.bsm-root .bsm-video-context { justify-content: space-between; }
.bsm-root .bsm-video-note { color: var(--bsm-text-2); line-height: 1.6; }
.bsm-root .bsm-video-parts { display: grid; max-height: 180px; overflow: auto; }
.bsm-root .bsm-video-sr-only { position: absolute; clip-path: inset(100%); }
.bsm-root .bsm-video-details { margin-top: 12px; }
.bsm-root [data-history-card] { overflow-x: auto; }
.bsm-root [data-delete], .bsm-root [data-unfollow] { margin-left: 8px; }
@media (min-width: 901px) and (max-width: 1160px) {
  .bsm-root .bsm-brand { padding-inline: 2px; gap: 7px; }
  .bsm-root .bsm-brand-title { white-space: nowrap; }
  .bsm-root .bsm-shell { grid-template-columns: 156px minmax(0,1fr); }
  .bsm-root .bsm-split-view { grid-template-columns: 172px minmax(0,1fr); }
  .bsm-root .bsm-topbar-status { display: none; }
}
@media (max-width: 1000px) {
  .bsm-root .bsm-topbar { flex-wrap: wrap; height: auto; padding: 8px 12px; }
  .bsm-root .bsm-topbar-left { flex-wrap: wrap; }
}
`;

export function injectBsmStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(BSM_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = BSM_STYLE_ID;
  style.textContent = BSM_STYLES;
  (document.head || document.documentElement).appendChild(style);
}

export function bindBsmTheme(root) {
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => {
    const theme = settingsStore.get('theme');
    root.dataset.theme = theme === 'auto' ? (colorScheme.matches ? 'dark' : 'light') : theme;
  };
  colorScheme.addEventListener('change', applyTheme);
  watchSettingsChange((current, previous) => {
    if (current.theme !== previous.theme) applyTheme();
  });
  applyTheme();
  return applyTheme;
}
