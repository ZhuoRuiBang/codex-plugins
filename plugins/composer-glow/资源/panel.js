'use strict';

// 与工具栏一起在独立环境中执行。这里只创建控件，所有编辑都交给同一个保存队列。
module.exports = function mountPanel(shadow, appearance, { edit, flush, onRefresh, preview, change }) {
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
  const trigger = button(shadow, 'trigger');
  label(trigger, '流光管理');
  trigger.title = '流光管理';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  // 两段青紫圆弧和一颗星，尺寸与标题栏的分享图标相近。
  function svg(parent, tagName, attrs) {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tagName);
    for (const [key, val] of Object.entries(attrs)) item.setAttribute(key, val);
    parent.append(item);
    return item;
  }
  const mark = svg(trigger, 'svg', { viewBox:'0 0 20 20', fill:'none', 'aria-hidden':'true' });
  const arc = { 'stroke-linecap':'round', 'stroke-width':'1.65' };
  svg(mark, 'path', { ...arc, d:'M3.1 12.6A7.4 7.4 0 0 1 13.5 3.5', stroke:'light-dark(#1185a9,#67dffa)' });
  svg(mark, 'path', { ...arc, d:'M16.9 7.4A7.4 7.4 0 0 1 6.5 16.5', stroke:'light-dark(#8351d0,#c59eff)' });
  svg(mark, 'path', { d:'M10 5.5Q10.6 9.4 14.5 10Q10.6 10.6 10 14.5Q9.4 10.6 5.5 10Q9.4 9.4 10 5.5Z', fill:'currentColor' });

  const panel = div(shadow, 'panel');
  panel.popover = 'auto';
  panel.setAttribute('role', 'dialog');
  label(panel, '流光管理');
  trigger.popoverTargetElement = panel;
  const bar = div(panel, 'bar');
  div(bar, 'title', '输入框流光');
  const note = div(bar, 'note');
  note.setAttribute('role', 'status');
  const reset = button(bar, '', '恢复默认', () => { picker.cancel(); edit(appearance.defaults); });
  const refresh = button(bar, 'icon', '', onRefresh);
  refresh.title = '刷新状态';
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
  const hint = div(panel, 'mode-hint', '「流光」含输入和发送动效，边框仅在任务中流动。');
  hint.id = 'mode-hint';
  modes.setAttribute('aria-describedby', hint.id);
  const picker = mountPalettes(div(panel, 'cg-palettes'), appearance, { edit, flush, preview, change });
  inputs.push(picker.update);
  const row = element(panel, 'label', 'setting');
  element(row, 'span', '', '边框粗细');
  const width = element(row, 'input');
  width.type = 'range';
  label(width, '边框粗细');
  Object.assign(width, appearance.ranges.width);
  const out = element(row, 'output');
  width.oninput = () => edit({ width:width.valueAsNumber }, true);
  width.onchange = flush;
  inputs.push((draft, busy) => {
    if (width.valueAsNumber !== draft.width) width.value = draft.width;
    width.disabled = busy || draft.mode === 'off';
    out.textContent = draft.width + ' px';
    width.setAttribute('aria-valuetext', out.textContent);
  });
  inputs.push(mountSpeedCurve(div(panel, 'cg-curve'), appearance, { edit, flush }));
  const direction = div(panel, 'row');
  element(direction, 'span', '', '流动方向');
  choices(direction, '方向', [['顺时针',false],['逆时针',true]], 'reverse').classList.add('direction');

  const footer = div(panel, 'release');
  footer.hidden = true;
  const currentVersion = element(footer, 'span');
  const nextVersion = element(footer, 'span', 'ready');
  nextVersion.setAttribute('role', 'status');
  function updateRelease({ current, ready }, pending = false) {
    footer.hidden = !current;
    currentVersion.textContent = current ? 'v' + current : '';
    const message = ready && ready !== current ? 'v' + ready + (pending ? ' 收起后更新' : ' 下次启动生效') : '';
    if (nextVersion.textContent !== message) nextVersion.textContent = message;
  }

  function renderInputs(draft, busy) {
    for (const update of inputs) update(draft, busy);
  }
  return { trigger, panel, note, alert, reset, refresh, picker, renderInputs, updateRelease };
};
