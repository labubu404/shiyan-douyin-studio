'use strict';
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const base = 'http://127.0.0.1:19423';

// The workspace uses the browser in which its local connector was installed.
// Do not create a separate profile or change the system browser association.
async function openWorkbench() {
  if (process.argv.includes('--no-open')) return;
  const ego = process.env.ProgramFiles &&
    path.join(process.env.ProgramFiles, 'Citro Labs', 'ego lite', 'Application', 'ego.exe');
  const normal = path.join(process.env.SystemRoot, 'System32', 'rundll32.exe');
  const open = (exe, args) => new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: path.dirname(exe), windowsHide: false, stdio: 'ignore', detached: true,
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  console.log('工作台地址 ' + base);
  if (!process.argv.includes('--installed') && ego && existsSync(ego)) {
    try {
      await open(ego, [base + '/']);
      return;
    } catch {
      console.warn('无法打开 Ego Lite，将尝试默认浏览器。');
    }
  }
  await open(normal, ['url.dll,FileProtocolHandler', base + '/']);
}

async function online() {
  try {
    const r = await fetch(base + '/health', { signal: AbortSignal.timeout(1500), redirect: 'error' });
    const state = await r.json();
    return state.studio === 'shiyan' && state.ready === true ? state : null;
  } catch {
    return false;
  }
}
async function launch() {
  if (!(await online())) {
    const { ui } = require('./server').start();
    await require('node:events').once(ui, 'listening');
    console.log('请保持本窗口开启。可在工作台左下角关闭服务，或在此按 Ctrl+C 退出。');
  }
  const status = await online();
  if (!status) throw Error('无法启动拾言，请检查本机端口 19423。');
  if (process.argv.includes('--installed') !== !!status.installed ||
      (process.env.STUDIO_READ_ONLY === '1') !== status.readOnly ||
      (process.env.STUDIO_LOCAL_VISION === '1') !== status.useLocal) {
    await openWorkbench();
    throw Error('已有其他模式在运行。请打开 http://127.0.0.1:19423 在左下角关闭服务，再启动所需模式。');
  }
  if (status.readOnly) console.log('仅草稿模式，已禁用发布评论和回复。');
  await openWorkbench().catch(() => console.error('请在浏览器打开 ' + base));
}
launch().catch((err) => {
  console.error(err.code === 'EADDRINUSE' ? '本机端口 19423 已被其他应用占用。' : err.message);
  process.exitCode = 1;
});
