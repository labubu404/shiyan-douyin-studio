'use strict';

// 仅执行本文件构造的内存桩，不启动本地桥、不打开网页、不调用发布接口。
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createLive } = require('./live');

const account = '23456789012345678';
const videoId = '7654321098765432198';
const commentId = '7456789012345678901';
const cid = '7012345678912345679';
const text = '原片的光线很自然，\n这里是用的“侧光”吗？';
const published = { status_code: 0, comment: { cid } };
const comment = { cid, text, user: { uid: account } };

function fixture(stubs, options = {}) {
  const calls = [],
    operations = [],
    records = [];
  const methods = { _getMyUidStrict: () => account, ...stubs };
  const api = Object.fromEntries(
    Object.entries(methods).map(([method, fn]) => [
      method,
      (...args) => {
        calls.push([method, ...args]);
        return fn(...args);
      },
    ]),
  );
  const bridge = {
    async call(params) {
      operations.push(params);
      const value = await vm.runInNewContext(params.expression, { window: { __bridge: api } });
      return { ok: true, account, value };
    },
  };
  const live = createLive(
    { account, signal: options.signal },
    {
      bridge,
      wait: options.wait || (async () => {}),
      record: (row) => records.push(row),
      pacing: options.pacing || { lastWriteTs: () => 0, getIntervals: () => ({ write: [0, 0] }) },
    },
  );
  return { live, calls, operations, records };
}

test('视频搜索去重、保留长 ID、完整标题与时间，忽略非视频项', async () => {
  const keyword = '山海\" , . \\ 🌅';
  const first = {
    aweme_info: {
      aweme_id: videoId,
      desc: '中'.repeat(300),
      author: { nickname: '山海', uid_str: account },
      create_time: 1700011223000,
      statistics: { play_count: 101, digg_count: 12 },
      video: { cover: { url_list: ['https://p1.douyinpic.com/c.jpg'] } },
    },
  };
  const second = {
    aweme_info: { aweme_id: '67890', video: { cover: { url_list: ['https://localhost/secret'] } } },
  };
  const { live, calls, operations } = fixture({
    search: (_, offset) =>
      offset === 0 ? { data: [first, {}], has_more: 1, cursor: 21 } : { data: [first, second] },
  });
  const videos = await live.search(keyword, 2);
  assert.deepEqual(calls, [
    ['search', keyword, 0, 2],
    ['search', keyword, 21, 2],
  ]);
  assert.deepEqual(videos[0], {
    id: videoId,
    title: '中'.repeat(300),
    author: '山海',
    uid: account,
    time: 1700011223,
    plays: 101,
    likes: 12,
    cover: 'https://p1.douyinpic.com/c.jpg',
  });
  assert.equal(videos.length, 2);
  assert.equal(videos[1].cover, '');
  assert.ok(
    operations.every((op) => op.account === account && op.opType === 'read' && op.site === 'douyin.com'),
  );
});

test('按视频读取完整评论并在游标停滞时结束', async () => {
  const long = '字'.repeat(150) + '关键词';
  const { live, calls } = fixture({
    getComments: () => ({
      comments: [
        { cid: commentId, text: long, user: { nickname: '小李', uid: '889900' }, digg_count: 11 },
        { cid: Number(cid), text: '数值已丢失精度' },
      ],
      has_more: 1,
      cursor: 0,
    }),
  });
  assert.deepEqual(await live.comments(videoId, 80), [
    { id: commentId, text: long, author: '小李', uid: '889900', likes: 11 },
  ]);
  assert.deepEqual(calls, [['getComments', videoId, 0, 20]]);
});

test('一级评论回读时核对账号、内容和 cid，延迟出现也只发送一次', async () => {
  let reads = 0;
  const { live, calls, operations, records } = fixture({
    publish: () => published,
    getComments: () => ({ comments: ++reads === 1 ? [] : [comment] }),
  });
  const result = await live.publish({ videoId, text });
  assert.equal(result.verified, true);
  assert.equal(result.cid, cid);
  assert.deepEqual(calls, [
    ['_getMyUidStrict'],
    ['publish', videoId, text, null, null, null, null],
    ['getComments', videoId, 0, 20],
    ['getComments', videoId, 0, 20],
  ]);
  assert.deepEqual(
    operations.map((op) => op.opType),
    ['write', 'read', 'read'],
  );
  assert.equal(records[0].status, 'success');
});

test('楼中楼仅在目标评论的回复列表中核对', async () => {
  const { live, calls } = fixture({ publish: () => published, replies: () => ({ comments: [comment] }) });
  assert.equal((await live.publish({ videoId, commentId, text })).verified, true);
  assert.deepEqual(calls[1], ['publish', videoId, text, commentId, null, null, null]);
  assert.deepEqual(calls[2], ['replies', commentId, videoId, 0, 20]);
});

test('接口成功但回读不匹配只标记待核实，不重发', async () => {
  const { live, calls, records } = fixture({
    publish: () => published,
    getComments: () => ({
      comments: [
        { ...comment, user: { uid: '99999' } },
        { ...comment, text: '另一条' },
        { ...comment, cid: '99999' },
      ],
    }),
  });
  const result = await live.publish({ videoId, text });
  assert.equal(result.verified, false);
  assert.match(result.note, /未确认/);
  assert.equal(calls.filter((row) => row[0] === 'publish').length, 1);
  assert.equal(records[0].status, 'unverified');
});

test('换号时阻断发送，网关错误不透传私密字段', async () => {
  const { live, calls } = fixture({
    _getMyUidStrict: () => '12345',
    search: () => {
      throw new Error('HTML token=NOT_FOR_DISPLAY');
    },
  });
  const result = await live.publish({ videoId, text });
  assert.equal(result.verified, false);
  assert.match(result.note, /账号/);
  assert.deepEqual(calls, [['_getMyUidStrict']]);
  await assert.rejects(
    live.search('测试'),
    (e) => !e.message.includes('NOT_FOR_DISPLAY') && /验证/.test(e.message),
  );
});

test('超时、非零状态及缺少 ID 不计成功', async () => {
  for (const publish of [
    () => {
      throw new Error('timeout?secret=123456');
    },
    () => ({ status_code: 8, comment }),
    () => ({ status_code: 0, comment: {} }),
  ]) {
    const { live, calls } = fixture({ publish });
    const result = await live.publish({ videoId, text });
    assert.equal(result.verified, false);
    assert.doesNotMatch(result.note, /secret/);
    assert.equal(calls.length, 2);
  }
});

test('只接受带令牌的本机服务端配置，不访问测试地址', () => {
  const bridgeConfig = { host: '127.0.0.1', port: 19422, token: 'offline-only' };
  assert.doesNotThrow(() => createLive({ account, bridgeConfig }));
  for (const invalid of [{ host: 'example.invalid' }, { token: '' }, { port: 0 }]) {
    assert.throws(() => createLive({ account, bridgeConfig: { ...bridgeConfig, ...invalid } }), /本机/);
  }
});

test('拒绝选项、无效账号和异常目标 ID', async () => {
  const { live, calls } = fixture({});
  assert.throws(() => createLive({ account: '--account' }), /账号/);
  await assert.rejects(live.comments(Number(videoId)), /ID/);
  await assert.rejects(live.search('--account'), /关键词/);
  await assert.rejects(live.search('测试', -1), /数量/);
  await assert.rejects(live.publish({ videoId, text: '--image' }), { notSent: true, message: /发布内容/ });
  await assert.rejects(live.publish({ videoId, text, commentId: '  ' }), /评论/);
  assert.deepEqual(calls, []);
});

test('取消停止等待中的查询，取消后的发送不下发', async () => {
  const controller = new AbortController();
  const { live, calls } = fixture({ search: () => new Promise(() => {}) }, { signal: controller.signal });
  const search = live.search('测试');
  controller.abort();
  await assert.rejects(search, { name: 'AbortError' });
  await assert.rejects(live.publish({ videoId, text }), { name: 'AbortError', notSent: true });
  assert.equal(calls.length, 1);
});

test('等待发送间隔时可取消，新任务不会抢占账号锁，未下发不计为待核实', async () => {
  const controller = new AbortController();
  const { live, calls, records } = fixture(
    {},
    {
      signal: controller.signal,
      pacing: { lastWriteTs: () => Date.now(), getIntervals: () => ({ write: [40, 55] }) },
      wait: () =>
        new Promise((_, reject) =>
          controller.signal.addEventListener('abort', () => reject(new Error('取消'))),
        ),
    },
  );
  const pending = live.publish({ videoId, text });
  await assert.rejects(live.publish({ videoId, text }), { message: /已有发送任务/, notSent: true });
  await assert.rejects(live.publish({ videoId, text }), { message: /已有发送任务/, notSent: true });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError', notSent: true });
  assert.deepEqual(calls, []);
  assert.deepEqual(records, []);
});

test('发送后取消，结果未知，禁止重发', async () => {
  const controller = new AbortController();
  const { live, calls } = fixture(
    {
      publish: () => {
        controller.abort();
        return published;
      },
    },
    { signal: controller.signal },
  );
  const result = await live.publish({ videoId, text });
  assert.equal(result.verified, false);
  assert.match(result.note, /已停止/);
  assert.equal(calls.filter((row) => row[0] === 'publish').length, 1);
});
