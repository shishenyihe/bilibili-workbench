import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BSM_VERSION } from './src/core/utils.js';
import { getIpLocationMatches } from './src/modules/ip-location-routes.js';
import { CONTENT_BLOCK_EXCLUDES, CONTENT_BLOCK_MATCHES } from './src/modules/content-block.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(__dirname, 'src');
const DIST_DIR = path.join(__dirname, 'dist');
const OUT_FILE = path.join(DIST_DIR, 'bilibili-space-manager.user.js');
const DEV_FILE = path.join(DIST_DIR, 'bilibili-space-manager.local.user.js');

const MODULE_ORDER = [
  'core/md5.js',
  'core/utils.js',
  'core/zones.js',
  'core/storage.js',
  'core/http.js',
  'core/wbi.js',
  'modules/fav-fix.js',
  'modules/fav-classifier.js',
  'modules/fav-manager.js',
  'modules/fav-snapshot.js',
  'modules/follow.js',
  'modules/follow-classifier.js',
  'modules/video-download.js',
  'modules/video-download-files.js',
  'modules/video-download-merge.js',
  'modules/video-download-queue.js',
  'modules/batch-download.js',
  'ui/icons.js',
  'ui/design-tokens.js',
  'ui/styles.js',
  'ui/components.js',
  'modules/follow-quick-unfollow.js',
  'modules/follow-pager.js',
  'modules/fav-pager.js',
  'ui/video-download-panel.js',
  'ui/video-settings.js',
  'ui/views/follow-ai-panel.js',
  'ui/views/follow-view.js',
  'ui/views/fav-classifier-panels.js',
  'ui/views/fav-manager-view.js',
  'ui/views/fav-fix-view.js',
  'ui/views/download-center-view.js',
  'ui/views/shared-settings-view.js',
  'ui/views/settings-view.js',
  'modules/content-block-rules.js',
  'modules/content-block.js',
  'modules/content-block-response.js',
  'ui/views/content-block-view.js',
  'ui/floating-dock.js',
  'ui/shell.js',
  'modules/ip-location-routes.js',
  'modules/ip-location-comments.js',
  'modules/ip-location.js',
  'modules/video-bvid.js',
  'main.js',
];

export function buildUserscriptHeader({ localUrl } = {}) {
  const name = localUrl ? '本地开发自动同步版' : '关注管理 + 收藏管理 + 失效修复 + 智能分类';
  const matches = [...new Set([...getIpLocationMatches(), ...CONTENT_BLOCK_MATCHES])]
    .map(pattern => `// @match        ${pattern}`).join('\n');
  const excludes = CONTENT_BLOCK_EXCLUDES.map(pattern => `// @exclude      ${pattern}`).join('\n');
  const requireLine = localUrl ? `// @require      ${localUrl}\n` : '';
  const localizedName = localUrl ? '' : '// @name:zh-CN   哔哩工作台（Bili Workbench）\n';
  return `// ==UserScript==
// @name         [Bilibili] 空间全能管理器 (${name})
${localizedName}// @namespace    bilibili-space-manager
// @version      ${BSM_VERSION}
// @description  B 站关注与收藏管理、失效修复、智能分类、视频下载、内容屏蔽、BV 号与评论 IP 属地
// @author       Bilibili Space Manager Contributors
// @license      GPL-3.0-or-later
${matches}
${excludes}
// @connect      api.bilibili.com
// @connect      api.vc.bilibili.com
// @connect      bilivideo.com
// @connect      bilivideo.cn
// @connect      hdslb.com
// @connect      www.bilibili.com
// @connect      localhost
// @connect      127.0.0.1
// @connect      [::1]
// @connect      cdn.jsdelivr.net
// @connect      biliplus.com
// @connect      www.biliplus.com
// @connect      jijidown.com
// @connect      www.jijidown.com
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @grant        GM_notification
// @grant        GM_addValueChangeListener
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_removeValue
// @grant        GM_listValues
// @grant        GM_getValues
// @grant        GM_setValues
// @grant        GM_deleteValues
// @grant        unsafeWindow
// @run-at       document-start
${requireLine}// ==/UserScript==
`;
}

function stripModuleSyntax(code, relPath) {
  let out = code.replace(/\r\n/g, '\n');
  // Remove multi-line or single-line import statements at top level
  out = out.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '');
  // Convert `export default` or `export ` declarations
  out = out.replace(/^export\s+(async\s+function|function|const|let|var|class)\s+/gm, '$1 ');
  // Remove standalone `export { ... };`
  out = out.replace(/^export\s*\{[\s\S]*?\};?\s*$/gm, '');
  return `\n  // ==================== ${relPath} ====================\n${out.trim()}\n`;
}

export function buildBundle() {
  const parts = [];
  for (const relPath of MODULE_ORDER) {
    const fullPath = path.join(SRC_DIR, relPath);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing source module: ${relPath}`);
    }
    const raw = fs.readFileSync(fullPath, 'utf8');
    parts.push(stripModuleSyntax(raw, relPath));
  }

  const bundle = `${buildUserscriptHeader()}
;(function () {
  'use strict';
${parts.join('\n')}
})();
`;

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, bundle, 'utf8');
  fs.writeFileSync(DEV_FILE, buildUserscriptHeader({ localUrl: pathToFileURL(OUT_FILE).href }), 'utf8');
  return { outFile: OUT_FILE, devFile: DEV_FILE, size: Buffer.byteLength(bundle, 'utf8'), modules: MODULE_ORDER.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = buildBundle();
  console.log(`[build] Generated ${res.outFile} (${res.modules} modules, ${(res.size / 1024).toFixed(1)} KB)`);
  console.log(`[build] Generated local loader ${res.devFile}`);
}
