'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const appearance = require('./appearance.js');
const controls = require('./controls.cjs');
const mountToolbar = require('./toolbar.js');
const mountPanel = require('./panel.js');
const { loadStylesheet } = require('./effects.cjs');
const { sessionRelease } = require('./release.cjs');

// 监听目录才能收到原子替换后的文件事件。只读取已安装的、有可信标记的配置。
function observeAppearance(onChange, onRemoved) {
  const base = join(homedir(), 'Library/Application Support/ComposerGlowCSS');
  const marker = join(base, '.owner');
  const file = join(base, '外观.json');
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
  let watcher, timeout, stopped = false;
  function dispose() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timeout);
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
      onChange(appearance.readPreferences(JSON.parse(readOwned(file))));
    } catch {
      // 未保存时保留默认外观。遇到缺失或损坏的偏好，保留上次成功应用的样式。
    }
  }
  try {
    watcher = fs.watch(base, { persistent: false }, (_, filename) => {
      if (stopped || (filename && filename !== '外观.json' && filename !== '.owner')) return;
      clearTimeout(timeout);
      timeout = setTimeout(load, 80);
    });
    watcher.on('error', load);
  } catch {
    // 即使文件监听不可用，仍尝试读取启动时的偏好。
  }
  // 整个目录被移除时，macOS 不一定向目录监听器送达最后一个文件的事件。
  fs.watchFile(marker, { persistent: false, interval: 2000 }, load);
  load();
  return dispose;
}

// 启动器只报告第一次加载的结果。连接进程独立于管理面板，随客户端退出。
if (process.argv[2] === '--session' && process.send) {
  runSession(process.argv[3]);
} else if (!['ChatGPT', 'Codex'].includes(process.argv[2]) || !hasSessionLockFile()) {
  console.error('请启用「输入框流光」插件后从官方图标打开 Codex。');
  process.exitCode = 1;
} else {
  const worker = spawn(process.execPath, [__filename, '--session', process.argv[2]], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc', 8] // 保留 launch.zsh 取得的会话锁
  });
  worker.unref();
  let done = false;
  const deadline = setTimeout(() => report({
    error: '等待 35 秒后仍未收到样式确认。请检查输入框，或向「输入框流光」发送「查看流光状态」。'
  }), 35000);
  worker.once('message', report);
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

function runSession(name) {
  let reported = false;
  let fallbackReport;
  function notify(result) {
    if (reported || !process.connected) return;
    reported = true;
    clearTimeout(fallbackReport);
    process.send(result, () => {});
  }
  if (!['ChatGPT', 'Codex'].includes(name)) return notify({ error: '请从官方图标打开 Codex。' });
  const release = sessionRelease();
  const original = loadStylesheet();
  const readAsset = file => fs.readFileSync(join(__dirname, file), 'utf8');
  const toolbarCss = ['toolbar.css', 'palettes.css', 'curve.css'].map(readAsset).join('\n');
  // 保留此会话启动时的组件快照，避免更新时混用两个版本的浮层代码。
  const toolbarSource = [
    '(() => {', readAsset('appearance.js'), readAsset('flow.js'), readAsset('palettes.js'), readAsset('curve.js'),
    'return (' + mountToolbar.toString() + ')(GlowAppearance, ' +
      JSON.stringify(toolbarCss) + ', (' + mountPanel.toString() + '));',
    '})()'
  ].join('\n');
  const executable = '/Applications/' + name + '.app/Contents/MacOS/' + name;
  const app = spawn(executable, ['--remote-debugging-pipe'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe']
  });
  const styled = 'Codex PID ' + app.pid + ' 已接收流光样式。';
  app.once('error', () => notify({ error: '无法启动客户端，请检查安装位置。' }));
  const [, , , output, input] = app.stdio;
  if (!output || !input) return;
  const pending = new Map(), attached = new Set(), sessions = new Map();
  let nextId = 0, closed = false;
  let stylesheet = original, current = appearance.defaults, removed = false;
  function setAppearance(settings, source) {
    if (closed || removed) return;
    // 只在保存的速度发生变化时通知其他窗口，不为曲线重写整张样式表。
    if (!appearance.sameSpeed(settings.speed, current.speed)) {
      for (const [sid, { controller }] of sessions) {
        if (sid === source || !controller) continue;
        void request('Runtime.callFunctionOn', {
          objectId:controller, functionDeclaration:'function (speed) { this.setSpeed(speed); }',
          arguments:[{ value:settings.speed }], silent:true
        }, sid).catch(() => {});
      }
    }
    current = settings;
    const next = appearance.stylesheet(original, settings);
    if (next === stylesheet) return;
    stylesheet = next;
    for (const sid of sessions.keys()) if (sid !== source) void apply(sid);
    // 发起调整的窗口写入正式样式后再撤掉预览，防止短暂跳回旧色。
    if (source) return apply(source);
  }
  // 插件卸载清理最后移除安装标记，所有已连接窗口随之撤回样式和按钮。
  const stopWatching = observeAppearance(setAppearance, deactivate);

  function close() {
    if (closed) return;
    closed = true;
    stopWatching();
    notify({ error: '样式连接已结束。请确认旧客户端已完全退出，并检查当前版本是否支持调试管道。' });
    for (const reply of pending.values()) reply(null);
    pending.clear();
    sessions.clear();
    attached.clear();
    output.destroy();
    input.destroy();
  }
  app.once('exit', close);
  output.on('error', close);
  input.on('error', close);
  input.once('end', close);

  function request(method, params = {}, sessionId, waitForClick = false) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('closed'));
      const id = ++nextId;
      const timeout = waitForClick ? null : setTimeout(() => {
        pending.delete(id);
        reject(new Error('timeout'));
      }, 10000);
      timeout?.unref();
      const receive = reply => {
        clearTimeout(timeout);
        if (!reply || reply.error) reject(new Error('unavailable'));
        else resolve(reply.result);
      };
      receive.waitForClick = waitForClick;
      pending.set(id, receive);
      output.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  // 撤回本会话添加的样式和控件。保留匿名管道，直到客户端自行退出。
  function deactivate() {
    if (closed || removed) return;
    removed = true;
    stopWatching();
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
    sessions.delete(sid);
    await request('Target.detachFromTarget', { sessionId: sid }).catch(() => {});
  }

  const isApp = url => typeof url === 'string' && url.startsWith('app://-/');
  function paletteState() {
    try { return { palettes: controls.readPalettes() }; }
    catch (error) { return { paletteError: error.message }; }
  }
  // 只接收本机浮层的固定操作，不把文件、命令或调试接口暴露给页面。
  async function toolbarAction(event, sid) {
    if (removed) return { removed: true };
    switch (event?.kind) {
      case 'mounted':
        notify({ message: styled + '右上角流光入口已就绪。' });
        return { settings: current, release: release() };
      case 'read':
        return { settings: current, release: release(), ...paletteState() };
      case 'palette':
        return { result: controls.changePalette(event.action) };
      case 'save': {
        const settings = controls.saveAppearance(event.settings, event.fields);
        await setAppearance(settings, sid);
        return { settings:current };
      }
      case 'status': {
        // 详细诊断只留给安装工具，浮层只展示对下次打开的影响。
        const { installed, enabled, running } = await controls.manage(null);
        const status = !installed || !enabled ? '下次打开时不会自动加载' :
          running ? '运行正常' : '自动加载暂不可用';
        return { status, release: release(installed && enabled && running), ...paletteState() };
      }
      default:
        throw new Error('未知的流光操作。');
    }
  }

  async function removeToolbar(sid, state) {
    const objectId = state.controller;
    if (!objectId) return;
    state.controller = null;
    await request('Runtime.callFunctionOn', {
      objectId, functionDeclaration: 'function () { this.dispose(); }'
    }, sid).catch(() => {});
    await request('Runtime.releaseObject', { objectId }, sid).catch(() => {});
  }

  // 每个主文档只挂一个独立的工具栏控件。等待用户点击时没有定时器或轮询。
  async function attachToolbar(sid, state, frameId, key) {
    if (removed || state.toolbar === key) return;
    state.toolbar = key;
    const live = () => !closed && !removed && sessions.get(sid) === state && state.frame === key && state.toolbar === key;
    try {
      const world = await request('Page.createIsolatedWorld', { frameId, worldName: 'ComposerGlowControls' }, sid);
      if (!live()) return;
      const { result, exceptionDetails } = await request('Runtime.evaluate', {
        contextId: world.executionContextId,
        expression: toolbarSource,
        silent: true
      }, sid);
      if (!live() || exceptionDetails || !result?.objectId) throw new Error('浮层未初始化');
      const objectId = result.objectId;
      state.controller = objectId;
      let reply = { speed:current.speed };
      while (live()) {
        const next = await request('Runtime.callFunctionOn', {
          objectId, functionDeclaration: 'function (reply) { return this.next(reply); }',
          arguments: [{ value: reply }], returnByValue: true, awaitPromise: true, silent: true
        }, sid, true);
        if (!live()) return;
        if (next.exceptionDetails || !next.result?.value) throw new Error('浮层连接中断');
        try { reply = await toolbarAction(next.result.value, sid); }
        catch (error) {
          reply = { error: next.result.value.kind === 'status' ? '刷新失败，请重试' : error.message || '操作未完成。' };
        }
      }
    } catch {
      // 导航会销毁原来的隔离环境。控件不可用时仍保留输入框样式。
      if (!live()) return;
      await removeToolbar(sid, state);
      if (!live()) return;
      state.toolbar = null;
      if ((state.retries = (state.retries || 0) + 1) <= 2) {
        setTimeout(() => {
          if (sessions.get(sid) === state && state.frame === key) void attachToolbar(sid, state, frameId, key);
        }, 900).unref();
      }
    }
  }

  async function apply(sid, attempt = 0) {
    const state = sessions.get(sid);
    if (removed || !state?.ready) return;
    try {
      const { frameTree } = await request('Page.getFrameTree', {}, sid);
      const { id, loaderId, url } = frameTree.frame;
      if (removed || !isApp(url) || !sessions.has(sid)) return;
      const key = id + '/' + loaderId;
      if (state.loading === key || (state.frame === key && state.text === stylesheet)) return;
      state.loading = key;
      try {
        // 同一文档只建一张样式表。快速连续保存时，串行写入最后一次选择。
        if (state.frame !== key) {
          const { styleSheetId } = await request('CSS.createStyleSheet', { frameId: id, force: true }, sid);
          if (removed || state.loading !== key || !sessions.has(sid)) return;
          state.frame = key;
          state.sheet = styleSheetId;
          state.text = null;
          state.retries = 0;
          state.controller = null;
        }
        while (state.text !== stylesheet) {
          const text = stylesheet;
          state.writing = request('CSS.setStyleSheetText', { styleSheetId: state.sheet, text }, sid);
          await state.writing;
          if (removed || state.loading !== key || !sessions.has(sid)) return;
          state.text = text;
        }
        if (!frameTree.frame.parentId) void attachToolbar(sid, state, id, key);
        // 标题栏略晚于页面加载。入口迟到或当前页面没有标题栏时，仅确认已收到样式。
        if (!reported && !fallbackReport) {
          fallbackReport = setTimeout(() => notify({ message: styled + '启动时未确认右上角入口。' }), 4500);
        }
      } finally {
        if (state.loading === key) state.loading = null;
      }
    } catch {
      // 导航可能让当前样式表失效。稍后重试，下一次加载也会独立触发。
      if (!removed && sessions.has(sid) && attempt < 2) {
        setTimeout(() => apply(sid, attempt + 1), 500 * (attempt + 1)).unref();
      }
    }
  }

  async function connect({ type, url, targetId }) {
    if (removed || type !== 'page' || !isApp(url) || attached.has(targetId)) return;
    attached.add(targetId);
    let sid;
    try {
      const result = await request('Target.attachToTarget', { targetId, flatten: true });
      sid = result.sessionId;
      if (removed) {
        await request('Target.detachFromTarget', { sessionId: sid }).catch(() => {});
        return;
      }
      const state = { targetId, ready: false };
      sessions.set(sid, state);
      for (const method of ['Page.enable', 'DOM.enable', 'CSS.enable']) {
        await request(method, {}, sid);
        if (removed) return;
      }
      state.ready = true;
      void apply(sid);
    } catch {
      if (sid) {
        sessions.delete(sid);
        await request('Target.detachFromTarget', { sessionId: sid }).catch(() => {});
      }
      attached.delete(targetId);
    }
  }

  function dispatch(message) {
    const { id, method, params, sessionId } = message;
    if (id) {
      const reply = pending.get(id);
      pending.delete(id);
      if (reply) reply(message);
    } else if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      void connect(params.targetInfo);
    } else if (method === 'Page.loadEventFired') {
      void apply(sessionId);
    } else if (method === 'Target.detachedFromTarget') {
      const old = sessions.get(params.sessionId);
      if (old) attached.delete(old.targetId);
      sessions.delete(params.sessionId);
    } else if (method === 'Target.targetDestroyed') {
      attached.delete(params.targetId);
      for (const [sid, state] of sessions) {
        if (state.targetId === params.targetId) sessions.delete(sid);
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
  request('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] })
    .catch(() => notify({ error: '当前客户端未确认窗口发现请求，请检查版本兼容性。' }));
}
