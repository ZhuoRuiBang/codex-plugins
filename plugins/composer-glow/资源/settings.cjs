'use strict';

const fs = require('node:fs');
const http = require('node:http');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readAppearance, saveAppearance, readPalettes, changePalette, manage } = require('./controls.cjs');
const { layers } = require('./effects.cjs');
const { isInstalledPlugin } = require('./release.cjs');

if (!isInstalledPlugin(require('../plugin.json').version)) {
  console.error('请从 Codex 已安装的「输入框流光」插件目录打开备用面板。');
  process.exit(1);
}

// 备用管理页只提供这些固定资源。不把来自浏览器的路径传给文件系统。
const prefix = '/' + randomBytes(24).toString('hex') + '/';
const pages = new Map([
  [prefix, ['text/html', '管理面板.html']],
  ...[...layers, 'palettes.css', 'curve.css'].map(name => [prefix + name, ['text/css', name]]),
  ...['appearance.js', 'flow.js', 'palettes.js', 'curve.js'].map(name => [prefix + name, ['text/javascript', name]])
]);
for (const [route, [type, name]] of pages) {
  const path = join(__dirname, name);
  if (!fs.lstatSync(path).isFile()) throw new Error('请检查流光插件文件是否完整。');
  pages.set(route, [type, fs.readFileSync(path)]);
}

// 拖动、收起选色器和关闭页面时可能同时提交，只接收同一页面的最新改动。
const revisions = new Map();
function saveEdit({ pageId, revision, settings }) {
  if (typeof pageId !== 'string' || !/^[0-9a-f-]{36}$/.test(pageId) ||
      !Number.isSafeInteger(revision) || revision <= 0) {
    throw Object.assign(new Error('设置请求无效，请重新打开管理面板。'), { statusCode: 400 });
  }
  if (revision <= (revisions.get(pageId) || 0)) {
    throw Object.assign(new Error('已有更新的设置。'), { statusCode: 409 });
  }
  const saved = saveAppearance(settings);
  revisions.set(pageId, revision);
  if (revisions.size > 64) revisions.delete(revisions.keys().next().value);
  return saved;
}

let host, timer;
const server = http.createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'");
  const json = (code, body) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  const reject = (code, error) => json(code, { error });
  const origin = 'http://' + host;
  if (req.headers.host !== host || req.headersDistinct.host?.length !== 1 ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) {
    return reject(403, '只允许从本机流光管理面板访问。');
  }
  if (req.method === 'GET' && pages.has(req.url)) {
    const [type, page] = pages.get(req.url);
    timer.refresh();
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return res.end(page);
  }

  const management = req.url === prefix + 'management';
  const palettes = req.url === prefix + 'palettes';
  if (!management && !palettes && req.url !== prefix + 'settings') return reject(404, '页面不存在。');
  const respond = async body => {
    timer.refresh();
    try {
      if (palettes) return json(200, body ? changePalette(body) : readPalettes());
      const result = management ? await manage(body) : body ? saveEdit(body) : readAppearance();
      json(200, result);
    } catch (error) {
      if (error.statusCode) reject(error.statusCode, error.message);
      else reject(500, '流光操作未完成，请检查插件文件。');
    }
  };
  if (req.method === 'GET') {
    if (management && req.headers.origin !== origin && req.headers['sec-fetch-site'] !== 'same-origin' &&
        req.headers.referer !== origin + prefix) return reject(403, '请从本机管理面板查看状态。');
    return respond(null);
  }
  if (req.method !== 'POST') return reject(405, '不支持的操作。');
  if (req.headers.origin !== origin || req.headersDistinct.origin?.length !== 1) {
    return reject(403, '请从本机流光管理面板执行操作。');
  }
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) {
    return reject(415, '请求格式错误。');
  }
  const chunks = [];
  let bytes = 0;
  req.on('data', chunk => {
    bytes += chunk.length;
    if (bytes <= 4096) chunks.push(chunk);
    else if (!res.writableEnded) {
      res.setHeader('Connection', 'close');
      reject(413, '请求过大，请重新打开流光管理后重试。');
    }
  });
  req.on('end', () => {
    if (res.destroyed || res.writableEnded || !req.complete) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return reject(400, '请求格式错误。'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(400, '请求格式错误。');
    if (management && (Object.keys(body).length !== 1 || !['enable', 'disable', 'start'].includes(body.action))) {
      return reject(400, '不支持的流光操作。');
    }
    void respond(body);
  });
});

function close() {
  clearTimeout(timer);
  server.close();
  server.closeAllConnections();
}
server.once('error', () => {
  console.error('无法打开备用面板，请从已安装的插件目录重新运行 /bin/zsh -f ./bootstrap.zsh panel。');
  process.exitCode = 1;
});
server.listen(0, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port;
  timer = setTimeout(close, 15 * 60 * 1000);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, close);
  const url = 'http://' + host + prefix;
  console.log('请在浏览器中管理流光。使用期间请保留此终端，闲置 15 分钟后面板服务自动退出。');
  console.log('按 Control+C 可退出流光管理。');
  if (process.argv.includes('--no-open') || spawnSync('/usr/bin/open', [url], { stdio: 'ignore' }).status !== 0) {
    console.log('请在本机浏览器打开 ' + url);
  }
});
