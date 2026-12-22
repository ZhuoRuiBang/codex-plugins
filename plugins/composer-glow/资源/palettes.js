'use strict';

// 新增时只预览两束光，保存成功后才应用到当前外观。
function mountPalettes(root, appearance, { edit, flush, preview, change }) {
  function make(parent, tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent, cls, text, click) {
    const el = make(parent, 'button', cls, text);
    el.type = 'button';
    el.onclick = e => { if (e.isTrusted) click(); };
    return el;
  }
  function group(cls, name) {
    const el = make(root, 'div', cls);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', name);
    return el;
  }
  function swatch(parent, { name, first, second }) {
    const el = button(parent, 'swatch', '', () => edit({ first, second }));
    el.title = name;
    el.setAttribute('aria-label', name);
    el.style.setProperty('--a', first);
    el.style.setProperty('--b', second);
    return { el, first, second, name };
  }

  make(root, 'div', 'palette-title', '预设配色');
  const presets = group('presets', '预设配色');
  const builtins = appearance.palettes.map(([name, first, second]) =>
    swatch(presets, { name, first, second }));
  const bar = group('custom-bar', '自定义配色');
  make(bar, 'span', '', '自定义');
  const active = make(bar, 'span', 'active-name');
  const remove = button(bar, 'remove', '移除', () => {
    if (remove.textContent === '确认移除') return commit('remove', selected);
    remove.textContent = '确认移除';
    remove.focus();
  });
  remove.onblur = () => { remove.textContent = '移除'; };
  const add = button(bar, 'add', '新增', () => {
    if (list.length >= appearance.paletteLimit) return showError('配色已满，请先移除一组。');
    // 已经手调过颜色时可以直接收藏，否则从一组独立的双色开始。
    pair = selected || builtins.some(matches) ? { first:'#ff8566', second:'#429dff' } :
      { first:draft.first, second:draft.second };
    (host || editor).prepend(name);
    showError('');
    update();
    preview(pair);
    name.focus();
  });
  add.setAttribute('aria-label', '新增自定义配色');
  const custom = group('custom-swatches', '已保存的自定义配色');
  const editor = group('custom-bar', '新增配色');
  // 让宿主的键盘处理器看得到真正的文本框。只在编辑时将它投影到浮层。
  const tree = root.getRootNode();
  const host = tree instanceof ShadowRoot ? tree.host : null;
  const name = document.createElement('input');
  if (host) make(editor, 'slot').name = name.slot = 'cg-palette-name';
  name.type = 'text';
  name.maxLength = 24;
  name.placeholder = '配色名称（选填）';
  name.setAttribute('aria-label', name.placeholder);
  name.autocomplete = 'off';
  name.oninput = () => showError('');
  const cancelButton = button(editor, '', '取消', () => cancel(true));
  function savePair() {
    let number = 1;
    while (list.some(item => item.name === '配色 ' + number)) number++;
    commit('add', { name:name.value.trim() || '配色 ' + number, ...pair });
  }
  const saveButton = button(editor, 'save', '保存', savePair);
  name.onkeydown = e => {
    if (e.key === 'Enter' && e.isTrusted && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      savePair();
    }
  };
  const colors = group('beam-colors', '两束光的颜色');
  const inputs = ['first', 'second'].map((key, i) => {
    const label = make(colors, 'label');
    const input = make(label, 'input');
    input.type = 'color';
    input.setAttribute('aria-label', i ? '第二束光颜色' : '第一束光颜色');
    const code = make(label, 'span');
    input.oninput = () => {
      if (!pair) return edit({ [key]:input.value }, true);
      pair[key] = input.value;
      showError('');
      code.textContent = input.value.toUpperCase();
      preview(pair);
    };
    input.onchange = () => { if (!pair) flush(); };
    return { input, code, key };
  });
  const error = make(root, 'div', 'palette-error');
  error.setAttribute('role', 'alert');
  const showError = text => { error.textContent = text; };
  let draft = appearance.defaults, busy = false, saving = false, pair = null;
  let list = [], saved = [], selected = null;
  const matches = p => p.first === draft.first && p.second === draft.second;
  let currentName;

  function setList(items) {
    const next = appearance.validatePalettes(items);
    showError('');
    // 再次打开面板仍会读取最新配色，内容不变时保留已有色块和点击事件。
    if (next.length === list.length && next.every(({ name, first, second }, i) =>
      name === list[i].name && first === list[i].first && second === list[i].second)) return;
    list = next;
    custom.replaceChildren();
    saved = list.map(p => swatch(custom, p));
    update();
  }
  function update(value = draft, disabled = busy) {
    // 滑块、方向和模式变化时不重绘色块。内部调用 update() 强制同步编辑状态。
    if (arguments.length && disabled === busy && matches(value)) return currentName;
    draft = value;
    busy = disabled;
    selected = list.find(matches);
    if (!selected || active.title !== selected.name) remove.textContent = '移除';
    bar.hidden = !!pair;
    editor.hidden = !pair;
    custom.hidden = !!pair || !saved.length;
    remove.hidden = !selected;
    active.textContent = active.title = selected?.name || '';
    for (const item of [...builtins, ...saved]) {
      item.el.setAttribute('aria-pressed', String(!pair && matches(item)));
      item.el.disabled = busy || saving || !!pair;
    }
    for (const el of [add, remove, name, cancelButton, saveButton]) el.disabled = busy || saving;
    for (const { input, key, code } of inputs) {
      const color = (pair || draft)[key];
      if (input.value !== color) input.value = color;
      code.textContent = color.toUpperCase();
      input.disabled = busy || saving;
    }
    currentName = selected?.name || builtins.find(matches)?.name || '自定义';
    return currentName;
  }
  function endEdit() {
    pair = null;
    name.value = '';
    name.remove();
  }
  function cancel(focus = false) {
    remove.textContent = '移除';
    if (!pair) return false;
    endEdit();
    showError('');
    update();
    preview(null);
    if (focus) add.focus();
    return true;
  }
  async function commit(type, palette) {
    if (busy || saving || !palette) return;
    try {
      if (type === 'add') appearance.validatePalettes([...list, palette]);
      saving = true;
      update();
      const result = await change({ type, palette }, list);
      setList(result);
      if (type === 'add') {
        endEdit();
        // 即使请求期间收起浮层，也完成已确认的应用操作。
        edit({ first:palette.first, second:palette.second }, false, true);
      }
      preview(null);
    } catch (err) {
      showError(err.message);
    } finally {
      saving = false;
      update();
    }
  }
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !saving && cancel(true)) {
      e.stopPropagation();
      e.preventDefault();
    }
  });
  update();
  return { update, setList, cancel, showError };
}
