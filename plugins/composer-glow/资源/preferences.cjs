'use strict';

const fs = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { defaults, ranges, validate, validatePalettes, readPreferences, resolveSendEffect, UnsupportedPreferences } = require('./appearance.js');

const uid = process.getuid();
if (!uid || process.geteuid() !== uid) throw new Error('请使用当前 Mac 的登录用户运行。');
const base = join(homedir(), 'Library', 'Application Support', 'ComposerGlowCSS');
const marker = join(base, '.owner');
const prefs = join(base, '外观.json');
// 新增设置分别保存，旧版仍能读取外观.json 的六项和对话加载.json 的效果名。
const frameFile = join(base, '外圈.json');
const sendFile = join(base, '发射.json');
const loadingFile = join(base, '对话加载.json');
const loadingTimeFile = join(base, '加载时长.json');
const paletteFile = join(base, '自定义配色.json');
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

function inspectInstallation(required, path = prefs) {
  const stat = fs.lstatSync(base, { throwIfNoEntry: false });
  if (!stat && !required) return;
  if (!stat || !stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022) || fs.realpathSync(base) !== base) {
    throw new ControlError('流光尚未安装或安装目录异常。');
  }
  const owner = safeFile(marker);
  const file = safeFile(path);
  // 卸载可能会留下含有用户其他文件的目录。只读操作回到默认外观。
  if (!owner && !file && !required) return;
  if (!owner || owner.size > 128 ||
      fs.readFileSync(marker, 'utf8').replace(/\n$/, '') !== 'local.codex.composer-glow-css') {
    throw new ControlError('无法确认流光安装来源。');
  }
  return file;
}

function readSettingsFile(path, label, limit, fallback, parse) {
  try {
    const file = inspectInstallation(false, path);
    if (!file) return fallback;
    if (file.size > limit) throw new ControlError(label + '文件过大，已保留原文件。');
    const contents = fs.readFileSync(path, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(contents);
      return parse(JSON.parse(text));
    } catch (error) {
      if (error instanceof UnsupportedPreferences) throw new ControlError(error.message);
      throw new ControlError(label + '文件损坏或格式不受支持，已保留原文件。', 422);
    }
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('无法读取' + label + '，请检查安装目录和文件权限。');
  }
}

// 独立于外观.json，旧窗口、恢复默认和切换配色都不会覆盖已保存的双色组合。
function readPalettes() {
  return readSettingsFile(paletteFile, '自定义配色', 16384, [], validatePalettes);
}

function readAppearance() {
  const settings = readSettingsFile(prefs, '外观设置', 4096, defaults, readPreferences);
  const frameWidth = readSettingsFile(frameFile, '外圈粗细', 128, defaults.frameWidth, value => {
    // 只兼容旧版允许的两档较粗描边，保存新设置时仍严格校验范围。
    if (value === 2.5 || value === 3) return ranges.frameWidth.max;
    return validate({ ...settings, frameWidth:value }).frameWidth;
  });
  // 兼容已移除的发射效果，用户主动切换之前保留原文件。
  const sendEffect = readSettingsFile(sendFile, '发射效果', 128, defaults.sendEffect,
    value => validate({ ...settings, sendEffect:resolveSendEffect(value) }).sendEffect);
  const loadingEffect = readSettingsFile(loadingFile, '对话加载效果', 128, defaults.loadingEffect,
    value => validate({ ...settings, loadingEffect:value }).loadingEffect);
  const loadingMinSeconds = readSettingsFile(loadingTimeFile, '加载时长', 128, defaults.loadingMinSeconds,
    value => validate({ ...settings, loadingMinSeconds:value }).loadingMinSeconds);
  return { ...settings, frameWidth, sendEffect, loadingEffect, loadingMinSeconds };
}

// 与 resident.zsh 使用一致的锁顺序。插件和辅助程序共用 .owner 锁。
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

function writeSettingsFile(path, previous, value) {
  const temp = join(base, '.appearance-' + randomBytes(12).toString('hex'));
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value) + '\n');
    const current = inspectInstallation(true, path);
    if (previous?.ino !== current?.ino || previous?.dev !== current?.dev ||
        previous?.mtimeMs !== current?.mtimeMs) {
      throw new ControlError('流光设置已在其他位置更改，请刷新后重试。');
    }
    fs.renameSync(temp, path);
  } finally {
    fs.closeSync(fd);
    fs.rmSync(temp, { force: true });
  }
}

function withPreferencesLock(path, operation) {
  try {
    inspectInstallation(true, path);
    return withLock(join(__dirname, 'resident.zsh'), () => withLock(marker, operation));
  } catch (error) {
    if (error instanceof ControlError) throw error;
    throw new ControlError('无法保存，请检查流光安装目录和文件权限。');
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
  return withPreferencesLock(prefs, () => {
    const previous = inspectInstallation(true, prefs);
    const previousFrame = inspectInstallation(true, frameFile);
    const previousSend = inspectInstallation(true, sendFile);
    const previousLoading = inspectInstallation(true, loadingFile);
    const previousLoadingTime = inspectInstallation(true, loadingTimeFile);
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
    const result = validate(latest);
    const { frameWidth, sendEffect, loadingEffect, loadingMinSeconds, ...original } = result;
    if (fields.some(key => Object.hasOwn(original, key))) writeSettingsFile(prefs, previous, original);
    if (fields.includes('frameWidth')) writeSettingsFile(frameFile, previousFrame, frameWidth);
    if (fields.includes('sendEffect')) writeSettingsFile(sendFile, previousSend, sendEffect);
    if (fields.includes('loadingEffect')) writeSettingsFile(loadingFile, previousLoading, loadingEffect);
    if (fields.includes('loadingMinSeconds')) writeSettingsFile(loadingTimeFile, previousLoadingTime, loadingMinSeconds);
    return result;
  });
}

function changePalette(action) {
  if (!action || typeof action !== 'object' || Array.isArray(action) ||
      Object.keys(action).length !== 2 || !Object.hasOwn(action, 'type') ||
      !Object.hasOwn(action, 'palette') || !['add', 'remove'].includes(action.type)) {
    throw new ControlError('自定义配色操作无效。', 400);
  }
  return withPreferencesLock(paletteFile, () => {
    const previous = inspectInstallation(true, paletteFile);
    const latest = readPalettes();
    let target, next;
    try {
      if (action.type === 'add') next = validatePalettes([...latest, action.palette]);
      else [target] = validatePalettes([action.palette]);
    } catch (error) {
      throw new ControlError(error.message, 400);
    }
    if (action.type === 'remove') {
      // 不能按旧窗口里的序号或名称删除，其他窗口可能已用同名保存了不同的颜色。
      const index = latest.findIndex(({ name, first, second }) =>
        name === target.name && first === target.first && second === target.second);
      if (index < 0) throw new ControlError('该配色已更改或删除，请刷新后重试。');
      latest.splice(index, 1);
      next = latest;
    }
    writeSettingsFile(paletteFile, previous, next);
    return next;
  });
}

module.exports = {
  readAppearance, saveAppearance, readPalettes, changePalette,
  ControlError, busyError, base, inspectInstallation, safeFile
};
