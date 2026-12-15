'use strict';

const fs = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { defaults, validate, readPreferences, UnsupportedPreferences } = require('./appearance.js');

const uid = process.getuid();
if (!uid || process.geteuid() !== uid) throw new Error('请使用当前 Mac 的登录用户运行。');
const base = join(homedir(), 'Library', 'Application Support', 'ComposerGlowCSS');
const marker = join(base, '.owner');
const prefs = join(base, '外观.json');
const busyError = '流光管理操作尚未结束，请稍后再试。';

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
    if (file.size > 4096) throw new ControlError('外观设置文件过大，原设置已保留。');
    const contents = fs.readFileSync(prefs, 'utf8');
    try {
      return readPreferences(JSON.parse(contents));
    } catch (error) {
      if (error instanceof UnsupportedPreferences) throw new ControlError(error.message);
      throw new ControlError('外观设置已损坏。', 422);
    }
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
      const previous = inspectInstallation(true);
      // 即使是全量提交，也要先在锁内确认磁盘格式，避免旧窗口覆盖新版偏好。
      let latest;
      try {
        latest = { ...readAppearance() };
      } catch (error) {
        const reset = new Set(fields).size === Object.keys(defaults).length &&
          Object.keys(defaults).every(key => value[key] === defaults[key]);
        if (error.statusCode !== 422 || !reset) throw error;
        latest = { ...defaults };
      }
      // 浮层打开期间，其他窗口或对话可能改过配色。只合并用户动过的项。
      for (const key of fields) latest[key] = value[key];
      value = validate(latest);
      const temp = join(base, '.appearance-' + randomBytes(12).toString('hex'));
      const fd = fs.openSync(temp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(value) + '\n');
        const current = inspectInstallation(true);
        if (previous?.ino !== current?.ino || previous?.dev !== current?.dev ||
            previous?.mtimeMs !== current?.mtimeMs) {
          throw new ControlError('配色已在其他位置更改，请刷新后重试。');
        }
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

module.exports = {
  readAppearance, saveAppearance, ControlError, busyError, base, inspectInstallation, safeFile
};
