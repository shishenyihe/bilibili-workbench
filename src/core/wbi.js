import { md5 } from './md5.js';
import { gmStore, WBI_KEY } from './storage.js';
import { biliGet } from './http.js';

const WBI_KEY_TTL = 6 * 60 * 60 * 1000; // 6 hours TTL (fixes legacy stale key bug)
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52,
];

let cachedSelfMid = null;

export function getMixinKey(orig) {
  return MIXIN_KEY_ENC_TAB.map((n) => orig[n] || '').join('').slice(0, 32);
}

export function encWbi(params, imgKey, subKey, customWts = null) {
  const mixinKey = getMixinKey(imgKey + subKey);
  const wts = customWts != null ? Math.round(customWts) : Math.round(Date.now() / 1000);
  const chrFilter = /[!'()*]/g;
  const fullParams = { ...params, wts };
  const query = Object.keys(fullParams)
    .sort()
    .map((key) => {
      const value = String(fullParams[key] ?? '').replace(chrFilter, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');
  const wRid = md5(query + mixinKey);
  return `${query}&w_rid=${wRid}`;
}

export async function fetchNavInfo() {
  const res = await biliGet('https://api.bilibili.com/x/web-interface/nav');
  return res?.data || {};
}

export async function getSelfMid(force = false) {
  if (!force && cachedSelfMid !== null) return cachedSelfMid;
  try {
    const data = await fetchNavInfo();
    if (data?.isLogin && data?.mid) {
      cachedSelfMid = String(data.mid);
      // Opportunistically refresh WBI keys from nav response
      const imgUrl = data?.wbi_img?.img_url || '';
      const subUrl = data?.wbi_img?.sub_url || '';
      if (imgUrl && subUrl) {
        const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.'));
        const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.'));
        gmStore.set(WBI_KEY, { img_key: imgKey, sub_key: subKey, savedAt: Date.now() });
      }
      return cachedSelfMid;
    }
    cachedSelfMid = '';
    return '';
  } catch {
    return '';
  }
}

export function resetSelfMidCache() {
  cachedSelfMid = null;
}

export async function getWbiKeys(force = false) {
  if (!force) {
    const cached = gmStore.get(WBI_KEY, null);
    if (cached && cached.img_key && cached.sub_key && Date.now() - (cached.savedAt || 0) < WBI_KEY_TTL) {
      return { img_key: cached.img_key, sub_key: cached.sub_key };
    }
  }
  const data = await fetchNavInfo();
  const imgUrl = data?.wbi_img?.img_url || '';
  const subUrl = data?.wbi_img?.sub_url || '';
  if (!imgUrl || !subUrl) {
    throw new Error('无法获取 B 站 WBI 密钥');
  }
  const keys = {
    img_key: imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.')),
    sub_key: subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.')),
    savedAt: Date.now(),
  };
  gmStore.set(WBI_KEY, keys);
  return { img_key: keys.img_key, sub_key: keys.sub_key };
}

export async function getWbiSignedQuery(params = {}, forceRefreshKeys = false) {
  const { img_key, sub_key } = await getWbiKeys(forceRefreshKeys);
  return encWbi(params, img_key, sub_key);
}
