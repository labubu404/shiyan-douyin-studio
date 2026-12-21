'use strict';

// 工作流测试只用内存数据和独立的临时任务文件。没有连接网页、模型或抖音。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine } = require('./engine');
const { createLive } = require('./live');

const account = '55001234567890123';
const keywords = ['露营'];
const video = (i) => ({
  id: '765432109876543219' + i,
  title: '湖边日落' + i,
  author: '小溪' + i,
  uid: '99000' + i,
});
const comment = (i, text) => ({ id: '712345678901234567' + i, text, author: '小云' + i, uid: '88000' + i });
const defaults = {
  demo: false,
  account,
  keywords,
  mode: 'video',
  limit: 2,
  template: '{作者}，喜欢你拍的{标题}！',
  scan: 20,
  per: 2,
};
const automatic = { auto: true, confirm: account };
const verified = { cid: '7222222222222222233', verified: true, note: '测试桩回读' };

function fixture(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-studio-test-'));
  const file = path.join(dir, 'tasks.json');
  t.after(() => {
    fs.rmSync(file, { force: true });
    fs.rmSync(file + '.tmp', { force: true });
    fs.rmdirSync(dir);
  });
  const sent = [],
    searches = [],
    scans = [],
    ai = [];
  const client = {
    async search(keyword, limit) {
      searches.push([keyword, limit]);
      return [video(1), video(2)].slice(0, limit);
    },
    async comments(id, limit) {
      scans.push([id, limit]);
      return [comment(1, '求地址'), comment(2, '要预约吗')].slice(0, limit);
    },
    async publish(row) {
      sent.push(row);
      return verified;
    },
  };
  const params = {
    file,
    createLive: () => client,
    generate: async (p) => {
      ai.push(p);
      return '回答' + ai.length;
    },
    config: () => ({ llm: { model: 'mock', api_key: 'offline-secret', base_url: 'https://example.invalid' } }),
    canUse: () => true,
    hasFfmpeg: () => true,
    ...overrides,
  };
  const engine = new Engine(params);
  return {
    engine,
    client,
    sent,
    searches,
    scans,
    ai,
    file,
    restart: () => new Engine(params),
    disk: () => JSON.parse(fs.readFileSync(file, 'utf8')),
  };
}

async function run(engine, settings = {}) {
  const id = engine.start({ ...defaults, ...settings });
  await engine.done;
  return engine.find(id);
}

test('视频评论按多个搜索词交替取样，过滤标题、去重并套用模板', async (t) => {
  const { engine, client, searches, sent } = fixture(t);
  client.search = async (keyword, limit) => {
    searches.push([keyword, limit]);
    return keyword === '露营'
      ? [video(1), video(2), { ...video(3), title: '含广告' }]
      : [video(4), video(2), video(5)];
  };
  const job = await run(engine, { keywords: [' 露营 ', '', '野餐', '露营'], exclude: ['广告'], limit: 5 });
  assert.equal(job.state, 'done');
  assert.deepEqual(searches, [
    ['露营', 5],
    ['野餐', 5],
  ]);
  assert.deepEqual(
    job.rows.map((r) => r.videoId),
    [1, 4, 2, 5].map((i) => video(i).id),
  );
  assert.deepEqual(
    job.rows.map((r) => r.keyword),
    ['露营', '野餐', '露营', '野餐'],
  );
  assert.equal(job.rows[0].text, '小溪1，喜欢你拍的湖边日落1！');
  assert.equal(job.rows[0].commentId, '');
  assert.equal(job.skipped, 1);
  assert.deepEqual(engine.list()[0].counts, { draft: 4 });
  assert.equal(sent.length, 0);
});

test('定向回复仅匹配指定词，忽略大小写和全半角，排除自己的评论及排除词', async (t) => {
  const { engine, client, sent, scans } = fixture(t);
  client.comments = async (id, limit) => {
    scans.push([id, limit]);
    return [
      { ...comment(1, '求地址'), uid: account },
      comment(2, '地址广告'),
      comment(3, '无关'),
      comment(4, 'ＡＩ拍摄吗'),
      comment(4, 'ＡＩ拍摄吗'),
      comment(5, '求地址'),
      comment(6, '求地址'),
    ];
  };
  const job = await run(engine, {
    ...automatic,
    mode: 'reply',
    limit: 1,
    match: ['ai', '求地址'],
    exclude: ['广告'],
    template: '{昵称}说“{原评论}”，我也想知道。',
    scan: 30,
  });
  assert.deepEqual(scans, [[video(1).id, 30]]);
  assert.equal(job.scanned, 7);
  assert.deepEqual(sent, [
    { videoId: video(1).id, commentId: comment(4).id, text: '小云4说“ＡＩ拍摄吗”，我也想知道。' },
    { videoId: video(1).id, commentId: comment(5).id, text: '小云5说“求地址”，我也想知道。' },
  ]);
  assert.deepEqual(engine.list()[0].counts, { sent: 2 });
});

test('本机视觉模式可无外部密钥生成草稿，记录模型和实际帧数', async (t) => {
  const config = { localVision: true, llm: { model: 'local-test', ready: true } };
  const { engine, sent } = fixture(t, {
    config: () => config,
    generate: async ({ onFrames, visual }) => {
      assert.equal(visual, true);
      onFrames(3);
      return '倒影里也有一片橘色的云。';
    },
  });
  const job = await run(engine, { mode: 'vision', limit: 1 });
  assert.equal(job.state, 'done');
  assert.equal(job.rows[0].frameCount, 3);
  assert.equal(job.rows[0].model, 'local-test');
  assert.equal(job.rows[0].status, 'draft');
  assert.equal(sent.length, 0);
  config.llm.ready = false;
  assert.throws(() => engine.start({ ...defaults, mode: 'vision' }), /模型文件不完整/);
});

test('AI 回复只传目标评论上下文，不要求视频提帧，密钥不写入任务记录', async (t) => {
  const { engine, ai, file, sent } = fixture(t, { hasFfmpeg: () => false });
  const job = await run(engine, {
    mode: 'reply',
    match: ['地址'],
    ai: true,
    instructions: '简短一点',
    limit: 1,
  });
  assert.equal(job.state, 'done');
  assert.equal(ai.length, 1);
  assert.deepEqual(ai[0].comment, comment(1, '求地址'));
  assert.equal(ai[0].visual, false);
  assert.equal(ai[0].instructions, '简短一点');
  assert.equal(job.rows[0].text, '回答1');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /offline-secret/);
  assert.equal(sent.length, 0);
});

test('视频理解按视频分别生成一级评论，重复文案会重试一次并带入前文', async (t) => {
  const calls = [];
  const { engine, sent } = fixture(t, {
    generate: async (p) => {
      calls.push(p);
      return calls.length === 3 ? '第二条' : '第一条';
    },
  });
  const job = await run(engine, { ...automatic, mode: 'vision', template: '' });
  assert.equal(job.state, 'done');
  assert.ok(calls.every((p) => p.visual === true && p.comment === null && p.account === account));
  assert.deepEqual(
    calls.map((p) => p.video.id),
    [video(1).id, video(2).id, video(2).id],
  );
  assert.deepEqual(calls[2].avoid, ['第一条']);
  assert.deepEqual(
    sent.map((p) => [p.commentId, p.text]),
    [
      [null, '第一条'],
      [null, '第二条'],
    ],
  );
});

test('模型一直重复时跳过后续视频，任务正常完成，去重统计和原草稿可恢复', async (t) => {
  const { engine, restart, sent } = fixture(t, { generate: async () => '同一句话' });
  const job = await run(engine, { mode: 'vision' });
  assert.equal(job.state, 'done');
  assert.equal(job.skipped, 1);
  assert.deepEqual(job.generationSkips, { duplicate: 1, empty: 0, invalid: 0 });
  const next = restart();
  assert.deepEqual(next.find(job.id).generationSkips, job.generationSkips);
  assert.deepEqual(next.list()[0].counts, { draft: 1 });
  assert.equal(sent.length, 0);
});

test('AI 回复重试一次仍重复，仅跳过当前评论，其他评论逐条生成并回读', async (t) => {
  const events = [];
  const { engine, client, sent } = fixture(t, {
    generate: async ({ comment: c }) => {
      events.push('生成' + c.text);
      assert.ok(events.length <= 8);
      return c.id === comment(3).id ? '新回复' : ' 同一回复 ';
    },
  });
  client.comments = async () => [comment(1, '问题甲'), comment(2, '问题乙'), comment(3, '问题丙')];
  client.publish = async (row) => {
    sent.push(row);
    events.push('发送' + row.text);
    await new Promise((resolve) => setImmediate(resolve));
    events.push('回读' + row.text);
    return verified;
  };
  const job = await run(engine, {
    ...automatic, mode: 'reply', ai: true, match: ['问题'], limit: 1, per: 3,
  });
  assert.equal(job.state, 'done');
  assert.deepEqual(events, [
    '生成问题甲', '发送同一回复', '回读同一回复',
    '生成问题乙', '生成问题乙',
    '生成问题丙', '发送新回复', '回读新回复',
  ]);
  assert.deepEqual(sent.map((r) => r.commentId), [comment(1).id, comment(3).id]);
  assert.deepEqual(job.rows.map((r) => r.commentId), [comment(1).id, comment(3).id]);
  assert.deepEqual(engine.list()[0].counts, { sent: 2 });
  assert.equal(job.skipped, 1);
  assert.deepEqual(job.generationSkips, { duplicate: 1, empty: 0, invalid: 0 });
});

test('空文案和可跳过的单条内容错误分别计数，后续有效回复照常生成', async (t) => {
  let calls = 0;
  const { engine, client, sent } = fixture(t, {
    generate: async ({ comment: c }) => {
      assert.ok(++calls <= 8);
      if (c.id === comment(1).id) return '  ';
      if (c.id === comment(4).id) return '有效回复';
      const reason = c.id === comment(2).id ? 'empty' : 'invalid';
      throw Object.assign(new Error('单条内容异常'), { code: 'STUDIO_CONTENT_SKIP', reason });
    },
  });
  client.comments = async () => [1, 2, 3, 4].map((i) => comment(i, '提问' + i));
  const job = await run(engine, { mode: 'reply', ai: true, match: ['提问'], limit: 1, per: 4 });
  assert.equal(job.state, 'done');
  assert.equal(job.skipped, 3);
  assert.deepEqual(job.generationSkips, { duplicate: 0, empty: 2, invalid: 1 });
  assert.deepEqual(job.rows.map((r) => r.text), ['有效回复']);
  assert.equal(sent.length, 0);
});

test('超长可编辑文案只留待审，后续正常文案按原设置处理', async (t) => {
  const { engine, sent } = fixture(t, {
    generate: async ({ video: v }) => {
      if (v.id === video(1).id) throw Object.assign(new Error('请精简'), {
        code: 'STUDIO_CONTENT_REVIEW', candidate: '字'.repeat(101),
      });
      return '下一条';
    },
  });
  const job = await run(engine, { ...automatic, mode: 'vision' });
  assert.equal(job.state, 'done');
  assert.equal(job.rows[0].review, '请精简');
  assert.equal(job.rows[0].status, 'draft');
  assert.deepEqual(sent.map(x => x.text), ['下一条']);
  assert.throws(() => engine.batch({ id: job.id, ids: [job.rows[0].id], confirm: account }), /核对/);
});

test('全部内容为空时正常完成，停止信号优先于跳过和重试', async (t) => {
  let stop = false;
  const { engine, sent } = fixture(t, {
    generate: async () => {
      if (stop) engine.stop(engine.active.id);
      return '';
    },
  });
  const empty = await run(engine, { ...automatic, mode: 'vision' });
  assert.equal(empty.state, 'done');
  assert.equal(empty.generationSkips.empty, 2);
  assert.equal(empty.rows.length, 0);
  stop = true;
  const stopped = await run(engine, { ...automatic, mode: 'vision' });
  assert.equal(stopped.state, 'stopped');
  assert.equal(stopped.skipped, 0);
  assert.equal(sent.length, 0);
});

test('模型服务故障仍会中止，不能按单条内容问题跳过并继续发送', async (t) => {
  let calls = 0;
  const { engine, sent } = fixture(t, {
    generate: async () => {
      if (++calls === 1) throw new Error('模型服务不可用');
      return '不应生成';
    },
  });
  const job = await run(engine, { ...automatic, mode: 'vision' });
  assert.equal(job.state, 'failed');
  assert.equal(calls, 1);
  assert.equal(job.skipped, 0);
  assert.equal(job.rows.length, 0);
  assert.equal(sent.length, 0);
});

test('工作台拒绝无账号确认的自动发送、无关键字回复、无配置的模型调用与无工具的提帧', (t) => {
  const { engine } = fixture(t, { hasFfmpeg: () => false });
  assert.throws(() => engine.start({ ...defaults, auto: true, confirm: '12345' }), /账号/);
  assert.throws(() => engine.start({ ...defaults, mode: 'reply', match: [] }), /关键词/);
  assert.throws(() => engine.start({ ...defaults, mode: 'vision' }), /FFmpeg/);
  engine.config = () => ({});
  assert.throws(() => engine.start({ ...defaults, mode: 'vision' }), /模型/);
  engine.canUse = () => false;
  assert.throws(() => engine.start(defaults), /未连接/);
  assert.equal(engine.list().length, 0);
});

test('保存编辑、重启、确认后仅发送勾选的草稿，已发项不可再次发送', async (t) => {
  const { engine, restart, sent } = fixture(t);
  const job = await run(engine);
  const [a, b] = job.rows;
  engine.edit(job.id, b.id, '  重新编辑的内容  ');
  const next = restart();
  const batch = { id: job.id, ids: [b.id] };
  assert.throws(() => next.batch(batch), /账号/);
  assert.throws(() => next.batch({ ...batch, ids: [b.id, b.id], confirm: account }), /草稿/);
  next.batch({ ...batch, confirm: account });
  await next.done;
  assert.deepEqual(sent, [{ videoId: b.videoId, commentId: null, text: '重新编辑的内容' }]);
  assert.deepEqual(next.list()[0].counts, { draft: 1, sent: 1 });
  assert.equal(next.find(job.id).rows[0].id, a.id);
  assert.throws(() => next.edit(job.id, b.id, '重写'), /只能编辑/);
  assert.throws(() => next.batch({ ...batch, confirm: account }), /草稿/);
});

test('跨任务和重启按账号、视频、评论去重，旧草稿也不能重复发', async (t) => {
  const { engine, restart, sent } = fixture(t);
  const old = await run(engine, { limit: 1 });
  await run(engine, { ...automatic, limit: 1 });
  const next = restart();
  const repeated = await run(next, { ...automatic, mode: 'vision', limit: 1 });
  assert.equal(repeated.rows.length, 0);
  next.batch({ id: old.id, ids: [old.rows[0].id], confirm: account });
  await next.done;
  assert.equal(next.find(old.id).rows[0].status, 'skipped');
  assert.equal(sent.length, 1);
  await run(next, { ...automatic, mode: 'reply', match: ['地址'], limit: 1 });
  await run(next, { auto: true, account: '12345', confirm: '12345', limit: 1 });
  assert.equal(sent.length, 3);
  assert.equal(sent[1].commentId, comment(1).id);
});

test('回读未确认立即中止本批，重启不重试，仅对其他目标继续', async (t) => {
  const { engine, client, sent, restart } = fixture(t);
  client.publish = async (row) => {
    sent.push(row);
    return { cid: '71234', verified: false, note: '列表未命中' };
  };
  const job = await run(engine, automatic);
  assert.equal(job.state, 'failed');
  assert.equal(job.rows.length, 1);
  assert.equal(job.rows[0].status, 'uncertain');
  assert.equal(job.rows[0].note, '列表未命中');
  const next = restart();
  assert.throws(() => next.batch({ id: job.id, ids: [job.rows[0].id], confirm: account }), /草稿/);
  await run(next, automatic);
  assert.deepEqual(
    sent.map((p) => p.videoId),
    [video(1).id, video(2).id],
  );
});

test('中止模型工作，迟到的结果不能变为发送任务，并发启动被拒绝', async (t) => {
  let pending, entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const { engine, sent } = fixture(t, {
    generate: () =>
      new Promise((resolve) => {
        pending = resolve;
        entered();
      }),
  });
  const id = engine.start({ ...defaults, ...automatic, mode: 'vision' });
  await started;
  assert.throws(() => engine.start(defaults), /执行/);
  engine.stop(id);
  pending('迟到的模型文案');
  await engine.done;
  assert.equal(engine.find(id).state, 'stopped');
  assert.equal(sent.length, 0);
  assert.equal(engine.active, null);
});

test('发送前持久化 sending，中断时该项待核实，模拟崩溃重启不会自动续发', async (t) => {
  const { engine, client, file, disk, restart, sent } = fixture(t);
  let pending, entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  client.publish = (row) => {
    sent.push(row);
    return new Promise((_, reject) => {
      pending = reject;
      entered();
    });
  };
  const id = engine.start({ ...defaults, ...automatic });
  await started;
  const snapshot = disk();
  assert.equal(snapshot[0].state, 'running');
  assert.equal(snapshot[0].rows[0].status, 'sending');
  engine.stop(id);
  pending(new Error('发送连接中断'));
  await engine.done;
  assert.equal(engine.find(id).state, 'stopped');
  assert.equal(engine.find(id).rows[0].status, 'uncertain');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  const next = restart();
  assert.equal(next.find(id).state, 'stopped');
  assert.equal(next.find(id).rows[0].status, 'uncertain');
  assert.equal(next.active, null);
  assert.equal((await run(next, { ...automatic, limit: 1 })).rows.length, 0);
  assert.equal(sent.length, 1);
});

test('演示模式的自动发送不触碰账号、模型或真实适配器', async (t) => {
  const forbidden = () => assert.fail('演示模式越界');
  const { engine } = fixture(t, {
    createLive: forbidden,
    canUse: forbidden,
    generate: forbidden,
    config: forbidden,
    hasFfmpeg: forbidden,
  });
  const job = await run(engine, { mode: 'vision', demo: true, auto: true, limit: 1 });
  assert.equal(job.state, 'done');
  assert.equal(job.rows[0].status, 'simulated');
  assert.match(job.info, /模拟/);
});

test('真实适配层与工作流对接时账号切换会停止且不重试', async (t) => {
  const operations = [];
  const { engine } = fixture(t, {
    createLive: (options) =>
      createLive(options, {
        bridge: {
          async call(params) {
            operations.push(params.opType);
            if (params.opType === 'write') return { ok: false, error: '账号已切换' };
            return {
              ok: true,
              account,
              value: {
                data: [1, 2].map((i) => ({
                  aweme_info: {
                    aweme_id: video(i).id,
                    desc: video(i).title,
                    author: { uid: video(i).uid, nickname: video(i).author },
                  },
                })),
              },
            };
          },
        },
        pacing: { lastWriteTs: () => 0, getIntervals: () => ({ write: [0, 0] }) },
        record: () => {},
      }),
  });
  const job = await run(engine, automatic);
  assert.equal(job.state, 'failed');
  assert.equal(job.rows[0].status, 'uncertain');
  assert.match(job.rows[0].note, /账号/);
  assert.deepEqual(operations, ['read', 'write']);
});

test('真实适配层等待间隔时取消，任务停在草稿，重启后可编辑', async (t) => {
  let entered;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const operations = [];
  const { engine, restart } = fixture(t, {
    createLive: (options) =>
      createLive(options, {
        bridge: {
          async call(params) {
            operations.push(params.opType);
            return {
              ok: true,
              account,
              value: { data: [{ aweme_info: { aweme_id: video(1).id, desc: '晚霞' } }] },
            };
          },
        },
        pacing: { lastWriteTs: () => Date.now(), getIntervals: () => ({ write: [40, 55] }) },
        wait: () =>
          new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => reject(new Error('取消')));
            entered();
          }),
        record: () => assert.fail('未下发的请求不能记账'),
      }),
  });
  const id = engine.start({ ...defaults, ...automatic });
  await started;
  engine.stop(id);
  await engine.done;
  const next = restart();
  const job = next.find(id);
  assert.equal(job.state, 'stopped');
  assert.equal(job.rows[0].status, 'draft');
  assert.deepEqual(operations, ['read']);
  next.edit(id, job.rows[0].id, '重新编辑');
  assert.equal(job.rows[0].text, '重新编辑');
});
