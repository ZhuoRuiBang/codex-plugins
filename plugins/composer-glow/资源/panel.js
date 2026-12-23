'use strict';

// 首次打开浮层时创建一次，后续编辑仍由工具栏的保存队列处理。
module.exports = function mountPanel(panel, appearance, { edit, flush, onRefresh, onCheck, preview, change, svg, arc }) {
  function element(parent, name, className, text) {
    const item = document.createElement(name);
    if (className) item.className = className;
    if (text) item.textContent = text;
    parent.append(item);
    return item;
  }
  const div = (parent, cls, text) => element(parent, 'div', cls, text);
  function button(parent, cls, title, action) {
    const b = element(parent, 'button', cls, title);
    b.type = 'button';
    if (action) b.addEventListener('click', e => { if (e.isTrusted) action(); });
    return b;
  }
  const label = (item, name) => item.setAttribute('aria-label', name);
  const bar = div(panel, 'bar');
  div(bar, 'title', 'Codex 流光');
  const note = div(bar, 'note');
  note.setAttribute('role', 'status');
  const reset = button(bar, '', '恢复默认', () => { picker.cancel(); edit(appearance.defaults); });
  const refresh = button(bar, 'icon', '', onRefresh);
  refresh.title = '刷新本机状态';
  label(refresh, refresh.title);
  const icon = { width:16, height:16, viewBox:'0 0 20 20', fill:'none', 'aria-hidden':'true' };
  svg(svg(refresh, 'svg', icon), 'path', {
    ...arc, stroke:'currentColor', 'stroke-linejoin':'round',
    d:'M17 7.5 15.2 5.4A7 7 0 1 0 16.8 12M17 3v4.5h-4.5'
  });
  const dismiss = button(bar, 'icon', '', () => panel.hidePopover());
  svg(svg(dismiss, 'svg', icon), 'path', { ...arc, stroke:'currentColor', d:'M5 5l10 10M15 5L5 15' });
  label(dismiss, '关闭 Codex 流光设置');
  const alert = div(panel, 'alert');
  alert.setAttribute('role', 'alert');
  // 读取错误独立于一次性提示，检查版本或刷新状态时仍保留恢复说明。
  let settingsAlert;
  function showSettingsIssue(issue) {
    if (!issue) {
      settingsAlert?.remove();
      settingsAlert = null;
      return;
    }
    if (!settingsAlert) {
      settingsAlert = div(panel, 'alert');
      settingsAlert.setAttribute('role', 'alert');
      alert.before(settingsAlert);
    }
    settingsAlert.textContent = issue.message;
  }
  const body = div(panel, 'panel-body');
  const inputs = [];
  const pressed = (b, on) => b.setAttribute('aria-pressed', String(on));
  // 缩略图沿用当前双色。悬停时只播放 CSS 动画。
  function effectSample(button, effect) {
    const sample = svg(button, 'svg', { ...icon, width:26, height:26, viewBox:'0 0 26 26', class:effect });
    button.prepend(sample);
    const art = svg(sample, 'g', { 'stroke-linecap':'round', 'stroke-linejoin':'round' });
    const a = 'var(--sample-a)', b = 'var(--sample-b)';
    if (effect === 'energy') {
      const core = svg(sample, 'radialGradient', { id:'energy-core' });
      for (const [offset, color, opacity] of [[0,'white',1],[.25,'white',1],[.48,a,1],[.65,b,.85],[1,b,0]]) {
        svg(core, 'stop', { offset, 'stop-color':color, 'stop-opacity':opacity });
      }
      svg(art, 'path', { fill:b, d:'M3 18 9 12 6 12 14 7 19 14 8 20 10 16Z' });
      svg(art, 'path', { fill:a, d:'M5 17 12 11 9 11 15 8 17 14 10 18 12 14Z' });
      svg(art, 'circle', { cx:15.5, cy:10.5, r:7.5, fill:'url(#energy-core)' });
      svg(art, 'path', { stroke:a, d:'M9 7 12 5 12 7 15 5M18 17 21 14' });
    } else if (effect === 'beam') {
      svg(art, 'path', { fill:b, d:'M3 16Q15 24 21 6Q14 16 3 16Z' });
      svg(art, 'path', { fill:a, d:'M3 16C9 12 13 17 21 6Q15 20 3 16Z' });
      svg(art, 'path', { stroke:'white', 'stroke-width':.9, d:'M7 16Q16 17 20 7' });
      svg(art, 'path', { stroke:b, d:'M10 21 13 20M17 18 19 16' });
      svg(art, 'path', { stroke:a, d:'M5 12 9 11M12 9 14 8' });
      svg(art, 'path', { ...arc, stroke:'var(--sample-tip)', d:'M15 7 20.5 6.5 20 12' });
    } else if (effect === 'portal') {
      art.setAttribute('transform','rotate(24 13 13)');
      for (const [cy,stroke] of [[18,a],[8,b]]) {
        const gate = svg(art, 'g', {});
        svg(gate, 'ellipse', { cx:13, cy, rx:8, ry:2.9, stroke, 'stroke-width':1.65 });
        svg(gate, 'path', { stroke:'var(--sample-tip)', 'stroke-width':1.6, d:cy === 18 ? 'M13 21v-4' : 'M13 9V5' });
        if (cy === 8) svg(gate, 'circle', { cx:13, cy:5, r:1.65, fill:'var(--sample-tip)' });
      }
    } else if (effect === 'stardust') {
      svg(art, 'path', { fill:'var(--sample-tip)', d:'M13 5Q14 12 21 13Q14 14 13 21Q12 14 5 13Q12 12 13 5' });
      for (const [cx, cy, fill] of [[7,8,a],[10,4,b],[18,7,b],[20,17,a],[9,19,b],[5,16,a]])
        svg(art, 'circle', { cx, cy, r:1.1, fill });
    } else if (effect === 'shimmer') {
      svg(art, 'rect', { x:12, y:5.5, width:8, height:4, rx:2, fill:b });
      svg(art, 'path', { stroke:a, 'stroke-width':1.8, d:'M6 13h12M6 16.5h14M6 20h7' });
    } else if (effect === 'aurora') {
      for (const [angle, color] of [[-21,a],[159,b]]) {
        const track = svg(art, 'g', { transform:'rotate(' + angle + ' 13 13)' });
        svg(track, 'path', { stroke:color, 'stroke-width':1.3, d:'M6 10.5A9 4.6 0 0 1 22 13' });
        svg(track, 'circle', { cx:22, cy:13, r:1.85, fill:color });
      }
    } else if (effect === 'rain') {
      svg(art, 'path', { stroke:a, 'stroke-width':1.5, d:'M6 7v4m0 3v1M20 10v4m0 3v1' });
      svg(art, 'path', { stroke:b, 'stroke-width':1.5, d:'M11 4v2M16 6v2M10 19v2' });
      svg(art, 'path', { stroke:'var(--sample-tip)', 'stroke-width':1.7, d:'M10 10l3 3-3 3M14 16h3' });
    }
  }
  function choices(parent, title, options, field) {
    const samples = field === 'sendEffect' || field === 'loadingEffect';
    const group = div(parent, samples ? 'effect-options' : 'chips');
    if (field === 'loadingEffect') group.classList.add('loading-options');
    group.setAttribute('role', 'group');
    label(group, title);
    for (const [text, value] of options) {
      const b = button(group, '', text, () => edit({ [field]: value }));
      if (samples) effectSample(b, value);
      inputs.push((draft, busy) => {
        pressed(b, draft[field] === value);
        b.disabled = busy || (field === 'loadingEffect' ? draft.mode === 'off' :
          field !== 'mode' && draft.mode !== 'animated');
      });
    }
    return group;
  }
  function animationSetting(title, options, field) {
    const row = div(body, 'row animation-setting');
    element(row, 'span', '', title);
    return choices(row, title, options, field);
  }
  const modes = choices(body, '边框效果', appearance.modes, 'mode');
  const hint = div(body, 'mode-hint', '「流光」会播放对话加载、输入和发送动效。');
  hint.id = 'mode-hint';
  modes.setAttribute('aria-describedby', hint.id);
  animationSetting('发射效果', appearance.sendEffects, 'sendEffect');
  const loading = animationSetting('对话加载', appearance.loadingEffects, 'loadingEffect');
  inputs.push(draft => loading.classList.toggle('still', draft.mode !== 'animated'));
  rangeSetting('loadingMinSeconds', '最短显示', value => value ? value + ' 秒' : '自动');
  function setEffectColors({ first, second }) {
    body.style.setProperty('--sample-a', first);
    body.style.setProperty('--sample-b', second);
  }
  const picker = mountPalettes(div(body, 'cg-palettes'), appearance, { edit, flush, preview, change });
  inputs.push(picker.update);
  function rangeSetting(field, title, format) {
    const duration = field === 'loadingMinSeconds';
    const row = element(body, 'label', 'setting');
    element(row, 'span', '', title);
    const slider = element(row, 'input');
    slider.type = 'range';
    label(slider, duration ? '对话加载动画最短显示时间' : title);
    if (duration) {
      row.title = '滑到最左侧跟随 Codex。加载更久时会等到对话就绪。运行中的任务跳过动画和最短等待。';
      slider.setAttribute('aria-description', row.title);
    }
    Object.assign(slider, appearance.ranges[field]);
    const out = element(row, 'output');
    slider.oninput = () => edit({ [field]:slider.valueAsNumber }, true);
    slider.onchange = flush;
    inputs.push((draft, busy) => {
      if (slider.valueAsNumber !== draft[field]) slider.value = draft[field];
      slider.disabled = busy || (duration ? draft.mode !== 'animated' : draft.mode === 'off');
      out.textContent = format(draft[field]);
      slider.setAttribute('aria-valuetext', out.textContent);
    });
  }
  rangeSetting('width', '输入框粗细', value => value + ' px');
  rangeSetting('frameWidth', '外圈粗细', value => value + ' px');
  inputs.push(mountSpeedCurve(div(body, 'cg-curve'), appearance, { edit, flush }));
  animationSetting('流动方向', [['顺时针',false],['逆时针',true]], 'reverse');

  const footer = div(panel, 'release');
  footer.hidden = true;
  const currentVersion = element(footer, 'span');
  const status = div(footer, 'versions');
  status.setAttribute('role', 'status');
  const nextVersion = div(status, 'ready');
  const result = div(status, 'check-result');
  let prepared, offered, notice = '';
  const check = button(footer, 'check', '检查版本', () => {
    if (check.disabled) return;
    const version = offered;
    clearResult();
    check.disabled = true;
    check.textContent = version ? '更新中…' : '检查中…';
    check.title = version ? '正在下载并安装 v' + version : '正在查询最新稳定版';
    if (version) result.textContent = '正在安装 v' + version;
    onCheck(version);
  });
  function setAction(version) {
    offered = version;
    check.textContent = version ? '立即更新' : '检查版本';
    check.title = version ? '安装 v' + version + '，保留当前设置' : '查询 GitHub 上的最新稳定版';
    check.classList.toggle('install', !!version);
  }
  setAction();
  function clearResult() {
    if (check.disabled) return;
    setAction();
    result.textContent = '';
    if (nextVersion.textContent !== notice) nextVersion.textContent = notice;
  }
  function updateRelease({ current, ready }, pending = false) {
    footer.hidden = !current;
    currentVersion.textContent = current ? 'v' + current : '';
    prepared = ready;
    const message = ready && ready !== current ? 'v' + ready + (pending ? ' 收起后更新' : ' 下次启动生效') : '';
    if (notice !== message) {
      notice = message;
      clearResult();
    }
  }
  function showVersion(info) {
    check.disabled = false;
    clearResult();
    result.classList.toggle('failed', !info || !!info.error);
    if (!info || info.error) result.textContent = info?.error || '检查失败，请重试';
    else if (info.version !== prepared) {
      result.textContent = info.message || '已安装 v' + info.version;
      if (info.canInstall) setAction(info.version);
    }
  }

  function renderInputs(draft, busy) {
    for (const update of inputs) update(draft, busy);
  }
  return { note, alert, reset, refresh, picker, renderInputs, setEffectColors, showSettingsIssue, updateRelease, showVersion, clearResult };
};
