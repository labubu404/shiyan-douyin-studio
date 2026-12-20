'use strict';

// 与 cli.js 共用本地 Bridge 和已登录的油猴端。只调用固定方法，保留完整
// 描述与评论，避免上游 CLI 摘要截断后漏掉关键词或误判回读结果。
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { BridgeClient } = require('../lib/client/bridge-client');
const { SITE } = require('../lib/commands/helpers');
const risk = require('../lib/risk-control');
const events = require('../lib/memory/events');

const lastAttempt = new Map();
const writing = new Set();

function localBridge(bridge) {
  if (bridge === undefined) {
    try {
      const raw = fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8');
      bridge = JSON.parse(raw.replace(/^\uFEFF/, '')).bridge;
    } catch {
      throw new Error('无法读取连接配置，请重新打开工作台并检查设置。');
    }
  }
  if (
    typeof bridge?.token !== 'string' ||
    !bridge.token ||
    !Number.isInteger(bridge.port) ||
    bridge.port < 1 ||
    bridge.port > 65535 ||
    !['127.0.0.1', 'localhost', '::1'].includes(bridge.host)
  ) {
    throw new Error('请配置带访问令牌的本机浏览器连接。');
  }
  return new BridgeClient(bridge);
}

function numericId(value) {
  // 长 ID 不得转成 Number，已经丢失精度的数字也不能当作发布目标。
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return '';
  return /^[1-9]\d{0,31}$/.test(String(value)) ? String(value) : '';
}

function requireId(value, name) {
  const id = numericId(value);
  if (!id) throw new Error(name + ' ID 无效，请重新选择。');
  return id;
}

function field(value, name) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s || s.startsWith('--') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) {
    throw new Error(name + '不能为空、以 -- 开头或包含控制字符。');
  }
  return s;
}

function coverOf(video) {
  const raw = video?.cover?.url_list?.[0] || video?.origin_cover?.url_list?.[0];
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /(^|\.)(douyinpic|douyinvod|byteimg|douyin|pstatp|ibytedtos)\.com$/i.test(url.hostname)
    )
      return url.href;
  } catch {
    /* 缺失封面不影响后续操作。 */
  }
  return '';
}

function toVideo(row) {
  const v = row?.aweme_info;
  const id = numericId(v?.aweme_id_str ?? v?.aweme_id);
  if (!id) return null;
  const time = Number(v.create_time) || 0;
  return {
    id,
    title: String(v.desc || ''),
    author: String(v.author?.nickname || ''),
    uid: numericId(v.author?.uid_str ?? v.author?.uid),
    time: Math.floor(time > 1e12 ? time / 1000 : time),
    plays: Number(v.statistics?.play_count) || 0,
    likes: Number(v.statistics?.digg_count) || 0,
    cover: coverOf(v.video),
  };
}

function toComment(c) {
  const id = numericId(c?.cid_str ?? c?.cid);
  if (!id) return null;
  return {
    id,
    text: String(c.text || ''),
    author: String(c.user?.nickname || ''),
    uid: numericId(c.user?.uid_str ?? c.user?.uid),
    likes: Number(c.digg_count ?? c.likes) || 0,
  };
}

// 不把网关报文、账号、URL、令牌或 HTML 摘录透传给界面。
function safeError(error) {
  const msg = String(error?.message || error);
  if (/STUDIO_VERIFY|验证码|安全验证|操作频繁|HTTP 429/i.test(msg))
    return Object.assign(new Error('抖音要求验证或限制访问'), { verification: true });
  if (/Unauthorized|认证失败/i.test(msg)) return new Error('浏览器连接认证失败，请重新安装本机脚本。');
  if (/timeout|超时/i.test(msg)) return new Error('请求超时，请检查抖音网页是否在线。');
  if (/账号|登录|未连接|account|客户端|offline/i.test(msg))
    return new Error('账号未连接或已切换，请确认抖音网页版登录状态。');
  if (/HTML|JSON|空响应|验证码|限流|429/i.test(msg))
    return new Error('抖音响应异常，请在浏览器检查登录或验证提示。');
  return new Error('浏览器连接异常，请检查工作台和抖音网页。');
}

function stopped() {
  const e = new Error('任务已停止。');
  e.name = 'AbortError';
  return e;
}

// 取消只能阻止尚未下发的操作。已提交的写请求即使超时也不重发。
async function request(bridge, params, signal) {
  if (signal?.aborted) throw stopped();
  let timer, abort;
  const deadline = new Promise((_, reject) => {
    abort = () => reject(stopped());
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => reject(new Error('timeout')), 35000);
  });
  try {
    const result = await Promise.race([bridge.call(params), deadline]);
    if (!result?.ok) throw new Error(result?.error || 'bridge');
    if (result.account !== params.account) throw new Error('账号不一致');
    return result.value;
  } catch (error) {
    if (signal?.aborted) throw stopped();
    throw safeError(error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// 第二个参数仅供本地离线测试替换传输、等待和记账。
function createLive({ account, signal, bridgeConfig }, deps = {}) {
  const uid = requireId(account, '账号');
  const bridge = deps.bridge || localBridge(bridgeConfig);
  const wait = deps.wait || ((ms) => sleep(ms, undefined, { signal }));
  const pacing = deps.pacing || risk;
  const record = deps.record || events.append;

  async function call(method, args) {
    const write = method === 'publish';
    // 方法名来自下方固定调用点。所有外部数据只作为 JSON 值传入。
    let expression = 'window.__bridge.' + method + '(' + args.map((x) => JSON.stringify(x)).join(',') + ')';
    if (write) {
      // 油猴端缓存了注册身份。写入前再从页面核实登录身份，防止运行中切号。
      expression =
        '(async()=>{if(String(await window.__bridge._getMyUidStrict())!==' +
        JSON.stringify(uid) +
        ')throw new Error("账号已切换");return ' +
        expression +
        '})()';
    }
    const value = await request(
      bridge,
      {
        site: SITE,
        expression,
        account: uid,
        opType: write ? 'write' : 'read',
        timeout: 30000,
        awaitPromise: true,
      },
      signal,
    );
    if (!value || typeof value !== 'object')
      throw new Error('抖音未返回有效数据，请检查网页上的登录或验证提示。');
    if (value.status_code === 429 || value.verify_center_decision_conf ||
        /验证码|安全验证|完成验证|过于频繁|访问受限|captcha/i.test(value.status_msg || ''))
      throw safeError('STUDIO_VERIFY');
    if (value.status_code != null && String(value.status_code) !== '0') {
      const code = String(value.status_code);
      throw new Error(
        '抖音未接受请求' + (/^\d{1,9}$/.test(code) ? '（状态码 ' + code + '）' : '') + '，请检查网页提示。',
      );
    }
    return value;
  }

  async function collect(method, args, limit) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Error('读取数量应为 1 至 1000 的整数。');
    const search = method === 'search';
    const found = new Map();
    const count = Math.min(20, limit);
    let cursor = 0;
    // 额外两页用于补足综合结果中的非视频项或重复项。游标停滞时退出。
    for (let i = 0; i < Math.ceil(limit / count) + 2; i++) {
      const data = await call(method, [...args, cursor, count]);
      const rows = search ? data.data : data.comments;
      if (rows === null && Number(data.has_more) === 0) break;
      if (!Array.isArray(rows)) throw new Error('抖音返回的列表格式异常，请检查网页提示或更新本机脚本。');
      for (const row of rows) {
        const item = search ? toVideo(row) : toComment(row);
        if (item && !found.has(item.id)) found.set(item.id, item);
        if (found.size >= limit) break;
      }
      if (found.size >= limit || Number(data.has_more) !== 1 || rows.length === 0) break;
      const next = Number(data.cursor ?? data.next_offset ?? cursor + rows.length);
      if (!Number.isSafeInteger(next) || next <= cursor) break;
      cursor = next;
    }
    return [...found.values()];
  }

  async function search(keyword, limit = 10) {
    return collect('search', [field(keyword, '关键词')], limit);
  }

  async function comments(videoId, limit = 20) {
    return collect('getComments', [requireId(videoId, '视频')], limit);
  }

  async function publish(row) {
    let video,
      parent,
      locked = false,
      dispatched = false,
      verified = false,
      cid = '';
    try {
      video = requireId(row?.videoId, '视频');
      parent = row.commentId == null || row.commentId === '' ? null : requireId(row.commentId, '评论');
      const body = field(row.text, '发布内容');
      if (signal?.aborted) throw stopped();
      if (writing.has(uid)) throw new Error('该账号已有发送任务，请等待回读完成。');
      writing.add(uid);
      locked = true;
      // 工作台与原有 CLI 共用间隔下限。SQLite 不可用时仍按本进程最近一次尝试计时。
      const last = Math.max(lastAttempt.get(uid) || 0, pacing.lastWriteTs(uid));
      const remaining = last + pacing.getIntervals().write[0] * 1000 - Date.now();
      if (remaining > 0) await wait(remaining);
      if (signal?.aborted) throw stopped();
      lastAttempt.set(uid, Date.now());
      dispatched = true;
      const result = await call('publish', [video, body, parent, null, null, null]);
      cid = numericId(result.comment?.cid_str ?? result.comment?.cid);
      if (!cid) return { cid, verified, note: '未收到有效评论 ID，请到抖音核对，勿重复发送。' };
      // 接口返回 cid 不代表评论已展示。只读核对两次，不重试发布。
      for (const delay of [1500, 3500]) {
        await wait(delay);
        const rows = parent ? await collect('replies', [parent, video], 20) : await comments(video, 20);
        verified = rows.some((c) => c.id === cid && c.uid === uid && c.text.trim() === body);
        if (verified) break;
      }
      return {
        cid,
        verified,
        note: verified ? '已从当前账号的评论列表回读确认。' : '列表中未确认该评论，请到抖音核对，勿重复发送。',
      };
    } catch (error) {
      // 仅明确未下发的任务可恢复到可编辑草稿。提交后中断一律待核实。
      if (!dispatched) {
        const cause = signal?.aborted ? stopped() : error;
        cause.notSent = true;
        throw cause;
      }
      const reason = signal?.aborted ? '任务已停止。' : error.message;
      return { cid, verified: false, verification: !!error.verification, note: reason + ' 未确认发送结果，请在抖音核对，勿重复发送。' };
    } finally {
      if (locked) writing.delete(uid);
      if (dispatched)
        record({
          ts: Date.now(),
          account: uid,
          command: 'post',
          awemeId: video,
          cid: cid || null,
          status: verified ? 'success' : 'unverified',
          summary: { source: 'studio', parent, verified },
        });
    }
  }

  return { search, comments, publish };
}

module.exports = { createLive };
