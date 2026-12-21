'use strict';
const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (k) => `<i data-i="${k}"></i>`;
function icons() {
  for (const i of all('i[data-i]:not([style])'))
    i.style.setProperty('--icon', 'url("/icon/' + i.dataset.i + '.svg")');
}
const modes = { video: '视频评论', reply: '评论区回复', vision: 'AI 看视频' };
const glyphs = { video: 'message-square-text', reply: 'messages-square', vision: 'sparkles' };
const labels = {
  done: '已完成',
  running: '执行中',
  stopped: '已停止',
  paused: '已暂停',
  failed: '已中止',
  draft: '待审核',
  uncertain: '待核实',
  sent: '已回读',
  simulated: '已模拟',
  sending: '发送中',
  skipped: '已跳过',
};
const status = (s) => `<span class="status ${s === 'draft' ? 'draft-status' : s}">${labels[s]}</span>`;
const stamp = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
const split = (s) =>
  s
    .split(/[,，、；;\n]+/)
    .map((w) => w.trim())
    .filter(Boolean);
let state = { accounts: [], jobs: [], model: {} },
  demo = true,
  account = '',
  mode = 'video',
  ai = false,
  keywords = [],
  texts = {},
  page = 'home',
  job = null,
  tab = 'rows',
  toastTimer,
  loading = false,
  tick = 0;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3900);
}
async function req(route, p = {}) {
  const r = await fetch('/' + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio': '1' },
    body: JSON.stringify(p),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败，请刷新工作台');
  return data;
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || '请检查本地服务'));
function ask(title, html, label, field = false) {
  $('modalBody').innerHTML = `<h2>${title}</h2>${html}`;
  $('confirm').classList.toggle('danger-confirm', label === '永久删除');
  $('confirm').disabled = false;
  $('confirm').textContent = label;
  $('modal').returnValue = '';
  $('modal').showModal();
  if (field) $('edited').focus();
  else $('cancel').focus();
  return new Promise((resolve) => ($('modal').onclose = () => resolve($('modal').returnValue === 'yes')));
}
$('cancel').onclick = () => $('modal').close();
$('confirm').onclick = () => $('modal').close('yes');
$('fold').onclick = () => document.body.classList.toggle('fold');
$('scrim').onclick = () => document.body.classList.remove('fold');
$('power').onclick = async () => {
  if (state.active) return toast('请先停止执行中的任务');
  if (
    !(await ask(
      '关闭本地服务？',
      '<p>工作台和抖音连接将停止，已保存的任务会保留。下次双击启动文件即可重新打开。</p>',
      '关闭服务',
    ))
  )
    return;
  await req('shutdown');
  clearInterval(timer);
  document.body.innerHTML =
    '<main style="margin:10vh auto;max-width:530px;padding:20px"><div class="panel card"><h2>本地服务已关闭</h2><p>可以关闭此页面。下次双击桌面上的「拾言」或项目中的启动文件。</p></div></main>';
};
let announcedPause = '', checking = false;
$('pauseDismiss').onclick = () => $('pauseDialog').close();
function renderGuard() {
  const p = state.pause;
  const panel = $('pausePanel');
  $('updatePanel').hidden = !state.outdated || !!state.accounts.length;
  panel.hidden = !p;
  if (!p) {
    if ($('pauseDialog').open) $('pauseDialog').close();
    return;
  }
  const jobLink = p.jobId ? `<button class="link" data-id="${esc(p.jobId)}">查看原任务</button>` : '';
  panel.innerHTML = `<strong>抖音访问已暂停</strong>　${esc(p.reason)}
    <div>${p.jobId ? '原账号 ' + esc(p.account) + ' · ' + (p.publishing ? '最多还可发送 ' : '最多还可生成 ') + p.remaining + ' 条' : '当前没有需要续做的任务'}
    ${p.uncertain ? ' · ' + p.uncertain + ' 条待核实，不会重发' : ''}</div>
    <div class="bar">${jobLink}
      <button class="primary" id="resume" ${checking || state.active || (state.readOnly && p.publishing) ? 'disabled' : ''}>
      ${checking ? '正在核对账号…' : p.jobId ? '继续任务' : '恢复连接'}</button>
      ${p.jobId ? '<button class="outline" id="abandon">结束任务</button>' : ''}
    </div>${state.readOnly && p.publishing ? '当前仅草稿模式。如需继续发送，请关闭服务后以允许发布模式重启。' : ''}`;
  if (p.key !== announcedPause && !$('modal').open) {
    announcedPause = p.key;
    $('pauseDialog').showModal();
  }
  const revision = state.revision;
  if ($('abandon')) $('abandon').onclick = async () => {
    if (await ask('结束这个任务？', '<p>取消剩余操作，所有已生成的草稿保留。抖音连接仍会暂停。</p>', '结束任务')) {
      await req('abandon', { key: p.key, revision });
      await sync(true);
    }
  };
  $('resume').onclick = async () => {
    const sending = p.publishing && p.remaining > 0;
    const details = p.jobId ? `<p>将核对原账号 <b>${esc(p.account)}</b>。${p.publishing ?
      '最多继续公开发送 <b>' + p.remaining + '</b> 条，逐条核对结果。' : '继续生成草稿，不发布评论。'}</p>` : '';
    const prompt = `<p>请先在抖音网页自行完成验证。确认后，拾言将重新检查连接和账号。</p>${details}
      ${p.uncertain ? '<label class="verify-check"><input type="checkbox" id="verifiedRows">我已核实 ' + p.uncertain + ' 条结果不明的记录。继续时跳过这些记录。</label>' : ''}`;
    if (!(await ask('已完成抖音验证？', prompt, sending ? '确认继续发送' : '确认恢复'))) return;
    if (p.uncertain && !$('verifiedRows').checked) return toast('请先在抖音核实结果并勾选确认');
    checking = true;
    renderGuard();
    try {
      const result = await req('resume', { key: p.key, revision, checked: !!p.uncertain,
        confirm: p.account, remaining: p.remaining });
      if (result.id) await go('detail', result.id);
      toast('已核对账号，抖音连接已恢复');
    } finally {
      checking = false;
      await sync(true);
    }
  };
}
async function removeDrafts(scope, j, ids) {
  const names = { one: '删除这条草稿', selected: '删除所选草稿', task: '清空当前任务草稿', all: '清空全部草稿' };
  const total = state.jobs.reduce((n, item) => n + (item.counts.draft || 0), 0);
  const count = ids?.length ?? (j ? j.rows.filter((r) => r.status === 'draft').length : total);
  if (!count) return;
  const payload = { scope, id: j?.id, revision: j?.revision ?? state.revision, ids, count, confirm: true };
  const preview = scope === 'one' ? `<div class="notice">${esc(j.rows.find((r) => r.id === ids[0]).text)}</div>` : '';
  const qty = scope === 'all' ? `<label>请输入删除数量 <b>${count}</b> 以确认
    <input id="deleteCount" inputmode="numeric" autocomplete="off" placeholder="输入待审草稿总数"></label>` : '';
  const pending = ask(names[scope] + '？', `<p>${j ? '任务「' + esc(j.s.keywords.join('、')) + '」' : '所有任务（含演示和真实）'}中将删除 <b>${count}</b> 条待审草稿。</p>
    ${preview}<p class="warning">删除后无法恢复。已发布的评论和发送记录会保留。</p>${qty}`, '永久删除');
  if (qty) {
    $('confirm').disabled = true;
    $('deleteCount').oninput = () => { $('confirm').disabled = $('deleteCount').value.trim() !== String(count); };
  }
  if (!(await pending)) return;
  try {
    const result = await req('remove', payload);
    toast('已永久删除 ' + result.removed + ' 条草稿');
  } finally { await sync(true); }
}
function tags() {
  $('tags').innerHTML = keywords
    .map(
      (k, i) =>
        `<span class="tag">${esc(k)}<button data-remove="${i}" aria-label="移除 ${esc(k)}">${icon('x')}</button></span>`,
    )
    .join('');
  icons();
  preview();
}
function add() {
  const extra = split($('kw').value);
  if (!extra.length) {
    $('kw').value = '';
    return true;
  }
  if (extra.some((k) => k.length > 60)) {
    toast('每个词最多 60 字');
    return false;
  }
  const next = [...new Set([...keywords, ...extra])];
  if (next.length > 10) {
    toast('最多输入 10 个关键词');
    return false;
  }
  keywords = next;
  $('kw').value = '';
  tags();
  return true;
}
$('keyword').onclick = (e) => {
  const r = e.target.closest('[data-remove]');
  if (r) {
    keywords.splice(Number(r.dataset.remove), 1);
    tags();
  }
  $('kw').focus();
};
$('kw').onkeydown = (e) => {
  if (e.isComposing) return;
  if (['Enter', ',', '，', '、'].includes(e.key)) {
    e.preventDefault();
    add();
  }
  if (e.key === 'Backspace' && !$('kw').value) {
    keywords.pop();
    tags();
  }
};
// 点击删除时若在 blur 中重建标签，原按钮会在 click 之前消失。
$('kw').onblur = (e) => {
  if (!e.relatedTarget?.closest?.('[data-remove]')) add();
};
$('kw').oninput = (e) => {
  if (!e.isComposing && /[,，、]/.test(e.target.value)) add();
};
const textKey = () => (mode === 'reply' && ai ? 'smart' : mode);
const isAI = () => mode === 'vision' || (ai && mode === 'reply');
function preview() {
  const source = $('template').value;
  $('number').textContent = source.length + ' / ' + $('template').maxLength;
  $('sceneTitle').textContent =
    '第一次湖边露营，收获一场橘色日落' + (keywords.length ? ' #' + keywords[0] : '');
  const examples = [
    ['林间风', '求地址，周末想带孩子去！', '我也想去，看看作者有没有在置顶评论里分享定位吧。'],
    ['小白', '请问在哪里呀？求位置', '我也在找这个地方，看看作者有没有分享定位吧。'],
    ['酥饼', '装备清单可以分享一下吗？', '同求清单，尤其想知道帐篷和折叠椅怎么选。'],
    ['柚子', '太美了！拍得真好看', '对呀，云和湖面的颜色也很搭。'],
    ['小森林', '门票多少钱？需要预约吗？', '我也想了解费用，出发前一起看看景区公告吧。'],
  ];
  const match = split($('match').value);
  const choice = examples.find(([, t]) => match.some((w) => t.includes(w)));
  const [nickname, original, example] = choice || examples[0];
  $('original').querySelector('b').textContent = nickname;
  $('original').querySelector('span').textContent = original;
  const vars = { 作者: '山野来信', 标题: $('sceneTitle').textContent, 昵称: nickname, 原评论: original };
  if (mode === 'reply' && !choice) {
    $('original').querySelector('b').textContent = '示例评论未命中';
    $('original').querySelector('span').textContent = '试试「求地址」「清单」或「门票」。';
    $('sample').textContent = '真实任务会按指定关键词筛选视频下的一级评论。';
    return;
  }
  $('sample').textContent = isAI()
    ? mode === 'vision'
      ? '夕阳把帐篷都染成了橘色，傍晚的湖边风大吗？'
      : example
    : source.replace(/\{(作者|标题|昵称|原评论)\}/g, (_, v) => vars[v]) || '在左侧填写模板，这里会显示效果。';
}
function modeUI() {
  for (const b of all('[data-mode]')) {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
  }
  const reply = mode === 'reply';
  for (const k of ['replyFields', 'original', 'writer', 'replyNumbers']) $(k).hidden = !reply;
  $('rewritePanel').hidden = isAI();
  $('modelLink').hidden = mode !== 'vision';
  $('fixed').classList.toggle('active', !ai);
  $('smart').classList.toggle('active', ai);
  $('copyLabel').textContent = isAI() ? 'AI 写作要求' : reply ? '回复模板' : '评论模板';
  document.querySelector('.by').textContent = (reply ? '我的回复' : '我的评论') + (isAI() ? ' · AI 示例' : '');
  $('template').maxLength = isAI() ? 500 : 200;
  $('template').placeholder = isAI() ? '描述期望的语气和侧重点' : '输入' + $('copyLabel').textContent;
  $('template').value = texts[textKey()] || '';
  $('variables').innerHTML = isAI()
    ? reply
      ? '结合视频标题和原评论生成'
      : '结合视频标题和 4 张关键帧生成'
    : '插入变量 ' +
      (reply ? ['昵称', '原评论', '作者'] : ['作者', '标题'])
        .map((v) => `<button data-var="${v}">{${v}}</button>`)
        .join('');
  preview();
  updateRun();
}
function reset(examples = true) {
  keywords = examples ? ['户外露营', '周末徒步'] : [];
  mode = 'video';
  ai = false;
  texts = {
    video: examples ? '这个地方太适合周末放松了！想问问新手第一次去需要准备些什么？' : '',
    reply: examples ? '同问，我也想找个周末去看看！' : '',
    vision: '以普通观众的口吻，提到画面里的一个细节，再问一个自然的问题。',
    smart: '结合原评论，简短友好地回答，不确定的内容不要猜。',
  };
  $('kw').value = '';
  $('rewrite').checked = false;
  $('limit').value = 5;
  $('match').value = examples ? '求地址，在哪里，位置' : '';
  $('scan').value = 20;
  $('per').value = 1;
  $('auto').checked = false;
  $('more').open = false;
  $('exclude').value = '';
  tags();
  modeUI();
}
$('reset').onclick = () => {
  reset(demo);
  toast('已恢复默认设置');
};
$('template').oninput = () => {
  texts[textKey()] = $('template').value;
  preview();
};
$('match').oninput = preview;
$('variables').onclick = (e) => {
  if (!e.target.dataset.var) return;
  const t = $('template');
  t.focus();
  const value = '{' + e.target.dataset.var + '}';
  if (t.value.length - (t.selectionEnd - t.selectionStart) + value.length <= t.maxLength)
    t.setRangeText(value, t.selectionStart, t.selectionEnd, 'end');
  t.oninput();
};
$('modes').onclick = (e) => {
  const b = e.target.closest('[data-mode]');
  if (b) {
    mode = b.dataset.mode;
    modeUI();
  }
};
$('smart').onclick = () => {
  ai = true;
  modeUI();
};
$('fixed').onclick = () => {
  ai = false;
  modeUI();
};
$('auto').onchange = updateRun;
$('rewrite').onchange = () => { preview(); updateRun(); };
$('minus').onclick = () => $('limit').stepDown();
$('plus').onclick = () => $('limit').stepUp();
function acct(id) {
  const a = state.accounts.find((a) => a.id === id);
  return a ? a.name + ' · ' + a.id : id;
}
function updateRun() {
  $('rewriteHint').textContent = demo ? '演示仅预览原句。真实任务在本机结合标题和原评论改写。'
    : !state.localReady ? '本机模型文件缺失。改写失败会保留草稿，不会自动改发原句。'
    : (mode === 'reply' ? '结合标题和对方的评论' : '结合视频标题') + '改写，保留原意。异常文案留待审核。';
  document.querySelector('.by').textContent = (mode === 'reply' ? '我的回复' : '我的评论') +
    (isAI() ? ' · AI 示例' : $('rewrite').checked ? ' · 改写前预览' : '');
  $('auto').disabled = !!state.readOnly || (!demo && !!state.pause);
  if ($('auto').disabled) $('auto').checked = false;
  const auto = $('auto').checked;
  $('sendHint').textContent = state.readOnly
    ? '仅草稿模式，可编辑和导出，发布功能已关闭。'
    : demo
      ? auto
        ? '仅在本地模拟发送，不连接抖音或 AI 服务。'
        : '演示使用本地样例生成草稿，不会实际发送。'
      : auto
        ? '任务开始后将直接发布，遇到未确认结果会停止。'
        : '只生成草稿，审核确认后再发送。';
  $('launch').disabled = !demo && !!state.pause && !state.active;
  $('launch').innerHTML = $('launch').disabled ? icon('pause') + '已暂停，请先处理验证' : state.active
    ? icon('activity') + '查看执行中任务'
    : demo
      ? icon('play') + '运行演示'
      : !account
        ? icon('plug') + '连接抖音账号'
        : auto
          ? icon('send') + '开始自动发送'
          : icon('play') + '生成草稿';
  $('demo').classList.toggle('active', demo);
  $('real').classList.toggle('active', !demo);
  $('connection').querySelector('span').textContent = account ? acct(account) : '连接抖音';
  $('connection').title = account ? acct(account) : '连接抖音';
  icons();
}
function environment(isDemo) {
  if (demo !== isDemo) {
    demo = isDemo;
    $('auto').checked = false;
  }
  updateRun();
  if (!demo && !account) go('connect');
  else if (['connect', 'model', 'guide'].includes(page)) go('home');
}
$('demo').onclick = () => environment(true);
$('real').onclick = () => environment(false);
function params() {
  return {
    demo,
    account,
    mode,
    ai,
    keywords,
    match: split($('match').value),
    exclude: split($('exclude').value),
    auto: $('auto').checked,
    rewrite: !isAI() && $('rewrite').checked,
    instructions: isAI() ? $('template').value : '',
    template: isAI() ? '' : $('template').value,
    limit: Number($('limit').value),
    per: Number($('per').value),
    scan: Number($('scan').value),
  };
}
async function publishConfirm(uid, n, extra) {
  return ask(
    '确认在抖音公开发送？',
    `<p>发送账号 <b>${esc(acct(uid))}</b></p><p>${esc(extra)}本次最多发送 <b>${n}</b> 条。开始后会自动执行，请确认内容合适并遵守平台规则。</p><div class="notice">已发送的内容无法通过停止任务撤回。请保持抖音网页和本地服务开启。</div>`,
    '确认发送',
  );
}
async function launch() {
  if (state.active) return go('detail', state.active);
  if (!demo && !account) return go('connect');
  if (!add()) return;
  const p = params();
  if (!p.keywords.length) {
    $('kw').focus();
    return toast('请先输入搜索关键词');
  }
  if (p.mode === 'reply' && !p.match.length) {
    $('match').focus();
    return toast('请填写需要匹配的评论关键词');
  }
  if (!isAI() && !p.template.trim()) {
    $('template').focus();
    return toast('请先填写文案模板');
  }
  if (!demo && isAI() && !state.model.ready) {
    toast(state.model.local ? '本机模型文件不完整' : '请先配置 AI 接口');
    return go('model');
  }
  if (!demo && p.rewrite && !state.localReady) toast('本机模型未就绪，将保留原句供审核');
  if (!demo && p.auto) {
    if (
      !(await publishConfirm(
        p.account,
        p.limit * (p.mode === 'reply' ? p.per : 1),
        '搜索「' + p.keywords.join('、') + '」并执行' + modes[mode] + (p.rewrite ? '，使用本机改写，未通过检查的文案只保留草稿。' : '。'),
      ))
    )
      return;
    p.confirm = p.account;
  }
  const result = await req('start', p);
  $('auto').checked = false;
  await go('detail', result.id);
}
$('launch').onclick = async () => {
  if (loading) return;
  loading = true;
  try {
    await launch();
  } finally {
    loading = false;
  }
};
const empty = (msg) => `<div class="empty">${icon('inbox')}${esc(msg)}</div>`;
function list(jobs, msg = '还没有任务，运行一次演示试试吧') {
  return (
    jobs
      .map(
        (j) => `<button class="item" data-id="${j.id}">
    <span class="type-icon">${icon(glyphs[j.s.mode])}</span>
    <div class="subject"><b>${esc(j.s.keywords.join('、'))}</b><small>${j.s.demo ? '演示' : '真实'} · ${j.s.mode === 'reply' ? (j.s.ai ? 'AI 回复' : '模板回复') : modes[j.s.mode]} · ${stamp(j.created)}</small></div>
    <small>${j.found} 个视频　${j.counts.draft || 0} 条待审</small>${status(j.state)}${icon('chevron-right')}</button>`,
      )
      .join('') || empty(msg)
  );
}
const titles = {
  home: '互动工作台',
  drafts: '待审草稿',
  history: '任务记录',
  connect: '账号连接',
  model: '模型设置',
  guide: '使用指南',
  detail: '任务详情',
};
function renderList() {
  $('recent').innerHTML = list(state.jobs.slice(0, 3));
  if (page === 'history' || page === 'drafts') {
    const drafts = page === 'drafts';
    const jobs = state.jobs.filter((j) => !drafts || j.counts.draft);
    $('other').innerHTML =
      `<div class="page-head"><h1>${titles[page]}</h1><div class="bar">
      ${drafts && jobs.length ? '<button class="danger" id="clearAll" ' + (state.active ? 'disabled' : '') + '>清空全部草稿</button>' : ''}
      <button class="primary" data-page="home">${icon('plus')}新建任务</button></div></div>
    <div class="panel">${list(jobs, drafts ? '暂无待审核草稿' : '还没有任务记录')}</div>`;
    if ($('clearAll')) $('clearAll').onclick = () => removeDrafts('all');
  }
}
function fillAccount() {
  if (!$('accountList')) return;
  const el = $('accountList');
  const html = state.accounts.length
    ? `<div class="bar"><select id="chooser" aria-label="抖音账号"><option value="">请选择账号</option>${state.accounts.map((a) => `<option value="${a.id}" ${a.id === account ? 'selected' : ''}>${esc(acct(a.id))}</option>`).join('')}</select><button class="primary" id="useAccount">使用此账号</button></div>`
    : `<p>未检测到在线账号。安装脚本后，请刷新已登录的抖音页面。</p>`;
  if (el.dataset.render !== html) {
    el.innerHTML = html;
    el.dataset.render = html;
    if ($('useAccount'))
      $('useAccount').onclick = () => {
        if (!$('chooser').value) return toast('请选择要使用的账号');
        account = $('chooser').value;
        demo = false;
        $('auto').checked = false;
        go('home');
      };
  }
}
const step = (n, title, body) => `<div class="step"><span>${n}</span><div><h3>${title}</h3>${body}</div></div>`;
function setup() {
  const h = `<div class="page-head"><h1>${titles[page]}</h1><button class="outline" data-page="home">${icon('arrow-left')}回到工作台</button></div>`;
  let html = '';
  if (page === 'connect') {
    html = `<div class="panel card">
    <div class="between"><h2>抖音网页版</h2><span class="status ${state.bridge ? 'online' : 'failed'}">${state.bridge ? '本地连接服务就绪' : '连接端口被占用'}</span></div>
    <div id="accountList"></div></div>
    <div class="panel card">${step(1, '安装浏览器扩展', '<p>使用 Ego Lite、Chrome 或 Edge 安装 <a href="https://www.tampermonkey.net/" target="_blank" rel="noreferrer">Tampermonkey（篡改猴）↗</a>。在扩展详情中启用「允许运行用户脚本」。</p>')}
    ${step(2, '安装或更新本机连接脚本 v1.1', '<p>在同一个浏览器中安装，出现篡改猴确认页后确认更新。请停用旧的重复脚本，刷新所有抖音页面。若只看到代码，可复制脚本，在扩展中新建脚本、替换全部内容并保存。脚本包含本机令牌，请勿分享。</p><div class="bar"><button class="primary" id="install">安装连接脚本</button><button class="outline" id="copyScript">复制脚本</button></div>')}
    ${step(3, '登录抖音并保持页面打开', '<p>在 <a href="https://www.douyin.com/" target="_blank" rel="noreferrer">抖音网页版 ↗</a> 自行登录。刷新抖音页面，账号会在上方显示。选择账号后再切换到真实任务。</p>')}</div>
    <div class="notice">只在本机使用。脚本允许本地服务通过已登录的网页读取和发布内容。请仅连接有权限操作的账号，遵守<a href="https://www.douyin.com/draft/douyin_agreement/douyin_agreement_user.html?id=6773906068725565448" target="_blank" rel="noreferrer">抖音用户服务协议</a>。自动采集与评论可能导致账号受限。</div>`;
  } else if (page === 'model' && state.model.local) {
    html = `<div class="panel card"><div class="between"><h2>本机视觉模型</h2><span class="status ${state.model.ready ? 'online' : 'failed'}">${state.model.ready ? '文件就绪' : '文件缺失'}</span></div>
    <h3>${esc(state.model.model)}</h3>
    <p>AI 看视频和 AI 回复均在本机运行，无需 API 密钥。模型按需加载，处理后释放。原有外部接口设置保持不变。</p>
    <div class="notice">${state.model.ready ? '视频标题、评论和画面仅交给本机模型。请在待审草稿中核对画面细节。' : '请检查 项目目录的 storage/local-vision 下的模型权重、视觉投影文件和运行程序。'}</div></div>
    <div class="panel card"><div class="between"><b>FFmpeg 视频取帧</b><span class="status ${state.ffmpeg ? 'online' : 'failed'}">${state.ffmpeg ? '已就绪' : '不可用'}</span></div><p>默认提取 4 张画面，不分析音频。临时视频在推理前清理。</p></div>`;
  } else if (page === 'model') {
    html = `<div class="panel card"><div class="between"><h2>AI 模型</h2><span class="status ${state.model.ready ? 'online' : ''}">${state.model.ready ? '已配置' : '未配置'}</span></div>
    <p>支持 OpenAI 兼容的 Chat Completions 接口。AI 看视频需要能够接收图片的模型。</p><br>
    <label>接口地址<input id="base" value="${esc(state.model.base_url)}" autocomplete="off"></label>
    <label>模型名称<input id="modelName" value="${esc(state.model.model)}" autocomplete="off"></label>
    <label>API 密钥<input type="password" id="secret" autocomplete="new-password" placeholder="${state.model.ready ? '已保存，留空沿用原密钥' : '请输入密钥'}"></label>
    <div class="bar"><button class="primary" id="saveModel">保存设置</button><button class="quiet" id="clearModel" ${state.model.ready ? '' : 'disabled'}>清除密钥</button></div>
    <div class="notice">密钥保存在本机 config.json，不会回显。使用 AI 时会向你选择的接口提交标题、写作要求、相关评论和去重参考。AI 看视频还会发送关键帧，可能产生接口费用。</div></div>
    <div class="panel card"><div class="between"><b>FFmpeg 视频取帧</b><span class="status ${state.ffmpeg ? 'online' : 'failed'}">${state.ffmpeg ? '已就绪' : '不可用'}</span></div><p>默认从视频临时副本提取 4 张画面，不分析音频。无法提取画面时会停止任务。</p></div>`;
  } else {
    html = `<div class="panel card">
    <div class="between"><h2>拾言 v1.1.1</h2><a href="/guide.html" target="_blank" rel="noopener">完整使用说明 ↗</a></div>
    ${step(1, '先用演示模式试一遍', '<p>演示使用 5 个本地模拟视频和固定示例文案，不会登录抖音、调用外部模型或公开发送。评论筛选可试「求地址」「在哪里」「清单」「门票」。任务会标注演示，无法转为真实发送。</p>')}
    ${step(2, '选择互动方式', '<p><b>视频评论</b>　用模板给搜索到的视频发一级评论，支持插入作者、标题。</p><p><b>评论区回复</b>　按关键词筛选一级评论，逐条用模板或 AI 回复。可在更多筛选设置里调整读取量与回复数。</p><p><b>AI 看视频</b>　根据真实画面和视频标题生成不同评论，需配置视觉模型。支持的视频大小上限为 128 MiB。</p>')}
    ${step(3, '连接账号，生成草稿', '<p>在「账号连接」按提示安装扩展和脚本并登录抖音。每次打开工作台默认进入演示。切换到真实模式后先用 1 个视频生成草稿，核对视频和原评论。</p>' + (state.readOnly ? '<p>当前仅可生成草稿。如需发送，请先通过左下角的电源按钮关闭服务，源码版执行 npm run studio:publish，安装版从开始菜单选择「拾言 · 允许发布」。</p>' : '<p>当前允许发布。请在任务详情中核对账号，只勾选审核通过的草稿，再确认数量。</p>'))}
    ${step(4, '核对结果与导出', '<p>开启自动发送时，真实任务会在启动前请求一次确认。请保持工作台服务和抖音页面运行，发送间隔默认至少 40 秒。已回读只代表当前账号可见。未确认时任务停止，请到抖音核实。结束本地服务后未完成的任务不会自动续发。</p><p>所有记录保存在项目的 storage 文件夹。任务详情可以导出 Excel 能打开的 CSV 文件。重复目标按账号、视频和原评论识别。</p>')}
    </div>`;
  }
  $('other').innerHTML = `<div class="narrow">${h}${html}</div>`;
  if (page === 'model' && !state.model.local) {
    async function save(clear) {
      if (clear && !(await ask('清除已保存的密钥？', '<p>重新配置前无法使用真实 AI 任务。</p>', '清除')))
        return;
      await req('settings', {
        clear,
        base_url: $('base').value,
        model: $('modelName').value,
        api_key: $('secret').value,
      });
      await go('model');
      toast(clear ? '已清除密钥' : '设置已保存，未向模型发出请求');
    }
    $('saveModel').onclick = () => save(false);
    $('clearModel').onclick = () => save(true);
  }
  if (page === 'connect') {
    fillAccount();
    $('install').onclick = async () => {
      const { uri } = await req('script');
      const a = document.createElement('a');
      a.href = uri;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.click();
    };
    $('copyScript').onclick = async () => {
      const { script } = await req('script', { copy: true });
      await navigator.clipboard.writeText(script);
      toast('已复制本机脚本，请勿与他人分享');
    };
  }
}

function viewLink(j, id, title) {
  return j.s.demo
    ? esc(title)
    : `<a href="https://www.douyin.com/video/${esc(id)}" target="_blank" rel="noreferrer">${esc(title)} ↗</a>`;
}
function renderTask() {
  const j = job,
    busy = j.state === 'running',
    rows = j.rows;
  const drafts = rows.filter((r) => r.status === 'draft').length;
  const info = state.readOnly && j.state === 'done' && drafts
    ? '只读模式 · 草稿已保存，可在本机编辑或导出。发布功能已关闭。'
    : j.info;
  const total = rows.filter((r) => ['sent', 'simulated'].includes(r.status)).length;
  const skips = j.generationSkips;
  const skipInfo = skips
    ? '<p>其中 AI 生成跳过　重试后仍重复 ' + esc(skips.duplicate) + ' 条　空文案 ' + esc(skips.empty) +
      ' 条　素材不足或输出异常 ' + esc(skips.invalid) + ' 条。以上均未发送。</p>'
    : '';
  const controls = `<div class="bar">${busy ? '<button class="danger" id="stop">停止任务</button>' : '<button class="outline" id="reuse">复用设置</button>'}
  <button class="outline" id="export" ${!j.videos.length ? 'disabled' : ''}>${icon('download')}导出 CSV</button></div>`;
  const head = `<div class="page-head"><div class="bar"><button class="small-btn" data-page="history" aria-label="任务记录">${icon('arrow-left')}</button><h1>任务详情</h1>${status(j.state)}</div>${controls}</div>
  <div class="panel card">
    <div class="bar"><span class="status">${j.s.demo ? '演示模式' : '真实模式'}</span><b>${modes[j.s.mode]}</b><small>${stamp(j.created)}　${j.s.demo ? '本地示例' : '账号 ' + esc(acct(j.s.account))}</small></div>
    <h2 style="margin-top:12px;overflow-wrap:anywhere">${esc(j.s.keywords.join('、'))}</h2>
    <div class="summary">
    <div><b>${j.videos.length}</b>个视频</div>${j.s.mode === 'reply' ? '<div><b>' + j.scanned + '</b>条评论已筛选</div>' : ''}<div><b>${drafts}</b>条待审</div><div><b>${total}</b>${j.s.demo ? '条已模拟' : '条已回读'}</div><div><b>${j.skipped + rows.filter((r) => r.status === 'skipped').length}</b>项跳过</div>
    </div>
    ${skipInfo}
    ${j.s.mode === 'reply' ? '<p>匹配词　' + esc(j.s.match.join('、')) + (j.s.exclude.length ? '　排除词　' + esc(j.s.exclude.join('、')) : '') + '</p>' : ''}
    <div class="notice ${j.state === 'failed' ? 'orange' : ''}">${esc(info)}${j.s.demo ? ' · 仅限演示，不会实际发送。' : ''}</div>
  </div>
  <div class="tabs"><button data-tab="rows" class="${tab === 'rows' ? 'active' : ''}">互动内容 (${rows.length})</button><button data-tab="videos" class="${tab === 'videos' ? 'active' : ''}">视频列表 (${j.videos.length})</button><div class="push"></div><small>仅在本机保存</small></div>`;
  const videos = j.videos
    .map(
      (v) =>
        `<div class="video"><b>${viewLink(j, v.id, v.title)}</b><small>${esc(v.author)}　关键词「${esc(v.keyword)}」 ${v.time ? new Date(v.time * 1000).toLocaleDateString('zh-CN') : ''}</small></div>`,
    )
    .join('');
  const editable = !state.active && drafts > 0;
  const can = editable && !state.readOnly && (!state.pause || j.s.demo);
  const toolbar = editable
    ? `<div class="bar tools"><label><input type="checkbox" id="all">全选待审</label><span class="push"></span>
      <button class="link delete-link" id="clearTask">清空当前任务草稿</button>
      <button class="danger" id="deleteSelected" disabled>删除所选</button>
      ${can ? '<button class="primary" id="batch" disabled>' + (j.s.demo ? '模拟发送' : '发送所选') + '</button>' : ''}</div>`
    : '';
  const shown = rows
    .map(
      (r) => `<div class="draft">
    <div class="between"><label>${editable && r.status === 'draft' ? '<input type="checkbox" class="pick" value="' + r.id + '">' : ''}<span>${viewLink(j, r.videoId, r.title)}</span></label>${status(r.status)}</div>
    <small>${esc(r.author)}　${esc(r.keyword)}${r.model ? ' · ' + esc(r.model) : ''}${r.frameCount ? ' · ' + r.frameCount + ' 张画面' : ''}</small>
    ${r.commentId ? '<div class="notice">原评论 · ' + esc(r.from) + '　' + esc(r.original) +
      '<br>命中　' + esc(j.s.match.filter(w => r.original.normalize('NFKC').toLowerCase().includes(w.normalize('NFKC').toLowerCase())).join('、')) + '</div>' : ''}
    ${r.source !== undefined ? '<span class="source">预设原句　' + esc(r.source) + '</span>' : ''}
    ${r.candidate && r.candidate !== r.text ? '<span class="source">本机改写　' + esc(r.candidate) + '</span>' : ''}
    <p>${esc(r.text)}</p>
    ${r.review ? '<div class="review-note">需要核对 · ' + esc(r.review) + '。请先编辑并确认。</div>' : ''}
    <div class="bar"><small>${esc(r.review ? '未自动发送' : r.note || modes[j.s.mode])}</small><span class="push"></span><button class="link" data-copy="${r.id}">${icon('copy')}复制</button>${editable && r.status === 'draft' ? '<button class="link" data-edit="' + r.id + '">' + icon('pencil') + (r.review ? '编辑并核对' : '编辑') + '</button><button class="link delete-link" data-delete="' + r.id + '">' + icon('trash-2') + '删除</button>' : ''}</div>
  </div>`,
    )
    .join('');
  $('other').innerHTML =
    head +
    '<div class="panel">' +
    (tab === 'videos'
      ? videos || empty('暂无视频')
      : toolbar + (shown || empty(busy ? '正在处理，请稍候…' : skips ? '本次没有可展示的文案' : '没有匹配的互动内容'))) +
    '</div>';
  if ($('stop'))
    $('stop').onclick = async () => {
      await req('stop', { id: j.id });
      await sync();
    };
  if ($('reuse'))
    $('reuse').onclick = () => {
      const s = j.s;
      demo = s.demo;
      account = demo ? account : s.account;
      reset(demo);
      mode = s.mode;
      ai = s.ai;
      $('rewrite').checked = !!s.rewrite;
      keywords = s.keywords.slice();
      texts[textKey()] = s.ai ? s.instructions : s.template;
      $('limit').value = s.limit;
      $('per').value = s.per;
      $('scan').value = s.scan;
      $('match').value = s.match.join('，');
      $('exclude').value = s.exclude.join('，');
      tags();
      modeUI();
      go('home');
      toast('已复用设置，自动发送已关闭');
    };
  $('export').onclick = () => exportCsv(j);
  if ($('all')) {
    const selected = () => all('.pick:checked').map((el) => el.value);
    $('deleteSelected').onclick = () => removeDrafts('selected', j, selected());
    $('clearTask').onclick = () => removeDrafts('task', j);
    for (const btn of all('[data-delete]')) btn.onclick = () => removeDrafts('one', j, [btn.dataset.delete]);
    const update = () => {
      const n = all('.pick:checked').length;
      $('all').checked = n === drafts;
      $('all').indeterminate = n > 0 && n < drafts;
      $('deleteSelected').disabled = !n;
      $('deleteSelected').textContent = '删除所选 (' + n + ')';
      if (!$('batch')) return;
      $('batch').disabled = !n;
      $('batch').textContent = (j.s.demo ? '模拟发送' : '发送所选') + ' (' + n + ')';
    };
    $('all').onchange = () => {
      for (const el of all('.pick')) el.checked = $('all').checked;
      update();
    };
    all('.pick').forEach((el) => (el.onchange = update));
    if ($('batch')) $('batch').onclick = async () => {
      if (!j.s.demo && (demo || account !== j.s.account)) {
        toast('请先切换到真实模式并连接此任务的账号。');
        if (!account || account !== j.s.account) await go('connect');
        return;
      }
      const ids = selected();
      if (j.rows.some((r) => r.review && ids.includes(r.id))) return toast('请先编辑并核对所选异常文案');
      if (
        !ids.length ||
        (!j.s.demo && !(await publishConfirm(j.s.account, ids.length, '已选择审核过的文案。')))
      )
        return;
      $('batch').disabled = true;
      try {
        await req('send', { id: j.id, ids, revision: j.revision, confirm: j.s.account });
        await go('detail', j.id);
      } finally {
        if ($('batch')) $('batch').disabled = false;
      }
    };
  }
  icons();
}
function exportCsv(j) {
  const csv = [
    [
      '模式',
      '关键词',
      '视频 ID',
      '标题',
      '作者',
      '视频链接',
      '原评论 ID',
      '评论人',
      '原评论',
      '预设原句',
      '本机改写',
      '互动内容',
      '状态',
      '回读 ID',
      '说明',
    ],
  ];
  for (const v of j.videos) {
    const rows = j.rows.filter((r) => r.videoId === v.id);
    if (!rows.length) rows.push({});
    for (const r of rows)
      csv.push([
        j.s.demo ? '演示' : modes[j.s.mode],
        v.keyword,
        v.id,
        v.title,
        v.author,
        j.s.demo ? '' : 'https://www.douyin.com/video/' + v.id,
        r.commentId,
        r.from,
        r.original,
        r.source,
        r.candidate,
        r.text,
        labels[r.status] || '未生成',
        r.cid,
        r.note,
      ]);
  }
  const quote = (v) => {
    let s = String(v ?? '');
    if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/.test(s) || /^\d{12,}$/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const url = URL.createObjectURL(
    new Blob(['\ufeff' + csv.map((row) => row.map(quote).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = '拾言_' + modes[j.s.mode] + '_' + j.id.slice(0, 8) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
let current = '',
  navVersion = 0;
async function sync(force = false) {
  const n = ++tick;
  let next;
  try {
    next = await req('state');
  } catch (e) {
    $('serviceText').textContent = '服务已断开';
    document.querySelector('.dot').style.background = '#ee8059';
    if (force) toast('请重新启动本地工作台');
    return;
  }
  if (n !== tick) return;
  $('serviceText').textContent = next.readOnly ? '在线 · 仅草稿' : '在线 · 可发布';
  document.querySelector('.dot').style.background = '';
  const refresh =
    force || !!state.active || state.active !== next.active || state.jobs.length !== next.jobs.length ||
    state.readOnly !== next.readOnly || state.revision !== next.revision;
  state = next;
  renderGuard();
  if (account && !state.accounts.some((a) => a.id === account)) {
    account = '';
    $('auto').checked = false;
  }
  $('badge').textContent = state.jobs.reduce((sum, j) => sum + (j.counts.draft || 0), 0) || '';
  if (refresh) renderList();
  updateRun();
  if (page === 'connect') fillAccount();
  if (page === 'detail' && refresh) {
    const target = current;
    const data = await req('task', { id: target });
    if (page === 'detail' && target === current && n === tick) {
      job = data;
      renderTask();
    }
  }
  icons();
}
async function go(dest, uid) {
  const version = ++navVersion;
  if (dest === 'detail' && uid !== current) tab = 'rows';
  if (dest !== 'detail') job = null;
  page = dest;
  current = uid || '';
  if (innerWidth <= 980) document.body.classList.remove('fold');
  $('home').hidden = dest !== 'home';
  $('other').hidden = dest === 'home';
  $('other').innerHTML = '';
  $('sectionLabel').textContent = titles[dest];
  for (const b of all('aside button'))
    b.classList.toggle('active', b.dataset.page === (page === 'detail' ? 'history' : page));
  scrollTo(0, 0);
  await sync(true);
  if (version !== navVersion) return;
  if (['model', 'connect', 'guide'].includes(page)) setup();
  icons();
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const { page: dest, id, copy, edit, tab: nextTab } = b.dataset;
  if (dest) return go(dest);
  if (id) return go('detail', id);
  if (nextTab) {
    tab = nextTab;
    renderTask();
  }
  if (copy) {
    await navigator.clipboard.writeText(job.rows.find((r) => r.id === copy).text);
    toast('文案已复制');
  }
  if (edit) {
    const j = job;
    const r = j.rows.find((r) => r.id === edit);
    const ok = await ask(
      '编辑草稿',
      `<p>${esc(r.title)}</p><textarea id="edited" rows="5" maxlength="300" aria-label="编辑草稿">${esc(r.text)}</textarea>`,
      r.review ? '已核对并保存' : '保存',
      true,
    );
    if (ok) {
      await req('edit', { id: j.id, revision: j.revision, rid: edit, text: $('edited').value });
      await sync(true);
      toast('草稿已保存');
    }
  }
});
reset();
go('home');
const timer = setInterval(() => {
  if (!document.hidden) sync();
}, 2200);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && $('serviceText')) sync();
});
