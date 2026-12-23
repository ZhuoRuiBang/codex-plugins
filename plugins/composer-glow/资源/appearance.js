'use strict';

// 浏览器预览、设置保存和桌面会话共用同一套限制。偏好文件中不接受 CSS 代码。
const GlowAppearance = (() => {
  const defaults = Object.freeze({
    first: '#59eaff', second: '#d0a1ff', speed: 300, width: 1, frameWidth: 1,
    reverse: false, mode: 'animated', sendEffect: 'energy', loadingEffect: 'aurora', loadingMinSeconds: 0
  });
  const ranges = {
    width: { min: 1, max: 3, step: 0.5 },
    frameWidth: { min: 1, max: 2, step: 0.5 },
    loadingMinSeconds: { min: 0, max: 3, step: 0.5 },
    speed: { min: 140, max: 840, step: 1 }
  };
  const modes = [['流光', 'animated'], ['静态', 'static'], ['隐藏', 'off']];
  const sendEffects = [['能量弹', 'energy'], ['经典光束', 'beam'], ['星空跃', 'portal']];
  // 仅用于读取已有设置和旧预览链接，保存新值时仍按当前效果列表校验。
  function resolveSendEffect(value) {
    if (value === 'lightning' || value === 'silk') return 'portal';
    if (['helix','pounce','magnet','plane','crescent','pixels','bloom','pop','tide','focus','koi','sticker','genie'].includes(value))
      return defaults.sendEffect;
    return value;
  }
  const loadingEffects = [['星尘聚合', 'stardust'], ['消息显影', 'shimmer'], ['极光星轨', 'aurora'], ['代码雨', 'rain']];
  const variableNames = [
    'rail', 'a', 'b', 'mid', 'width', 'frame-width', 'display', 'still', 'flip', 'send-effect'
  ];
  const palettes = [
    ['青紫 · 默认', defaults.first, defaults.second],
    ['海盐', '#26d7ab', '#2687ff'],
    ['薄荷', '#76de58', '#1ed4bb'],
    ['日落', '#ffb12c', '#f34772'],
    ['莓果', '#ff70bd', '#9168ff'],
    ['月光', '#abc4e6', '#8690b3']
  ];
  const hex = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  const paletteLimit = 48;
  // 自定义色库单独存放，不改变旧窗口读写的六项外观设置。
  function validatePalettes(list) {
    if (!Array.isArray(list)) throw new Error('无法识别自定义配色。');
    if (list.length > paletteLimit) throw new Error('已保存 48 组配色，请先移除一组。');
    const names = new Set(['青紫', '自定义', ...palettes.map(([name]) => name)]);
    const pairs = new Set(palettes.map(([, a, b]) => a + b));
    return list.map(item => {
      if (!item || typeof item.name !== 'string' || Object.keys(item).length !== 3 ||
          !hex(item.first) || !hex(item.second)) throw new Error('请检查配色名称和两束光的颜色。');
      const name = item.name.trim();
      if (!name || name.length > 24 || /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(name))
        throw new Error('请输入 1 至 24 个字符的配色名称。');
      const first = item.first.toLowerCase(), second = item.second.toLowerCase();
      if (names.has(name)) throw new Error('名称已使用，请换一个名称。');
      if (pairs.has(first + second)) throw new Error('已有这组配色，请调整其中一束光。');
      names.add(name);
      pairs.add(first + second);
      return { name, first, second };
    });
  }
  function inRange(value, { min, max, step }) {
    // 乘以步长的倒数，避免 5.6 / 0.1 等浮点误差导致拒绝合法的滑块值。
    return Number.isFinite(value) && value >= min && value <= max &&
      Number.isInteger(value * (1 / step));
  }

  // 匀速只存一个数。曲线存四个 [秒, px/s] 点，末端复用起点，避免循环断开。
  function validSpeed(speed) {
    if (!Array.isArray(speed)) return inRange(speed, ranges.speed);
    if (speed.length !== 4) return false;
    let last = -4;
    for (const point of speed) {
      if (!Array.isArray(point) || point.length !== 2 || !inRange(point[1], ranges.speed) ||
          !inRange(point[0], { min:0, max:3.6, step:0.1 }) || point[0] * 10 - last < 4) return false;
      last = point[0] * 10;
    }
    return speed[0][0] === 0;
  }
  function speedPoints(speed) {
    const points = Array.isArray(speed) ? speed.map(p => [...p]) : [0, 1, 2, 3].map(t => [t, speed]);
    return [...points, [4, points[0][1]]];
  }
  const sameSpeed = (a, b) => a === b ||
    (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b));
  // 速度和对话加载设置由对应组件处理，均不改变文档样式表。
  const styleKeys = Object.keys(defaults).filter(key => !['speed', 'loadingEffect', 'loadingMinSeconds'].includes(key));
  const styleDiffers = (a, b) => styleKeys.some(key => a[key] !== b[key]);
  const differs = (a, b) => styleDiffers(a, b) || a.loadingEffect !== b.loadingEffect ||
    a.loadingMinSeconds !== b.loadingMinSeconds || !sameSpeed(a.speed, b.speed);

  function validate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).length !== Object.keys(defaults).length ||
        !Object.keys(defaults).every(key => Object.hasOwn(raw, key)) ||
        !hex(raw.first) || !hex(raw.second) ||
        !validSpeed(raw.speed) || !inRange(raw.width, ranges.width) || !inRange(raw.frameWidth, ranges.frameWidth) ||
        typeof raw.reverse !== 'boolean' || !modes.some(([, value]) => value === raw.mode) ||
        !sendEffects.some(([, value]) => value === raw.sendEffect) ||
        !loadingEffects.some(([, value]) => value === raw.loadingEffect) ||
        !inRange(raw.loadingMinSeconds, ranges.loadingMinSeconds)) {
      throw new Error('流光设置无效，请恢复默认后重新保存。');
    }
    return { first: raw.first.toLowerCase(), second: raw.second.toLowerCase(),
      speed: raw.speed, width: raw.width, frameWidth: raw.frameWidth, reverse: raw.reverse,
      mode: raw.mode, sendEffect: raw.sendEffect, loadingEffect: raw.loadingEffect, loadingMinSeconds: raw.loadingMinSeconds };
  }

  // 仅读取时迁移旧设置。未知格式和同时带有两种速度字段的文件禁止覆盖。
  class UnsupportedPreferences extends Error {}
  function readPreferences(raw) {
    if (raw && Object.hasOwn(raw, 'seconds') && !Object.hasOwn(raw, 'speed')) {
      const { seconds, ...rest } = raw;
      // 旧设置没有记录输入框尺寸，以旧默认 5.6 秒对应 300 px/s 换算。
      const step = ranges.speed.step;
      const speed = inRange(seconds, { min:2, max:12, step:0.1 })
        ? Math.round(1680 / seconds / step) * step : NaN;
      raw = { ...rest, speed };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).some(key => ['frameWidth','sendEffect','loadingEffect','loadingMinSeconds'].includes(key) ||
          !Object.hasOwn(defaults, key))) {
      throw new UnsupportedPreferences('请使用支持此格式的流光版本，原设置已保留。');
    }
    return validate({ reverse: defaults.reverse, mode: defaults.mode, frameWidth: defaults.frameWidth,
      sendEffect: defaults.sendEffect, loadingEffect: defaults.loadingEffect, loadingMinSeconds: defaults.loadingMinSeconds, ...raw });
  }

  function variables(raw) {
    const { first, second, width, frameWidth, reverse, mode, sendEffect } = validate(raw);
    const vars = {};
    if (first !== defaults.first || second !== defaults.second) {
      vars['--cg-rail'] = 'linear-gradient(110deg, ' + first + ', ' + second + ')';
      vars['--cg-a'] = first;
      vars['--cg-b'] = second;
      // 预设及自定义色的中间光带由双色混合，默认青紫使用演示的独立靛蓝。
      vars['--cg-mid'] = '#' + [1, 3, 5].map(i => {
        const a = parseInt(first.slice(i, i+2), 16), b = parseInt(second.slice(i, i+2), 16);
        return Math.round((a+b)/2).toString(16).padStart(2, '0');
      }).join('');
    }
    if (width !== defaults.width) vars['--cg-width'] = width + 'px';
    if (frameWidth !== defaults.frameWidth) vars['--cg-frame-width'] = frameWidth + 'px';
    if (sendEffect !== defaults.sendEffect) vars['--cg-send-effect'] = sendEffect;
    if (mode === 'off') vars['--cg-display'] = 'none';
    if (mode !== 'animated') vars['--cg-still'] = 'none';
    else if (reverse) vars['--cg-flip'] = 'scaleX(-1)';
    return vars;
  }

  function stylesheet(css, raw) {
    const lines = Object.entries(variables(raw)).map(([key, value]) => key + ': ' + value + ';');
    return lines.length ? css + '\n:root { ' + lines.join(' ') + ' }\n' : css;
  }
  return {
    defaults, palettes, paletteLimit, validatePalettes, ranges, modes, sendEffects, loadingEffects, variableNames, validate, variables, stylesheet,
    readPreferences, resolveSendEffect, UnsupportedPreferences, speedPoints, sameSpeed, styleDiffers, differs
  };
})();
if (typeof module !== 'undefined') module.exports = GlowAppearance;
