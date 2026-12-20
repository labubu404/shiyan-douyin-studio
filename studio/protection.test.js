'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine } = require('./engine');
const { review, prompt } = require('./rewrite');

const account = '1122334455';
const base = { demo: false, mode: 'video', keywords: ['古道'], limit: 5, account,
  template: '{作者}，这段路走完大概要多久呀？' };
const auto = { ...base, auto: true, confirm: account };
const verifyError = () => Object.assign(Error('验证'), { verification: true });
const confirmed = { verified: true, cid: '123456' };

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyan-protect-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const sent = [];
  const client = {
    async search(kw, n) {
      return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), title: '徒步泉头古道', author: '小云' }));
    },
    async comments() {
      return [{ id: '66', uid: '999', author: '小林', text: '我带孩子走过这条古道' }];
    },
    async publish(row) { sent.push(row.videoId); return confirmed; },
  };
  const opts = { file: path.join(home, 'tasks.json'), createLive: () => client,
    canUse: (uid) => uid === account, config: () => ({}), generate() { throw Error('禁止调用通用生成'); } };
  const open = () => new Engine(opts);
  const engine = open();
  const resume = (e) => ({ ...e.pauseInfo(), revision: e.revision, confirm: account, checked: true });
  const remove = (e, job, scope, count, ids) =>
    e.remove({ id: job.id, scope, count, ids, revision: e.revision, confirm: true });
  return { open, opts, client, sent, engine, remove, resume };
}

test('四种删除在仅草稿模式也生效，选择变化或数量错误时整批拒绝，保留非草稿与视频', async (t) => {
  const { engine: e, remove, open } = fixture(t);
  e.readOnly = true;
  const a = e.find(e.start(base)); await e.done;
  const b = e.find(e.start(base)); await e.done;
  const ids = a.rows.map((r) => r.id);
  const before = e.revision;
  e.edit(a.id, ids[0], '需要永久移除的测试草稿');
  assert.throws(() => e.remove({ revision: before, scope: 'all', count: 10, confirm: true }), /变化/);
  assert.throws(() => remove(e, a, 'selected', 2, [ids[0], b.rows[0].id]), /变化/);
  assert.throws(() => remove(e, a, 'all', 9), /变化/);
  assert.equal(e.find(a.id).rows.length, 5);
  remove(e, a, 'one', 1, [ids[0]]);
  remove(e, a, 'selected', 2, ids.slice(1, 3));
  assert.equal(e.find(a.id).rows.length, 2);
  remove(e, a, 'task', 2);
  assert.equal(e.find(b.id).rows.length, 5);
  for (const [i, status] of ['sent', 'uncertain', 'sending', 'simulated'].entries()) b.rows[i].status = status;
  assert.throws(() => remove(e, b, 'one', 1, [b.rows[1].id]), /变化/);
  remove(e, b, 'all', 1);
  assert.deepEqual(e.find(b.id).rows.map((r) => r.status), ['sent', 'uncertain', 'sending', 'simulated']);
  assert.equal(open().find(a.id).videos.length, 5);
  assert(!fs.readFileSync(e.file, 'utf8').includes('需要永久移除的测试草稿'));
});

test('改写只收到填充后的文字上下文，异常不回退原句，复用自动发送开关', async (t) => {
  const { engine: e, sent } = fixture(t);
  const args = [];
  e.rewrite = async (p) => {
    args.push(p);
    assert(!p.config && !p.account);
    if (args.length === 1) return { text: '小云，徒步泉头古道需要多长时间呀？' };
    if (args.length === 2) return { text: '小云，徒步泉头古道需要多长时间呀？' };
    if (args.length === 3) return { text: '小云，改天一起去！', reason: '语义待复核' };
    if (args.length === 4) return { text: p.source };
    throw Error('本机模型缺失');
  };
  const job = e.find(e.start({ ...auto, rewrite: true, mode: 'reply', scan: 10, per: 1, match: ['孩子'] }));
  await e.done;
  assert.equal(args.length, 5);
  assert.equal(args[0].source, '小云，这段路走完大概要多久呀？');
  assert.equal(args[0].comment.text, '我带孩子走过这条古道');
  assert.equal(args[0].video.title, '徒步泉头古道');
  assert.deepEqual(sent, ['1']);
  assert(job.rows.slice(1).every((r) => r.review && r.status === 'draft' && r.source));
  assert.throws(() => e.batch({ id: job.id, ids: [job.rows[1].id], confirm: account }), /核对/);
  e.rewrite = async (p) => {
    assert.equal(p.comment, null);
    return { text: '小云，走完全程大概得花多少时间？' };
  };
  const draft = e.find(e.start({ ...base, rewrite: true, limit: 2 }));
  await e.done;
  assert.equal(draft.rows[0].status, 'draft');
  assert.equal(draft.rows[0].text, '小云，走完全程大概得花多少时间？');
  assert.deepEqual(sent, ['1']);
});

test('本机改写拦截第一人称冒用、数字或否定改变、照抄与重复文案', () => {
  const original = '我带孩子走过这条古道';
  const source = '这段路走完大概要多久呀？';
  assert(review(source, source + original, [], original));
  assert(review(source, '我带孩子走泉头古道要多久呢？', []));
  assert(review('要 10 元吗？', '门票需要 100 元吗？', []));
  assert(review('不可以进去吗？', '请问可以进去吗？', []));
  assert(review(source, '孩子走全程要多久？', ['孩子走全程要多久！']));
  const data = JSON.parse(prompt({ source, video: { title: '古道' }, comment: { text: original, uid: 'private' }, avoid: [] })[1].content);
  assert.equal(data.原评论, original);
  assert.equal(data.视频标题, '古道');
  assert(!JSON.stringify(data).includes('private'));
});

test('搜索或读取时验证，重启不自动恢复，续做不重复已完成的关键词和评论', async (t) => {
  const { engine: e, open, client, resume } = fixture(t);
  const search = client.search, comments = client.comments;
  const calls = [];
  client.search = async (kw, n) => {
    calls.push(kw);
    if (calls.length === 2) throw verifyError();
    return search(kw, n);
  };
  client.comments = async (id) => {
    calls.push('读取' + id);
    if (calls.length === 5) throw verifyError();
    return comments();
  };
  const id = e.start({ ...base, keywords: ['古道', '徒步'], mode: 'reply', match: ['孩子'], per: 1, scan: 4, limit: 2 });
  await e.done;
  assert.equal(e.find(id).state, 'paused');
  const next = open();
  assert.equal(next.active, null);
  assert.throws(() => next.start(auto), /暂停/);
  assert.throws(() => next.resume(resume(next), '99999'), /原账号/);
  next.resume(resume(next), account); await next.done;
  assert.equal(next.find(id).state, 'paused');
  next.resume(resume(next), account); await next.done;
  assert.deepEqual(calls, ['古道', '徒步', '徒步', '读取1', '读取2', '读取2']);
  assert.equal(next.find(id).rows.length, 2);
  assert.equal(next.find(id).state, 'done');
});

test('批量第 3 条回读中断，重启后需手工核对，删除第 5 条后只发第 4 条', async (t) => {
  const { engine: e, open, client, sent, resume, remove } = fixture(t);
  const job = e.find(e.start(base)); await e.done;
  const ids = job.rows.map((r) => r.id);
  let concurrency = 0;
  client.publish = async ({ videoId }) => {
    assert.equal(++concurrency, 1);
    sent.push(videoId);
    await Promise.resolve();
    concurrency--;
    return videoId === '3' ? { verification: true, verified: false, cid: '303' } : confirmed;
  };
  e.batch({ id: job.id, ids, confirm: account });
  assert.throws(() => e.start(auto), /已有任务/);
  await e.done;
  assert.equal(job.rows[2].status, 'uncertain');
  assert.equal(job.rows[2].cid, '303');
  assert.deepEqual(sent, ['1', '2', '3']);
  const next = open();
  const p = resume(next);
  assert.equal(p.remaining, 2);
  assert.throws(() => next.resume({ ...p, checked: false }, account), /先在抖音/);
  next.readOnly = true;
  assert.throws(() => next.resume(p, account), /仅草稿/);
  next.readOnly = false;
  remove(next, job, 'one', 1, [ids[4]]);
  assert.throws(() => next.resume(p, account), /变化/);
  next.resume(resume(next), account); await next.done;
  assert.deepEqual(sent, ['1', '2', '3', '4']);
  assert.equal(next.find(job.id).rows.length, 4);
  assert.equal(next.pauseInfo(), null);
});

test('发送前等待时遇到验证，编辑后不补发，暂停任务允许结束', async (t) => {
  const { engine: e, client, sent, resume } = fixture(t);
  client.publish = async () => { throw Object.assign(verifyError(), { notSent: true }); };
  const job = e.find(e.start({ ...auto, limit: 2 })); await e.done;
  assert.equal(job.rows[0].status, 'draft');
  assert.equal(e.pauseInfo().remaining, 2);
  e.edit(job.id, job.rows[0].id, '修改后需单独确认');
  assert.equal(e.pauseInfo().remaining, 1);
  e.resume(resume(e), account); await e.done;
  assert.equal(job.state, 'paused');
  e.abandon(resume(e));
  assert(!e.pauseInfo().jobId);
  assert.equal(job.state, 'stopped');
  assert.deepEqual(sent, []);
  assert.equal(job.rows.length, 2);
});
