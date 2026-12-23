'use strict';

// 桌面会话的效果入口。仅从随插件发布的资源文件读取。
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');

const layers = Object.freeze(['composer-glow.css', 'flow.css', 'loading.css', 'charge.css']);
const core = ['appearance.js', 'flow.js', 'loading.js', 'charge.js', 'beam.js', 'trails.js', 'hybrid.js', 'flight.js', 'send.js'];
const controls = ['palettes.js', 'curve.js'];

function readAsset(name) {
  const path = join(__dirname, name);
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || !stat.size || stat.uid !== process.getuid() || (stat.mode & 0o022))
    throw new Error('流光运行文件异常。');
  return fs.readFileSync(path, { encoding:'utf8', flag:fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
}

// 只有启动、连接和偏好处理代码均未变化时，才允许旧会话加载新的界面资源。
function runtimeSignature() {
  const hash = createHash('sha256');
  for (const name of ['launch.zsh', 'startup.cjs', 'resident.zsh', 'watch.js', 'glow.cjs', 'release.cjs',
    'controls.cjs', 'preferences.cjs', 'appearance.js', 'effects.cjs']) {
    hash.update(readAsset(name)).update('\0');
  }
  return hash.digest('hex');
}

// 按版本保留一份可信资源快照。窗口首次打开浮层时才接收设置控件，避免热更新期间混用两版资源。
function loadInterface(version) {
  const css = layers.map(readAsset).join('\n');
  const panelCss = ['palettes.css', 'curve.css'].map(readAsset).join('\n');
  const component = name => '((module) => {\n' + readAsset(name) + '\nreturn module.exports;\n})({})';
  const factory = [
    '((previous, startIntro, paused) => {', ...core.map(readAsset),
    'return ' + component('toolbar.js') + '(GlowAppearance, ' + JSON.stringify(readAsset('toolbar.css')) + ', previous, startIntro, paused);',
    '})'
  ].join('\n');
  // 只有首次挂载传入启动动画。热更新和后续窗口无需重复解析粒子绘制代码。
  const intro = '((defaults) => {\n' + readAsset('intro.js') + '\nreturn watchGlowIntro(defaults);\n})';
  const openPanel = [
    'function (reply) {', ...controls.map(readAsset),
    'return this.next(reply, ' + component('panel.js') + ', ' + JSON.stringify(panelCss) + ');',
    '}'
  ].join('\n');
  return { version, css, factory, intro, openPanel };
}

module.exports = { runtimeSignature, loadInterface };
