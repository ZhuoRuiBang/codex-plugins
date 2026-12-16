'use strict';

// 分清三个版本：市场已安装的插件、完成切换的本机辅助程序、当前窗口加载的代码。
// 市场更新由 Codex 负责。读取版本不连接网络，也不从缓存目录猜测最新版本。
const fs = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

const runtime = join(homedir(), 'Library/Application Support/ComposerGlowCSS');
const binding = join(runtime, '.plugin-owner');

// 只允许默认配置目录中对应版本的插件管理本机设置和辅助程序。
function isInstalledPlugin(version) {
  const codexHome = join(homedir(), '.codex');
  return process.platform === 'darwin' &&
    (!process.env.CODEX_HOME || process.env.CODEX_HOME === codexHome) &&
    __dirname === join(codexHome, 'plugins/cache/glow-local/composer-glow', version, '资源');
}

function helperVersion() {
  try {
    const file = fs.lstatSync(binding);
    if (!file.isFile() || file.uid !== process.getuid() || file.size > 128 || (file.mode & 0o022)) return null;
    const match = /^composer-glow@glow-local (\d+\.\d+\.\d+)$/.exec(fs.readFileSync(binding, 'utf8').trim());
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function watcherAlive() {
  try {
    const path = join(runtime, 'ready.pid');
    const file = fs.lstatSync(path);
    if (!file.isFile() || file.uid !== process.getuid() || file.size > 16) return false;
    const pid = Number(fs.readFileSync(path, 'utf8').trim());
    if (!Number.isSafeInteger(pid) || pid <= 1) return false;
    process.kill(pid, 0); // 仅检查进程是否存在，不发送信号。
    return true;
  } catch {
    return false;
  }
}

function initialVersion() {
  return __dirname === runtime ? helperVersion() : require('../plugin.json').version;
}

// 以每个窗口已挂载的版本为准。只在新监听器已就绪且未暂停时提示重启。
function sessionRelease(current, running) {
  const version = helperVersion();
  const ready = version && current && version !== current &&
    !fs.existsSync(join(runtime, '.plugin-paused')) && (running ?? watcherAlive());
  return { current, ready: ready ? version : null };
}

// 源码预览不跟随常驻更新。安装器成功提交的版本须与当前辅助程序一致。
function committedVersion() {
  if (__dirname !== runtime || fs.existsSync(join(runtime, '.plugin-paused'))) return null;
  const file = join(runtime, '.ui-ready');
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.uid !== process.getuid() || info.size > 128 || (info.mode & 0o022)) return null;
  const version = fs.readFileSync(file, { encoding:'utf8', flag:fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }).trim();
  return version === helperVersion() && watcherAlive() ? version : null;
}

module.exports = { isInstalledPlugin, helperVersion, initialVersion, sessionRelease, committedVersion };
