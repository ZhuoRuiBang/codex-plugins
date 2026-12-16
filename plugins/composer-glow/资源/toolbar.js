'use strict';

// 在应用主文档的独立环境里运行。按钮、浮层和动效随会话一并清理。
module.exports = function mountToolbar(appearance, css, mountPanel, replacing) {
  if (window !== window.top || !location.href.startsWith('app://-/')) return null;
  const tag = 'data-composer-glow-tool';
  const previous = document.querySelector('[' + tag + ']');
  if (previous && previous !== replacing) return null;
  const host = document.createElement('div');
  host.setAttribute(tag, '');
  host.className = 'pointer-events-auto flex shrink-0 items-center no-drag';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = new CSSStyleSheet();
  style.replaceSync(css);
  shadow.adoptedStyleSheets = [style];
  const { trigger, panel, note, alert, reset, refresh, picker, renderInputs, updateRelease } =
    mountPanel(shadow, appearance, { edit, flush, onRefresh, preview: previewPair, change: changePalette });
  function onRefresh() {
    alert.textContent = '';
    refreshQueued = true;
    flush();
  }

  const preview = new CSSStyleSheet();
  let upgradeRequested = false;
  function setSpeed(speed) {
    saved = { ...saved, speed };
    // 其他窗口或对话刚改过速度。优先保留本窗口正在拖动、等待保存的点。
    if (edited.has('speed') || pending?.fields?.includes('speed')) return;
    draft = { ...draft, speed };
    flow.setSpeed(speed);
    if (mounted) render();
  }
  let pair = null, paletteRequest = null;
  function previewPair(colors) {
    if (stopped) return;
    pair = colors;
    if (pair || differs(saved) || pending?.kind === 'save') showDraft();
    else clearPreview();
  }
  function changePalette(action) {
    return new Promise((resolve, reject) => {
      paletteRequest = { action, resolve, reject };
      flush();
    });
  }
  function clearPreview() {
    flow.setSpeed(saved.speed);
    if (document.adoptedStyleSheets.includes(preview))
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== preview);
    if (!stopped) sending.refresh();
  }
  function showDraft() {
    flow.setSpeed(draft.speed);
    const vars = appearance.variables(pair ? { ...draft, ...pair } : draft);
    const rules = appearance.variableNames.map(name => {
      const key = '--cg-' + name;
      return key + ':' + (vars[key] || 'initial') + ' !important;';
    });
    preview.replaceSync('[data-composer-surface-variant]{' + rules.join('') + '}');
    if (!document.adoptedStyleSheets.includes(preview))
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, preview];
    sending.refresh();
  }

  let saved = appearance.defaults, draft = saved;
  const edited = new Set();
  let busy = false, deliver = null, pending = null, stopped = false;
  let mounted = false, refreshQueued = false, saveTimer = 0, noteTimer = 0;
  const isOpen = () => panel.matches(':popover-open');
  const differs = value => appearance.differs(draft, value);
  // 复用现有消息通道。等浮层和一次性动效空闲，不等任务结束，也不要求清空草稿。
  function canUpgrade() {
    return !stopped && !isOpen() && !pending && !saveTimer && !paletteRequest &&
      !edited.size && !differs(saved) && !sending.busy;
  }
  function offerUpgrade() {
    if (!upgradeRequested || !deliver || !canUpgrade()) return;
    upgradeRequested = false;
    trigger.disabled = true;
    const send = deliver;
    deliver = null;
    send({ kind:'upgrade' });
  }
  function requestUpgrade(info) {
    upgradeRequested = true;
    updateRelease(info, true);
    offerUpgrade();
  }
  function replace(create) {
    // 消息往返期间可能又开始输入。新控件在脱离文档时初始化成功后再释放旧控件。
    if (!canUpgrade()) {
      upgradeRequested = true;
      return null;
    }
    const replacement = create(host);
    if (!['next','setSpeed','requestUpgrade','replace','dispose'].every(key => typeof replacement?.[key] === 'function')) {
      replacement?.dispose?.();
      return null;
    }
    dispose();
    return replacement;
  }
  function render(message = '') {
    renderInputs(draft, busy);
    reset.disabled = busy || !!paletteRequest || !differs(appearance.defaults);
    refresh.disabled = busy || refreshQueued || pending?.kind === 'status';
    clearTimeout(noteTimer);
    if (pending?.kind === 'save' || paletteRequest || differs(saved)) message = '保存中…';
    else if (pending?.kind === 'status') message = '检查中…';
    if (note.textContent !== message) note.textContent = message;
    if (message && !pending && !saveTimer) {
      noteTimer = setTimeout(() => { note.textContent = ''; }, 2400);
    }
  }
  function edit(change, continuous = false, confirmed = false) {
    if (stopped || busy || (!isOpen() && !confirmed)) return;
    const value = appearance.validate({ ...draft, ...change });
    if (!differs(value)) return;
    draft = value;
    const fields = Object.keys(change);
    for (const key of fields) edited.add(key);
    alert.textContent = '';
    // 拖动曲线只更新光点的关键帧，避免反复替换文档样式表。
    if (fields.length === 1 && fields[0] === 'speed') flow.setSpeed(draft.speed);
    else showDraft();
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
      if (!pair) clearPreview();
      if (paletteRequest) return submit({ kind:'palette', action:paletteRequest.action });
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
    busy = event.kind === 'read' || event.kind === 'palette';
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
        setSpeed(reply.speed);
        // 连接端明确开始接收操作后才挂载，避免初始化中途卸载留下孤立的按钮。
        window.addEventListener('resize', schedule);
        schedule();
        offerUpgrade();
        return;
      }
      trigger.disabled = false;
      if (reply?.release) updateRelease(reply.release, upgradeRequested);
      if (reply?.palettes) picker.setList(reply.palettes);
      if (reply?.paletteError) picker.showError(reply.paletteError);
      let message = '';
      if (last?.kind === 'palette') {
        if (reply?.result) {
          paletteRequest.resolve(reply.result);
          message = last.action.type === 'add' ? '已保存' : '已移除';
        } else paletteRequest.reject(new Error(reply?.error || '未能保存自定义配色。'));
        paletteRequest = null;
      } else if (last?.kind === 'save') {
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
      offerUpgrade();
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
    picker.cancel();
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
  panel.addEventListener('toggle', offerUpgrade);
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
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
    sending.dispose();
    flow.dispose();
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
  // 其他组件初始化成功后，再接管文档上的动效事件。
  const flow = watchGlowFlow(appearance, offerUpgrade);
  let sending;
  try { sending = watchGlowSend(appearance, flow, document, { idle:offerUpgrade }); }
  catch (error) { flow.dispose(); throw error; }
  return { next, setSpeed, requestUpgrade, replace, dispose };
};
