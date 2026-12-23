'use strict';

const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const {
  readAppearance, saveAppearance: persist, readPalettes, changePalette: persistPalette,
  ControlError, busyError, base, inspectInstallation, safeFile
} = require('./preferences.cjs');

const execute = promisify(execFile);
const toolbarTimeoutMs = 30_000;
const pressureMessage = '内存紧张，特效已暂停。内存压力稳定后会自动恢复。';
let managing = false;

// 查询状态时单独说明外观读取问题，不将内存中的保底配色当作用户已保存的设置。
function appearanceState() {
  try { return { settings:readAppearance(), issue:null }; }
  catch (error) {
    const canReset = error.statusCode === 422;
    const message = error.message + (canReset ? '点「恢复默认」可重置全部外观，保留收藏的配色。' : '');
    return { settings:null, issue:{ message, canReset } };
  }
}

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
// 最后一行是 watch.js 当次查询结果。只用匹配当前 PID 的回执判断样式加载。
function windowStatus(details) {
  const current = details.split('\n').at(-1);
  if (current.includes('Codex 已退出')) return '未打开';
  if (current.includes('正在启动')) return '启动中';
  if (!current.startsWith('当前 Codex PID ')) return '无法确认';
  if (current.includes('本次未加载流光管道') || current.includes('其他启动方式')) return '未加载';
  return '待确认';
}

function recoveryFor(state) {
  if (state.memoryPaused) return pressureMessage;
  if (state.windowStatus === '已加载') return;
  if (state.windowStatus === '启动中') return '请等 Codex 启动完成后再查看。';
  if (state.session === 'hidden') return '已写入流光样式，请显示 Codex 窗口后再查看右上角圆环。';
  if (state.session === 'styled') return '已写入流光样式，正在等待右上角圆环显示。请切到对话页查看。';
  if (state.session === 'closed') return '流光连接已结束，请保存工作，按 ⌘Q 完全退出 Codex，再从官方图标打开。';
  if (state.canReload) return '请向 @Composer Glow 发送「重新加载」。';
  if (!state.installed || !state.enabled || !state.running)
    return '请向 @Composer Glow 发送「恢复自动加载」。';
  if (state.windowStatus === '未打开') return '请从官方图标打开 Codex。';
  if (state.windowStatus === '未加载')
    return '请先保存工作，按 ⌘Q 完全退出 Codex，再从官方图标打开。';
  return '请稍后向 @Composer Glow 发送「查看流光状态」。';
}

// 固定文件仅传递当前客户端 PID、一次性请求编号和结果。没有连接时不启动或退出客户端。
const reloadPath = join(base, '.glow-reload');
const pressurePath = join(base, '.glow-pressure');
function readReload() {
  const stat = inspectInstallation(true, reloadPath);
  if (!stat || stat.size > 128) return;
  const raw = fs.readFileSync(reloadPath, { encoding:'utf8', flag:fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
  const parts = /^(\d+) ([0-9a-f-]{36}) (request|mounted|hidden|styled|connected|closed)$/.exec(raw);
  if (parts) return { pid:Number(parts[1]), ticket:parts[2], status:parts[3], time:stat.mtimeMs };
}

function writeReceipt(path, value) {
  inspectInstallation(true, path);
  const temp = join(base, '.reload-' + randomUUID());
  fs.writeFileSync(temp, value, { flag:'wx', mode:0o600 });
  try { fs.renameSync(temp, path); }
  finally { fs.rmSync(temp, { force:true }); }
}

function writeReload(pid, ticket, status) {
  writeReceipt(reloadPath, pid + ' ' + ticket + ' ' + status);
}

// 旧版监听器只认识原有加载回执。暂停标记单独保存，进程和请求编号都匹配时才采信。
function writePressure(pid, ticket, paused) {
  const reply = readReload();
  if (!reply || reply.pid !== pid || reply.ticket !== ticket) return;
  if (paused) writeReceipt(pressurePath, pid + ' ' + ticket);
  else if (inspectInstallation(true, pressurePath)) fs.unlinkSync(pressurePath);
}

function memoryPaused(reply) {
  if (!reply || reply.status === 'closed') return false;
  try {
    const stat = inspectInstallation(true, pressurePath);
    if (!stat || stat.size > 128) return false;
    return fs.readFileSync(pressurePath, { encoding:'utf8', flag:fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW })
      === reply.pid + ' ' + reply.ticket;
  } catch { return false; }
}

async function reloadGlow() {
  const state = await runCommand(statusCommand);
  if (!state.canReload) {
    const message = state.windowStatus === '未加载' ? '流光未加载。' : '暂时无法重新加载流光。';
    throw new ControlError(message + recoveryFor(state));
  }
  const previous = readReload();
  if (!previous || previous.pid !== state.clientPID || previous.status === 'closed')
    throw new ControlError('未能重新加载流光，请重试。');
  if (previous.status === 'request' && Date.now() - previous.time < toolbarTimeoutMs)
    throw new ControlError('正在重新加载流光，请稍后查看。');
  const ticket = randomUUID();
  writeReload(state.clientPID, ticket, 'request');
  const deadline = Date.now() + toolbarTimeoutMs;
  while (Date.now() < deadline) {
    await delay(Math.min(200, deadline - Date.now()));
    const reply = readReload();
    if (!reply || reply.ticket !== ticket || reply.pid !== state.clientPID || reply.status === 'closed')
      throw new ControlError('流光重新加载中断，请向 @Composer Glow 发送「查看流光状态」。');
    if (reply.status === 'mounted' || reply.status === 'hidden') {
      const paused = memoryPaused(reply);
      const message = reply.status === 'mounted' ? '流光已重新加载。' : '已写入流光样式，窗口显示后再确认右上角圆环。';
      return { message:message + (paused ? pressureMessage : ''), memoryPaused:paused };
    }
  }
  throw new ControlError('暂未确认右上角圆环可见。请切到新对话页，再向 @Composer Glow 发送「查看流光状态」。');
}

function readStatus(output) {
  const [header, ...lines] = output.split(/\r?\n/);
  try {
    const { installed, enabled, running, managed } = JSON.parse(header);
    if ([installed, enabled, running].every(value => typeof value === 'boolean')) {
      const details = lines.join('\n').trim();
      const clientPID = Number(details.split('\n').at(-1).match(/^当前 Codex PID (\d+)，.*已使用匿名管道。$/)?.[1]) || 0;
      let session, paused = false;
      if (installed && clientPID) {
        try {
          const reply = readReload();
          if (reply?.pid === clientPID) {
            session = reply.status;
            paused = memoryPaused(reply);
          }
        } catch { /* 无法读取回执时仍报告后台状态。 */ }
      }
      return { installed, enabled, running, managed:managed === true, details, clientPID, session, memoryPaused:paused,
        canReload:!!session && session !== 'closed',
        windowStatus: session === 'closed' ? '未加载' : session === 'mounted' ? '已加载' : installed ? windowStatus(details) : '未安装' };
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

const status = () => runCommand(statusCommand);
const enableForPlugin = () => runCommand(['resident.zsh', 'plugin-enable']);
const pauseForPlugin = () => runCommand(['resident.zsh', 'plugin-pause']);
const syncForPlugin = () => runCommand(['resident.zsh', 'plugin-sync']);
module.exports = { toolbarTimeoutMs, readReload, writeReload, writePressure, appearanceState, readAppearance, saveAppearance, readPalettes, changePalette, status, recoveryFor, reloadGlow, enableForPlugin, pauseForPlugin, syncForPlugin };
