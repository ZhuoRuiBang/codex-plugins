'use strict';

const { join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const {
  readAppearance, saveAppearance: persist, readPalettes, changePalette: persistPalette,
  ControlError, busyError, base, inspectInstallation, safeFile
} = require('./preferences.cjs');

const execute = promisify(execFile);
let managing = false;

function saveAppearance(raw, fields) {
  if (managing) throw new ControlError(busyError);
  return persist(raw, fields);
}

function changePalette(action) {
  if (managing) throw new ControlError(busyError);
  return persistPalette(action);
}

// 请求只能选定已知动作，不能向脚本提供文件名、额外参数或标准输入。
const statusCommand = ['resident.zsh', 'panel-status'];
const actions = new Map([
  ['enable', ['resident.zsh', 'plugin-enable']],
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
  throw new ControlError('无法识别流光状态，请检查插件文件是否完整。', 500);
}

async function runCommand(command) {
  if (managing) throw new ControlError(busyError);
  const [name, option] = command;
  const script = join(__dirname, name);
  managing = true;
  try {
    // 已安装的会话可能在卸载后继续存活，不执行同路径中新出现的无标记脚本。
    if (__dirname === base) inspectInstallation(true);
    if (!safeFile(script)) throw new ControlError('流光管理脚本缺失，请检查插件文件。');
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
    throw new ControlError(reason || '无法运行管理脚本，请检查插件文件和权限。');
  } finally {
    managing = false;
  }
}

const manage = body => runCommand(selectedCommand(body));
const enableForPlugin = () => manage({ action: 'enable' });
const syncForPlugin = () => runCommand(['resident.zsh', 'plugin-sync']);
module.exports = { readAppearance, saveAppearance, readPalettes, changePalette, manage, enableForPlugin, syncForPlugin };
