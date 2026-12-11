export const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/;
export const BSM_VERSION = '1.6.2';

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function debounce(fn, delay = 180) {
  let timer = null;
  const debounced = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delay);
  };
  debounced.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  return debounced;
}

export function randomSleep(minMs = 80, maxMs = 200) {
  const span = Math.max(0, maxMs - minMs);
  return sleep(minMs + Math.floor(Math.random() * (span + 1)));
}

export function chunkArray(arr, size) {
  const result = [];
  const step = Math.max(1, Number(size) || 1);
  for (let i = 0; i < arr.length; i += step) {
    result.push(arr.slice(i, i + step));
  }
  return result;
}

export function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeHTMLEntities(str) {
  const text = String(str ?? '');
  if (!text.includes('&')) return text;
  if (typeof document !== 'undefined') {
    const el = document.createElement('textarea');
    el.innerHTML = text;
    return el.value;
  }
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function escapeCSV(value) {
  const str = String(value ?? '');
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function bv2av(bvid) {
  if (!bvid || typeof bvid !== 'string') return '';
  const XOR_CODE = 23442827791579n;
  const MASK_CODE = 2251799813685247n;
  const BASE = 58n;
  const DATA = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf';
  const chars = bvid.split('');
  if (chars.length < 12) return '';
  [chars[3], chars[9]] = [chars[9], chars[3]];
  [chars[4], chars[7]] = [chars[7], chars[4]];
  let tmp = 0n;
  for (let i = 3; i < chars.length; i++) {
    const idx = DATA.indexOf(chars[i]);
    if (idx < 0) return '';
    tmp = tmp * BASE + BigInt(idx);
  }
  return String((tmp & MASK_CODE) ^ XOR_CODE);
}

export function getCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) return '';
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : '';
}

export function getCSRFToken() {
  return getCookie('bili_jct');
}

export function getSpaceMid() {
  if (typeof location === 'undefined') return '';
  const match = location.pathname.match(/\/(\d+)/);
  return match ? match[1] : '';
}

export function getCurrentFavFidFromURL() {
  if (typeof location === 'undefined') return '';
  try {
    const u = new URL(location.href);
    return u.searchParams.get('fid') || '';
  } catch {
    return '';
  }
}

export function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  if (num >= 100000000) return `${(num / 100000000).toFixed(2)}亿`;
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return String(num);
}

export function formatDate(tsSeconds, withTime = false) {
  const n = Number(tsSeconds);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const d = new Date(n > 1e12 ? n : n * 1000);
  const pad = (v) => String(v).padStart(2, '0');
  const datePart = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (!withTime) return datePart;
  return `${datePart} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export async function copyToClipboard(text) {
  const str = String(text ?? '');
  try {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(str, 'text');
      return true;
    }
  } catch {
    // fallback
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch {
    // fallback
  }
  if (typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      document.body.removeChild(ta);
      return false;
    }
  }
  return false;
}

export function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  a.addEventListener('click', (e) => e.stopPropagation(), { once: true });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60000);
  return { filename, size: blob.size };
}

export function normalizeImgUrl(url) {
  if (!url) return '';
  let out = String(url).trim();
  if (out.startsWith('//')) out = 'https:' + out;
  if (out.startsWith('http://')) out = out.replace(/^http:\/\//i, 'https://');
  return out;
}
