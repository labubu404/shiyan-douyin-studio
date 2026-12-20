'use strict';

// 随工作台生成到篡改猴沙箱。凭据只用于本机请求。页面素材不能指定要执行的操作。
function connector(config, dispatch, makeApi) {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const local = (route, data) => new Promise((resolve, reject) => {
    const fail = () => reject(Error('工作台连接中断'));
    GM_xmlhttpRequest({
      method: data ? 'POST' : 'GET', url: config.server + '/api/' + route,
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      data: data && JSON.stringify(data), timeout: route.startsWith('poll?') ? 35000 : 5000,
      onerror: fail, ontimeout: fail,
      onload(r) {
        if (r.status !== 200) return fail();
        try { resolve(JSON.parse(r.responseText)); } catch { fail(); }
      },
    });
  });
  function challenge() {
    const selector = '#captcha_container, #captcha-verify-container, [id^="captcha-verify"], ' +
      '[class*="captcha_verify"], [class*="captcha-verify"], iframe[src*="captcha"], ' +
      'iframe[src*="verifycenter"], [role="dialog"], [aria-modal="true"], [class*="verify-wrap"]';
    for (const el of document.querySelectorAll(selector)) {
      if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
      if (/captcha|verifycenter/i.test([el.id, el.className, el.getAttribute('src')].join(' ')) ||
        /拖动滑块|完成拼图|请完成.*验证|安全验证|访问过于频繁|操作过于频繁/.test(el.textContent)) return true;
    }
    return false;
  }
  let reported = false, blocked = false, lastProbe = '', command = '', probe = '';
  async function report() {
    blocked = true;
    if (reported) return;
    reported = true;
    try { await local('pause', {}); } catch { reported = false; }
  }
  let scheduled = false;
  function observe() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      if (challenge()) void report();
      else reported = false;
    }, 250);
  }
  new MutationObserver(observe).observe(document.documentElement,
    { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'src', 'hidden'] });
  async function guard() {
    if (challenge()) await report();
    const state = await local('guard');
    if (blocked && !reported && !state.paused && challenge()) {
      await report();
      throw Error('STUDIO_VERIFY');
    }
    blocked = state.paused;
    if (!blocked) reported = false;
    return state;
  }
  // 每笔请求前都校验暂停状态。已撤销的命令不得在刷新或恢复后继续执行。
  async function bridgeFetchJson(label, url, init) {
    if (challenge()) {
      await report();
      throw Error('STUDIO_VERIFY');
    }
    const check = await local('guard?cmd=' + encodeURIComponent(command) +
      (label === 'publish' ? '&write=1' : ''));
    const checking = label === 'getMyUidStrict' && probe && probe === check.probe;
    if ((check.paused && !checking) || check.expired || challenge()) {
      if (challenge()) await report();
      throw Error(check.expired ? '指令已失效' : 'STUDIO_VERIFY');
    }
    const res = await unsafeWindow.fetch(url, init || {});
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw, (k, v, ctx) =>
        typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) ? (ctx?.source || String(v)) : v);
    } catch { /* 仅检查异常类型，不向工作台回传响应原文。 */ }
    const hint = [data?.status_msg, data?.message, data?.status_message].join(' ');
    if (res.status === 429 || data?.status_code === 429 || data?.verify_center_decision_conf ||
      /验证码|安全验证|完成验证|过于频繁|请求频繁|访问受限|captcha|verify_center/i.test(hint) ||
      (!data && /captcha|verifycenter|安全验证|滑块验证|完成拼图/i.test(raw)) || challenge()) {
      await report();
      throw Error('STUDIO_VERIFY');
    }
    if (!res.ok || !data) throw Error('抖音响应异常，请在网页核对');
    return data;
  }
  const api = makeApi(bridgeFetchJson);
  async function identity() {
    const uid = await api._getMyUidStrict();
    return uid ? String(uid) : '';
  }
  async function run() {
    let conn = null, account = '', previous = '', failures = 0;
    for (;;) {
      try {
        const state = await guard();
        if (state.paused) {
          conn = null;
          if (!state.probe || state.probe === lastProbe || challenge()) {
            await delay(1400);
            continue;
          }
          lastProbe = probe = state.probe;
        }
        if (!conn) {
          try { account = await identity(); } finally { probe = ''; }
          if (!account) { await delay(state.paused ? 1400 : 15000); continue; }
          conn = await local('connect', {
            site: 'douyin.com', account, nickname: api._getMyNickname?.(account) || '',
            clientVersion: 4, prevId: previous, probe: state.probe || '',
          });
          previous = conn.id;
        }
        failures = 0;
        const msg = await local('poll?channel=' + encodeURIComponent(conn.channel) + '&id=' + encodeURIComponent(conn.id));
        if (msg.type !== 'eval') continue;
        command = msg.id;
        let answer;
        try {
          if (msg.expectAccount && msg.expectAccount !== await identity()) throw Error('账号已切换');
          const value = await dispatch(api, msg);
          answer = { id: msg.id, value };
        } catch (e) {
          answer = { id: msg.id, error: String(e.message || '请求失败').slice(0, 150) };
        } finally { command = ''; }
        await local('result', answer);
      } catch {
        conn = null;
        await delay(Math.min(30000, 1500 * 2 ** Math.min(failures++, 5)));
      }
    }
  }
  run();
}
module.exports = { connector };
