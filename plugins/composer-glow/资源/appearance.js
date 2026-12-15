'use strict';

// 浏览器预览、设置保存和桌面会话共用同一套限制。偏好文件中不接受 CSS 代码。
const GlowAppearance = (() => {
  const defaults = Object.freeze({
    first: '#59eaff', second: '#d0a1ff', seconds: 5.6, width: 1,
    reverse: false, mode: 'animated'
  });
  const palettes = [
    ['青紫 · 默认', defaults.first, defaults.second],
    ['海盐', '#26d7ab', '#2687ff'],
    ['薄荷', '#76de58', '#1ed4bb'],
    ['日落', '#ffb12c', '#f34772'],
    ['莓果', '#ff70bd', '#9168ff'],
    ['月光', '#abc4e6', '#8690b3']
  ];
  const hex = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  function validate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).length !== Object.keys(defaults).length ||
        !Object.keys(defaults).every(key => Object.hasOwn(raw, key)) ||
        !hex(raw.first) || !hex(raw.second) ||
        !Number.isFinite(raw.seconds) || raw.seconds < 2 || raw.seconds > 12 ||
        !Number.isInteger(raw.seconds * 10) ||
        ![1, 1.5, 2, 2.5, 3].includes(raw.width) ||
        typeof raw.reverse !== 'boolean' || !['animated', 'static', 'off'].includes(raw.mode)) {
      throw new Error('流光设置无效，请恢复默认后重新保存。');
    }
    return { first: raw.first.toLowerCase(), second: raw.second.toLowerCase(),
      seconds: raw.seconds, width: raw.width, reverse: raw.reverse, mode: raw.mode };
  }

  function variables(raw) {
    const { first, second, seconds, width, reverse, mode } = validate(raw);
    const vars = {};
    if (first !== defaults.first || second !== defaults.second) {
      vars['--cg-rail'] = 'linear-gradient(110deg, ' + first + ', ' + second + ')';
      vars['--cg-a'] = first;
      vars['--cg-b'] = second;
      vars['--cg-tail-a'] = first + 'bb';
      vars['--cg-tail-b'] = second + 'bb';
    }
    if (width !== defaults.width) vars['--cg-width'] = width + 'px';
    if (seconds !== defaults.seconds) {
      vars['--cg-period'] = seconds + 's';
      vars['--cg-delay'] = (-seconds * 0.17).toFixed(3) + 's';
    }
    if (mode === 'off') vars['--cg-display'] = 'none';
    if (mode !== 'animated') vars['--cg-still'] = 'none';
    else if (reverse) vars['--cg-flip'] = 'scaleX(-1)';
    return vars;
  }

  function stylesheet(css, raw) {
    const lines = Object.entries(variables(raw)).map(([key, value]) => key + ': ' + value + ';');
    return lines.length ? css + '\n:root { ' + lines.join(' ') + ' }\n' : css;
  }
  return { defaults, palettes, validate, variables, stylesheet };
})();
if (typeof module !== 'undefined') module.exports = GlowAppearance;
