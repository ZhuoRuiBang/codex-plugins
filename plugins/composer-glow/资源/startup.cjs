'use strict';

// 启动和浮层共享只读查询。仅直接运行此脚本时才进入更新流程。
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { base, inspectInstallation, safeFile } = require('./preferences.cjs');
const { helperVersion } = require('./release.cjs');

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
  if (![version, current].every(v => typeof v === 'string' && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(v))) return false;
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

// 只读探测超时连同自己的 Git 子进程一起结束。写入中的 Codex 命令可以收尾，
// 一旦超时，本次启动不再接着执行下一步，也不强制中断安装器的回滚。
function run(command, args, timeout, write = false) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env, PATH:'/usr/bin:/bin:/usr/sbin:/sbin', CODEX_HOME:codex,
      GIT_TERMINAL_PROMPT:'0', GIT_ASKPASS:'/usr/bin/false', GIT_HTTP_LOW_SPEED_LIMIT:'1', GIT_HTTP_LOW_SPEED_TIME:'5'
    };
    const child = spawn(command, args, {
      cwd:home, env, detached:true, stdio:['ignore', write ? 'ignore' : 'pipe', 'ignore']
    });
    let output = '';
    const timer = setTimeout(() => {
      if (!write && child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已退出 */ }
      }
      child.stdout?.destroy();
      child.unref();
      reject(new Error());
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

// publish.zsh 同时发布 main 和版本分支。一次只读请求即可定位稳定版，
// 不用下载仓库，也不会把独立的预览分支或未同步的市场缓存当成最新版本。
async function latestStable() {
  const refs = await run('/usr/bin/git', [
    'ls-remote', '--exit-code', '--refs', repo, 'refs/heads/main', 'refs/heads/v*'
  ], 5000);
  const main = /^([0-9a-f]{40})\s+refs\/heads\/main$/m.exec(refs)?.[1];
  const versions = [];
  for (const line of refs.split('\n')) {
    const entry = /^([0-9a-f]{40})\s+refs\/heads\/v(\d{1,9}\.\d{1,9}\.\d{1,9})$/.exec(line);
    if (entry && entry[1] === main) versions.push(entry[2]);
  }
  if (versions.length !== 1) throw new Error('无法确定稳定版。');
  return versions[0];
}

async function update(target, cachedOnly) {
  if (__dirname !== base || !['ChatGPT', 'Codex'].includes(target)) return;
  const cli = '/Applications/' + target + '.app/Contents/Resources/codex-cli/bin/codex';
  const current = helperVersion();
  const start = performance.now();
  let deadline = start + 3000;
  function request(command, args, write = false) {
    const remaining = deadline - performance.now();
    if (remaining < 100) throw new Error();
    return run(command, args, remaining, write);
  }
  function check() {
    inspectInstallation(true);
    if (!current || helperVersion() !== current || read(join(base, '.ui-ready'), 128) !== current ||
        fs.existsSync(join(base, '.plugin-paused'))) throw new Error();
    return stableMarket();
  }
  async function installed() {
    const json = await request(cli, ['plugin', 'list', '--marketplace', 'glow-local', '--json']);
    const matches = JSON.parse(json).installed.filter(p => p.pluginId === id);
    const plugin = matches[0];
    if (matches.length !== 1 || plugin.installed !== true || plugin.enabled !== true ||
        plugin.marketplaceSource?.sourceType !== 'git' || plugin.marketplaceSource.source !== repo ||
        plugin.source?.source !== 'local' || plugin.source.path !== source) throw new Error();
    check();
    return plugin.version;
  }

  const original = check();
  let version = await installed();
  if (!cachedOnly && version === current) {
    if (!newer(manifest(source), version)) {
      // 只查询 main 的提交号。检查期间 Codex 也可能已经更新了市场。
      const head = await request('/usr/bin/git', ['ls-remote', '--exit-code', '--refs', repo, 'refs/heads/main']);
      const revision = /^([0-9a-f]{40})\s+refs\/heads\/main$/.exec(head)?.[1];
      if (!revision || (revision === original && check() === original)) return;
      deadline = start + 10000;
      version = await installed();
      if (version === current && check() === original && !newer(manifest(source), version)) {
        await request(cli, ['plugin', 'marketplace', 'upgrade', 'glow-local', '--json'], true);
        version = await installed();
      }
    }
    // 有的客户端刷新市场时已同步插件。add 会启用插件，只能用于仍启用的旧版。
    if (version === current && newer(manifest(source), version)) {
      deadline = start + 10000;
      await request(cli, ['plugin', 'add', id, '--json'], true);
      version = await installed();
    }
  }
  if (!newer(version, current)) return;
  const dir = join(cache, version);
  const installer = join(dir, '资源/resident.zsh');
  if (manifest(dir) !== version || !safeFile(installer) || fs.realpathSync(installer) !== installer) return;
  check();
  // 只执行 Codex 确认已安装的副本。沿用安装锁、文件预检、暂停标记和回滚。
  await run('/bin/zsh', ['-f', installer, 'plugin-sync'], 10000, true);
}

if (require.main === module) {
  update(process.argv[2], process.argv[3] === '--cached').catch(() => { process.exitCode = 1; });
}
module.exports = { latestStable, newer };
