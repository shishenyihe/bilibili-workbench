import { isRateLimitError } from '../core/http.js';
import { loadVideoDownloadStreams } from './video-download.js';

function videoQueueWait(signal, delay) {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    if (signal.aborted) done();
    else signal.addEventListener('abort', done, { once: true });
  });
}

export async function runVideoDownloadQueue(jobs, execute, { signal, onChange, delay = 600 }) {
  let paused = false;
  for (const job of jobs) {
    if (signal.aborted || paused) break;
    if (job.status === 'done') continue;
    job.status = 'running';
    job.error = '';
    onChange(job);
    try {
      await execute(job, signal);
      job.status = 'done';
    } catch (error) {
      job.status = signal.aborted ? 'pending' : 'failed';
      job.error = signal.aborted ? '' : error.message;
      paused = !signal.aborted && isRateLimitError(error);
    }
    onChange(job);
    if (!paused && jobs.length > 1) await videoQueueWait(signal, delay);
  }
  return { paused };
}

const VIDEO_FILE_TYPES = {
  dash: 'DASH',
  mp4: 'MP4',
  flv: 'FLV',
};

export function selectedVideoDownloadFiles(streams, { format, kind, video, audio, name }) {
  if (format !== 'dash') {
    const { file } = streams;
    if (!file || file.extension !== format) throw new Error(`B 站未返回 ${VIDEO_FILE_TYPES[format]} 资源`);
    return file.segments.map((segment, index) => ({
      ...segment, key: `file:${index}`, name: `${name}${file.segments.length > 1 ? `.part${index + 1}` : ''}.${format}`,
    }));
  }
  const tracks = kind === 'video' ? [['video', video]] : kind === 'audio' ? [['audio', audio]]
    : [['video', video], ['audio', audio]];
  return tracks.map(([key, track]) => {
    if (!track) throw new Error(`当前清晰度没有可用的${key === 'video' ? '视频' : '音频'}轨`);
    return { ...track, key, name: `${name}.${key}.${track.extension}` };
  });
}

export async function loadVideoQueueFiles(part, settings, signal) {
  const { format, quality, name, videoChoice, audioChoice, kind } = settings;
  const streams = await loadVideoDownloadStreams(part, format, quality || 80, undefined, signal);
  const video = videoChoice ? streams.video.find(track =>
    track.quality === videoChoice.quality && track.codec === videoChoice.codec
  ) : streams.video.find(track => !quality || track.quality === quality);
  const audio = audioChoice ? streams.audio.find(track => track.quality === audioChoice.quality && track.codec === audioChoice.codec)
    : streams.audio.find(track => track.codec.startsWith('mp4a') || track.extension === 'm4a') || streams.audio[0];
  if (format !== 'dash' && quality && streams.file?.quality !== quality) {
    throw new Error(`B 站返回的清晰度为 ${streams.file?.label || '未知'}，请调整所选清晰度`);
  }
  if (format === 'dash' && kind !== 'audio' && !video && streams.video.length) {
    throw new Error('所选画质不可用，当前可用：' + streams.video.map(track => track.label).join('、'));
  }
  return selectedVideoDownloadFiles(streams, { format, kind, video, audio, name });
}
