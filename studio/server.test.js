'use strict';

// 只访问启动于 127.0.0.1 临时端口的工作台及 Bridge。
// 模拟油猴轮询，不执行页面表达式、不使用现有配置或真实会话。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');

const local = '127.0.0.1';

async function availablePorts() {
  const reservations = [net.createServer(), net.createServer()];
  try {
    await Promise.all(reservations.map((server) => once(server.listen(0, local), 'listening')));
    return reservations.map((server) => server.address().port);
  } finally {
    await Promise.all(reservations.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}

test('本机 HTTP 工作台与模拟油猴联调', { timeout: 20000 }, async (t) => {
  const [port, bridgePort] = await availablePorts();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-http-test-'));
  const storage = path.join(home, 'storage');
  const previous = process.env.DOUYIN_STORAGE_DIR;
  process.env.DOUYIN_STORAGE_DIR = storage;
  const db = require('../lib/memory/db');
  const { start } = require('./server');
  const app = start({ home, port, bridgePort });
  t.after(async () => {
    const closed = once(app.ui, 'close');
    app.close();
    await closed;
    db.closeDb();
    if (previous === undefined) delete process.env.DOUYIN_STORAGE_DIR;
    else process.env.DOUYIN_STORAGE_DIR = previous;
    for (const name of [
      'studio-tasks.json',
      'studio-tasks.json.tmp',
      'douyin.db',
      'douyin.db-shm',
      'douyin.db-wal',
    ]) {
      fs.rmSync(path.join(storage, name), { force: true });
    }
    if (fs.existsSync(storage)) fs.rmdirSync(storage);
    fs.rmSync(path.join(home, 'config.json'), { force: true });
    fs.rmSync(path.join(home, 'config.json.tmp'), { force: true });
    fs.rmdirSync(home);
  });
  assert.equal(path.dirname(db.getDbPath()), storage);
  await once(app.ui, 'listening');
  const ui = 'http://' + local + ':' + port;
  const bridge = 'http://' + local + ':' + bridgePort;
  const { token } = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).bridge;
  const key = 'fake-local-test-key-please-do-not-echo';
  const account = '1987654321098765432';
  const headers = { Origin: ui, 'X-Studio': '1', 'Content-Type': 'application/json' };
  const authorized = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  async function localRequest(url, options, expected = 200) {
    assert.ok([ui, bridge].includes(new URL(url).origin));
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5500), ...options });
    const raw = await res.text();
    assert.equal(raw.includes(key), false, '模型密钥不应出现在响应中');
    assert.equal(raw.includes(token), false, '连接令牌不应出现在常规响应中');
    assert.equal(res.status, expected);
    if (res.headers.get('content-type')?.includes('application/json')) return JSON.parse(raw);
    return raw;
  }
  const post = (url, values, h, status) =>
    localRequest(url, { method: 'POST', headers: h, body: JSON.stringify(values) }, status);
  const panel = (route, data = {}, status) => post(ui + route, data, headers, status);
  const client = (route, data) => post(bridge + '/api/' + route, data, authorized);

  await t.test('仅草稿启动时禁止自动发送、手动发送和直接写操作，本机模型不使用外部接口', async (t) => {
    const [port, bridgePort] = await availablePorts();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-draft-test-'));
    const flags = ['STUDIO_READ_ONLY', 'STUDIO_LOCAL_VISION'];
    const prev = flags.map((key) => process.env[key]);
    for (const key of flags) process.env[key] = '1';
    const { start } = require('./server');
    const app = start({ home, port, bridgePort });
    t.after(async () => {
      for (const [i, key] of flags.entries()) {
        if (prev[i] === undefined) delete process.env[key];
        else process.env[key] = prev[i];
      }
      const closed = once(app.ui, 'close');
      app.close();
      await closed;
      fs.rmSync(home, { recursive: true, force: true });
    });
    await once(app.ui, 'listening');
    const ui = 'http://' + local + ':' + port;
    const { token } = JSON.parse(fs.readFileSync(path.join(home, 'config.json'))).bridge;
    const headers = { Origin: ui, 'X-Studio': '1', 'Content-Type': 'application/json' };
    const post = (route, body) => fetch(ui + route, { method: 'POST', headers, body: JSON.stringify(body) });
    const status = await (await post('/state', {})).json();
    assert.equal(status.readOnly, true);
    assert.equal(status.model.local, true);
    assert.equal(status.model.base_url, undefined);
    assert.equal((await post('/settings', {})).status, 400);
    assert.equal((await post('/start', { auto: true })).status, 403);
    assert.equal((await post('/send', {})).status, 403);
    for (const opType of ['read', 'write']) {
      const result = await fetch('http://' + local + ':' + bridgePort + '/api/call', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ opType, site: 'douyin.com', expression: 'window.__bridge.publish("1","test",null)' }),
      });
      assert.equal(result.status, 403);
    }
  });

  await t.test('同源、请求标记和连接鉴权，设置和状态均不回显密钥', async () => {
    await post(ui + '/state', {}, { ...headers, Origin: 'https://example.invalid' }, 403);
    await post(ui + '/state', {}, { ...headers, 'X-Studio': '0' }, 403);
    await post(ui + '/script', { copy: true }, { ...headers, Origin: ui + '.invalid' }, 403);
    await localRequest(ui + '/config.json', {}, 404);
    await localRequest(bridge + '/api/status', {}, 401);
    await post(bridge + '/api/connect', { site: 'douyin.com', account }, {}, 401);
    await localRequest(bridge + '/api/poll?id=unregistered&channel=douyin.com', { headers: authorized }, 409);
    await panel('/settings', { model: 'mock', base_url: 'https://example.invalid/v1', api_key: key });
    const state = await panel('/state');
    assert.equal(state.bridge, true);
    assert.deepEqual(state.accounts, []);
    assert.equal(state.model.ready, true);
    assert.equal(Object.hasOwn(state.model, 'api_key'), false);
    assert.equal(Object.hasOwn(state, 'token'), false);
  });

  await t.test('真实模式搜索、筛选、回复、回读确认均走同一模拟账号，重复任务不再次发送', async () => {
    const conn = await client('connect', {
      site: 'douyin.com',
      nickname: '本机测试用户',
      account,
      clientVersion: 4,
    });
    assert.equal(conn.channel, 'douyin.com#' + account);
    const poll = bridge + '/api/poll?' + new URLSearchParams({ id: conn.id, channel: conn.channel });
    assert.deepEqual((await panel('/state')).accounts, [{ id: account, name: '本机测试用户' }]);
    const videoId = '7412345678912345678';
    const commentId = '7512345678912345678';
    const cid = '7612345678912345678';
    const text = '小云，露营前可以看看天气预报。';
    const payload = {
      mode: 'reply',
      demo: false,
      auto: true,
      account,
      confirm: account,
      keywords: ['露营'],
      limit: 1,
      scan: 10,
      per: 1,
      match: ['天气'],
      template: '{昵称}，露营前可以看看天气预报。',
    };
    await panel('/start', { ...payload, confirm: '' }, 400);
    async function respond(method, args, value) {
      const msg = await localRequest(poll, { headers: authorized });
      assert.equal(msg.type, 'eval');
      assert.equal(msg.awaitPromise, true);
      if (method === 'publish') {
        assert.equal(msg.expectAccount, account);
        assert.ok(msg.expression.includes('_getMyUidStrict'));
      } else assert.ok(!msg.expectAccount);
      const expected = 'window.__bridge.' + method + '(' + args.map((v) => JSON.stringify(v)).join(',') + ')';
      assert.ok(msg.expression.includes(expected), method + ' 参数应与预定目标完全一致');
      assert.equal((await client('result', { id: msg.id, value })).ok, true);
    }
    async function processSearch() {
      await respond('search', ['露营', 0, 1], {
        data: [
          {
            aweme_info: {
              aweme_id: videoId,
              desc: '湖边日落',
              author: { nickname: '小溪', uid: '10001' },
            },
          },
        ],
      });
      await respond('getComments', [videoId, 0, 10], {
        comments: [
          { cid: '10003', text: '不匹配', user: { nickname: '小雨', uid: '10002' } },
          { cid: commentId, text: '天气怎么样？', user: { nickname: '小云', uid: '10004' } },
        ],
      });
    }
    async function done(id) {
      for (let i = 0; i < 50; i++) {
        const job = await panel('/task', { id });
        if (job.state !== 'running') return job;
        await sleep(20);
      }
      assert.fail('任务未在预期时间内完成');
    }
    const first = await panel('/start', payload);
    await processSearch();
    await respond('publish', [videoId, text, commentId, null, null, null], {
      status_code: 0,
      comment: { cid },
    });
    await respond('replies', [commentId, videoId, 0, 20], {
      comments: [{ cid, text, user: { uid: account } }],
    });
    const job = await done(first.id);
    assert.equal(job.state, 'done');
    assert.equal(job.rows.length, 1);
    assert.equal(job.rows[0].status, 'sent');
    assert.equal(job.rows[0].cid, cid);
    assert.equal(job.rows[0].original, '天气怎么样？');
    const second = await panel('/start', payload);
    await processSearch();
    const duplicate = await done(second.id);
    assert.equal(duplicate.state, 'done');
    assert.equal(duplicate.rows.length, 0);
    assert.equal(duplicate.skipped, 1);
    const saved = fs.readFileSync(path.join(storage, 'studio-tasks.json'), 'utf8');
    assert.ok(!saved.includes(key) && !saved.includes(token));
  });
});
