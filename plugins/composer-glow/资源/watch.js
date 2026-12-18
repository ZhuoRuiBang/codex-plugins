// 启动、退出和唤醒通知只用于提前结束等待，仍按实际进程核对客户端。
ObjC.import('AppKit');
const bundle = 'com.openai.codex';
const home = ObjC.unwrap($.NSHomeDirectory());
const base = home + '/Library/Application Support/ComposerGlowCSS';
const starter = base + '/launch.zsh';
const loop = $.NSRunLoop.currentRunLoop;
const workspace = $.NSWorkspace.sharedWorkspace;
const paths = {
  '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT': 'ChatGPT',
  '/Applications/Codex.app/Contents/MacOS/Codex': 'Codex'
};

function clients() {
  // 同标识还可能有其他辅助进程。只计算两个已知安装位置的主程序。
  const matches = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle);
  const result = [];
  for (let i = 0; i < matches.count; i++) {
    const app = matches.objectAtIndex(i);
    if (app.processIdentifier > 1 && paths[ObjC.unwrap(app.executableURL.path)]) result.push(app);
  }
  return result;
}

function command(path, args) {
  const task = $.NSTask.alloc.init;
  const pipe = $.NSPipe.pipe;
  task.launchPath = path;
  task.arguments = args;
  task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
  task.standardOutput = pipe;
  task.standardError = pipe;
  task.launch;
  const data = pipe.fileHandleForReading.readDataToEndOfFile;
  task.waitUntilExit;
  const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
  return { ok: task.terminationStatus === 0, text: (text || '').trim() };
}

function write(name, value) {
  if (!$(String(value) + '\n').writeToFileAtomicallyEncodingError(
    base + '/' + name, true, $.NSUTF8StringEncoding, null
  )) throw new Error('无法更新常驻状态。');
}
const history = [];
function report(message) {
  history.push(new Date().toLocaleString('zh-CN') + ' · ' + message);
  if (history.length > 6) history.shift();
  write('状态.txt', history.join('\n'));
}

// 只查询目标进程。启动参数只用于排除手动启动、调试和传入文件的会话，不写入日志。
function inspect(app, uid) {
  const pid = app.processIdentifier;
  if (pid < 2 || ObjC.unwrap(app.bundleIdentifier) !== bundle) return null;
  const path = ObjC.unwrap(app.executableURL.path);
  const name = paths[path];
  if (!name) return null;
  // etime 直接来自系统进程表，不依赖可为空的 launchDate，也不受系统日期变化影响。
  const ps = command('/bin/ps', ['-ww', '-p', String(pid), '-o', 'uid=,ppid=,etime=,command=']);
  const fields = ps.ok && ps.text.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
  if (!fields || fields[1] !== uid || fields[4].split(' ')[0] !== path) return null;
  const args = fields[4].slice(path.length).trim();
  return {
    pid, name,
    age: fields[3],
    // etime 的秒数为两位，只允许启动后的前 30 秒。
    recent: /^(?:0+-)?(?:0+:)?0+:(?:[0-2]\d|30)$/.test(fields[3]),
    pipe: /(?:^|\s)--remote-debugging-pipe(?:\s|$)/.test(args),
    plain: fields[2] === '1' && /^(?:(?:-psn_[0-9_]+|-ApplePersistenceIgnoreState (?:YES|NO))\s*)*$/.test(args)
  };
}

function describe(uid) {
  const list = clients();
  if (!list.length) return 'Codex 已退出，等待下次打开。';
  if (list.length !== 1) return '检测到 ' + list.length + ' 个 Codex 实例，保留当前会话。';
  const info = inspect(list[0], uid);
  if (!info) return '无法核实客户端，保留当前会话。';
  if (list[0].isFinishedLaunching === false && info.recent)
    return '当前 Codex PID ' + info.pid + '，正在启动，请稍后再查看。';
  return '当前 Codex PID ' + info.pid + '，已运行 ' + info.age +
    (info.pipe ? '，已使用匿名管道。' : info.plain ? '，官方普通启动，本次未加载流光管道。' : '，其他启动方式，跳过自动接管。');
}

const shutdowns = $.NSMutableArray.alloc.init;
const leaving = () => shutdowns.count > 0;
let retries = [];
let styledPID = 0;

// 只对由插件接管的副本生效。正常运行时只检查本插件的清单，不启动 CLI。
const files = $.NSFileManager.defaultManager;
const pluginRoot = home + '/.codex/plugins/cache/glow-local/composer-glow/';
let manifest = '', missingSince = 0, retryAfter = 0, cleanup;
function readBinding() {
  if (!files.fileExistsAtPath(base + '/.plugin-owner')) return;
  const binding = command('/bin/cat', [base + '/.plugin-owner']);
  const match = binding.ok && binding.text.match(/^composer-glow@glow-local (\d+\.\d+\.\d+)$/);
  if (!match) throw new Error('无法识别流光插件。');
  manifest = pluginRoot + match[1] + '/plugin.json';
}

function pluginMissing() {
  if (!manifest || files.fileExistsAtPath(manifest)) {
    missingSince = 0;
    return false;
  }
  const now = Date.now();
  if (!missingSince) missingSince = now;
  if (now < retryAfter || leaving()) return true;
  retryAfter = now + 2000;
  // 换版时先找新的版本目录。配置、归属和缓存仍由卸载程序在持锁后复核。
  if (files.fileExistsAtPath(pluginRoot)) {
    const entries = files.contentsOfDirectoryAtPathError(pluginRoot, null);
    if (entries) {
      for (let i = 0; i < entries.count; i++) {
        const version = ObjC.unwrap(entries.objectAtIndex(i));
        const candidate = pluginRoot + version + '/plugin.json';
        if (/^\d+\.\d+\.\d+$/.test(version) && files.fileExistsAtPath(candidate)) {
          manifest = candidate;
          missingSince = 0;
          return false;
        }
      }
    }
  }
  if (now - missingSince < 12000 || (cleanup && cleanup.isRunning)) return true;
  retryAfter = now + 30000;
  // 卸载程序需要停止本监听器。独立启动，避免相互等待。
  cleanup = $.NSTask.alloc.init;
  cleanup.launchPath = '/bin/zsh';
  cleanup.arguments = ['-f', base + '/resident.zsh', 'plugin-cleanup'];
  cleanup.currentDirectoryPath = home;
  cleanup.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
  cleanup.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
  cleanup.standardError = $.NSFileHandle.fileHandleWithNullDevice;
  cleanup.launch;
  return true;
}

function pause(seconds) {
  loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(seconds));
}

function clientWaiter() {
  // 与关机监听一样由系统收取通知，避免在启动、退出处理期间重入 opened。
  const changes = $.NSMutableArray.alloc.init;
  const center = workspace.notificationCenter;
  let listening = false;
  try {
    if (Number(changes.count) !== 0) throw new Error('无法读取通知计数。');
    for (const name of [$.NSWorkspaceDidLaunchApplicationNotification, $.NSWorkspaceDidTerminateApplicationNotification,
      $.NSWorkspaceDidWakeNotification]) {
      center.addObserverSelectorNameObject(changes, 'addObject:', name, null);
    }
    listening = true;
  } catch {
    center.removeObserver(changes);
  }
  return (seen, settling) => {
    if (!listening) {
      pause(seen && !settling ? 1 : 0.4);
      return 'fallback';
    }
    try {
      // 保留短于接管时限的兜底，避免无通知的启动、快速重开或休眠恢复时漏检。
      const until = $.NSDate.dateWithTimeIntervalSinceNow(settling ? .4 : seen ? 2 : 1);
      // JXA 可能把 NSUInteger 桥接为对象，显式比较数值，避免把空队列当成通知。
      while ((settling || Number(changes.count) === 0) && until.timeIntervalSinceNow > 0) {
        if (!loop.runModeBeforeDate($.NSDefaultRunLoopMode, until)) {
          // 没有可处理的事件源时也不能空转。
          $.NSThread.sleepForTimeInterval(Math.max(0, until.timeIntervalSinceNow));
          break;
        }
      }
      if (settling) return 'settling';
      if (Number(changes.count) > 0) {
        // 一次启动可能带来多条通知，合并后只核对一次，并给系统留出更新进程表的时间。
        pause(0.08);
        return 'notification';
      }
      return 'timeout';
    } catch {
      // 通知或运行循环不可用时恢复原来的检查频率。
      center.removeObserver(changes);
      listening = false;
      pause(0.4);
      return 'fallback';
    } finally {
      changes.removeAllObjects;
    }
  };
}

const paused = () => manifest && files.fileExistsAtPath(base + '/.plugin-paused');

// 限时只读观察。只共享等待和查询，不调用接管、重开、卸载或常驻状态写入。
function observeClients(seconds) {
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 300)
    throw new Error('观察时长应为 5 到 300 秒的整数。');
  const emit = line => $.NSFileHandle.fileHandleWithStandardOutput.writeData(
    $(line + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
  const info = $.NSProcessInfo.processInfo;
  const wait = clientWaiter();
  const counts = { notification:0, timeout:0, fallback:0, settling:0 };
  const ids = () => clients().map(app => app.processIdentifier).sort().join(',');
  let previous = ids(), changes = 0;
  // 与常驻版一样核对安装标记。缺失时仍然只读，绝不调用 pluginMissing 的清理流程。
  readBinding();
  const start = info.systemUptime;
  emit('READY ' + info.processIdentifier);
  do {
    const reason = wait(!!previous, previous.includes(','));
    counts[reason]++;
    if (manifest) {
      files.fileExistsAtPath(manifest);
      paused();
    }
    const current = ids();
    if (current !== previous) changes++;
    previous = current;
  } while (info.systemUptime - start < seconds);
  emit(JSON.stringify({ counts, changes, clients:previous ? previous.split(',').length : 0 }));
  // 在采样端读取最后一组内核计数之前保持进程存活。
  pause(0.5);
}

function preflight(info) {
  const result = command(starter, ['--prepare', info.name]);
  if (!result.ok) throw new Error('启动条件未通过。' + (result.text || '已有启动器正在运行。'));
}

// 窗口未加载时没有工具栏入口。另起系统对话框，避免等待用户时阻塞监听和卸载。
let promptTask = null, userID;
const ask = `on run argv
  try
    display dialog (item 1 of argv) with title "输入框流光" buttons {"知道了"} default button 1 cancel button 1 with icon caution giving up after 180
  on error number -128
    return ""
  end try
end run`;

function loadFailure(message) {
  report(message);
  if (leaving() || paused() || !manifest || !files.fileExistsAtPath(manifest) || promptTask) return;
  const list = clients();
  const pid = list.length === 1 ? list[0].processIdentifier : 0;
  const info = pid && inspect(list[0], userID);
  const help = info && info.pipe
    ? '请向 @输入框流光 发送「重新加载」。'
    : info && info.plain
      ? '请先保存工作，按 ⌘Q 完全退出 Codex，再从官方图标打开。'
      : '请向 @输入框流光 发送「查看流光状态」。';
  const task = $.NSTask.alloc.init;
  task.launchPath = '/usr/bin/osascript';
  task.arguments = ['-e', ask, message + '\n\n' + help];
  task.standardInput = $.NSFileHandle.fileHandleWithNullDevice;
  task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
  task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
  task.launch;
  promptTask = { task, pid, manifest };
}

function handlePrompt(list) {
  if (!promptTask) return;
  const pending = promptTask;
  const { task, pid } = pending;
  const stale = leaving() || paused() || manifest !== pending.manifest || !files.fileExistsAtPath(manifest) ||
    (pid && (list.length !== 1 || list[0].processIdentifier !== pid));
  if (!stale && task.isRunning) return;
  promptTask = null;
  if (stale) {
    if (task.isRunning) task.terminate;
    return;
  }
  if (task.terminationStatus !== 0) report('无法显示提示，请向 @输入框流光 发送「查看流光状态」。');
}

function opened(app, uid) {
  const pid = app.processIdentifier;
  const prefix = 'Codex PID ' + pid + ' · ';
  let info = inspect(app, uid);
  for (let i = 0; !info && i < 3; i++) {
    pause(0.15);
    info = inspect(app, uid);
  }
  if (!info) return loadFailure('未能确认 Codex 已启动，流光未加载。');
  if (info.pipe) {
    if (pid !== styledPID) report(prefix + '检测到已有匿名管道，保留当前会话。');
    return;
  }
  if (!info.plain) return report(prefix + '非普通启动，保留当前窗口。');
  if (!info.recent) return loadFailure('流光未能在 Codex 启动时加载。');
  // 带管道的进程本就不会命中。异常反复启动时额外限制正常退出请求。
  retries = retries.filter(t => Date.now() - t < 15000);
  if (retries.length >= 3) return loadFailure('短时间内多次启动，流光已停止自动重试。');
  report(prefix + '已发现新启动，正在确认启动条件。');
  try { preflight(info); }
  catch (error) {
    report(prefix + error.message);
    return loadFailure('启动检查未通过，当前窗口未加载流光。');
  }
  // 刚注册到系统的客户端可能还无法响应正常退出请求。给它一点时间完成启动。
  for (let i = 0; i < 12 && !leaving() && !app.isFinishedLaunching; i++) pause(0.1);
  pause(0.12);
  const list = clients();
  const current = list.length === 1 && list[0].processIdentifier === pid && inspect(list[0], uid);
  if (leaving() || pluginMissing() || paused() || app.isTerminated || list.length !== 1 || list[0].processIdentifier !== pid)
    return report(prefix + '进程已变更，取消接管。');
  if (!current || !current.plain || current.name !== info.name)
    return loadFailure('未能确认 Codex 已启动，流光未加载。');
  if (!current.recent) return loadFailure('流光加载超时。');
  report(prefix + '准备完成，正在请求正常退出。');
  retries.push(Date.now());
  if (!list[0].terminate) return loadFailure('Codex 未能正常退出，流光未加载。');
  // 只有本次请求退出的同一个实例结束后才允许重开一次。没有强退或超时重试。
  const deadline = Date.now() + 8000;
  while (!leaving() && Date.now() < deadline) {
    pause(0.08);
    if (!clients().length && !command('/bin/ps', ['-p', String(info.pid), '-o', 'pid=']).ok) {
      if (leaving() || clients().length) return;
      report(prefix + '已退出，正在为新窗口加载流光。');
      const result = command(starter, ['--reopen', info.name]);
      const confirmation = result.ok && result.text.match(/Codex PID (\d+) 已接收流光样式/);
      if (!confirmation) {
        report(prefix + '未确认样式加载。' + result.text);
        return loadFailure('重新打开 Codex 后，仍无法确认流光是否已加载。');
      }
      styledPID = Number(confirmation[1]);
      const entry = result.text.indexOf('右上角流光入口已就绪') !== -1
        ? '右上角流光入口已就绪。' : '启动时未确认右上角入口。';
      const notice = result.text.includes('未完成启动更新检查') ? '启动更新检查未完成，已使用本机版。' : '';
      report(notice + 'Codex PID ' + styledPID + ' 已接收流光样式。' + entry);
      if (entry.includes('未确认')) loadFailure('暂时无法确认流光是否已加载。若右上角已出现圆环，可忽略此提示。');
      return;
    }
  }
  if (!leaving()) loadFailure('等待 Codex 退出超时，流光未加载。');
}

function run(argv) {
  if (argv.length === 2 && argv[0] === '--observe') return observeClients(Number(argv[1]));
  const uid = command('/usr/bin/id', ['-u']).text;
  if (!/^[1-9]\d*$/.test(uid)) throw new Error('请用当前 Mac 登录用户运行。');
  if (argv[0] === '--status') return describe(uid);
  userID = uid;
  if (argv.length !== 1 || argv[0] !== base) throw new Error('请在 Codex 中启用「输入框流光」插件。');
  readBinding();

  workspace.notificationCenter.addObserverSelectorNameObject(
    shutdowns, 'addObject:', $.NSWorkspaceWillPowerOffNotification, null);
  const waitForClient = clientWaiter();
  // 安装或更新时只记录已有实例。以后登录时，检查系统刚刚恢复的实例。
  const known = $.NSFileManager.defaultManager.fileExistsAtPath(base + '/ready.pid');
  const existing = clients();
  let seen = !known && existing.length === 1 ? existing[0].processIdentifier : 0;
  if (seen) {
    const info = inspect(existing[0], uid);
    if (info && info.plain) preflight(info);
  }
  let ready = false;
  let multiple = false;
  while (true) {
    // 首轮及时写入 ready.pid。多实例切换和插件换版期间继续快速复核。
    waitForClient(seen, !ready || multiple || promptTask || (missingSince && Date.now() - missingSince < 12000));
    try {
      if (!ready) {
        report('已开始核对进程。' + describe(uid));
        write('ready.pid', $.NSProcessInfo.processInfo.processIdentifier);
        ready = true;
      }
      const missing = pluginMissing();
      const list = clients();
      handlePrompt(list);
      if (missing) continue;
      if (paused()) {
        multiple = false;
        seen = list.length === 1 ? list[0].processIdentifier : 0;
        continue;
      }
      if (list.length > 1) {
        if (!multiple) report('检测到多个客户端，等待只剩一个。');
        multiple = true;
        continue;
      }
      multiple = false;
      if (!list.length) {
        if (seen) report('Codex 已退出，等待下次打开。');
        seen = 0;
        continue;
      }
      const pid = list[0].processIdentifier;
      if (pid === seen) continue;
      seen = pid;
      try { opened(list[0], uid); }
      catch (error) {
        report('未自动接管。' + error.message);
        loadFailure('流光加载失败。');
      }
    } catch (error) { report('未自动接管。' + error.message); }
  }
}
