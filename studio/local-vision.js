'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

const host = '127.0.0.1';
const model = 'Qwen3-VL-2B-Instruct';
const directory = path.resolve(__dirname, '../storage/local-vision');
const executable = 'bin/llama-server.exe';
const weights = 'Qwen3VL-2B-Instruct-Q4_K_M.gguf';
const projector = 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf';
function available() {
  return [executable, weights, projector].every((name) =>
    fs.statSync(path.join(directory, name), { throwIfNoEntry: false })?.isFile(),
  );
}

async function unusedPort() {
  const tmp = net.createServer();
  await once(tmp.listen(0, host), 'listening');
  const port = tmp.address().port;
  await new Promise((resolve) => tmp.close(resolve));
  return port;
}

// 仅在启动器明确指定本机模型时调用。进程密钥不进入命令行、配置文件或任务记录。
async function withLocalModel(signal, complete) {
  signal.throwIfAborted();
  if (!available()) throw new Error('缺少本机模型文件');
  const port = await unusedPort();
  const base = 'http://' + host + ':' + port;
  const key = randomBytes(32).toString('hex');
  const env = { LLAMA_API_KEY: key };
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LOCALAPPDATA', 'USERPROFILE', 'APPDATA'])
    if (process.env[name]) env[name] = process.env[name];
  const child = spawn(path.join(directory, executable), [
    '--host', host, '--port', String(port), '--offline', '--no-webui', '--no-slots',
    '-m', weights, '--mmproj', projector, '--alias', model, '--ctx-size', '4096',
    '--parallel', '1', '--image-max-tokens', '384', '--no-warmup',
  ], { cwd: directory, env, windowsHide: true, stdio: 'ignore' });
  let failed = false;
  child.once('error', () => { failed = true; });
  const stop = () => {
    if (child.pid && child.exitCode === null && !child.killed) child.kill();
  };
  process.once('exit', stop);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !failed && child.exitCode === null) {
      signal.throwIfAborted();
      const response = await fetch(base + '/health', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
        redirect: 'error',
      }).catch(() => null);
      if (response?.ok && (await response.json()).status === 'ok') {
        return await complete({ model, base_url: base + '/v1', api_key: key });
      }
      await response?.body?.cancel();
      await wait(250, null, { signal });
    }
    throw new Error('本机模型启动失败');
  } finally {
    signal.removeEventListener('abort', stop);
    process.off('exit', stop);
    stop();
  }
}

module.exports = { model, available, withLocalModel };
