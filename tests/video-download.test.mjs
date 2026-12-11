import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDownloadRoute, loadVideoDownloadContext, loadVideoDownloadStreams, parseVideoDownloadStreams, safeVideoDownloadUrl } from '../src/modules/video-download.js';
import { deliverVideoDownload, videoDownloadName, videoDownloadVtt, videoDownloadAss, videoDownloadZip, withVideoDownloadMirrors, validateVideoRpcEndpoint, videoAriaCommand } from '../src/modules/video-download-files.js';
import { runVideoDownloadQueue, selectedVideoDownloadFiles } from '../src/modules/video-download-queue.js';
import { gmRequest, setRequestImplementation } from '../src/core/http.js';

const host = 'https://www.bilibili.com';
const bv = 'BV1GJ411x7h7';
const anotherBv = 'BV1xx411c7mD';
const video = {
  bvid: bv, aid: 42, title: '视频', pages: [{ page: 1, cid: 101, part: '开头' }, { page: 2, cid: 102, part: '中间' }],
};
const videoUrl = 'https://foo.bilivideo.com/up/video.m4s?token=1';
const alternate = 'https://backup.bilivideo.cn/video.m4s';
const audioUrl = 'https://foo.bilivideo.com/up/audio.m4s';

test('下载路由覆盖 BV、AV、语言前缀、列表、活动、番剧和课程', () => {
  const route = path => getDownloadRoute(host + path);
  assert.equal(route('/en/video/' + bv + '?p=2').page, 2);
  assert.equal(route('/video/av42').aid, 42);
  assert.equal(route('/list/watchlater?oid=42').aid, 42);
  assert.equal(route('/festival/sample?bvid=' + bv).type, 'festival');
  assert.equal(route('/bangumi/play/ep123').epId, 123);
  assert.equal(route('/cheese/play/ss456').seasonId, 456);
  assert.equal(route('/read/cv1'), null);
  assert.equal(route('/video/invalid'), null);
  assert.equal(getDownloadRoute('https://manga.bilibili.com/video/' + bv), null);
});

test('旧页面状态与 AV/BV 地址冲突时读取新视频并选中当前分 P', async () => {
  const route = getDownloadRoute(host + '/video/av42?p=2');
  const calls = [];
  const result = await loadVideoDownloadContext(route, {
    videoData: { ...video, aid: 1, bvid: anotherBv },
  }, async url => {
    calls.push(url);
    return { code: 0, data: video };
  });
  assert.match(calls[0], /\/x\/web-interface\/view\?aid=42$/);
  assert.equal(result.currentId, `video:${bv}:102`);
  assert.deepEqual(result.parts.map(part => part.title), ['开头', '中间']);
  await assert.rejects(loadVideoDownloadContext(getDownloadRoute(host + '/video/av42?p=99'), { videoData: video }), /未识别/);
});

test('列表展开独立 CID，活动页和番剧保留实际当前项', async () => {
  const other = { bvid: anotherBv, aid: 21, title: '列表其他视频', pages: [{ cid: 201, title: '分 P 1' }, { cid: 202, title: '分 P 2' }] };
  const list = await loadVideoDownloadContext(getDownloadRoute(host + '/list/watchlater?oid=42&p=2'), {
    videoData: video, resourceList: [video, other], mediaListInfo: { title: '稍后再看' },
  });
  assert.deepEqual(list.parts.map(part => part.cid), [101, 102, 201, 202]);
  assert.equal(list.parts.find(part => part.id === list.currentId).cid, 102);
  assert.equal(list.parts[3].page, 2);
  const festival = await loadVideoDownloadContext(getDownloadRoute(host + '/festival/demo'), {
    videoInfo: { ...video, pages: undefined, cid: 102 }, sectionEpisodes: [other],
  });
  assert.equal(festival.parts.find(part => part.id === festival.currentId).cid, 102);
  const season = await loadVideoDownloadContext(getDownloadRoute(host + '/bangumi/play/ep9'), {}, async () => ({
    code: 0, result: {
      title: '番剧', episodes: [{ id: 8, aid: 42, cid: 101, title: '1' }],
      section: [{ episodes: [{ id: 9, aid: 42, cid: 102, title: '2', long_title: '特典' }] }],
    },
  }));
  assert.equal(season.currentId, 'bangumi:9:102');
  assert.deepEqual(season.parts.map(part => part.title), ['1', '2 特典']);
});

test('按实际返回解析 DASH、多段 FLV 和 MP4，过滤非 B 站 CDN', async () => {
  const parsed = parseVideoDownloadStreams({
    dash: {
      video: [
        { id: 64, base_url: videoUrl, backup_url: [alternate, 'https://bilivideo.com.example.org/fake'] },
        { id: 80, baseUrl: videoUrl, codecs: 'avc1.640032' },
        { id: 120, baseUrl: 'https://not-bili.test/m4s' },
      ],
      audio: [{ id: 30280, baseUrl: audioUrl, bandwidth: 192000 }],
    },
  });
  assert.deepEqual(parsed.video.map(row => row.quality), [80, 64]);
  assert.deepEqual(parsed.video[1].urls, [videoUrl, alternate]);
  assert.equal(parsed.audio[0].extension, 'm4a');
  const course = { type: 'cheese', cid: 101, aid: 42, epId: 9 };
  await loadVideoDownloadStreams(course, 'dash', 80, async url => {
    assert.match(url, /\/pugv\/player\/web\/playurl/);
    assert.equal(new URL(url).searchParams.get('ep_id'), '9');
    return { code: 0, data: { dash: { video: [{ id: 80, baseUrl: videoUrl }] } } };
  });
  const flv = parseVideoDownloadStreams({ quality: 64, format: 'flv720', durl: [{ url: videoUrl }, { url: alternate }] });
  assert.deepEqual(selectedVideoDownloadFiles(flv, { format: 'flv', kind: 'video', name: '标题' }).map(f => f.name),
    ['标题.part1.flv', '标题.part2.flv']);
  assert.throws(() => selectedVideoDownloadFiles(flv, { format: 'mp4', kind: 'video', name: '标题' }), /未返回 MP4/);
  assert.equal(safeVideoDownloadUrl('https://name:pwd@foo.bilivideo.com/'), '');
  assert.equal(safeVideoDownloadUrl('//i0.hdslb.com/bfs/subtitle/test.json'), 'https://i0.hdslb.com/bfs/subtitle/test.json');
});

test('字幕时间轴舍入进位并转义，弹幕保留 ASS 显示指令且转义原文指令', () => {
  assert.equal(videoDownloadVtt([{ from: 59.9998, to: 60.25, content: '<a>&\r\n\n第二行' }]),
    'WEBVTT\n\n00:01:00.000 --> 00:01:00.250\n&lt;a&gt;&amp;\n第二行\n');
  const parser = { parseFromString() {
    return {
      documentElement: { localName: 'i' },
      getElementsByTagName: () => [
        { getAttribute: () => '60.05,5,25,16711680', textContent: '{\\move}顶部' },
        { getAttribute: () => '0.25,1,25,16777215', textContent: '滚动' },
      ],
    };
  } };
  const ass = videoDownloadAss('<i/>', parser);
  const events = ass.split('\n').filter(line => line.startsWith('Dialogue:'));
  assert.match(events[0], /0:00:00\.25,0:00:08\.25.*\\move/);
  assert.match(events[1], /0:01:00\.05,0:01:04\.05.*\\pos.*\\c&H0000ff&.*｛＼move｝顶部/);
});

test('ZIP 保存 UTF-8 名称与内容，中央目录指向两个本地记录', async () => {
  const zip = videoDownloadZip(new Map([['字幕.vtt', 'WEBVTT\n'], ['弹幕.ass', '[Events]\n']]));
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 2);
  let central = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  for (const [name, body] of [['字幕.vtt', 'WEBVTT\n'], ['弹幕.ass', '[Events]\n']]) {
    assert.equal(view.getUint32(central, true), 0x02014b50);
    assert.equal(view.getUint16(central + 8, true), 0x800);
    const local = view.getUint32(central + 42, true);
    const length = view.getUint16(local + 26, true);
    assert.equal(view.getUint32(local, true), 0x04034b50);
    assert.equal(decoder.decode(bytes.slice(local + 30, local + 30 + length)), name);
    assert.equal(decoder.decode(bytes.slice(local + 30 + length, local + 30 + length + view.getUint32(local + 22, true))), body);
    central += 46 + length;
  }
});

test('队列限流暂停、续传跳过已完成项，取消后保留当前项', async () => {
  const jobs = ['a', 'b', 'c'].map(name => ({ name, status: 'pending' }));
  const visited = [];
  const signal = new AbortController().signal;
  const first = await runVideoDownloadQueue(jobs, async job => {
    visited.push(job.name);
    if (job.name === 'b') throw Object.assign(new Error('HTTP 429'), { status: 429 });
  }, { signal, onChange() {}, delay: 0 });
  assert.deepEqual(visited, ['a', 'b']);
  assert.equal(first.paused, true);
  assert.deepEqual(jobs.map(job => job.status), ['done', 'failed', 'pending']);
  const controller = new AbortController();
  await runVideoDownloadQueue(jobs, async job => {
    visited.push(job.name);
    controller.abort();
    controller.signal.throwIfAborted();
  }, { signal: controller.signal, onChange() {}, delay: 0 });
  assert.deepEqual(jobs.map(job => job.status), ['done', 'pending', 'pending']);
  await runVideoDownloadQueue(jobs, async job => { visited.push(job.name); }, { signal, onChange() {}, delay: 0 });
  assert.deepEqual(visited, ['a', 'b', 'b', 'b', 'c']);
});

test('下载尝试 CDN 备用地址，限流时立即暂停切换', async () => {
  const signal = new AbortController().signal;
  const attempts = [];
  const result = await withVideoDownloadMirrors([videoUrl, alternate], async url => {
    attempts.push(url);
    if (url === videoUrl) throw new Error('断网');
    return 'ok';
  }, signal);
  assert.equal(result, 'ok');
  assert.deepEqual(attempts, [videoUrl, alternate]);
  attempts.length = 0;
  await assert.rejects(withVideoDownloadMirrors([videoUrl, alternate], async url => {
    attempts.push(url);
    throw Object.assign(new Error('HTTP 412'), { status: 412 });
  }, signal), /HTTP 412/);
  assert.deepEqual(attempts, [videoUrl]);
});

test('本地 RPC 地址、文件名模板和 aria2 命令正确约束输入', () => {
  assert.equal(validateVideoRpcEndpoint('http://127.0.0.1:6800/jsonrpc'), 'http://127.0.0.1:6800/jsonrpc');
  for (const url of ['https://localhost.example.com/jsonrpc', 'http://me@127.0.0.1:6800/jsonrpc', 'http://localhost/']) {
    assert.throws(() => validateVideoRpcEndpoint(url));
  }
  const part = { ...video, page: 2, cid: 102, title: '../乙' };
  assert.equal(videoDownloadName({ title: '甲', parts: [part] }, part, '{title}/{part}-{cid}'), '甲_.._乙-102');
  assert.equal(videoDownloadName({ title: 'CON', parts: [part] }, part), '_CON');
  assert.match(videoAriaCommand({ name: "a'$(whoami).mp4", urls: [videoUrl] }), /--out='a'\"'\"'\$\(whoami\)\.mp4'/);
});

test('取消底层 GM 请求会终止原请求并保留取消原因', async () => {
  let aborted = false;
  const controller = new AbortController();
  setRequestImplementation(() => ({ abort() { aborted = true; } }));
  try {
    const pending = gmRequest({ url: videoUrl, signal: controller.signal });
    controller.abort(new Error('已取消'));
    await assert.rejects(pending, /已取消/);
    assert.equal(aborted, true);
  } finally {
    setRequestImplementation(null);
  }
});

test('aria2 的 HTTP 400 任务不存在错误允许续试，已提交任务不会重复提交', async () => {
  const rpc = { endpoint: 'http://127.0.0.1:6800/jsonrpc', token: 'fixture-key', dir: '' };
  const file = { name: '样本.mp4', urls: [videoUrl], gid: 'f123456789abcdef', rpcAttempted: true };
  const methods = [];
  let submitted = false;
  setRequestImplementation(({ data, onload }) => {
    const body = JSON.parse(data);
    methods.push(body.method);
    assert.equal(body.params[0], 'token:fixture-key');
    if (body.method === 'aria2.addUri') {
      submitted = true;
      onload({ status: 200, response: { result: file.gid } });
    } else if (submitted) {
      onload({ status: 200, response: { result: { status: 'active' } } });
    } else {
      onload({ status: 400, response: { error: { code: 1, message: 'GID ' + file.gid + ' is not found' } } });
    }
  });
  try {
    const options = { rpc, signal: new AbortController().signal };
    await deliverVideoDownload(file, 'rpc', options);
    await deliverVideoDownload(file, 'rpc', options);
    assert.deepEqual(methods, ['aria2.tellStatus', 'aria2.addUri', 'aria2.tellStatus']);
  } finally {
    setRequestImplementation(null);
  }
});
