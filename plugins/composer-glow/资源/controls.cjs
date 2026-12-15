'use strict';

const fs = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { execFile, spawnSync } = require('node:child_process');
const { promisify } = require('node:util');
const { defaults, validate } = require('./appearance.js');

const execute = promisify(execFile);
const uid = process.getuid();
if (!uid || process.geteuid() !== uid) throw new Error('请使用当前 Mac 的登录用户运行。');
const base = join(homedir(), 'Library', 'Application Support', 'ComposerGlowCSS');
const marker = join(base, '.owner');
const prefs = join(base, '外观.json');
const busyError = '流光管理操作尚未结束，请稍后再试。';
let managing = false;

class ControlError extends Error {
  constructor(message, statusCode = 409) {
    super(message);
    this.statusCode = statusCode;
  }
}

function safeFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 || (stat.mode & 0o022))) {
    throw new ControlError('文件归属或权限异常。');
  }
  return stat;
}

function inspectInstallation(required) {
  const stat = fs.lstatSync(base, { throwIfNoEntry: false });
  if (!stat && !required) return;
  if (!stat || !stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022) || fs.realpathSync(base) !== base) {
    throw new ControlError('流光尚未安装或安装目录异常。');
  }
  const owner = safeFile(marker);
  const file = safeFile(prefs);
  // 卸载可能会留下含有用户其他文件的目录。只读操作回到默认外观。
  if (!owner && !file && !required) return;
  if (!owner || owner.size > 128 ||
      fs.readFileSync(marker, 'utf8').replace(/\n$/, '') !== 'local.codex.composer-glow-css') {
    throw new ControlError('无法确认流光安装来源。');
  }
  return file;
}

function readAppearance() {
  try {
    const file = inspectInstallation(false);
    if (!file) return defaults;
    if (file.size > 4096) throw new ControlError('外观设置文件过大，请恢复默认后重新保存。');
    return validate(JSON.parse(fs.readFileSync(prefs, 'utf8')));
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('无法读取外观，请检查安装目录和外观设置文件。');
  }
}

// 与 resident.zsh 使用一致的锁顺序。安装包和已安装的副本共用 .owner 锁。
function withLock(path, operation) {
  const stat = safeFile(path);
  if (!stat) throw new ControlError('流光安装文件缺失，无法保存。');
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const result = spawnSync('/usr/bin/lockf', ['-s', '-t', '0', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', fd], timeout: 3000
    });
    if (result.status !== 0) throw new ControlError(busyError);
    const locked = fs.fstatSync(fd);
    const current = safeFile(path);
    if (!current || current.ino !== locked.ino || current.dev !== locked.dev ||
        stat.ino !== locked.ino || stat.dev !== locked.dev) {
      throw new ControlError('安装文件已更换，请刷新后重试。');
    }
    return operation();
  } finally {
    fs.closeSync(fd);
  }
}

function saveAppearance(raw, fields = Object.keys(defaults)) {
  if (managing) throw new ControlError(busyError);
  let value;
  try { value = validate(raw); }
  catch { throw new ControlError('请检查颜色和动画参数后重试。', 400); }
  if (!Array.isArray(fields) || !fields.length || fields.length > Object.keys(value).length ||
      fields.some(key => typeof key !== 'string' || !Object.hasOwn(value, key))) {
    throw new ControlError('流光设置项无效。', 400);
  }
  try {
    inspectInstallation(true);
    return withLock(join(__dirname, 'resident.zsh'), () => withLock(marker, () => {
      inspectInstallation(true);
      // 浮层打开期间，其他窗口或对话可能改过配色。持锁后只合并用户动过的项。
      if (new Set(fields).size < Object.keys(value).length) {
        const latest = { ...readAppearance() };
        for (const key of fields) latest[key] = value[key];
        value = validate(latest);
      }
      const temp = join(base, '.appearance-' + randomBytes(12).toString('hex'));
      const fd = fs.openSync(temp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(value) + '\n');
        inspectInstallation(true);
        fs.renameSync(temp, prefs);
      } finally {
        fs.closeSync(fd);
        fs.rmSync(temp, { force: true });
      }
      return value;
    }));
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('无法保存，请检查流光安装目录和文件权限。');
  }
}

// 请求只能选定已知动作，不能向脚本提供文件名、额外参数或标准输入。
const statusCommand = ['resident.zsh', 'panel-status'];
const actions = new Map([
  ['enable', ['resident.zsh', 'enable']],
  ['disable', ['resident.zsh', 'disable']],
  ['start', ['launch.zsh', '--once']]
]);

function selectedCommand(body) {
  if (body === null) return statusCommand;
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(body, 'action')) {
    throw new ControlError('不支持的流光操作。', 400);
  }
  const action = body.action;
  if (!actions.has(action) || Object.keys(body).length !== 1) {
    throw new ControlError('流光操作参数无效。', 400);
  }
  return actions.get(action);
}

function readStatus(output) {
  const [header, ...lines] = output.split(/\r?\n/);
  try {
    const { installed, enabled, running, managed } = JSON.parse(header);
    if ([installed, enabled, running].every(value => typeof value === 'boolean')) {
      return { installed, enabled, running, managed:managed === true, details: lines.join('\n').trim() };
    }
  } catch { /* 状态格式错误时不推测常驻状态。 */ }
  throw new ControlError('无法识别流光状态，请检查安装包是否完整。', 500);
}

async function runCommand(command) {
  if (managing) throw new ControlError(busyError);
  const [name, option] = command;
  const script = join(__dirname, name);
  managing = true;
  try {
    // 已安装的会话可能在卸载后继续存活，不执行同路径中新出现的无标记脚本。
    if (__dirname === base) inspectInstallation(true);
    if (!safeFile(script)) throw new ControlError('流光管理脚本缺失，请检查安装包。');
    const pending = execute('/bin/zsh', ['-f', script, option], {
      cwd: __dirname, shell: false, encoding: 'utf8',
      maxBuffer: 32768, timeout: command === statusCommand ? 10000 : 50000
    });
    pending.child.stdin?.end();
    const { stdout } = await pending;
    return command === statusCommand ? readStatus(stdout) : { message: stdout.trim() };
  } catch (error) {
    if (error instanceof ControlError) throw error;
    if (error.killed || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new ControlError('操作超时或输出过长，请刷新状态确认结果。', 504);
    }
    const reason = error.stderr?.trim() || error.stdout?.trim();
    throw new ControlError(reason || '无法运行管理脚本，请检查流光安装包和文件权限。');
  } finally {
    managing = false;
  }
}

const manage = body => runCommand(selectedCommand(body));
const enableForPlugin = () => runCommand(['resident.zsh', 'plugin-enable']);
module.exports = { readAppearance, saveAppearance, manage, enableForPlugin };
