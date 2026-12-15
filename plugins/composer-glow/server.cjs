'use strict';

// 仅由本机已安装并启用的插件接管辅助程序。源码预览和其他配置目录不写入登录项。
const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const readline = require('node:readline');
const { name, version } = require('./plugin.json');
const { defaults, palettes, validate } = require('./资源/appearance.js');
const controls = require('./资源/controls.cjs');
const home = homedir();
const codexHome = join(home, '.codex');
const installedCopy = process.platform === 'darwin' &&
  (!process.env.CODEX_HOME || process.env.CODEX_HOME === codexHome) &&
  __dirname === join(codexHome, 'plugins/cache/glow-local/composer-glow', version);
const binding = join(home, 'Library/Application Support/ComposerGlowCSS/.plugin-owner');

let activation;
async function activate() {
  if (!installedCopy) return;
  try {
    const stat = fs.lstatSync(binding, { throwIfNoEntry:false });
    if (stat?.isFile() && stat.uid === process.getuid() && stat.size < 128 &&
        fs.readFileSync(binding, 'utf8').trim() === name + '@glow-local ' + version) return;
    await controls.enableForPlugin();
  } catch (error) {
    // 多个会话同时加载时，同一把安装锁只允许其中一个写入。
    console.error('流光未能自动启用。', error.message);
  }
}

const colors = new Map(palettes.map(([title, first, second]) =>
  [title.split(' · ')[0], { first, second }]));
const hex = { type:'string', pattern:'^#[0-9a-fA-F]{6}$' };
const options = {
  preset: { type:'string', enum:[...colors.keys()], description:'只替换两束光的颜色。' },
  first: { ...hex, description:'第一束光的颜色。' },
  second: { ...hex, description:'第二束光的颜色。' },
  seconds: { type:'number', minimum:2, maximum:12, multipleOf:0.1, description:'每圈秒数，数值越大转得越慢。' },
  width: { type:'number', enum:[1,1.5,2,2.5,3], description:'边框粗细，单位 px。' },
  reverse: { type:'boolean', description:'逆时针为 true，顺时针为 false。' },
  mode: { type:'string', enum:['animated','static','off'], description:'流光、静态描边或隐藏。' },
  reset: { type:'boolean', enum:[true], description:'单独使用，恢复全部默认外观。' }
};
const schema = properties => ({ type:'object', properties, additionalProperties:false });
const changes = { readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:false };
const tools = [
  {
    name:'glow_status', title:'查看流光状态',
    description:'读取这台 Mac 上 Codex 输入框流光的设置、自动加载状态和可选配色。',
    inputSchema:schema({}), annotations:{ readOnlyHint:true, openWorldHint:false }
  },
  {
    name:'set_glow', title:'调整输入框流光',
    description:'保存用户指定的流光外观，保留未指定的选项。仅用于本机 Codex 输入框。预设和自选颜色互斥。',
    inputSchema:{ ...schema(options), minProperties:1 }, annotations:changes
  },
  {
    name:'enable_glow', title:'恢复本机流光',
    description:'用于修复或更新已安装的辅助程序和登录项。从官方图标启动时可能自动重开一次。保留已有配色，不关闭当前窗口。',
    inputSchema:schema({ update:{ type:'boolean', description:'明确要求更新时才用 true。' } }),
    annotations:{ ...changes, destructiveHint:true }
  }
];

function patchAppearance(args) {
  const keys = Object.keys(args);
  if (!keys.length) throw new Error('请指定要调整的外观。');
  if (Object.hasOwn(args, 'reset')) {
    if (keys.length !== 1 || args.reset !== true) throw new Error('请单独使用恢复默认。');
    return defaults;
  }
  const { preset, ...overrides } = args;
  if (preset !== undefined && (!colors.has(preset) || 'first' in args || 'second' in args))
    throw new Error('请选择一种预设，或单独指定颜色。');
  return validate({ ...controls.readAppearance(), ...colors.get(preset), ...overrides });
}

function describe(settings) {
  const palette = [...colors].find(([, pair]) =>
    pair.first === settings.first && pair.second === settings.second);
  return { ...settings, preset:palette?.[0] || '自定义' };
}

async function callTool(tool, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) {
    throw new Error('流光操作参数无效。');
  }
  if (process.platform !== 'darwin') throw new Error('输入框流光仅支持 macOS 桌面版。');
  await activation;
  if (tool.name === 'set_glow') {
    const saved = controls.saveAppearance(patchAppearance(args));
    return { saved:true, appearance:describe(saved) };
  }
  const state = await controls.manage(null);
  if (tool.name === 'glow_status') {
    return {
      installed:state.installed, autoLoad:state.enabled, running:state.running,
      appearance:state.installed ? describe(controls.readAppearance()) : null,
      presets:[...colors.keys()]
    };
  }
  if (tool.name !== 'enable_glow' || ('update' in args && typeof args.update !== 'boolean'))
    throw new Error('不支持的流光操作。');
  if (!installedCopy) throw new Error('请从本机已安装的输入框流光插件恢复。');
  if (state.managed && state.running && !args.update)
    return { running:true, message:'已启用，无需重复安装。' };
  await controls.enableForPlugin();
  const after = await controls.manage(null);
  if (!after.running) throw new Error('暂未确认启用成功，请刷新状态。');
  return { running:true, message:'已启用。保存工作后按 ⌘Q 完全退出，再点一次官方图标打开。' };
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
    const value = await callTool(tool, params.arguments === undefined ? {} : params.arguments);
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
