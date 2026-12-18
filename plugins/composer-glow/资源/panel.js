'use strict';

// 首次打开浮层时创建一次，后续编辑仍由工具栏的保存队列处理。
module.exports = function mountPanel(panel, appearance, { edit, flush, onRefresh, onCheck, preview, previewFrame, change, svg, arc }) {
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
  div(bar, 'title', '输入框流光');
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
  label(dismiss, '关闭流光管理');
  const alert = div(panel, 'alert');
  alert.setAttribute('role', 'alert');
  const inputs = [];
  const pressed = (b, on) => b.setAttribute('aria-pressed', String(on));
  function choices(parent, title, options, field) {
    const group = div(parent, 'chips');
    group.setAttribute('role', 'group');
    label(group, title);
    for (const [text, value] of options) {
      const b = button(group, '', text, () => edit({ [field]: value }));
      inputs.push((draft, busy) => {
        pressed(b, draft[field] === value);
        b.disabled = busy || (field === 'reverse' && draft.mode !== 'animated');
      });
    }
    return group;
  }
  const modes = choices(panel, '边框效果', appearance.modes, 'mode');
  const hint = div(panel, 'mode-hint', '任务中输入框带淡底色。「流光」另含输入和发送动效。');
  hint.id = 'mode-hint';
  modes.setAttribute('aria-describedby', hint.id);
  const picker = mountPalettes(div(panel, 'cg-palettes'), appearance, { edit, flush, preview, change });
  inputs.push(picker.update);
  for (const [field, title] of [['width', '输入框粗细'], ['frameWidth', '外圈粗细']]) {
    const row = element(panel, 'label', 'setting');
    element(row, 'span', '', title);
    const width = element(row, 'input');
    width.type = 'range';
    label(width, title);
    Object.assign(width, appearance.ranges.width);
    const out = element(row, 'output');
    if (field === 'frameWidth') {
      width.onfocus = () => previewFrame(true);
      width.onblur = () => previewFrame(false);
    }
    width.oninput = () => edit({ [field]:width.valueAsNumber }, true);
    width.onchange = flush;
    inputs.push((draft, busy) => {
      if (width.valueAsNumber !== draft[field]) width.value = draft[field];
      width.disabled = busy || draft.mode === 'off';
      out.textContent = draft[field] + ' px';
      width.setAttribute('aria-valuetext', out.textContent);
    });
  }
  inputs.push(mountSpeedCurve(div(panel, 'cg-curve'), appearance, { edit, flush }));
  const direction = div(panel, 'row');
  element(direction, 'span', '', '流动方向');
  choices(direction, '方向', [['顺时针',false],['逆时针',true]], 'reverse').classList.add('direction');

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
  return { note, alert, reset, refresh, picker, renderInputs, updateRelease, showVersion, clearResult };
};
