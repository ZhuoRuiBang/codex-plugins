'use strict';

const { defaults, palettes, ranges, modes, sendEffects, loadingEffects, validate } = require('../资源/appearance.js');
const controls = require('../资源/controls.cjs');
const { syncedVersion } = require('../资源/release.cjs');
const { version } = require('../plugin.json');

function rangeSchema({ min, max, step }, description) {
  return { type:'number', minimum:min, maximum:max, multipleOf:step, description };
}

const colors = new Map(palettes.map(([title, first, second]) =>
  [title.split(' · ')[0], { first, second }]));
const hex = { type:'string', pattern:'^#[0-9a-fA-F]{6}$' };
const options = {
  preset: { type:'string', minLength:1, maxLength:24,
    description:'只替换启动动画、对话加载、窗口外圈、输入框彩边和输入、发送动效共用的两种颜色。可选' + [...colors.keys()].join('、') + '，或 glow_status 返回的自定义配色名称。' },
  first: { ...hex, description:'第一束光的颜色。' },
  second: { ...hex, description:'第二束光的颜色。' },
  speed: {
    description:'输入框流光速度，不影响窗口外圈呼吸。匀速用 140 至 840 的整数，单位 px/s，默认 300。4 秒循环曲线用 4 个 [秒, 速度] 点，从 0 秒开始，时间步长 0.1 秒，相邻间隔至少 0.4 秒，第 4 秒自动接回起点。',
    anyOf:[
      rangeSchema(ranges.speed, '匀速'),
      { type:'array', minItems:4, maxItems:4,
        items:{ type:'array', minItems:2, maxItems:2, items:{ type:'number' } } }
    ]
  },
  width: rangeSchema(ranges.width, '输入框描边粗细，单位 px。'),
  frameWidth: rangeSchema(ranges.frameWidth, '窗口外圈粗细，单位 px。可选 1、1.5 或 2，默认 1。'),
  reverse: { type:'boolean', description:'输入框流光方向，逆时针为 true，顺时针为 false。' },
  sendEffect: { type:'string', enum:sendEffects.map(([, value]) => value),
    description:'发送消息时的发射效果。energy 为能量弹（默认），beam 为经典光束，portal 为星空跃。仅在流光模式下播放。' },
  loadingEffect: { type:'string', enum:loadingEffects.map(([, value]) => value),
    description:'打开对话时的加载效果。stardust 为星尘聚合，shimmer 为消息显影，aurora 为极光星轨（默认），rain 为代码雨。静态模式下显示静止图案，隐藏模式下关闭。' },
  loadingMinSeconds: rangeSchema(ranges.loadingMinSeconds, '对话加载动画的最短显示时间，单位秒。0 为自动（默认），加载超过 150 毫秒才显示动画，加载完成后不额外等待。可设为 0.5 至 3 秒，每档 0.5 秒。实际加载更久时，等到对话就绪再显示正文。运行中的任务跳过加载动画和最短等待。静态、隐藏、减少动态效果或 Codex 没有发出加载信号时不额外等待。'),
  mode: { type:'string', enum:modes.map(([, value]) => value), description:'animated 启用输入、删除和发送动效。首批启动粒子触边后，空闲窗口的外圈呼吸一次，共 1.8 秒。空闲时外圈保留静态渐变边框和淡淡的内侧光晕。任务中描边和光晕同步呼吸、输入框流光，所有任务完成或停止后两圈恢复静止。static 保留静态彩边。两种模式在任务中都给输入框加淡底色。off 隐藏彩边和底色。静态、隐藏和系统「减少动态效果」都会停用流光动效。' },
  reset: { type:'boolean', enum:[true], description:'单独使用，恢复全部默认外观。' }
};
const schema = properties => ({ type:'object', properties, additionalProperties:false });
const changes = { readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:false };
const tools = [
  {
    name:'glow_status', title:'查看流光状态',
    description:'查看 Composer Glow 的加载状态、是否因内存压力暂停特效、自动加载设置、当前配色、发射效果，以及对话加载动画和最短显示时间。',
    inputSchema:schema({}), annotations:{ readOnlyHint:true, openWorldHint:false }
  },
  {
    name:'set_glow', title:'调整流光外观',
    description:'调整本机 Codex 的窗口外圈、输入框流光、发射效果、对话加载动画和最短显示时间。保留未指定的选项。预设和自选颜色互斥。',
    inputSchema:{ ...schema(options), minProperties:1 }, annotations:changes
  },
  {
    name:'reload_glow', title:'重新加载流光',
    description:'用户要求重新加载插件或重试时使用。在当前窗口重新加载流光，保留草稿。无法加载时提示下一步，不会自动退出 Codex。',
    inputSchema:schema({}), annotations:{ ...changes, idempotentHint:false }
  },
  {
    name:'pause_glow', title:'暂停流光自动加载',
    description:'仅在用户明确要求暂停自动加载时使用。从下次启动起暂停，保留当前窗口和配色。',
    inputSchema:schema({}), annotations:changes
  },
  {
    name:'enable_glow', title:'恢复自动加载',
    description:'恢复流光自动加载或同步已安装的插件。从官方图标启动时可能自动重开一次。保留已有配色，不关闭当前窗口。',
    inputSchema:schema({ update:{ type:'boolean', description:'仅在要求同步已安装的插件时传 true，保留暂停状态。' } }),
    annotations:{ ...changes, destructiveHint:true }
  }
];

function patchAppearance(args, custom) {
  const keys = Object.keys(args);
  if (!keys.length) throw new Error('请指定要调整的外观。');
  if (Object.hasOwn(args, 'reset')) {
    if (keys.length !== 1 || args.reset !== true) throw new Error('请单独使用恢复默认。');
    return defaults;
  }
  const { preset, ...overrides } = args;
  if (preset !== undefined) {
    if ('first' in args || 'second' in args) throw new Error('请选择配色名称，或单独指定颜色。');
    const pair = colors.get(preset) || custom?.find(item => item.name === preset);
    if (!pair) throw new Error('找不到该配色，请先查看流光状态，确认可用的配色名称。');
    overrides.first = pair.first;
    overrides.second = pair.second;
  }
  return validate({ ...controls.readAppearance(), ...overrides });
}

// 自定义配色文件损坏时仍可读取外观、使用内置配色和直接调整色值。
function readCustom() {
  try { return controls.readPalettes(); }
  catch { return null; }
}

function describe(settings, custom) {
  const matches = pair => pair.first === settings.first && pair.second === settings.second;
  const builtin = [...colors].find(([, pair]) => matches(pair));
  const preset = builtin?.[0] || (custom === undefined ? readCustom() : custom)?.find(matches)?.name;
  return { ...settings, preset:preset || '自定义' };
}

async function callTool(tool, args, installedCopy) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) {
    throw new Error('流光操作参数无效。');
  }
  if (process.platform !== 'darwin') throw new Error('Composer Glow 仅支持 macOS 版 Codex。');
  if (!installedCopy && tool.name !== 'glow_status')
    throw new Error('请使用本机已安装的「Composer Glow · Codex 流光」插件。');
  if (tool.name === 'set_glow') {
    const custom = 'preset' in args && !colors.has(args.preset) ? controls.readPalettes() : undefined;
    const next = patchAppearance(args, custom);
    const fields = args.reset ? Object.keys(defaults) : Object.keys(args).flatMap(key =>
      key === 'preset' ? ['first', 'second'] : [key]);
    const saved = controls.saveAppearance(next, fields);
    return { saved:true, appearance:describe(saved, custom) };
  }
  if (tool.name === 'reload_glow') return controls.reloadGlow();
  if (tool.name === 'pause_glow') return controls.pauseForPlugin();
  const state = await controls.status();
  if (tool.name === 'glow_status') {
    const custom = state.installed ? readCustom() : [];
    const { settings, issue } = state.installed ? controls.appearanceState() : {};
    const warning = (issue?.message || '') + (!custom ? '无法读取自定义配色，请在浮层中检查。' : '');
    return {
      pluginVersion:version, helperVersion:state.managed ? syncedVersion() : null,
      installed:state.installed, autoLoad:state.enabled, running:state.running,
      windowStatus:state.windowStatus, canReload:state.canReload, memoryPaused:state.memoryPaused,
      recovery:controls.recoveryFor(state),
      appearance:settings ? describe(settings, custom) : null,
      presets:[...colors.keys()], customPresets:custom?.map(item => item.name) ?? [],
      ...(issue && { canResetAppearance:issue.canReset }), ...(warning && { warning })
    };
  }
  if (tool.name !== 'enable_glow' || ('update' in args && typeof args.update !== 'boolean'))
    throw new Error('不支持的流光操作。');
  if (state.managed && state.running && syncedVersion() === version && !args.update)
    return enabledResult(state);
  if (args.update) await controls.syncForPlugin();
  else await controls.enableForPlugin();
  const after = await controls.status();
  if (args.update && after.managed && !after.enabled)
    return { running:false, message:'插件已同步，自动加载仍处于暂停状态。' };
  if (!after.running) throw new Error('暂时无法确认自动加载是否已开启，请稍后查看流光状态。');
  return enabledResult(after);
}

function enabledResult(state) {
  const message = state.memoryPaused ? '自动加载已开启。' + controls.recoveryFor(state)
    : state.windowStatus === '已加载' ? '流光已加载，自动加载已开启。'
    : '自动加载已开启。' + (state.windowStatus === '未加载' ? '流光尚未加载。' : '') + controls.recoveryFor(state);
  return { running:true, windowStatus:state.windowStatus, memoryPaused:state.memoryPaused, message };
}

module.exports = { tools, callTool };
