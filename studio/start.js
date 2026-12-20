'use strict';
// Explicit, cross-platform source checkout defaults. Installed builds use launch.js.
const flags = process.argv.slice(2);
if (flags.some((value) => !['--publish', '--external'].includes(value))) {
  console.error('支持的参数为 --publish 和 --external');
  process.exit(1);
}
process.env.STUDIO_READ_ONLY = flags.includes('--publish') ? '0' : '1';
process.env.STUDIO_LOCAL_VISION = flags.includes('--external') ? '0' : '1';
console.log(process.env.STUDIO_READ_ONLY === '1' ? '仅草稿模式' : '允许发布，发送前请核对账号和文案');
require('./server').start();
