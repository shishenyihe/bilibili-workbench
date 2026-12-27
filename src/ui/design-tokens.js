// Synchronized Workbench Design System Tokens (Bilibili Edition)
// Neutral palette, spacing, radii, and elevation match Douyin Workbench 1:1;
// only platform accent colors (--bsm-pink / --bsm-blue) are customized.

export const BSM_DESIGN_TOKENS_CSS = `
.bsm-root {
  /* Platform Accents */
  --bsm-pink: #FB7299;
  --bsm-pink-hover: #FF85A7;
  --bsm-pink-soft: rgba(251, 114, 153, 0.14);
  --bsm-blue: #00AEEC;
  --bsm-blue-hover: #22C1FA;
  --bsm-blue-soft: rgba(0, 174, 236, 0.14);
  --bsm-accent: var(--bsm-pink);
  --bsm-accent-hover: var(--bsm-pink-hover);
  --bsm-accent-soft: var(--bsm-pink-soft);

  /* Semantic Colors (Shared) */
  --bsm-green: #22C55E;
  --bsm-green-soft: rgba(34, 197, 94, 0.14);
  --bsm-amber: #F59E0B;
  --bsm-amber-soft: rgba(245, 158, 11, 0.16);
  --bsm-red: #EF4444;
  --bsm-red-soft: rgba(239, 68, 68, 0.14);

  /* Neutral Light Palette (Shared) */
  --bsm-bg: #F5F6FA;
  --bsm-surface: #FFFFFF;
  --bsm-surface-2: #EEF0F6;
  --bsm-hover: #E5E8F0;
  --bsm-border: rgba(15, 23, 42, 0.09);
  --bsm-border-strong: rgba(15, 23, 42, 0.18);
  --bsm-text: #141824;
  --bsm-text-2: #5B6475;
  --bsm-text-3: #8A93A5;
  --bsm-shadow: 0 22px 60px rgba(15, 23, 42, 0.16);
  --bsm-card-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);

  /* Geometry & Typography (Shared) */
  --bsm-radius-shell: 16px;
  --bsm-radius-card: 12px;
  --bsm-radius-ctrl: 8px;
  --bsm-radius-pill: 999px;
  --bsm-sidebar-w: 196px;
  --bsm-topbar-h: 52px;
  --bsm-compact-panel-width: 420px;

  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color: var(--bsm-text);
  color-scheme: light;
  font-size: 13px;
  line-height: 1.48;
  box-sizing: border-box;
}

.bsm-root[data-theme="dark"] {
  color-scheme: dark;
  --bsm-bg: #121318;
  --bsm-surface: #1A1C24;
  --bsm-surface-2: #222531;
  --bsm-hover: #292D3B;
  --bsm-border: rgba(255, 255, 255, 0.09);
  --bsm-border-strong: rgba(255, 255, 255, 0.16);
  --bsm-text: #F3F5FA;
  --bsm-text-2: #9AA3B5;
  --bsm-text-3: #6E778A;
  --bsm-shadow: 0 24px 68px rgba(0, 0, 0, 0.54);
  --bsm-card-shadow: 0 2px 12px rgba(0, 0, 0, 0.28);
}

.bsm-root[data-theme="amoled"] {
  color-scheme: dark;
  --bsm-bg: #000000;
  --bsm-surface: #090A0E;
  --bsm-surface-2: #12141B;
  --bsm-hover: #1B1E28;
  --bsm-border: rgba(255, 255, 255, 0.11);
  --bsm-border-strong: rgba(255, 255, 255, 0.19);
  --bsm-text: #F3F5FA;
  --bsm-text-2: #9AA3B5;
  --bsm-text-3: #6E778A;
  --bsm-shadow: 0 24px 72px rgba(0, 0, 0, 0.78);
  --bsm-card-shadow: 0 2px 12px rgba(0, 0, 0, 0.45);
}
`;
