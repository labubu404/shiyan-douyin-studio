'use strict';
const crypto = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const id = () => crypto.randomUUID();
const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const norm = (s) => String(s).normalize('NFKC').toLowerCase();
const hits = (s, words) => words.some((w) => norm(s).includes(norm(w)));
const items = (v) => [...new Set((Array.isArray(v) ? v : []).map(clean).filter(Boolean))];
function check(ok, msg) {
  if (!ok) throw new Error(msg);
}
function range(n, min, max) {
  check(Number.isInteger(n) && n >= min && n <= max, '数量须为 ' + min + ' 至 ' + max + ' 的整数');
  return n;
}
function settings(p) {
  const mode = p.mode,
    keywords = items(p.keywords),
    exclude = items(p.exclude),
    match = items(p.match);
  check(['video', 'reply', 'vision'].includes(mode), '请选择互动方式');
  check(typeof p.demo === 'boolean', '请选择数据来源');
  check(keywords.length && keywords.length <= 10, '请输入 1 至 10 个搜索关键词');
  check(
    match.length <= 20 &&
      exclude.length <= 20 &&
      [...keywords, ...match, ...exclude].every((x) => x.length <= 60),
    '每个词最多 60 字，筛选词每组最多 20 个',
  );
  if (mode === 'reply') check(match.length, '请填写需要匹配的评论关键词');
  const ai = mode === 'vision' || (mode === 'reply' && p.ai === true);
  const instructions = clean(p.instructions),
    template = clean(p.template);
  if (!ai) check(template && template.length <= 200, '评论模板需填写 1 至 200 字');
  check(instructions.length <= 500, '写作要求请控制在 500 字以内');
  const account = p.demo ? 'demo' : clean(p.account);
  check(p.demo || /^[1-9]\d{0,24}$/.test(account), '请选择在线的抖音账号');
  return {
    mode,
    keywords,
    match,
    exclude,
    template,
    instructions,
    ai,
    rewrite: !ai && p.rewrite === true,
    account,
    demo: p.demo,
    auto: p.auto === true,
    limit: range(p.limit, 1, 20),
    scan: mode === 'reply' ? range(p.scan, 1, 100) : 20,
    per: mode === 'reply' ? range(p.per, 1, 5) : 1,
  };
}
function fill(template, video, comment) {
  const vars = { 作者: video.author, 标题: video.title, 昵称: comment?.author, 原评论: comment?.text };
  return template.replace(/\{(作者|标题|昵称|原评论)\}/g, (_, k) => vars[k] || '').trim();
}
function atomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const samples = [
  ['山野来信', '第一次湖边露营，收获一场橘色日落', '好奇帐篷前的那片湖，傍晚风大吗？'],
  ['阿川在路上', '轻装出发，周末去山里走一走', '远处那层薄雾太美了，清晨出发一路走了多久？'],
  ['一颗松果', '林间慢生活，和朋友一起煮杯咖啡', '松林里煮咖啡的画面真舒服，光看着就闻到香味了。'],
  ['浮光日记', '一日行程分享，沿着湖岸找秋天', '沿湖这段路的颜色好温柔，适合第一次徒步的人吗？'],
  ['青苔小径', '让时间慢下来，在草地等日落', '这片草地视野真开阔，夕阳落山之前的光太好看了。'],
];
function sandbox(signal) {
  let offset = 0;
  return {
    async search(keyword, n) {
      await wait(260, null, { signal });
      const start = offset++ % samples.length;
      return Array.from({ length: Math.min(n, samples.length) }, (_, i) => (start + i) % samples.length).map(
        (i) => ({
          id: 'sample-' + i,
          author: samples[i][0],
          title: samples[i][1] + ' #' + keyword,
          uid: 'u' + i,
          plays: (5 - i) * 10000,
        }),
      );
    },
    async comments(vid, n) {
      return [
        ['林间风', '求地址，周末想带孩子去！'],
        ['小白', '请问在哪里呀？求位置'],
        ['酥饼', '装备清单可以分享一下吗？'],
        ['柚子', '太美了！拍得真好看'],
        ['小森林', '门票多少钱？需要预约吗？'],
      ]
        .slice(0, n)
        .map(([author, text], i) => ({ id: vid + '-' + i, text, author, uid: 'f' + i }));
    },
    async publish() {
      await wait(120, null, { signal });
      return { verified: false, note: '仅模拟，未向抖音发送' };
    },
  };
}
function previewAI(video, comment) {
  if (!comment) return samples[Number(video.id.split('-')[1]) % samples.length][2];
  if (hits(comment.text, ['价格', '门票', '多少'])) return '我也想了解费用，出发前一起看看景区公告吧。';
  if (hits(comment.text, ['清单'])) return '同求清单，尤其想知道帐篷和折叠椅怎么选。';
  if (hits(comment.text, ['太美'])) return '对呀，云和湖面的颜色也很搭。';
  return '我也在找这个地方，看看作者有没有在置顶评论里分享定位吧。';
}
function keyOf(job, row) {
  return [job.s.account, row.videoId, row.commentId || 'top'].join('/');
}
function counts(job) {
  const o = {};
  for (const r of job.rows) o[r.status] = (o[r.status] || 0) + 1;
  return o;
}
// 只处理明确的单条文案问题。取消、验证、网络和模型服务错误仍由任务层处理。
async function generateCandidate(create, used, signal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    let text, review;
    try {
      text = clean(await create());
    } catch (error) {
      signal.throwIfAborted();
      if (error?.verification) throw error;
      if (error?.code === 'STUDIO_CONTENT_SKIP' && ['empty', 'invalid'].includes(error.reason))
        return { skip: error.reason };
      if (error?.code !== 'STUDIO_CONTENT_REVIEW') throw error;
      text = clean(error.candidate);
      review = error.message;
    }
    signal.throwIfAborted();
    if (!text) return { skip: 'empty' };
    if (!used.includes(text)) return { text, review };
  }
  return { skip: 'duplicate' };
}
class Engine {
  constructor({ file, createLive, generate, config, canUse, hasFfmpeg, rewrite, readOnly = false, onPause }) {
    Object.assign(this, { file, createLive, generate, config, canUse, hasFfmpeg, rewrite, readOnly, onPause });
    this.pauseFile = file + '.pause';
    this.paused = fs.existsSync(this.pauseFile) ? JSON.parse(fs.readFileSync(this.pauseFile, 'utf8')) : null;
    this.tasks = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    for (const job of this.tasks) {
      if (this.paused?.jobId === job.id && job.work) {
        job.state = 'paused';
        job.info = this.paused.reason;
      } else if (job.state === 'running') {
        delete job.work;
        job.state = 'stopped';
        job.info = '工作台上次退出，未自动续发';
      }
      for (const r of job.rows)
        if (r.status === 'sending') {
          r.status = 'uncertain';
          r.note = '上次发送中断，请在抖音核对';
        }
    }
    this.active = null;
    this.save();
  }
  save() {
    atomic(this.file, this.tasks);
    this.revision = id();
  }
  list() {
    return this.tasks.map(({ rows, videos, work, ...j }, i) => ({
      ...j,
      counts: counts(this.tasks[i]),
      total: rows.length,
      found: videos.length,
    }));
  }
  find(uid) {
    const job = this.tasks.find((t) => t.id === uid);
    check(job, '未找到该任务');
    return job;
  }
  checkRevision(revision) {
    check(revision === this.revision, '记录已变化，请刷新后重新确认');
  }
  remove({ scope, id: uid, ids, count, confirm, revision }) {
    this.busy();
    this.checkRevision(revision);
    check(['one', 'selected', 'task', 'all'].includes(scope), '请选择删除范围');
    const jobs = scope === 'all' ? this.tasks : [this.find(uid)];
    const selected = scope === 'one' || scope === 'selected';
    check(confirm === true && Number.isInteger(count) && count > 0, '请确认删除数量');
    if (selected) check(Array.isArray(ids) && ids.length === count &&
      new Set(ids).size === count && (scope !== 'one' || count === 1), '请选择有效草稿');
    const targets = new Set();
    for (const job of jobs)
      for (const r of job.rows)
        if (r.status === 'draft' && (!selected || ids.includes(r.id))) targets.add(r.id);
    check(targets.size === count, '删除范围已变化，请重新确认');
    // 在磁盘成功提交后再替换内存引用。暂停队列只保存 ID，不保留已删除文案的副本。
    const next = this.tasks.map((j) => {
      if (!jobs.includes(j)) return j;
      const rows = j.rows.filter((r) => !targets.has(r.id));
      if (rows.length === j.rows.length) return j;
      const copy = { ...j, rows };
      if (j.work) copy.work = { ...j.work, pending: j.work.pending.filter((rid) => !targets.has(rid)) };
      if (!rows.length && !j.work) copy.info = '待审草稿已清空，视频记录仍保留';
      return copy;
    });
    atomic(this.file, next);
    this.tasks = next;
    this.revision = id();
    return { removed: targets.size };
  }
  pause(reason = '检测到抖音验证或访问限制，请在抖音处理后手动恢复。') {
    if (this.paused) return;
    const job = this.active && this.find(this.active.id);
    const real = job && !job.s.demo;
    this.paused = { key: id(), jobId: real ? job.id : null, reason };
    if (real) {
      job.state = 'paused';
      job.info = reason;
      this.active.controller.abort();
    }
    this.onPause?.();
    atomic(this.pauseFile, this.paused);
    this.save();
  }
  pauseInfo() {
    if (!this.paused) return null;
    const job = this.tasks.find((j) => j.id === this.paused.jobId);
    const w = job?.work;
    const remaining = w ? w.pending.filter((rid) =>
      job.rows.some((r) => r.id === rid && r.status === 'draft')).length : 0;
    let future = 0;
    if (w?.kind === 'generate') {
      const n = w.groups ? job.s.limit : job.videos.length;
      future = (n - w.at - (w.choices ? 1 : 0)) * job.s.per + (w.choices?.length || 0);
    }
    const publishing = !!w && (w.kind === 'batch' || job.s.auto);
    return { ...this.paused, account: job?.s.account, publishing,
      remaining: remaining + future, uncertain: job?.rows.filter((r) => r.status === 'uncertain').length || 0 };
  }
  validateResume(p) {
    this.busy();
    const info = this.pauseInfo();
    check(info && info.key === p.key, '暂停状态已变化');
    this.checkRevision(p.revision);
    if (info.publishing) {
      check(!this.readOnly, '当前仅草稿模式，请结束原任务或切换到允许发布模式');
      check(p.confirm === info.account && p.remaining === info.remaining, '请确认原账号和剩余发送上限');
    }
    check(!info.uncertain || p.checked === true, '请先在抖音核实发送结果');
    return info;
  }
  resume(p, verifiedAccount) {
    const info = this.validateResume(p);
    const job = info.jobId && this.find(info.jobId);
    check(verifiedAccount && (!job || verifiedAccount === job.s.account) && this.canUse(verifiedAccount),
      '请使用原账号完成验证并刷新装有新版脚本的抖音页面');
    fs.rmSync(this.pauseFile, { force: true });
    this.paused = null;
    if (job?.work) return this.continueJob(job);
    this.save();
    return null;
  }
  abandon(p) {
    this.busy();
    this.checkRevision(p.revision);
    check(this.paused?.jobId && this.paused.key === p.key, '没有可结束的暂停任务');
    const job = this.find(this.paused.jobId);
    delete job.work;
    job.state = 'stopped';
    job.info = '已结束暂停任务，保留未发草稿。抖音连接仍暂停。';
    this.paused = { ...this.paused, key: id(), jobId: null };
    atomic(this.pauseFile, this.paused);
    this.save();
  }
  stop(uid) {
    check(this.active?.id === uid, '任务已经结束');
    this.active.controller.abort();
  }
  busy() {
    check(!this.active, '已有任务在执行，请先等待完成或停止');
  }
  confirm(s, yes) {
    if (!s.demo) {
      check(!this.paused, '抖音访问已暂停，请先手动恢复');
      check(!s.auto || !this.readOnly, '当前仅草稿模式，禁止发送');
      check(this.canUse(s.account), '抖音账号未连接，请登录后刷新抖音网页');
      if (s.auto) check(yes === s.account, '请确认发送账号');
    }
  }
  start(p) {
    this.busy();
    const s = settings(p);
    this.confirm(s, p.confirm);
    if (s.ai && !s.demo) {
      const { llm, localVision } = this.config();
      if (localVision) check(llm?.ready, '本机视觉模型文件不完整，请查看模型设置');
      else check(llm?.base_url && llm?.model && llm?.api_key, '请到「模型设置」配置 AI 接口');
      if (s.mode === 'vision') check(this.hasFfmpeg(), '未找到 FFmpeg，无法分析视频画面');
    }
    const job = {
      id: id(),
      s,
      created: Date.now(),
      videos: [],
      rows: [],
      scanned: 0,
      skipped: 0,
      info: '准备搜索',
      state: 'running',
    };
    job.work = { kind: 'generate', groups: [], at: 0, pending: [] };
    this.tasks.unshift(job);
    return this.continueJob(job);
  }
  continueJob(job) {
    const { s, work } = job;
    return this.run(job, async (client, signal) => {
      // 每次只提交一个 ID。中断时只保留明确未下发的条目。
      const drain = async () => {
        while (work.pending.length) {
          signal.throwIfAborted();
          const r = job.rows.find((r) => r.id === work.pending[0]);
          if (r?.status === 'draft') await this.send(job, r, client, signal);
          work.pending.shift();
          this.save();
        }
      };
      await drain();
      if (work.kind === 'batch') {
        job.info = s.demo ? '模拟发送完成，未连接抖音' : '已处理所选草稿，请查看每条结果';
        return;
      }
      // 逐个关键词、视频保存进度。已处理评论从 choices 移除，删除草稿也不会重建。
      if (work.groups) {
        for (const kw of s.keywords.slice(work.groups.length)) {
          signal.throwIfAborted();
          job.info = '正在搜索「' + kw + '」';
          const found = await client.search(kw, s.limit);
          signal.throwIfAborted();
          work.groups.push(found.map((v) => ({
            id: v.id, title: v.title || '无标题视频', author: v.author || '未知作者',
            uid: v.uid, keyword: kw, time: v.time, plays: v.plays, likes: v.likes,
          })));
          this.save();
        }
        const seen = new Set();
        for (let i = 0; i < s.limit; i++) {
          for (const group of work.groups) {
            const v = group[i];
            if (!v?.id || seen.has(v.id) || job.videos.length >= s.limit) continue;
            seen.add(v.id);
            if (hits(v.title, s.exclude)) job.skipped++;
            else job.videos.push(v);
          }
        }
        delete work.groups;
        this.save();
      }
      const used = job.rows.map((r) => r.text);
      const targets = new Set(this.tasks.filter((t) => !t.s.demo).flatMap((t) =>
        t.rows.filter((r) => ['sent', 'uncertain', 'sending'].includes(r.status)).map((r) => keyOf(t, r))));
      while (work.at < job.videos.length) {
        const v = job.videos[work.at];
        signal.throwIfAborted();
        job.info = '正在处理「' + v.title + '」';
        if (!work.choices) {
          let choices = [null];
          if (s.mode === 'reply') {
            const comments = await client.comments(v.id, s.scan);
            signal.throwIfAborted();
            job.scanned += comments.length;
            choices = comments.filter((c) =>
              c.uid !== s.account && hits(c.text, s.match) && !hits(c.text, s.exclude));
          }
          work.choices = [];
          for (const c of choices) {
            const key = keyOf(job, { videoId: v.id, commentId: c?.id });
            if (targets.has(key)) { job.skipped++; continue; }
            targets.add(key);
            work.choices.push(c);
            if (work.choices.length >= s.per) break;
          }
          this.save();
        }
        while (work.choices.length) {
          signal.throwIfAborted();
          const c = work.choices[0];
          const r = {
            id: id(),
            videoId: v.id,
            title: v.title,
            author: v.author,
            keyword: v.keyword,
            commentId: c?.id || '',
            from: c?.author || '',
            original: c?.text || '',
            status: 'draft',
            note: '',
            text: '',
          };
          if (s.ai) {
            job.info = s.mode === 'vision' ? '提取视频画面并生成评论' : '根据原评论生成回复';
            if (!s.demo) r.model = this.config().llm.model;
            const create = () =>
              this.generate({
                video: v,
                comment: c,
                instructions: s.instructions,
                visual: s.mode === 'vision',
                account: s.account,
                signal,
                config: this.config(),
                onFrames: (count) => {
                  r.frameCount = count;
                  job.info = '已提取 ' + count + ' 张画面，正在生成草稿';
                },
                avoid: used.slice(-10),
              });
            const candidate = s.demo ? { text: previewAI(v, c) } : await generateCandidate(create, used, signal);
            signal.throwIfAborted();
            if (candidate.skip) {
              job.generationSkips ??= { duplicate: 0, empty: 0, invalid: 0 };
              job.generationSkips[candidate.skip]++;
              job.skipped++;
              work.choices.shift();
              this.save();
              continue;
            }
            r.text = candidate.text;
            if (candidate.review) r.review = candidate.review;
            used.push(r.text);
          } else if (s.rewrite) {
            r.source = fill(s.template, v, c);
            r.text = r.source;
            if (s.demo) {
              r.note = '示例数据，仅预览预设原句，未调用模型';
            } else {
              job.info = '本机正在改写并核对预设原句';
              const avoid = this.tasks.filter((t) => !t.s.demo && t.s.account === s.account)
                .flatMap((t) => t.rows.slice().reverse().map((r) => r.text)).slice(0, 30);
              try {
                check(r.source && r.source.length <= 300, '请检查预设长度');
                const result = await this.rewrite({ video: v, comment: c, source: r.source, avoid, signal });
                signal.throwIfAborted();
                r.model = require('./local-vision').model;
                r.candidate = clean(result.text);
                const reason = result.reason || require('./rewrite').review(r.source, r.candidate, avoid, c?.text);
                if (r.candidate && r.candidate.length <= 300) r.text = r.candidate;
                if (reason) r.review = reason;
              } catch {
                signal.throwIfAborted();
                r.review = '本机改写未成功，请检查模型或素材，原句未自动发送';
              }
              r.note = r.review || '本机已改写并复核';
            }
          } else r.text = fill(s.template, v, c);
          signal.throwIfAborted();
          check(r.review || (r.text && r.text.length <= 300), '生成文案为空或超过 300 字，请缩短模板或调整写作要求');
          job.rows.push(r);
          work.choices.shift();
          if (s.auto && !r.review) work.pending.push(r.id);
          this.save();
          await drain();
        }
        work.at++;
        delete work.choices;
        this.save();
      }
      job.info = !job.videos.length
        ? '没有找到符合条件的视频，请更换搜索词或检查排除词'
        : !job.rows.length
          ? (job.generationSkips ? '任务已完成，本次没有可用文案，请查看跳过原因' : '未生成草稿，请检查筛选词或已处理的目标')
          : s.auto
            ? s.demo
              ? '模拟发送完成，未连接抖音'
              : job.rows.some((r) => r.status === 'draft')
                ? '任务已结束，需人工确认的内容已留在草稿中'
                : '发送完成，已回读确认'
            : '草稿已生成，可逐条编辑后发送';
    });
  }
  edit(uid, rid, text) {
    this.busy();
    const r = this.find(uid).rows.find((row) => row.id === rid);
    check(r?.status === 'draft', '只能编辑待审核文案');
    check(clean(text) && text.trim().length <= 300, '文案需填写 1 至 300 字');
    r.text = text.trim();
    const job = this.find(uid);
    if (job.work) job.work.pending = job.work.pending.filter((id) => id !== r.id);
    if (r.review) {
      r.reviewed = r.review;
      delete r.review;
    }
    r.note = '已人工编辑或确认，需重新勾选才会发送';
    this.save();
  }
  batch({ id, ids, confirm }) {
    this.busy();
    const job = this.find(id);
    this.confirm({ ...job.s, auto: true }, confirm);
    const rows = job.rows.filter((r) => Array.isArray(ids) && ids.includes(r.id) && r.status === 'draft');
    check(rows.length && rows.length === ids.length, '请选择有效草稿');
    check(!rows.some((r) => r.review), '请先编辑并核对异常文案');
    job.work = { kind: 'batch', pending: rows.map((r) => r.id) };
    return this.continueJob(job);
  }
  async send(job, r, client, signal) {
    signal.throwIfAborted();
    if (!job.s.demo) {
      check(this.canUse(job.s.account), '账号已断开，请刷新抖音页面后继续');
      const duplicate = this.tasks.some((t) =>
        t.rows.some(
          (x) => ['sent', 'uncertain', 'sending'].includes(x.status) && keyOf(t, x) === keyOf(job, r),
        ),
      );
      if (duplicate) {
        r.status = 'skipped';
        r.note = '目标已发送或待核实，已跳过';
        return;
      }
    }
    job.info = job.s.demo ? '正在模拟发送' : '正在发送并核实，请保持抖音页面在线';
    r.status = 'sending';
    this.save();
    try {
      const result = await client.publish({ videoId: r.videoId, commentId: r.commentId || null, text: r.text });
      r.cid = result.cid || '';
      if (result.verification) this.pause();
      r.note = result.note || '';
      r.status = job.s.demo ? 'simulated' : result.verified ? 'sent' : 'uncertain';
    } catch (e) {
      if (e.verification) this.pause();
      r.status = job.s.demo || e.notSent ? 'draft' : 'uncertain';
      r.note = (r.status === 'draft' ? '尚未发送。' : '发送中断，未确认结果。') + e.message;
      throw e;
    } finally {
      this.save();
    }
    if (r.status === 'uncertain') throw new Error('发送结果待核实，已停止。请到抖音核对，不会自动重试。');
  }
  run(job, fn) {
    const controller = new AbortController(),
      signal = controller.signal;
    this.active = { id: job.id, controller };
    job.state = 'running';
    this.save();
    this.done = (async () => {
      try {
        const client = job.s.demo ? sandbox(signal) : this.createLive({ account: job.s.account, signal });
        await fn(client, signal);
        signal.throwIfAborted();
        job.state = 'done';
      } catch (e) {
        if (!job.s.demo && e.verification) this.pause();
        job.state = signal.aborted ? 'stopped' : 'failed';
        job.info = signal.aborted
          ? '任务已停止，已发出的请求无法撤回'
          : String(e.message || '任务出现错误').slice(0, 400);
      } finally {
        if (this.paused?.jobId === job.id) {
          job.state = 'paused';
          job.info = this.paused.reason;
          job.work.pending = job.work.pending.filter((rid) =>
            job.rows.some((r) => r.id === rid && r.status === 'draft'));
        } else delete job.work;
        this.active = null;
        this.save();
      }
    })();
    return job.id;
  }
}
module.exports = { Engine, settings, atomic, check, fill };
