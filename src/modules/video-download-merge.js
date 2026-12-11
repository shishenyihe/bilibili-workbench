import { videoDownloadBytes, withVideoDownloadMirrors, VIDEO_DOWNLOAD_MERGE_LIMIT } from './video-download-files.js';

const VIDEO_FFMPEG_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/';
const VIDEO_FFMPEG_HASHES = {
  'ffmpeg-core.js': 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21',
  'ffmpeg-core.wasm': '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
};

// The single-threaded FFmpeg core exposes its Emscripten filesystem in a classic Worker.
function videoMergeWorker() {
  self.onmessage = async ({ data: { coreUrl, wasmUrl, video, audio } }) => {
    try {
      importScripts(coreUrl);
      const ffmpeg = await self.createFFmpegCore({
        mainScriptUrlOrBlob: coreUrl + '#' + btoa(JSON.stringify({ wasmURL: wasmUrl })),
      });
      ffmpeg.setLogger(() => {});
      ffmpeg.setProgress(({ time }) => self.postMessage({ time }));
      ffmpeg.FS.writeFile('video.m4s', new Uint8Array(video));
      ffmpeg.FS.writeFile('audio.m4s', new Uint8Array(audio));
      const status = ffmpeg.exec('-i', 'video.m4s', '-i', 'audio.m4s',
        '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', 'output.mp4');
      if (status !== 0) throw new Error('音轨或编码无法封装为 MP4');
      const result = ffmpeg.FS.readFile('output.mp4');
      self.postMessage({ result }, [result.buffer]);
    } catch (error) {
      self.postMessage({ error: error.message });
    }
  };
}

let videoMergeAssets = null;

async function getVideoMergeAssets(signal) {
  if (videoMergeAssets) return videoMergeAssets;
  const controller = new AbortController();
  const transfer = AbortSignal.any([signal, controller.signal]);
  try {
    const entries = await Promise.all(Object.entries(VIDEO_FFMPEG_HASHES).map(async ([name, hash]) => {
      const bytes = await videoDownloadBytes(VIDEO_FFMPEG_BASE + name, { signal: transfer, limit: 40 * 1024 * 1024 });
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const actual = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
      if (actual !== hash) throw new Error('合并组件完整性校验失败');
      return new Blob([bytes], { type: name.endsWith('.js') ? 'text/javascript' : 'application/wasm' });
    }));
    videoMergeAssets = entries;
    return entries;
  } finally {
    controller.abort();
  }
}

export async function muxVideoDownloadTracks(video, audio, [core, wasm], signal, onProgress) {
  signal.throwIfAborted();
  const urls = [
    URL.createObjectURL(core),
    URL.createObjectURL(wasm),
    URL.createObjectURL(new Blob(['(' + videoMergeWorker.toString() + ')();'], { type: 'text/javascript' })),
  ];
  let worker;
  try {
    worker = new Worker(urls[2]);
    let abort;
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.result) resolve(new Blob([data.result], { type: 'video/mp4' }));
        else onProgress?.(data.time);
      };
      worker.onerror = () => reject(new Error('浏览器无法启动合并组件，可改用分轨下载'));
      worker.postMessage({ coreUrl: urls[0], wasmUrl: urls[1], video, audio }, [video, audio]);
    }).finally(() => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    });
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

export async function mergeVideoDownload(video, audio, signal, onStatus) {
  onStatus('载入合并组件…');
  const assets = await getVideoMergeAssets(signal);
  const readTrack = (track, label, limit) => withVideoDownloadMirrors(track.urls, url => videoDownloadBytes(url, {
    signal, limit, onProgress: (loaded, total) => onStatus(label, loaded, total),
  }), signal);
  onStatus('下载视频轨…');
  const videoData = await readTrack(video, '下载视频轨…', VIDEO_DOWNLOAD_MERGE_LIMIT);
  onStatus('下载音频轨…');
  const audioData = await readTrack(audio, '下载音频轨…', VIDEO_DOWNLOAD_MERGE_LIMIT - videoData.byteLength);
  onStatus('合并音视频…');
  return muxVideoDownloadTracks(videoData, audioData, assets, signal);
}
