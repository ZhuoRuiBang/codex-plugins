'use strict';

// 仅由本机已安装并启用的插件接管辅助程序。源码预览和其他配置目录不写入登录项。
const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const readline = require('node:readline');
const { name, version } = require('./plugin.json');
const { tools, callTool } = require('./mcp/tools.cjs');
const { helperVersion } = require('./资源/release.cjs');
const controls = require('./资源/controls.cjs');
const home = homedir();
const codexHome = join(home, '.codex');
const installedCopy = process.platform === 'darwin' &&
  (!process.env.CODEX_HOME || process.env.CODEX_HOME === codexHome) &&
  __dirname === join(codexHome, 'plugins/cache/glow-local/composer-glow', version);

let activation;
async function activate() {
  if (!installedCopy || helperVersion() === version) return;
  try {
    await controls.syncForPlugin();
  } catch (error) {
    // 多个会话同时加载时，同一把安装锁只允许其中一个写入。
    console.error('流光未能自动启用。', error.message);
  }
}

const send = message => process.stdout.write(JSON.stringify({ jsonrpc:'2.0', ...message }) + '\n');
const fail = (id, code, message) => send({ id, error:{ code, message } });
const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
let initialized = false;
async function handle(line) {
  let request;
  try { request = JSON.parse(line); }
  catch { return fail(null, -32700, 'Parse error'); }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string')
    return fail(null, -32600, 'Invalid Request');
  const { id, method, params } = request;
  if (id === undefined) return;
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return fail(null, -32600, 'Invalid Request');
  const respond = result => send({ id, result });
  if (method === 'ping') return respond({});
  if (method === 'initialize') {
    initialized = true;
    activation ??= activate();
    // 首次发现工具的客户端可能立即断开。给安装程序时间完成交接，避免卡住握手。
    await Promise.race([activation, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
    return respond({
      protocolVersion:versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
      serverInfo:{ name, version }, capabilities:{ tools:{} }
    });
  }
  if (!initialized) return fail(id, -32600, 'Initialize first');
  if (method === 'tools/list') return respond({ tools });
  if (method !== 'tools/call') return fail(id, -32601, 'Method not found');
  const tool = tools.find(item => item.name === params?.name);
  if (!tool) return fail(id, -32602, 'Unknown tool');
  try {
    await activation;
    const value = await callTool(tool, params.arguments === undefined ? {} : params.arguments, installedCopy);
    respond({ content:[{ type:'text', text:JSON.stringify(value) }], structuredContent:value });
  } catch (error) {
    const text = error.code ? '无法访问本机流光设置，请检查安装和文件权限。' : error.message;
    respond({ isError:true, content:[{ type:'text', text }] });
  }
}

const input = readline.createInterface({ input:process.stdin, crlfDelay:Infinity, terminal:false });
if (installedCopy) {
  // 升级会删除旧的版本目录。只结束自己的工具连接，让宿主下次载入新版本。
  const manifest = join(__dirname, 'plugin.json');
  const retire = stat => {
    if (stat.nlink || fs.existsSync(manifest)) return;
    input.close();
    process.stdin.destroy();
  };
  fs.watchFile(manifest, { persistent:false, interval:3000 }, retire);
  input.once('close', () => fs.unwatchFile(manifest, retire));
}
(async () => {
  for await (const line of input) if (line.trim()) await handle(line);
})().catch(() => { process.exitCode = 1; input.close(); });
