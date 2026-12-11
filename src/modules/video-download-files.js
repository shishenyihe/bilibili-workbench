import { gmRequest, isRateLimitError } from '../core/http.js';
import { safeVideoDownloadUrl, readVideoDownloadText } from './video-download.js';

const VIDEO_FILE_REFERER = 'https://www.bilibili.com/';
const VIDEO_FILE_LIMIT = 128 * 1024 * 1024;

export function videoDownloadName(context, part, template = '') {
  const fields = { title: context.title, part: part.title, p: part.page, bv: part.bvid, av: part.aid, ep: part.epId, cid: part.cid };
  const fallback = context.parts.length === 1 ? context.title
    : part.type === 'video' && part.title !== context.title ? `${context.title} - ${part.title} [${part.cid}]`
      : `${part.title} [${part.epId || part.cid}]`;
  return sanitizeVideoFilename(template.replace(/\{(title|part|p|bv|av|ep|cid)\}/g, (_, key) => fields[key] || '') || fallback);
}

function sanitizeVideoFilename(value) {
  const name = String(value).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim().replace(/^[. ]+|[. ]+$/g, '');
  const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
  return Array.from(safe).slice(0, 75).join('') || 'bilibili';
}

export function saveVideoDownloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function videoTimestamp(seconds, fractionDigits, ass = false) {
  const units = 10 ** fractionDigits;
  const ticks = Math.round(seconds * units);
  const pad = value => String(value).padStart(2, '0');
  const hours = Math.floor(ticks / (3600 * units));
  const whole = Math.floor(ticks / units);
  const fraction = String(ticks % units).padStart(fractionDigits, '0');
  return `${ass ? hours : pad(hours)}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}.${fraction}`;
}

export function videoDownloadVtt(body) {
  const cues = (Array.isArray(body) ? body : []).flatMap(({ from, to, content }) => {
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || !content) return [];
    const text = String(content).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
    if (!text) return [];
    const end = Math.max(Math.round(to * 1000), Math.round(from * 1000) + 1) / 1000;
    return [`${videoTimestamp(from, 3)} --> ${videoTimestamp(end, 3)}\n${text}`];
  });
  if (!cues.length) throw new Error('未发现字幕内容');
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

export function videoDownloadAss(xml, parser = new DOMParser()) {
  const doc = parser.parseFromString(String(xml).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), 'application/xml');
  if (doc.documentElement?.localName !== 'i') throw new Error('弹幕接口未返回有效 XML');
  const events = Array.from(doc.getElementsByTagName('d'), node => {
    const [time, mode, size, rgb] = (node.getAttribute('p') || '').split(',').map(Number);
    const text = node.textContent.replace(/[\\{}\r\n]/g, char => ({ '\\': '＼', '{': '｛', '}': '｝' }[char] || ' '));
    return { time, mode, size, rgb, text };
  }).filter(row => Number.isFinite(row.time) && row.time >= 0 && [1, 2, 3, 4, 5, 6].includes(row.mode) && row.text)
    .sort((a, b) => a.time - b.time);
  if (!events.length) throw new Error('未发现普通弹幕');
  const header = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1920', 'PlayResY: 1080', 'WrapStyle: 2',
    '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,sans-serif,42,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,8,0,0,0,1',
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const lanes = { scrolling: 0, top: 0, bottom: 0 };
  return [...header, ...events.map(({ time, mode, size, rgb, text }) => {
    const font = Math.max(24, Math.min(55, size * 1.6 || 42));
    const width = Math.ceil(Array.from(text).length * font);
    const group = mode === 4 ? 'bottom' : mode === 5 ? 'top' : 'scrolling';
    const lane = lanes[group]++ % (group === 'scrolling' ? 14 : 5);
    const y = group === 'bottom' ? 1030 - lane * 58 : 30 + lane * 58;
    const right = 1920 + width;
    const left = -width;
    const placement = group !== 'scrolling' ? `\\pos(960,${y})` : mode === 6
      ? `\\move(${left},${y},${right},${y})` : `\\move(${right},${y},${left},${y})`;
    const bgr = ((rgb & 255) << 16) | (rgb & 65280) | ((rgb >> 16) & 255);
    const color = Number.isInteger(rgb) ? bgr.toString(16).padStart(6, '0') : 'FFFFFF';
    const end = time + (group === 'scrolling' ? 8 : 4);
    return `Dialogue: 0,${videoTimestamp(time, 2, true)},${videoTimestamp(end, 2, true)},Default,,0,0,0,,{${placement}\\fs${Math.round(font)}\\c&H${color}&}${text}`;
  })].join('\n') + '\n';
}

export async function getVideoDownloadCaption(part, subtitle, signal) {
  if (subtitle) {
    const payload = await readVideoDownloadText(subtitle.url, 'json', signal);
    return videoDownloadVtt(payload?.body);
  }
  const xml = await readVideoDownloadText(`https://api.bilibili.com/x/v1/dm/list.so?oid=${part.cid}`, 'text', signal);
  return videoDownloadAss(xml);
}

function videoZipCrc(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function videoDownloadZip(entries) {
  const encoder = new TextEncoder();
  const utf8Flag = 1 << 11;
  const dosDate = 33; // 1980-01-01
  let offset = 0;
  let centralSize = 0;
  const localRecords = [];
  const centralRecords = [];
  for (const [name, text] of entries) {
    const filename = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = videoZipCrc(data);
    const local = new DataView(new ArrayBuffer(30));
    const central = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, utf8Flag, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, filename.length, true);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
    central.setUint32(42, offset, true);
    localRecords.push(local.buffer, filename, data);
    centralRecords.push(central.buffer, filename);
    offset += local.byteLength + filename.length + data.length;
    centralSize += central.byteLength + filename.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.size, true);
  end.setUint16(10, entries.size, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...localRecords, ...centralRecords, end.buffer], { type: 'application/zip' });
}

function browserVideoDownload(url, name, { signal, onProgress }) {
  if (typeof GM_download !== 'function') {
    throw new Error('当前脚本管理器未提供浏览器下载，可尝试 Blob 或 aria2');
  }
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    let task;
    const finish = (callback, value) => {
      signal.removeEventListener('abort', abort);
      callback(value);
    };
    const abort = () => {
      finish(reject, signal.reason);
      task?.abort?.();
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      task = GM_download({
        url, name, headers: { Referer: VIDEO_FILE_REFERER }, conflictAction: 'uniquify',
        onprogress: event => onProgress?.(event.loaded, event.total),
        onload: () => finish(resolve),
        onerror: event => {
          const error = new Error(event?.error === 'not_whitelisted'
            ? 'Tampermonkey 未允许此文件后缀，请在下载设置中添加，或改用 Blob'
            : '浏览器下载失败，可重试或切换下载方式');
          error.noBackup = ['not_whitelisted', 'not_enabled', 'not_supported', 'not_permitted'].includes(event?.error);
          finish(reject, error);
        },
        ontimeout: () => finish(reject, new Error('浏览器下载超时')),
      });
    } catch (error) {
      finish(reject, error);
    }
  });
}

export async function withVideoDownloadMirrors(urls, operation, signal) {
  let error = new Error('没有可用的资源地址');
  for (const url of urls) {
    signal.throwIfAborted();
    if (safeVideoDownloadUrl(url) !== url) continue;
    try {
      return await operation(url);
    } catch (failure) {
      signal.throwIfAborted();
      if (failure.noBackup || isRateLimitError(failure)) throw failure;
      error = failure;
    }
  }
  throw error;
}

export async function videoDownloadBytes(url, { signal, onProgress, limit = VIDEO_FILE_LIMIT, anonymous = true }) {
  if (limit < 1) throw new Error('文件过大，请改用浏览器下载或 aria2');
  const transfer = new AbortController();
  const result = await gmRequest({
    method: 'GET', url, anonymous, responseType: 'arraybuffer', timeout: 180_000,
    signal: AbortSignal.any([signal, transfer.signal]),
    headers: { Referer: VIDEO_FILE_REFERER },
    onprogress: ({ loaded, total }) => {
      if (Math.max(loaded || 0, total || 0) > limit) {
        const error = new Error('文件超过浏览器内存下载上限，请改用浏览器下载或 aria2');
        error.noBackup = true;
        transfer.abort(error);
      }
      onProgress?.(loaded, total);
    },
  });
  if (result.status < 200 || result.status >= 300) {
    const error = new Error(`HTTP ${result.status}`);
    error.status = result.status;
    throw error;
  }
  if (!(result.response instanceof ArrayBuffer) || !result.response.byteLength) throw new Error('资源为空');
  if (result.response.byteLength > limit) throw new Error('文件过大，请改用浏览器下载或 aria2');
  return result.response;
}

export function videoAriaCommand(file) {
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  return `aria2c --referer=${quote(VIDEO_FILE_REFERER)} --out=${quote(file.name)} -- ${quote(file.urls[0])}`;
}

export function validateVideoRpcEndpoint(raw) {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.hash || url.search || url.pathname === '/') {
    throw new Error('请输入本机 aria2 JSON-RPC 地址，例如 http://127.0.0.1:6800/jsonrpc');
  }
  return url.href;
}

async function videoRpcCall(settings, method, params, signal) {
  const res = await gmRequest({
    method: 'POST', url: validateVideoRpcEndpoint(settings.endpoint), anonymous: true,
    redirect: 'error', responseType: 'json', signal,
    headers: { 'Content-Type': 'application/json' },
    data: JSON.stringify({
      jsonrpc: '2.0', id: 'bsm-video', method,
      params: [...(settings.token ? [`token:${settings.token}`] : []), ...params],
    }),
  });
  const result = res.response;
  const missing = method === 'aria2.tellStatus' && /\bGID\b.*not found/i.test(result?.error?.message || '');
  if (missing) {
    const error = new Error('未找到 aria2 任务');
    error.ariaMissing = true;
    throw error;
  }
  if (result?.error) throw new Error('aria2 拒绝操作，请检查 RPC 密钥和下载目录');
  if (res.status < 200 || res.status >= 300) throw new Error(`本机 aria2 返回 HTTP ${res.status}`);
  if (result?.result == null) throw new Error('本机下载器未返回有效的 aria2 JSON-RPC 响应');
  return result.result;
}

export async function deliverVideoDownload(file, method, options) {
  const { signal, rpc } = options;
  signal.throwIfAborted();
  if (method === 'rpc') {
    if (file.rpcAttempted) {
      try {
        const task = await videoRpcCall(rpc, 'aria2.tellStatus', [file.gid, ['status']], signal);
        if (task.status === 'error' || task.status === 'removed') {
          await videoRpcCall(rpc, 'aria2.removeDownloadResult', [file.gid], signal);
        } else {
          return;
        }
      } catch (error) {
        if (!error.ariaMissing) throw error;
      }
    }
    file.rpcAttempted = true;
    await videoRpcCall(rpc, 'aria2.addUri', [
      file.urls, { out: file.name, referer: VIDEO_FILE_REFERER, gid: file.gid, ...(rpc.dir ? { dir: rpc.dir } : {}) },
    ], signal);
  } else if (method === 'blob') {
    if (file.size > VIDEO_FILE_LIMIT) throw new Error('文件超过浏览器内存下载上限，请改用浏览器下载或 aria2');
    const bytes = await withVideoDownloadMirrors(file.urls, url => videoDownloadBytes(url, options), signal);
    signal.throwIfAborted();
    saveVideoDownloadBlob(new Blob([bytes]), file.name);
  } else {
    await withVideoDownloadMirrors(file.urls, url => browserVideoDownload(url, file.name, options), signal);
  }
}

export const VIDEO_DOWNLOAD_MERGE_LIMIT = VIDEO_FILE_LIMIT;
