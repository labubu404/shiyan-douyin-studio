'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { userScript, dispatchStudio } = require('./server');
const { createLive } = require('./live');

test('本机脚本在隔离页面内能注册、读写、回读并阻止换号，不启动私信', async () => {
  const uid = '112233445566778899',
    video = '7300112233445566778',
    parent = '7400112233445566778',
    cid = '7500112233445566778';
  const calls = [],
    pending = new Map(),
    queue = [];
  let next = 0,
    waiter,
    switched = false;
  const queryText = '请问是从哪个入口进去呀？';
  function nextPoll() {
    if (waiter && queue.length) {
      const f = waiter;
      waiter = null;
      f({ status: 200, responseText: JSON.stringify(queue.shift()) });
    }
  }
  const registered = Promise.withResolvers();
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    navigator: { userAgent: 'test' },
    document: { cookie: '', title: 'fixture', querySelectorAll: () => [] },
    MutationObserver: class { observe() {} },
    screen: { width: 1000, height: 800 },
    location: { href: 'https://www.douyin.com/' },
    localStorage: { getItem: () => null },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
    URLSearchParams,
    setTimeout: (fn, n) => setTimeout(fn, n).unref(),
    clearTimeout,
    GM_xmlhttpRequest({ url, onload, data, headers }) {
      assert.equal(headers.Authorization, 'Bearer test-only');
      const dest = new URL(url);
      assert.equal(dest.origin, 'http://127.0.0.1:19749');
      if (dest.pathname === '/api/guard') return onload({ status: 200, responseText: '{"paused":false}' });
      if (dest.pathname === '/api/poll') {
        waiter = onload;
        nextPoll();
        return;
      }
      const d = JSON.parse(data);
      if (dest.pathname === '/api/connect') {
        assert.equal(d.account, uid);
        registered.resolve();
      } else {
        assert.equal(dest.pathname, '/api/result');
        pending.get(d.id)({ ok: !d.error, account: uid, ...d });
      }
      onload({ status: 200, responseText: JSON.stringify({ id: 'conn', channel: 'douyin.com#' + uid }) });
    },
    async fetch(raw, options) {
      const url = new URL(raw, 'https://www.douyin.com/');
      calls.push(url.pathname);
      if (raw.includes('/query/user/'))
        return Response.json({ status_code: 0, user_uid: switched ? '9876543' : uid });
      if (raw.includes('/search/single/'))
        return Response.json({ data: [{ aweme_info: { aweme_id: video, desc: '测试画面' } }] });
      if (raw.includes('/list/reply/'))
        return Response.json({ comments: [{ cid, text: queryText, user: { uid } }] });
      if (raw.includes('/comment/list/'))
        return Response.json({ comments: [{ cid: parent, text: '西门', user: { uid: '99999' } }] });
      if (raw.includes('/aweme/detail/')) return Response.json({ aweme_detail: { aweme_id: video } });
      if (raw.includes('/comment/publish/')) {
        const data = new URLSearchParams(options.body);
        assert.equal(data.get('text'), queryText);
        assert.equal(data.get('reply_id'), parent);
        assert.equal(data.get('aweme_id'), video);
        return Response.json({ comment: { cid } });
      }
      throw Error('意外请求');
    },
  };
  sandbox.window = sandbox.unsafeWindow = sandbox;
  const source = userScript({ port: 19749, token: 'test-only' });
  assert.doesNotMatch(source, /connectDMWS|createConversation|eval\)\(msg.expression\)/);
  vm.runInNewContext(source, sandbox);
  await registered.promise;
  const bridge = {
    call({ expression, opType }) {
      return new Promise((resolve) => {
        const id = String(++next);
        pending.set(id, resolve);
        queue.push({ id, type: 'eval', expression, expectAccount: opType === 'write' ? uid : null });
        nextPoll();
      });
    },
  };
  const client = createLive(
    { account: uid },
    {
      bridge,
      record() {},
      pacing: { lastWriteTs: () => 0, getIntervals: () => ({ write: [0, 0] }) },
      wait: async () => {},
    },
  );
  const videos = await client.search('户外', 1);
  assert.equal(videos[0].id, video);
  const comments = await client.comments(video, 1);
  assert.equal(comments[0].id, parent);
  const detail = await bridge.call({ expression: "window.__bridge.getDetail('" + video + "')" });
  assert.equal(detail.value.aweme_detail.aweme_id, video);
  const res = await client.publish({ videoId: video, commentId: parent, text: queryText });
  assert.equal(res.verified, true, res.note);
  switched = true;
  const blocked = await client.publish({ videoId: video, commentId: parent, text: queryText });
  assert.equal(blocked.verified, false);
  assert.equal(calls.filter((x) => x.includes('/comment/publish/')).length, 1);
  assert.throws(() => dispatchStudio({}, { expression: 'alert(1)' }), /不支持/);
});
