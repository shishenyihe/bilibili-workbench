import { biliGet, gmRequest } from '../core/http.js';
import { getWbiSignedQuery } from '../core/wbi.js';
import { getIpLocationRoute } from './ip-location-routes.js';

const VIDEO_DOWNLOAD_API = 'https://api.bilibili.com';
const VIDEO_DOWNLOAD_REFERER = 'https://www.bilibili.com/';
const VIDEO_DOWNLOAD_QUALITY = {
  127: '8K', 126: '杜比视界', 125: 'HDR', 120: '4K', 116: '1080P 60帧',
  112: '1080P 高码率', 80: '1080P', 74: '720P 60帧', 64: '720P',
  32: '480P', 16: '360P',
};

export function getDownloadRoute(href) {
  const url = new URL(href);
  const { hostname, pathname, searchParams } = url;
  const route = getIpLocationRoute(hostname, pathname);
  if (hostname !== 'www.bilibili.com' || !route) return null;
  const path = pathname.slice(pathname.indexOf(route.prefix));
  const videoId = path.match(/^\/video\/(BV[0-9A-Za-z]{10}|av\d+)(?:\/|$)/)?.[1] || '';
  const bvid = videoId.startsWith('BV') ? videoId : searchParams.get('bvid');
  const aid = videoId.startsWith('av') ? Number(videoId.slice(2)) : Number(searchParams.get('aid') || searchParams.get('oid'));
  const episode = path.match(/^\/(bangumi|cheese)\/play\/(ep|ss)(\d+)(?:\/|$)/);
  const details = {
    href, bvid: /^BV[0-9A-Za-z]{10}$/.test(bvid) ? bvid : '', aid,
    cid: Number(searchParams.get('cid')), page: Number(searchParams.get('p')) || 1,
  };
  if (episode) return { ...details, type: episode[1], [episode[2] === 'ep' ? 'epId' : 'seasonId']: Number(episode[3]) };
  if (videoId) return { ...details, type: 'video' };
  if (path.startsWith('/list/') || path.startsWith('/festival/')) {
    return { ...details, type: path.startsWith('/list/') ? 'list' : 'festival' };
  }
  return null;
}

async function downloadApi(path, params, { signed = false, read = biliGet, signal } = {}) {
  signal?.throwIfAborted();
  const query = signed ? await getWbiSignedQuery(params) : new URLSearchParams(params);
  signal?.throwIfAborted();
  const payload = await read(`${VIDEO_DOWNLOAD_API}${path}?${query}`, { signal, headers: { Referer: VIDEO_DOWNLOAD_REFERER } });
  if (payload.code !== 0) {
    const err = new Error(payload.message || payload.msg || 'B 站接口未返回资源');
    err.code = payload.code;
    err.rateLimited = [-412, -352, -509, -799].includes(payload.code);
    throw err;
  }
  return payload.data ?? payload.result ?? {};
}

function downloadPart(row, type, fallback = {}) {
  const aid = Number(row.aid || row.avid || fallback.aid || (type === 'video' && row.id));
  const bvid = row.bvid || fallback.bvid;
  const cid = Number(row.cid || fallback.cid);
  const epId = type === 'video' ? 0 : Number(row.ep_id || row.id);
  if (!cid || (type === 'video' ? !aid && !bvid : !epId)) return null;
  const page = Number(row.page) || 1;
  const title = [row.title, row.long_title].filter(Boolean).join(' ') || row.part || fallback.title || `P${page}`;
  return { id: `${type}:${epId || bvid || aid}:${cid}`, type, aid, bvid, cid, epId, page, title };
}

function downloadParts(rows) {
  const parts = new Map();
  for (const row of rows) if (row && !parts.has(row.id)) parts.set(row.id, row);
  return [...parts.values()];
}

function videoDownloadPages(video) {
  const pages = video?.pages?.length ? video.pages : [video];
  return pages.filter(Boolean).map((row, index) => downloadPart({
    ...row, page: row.page || index + 1, part: row.part || row.title,
  }, 'video', video));
}

function videoDownloadContext(title, parts, current) {
  if (!current) throw new Error('未识别到当前播放项，请等播放器加载后重试');
  return { title: title || current.title, parts: downloadParts([...parts, current]), currentId: current.id };
}

export async function loadVideoDownloadContext(route, state = {}, read = biliGet, signal) {
  const { type, bvid, aid, cid, page, seasonId, epId } = route;
  if (type === 'bangumi' || type === 'cheese') {
    const params = epId ? { ep_id: epId } : { season_id: seasonId };
    const path = type === 'bangumi' ? '/pgc/view/web/season' : '/pugv/view/web/season';
    const season = await downloadApi(path, params, { read, signal });
    const rows = [ ...(season.episodes || []), ...(season.section || []).flatMap(section => section.episodes || []) ];
    const parts = downloadParts(rows.map(row => downloadPart(row, type)));
    const displayedId = epId || Number(state.epInfo?.id || state.epId) || Number(season.user_status?.progress?.last_ep_id);
    const current = parts.find(part => part.epId === displayedId) || (!epId ? parts[0] : null);
    return videoDownloadContext(season.title, parts, current);
  }

  const video = type === 'festival' ? state.videoInfo : state.videoData;
  const mayUseState = video && (bvid ? video.bvid === bvid : aid ? Number(video.aid) === aid : true);
  const identity = bvid ? { bvid } : aid ? { aid } : null;
  const data = mayUseState && video.pages?.length ? video
    : identity ? await downloadApi('/x/web-interface/view', identity, { read, signal }) : video;
  const currentPages = videoDownloadPages(data).filter(Boolean);
  const current = cid ? currentPages.find(part => part.cid === cid) : currentPages.find(part => part.page === page);
  const displayed = current || (!cid && page === 1 ? currentPages[0] : null);
  const extra = type === 'festival' ? (state.sectionEpisodes || []).flatMap(videoDownloadPages)
    : type === 'list' ? (state.resourceList || []).flatMap(videoDownloadPages)
      : (data?.ugc_season?.sections || []).flatMap(section => (section.episodes || [])
          .flatMap(row => videoDownloadPages({ ...row.arc, ...row })));
  return videoDownloadContext(type === 'list' ? state.mediaListInfo?.title : data?.title, [...currentPages, ...extra], displayed);
}

export function safeVideoDownloadUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    const hostAllowed = ['bilivideo.com', 'bilivideo.cn', 'hdslb.com', 'bilibili.com'].some(domain =>
      url.hostname === domain || url.hostname.endsWith(`.${domain}`)
    );
    if (!hostAllowed) return '';
    url.protocol = 'https:';
    return url.href;
  } catch {
    return '';
  }
}

function videoDownloadUrls(row) {
  const urls = [row.baseUrl || row.base_url || row.url, ...(row.backupUrl || row.backup_url || [])];
  return [...new Set(urls.map(safeVideoDownloadUrl).filter(Boolean))];
}

export function parseVideoDownloadStreams(payload) {
  const data = payload.video_info || payload;
  const qualityLabel = id => VIDEO_DOWNLOAD_QUALITY[id] || `清晰度 ${id}`;
  const dash = data.dash || {};
  const track = (row, label, extension) => ({
    quality: Number(row.id), codec: row.codecs || '', bandwidth: Number(row.bandwidth) || 0,
    label, extension, urls: videoDownloadUrls(row),
  });
  const video = (dash.video || []).map(row =>
    track(row, [qualityLabel(row.id), row.codecs, row.frameRate && `${row.frameRate} fps`].filter(Boolean).join(' · '), 'm4s')
  ).filter(row => row.urls.length).sort((a, b) => b.quality - a.quality || b.bandwidth - a.bandwidth);
  const audio = [
    ...(dash.audio || []).map(row => track(row, `AAC · ${Math.round(row.bandwidth / 1000) || '—'} kbps`, 'm4a')),
    ...(dash.dolby?.audio || []).map(row => track(row, '杜比全景声', 'mp4')),
    ...(dash.flac?.audio ? [track(dash.flac.audio, 'Hi-Res 无损', 'mp4')] : []),
  ].filter(row => row.urls.length).sort((a, b) => b.bandwidth - a.bandwidth);
  const format = /^(flv|mp4)/i.exec(data.format || '')?.[1]?.toLowerCase();
  const knownSegments = (data.durl || []).map(row => ({
    urls: videoDownloadUrls(row), size: Number(row.size) || 0,
  }));
  const file = knownSegments.length && knownSegments.every(row => row.urls.length) && {
    quality: Number(data.quality), label: qualityLabel(data.quality), segments: knownSegments,
    extension: format || (/\.flv$/i.test(new URL(knownSegments[0].urls[0]).pathname) ? 'flv' : 'mp4'),
  };
  return { video, audio, file: file || null };
}

export async function loadVideoDownloadStreams(part, format, quality = 80, read = biliGet, signal) {
  const { type, bvid, aid, cid, epId } = part;
  const path = {
    video: '/x/player/wbi/playurl',
    bangumi: '/pgc/player/web/playurl',
    cheese: '/pugv/player/web/playurl',
  }[type];
  const params = {
    ...(bvid ? { bvid } : { avid: aid }),
    cid, ...(epId ? { ep_id: epId } : {}), qn: quality, fnver: 0,
    fnval: { dash: 4048, mp4: 1, flv: 0 }[format], fourk: 1,
    ...(format === 'mp4' ? { platform: 'html5', high_quality: 1 } : {}),
  };
  const data = await downloadApi(path, params, { signed: type === 'video' && read === biliGet, read, signal });
  const streams = parseVideoDownloadStreams(data);
  if (!streams.video.length && !streams.audio.length && !streams.file) {
    throw new Error('当前账号和地区没有可用的下载资源，或 B 站未提供此格式');
  }
  return streams;
}

export async function loadVideoDownloadSubtitles(part, read = biliGet, signal) {
  const ids = part.bvid ? { bvid: part.bvid } : { aid: part.aid };
  const data = await downloadApi('/x/player/wbi/v2', {
    ...ids, cid: part.cid, ...(part.epId ? { ep_id: part.epId } : {}),
  }, { signed: read === biliGet, read, signal });
  return (data.subtitle?.subtitles || []).map(row => ({
    url: safeVideoDownloadUrl(row.subtitle_url),
    language: row.lan || 'und', label: row.lan_doc || row.lan || '字幕',
  })).filter(row => row.url);
}

export async function readVideoDownloadText(url, responseType, signal) {
  const safeUrl = safeVideoDownloadUrl(url);
  if (!safeUrl) throw new Error('资源地址无效');
  const response = await gmRequest({
    url: safeUrl, method: 'GET', anonymous: true, responseType, signal,
    headers: { Referer: VIDEO_DOWNLOAD_REFERER },
  });
  if (response.status < 200 || response.status >= 300) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return responseType === 'json' ? response.response : (response.responseText ?? response.response);
}
