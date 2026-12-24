'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const appearance = require('./appearance.js');
const controls = require('./controls.cjs');
const { base, safeFile } = require('./preferences.cjs');
const { loadInterface, runtimeSignature } = require('./effects.cjs');
const { initialVersion, sessionRelease, committedVersion, helperVersion, validVersion } = require('./release.cjs');
const { latestStable, newer, updateBlocker, installStable, prefetchOnExit } = require('./startup.cjs');
const { toolbarTimeoutMs } = controls;
let installing;

// 仅在本机主动预留私有空文件后采样一次会话。固定字段，不接收消息、路径或任意字符串。
function firstSendLog() {
  // 源码试用只使用试用脚本旁预留的日志，不占用已安装版的采样次数。
  const path = __dirname === base
    ? join(homedir(), 'Library', 'Logs', 'ComposerGlow-first-send.jsonl')
    : join(__dirname, '../../../scripts/ComposerGlow-first-send.log');
  let file;
  function append(row) {
    const fd = fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
    try {
      const stat = fs.fstatSync(fd);
      if (stat.dev !== file.dev || stat.ino !== file.ino || stat.nlink !== 1 ||
          stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size !== file.size) return false;
      file.size += fs.writeSync(fd, JSON.stringify(row) + '\n');
      return true;
    } finally { fs.closeSync(fd); }
  }
  try {
    file = safeFile(path);
    if (!file || file.size || (file.mode & 0o077) || Date.now() - file.mtimeMs > 86400000 ||
        !append({ phase:'ready' })) return;
  } catch { return; }
  const until = Date.now() + 30 * 60000;
  let remaining = 3;
  return {
    get limit() { return Date.now() < until ? remaining : 0; },
    until,
    record(stats) {
      if (!this.limit || !stats || !['expired','stopped','disposed','error','timeout','local',
        'noBubble','noRoute'].includes(stats.reason)) return;
      const row = { reason:stats.reason };
      if (['hidden','lostTarget','complete','deadline'].includes(stats.end)) row.end = stats.end;
      for (const key of ['wait','launch','hit','expires','canvasCost','transferCost','postCost',
        'received','receivedWall','workerJob','warmOk','warmCost','warmLead','painterCost','first','firstWall',
        'firstCost','firstViewCost','firstActive','fired','firstHit','firstExpiry','frames','flightFrames',
        'maxGap','maxGapAt','maxGapDraw','maxGapByTimer','last','ack',
        'timerFrames','rafCallbacks','rafWaitMax','rafPendingMax',
        'mainFrames','mainGap','mainGapAt','impact','retargets','finalHit','stop',
        'maxBubbleRead','trackingFrom','trackingGap','drawsDuringGap','drawGapInWindow',
        'passLead','passScheduled','passRetimed','borderPrimeCost','borderLead','borderScheduled',
        'burstFirst','burstLast','burstFrames','burstGap','burstCostMax','burstGapAt',
        'burstGapDraw','burstGapWait','burstGapResize','burstGapQueue','burstGapScheduled',
        'burstGapByTimer','burstTimerFrames',
        'burstGapStamp','burstGapBeforeDraw','mainDuringBurstGap']) {
        if (Number.isFinite(stats[key])) row[key] = Math.round(stats[key] * 10) / 10;
      }
      remaining--;
      try { if (!append(row)) remaining = 0; } catch { remaining = 0; }
    }
  };
}

// 监听目录才能收到原子替换后的文件事件。只读取已安装的、有可信标记的配置。
function observeInstallation(onChange, onRemoved, onUpdate, client, onReload) {
  const marker = join(base, '.owner');
  function readOwned(path) {
    const info = fs.lstatSync(path);
    if (!info.isFile() || info.uid !== process.getuid() || info.size > 4096) throw new Error('配置异常');
    return fs.readFileSync(path, 'utf8');
  }
  const installed = () => fs.realpathSync(base) === base && fs.statSync(base).uid === process.getuid() &&
    readOwned(marker).trim() === 'local.codex.composer-glow-css';
  let directory, owner;
  try {
    // 一次性手动启动可能没有对应安装，不能凭缺少标记判定卸载。
    if (!installed()) return () => {};
    directory = fs.lstatSync(base);
    owner = fs.lstatSync(marker);
  } catch { return () => {}; }
  const sameFile = (path, original) => {
    const current = fs.lstatSync(path, { throwIfNoEntry: false });
    return current && current.dev === original.dev && current.ino === original.ino;
  };
  let watcher, timeout, downloads, settle, stopped = false, checkUpdate = true;
  function dispose() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timeout);
    clearTimeout(settle);
    downloads?.close();
    watcher?.close();
    fs.unwatchFile(marker, load);
  }
  function load() {
    if (stopped) return;
    try {
      // 旧安装已经消失时，即使同路径后来重装也不能复用旧控制器。
      if (!sameFile(base, directory) || !sameFile(marker, owner)) {
        dispose();
        queueMicrotask(onRemoved);
        return;
      }
      if (!installed()) return;
      try { onReload(); } catch { /* 重载回执不可用时继续处理外观。 */ }
      if (checkUpdate) {
        checkUpdate = false;
        try { onUpdate(); } catch { /* 资源缺失时继续使用原界面，仍处理同批偏好变更。 */ }
      }
      onChange(controls.readAppearance());
    } catch {
      // 偏好文件损坏时保留上次成功应用的样式。
    }
  }
  try {
    watcher = fs.watch(base, { persistent: false }, (_, filename) => {
      if (stopped) return;
      if (!filename || filename === '.ui-ready' || filename === '.plugin-paused') checkUpdate = true;
      else if (!['.glow-reload', '外观.json', '外圈.json', '发射.json', '对话加载.json', '加载时长.json', '.owner'].includes(filename)) return;
      clearTimeout(timeout);
      timeout = setTimeout(load, 80);
    });
    watcher.on('error', load);
  } catch {
    // 即使文件监听不可用，仍尝试读取启动时的偏好。
  }
  // 已经打开的窗口也能提前准备 Codex 下载的新版。只响应版本目录变化，
  // 不轮询市场。插件工具已完成同步时无需额外进程。
  if (__dirname === base) {
    const cache = join(homedir(), '.codex/plugins/cache/glow-local/composer-glow');
    try {
      downloads = fs.watch(cache, { persistent:false }, (event, version) => {
        if (stopped || event !== 'rename' || !validVersion(version)) return;
        if (!fs.existsSync(join(cache, version))) return;
        clearTimeout(settle);
        const timer = setTimeout(async () => {
          // 手动更新会主动同步。保留这次下载通知作为兜底，成功时下方的版本判断会跳过。
          if (installing) await installing.task.catch(() => {});
          try {
            if (stopped || settle !== timer || !sameFile(base, directory) || !sameFile(marker, owner) || !installed()) return;
            const ready = committedVersion();
            if (!ready || ready === version || !fs.existsSync(join(cache, version, 'plugin.json'))) return;
            const script = join(base, 'startup.cjs');
            if (!safeFile(script)) return;
            const child = spawn(process.execPath, [script, client, '--cached'], {
              cwd:base, stdio:'ignore', detached:true
            });
            child.on('error', () => {});
            child.unref();
          } catch { /* 安装或卸载还未结束时保留当前会话。 */ }
        }, 1500);
        settle = timer.unref();
      });
      downloads.on('error', () => downloads.close());
    } catch { /* 沿用插件工具首次加载时的同步。 */ }
  }
  // 整个目录被移除时，macOS 不一定向目录监听器送达最后一个文件的事件。
  fs.watchFile(marker, { persistent: false, interval: 2000 }, load);
  load();
  return dispose;
}

// 常驻启动在客户端创建后交还监听器，之后用回执确认。单次试用仍在终端等待首次结果。
if (process.argv[2] === '--session' && process.send) {
  runSession(process.argv[3]);
} else if (!['ChatGPT', 'Codex'].includes(process.argv[2]) || !hasSessionLockFile()) {
  console.error('请启用「Composer Glow · Codex 流光」插件后从官方图标打开 Codex。');
  process.exitCode = 1;
} else {
  const locked = process.argv[3] === '--locked';
  const worker = spawn(process.execPath, [__filename, '--session', ...process.argv.slice(2)], {
    detached: true,
    // fd 4 保留整个会话的锁。启动交接时，另把安装锁传给读取运行文件的子进程。
    stdio: ['ignore', 'ignore', 'ignore', 'ipc', 8, ...(locked ? [9] : [])]
  });
  if (locked) fs.closeSync(9);
  worker.unref();
  let done = false;
  const deadline = setTimeout(() => report({
    error: '尚未确认流光加载。连接可用时会继续自动重试，请稍后查看流光状态。'
  }), 35000);
  worker.on('message', result => {
    if (done) return;
    // 样式就绪后单独计时，避免启动较慢时提前截断圆环的 30 秒等待。
    if (result.stage === 'styled') return deadline.refresh();
    report(result);
  });
  worker.once('error', () => report({ error: '无法启动本地样式进程。' }));
  worker.once('exit', () => report({ error: '流光会话已退出，请检查客户端是否已完全关闭。' }));
  function report({ error, message }) {
    if (done) return;
    done = true;
    clearTimeout(deadline);
    if (error) process.exitCode = 1;
    console.log(error || message);
    if (worker.connected) worker.disconnect();
  }
}

function hasSessionLockFile() {
  try {
    const lock = fs.fstatSync(8);
    const source = fs.statSync(__filename);
    return lock.dev === source.dev && lock.ino === source.ino;
  } catch {
    return false;
  }
}

// 由已有的会话进程统一查询 macOS。空闲页数忽略了可回收缓存，不能据此停用动效。
function watchMemoryPressure(onChange) {
  let paused = false, normal = 0, stopped = false, timer, query;
  function read(ready, confirming = false) {
    query = execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'],
      { timeout:confirming ? 500 : 1500, maxBuffer:1024 }, (error, output) => {
        query = null;
        if (!stopped) {
          const level = error ? 0 : Number(output);
          const before = paused;
          // 运行中首次 WARN 可能只是一瞬，半秒后复核一次。启动已告警或 CRITICAL 立即暂停。
          if (level === 2 && !paused && !ready && !confirming) {
            timer = setTimeout(read, 500, undefined, true).unref();
            return;
          }
          // 复核失败时按刚才的警告处理，只有明确恢复正常才保留正在播放的特效。
          if (level === 2 || level === 4 || (confirming && level !== 1)) paused = true;
          normal = paused && level === 1 ? normal + 1 : 0;
          if (normal >= 2) paused = false;
          if (!ready && before !== paused) onChange();
          timer = setTimeout(read, 5000).unref();
        }
        ready?.();
      });
  }
  return {
    ready:new Promise(resolve => read(resolve)),
    get paused() { return paused; },
    stop() {
      stopped = true;
      clearTimeout(timer);
      query?.kill();
    }
  };
}

function runSession(name) {
  let reported = false;
  let fallbackReport, reloadDeadline;
  function notify(result) {
    if (reported || !process.connected) return;
    reported = true;
    clearTimeout(fallbackReport);
    process.send(result, () => {});
  }
  if (!['ChatGPT', 'Codex'].includes(name)) return notify({ error: '请从官方图标打开 Codex。' });
  const locked = process.argv[4] === '--locked';
  let signature, active;
  try {
    signature = runtimeSignature();
    active = loadInterface(initialVersion());
  } catch {
    // 还没创建客户端。已接管的普通启动需恢复原应用，不能因资源损坏而丢掉窗口。
    if (locked) {
      const original = spawn('/usr/bin/open', ['-a', '/Applications/' + name + '.app', '--args', '--composer-glow-recovery'],
        { stdio:'ignore' });
      original.on('error', () => {});
    }
    return notify({ error:'无法加载流光运行文件。' });
  } finally {
    if (locked) fs.closeSync(5); // 快照就绪，允许同步和保存偏好。
  }
  let latest = active;
  const executable = '/Applications/' + name + '.app/Contents/MacOS/' + name;
  const app = spawn(executable, ['--remote-debugging-pipe'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']
  });
  app.once('error', () => notify({ error: '无法启动客户端，请检查安装位置。' }));
  const [, , , output, input] = app.stdio;
  if (!output || !input) return;
  const pending = new Map(), attached = new Map(), sessions = new Map();
  const failedTargets = new Set();
  const retries = new Map();
  let nextId = 0, closed = false, introPending = true;
  let subscribed = false, subscribing = false, scanning = false, scanPending = false, sawWindow = false;
  let current = appearance.defaults, removed = false;
  // 旧常驻版会把不认识的发射效果视为整个偏好文件损坏。单次试用时仅在内存里切换新增效果。
  const legacyPreview = !locked && __dirname !== base && newer('1.5.2', helperVersion());
  let previewEffect;
  const flightLog = firstSendLog();
  const styled = 'Codex PID ' + app.pid + ' 已接收流光样式。' +
    (flightLog && __dirname !== base ? '已开启本次首发采样。' : '');

  // 订阅、窗口查询和各个页面独立退避。只重试尚未完成的步骤，不依赖启动器的 IPC。
  function retry(key, run) {
    const previous = retries.get(key);
    if (closed || removed || previous?.timer) return;
    const delay = Math.min(30000, (previous?.delay ?? 250) * 2);
    const task = { delay };
    task.timer = setTimeout(() => {
      task.timer = null;
      if (!closed && !removed && retries.get(key) === task) void run();
    }, delay).unref();
    retries.set(key, task);
  }
  function recovered(key) {
    clearTimeout(retries.get(key)?.timer);
    retries.delete(key);
  }
  function stopRetries() {
    clearTimeout(reloadDeadline);
    failedTargets.clear();
    for (const task of retries.values()) clearTimeout(task.timer);
    retries.clear();
  }
  function retryPage(sid, state) {
    if (sessions.get(sid) === state) retry(state, () => apply(sid));
  }
  function updateInterface() {
    if (closed || removed) return;
    const version = committedVersion();
    if (!version) return;
    if (version !== latest.version) {
      if (runtimeSignature() !== signature) return;
      const candidate = loadInterface(version);
      if (committedVersion() !== version) return;
      if (!introPending) candidate.intro = null;
      latest = candidate;
    }
    for (const [sid, state] of sessions) requestUpgrade(sid, state);
  }
  function requestUpgrade(sid, state) {
    if (closed || removed || !state.controller || (!state.reload && state.ui === latest)) return;
    const objectId = state.controller;
    const retryReload = () => {
      if (state.controller === objectId && state.reload === ticket) retryPage(sid, state);
    };
    void request('Runtime.callFunctionOn', {
      objectId, functionDeclaration:'function (info) { this.requestUpgrade(info); }',
      arguments:[{ value:{ current:state.ui.version, ready:latest.version } }], silent:true
    }, sid).then(result => {
      if (result.exceptionDetails) retryReload();
    }, retryReload);
  }
  function setAppearance(settings, source) {
    if (closed || removed) return;
    if (previewEffect) settings = { ...settings, sendEffect:previewEffect };
    if (!appearance.differs(settings, current)) return;
    // 速度和对话加载设置由控件直接同步，不必为它们逐窗查询页面和生成样式表。
    const changed = appearance.styleDiffers(settings, current);
    current = settings;
    for (const [sid, { controller }] of sessions) {
      if (sid === source || !controller) continue;
      void request('Runtime.callFunctionOn', {
        objectId:controller, functionDeclaration:'function (settings) { this.syncAppearance(settings); }',
        arguments:[{ value:settings }], silent:true
      }, sid).catch(() => {});
    }
    if (!changed) return;
    for (const sid of sessions.keys()) if (sid !== source) void apply(sid);
    // 发起调整的窗口写入正式样式后再撤掉预览，防止短暂跳回旧色。
    if (source) return apply(source);
  }
  // 只接受发给此进程的新请求，旧控件迟到的挂载消息不能确认新请求。
  let sessionStatus;
  let ticket = require('node:crypto').randomUUID();
  function receipt(status, expected = ticket) {
    if (removed || !app.pid || (closed && status !== 'closed')) return;
    try {
      if (expected) {
        const previous = controls.readReload();
        if (previous?.pid !== app.pid || (status !== 'closed' && previous.ticket !== expected)) return;
        if (previous.status === status) return true;
      }
      controls.writeReload(app.pid, ticket, status);
      return true;
    } catch { /* 未安装常驻的单次启动仍能使用样式。 */ }
  }
  // 在已有连接中重发本次会话的样式和控件。已打开的浮层沿用空闲交接逻辑。
  function checkReload() {
    if (closed || removed) return;
    const action = controls.readReload();
    if (!action || action.pid !== app.pid || action.status !== 'request' || action.ticket === ticket) return;
    if (Date.now() - action.time > toolbarTimeoutMs) {
      // 会话休眠时可能错过整次请求。只恢复原编号的真实状态，不替过期请求确认成功。
      if (sessionStatus && sessionStatus !== 'request') receipt(sessionStatus, action.ticket);
      return;
    }
    ticket = action.ticket;
    sessionStatus = 'request';
    reportPressure();
    clearTimeout(reloadDeadline);
    reloadDeadline = setTimeout(() => {
      // 请求方已结束等待。仍按当前请求编号记录真实进度，后台恢复可以继续。
      if (ticket !== action.ticket || sessionStatus !== 'request') return;
      sessionStatus = null;
      syncEntry();
    }, toolbarTimeoutMs).unref();
    for (const [sid, state] of sessions) {
      if (state.controller) {
        state.reload = ticket;
        requestUpgrade(sid, state);
      } else if (state.ready && !state.loading && !state.toolbar) {
        recovered(state);
        state.text = null;
        void apply(sid);
      }
    }
    // 订阅和查询相互独立，即使订阅的回复迟到，也能找回已打开的窗口。
    void subscribeToWindows();
    void findWindows();
  }
  function synchronized(state) {
    return state.text && state.controller && state.paused === memory.paused;
  }
  // 同一客户端的窗口共用回执。最后一个可见入口消失时撤销旧的成功状态。
  function syncEntry() {
    if (closed || removed) return;
    const windows = Array.from(sessions.values());
    const ready = state => state.mountTicket === ticket && state.sheet && synchronized(state);
    const shown = windows.some(state => ready(state) && state.entry === 'mounted');
    const hidden = windows.length && windows.every(state => ready(state) && state.entry === 'hidden');
    const status = shown ? 'mounted' : hidden ? 'hidden' :
      windows.some(state => state.sheet && state.text) ? 'styled' : 'connected';
    // 手动重载时，旧控件不能确认新请求，也不能提前清除 request 标记。
    if (status !== sessionStatus && (sessionStatus !== 'request' || shown || hidden) && receipt(status)) {
      clearTimeout(reloadDeadline);
      sessionStatus = status;
    }
    if (shown) {
      notify({ message: styled + '右上角流光入口已就绪。' });
    } else if (hidden) {
      notify({ message: styled + '窗口已隐藏，待显示后确认右上角入口。' });
    }
  }
  if (receipt('connected', null)) {
    sessionStatus = 'connected';
    if (locked) app.once('spawn', () => notify({ message:'Codex PID ' + app.pid + ' 已启动，正在加载流光。' }));
  }
  function reportPressure() {
    if (removed || !app.pid) return;
    try { controls.writePressure(app.pid, ticket, !closed && memory.paused); }
    catch { /* 暂停标记不可写时仍然停用特效，保留原有加载回执。 */ }
  }
  const memory = watchMemoryPressure(() => {
    reportPressure();
    for (const sid of sessions.keys()) void apply(sid);
  });
  memory.ready.then(() => { if (!closed) reportPressure(); });
  const stopWatching = observeInstallation(setAppearance, deactivate, updateInterface, name, checkReload);

  function close() {
    if (closed) return;
    closed = true;
    memory.stop();
    stopRetries();
    receipt('closed');
    reportPressure();
    stopWatching();
    notify({ error: '样式连接已结束。请确认旧客户端已完全退出，并检查当前版本是否支持调试管道。' });
    for (const reply of pending.values()) reply(null);
    pending.clear();
    sessions.clear();
    attached.clear();
    output.destroy();
    input.destroy();
  }
  app.once('exit', (code, signal) => {
    // 手动下载可能还在收尾。应用确实退出后立即交还会话锁，下一次启动不用等下载超时。
    fs.closeSync(4);
    close();
    // 只有正式接管的主程序正常结束才检查。关闭窗口、管道断开、单次预览均不触发。
    if (locked && code === 0 && !signal && !removed && !installing) {
      void prefetchOnExit(name, active.version).catch(() => { /* 下次启动仍会检查。 */ });
    }
  });
  output.on('error', close);
  input.on('error', close);
  input.once('end', close);

  function request(method, params = {}, sessionId, waitForClick = false) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('closed'));
      const id = ++nextId;
      const timeout = waitForClick ? null : setTimeout(() => {
        pending.delete(id);
        // 超时不会取消客户端已经收到的操作，回收迟到的连接和未交接的控件。
        if (method === 'Target.attachToTarget' || method === 'Runtime.evaluate') {
          const expiry = setTimeout(() => pending.delete(id), 60000).unref();
          pending.set(id, reply => {
            clearTimeout(expiry);
            const result = reply?.result;
            if (result?.sessionId && !sessions.has(result.sessionId)) void detach(result.sessionId);
            if (result?.result?.objectId) void disposeController(sessionId, result.result.objectId);
          });
        }
        reject(new Error('timeout'));
      }, 10000);
      timeout?.unref();
      const receive = reply => {
        clearTimeout(timeout);
        if (!reply || reply.error) reject(new Error('unavailable'));
        else resolve(reply.result);
      };
      receive.waitForClick = waitForClick;
      receive.sessionId = sessionId;
      pending.set(id, receive);
      output.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  // 撤回本会话添加的样式和控件。保留匿名管道，直到客户端自行退出。
  function deactivate() {
    if (closed || removed) return;
    removed = true;
    memory.stop();
    stopWatching();
    stopRetries();
    clearTimeout(fallbackReport);
    notify({ message: '流光已移除，当前 Codex 窗口已保留。' });
    void request('Target.setDiscoverTargets', { discover: false }).catch(() => {});
    for (const [id, receive] of pending) {
      if (!receive.waitForClick) continue;
      pending.delete(id);
      receive(null);
    }
    for (const [sid, state] of sessions) void releasePage(sid, state);
    attached.clear();
  }

  async function releasePage(sid, state) {
    const dispose = removeToolbar(sid, state);
    // 在途的样式写入结束后，再清空本会话创建的样式表。
    await state.writing?.catch(() => {});
    if (state.sheet) {
      await request('CSS.setStyleSheetText', { styleSheetId: state.sheet, text: '' }, sid).catch(() => {});
    }
    await dispose;
    forgetPage(sid, state);
    await detach(sid);
  }

  const isApp = url => typeof url === 'string' && url.startsWith('app://-/');
  function paletteState() {
    try { return { palettes: controls.readPalettes() }; }
    catch (error) { return { paletteError: error.message }; }
  }
  // 联网和安装都立即归还消息通道。只向原来发起操作的窗口回传结果。
  async function versionResult(sid, state, objectId, token, info) {
    if (removed || closed || sessions.get(sid) !== state || state.controller !== objectId) return;
    await request('Runtime.callFunctionOn', {
      objectId, functionDeclaration:'function (token, info, release) { this.versionResult(token, info, release); }',
      arguments:[{ value:token }, { value:info }, { value:sessionRelease(state.ui.version) }], silent:true
    }, sid);
  }
  let checking;
  async function checkVersion(sid, state, objectId, token) {
    state.offer = null;
    checking ??= latestStable().finally(() => { checking = null; });
    let version;
    try { version = await checking; }
    catch (error) {
      return versionResult(sid, state, objectId, token, { error:error.message || '检查失败，请重试' });
    }
    if (removed || closed || sessions.get(sid) !== state || state.controller !== objectId) return;
    const current = state.ui.version;
    const info = { version, message: version === current ? '已是最新版' : '稳定版 v' + version };
    if (newer(version, current)) {
      const blocker = updateBlocker();
      const ready = !blocker && committedVersion();
      if (blocker || !ready) info.message = 'v' + version + ' · ' + (blocker || '请稍后重新检查');
      else if (newer(version, ready)) {
        state.offer = { objectId, version };
        info.canInstall = true;
        info.message = '发现新版 v' + version;
      }
    }
    await versionResult(sid, state, objectId, token, info);
  }
  async function installVersion(sid, state, objectId, token, version) {
    // 一次检查只允许确认一次。不能由窗口指定下载地址或直接安装任意版本。
    const offer = state.offer;
    state.offer = null;
    let info;
    if (!offer || offer.objectId !== objectId || offer.version !== version ||
        (installing && installing.version !== version)) {
      info = { error:'请重新检查版本' };
    } else {
      installing ??= { version, task:installStable(name, version).finally(() => { installing = null; }) };
      try {
        await installing.task;
        info = { version };
      } catch (error) {
        info = { error:error.message || '更新失败，请重试' };
      }
      // 不必等文件监听回调。兼容的窗口收起浮层后交接，其他窗口保留重启提示。
      try { updateInterface(); } catch { /* 保留当前窗口和已安装的版本。 */ }
    }
    await versionResult(sid, state, objectId, token, info);
  }
  // 只接收本机浮层的固定操作，不把文件、命令或调试接口暴露给页面。
  async function toolbarAction(event, sid) {
    if (removed) return { removed: true };
    const state = sessions.get(sid);
    const version = state.ui.version;
    switch (event?.kind) {
      case 'flightStats':
        flightLog?.record(event.stats);
        return {};
      case 'startupVisibility':
        state.entry = event.hidden === true ? 'hidden' : null;
        if (synchronized(state) && !state.reload) recovered(state);
        syncEntry();
        return {};
      case 'visibility':
      case 'mounted': {
        state.entry = event.kind === 'mounted' || event.shown === true ? 'mounted' : null;
        if (synchronized(state) && !state.reload) recovered(state);
        if (state.mountTicket === ticket) syncEntry();
        if (event.kind === 'visibility') return {};
        return { settings: current, release: sessionRelease(version) };
      }
      case 'read':
        return { settings:current, settingsIssue:controls.appearanceState().issue,
          release:sessionRelease(version), ...paletteState() };
      case 'checkVersion':
      case 'installVersion': {
        if (!Number.isSafeInteger(event.token)) throw new Error('版本检查请求无效。');
        const action = event.kind === 'installVersion' ? installVersion : checkVersion;
        void action(sid, state, state.controller, event.token, event.version).catch(() => {});
        return {};
      }
      case 'palette':
        return { result: controls.changePalette(event.action) };
      case 'save': {
        const changeEffect = legacyPreview && event.fields?.includes('sendEffect');
        const temporary = changeEffect && event.settings.sendEffect === 'portal';
        const fields = temporary ? event.fields.filter(key => key !== 'sendEffect') : event.fields;
        const settings = temporary && !fields.length ? current : controls.saveAppearance(event.settings, fields);
        if (changeEffect) previewEffect = temporary ? event.settings.sendEffect : undefined;
        await setAppearance(settings, sid);
        return { settings:current, temporary, settingsIssue:null };
      }
      case 'status': {
        // 详细诊断只留给安装工具，浮层只展示对下次打开的影响。
        const { installed, enabled, running } = await controls.status();
        const status = !installed || !enabled ? '下次打开时不会自动加载' :
          running ? '运行正常' : '自动加载暂不可用';
        return { status, settingsIssue:controls.appearanceState().issue,
          release:sessionRelease(version, installed && enabled && running), ...paletteState() };
      }
      default:
        throw new Error('未知的流光操作。');
    }
  }

  async function removeToolbar(sid, state) {
    const objectId = state.controller;
    if (!objectId) return;
    state.controller = null;
    state.entry = null;
    syncEntry();
    await disposeController(sid, objectId);
  }
  async function disposeController(sid, objectId) {
    await request('Runtime.callFunctionOn', {
      objectId, functionDeclaration: 'function () { this.dispose(); }'
    }, sid).catch(() => {});
    await request('Runtime.releaseObject', { objectId }, sid).catch(() => {});
  }

  // 压力期间撤下正式动效样式，保护仍在等清理回调的图层。工具栏使用自己的样式。
  const quietStyle = ':root{--cg-display:none;--cg-still:none}' +
    '.cg-window-frame,.cg-orbit,.cg-opening,.cg-charge,.cg-flight,.cg-message-pass,canvas.cg-intro{display:none!important}';
  // 同一文档只写一张样式表。写入期间若配色或内存压力变化，继续应用最新选择。
  async function writeStyle(sid, state, key, ui) {
    if (!state.text) await memory.ready;
    while (!closed && !removed && sessions.get(sid) === state && state.loading === key) {
      const paused = memory.paused, settings = current;
      const text = paused ? quietStyle : appearance.stylesheet(ui.css, settings);
      const animated = !paused && settings.mode === 'animated';
      if (state.text !== text) {
        // 写入超时时也要允许恢复原样式，不能把上一次确认的内容当作当前内容。
        state.text = null;
        const sheet = state.sheet;
        if (!sheet) return false;
        state.writing = request('CSS.setStyleSheetText', { styleSheetId:sheet, text }, sid);
        await state.writing;
        if (removed || sessions.get(sid) !== state || state.loading !== key || state.sheet !== sheet) return false;
        state.text = text;
      }
      if (paused !== memory.paused) continue;
      if (state.controller && state.paused !== paused) {
        const objectId = state.controller;
        state.paused = null;
        const result = await request('Runtime.callFunctionOn', {
          objectId, functionDeclaration:'function (paused) { this.setMemoryPressure(paused); }',
          arguments:[{ value:paused }], silent:true
        }, sid);
        if (result.exceptionDetails || objectId !== state.controller) throw new Error('未能同步内存压力');
        state.paused = paused;
      } else if (state.controller && state.animated !== animated) {
        // 外部改设置时，整张样式表的替换不会引发 DOM 变更。仅在动效开关改变时
        // 通知现有窗口，窗口自行读取当下生效的样式，以免较早的回复覆盖浮层预览。
        void request('Runtime.callFunctionOn', {
          objectId:state.controller, functionDeclaration:'function () { this.refreshMotion?.(); }', silent:true
        }, sid).catch(() => {});
      }
      state.animated = animated;
      if (paused === memory.paused && settings === current) return true;
    }
    return false;
  }

  // 沿用原有的 next() 消息循环，旧控件确认空闲后才交接。失败时恢复该窗口的样式。
  async function upgrade(sid, state, key, live) {
    const reload = state.reload;
    const candidate = reload ? state.ui : latest;
    if (!reload && (candidate === state.ui || committedVersion() !== candidate.version)) return;
    if (state.loading) {
      state.upgradePending = true;
      return;
    }
    state.loading = key;
    const objectId = state.controller;
    try {
      if (reload) state.text = null;
      if (!await writeStyle(sid, state, key, candidate) || !live() ||
          (!reload && (candidate !== latest || committedVersion() !== candidate.version))) return;
      const { result, exceptionDetails } = await request('Runtime.callFunctionOn', {
        objectId, functionDeclaration:'function () { return this.replace(' + candidate.factory + '); }',
        silent:true
      }, sid);
      if (exceptionDetails || !result?.objectId) return;
      if (!live()) return void disposeController(sid, result.objectId);
      state.controller = result.objectId;
      state.ui = candidate;
      state.entry = null;
      state.mountTicket = reload || ticket;
      syncEntry();
      if (state.reload === reload) state.reload = null;
      // 后续窗口只直接加载至少成功交接过一次的资源。
      if (latest === candidate) active = candidate;
      void request('Runtime.releaseObject', { objectId }, sid).catch(() => {});
      requestUpgrade(sid, state);
    } finally {
      if (state.loading === key) {
        try { await writeStyle(sid, state, key, state.ui); }
        finally {
          if (state.loading === key) {
            state.loading = null;
            if (!synchronized(state) || state.reload) retryPage(sid, state);
            syncEntry();
          }
        }
      }
    }
  }

  // 每个主文档只挂一个独立的工具栏控件。等待用户点击时没有定时器或轮询。
  function initialToolbar(ui, paused) {
    // 开场只用一次。不要让控件消息循环及以后的版本快照长期持有整段绘制脚本。
    const intro = !paused && introPending && current.mode === 'animated' && ui.intro;
    if (introPending) {
      introPending = false;
      ui.intro = active.intro = latest.intro = null;
    }
    if (paused) return ui.factory + '(undefined, undefined, true)';
    return ui.factory + (intro ? '(undefined, ' + intro + ')' : '()');
  }
  async function attachToolbar(sid, state, frameId, key) {
    if (closed || removed || sessions.get(sid) !== state || state.toolbar === key) return;
    state.toolbar = key;
    const live = () => !closed && !removed && sessions.get(sid) === state && state.frame === key && state.toolbar === key;
    try {
      const world = await request('Page.createIsolatedWorld', { frameId, worldName: 'ComposerGlowControls' }, sid);
      if (!live()) return;
      const paused = memory.paused;
      const { result, exceptionDetails } = await request('Runtime.evaluate', {
        contextId: world.executionContextId,
        expression: initialToolbar(state.ui, paused),
        silent: true
      }, sid);
      if (exceptionDetails || !result?.objectId) throw new Error('浮层未初始化');
      if (!live()) return void disposeController(sid, result.objectId);
      state.controller = result.objectId;
      state.paused = paused;
      if (paused !== memory.paused) void apply(sid);
      state.mountTicket = ticket;
      state.reload = null;
      requestUpgrade(sid, state);
      const initialReply = () => ({ settings:current, flightSamples:flightLog?.limit, flightUntil:flightLog?.until });
      let reply = initialReply();
      const receive = 'function (reply) { return this.next(reply); }';
      let handler = receive;
      while (live()) {
        const next = await request('Runtime.callFunctionOn', {
          objectId:state.controller, functionDeclaration:handler,
          arguments: [{ value: reply }], returnByValue: true, awaitPromise: true, silent: true
        }, sid, true);
        if (!live()) return;
        if (next.exceptionDetails || !next.result?.value) throw new Error('浮层连接中断');
        const event = next.result.value;
        // 首次读取时随设置一起交付本窗口版本的控件，复用消息通道，不额外往返。
        handler = event.kind === 'read' && event.init === true ? state.ui.openPanel : receive;
        if (event.kind === 'upgrade') {
          await upgrade(sid, state, key, live).catch(() => {});
          reply = { ...initialReply(), release:sessionRelease(state.ui.version) };
          continue;
        }
        try { reply = await toolbarAction(event, sid); }
        catch (error) {
          reply = { error: event.kind === 'status' ? '刷新失败，请重试' : error.message || '操作未完成。' };
          if (event.kind === 'save') reply.settingsIssue = controls.appearanceState().issue;
        }
      }
    } catch {
      // 导航会销毁原来的隔离环境。控件不可用时仍保留输入框样式。
      if (!live()) return;
      await removeToolbar(sid, state);
      if (!live()) return;
      state.toolbar = null;
      retryPage(sid, state);
    }
  }

  async function apply(sid) {
    const state = sessions.get(sid);
    if (closed || removed || !state?.ready) return;
    try {
      const { frameTree } = await request('Page.getFrameTree', {}, sid);
      const { id, loaderId, url } = frameTree.frame;
      if (removed || sessions.get(sid) !== state) return;
      if (!isApp(url)) {
        if (!state.frame) retryPage(sid, state);
        return;
      }
      const key = id + '/' + loaderId;
      if (state.loading === key) return;
      state.loading = key;
      try {
        // 只有换页才重置控件。样式表单独失效时保留已挂载的圆环和当前编辑。
        if (state.frame !== key) {
          recovered(state);
          state.frame = key;
          state.ui = active;
          state.sheet = null;
          state.text = null;
          state.controller = null;
          state.toolbar = null;
          state.entry = null;
          syncEntry();
        }
        if (!state.sheet) {
          const { styleSheetId } = await request('CSS.createStyleSheet', { frameId: id, force: true }, sid);
          if (removed || state.loading !== key || sessions.get(sid) !== state) return;
          state.sheet = styleSheetId;
        }
        // writeStyle 会复用相同样式，仍要检查上次失败的工具栏是否需要补挂。
        if (!await writeStyle(sid, state, key, state.ui)) return;
        if (removed || sessions.get(sid) !== state || state.loading !== key) return;
        if (state.entry && synchronized(state) && !state.reload) recovered(state);
        syncEntry();
        if (!frameTree.frame.parentId) void attachToolbar(sid, state, id, key);
        // 标题栏略晚于页面加载。入口迟到或当前页面没有标题栏时，仅确认已收到样式。
        if (process.connected && !reported && !fallbackReport) {
          process.send({ stage:'styled' }, () => {});
          fallbackReport = setTimeout(() => notify({ message: styled + '启动时未确认右上角入口。' }), toolbarTimeoutMs);
        }
      } finally {
        if (state.loading === key) {
          state.loading = null;
          if (!state.text || (state.controller && !synchronized(state))) {
            // 即使圆环还在，写入失败时也不能沿用上次的加载成功回执。
            syncEntry();
            retryPage(sid, state);
          } else if (state.upgradePending || state.reload) {
            state.upgradePending = false;
            requestUpgrade(sid, state);
          }
        }
      }
    } catch {
      retryPage(sid, state);
    }
  }

  function detach(sid) {
    return request('Target.detachFromTarget', { sessionId:sid }).catch(() => {});
  }
  function forgetPage(sid, state) {
    if (!state || sessions.get(sid) !== state) return;
    sessions.delete(sid);
    if (attached.get(state.targetId) === state) attached.delete(state.targetId);
    recovered(state);
    // next() 是长等待。页面断开后不会再有可用的控件回复。
    for (const [id, receive] of pending) {
      if (receive.sessionId !== sid) continue;
      pending.delete(id);
      receive(null);
    }
    syncEntry();
  }
  const isWindow = target => target.type === 'page' && isApp(target.url);
  async function connect(target) {
    const { targetId } = target;
    if (closed || removed || !isWindow(target) || attached.has(targetId)) return;
    const state = { targetId, ready:false };
    attached.set(targetId, state);
    const live = () => !closed && !removed && attached.get(targetId) === state;
    let sid;
    try {
      const result = await request('Target.attachToTarget', { targetId, flatten: true });
      sid = result.sessionId;
      if (!live()) return void detach(sid);
      sessions.set(sid, state);
      for (const method of ['Page.enable', 'DOM.enable', 'CSS.enable']) {
        await request(method, {}, sid);
        if (!live()) return;
      }
      state.ready = sawWindow = true;
      void apply(sid);
    } catch {
      if (!live()) return;
      // 主动解绑也会触发窗口信息变化，失败的窗口交给退避查询，避免立刻反复连接。
      failedTargets.add(targetId);
      if (sid) {
        forgetPage(sid, state);
        void detach(sid);
      } else attached.delete(targetId);
      retryScan();
    }
  }

  function dispatch(message) {
    const { id, method, params, sessionId } = message;
    if (id) {
      const reply = pending.get(id);
      pending.delete(id);
      if (reply) reply(message);
    } else if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      if (!failedTargets.has(params.targetInfo.targetId)) void connect(params.targetInfo);
    } else if (method === 'Page.loadEventFired' ||
        (method === 'Page.frameNavigated' && !params.frame.parentId && isApp(params.frame.url))) {
      void apply(sessionId);
    } else if (method === 'CSS.styleSheetRemoved') {
      const state = sessions.get(sessionId);
      if (state?.sheet && state.sheet === params.styleSheetId) {
        state.sheet = state.text = null;
        syncEntry();
        retryPage(sessionId, state);
      }
    } else if (method === 'Target.detachedFromTarget') {
      const old = sessions.get(params.sessionId);
      if (!old) return;
      forgetPage(params.sessionId, old);
      retryScan();
    } else if (method === 'Target.targetDestroyed') {
      failedTargets.delete(params.targetId);
      attached.delete(params.targetId);
      for (const [sid, state] of sessions) {
        if (state.targetId === params.targetId) forgetPage(sid, state);
      }
    }
  }

  input.setEncoding('utf8');
  let buffer = '';
  input.on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const item = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (item) {
        try { dispatch(JSON.parse(item)); } catch {
          notify({ error: '无法解析客户端返回的样式连接消息。' });
        }
      }
    }
  });
  // 查询已打开的页面不依赖订阅成功。收到通知和查询结果时，connect 按窗口去重。
  function retryScan() {
    // 查询期间其他窗口也可能断开，不能用旧快照取消新请求。
    if (scanning) scanPending = true;
    else retry('scan', findWindows);
  }
  async function findWindows() {
    if (closed || removed) return;
    if (scanning) return retryScan();
    scanning = true;
    scanPending = false;
    try {
      const { targetInfos } = await request('Target.getTargets', { filter:[{ type:'page' }] });
      const windows = targetInfos.filter(isWindow);
      failedTargets.clear();
      await Promise.all(windows.map(connect));
      // 首个窗口就绪后，用户关闭所有窗口时只等下一次窗口事件。
      if (!scanPending && subscribed && sawWindow && windows.every(target => attached.get(target.targetId)?.ready))
        return recovered('scan');
    } catch { /* 客户端还未就绪，继续通过现有管道查询。 */ }
    finally { scanning = false; }
    retry('scan', findWindows);
  }
  async function subscribeToWindows() {
    if (closed || removed || subscribing) return;
    subscribing = true;
    try {
      await request('Target.setDiscoverTargets', { discover:true, filter:[{ type:'page' }] });
      subscribed = true;
      recovered('subscribe');
    } catch {
      subscribed = false;
      retry('subscribe', subscribeToWindows);
      retryScan();
    } finally { subscribing = false; }
  }
  void subscribeToWindows();
  void findWindows();
}
