'use strict';

// 退出预下载、启动检查、已下载版本同步和浮层手动更新共享校验。
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { homedir, tmpdir } = require('node:os');
const { join } = require('node:path');
const { base, inspectInstallation, safeFile } = require('./preferences.cjs');
const { validVersion, helperVersion, syncedVersion, committedVersion } = require('./release.cjs');

const home = homedir();
const codex = join(home, '.codex');
const market = join(codex, '.tmp/marketplaces/glow-local');
const source = join(market, 'plugins/composer-glow');
const cache = join(codex, 'plugins/cache/glow-local/composer-glow');
const repo = 'https://github.com/ZhuoRuiBang/codex-plugins.git';
const id = 'composer-glow@glow-local';

function read(file, limit = 16384) {
  const stat = safeFile(file);
  if (!stat || !stat.size || stat.size > limit || fs.realpathSync(file) !== file) throw new Error();
  return fs.readFileSync(file, { encoding:'utf8', flag:fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }).trim();
}

function newer(version, current) {
  if (!validVersion(version) || !validVersion(current)) return false;
  const a = version.split('.').map(Number), b = current.split('.').map(Number);
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

function manifest(dir) {
  const plugin = JSON.parse(read(join(dir, 'plugin.json')));
  const legacy = JSON.parse(read(join(dir, '.codex-plugin/plugin.json')));
  if (plugin.name !== 'composer-glow' || legacy.name !== plugin.name || legacy.version !== plugin.version) throw new Error();
  return plugin.version;
}

function stableMarket() {
  const meta = JSON.parse(read(join(market, '.codex-marketplace-install.json')));
  if (meta.source_type !== 'git' || meta.source !== repo || ![null, undefined, '', 'main'].includes(meta.ref_name) ||
      !/^[0-9a-f]{40}$/.test(meta.revision)) throw new Error();
  // CLI 的列表不含 ref。用户刚固定版本时，旧快照仍可能指向 main。
  // 仅接受 Codex 写入的标准市场段，其他配置留给客户端自行处理。
  const config = read(join(codex, 'config.toml'), 1024 * 1024);
  const section = config.split(/^[ \t]*\[marketplaces\.(?:glow-local|"glow-local"|'glow-local')\][ \t]*(?:#.*)?$/m);
  if (section.length !== 2) throw new Error();
  const lines = section[1].split(/^[ \t]*\[/m, 1)[0].split(/\r?\n/).map(line => line.trim());
  if (!lines.includes('source_type = "git"') || !lines.includes('source = "' + repo + '"') ||
      lines.some(line => /^(?:ref\b|["']ref["'])/.test(line) && !/^ref\s*=\s*"(?:main)?"\s*(?:#.*)?$/.test(line)))
    throw new Error();
  return meta.revision;
}

class UpdateError extends Error {}
class PluginInactive extends UpdateError {}
class CommandTimeout extends Error {}

// 只读探测超时连同自己的 Git 子进程一起结束。写入中的 Codex 命令可以收尾，
// 一旦超时，本次启动不再接着执行下一步，也不强制中断安装器的回滚。
function run(command, args, timeout, write = false, lock) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env, PATH:'/usr/bin:/bin:/usr/sbin:/sbin', CODEX_HOME:codex,
      GIT_TERMINAL_PROMPT:'0', GIT_ASKPASS:'/usr/bin/false', GIT_HTTP_LOW_SPEED_LIMIT:'1', GIT_HTTP_LOW_SPEED_TIME:'5'
    };
    if (command === '/usr/bin/git') {
      // 忽略启动进程继承的仓库位置。即使市场是部分克隆，读对象也不能触发隐式下载。
      for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
        'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_SHALLOW_FILE', 'GIT_QUARANTINE_PATH', 'GIT_NAMESPACE']) delete env[key];
      if (args.includes('rev-parse')) env.GIT_ALLOW_PROTOCOL = '';
      args = ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args];
    }
    const stdio = ['ignore', write ? 'ignore' : 'pipe', 'ignore'];
    // 市场写入即使超时也允许自行收尾。写入进程退出前，下一轮不能重复下载。
    if (lock !== undefined) stdio.push(lock);
    const child = spawn(command, args, { cwd:home, env, detached:true, stdio });
    let output = '';
    const timer = setTimeout(() => {
      if (!write && child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已退出 */ }
      }
      child.stdout?.destroy();
      child.unref();
      reject(new CommandTimeout());
    }, timeout);
    child.stdout?.setEncoding('utf8').on('data', chunk => {
      if (output.length < 256 * 1024) output += chunk;
    });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(output.trim());
      else reject(new Error());
    });
  });
}

// 插件中心禁用时可能保留缓存。接管前只读本机列表，和更新中的复核共用同一判断。
async function enabledPlugin(target, timeout) {
  if (!['ChatGPT', 'Codex'].includes(target)) throw new UpdateError('客户端名称不正确');
  const cli = '/Applications/' + target + '.app/Contents/Resources/codex-cli/bin/codex';
  const json = await run(cli, ['plugin', 'list', '--marketplace', 'glow-local', '--json'], timeout);
  const matches = JSON.parse(json).installed.filter(p => p.pluginId === id);
  const plugin = matches[0];
  if (!matches.length || (matches.length === 1 && (plugin.installed === false || plugin.enabled === false)))
    throw new PluginInactive('插件已停用或移除');
  if (matches.length !== 1 || plugin.installed !== true || plugin.enabled !== true)
    throw new UpdateError('无法确认插件启用状态');
  return plugin;
}

// 只比较远端指定提交的 Git 对象，不读工作区。目录 ID 覆盖所有子文件和文件模式。
async function samePlugin(git, main, release) {
  async function compare(dir) {
    const ids = (await git(['--git-dir', dir, 'rev-parse',
      ...[main, release].flatMap(sha => [sha + ':plugins/composer-glow', sha + ':.agents/plugins/marketplace.json'])
    ])).split('\n');
    if (ids.length !== 4 || !ids.every(id => /^[0-9a-f]{40}$/.test(id))) throw new Error();
    return ids[0] === ids[2] && ids[1] === ids[3];
  }
  try { return await compare(join(market, '.git')); }
  catch (error) {
    if (error instanceof CommandTimeout) throw error;
  }
  // 本机市场还没有这两个提交时，仅取两份目录树，不检出文件，也不改写市场。
  const dir = await fs.promises.mkdtemp(join(tmpdir(), 'composer-glow-'));
  try {
    await git(['init', '--bare', '--template=', dir]);
    await git(['--git-dir', dir, 'fetch', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance',
      '--depth=1', '--filter=blob:none', repo, main, release]);
    try { return await compare(dir); }
    catch (error) {
      if (error instanceof CommandTimeout) throw error;
      throw new UpdateError('无法核对插件内容');
    }
  } finally {
    await fs.promises.rm(dir, { recursive:true, force:true });
  }
}

// 正常发布只需 ls-remote。main 后续可独立更新文档，安装时仍须锁定查到的 main 提交。
let verified;
async function stableRelease({ timeout, probeTimeout = timeout, installed }) {
  const deadline = performance.now() + timeout;
  function git(args, limit = timeout) {
    const remaining = Math.min(limit, deadline - performance.now());
    if (remaining < 1) throw new CommandTimeout();
    return run('/usr/bin/git', args, remaining);
  }
  try {
    const refs = await git(['ls-remote', '--exit-code', '--refs', repo, 'refs/heads/main', 'refs/heads/v*'], probeTimeout);
    const main = /^([0-9a-f]{40})\trefs\/heads\/main$/m.exec(refs)?.[1];
    const versions = [];
    for (const line of refs.split('\n')) {
      const entry = /^([0-9a-f]{40})\trefs\/heads\/v(.+)$/.exec(line);
      if (entry && validVersion(entry[2])) versions.push({ revision:entry[1], version:entry[2] });
    }
    if (!main || !versions.length) throw new UpdateError('未找到稳定版');
    const exact = versions.find(item => item.revision === main);
    const candidate = exact ?? versions.reduce((a, b) => newer(b.version, a.version) ? b : a);
    if (versions.filter(item => item.revision === candidate.revision).length !== 1)
      throw new UpdateError('稳定版标记冲突');
    // 启动和退出只关心新版。仅文档变化时，不刷新市场，也不下载演示资源。
    if (installed && !newer(candidate.version, installed)) return null;
    // 手动检查后立即安装仍重新读取远端分支，只复用同一对不可变提交的比较结果。
    if (!exact && (verified?.main !== main || verified.release !== candidate.revision)) {
      if (!await samePlugin(git, main, candidate.revision)) throw new UpdateError('插件与稳定版不一致');
      verified = { main, release:candidate.revision };
    }
    return { version:candidate.version, revision:main };
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(error instanceof CommandTimeout ? '检查超时，请重试' : '请检查网络或 Git');
  }
}

async function latestStable() {
  return (await stableRelease({ timeout:9000, probeTimeout:5000 })).version;
}

function updateSource(requireDefaultHome) {
  if (requireDefaultHome && (__dirname !== base || (process.env.CODEX_HOME && process.env.CODEX_HOME !== codex)))
    throw new UpdateError('请在已安装的流光中更新');
  if (fs.existsSync(join(base, '.plugin-paused'))) throw new UpdateError('请先恢复自动加载');
  try { return stableMarket(); }
  catch { throw new UpdateError('市场未跟随官方 main'); }
}

// 先判断是否允许更新，写入前仍要重新核对。
function updateBlocker() {
  try { updateSource(true); }
  catch (error) { return error.message; }
}

// 只接受本次用户确认的稳定版本。目标目录、市场名和安装命令均由本机决定。
async function installStable(target, version) {
  if (!validVersion(version)) throw new UpdateError('请重新检查版本');
  try {
    return await update(target, 'manual', version);
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError('更新未完成，请稍后重试');
  }
}

async function prefetchOnExit(target, version) {
  if (__dirname !== base || !version || committedVersion() !== version || updateBlocker()) return;
  // 只判断本次接管的客户端是否已重开，避免把同时运行的独立 ChatGPT 也算进来。
  const executable = '/Applications/' + target + '.app/Contents/MacOS/' + target;
  await new Promise(resolve => setTimeout(resolve, 350));
  const processes = await run('/bin/ps', ['-U', String(process.getuid()), '-ww', '-o', 'comm='], 1200);
  if (!processes || processes.split('\n').some(path => path.trim() === executable)) return;
  if (committedVersion() === version) await update(target, 'prefetch');
}

async function update(target, mode, expected) {
  const manual = mode === 'manual';
  if (__dirname !== base || !['ChatGPT', 'Codex'].includes(target)) {
    if (manual) throw new UpdateError('请在已安装的流光中更新');
    return;
  }
  if (mode === 'cached') return prepare(target, mode);

  // 下载锁独立于会话锁和安装锁。退出时不排队，启动时最多等两秒，忙时只用现有缓存。
  const file = safeFile(__filename);
  if (!file) throw new UpdateError('更新程序不可用');
  const fd = fs.openSync(__filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const wait = mode === 'startup' ? 2 : 0;
    try {
      await run('/usr/bin/lockf', ['-s', '-t', String(wait), '3'], wait * 1000 + 1000, false, fd);
    } catch {
      if (manual) throw new UpdateError('正在更新，请稍后重试');
      if (mode === 'startup') return await prepare(target, 'cached');
      return;
    }
    const held = fs.fstatSync(fd), current = safeFile(__filename);
    if (!current || file.ino !== held.ino || file.dev !== held.dev ||
        current.ino !== held.ino || current.dev !== held.dev) throw new UpdateError('请重新检查版本');
    return await prepare(target, mode, expected, fd);
  } finally {
    fs.closeSync(fd);
  }
}

async function prepare(target, mode, expected, lock) {
  const manual = mode === 'manual', prefetch = mode === 'prefetch';
  const cli = '/Applications/' + target + '.app/Contents/Resources/codex-cli/bin/codex';
  const current = helperVersion();
  // 异常中断可能只换了归属标记。先用已启用的同版本缓存修复，不触发下载或降级。
  const repair = !!current && !manual && !prefetch && syncedVersion() !== current;
  const start = performance.now();
  let deadline = start + (manual ? 40000 : prefetch ? 8000 : 3000);
  function remainingTime() {
    const remaining = deadline - performance.now();
    if (remaining < 100) throw new Error();
    return remaining;
  }
  function check() {
    inspectInstallation(true);
    // 新插件的工具也可能正在完成同一版本的同步。此时只允许等待它提交。
    const local = helperVersion();
    if (!validVersion(current) || (local !== expected &&
        (local !== current || (!repair && syncedVersion() !== current)))) {
      throw new UpdateError('正在同步，请稍后再试');
    }
    if (prefetch && committedVersion() !== current) throw new UpdateError('流光状态已变化');
    return updateSource(manual || prefetch);
  }
  async function installed() {
    const plugin = await enabledPlugin(target, remainingTime());
    if (plugin.marketplaceSource?.sourceType !== 'git' || plugin.marketplaceSource.source !== repo ||
        plugin.source?.source !== 'local' || plugin.source.path !== source || !validVersion(plugin.version)) {
      throw new UpdateError('请检查插件来源和启用状态');
    }
    const revision = check();
    if (expected && plugin.version !== expected && (helperVersion() === expected || !newer(expected, plugin.version))) {
      throw new UpdateError('本机版本已变化，请重新检查');
    }
    return { version:plugin.version, revision };
  }
  async function refresh() {
    await run(cli, ['plugin', 'marketplace', 'upgrade', 'glow-local', '--json'], remainingTime(), true, lock);
    return installed();
  }
  async function add() {
    // add 会启用插件，只能在刚确认仍启用、来源一致且有更新后调用。
    await run(cli, ['plugin', 'add', id, '--json'], remainingTime(), true, lock);
    return installed();
  }

  check();
  let plugin = await installed();
  const startup = !repair && mode === 'startup' && plugin.version === current;
  if (manual || prefetch || startup) {
    if (manual && current !== expected && !newer(expected, current)) throw new UpdateError('请重新检查版本');
    if (prefetch && newer(current, plugin.version)) return;
    const probeTimeout = Math.min(10000, deadline - performance.now());
    if (probeTimeout < 100) throw new UpdateError('更新超时，请重试');
    // 启动仍只给分支查询 3 秒。发现更高版本后才可用后续下载预算核对目录树。
    const stable = await stableRelease({
      timeout:startup ? start + 10000 - performance.now() : probeTimeout,
      probeTimeout, installed:manual ? undefined : plugin.version
    });
    if (!stable) return;
    if (!manual) {
      expected = stable.version;
      deadline = start + (prefetch ? 30000 : 10000);
    } else if (stable.version !== expected) throw new UpdateError('稳定版已变化，请重新检查');
    // 联网期间本机插件也可能已更新。刷新前再核对，已下载的版本直接复用。
    plugin = await installed();
    if (plugin.revision !== stable.revision) plugin = await refresh();
    if (plugin.revision !== stable.revision || manifest(source) !== expected) {
      throw new UpdateError('市场版本有变化，请重新检查');
    }
    if (plugin.version !== expected) plugin = await add();
    if (plugin.version !== expected || plugin.revision !== stable.revision) {
      throw new UpdateError('未能安装，请重新检查');
    }
    // 退出期间只准备 Codex 插件缓存。同步会重启常驻监听，留给下次启动交接。
    if (prefetch) return;
  }
  const { version } = plugin;
  if (!manual && !newer(version, current) && !(repair && version === current)) return;
  const dir = join(cache, version);
  const installer = join(dir, '资源/resident.zsh');
  if (manifest(dir) !== version || !safeFile(installer) || fs.realpathSync(installer) !== installer) {
    if (manual) throw new UpdateError('未能验证已下载的插件');
    return;
  }
  const revision = check();
  if (manual && revision !== plugin.revision) throw new UpdateError('市场版本有变化，请重新检查');
  // 只执行 Codex 确认已安装的副本。沿用安装锁、文件预检、暂停标记和回滚。
  if (syncedVersion() !== version) {
    try { await run('/bin/zsh', ['-f', installer, 'plugin-sync'], manual ? 17000 : 10000, true); }
    catch (error) { if (!manual) throw error; }
  }
  if (!manual) return;
  // 与插件工具争用安装锁时，只等就绪标记，不重复执行安装器或联网。
  const until = Math.min(start + 60000, performance.now() + 14000);
  while (committedVersion() !== version) {
    if (performance.now() >= until) throw new UpdateError('同步未完成，请稍后重试');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  check();
  return version;
}

if (require.main === module) {
  const mode = process.argv[3] === '--cached' ? 'cached' : 'startup';
  const operation = process.argv[3] === '--check-enabled'
    ? enabledPlugin(process.argv[2], 2000) : update(process.argv[2], mode);
  operation.catch(error => { process.exitCode = error instanceof PluginInactive ? 77 : 1; });
}
module.exports = { latestStable, newer, updateBlocker, installStable, prefetchOnExit };
