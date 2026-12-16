'use strict';

// 会话和备用预览共享同一个效果入口。仅从随插件发布的样式文件读取。
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');

const layers = Object.freeze(['composer-glow.css', 'flow.css', 'charge.css']);
const scripts = Object.freeze([
  'appearance.js', 'flow.js', 'charge.js', 'flight.js', 'send.js', 'palettes.js', 'curve.js'
]);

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
  for (const name of ['launch.zsh', 'resident.zsh', 'watch.js', 'glow.cjs', 'release.cjs',
    'controls.cjs', 'preferences.cjs', 'appearance.js', 'effects.cjs']) {
    hash.update(readAsset(name)).update('\0');
  }
  return hash.digest('hex');
}

// 只读取固定清单。组件源码随其余脚本一起交给窗口的隔离环境，不在 Node 中重载模块。
function loadInterface(version) {
  const css = layers.map(readAsset).join('\n');
  const toolbarCss = ['toolbar.css', 'palettes.css', 'curve.css'].map(readAsset).join('\n');
  const component = name => '((module) => {\n' + readAsset(name) + '\nreturn module.exports;\n})({})';
  const factory = [
    '(previous => {', ...scripts.map(readAsset),
    'return ' + component('toolbar.js') + '(GlowAppearance, ' +
      JSON.stringify(toolbarCss) + ', ' + component('panel.js') + ', previous);',
    '})'
  ].join('\n');
  return { version, css, factory };
}

module.exports = { layers, scripts, runtimeSignature, loadInterface };
