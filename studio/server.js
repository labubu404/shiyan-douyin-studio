'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { ConnectionRegistry } = require('../lib/server/registry');
const { Router } = require('../lib/server/router');
const { Engine, atomic, check } = require('./engine');
const { createLive } = require('./live');
const { connector } = require('./connector');
const { generate, hasFfmpeg, rewrite } = require('./generate');
const localVision = require('./local-vision');
const root = path.resolve(__dirname, '..');
const local = '127.0.0.1';
const secret = () => randomBytes(32).toString('hex');
const read = (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
const template = () => JSON.parse(read(path.join(root, 'config.example.json')));
function settingsFile(file) {
  const cfg = fs.existsSync(file) ? JSON.parse(read(file)) : template();
  check(
    cfg.bridge?.host === local && Number.isInteger(cfg.bridge.port),
    '请将 config.json 的 bridge.host 设为 127.0.0.1 并配置本地端口',
  );
  if (!cfg.bridge.token) {
    cfg.bridge.token = secret();
    atomic(file, cfg);
  }
  return cfg;
}
// 工作台只传输固定方法的 JSON 参数，不执行来自本地连接的任意表达式。
function dispatchStudio(api, msg) {
  const s = msg.expression;
  const detail = /^window\.__bridge\.getDetail\('(\d+)'\)$/.exec(s);
  if (detail && !msg.expectAccount) return api.getDetail(detail[1]);
  const read = /^window\.__bridge\.(search|getComments|replies)\((.*)\)$/s.exec(s);
  if (read && !msg.expectAccount) return api[read[1]](...JSON.parse('[' + read[2] + ']'));
  const write =
    /^.*?_getMyUidStrict\(\)\)!=="(\d+)"\)throw new Error\("账号已切换"\);return window\.__bridge\.publish\((.*)\)\}\)\(\)$/s.exec(
      s,
    );
  if (write && write[1] === msg.expectAccount) {
    const [id, body, parent] = JSON.parse('[' + write[2] + ']');
    if (
      /^\d+$/.test(id) &&
      typeof body === 'string' &&
      body.trim() &&
      (parent === null || /^\d+$/.test(parent))
    )
      return api.publish(id, body, parent, null, null, null);
  }
  throw Error('工作台不支持此操作');
}
function userScript(bridge) {
  const src = read(path.join(root, 'scripts', 'douyin.user.js'));
  const header = src.slice(0, src.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length)
    .replace('// @name         Bridge: Douyin', '// @name         拾言 · 抖音工作台连接\n// @version      1.1.0')
    .replace(/\/\/ @match\s+.*douyin\.com\/\*/, '// @match        https://www.douyin.com/*\n// @noframes\n// @downloadURL  none\n// @updateURL    none');
  const begin = src.indexOf('var PAGE_LOAD_TIME', src.indexOf('var BRIDGE_CODE ='));
  const end = src.indexOf("console.log('[Bridge:Douyin] __bridge API ready", begin);
  const api = src.slice(begin, end)
    .replace(/\/\/ 统一 fetch[\s\S]*?function _parseMyUid\(/, 'function _parseMyUid(')
    .replace('window.__bridge = {', 'const api = {')
    .replace(/  myPosts: async function[\s\S]*?  search: async function/, '  search: async function')
    .replace(/  digg: async function[\s\S]*?  _myUidCache: null,/, '  _myUidCache: null,')
    .replace(/  _getMySecUid: async function[\s\S]*?  _getMyUidStrict: async function/, '  _getMyUidStrict: async function')
    .replace(/  createConversation: async function[\s\S]*?  getDetail: async function/, '  getDetail: async function')
    .replace(/console\.warn\([^\n]+/g, '');
  check(begin > 0 && end > begin && header.includes('@version') && api.includes('const api = {') &&
    api.includes('function _parseMyUid(') && !/function bridgeFetchJson|connectDMWS|createConversation:|eval\(/.test(api),
    '脚本格式已变更，请检查源码');
  const config = { server: 'http://' + local + ':' + bridge.port, token: bridge.token };
  return header + '\n(' + connector.toString() + ')(' + JSON.stringify(config) + ',\n' +
    dispatchStudio.toString() + ',\nfunction (bridgeFetchJson) {\n' + api + '\nreturn api;\n});\n';
}
function online(registry) {
  const a = new Map();
  for (const r of registry.list()['douyin.com'] || []) {
    if (r.clientVersion === 4 && r.alive && /^[1-9]\d+$/.test(r.account) && Date.now() - Date.parse(r.lastActivity) < 65000)
      a.set(r.account, { id: r.account, name: r.nickname || '抖音账号' });
  }
  return [...a.values()];
}
const readOnlyMessage = '当前为只读测试模式，禁止发送评论或回复。';
// 在路由器使用同一个已解析请求之前校验，禁止将写请求伪装成读请求。
// 仅用工作台的固定分派器解析参数，绝不执行外部提供的表达式。
function permittedRead(body) {
  if (body?.site !== 'douyin.com' || ![undefined, 'read'].includes(body.opType)) return false;
  if (typeof body.expression !== 'string') return false;
  const id = (value) => typeof value === 'string' && /^\d+$/.test(value);
  const page = (at, n) => Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(n) && n > 0;
  try {
    return dispatchStudio({
      getDetail: id,
      search: (word, at, n) => typeof word === 'string' && page(at, n),
      getComments: (video, at, n) => id(video) && page(at, n),
      replies: (parent, video, at, n) => id(parent) && id(video) && page(at, n),
    }, { expression: body.expression }) === true;
  } catch {
    return false;
  }
}
class StudioRouter extends Router {
  async _parseBody(req, res) {
    const body = await super._parseBody(req, res);
    if (res.headersSent || !body) return body;
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/connect') {
      if (body.clientVersion !== 4) {
        this.outdated = Date.now();
        this._sendJson(res, 409, { ok: false, error: '请更新拾言连接脚本' });
        return null;
      }
      if (this.engine().paused && (!this.probe || this.probe.id !== body.probe)) {
        this._sendJson(res, 409, { ok: false, error: '已暂停' });
        return null;
      }
      if (this.probe && body.probe === this.probe.id) {
        const probe = this.probe;
        res.once('finish', () => {
          if (res.statusCode === 200 && (!probe.account || probe.account === body.account)) probe.resolve(body.account);
        });
      }
    }
    if (path === '/api/call') {
      if (this.engine().paused) {
        this._sendJson(res, 409, { ok: false, error: 'STUDIO_VERIFY' });
        return null;
      }
      if (this.readOnly && !permittedRead(body)) {
        this._sendJson(res, 403, { ok: false, error: readOnlyMessage });
        return null;
      }
    }
    return body;
  }
  freeze() {
    this.probe?.reject(Error('抖音仍需验证，请处理后再试'));
    this._pollQueue.clear();
    for (const p of this._pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error('STUDIO_VERIFY'));
    }
    this._pending.clear();
    for (const waiters of this._pollWaiters.values()) {
      for (const { res, timer } of [...waiters]) {
        clearTimeout(timer);
        if (!res.headersSent) this._sendJson(res, 200, { type: 'idle' });
      }
    }
    this._pollWaiters.clear();
  }
  async verify(p) {
    const engine = this.engine();
    const { account } = engine.validateResume(p);
    check(!this.probe, '正在核对抖音账号');
    let timer;
    try {
      const uid = await new Promise((resolve, reject) => {
        this.probe = { id: secret(), account, resolve, reject };
        timer = setTimeout(() => reject(Error('未能核实原账号。请完成验证、确认已更新脚本并刷新抖音页面。')), 12000);
      });
      return engine.resume(p, uid);
    } finally {
      clearTimeout(timer);
      this.probe = null;
    }
  }
}
function serveBridge(cfg, registry, readOnly, engine) {
  const router = new StudioRouter({ ...cfg.bridge, accounts: cfg.accounts, registry, wsHub: { on() {} } });
  Object.assign(router, { engine, readOnly });
  const server = http.createServer((req, res) => {
    if (req.headers.host !== local + ':' + cfg.bridge.port || !req.url.startsWith('/api/'))
      return res.writeHead(403).end();
    if (req.method !== 'OPTIONS' && req.headers.authorization !== 'Bearer ' + cfg.bridge.token)
      return res.writeHead(401).end();
    if (req.method === 'POST' && req.url === '/api/pause') {
      req.resume();
      if (engine().paused) router.probe?.reject(Error('抖音仍需验证'));
      else engine().pause();
      return router._sendJson(res, 200, { paused: true });
    }
    const action = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && action.pathname === '/api/guard') {
      const cmd = action.searchParams.get('cmd');
      const expired = !!cmd && !router._pending.has(cmd);
      return router._sendJson(res, 200, { paused: !!engine().paused, expired, probe: router.probe?.id || '' });
    }
    if (action.pathname === '/api/poll' && engine().paused)
      return router._sendJson(res, 200, { type: 'idle' });
    if (req.url.startsWith('/api/poll?')) {
      const url = new URL(req.url, 'http://localhost');
      const current = registry.list()['douyin.com'] || [];
      if (
        !current.some(
          (c) => c.id === url.searchParams.get('id') && c.channel === url.searchParams.get('channel'),
        )
      )
        return res.writeHead(409).end();
    }
    router.handle(req, res).catch(() => res.end());
  });
  server.router = router;
  return server;
}
function saveModel(cfg, p, file) {
  const base = String(p.base_url || '')
    .trim()
    .replace(/\/+$/, '');
  const model = String(p.model || '').trim();
  let url;
  try {
    url = new URL(base);
  } catch {
    throw Error('请填写模型接口的完整地址');
  }
  check(
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    '仅支持 HTTPS 或本机 HTTP 地址，不要在网址中填写密钥',
  );
  check(model && model.length < 150, '请填写模型名称');
  const key = p.clear
    ? ''
    : String(p.api_key || '').trim() || (cfg.llm?.base_url === base ? cfg.llm.api_key : '');
  check(p.clear || key, '首次配置或更换地址时，请输入 API 密钥');
  check(!/[\r\n]/.test(key), '请检查 API 密钥格式');
  const next = { ...cfg, llm: { ...cfg.llm, base_url: base, model, api_key: key } };
  atomic(file, next);
  return next;
}
const assets = {
  '/': ['index.html', 'text/html'],
  '/app.css': ['app.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/camp.svg': ['camp.svg', 'image/svg+xml'],
  '/brand.svg': ['brand.svg', 'image/svg+xml'],
  '/guide.html': ['guide.html', 'text/html'],
};
function start({ home = root, port = 19423, bridgePort } = {}) {
  const readOnly = process.env.STUDIO_READ_ONLY === '1';
  const useLocal = process.env.STUDIO_LOCAL_VISION === '1';
  const localReady = useLocal && localVision.available();
  const conf = path.join(home, 'config.json');
  const host = local + ':' + port;
  const reg = new ConnectionRegistry();
  let cfg,
    engine,
    bridge,
    ok = false;
  const slips = new Map();
  const ui = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'",
    );
    const send = (val, type = 'application/json', code = 200) => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
      res.end(typeof val === 'string' ? val : JSON.stringify(val));
    };
    try {
      if (req.headers.host !== host) return send({}, 'application/json', 403);
      const route = req.url;
      if (req.method === 'GET') {
        if (route === '/health') return send({
          studio: 'shiyan', version: '1.1.0', installed: process.argv.includes('--installed'),
          ready: !!engine, readOnly, useLocal,
        });
        if (Object.hasOwn(assets, route)) {
          const [file, type] = assets[route];
          return send(read(path.join(__dirname, 'public', file)), type);
        }
        if (/^\/icon\/[a-z0-9-]+\.svg$/.test(route)) {
          const file = path.join(root, 'node_modules/lucide-static/icons', path.basename(route));
          if (fs.existsSync(file)) return send(read(file), 'image/svg+xml');
        }
        if (slips.get(route) > Date.now()) return send(userScript(cfg.bridge), 'application/javascript');
        return send('没有这个页面', 'text/plain', 404);
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== 'http://' + host ||
        req.headers['x-studio'] !== '1' ||
        req.headers['content-type'] !== 'application/json'
      )
        return send({}, 'application/json', 403);
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        check(raw.length <= 128 * 1024, '请求过大');
      }
      const p = JSON.parse(raw || '{}');
      if (readOnly && (route === '/send' || (route === '/start' && p?.auto))) {
        return send({ error: readOnlyMessage }, 'application/json', 403);
      }
      switch (route) {
        case '/state': {
          const accounts = online(reg);
          return send({
            accounts,
            revision: engine.revision,
            pause: engine.pauseInfo(),
            outdated: Date.now() - (bridge.router.outdated || 0) < 90000,
            localReady: localVision.available(),
            readOnly,
            bridge: ok,
            ffmpeg: hasFfmpeg(),
            model: useLocal
              ? { local: true, model: localVision.model, ready: localReady }
              : { base_url: cfg.llm?.base_url, model: cfg.llm?.model, ready: !!cfg.llm?.api_key },
            jobs: engine.list(),
            active: engine.active?.id || null,
          });
        }
        case '/task':
          const { work, ...job } = engine.find(p.id);
          return send({ ...job, revision: engine.revision });
        case '/remove':
          return send(engine.remove(p));
        case '/abandon':
          engine.abandon(p);
          break;
        case '/resume':
          if (readOnly && engine.pauseInfo()?.publishing)
            return send({ error: readOnlyMessage }, 'application/json', 403);
          return send({ id: await bridge.router.verify(p) });
        case '/start':
          return send({ id: engine.start(p) });
        case '/stop':
          engine.stop(p.id);
          break;
        case '/edit':
          engine.checkRevision(p.revision);
          engine.edit(p.id, p.rid, p.text);
          break;
        case '/send':
          engine.checkRevision(p.revision);
          return send({ id: engine.batch(p) });
        case '/settings':
          check(!useLocal, '本机模型模式不会修改外部接口设置');
          engine.busy();
          cfg = saveModel(cfg, p, conf);
          break;
        case '/shutdown':
          engine.busy();
          res.on('finish', () => {
            ui.close();
            bridge.close();
            bridge.closeAllConnections();
          });
          break;
        case '/script': {
          check(ok, '连接服务未启动，请检查端口 ' + cfg.bridge.port + ' 是否已被占用');
          if (p.copy) return send({ script: userScript(cfg.bridge) });
          for (const [k, t] of slips) if (Date.now() > t) slips.delete(k);
          const uri = '/install/' + secret() + '/douyin.user.js';
          slips.set(uri, Date.now() + 120000);
          return send({ uri });
        }
        default:
          return send({}, 'application/json', 404);
      }
      send({ ok: true });
    } catch (e) {
      send(
        { error: e.code ? '本地读写失败，请检查文件权限' : String(e.message).slice(0, 300) },
        'application/json',
        400,
      );
    }
  });
  ui.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error('工作台端口 ' + port + ' 已占用，请检查是否已打开。');
    else console.error(err.message);
    process.exitCode = 1;
  });
  ui.listen(port, local, () => {
    cfg = settingsFile(conf);
    if (bridgePort) {
      cfg.bridge.port = bridgePort;
      atomic(conf, cfg);
    }
    bridge = serveBridge(cfg, reg, readOnly, () => engine);
    bridge.on('error', () => {
      ok = false;
      console.error('本地桥接端口被占用，演示仍可使用。');
    });
    bridge.listen(cfg.bridge.port, local, () => {
      ok = true;
    });
    engine = new Engine({
      file: path.join(home, 'storage', 'studio-tasks.json'),
      createLive: (opts) => createLive({ ...opts, bridgeConfig: cfg.bridge }),
      generate, rewrite, readOnly,
      onPause: () => bridge.router.freeze(),
      config: () => useLocal
        ? { bridge: cfg.bridge, vision: cfg.vision, localVision: true, llm: { model: localVision.model, ready: localReady } }
        : cfg,
      canUse: (uid) => ok && online(reg).some((a) => a.id === uid),
      hasFfmpeg,
    });
    console.log('拾言 · 抖音互动工作台  http://' + host);
  });
  return {
    ui,
    close() {
      engine?.active?.controller.abort();
      ui.close();
      bridge?.close();
      bridge?.closeAllConnections();
    },
  };
}
if (require.main === module) start();
module.exports = { start, userScript, saveModel, online, dispatchStudio };
