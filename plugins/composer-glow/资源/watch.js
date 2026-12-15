// 每次主循环检查前让 AppKit 刷新进程表，不依赖客户端是否发送启动通知。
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
    recent: /^(?:0+-)?(?:0+:)?0+:0[0-5]$/.test(fields[3]),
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

function preflight(info) {
  const result = command(starter, ['--prepare', info.name]);
  if (!result.ok) throw new Error('启动条件未通过。' + (result.text || '已有启动器正在运行。'));
}

function opened(app, uid) {
  const pid = app.processIdentifier;
  const prefix = 'Codex PID ' + pid + ' · ';
  let info = inspect(app, uid);
  for (let i = 0; !info && i < 3; i++) {
    pause(0.15);
    info = inspect(app, uid);
  }
  if (!info) return report(prefix + '无法确认进程归属，保留当前窗口。');
  if (info.pipe) {
    if (pid !== styledPID) report(prefix + '检测到已有匿名管道，保留当前会话。');
    return;
  }
  if (!info.plain) return report(prefix + '非普通启动，保留当前窗口。');
  if (!info.recent) return report(prefix + '已运行 ' + info.age + '，不打断已有会话。');
  // 带管道的进程本就不会命中。异常反复启动时额外限制正常退出请求。
  retries = retries.filter(t => Date.now() - t < 15000);
  if (retries.length >= 3) return report('短时间内多次启动，保留这次会话。');
  report(prefix + '已发现新启动，正在确认启动条件。');
  preflight(info);
  // 刚注册到系统的客户端可能还无法响应正常退出请求。给它一点时间完成启动。
  for (let i = 0; i < 12 && !leaving() && !app.isFinishedLaunching; i++) pause(0.1);
  pause(0.12);
  const list = clients();
  const current = list.length === 1 && list[0].processIdentifier === pid && inspect(list[0], uid);
  if (leaving() || pluginMissing() || !current || !current.plain || !current.recent || current.name !== info.name)
    return report(prefix + '进程已变更或超过启动时间，取消接管。');
  report(prefix + '准备完成，正在请求正常退出。');
  retries.push(Date.now());
  if (!list[0].terminate) return report(prefix + '客户端拒绝正常退出，未强制结束。');
  // 只有本次请求退出的同一个实例结束后才允许重开一次。没有强退或超时重试。
  const deadline = Date.now() + 8000;
  while (!leaving() && Date.now() < deadline) {
    pause(0.08);
    if (!clients().length && !command('/bin/ps', ['-p', String(info.pid), '-o', 'pid=']).ok) {
      if (leaving() || clients().length) return;
      report(prefix + '已退出，正在为新窗口加载流光。');
      const result = command(starter, ['--reopen', info.name]);
      const confirmation = result.ok && result.text.match(/Codex PID (\d+) 已接收流光样式/);
      if (!confirmation) return report('未确认样式加载。' + result.text);
      styledPID = Number(confirmation[1]);
      const entry = result.text.indexOf('右上角流光入口已就绪') !== -1
        ? '右上角流光入口已就绪。' : '启动时未确认右上角入口。';
      return report('Codex PID ' + styledPID + ' 已接收流光样式。' + entry);
    }
  }
  if (!leaving()) report('未确认退出，本次不再尝试。');
}

function run(argv) {
  const uid = command('/usr/bin/id', ['-u']).text;
  if (!/^[1-9]\d*$/.test(uid)) throw new Error('请用当前 Mac 登录用户运行。');
  if (argv[0] === '--status') return describe(uid);
  if (argv.length !== 1 || argv[0] !== base) throw new Error('请在 Codex 中启用「输入框流光」插件。');
  readBinding();

  workspace.notificationCenter.addObserverSelectorNameObject(
    shutdowns, 'addObject:', $.NSWorkspaceWillPowerOffNotification, null);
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
    pause(seen && ready ? 1 : 0.4);
    try {
      const list = clients();
      if (!ready) {
        report('已开始核对进程。' + describe(uid));
        write('ready.pid', $.NSProcessInfo.processInfo.processIdentifier);
        ready = true;
      }
      if (pluginMissing()) continue;
      if (manifest && files.fileExistsAtPath(base + '/.plugin-paused')) {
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
      opened(list[0], uid);
    } catch (error) { report('未自动接管。' + error.message); }
  }
}
