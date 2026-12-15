'use strict';

// 此函数在应用主文档的独立环境里运行。只创建自己的按钮、浮层和临时预览样式。
module.exports = function mountToolbar(appearance) {
  if (window !== window.top || !location.href.startsWith('app://-/')) return null;
  const tag = 'data-composer-glow-tool';
  const previous = document.querySelector('[' + tag + ']');
  if (previous) return null;
  const host = document.createElement('div');
  host.setAttribute(tag, '');
  host.className = 'pointer-events-auto flex shrink-0 items-center no-drag';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(`
    :host {
      all: initial; display: inline-flex; flex: 0 0 auto; align-items:center;
      -webkit-app-region:no-drag; pointer-events:auto; color-scheme:inherit;
      --ink:light-dark(#202124,#efeff1); --dim:light-dark(#62646b,#b8b8c0);
      --base:light-dark(#fff,#242427); --track:light-dark(#f0f0f2,#343438);
      --line:light-dark(#00000019,#ffffff1d); --accent:light-dark(#3856c8,#aebaff);
      --warn:light-dark(#b31e31,#ff9da6);
      font:13px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif; color:var(--ink);
    }
    *,*::before,*::after { box-sizing:border-box; -webkit-app-region:no-drag }
    [hidden]{display:none!important}
    button,input { font:inherit; color:inherit; cursor:pointer; margin:0; min-width:0 }
    button {
      display:inline-flex; align-items:center; justify-content:center; font-size:13px;
      border:none; border-radius:8px; background:transparent; padding:0 9px; min-height:29px;
    }
    button:hover:not(:disabled),.trigger[aria-expanded=true]{background:var(--line)}
    :focus-visible{outline:2px solid var(--accent); outline-offset:2px}
    :disabled{opacity:.45; cursor:default}
    .trigger {width:28px;height:28px;min-height:28px;padding:0;border-radius:7px}
    .trigger svg{display:block;width:18px;height:18px}
    .panel {
      position:fixed; inset:auto; width:min(338px,calc(100vw - 20px)); margin:0;
      overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
      background:var(--base); border:1px solid var(--line); border-radius:16px;
      box-shadow:0 10px 34px #0002,0 3px 8px #0001;
      font:inherit; color:var(--ink); padding:15px 16px; text-align:left;
      white-space:normal; user-select:none; line-height:1.45;
    }
    .row,.picks,.bar,.chips {display:flex;align-items:center;gap:8px}
    .row {justify-content:space-between}
    .bar {gap:3px;margin:-3px -5px 12px 0}
    .title{font-size:15px;font-weight:600;white-space:nowrap}
    .note{flex:1;min-width:0;margin-left:5px;font-size:12px;color:var(--dim);overflow-wrap:anywhere}
    .alert{font-size:12px;color:var(--warn);margin:-4px 0 12px;overflow-wrap:anywhere}
    .alert:empty{display:none}
    .bar button{flex:none;color:var(--dim);font-size:12px;padding:0 6px}
    .bar button:hover:not(:disabled){color:var(--ink)}
    .bar .icon{width:28px;min-height:28px;padding:0}
    @media (max-width:330px){
      .bar{flex-wrap:wrap}
      .title{margin-right:auto}
      .note:not(:empty){order:1;flex-basis:100%;margin-left:0}
    }
    .chips{padding:3px;gap:3px;background:var(--track);border-radius:10px}
    .chips button {flex:1;font-size:12px;color:var(--dim);white-space:nowrap}
    .chips button[aria-pressed=true] {color:var(--ink);font-weight:540;background:light-dark(#fff,#525258);box-shadow:0 1px 3px #0001}
    .picks{justify-content:space-between;margin:16px 3px 13px;gap:6px}
    .dot{height:25px;width:25px;min-height:25px;padding:0;border-radius:50%;background:linear-gradient(130deg,var(--a),var(--b));box-shadow:inset 0 0 0 1px #0001}
    .dot[aria-pressed=true]{outline:1.5px solid var(--ink);outline-offset:2px}
    .dot:hover:not(:disabled){background:linear-gradient(130deg,var(--a),var(--b));filter:saturate(1.2)}
    .color{display:flex;align-items:center;justify-content:center;gap:8px;flex:1;min-width:0;
      border:1px solid var(--line);border-radius:9px;cursor:pointer;padding:6px;font:12px ui-monospace,monospace}
    .color:hover{background:var(--track)}
    input[type=color] {padding:0;border:none;background:none;width:20px;height:20px}
    input[type=color]::-webkit-color-swatch-wrapper{padding:0}
    input[type=color]::-webkit-color-swatch{border-radius:5px;border:1px solid var(--line)}
    .setting{display:grid; grid-template-columns:56px 1fr 48px;align-items:center;gap:7px;margin:12px 0}
    .setting output{text-align:right;font-size:12px;font-variant-numeric:tabular-nums;color:var(--dim)}
    input[type=range]{width:100%;accent-color:var(--accent);height:22px}
    .direction{width:66%}
  `);
  shadow.adoptedStyleSheets = [style];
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
  const reset = button(bar, '', '恢复默认', () => edit(appearance.defaults));
  const refresh = button(bar, 'icon', '', () => {
    alert.textContent = '';
    refreshQueued = true;
    flush();
  });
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
      inputs.push(() => {
        pressed(b, draft[field] === value);
        b.disabled = busy || (field === 'reverse' && draft.mode !== 'animated');
      });
    }
    return group;
  }
  choices(panel, '边框效果', [['流光','animated'],['静态','static'],['隐藏','off']], 'mode');
  const picks = div(panel, 'picks');
  for (const [name, first, second] of appearance.palettes) {
    const swatch = button(picks, 'dot', '', () => edit({ first, second }));
    swatch.title = name;
    label(swatch, name);
    swatch.style.setProperty('--a', first);
    swatch.style.setProperty('--b', second);
    inputs.push(() => {
      pressed(swatch, draft.first === first && draft.second === second);
      swatch.disabled = busy;
    });
  }
  const colors = div(panel, 'row');
  for (const [key, name] of [['first','第一束光'],['second','第二束光']]) {
    const box = element(colors, 'label', 'color');
    const color = element(box, 'input');
    color.type = 'color';
    label(color, name);
    const code = element(box, 'span');
    color.oninput = () => edit({ [key]: color.value }, true);
    color.onchange = flush;
    inputs.push(() => {
      if (color.value !== draft[key]) color.value = draft[key];
      color.disabled = busy;
      code.textContent = draft[key].toUpperCase();
    });
  }
  for (const [key, name, min, max, step, unit] of [
    ['width','边框粗细',1,3,0.5,' px'], ['seconds','每圈用时',2,12,0.1,' 秒']
  ]) {
    const row = element(panel, 'label', 'setting');
    element(row, 'span', '', name);
    const input = element(row, 'input');
    input.type = 'range';
    Object.assign(input, { min, max, step });
    const out = element(row, 'output');
    input.oninput = () => edit({ [key]: input.valueAsNumber }, true);
    input.onchange = flush;
    inputs.push(() => {
      if (input.valueAsNumber !== draft[key]) input.value = draft[key];
      input.disabled = busy || draft.mode === 'off' || (key === 'seconds' && draft.mode === 'static');
      out.textContent = draft[key] + unit;
      input.setAttribute('aria-valuetext', out.textContent);
    });
  }
  const direction = div(panel, 'row');
  element(direction, 'span', '', '流动方向');
  choices(direction, '方向', [['顺时针',false],['逆时针',true]], 'reverse').classList.add('direction');

  const preview = new CSSStyleSheet();
  const keys = ['rail','a','b','tail-a','tail-b','width','period','delay','display','still','flip'];
  function clearPreview() {
    if (document.adoptedStyleSheets.includes(preview))
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== preview);
  }
  function showDraft() {
    const vars = appearance.variables(draft);
    const rules = keys.map(name => {
      const key = '--cg-' + name;
      return key + ':' + (vars[key] || 'initial') + ' !important;';
    });
    preview.replaceSync('[data-composer-surface-variant]{' + rules.join('') + '}');
    if (!document.adoptedStyleSheets.includes(preview))
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, preview];
  }

  let saved = appearance.defaults, draft = saved;
  const edited = new Set();
  let busy = false, deliver = null, pending = null, stopped = false;
  let mounted = false, refreshQueued = false, saveTimer = 0, noteTimer = 0;
  const isOpen = () => panel.matches(':popover-open');
  const differs = value => Object.keys(value).some(key => draft[key] !== value[key]);
  function render(message = '') {
    for (const update of inputs) update();
    reset.disabled = busy || !differs(appearance.defaults);
    refresh.disabled = busy || refreshQueued || pending?.kind === 'status';
    clearTimeout(noteTimer);
    if (pending?.kind === 'save' || differs(saved)) message = '保存中…';
    else if (pending?.kind === 'status') message = '检查中…';
    if (note.textContent !== message) note.textContent = message;
    if (message && !pending && !saveTimer) {
      noteTimer = setTimeout(() => { note.textContent = ''; }, 2400);
    }
  }
  function edit(change, continuous = false) {
    if (stopped || busy || !isOpen()) return;
    const value = appearance.validate({ ...draft, ...change });
    if (!differs(value)) return;
    draft = value;
    for (const key of Object.keys(change)) edited.add(key);
    alert.textContent = '';
    showDraft();
    clearTimeout(saveTimer);
    if (continuous) {
      saveTimer = setTimeout(flush, 220);
      render();
    } else flush();
  }
  // 滑动时只预览，停顿、松手或收起时提交。只允许一个请求在途，保留后续的最新值。
  function flush() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    pump();
  }
  function pump(message = '') {
    if (stopped || !mounted) return;
    if (!pending && !saveTimer && deliver) {
      const fields = [...edited];
      edited.clear();
      if (differs(saved)) return submit({ kind:'save', settings:draft, fields });
      clearPreview();
      if (refreshQueued) {
        refreshQueued = false;
        return submit({ kind:'status' });
      }
    }
    render(message);
  }
  function submit(event) {
    const send = deliver;
    pending = event;
    deliver = null;
    busy = event.kind === 'read';
    render();
    send(event);
  }
  function next(reply) {
    if (stopped) return null;
    return new Promise(resolve => {
      const last = pending;
      pending = null;
      deliver = resolve;
      busy = false;
      if (!mounted) {
        // 连接端明确开始接收操作后才挂载，避免初始化中途卸载留下孤立的按钮。
        window.addEventListener('resize', schedule);
        schedule();
        return;
      }
      trigger.disabled = false;
      let message = '';
      if (last?.kind === 'save') {
        // 写入期间仍可拖动。旧响应只更新已保存的基准，不回写较新的控件值。
        if (reply?.settings) {
          saved = appearance.validate(reply.settings);
          const merged = { ...saved };
          for (const key of edited) merged[key] = draft[key];
          draft = merged;
          if (edited.size) showDraft();
          message = '已保存';
        } else if (edited.size) {
          for (const key of last.fields) edited.add(key);
        } else {
          draft = saved;
          alert.textContent = '未能保存，已恢复上次设置。请重新调整。';
          refreshQueued = false;
        }
      } else if (last?.kind === 'status') {
        if (reply?.status === '运行正常') message = reply.status;
        else alert.textContent = reply?.status || '刷新失败，请重试。';
      } else if (reply?.settings) {
        saved = appearance.validate(reply.settings);
        draft = saved;
      } else if (reply?.error) alert.textContent = reply.error;
      pump(message);
    });
  }
  function place() {
    const rect = trigger.getBoundingClientRect();
    const top = Math.max(8, rect.bottom + 7);
    const width = Math.min(338, window.innerWidth - 20);
    const left = Math.max(10, Math.min(rect.right - width + 4, window.innerWidth - width - 10));
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
    panel.style.maxHeight = Math.max(60, window.innerHeight - top - 12) + 'px';
  }
  function closePanel() {
    alert.textContent = '';
    if (saveTimer) flush();
    trigger.setAttribute('aria-expanded', 'false');
  }
  panel.addEventListener('beforetoggle', e => {
    if (e.newState === 'closed') closePanel();
    else {
      place();
      trigger.setAttribute('aria-expanded', 'true');
      if (deliver && !pending && !saveTimer && !differs(saved)) submit({ kind:'read' });
    }
  });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      panel.hidePopover();
      trigger.focus();
    }
    e.stopPropagation();
  });
  for (const event of ['click','pointerdown','input','change']) panel.addEventListener(event, e => e.stopPropagation());
  trigger.disabled = true;

  // 只跟踪标题栏的结构变化，避开流式回答和输入框的逐字更新。
  const headerSelector = '[data-app-shell-titlebar],[data-app-shell-main-titlebar]';
  const shareSelector = '[data-chat-share-button],button.conversation-header-control:is([aria-label="分享"],[aria-label="共享"],[aria-label="Share" i],[aria-label="Share chat" i],[aria-label="Share conversation" i],[aria-label="分享聊天"],[aria-label="分享对话"])';
  const usageSelector = 'button.conversation-header-control:is([aria-label="查看聊天用量"],[aria-label="View chat usage" i])';
  const groupSelector = '[data-app-shell-header-slot="end"] .inline-flex.gap-toolbar-action,' +
    '[data-app-shell-main-titlebar] > .ms-auto.flex.items-center.gap-toolbar-action';
  let tick = 0;
  function schedule() {
    if (!stopped && !tick) tick = requestAnimationFrame(align);
  }
  const observer = new MutationObserver(schedule);
  const resize = new ResizeObserver(schedule);
  let watched = null;
  function visible(item) {
    if (item.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
    const rect = item.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < 84 &&
      getComputedStyle(item).visibility !== 'hidden';
  }
  function find(selector) {
    return Array.from(document.querySelectorAll(selector)).find(visible);
  }
  function monitor(header) {
    if (header === watched) return;
    watched = header;
    observer.disconnect();
    resize.disconnect();
    if (!header) {
      observer.observe(document, { childList:true, subtree:true });
      return;
    }
    observer.observe(header, { childList:true, subtree:true, attributes:true,
      attributeFilter:['aria-hidden','inert','hidden','aria-label'] });
    resize.observe(header);
    resize.observe(trigger);
    for (let parent = header.parentElement; parent; parent = parent.parentElement)
      observer.observe(parent, { childList:true });
  }
  function align() {
    tick = 0;
    if (stopped) return;
    const anchor = find(shareSelector) || find(usageSelector);
    const group = anchor ? null : find(groupSelector);
    const target = anchor || group;
    const header = target?.closest('[data-app-shell-titlebar]') || target?.closest(headerSelector);
    monitor(header || target?.parentElement || find(headerSelector));
    let row = group, before = group && Array.from(group.children).find(node => node !== host);
    if (anchor) {
      let child = anchor;
      for (let i = 0; child.parentElement && i < 6; i++) {
        const parent = child.parentElement;
        const layout = getComputedStyle(parent);
        if (layout.display.includes('flex') && layout.flexDirection === 'row' &&
            (parent.classList.contains('gap-toolbar-action') ||
             Array.from(parent.children).some(sibling => sibling !== child && sibling !== host))) {
          row = parent;
          before = child;
          break;
        }
        if (parent === header) break;
        child = parent;
      }
      if (!row) { row = anchor.parentElement; before = anchor; }
    }
    if (!row || !before) {
      if (host.parentNode) { closePanel(); host.remove(); }
      return;
    }
    if (host.parentElement !== row || host.nextElementSibling !== before) {
      if (isOpen()) panel.hidePopover();
      closePanel();
      row.insertBefore(host, before);
    }
    if (isOpen()) place();
    if (!mounted && deliver && host.isConnected && visible(host) && visible(trigger)) {
      mounted = true;
      const send = deliver;
      deliver = null;
      send({ kind:'mounted' });
    }
  }
  function dispose() {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    resize.disconnect();
    window.removeEventListener('resize', schedule);
    cancelAnimationFrame(tick);
    clearTimeout(saveTimer);
    clearTimeout(noteTimer);
    clearPreview();
    trigger.disabled = true;
    trigger.hidden = true;
    if (deliver) deliver(null);
    if (isOpen()) panel.hidePopover();
    host.remove();
  }
  return { next, dispose };
}
