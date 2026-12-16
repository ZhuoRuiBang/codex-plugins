'use strict';

// 会话和备用预览共享同一个效果入口。仅从随插件发布的样式文件读取。
const fs = require('node:fs');
const { join } = require('node:path');

const layers = Object.freeze(['composer-glow.css', 'flow.css', 'charge.css']);
const scripts = Object.freeze([
  'appearance.js', 'flow.js', 'charge.js', 'flight.js', 'send.js', 'palettes.js', 'curve.js'
]);
function loadStylesheet() {
  return layers.map(name => {
    const path = join(__dirname, name);
    const stat = fs.lstatSync(path);
    if (!stat.isFile() || !stat.size) throw new Error('流光样式不完整。');
    return fs.readFileSync(path, 'utf8');
  }).join('\n');
}

module.exports = { layers, scripts, loadStylesheet };
