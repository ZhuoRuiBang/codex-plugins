'use strict';

// 在应用主文档的独立环境里运行。按钮、浮层和动效随会话一并清理。
module.exports = function mountToolbar(appearance, css, replacing, startIntro, paused = false) {
  if (window !== window.top || !location.href.startsWith('app://-/')) return null;
  // 管道会话重连时，同一隔离环境里可能还留着已经失联的按钮和监听器。
  // 热更新由 replace 在新控件初始化成功后交接，不能提前移除。
  const owner = Symbol.for('ComposerGlowControls.owner');
  if (!replacing) globalThis[owner]?.dispose();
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
  // 启动时仅挂载入口和空浮层。第一次读取设置时才接收配色器、曲线和其他控件。
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'trigger';
  const displayName = 'Composer Glow · Codex 流光';
  const pressureNote = '内存紧张，特效已暂停';
  trigger.setAttribute('aria-label', '打开 ' + displayName + ' 设置');
  function showPressure() {
    host.toggleAttribute('data-cg-paused', paused);
    trigger.title = paused ? displayName + ' · ' + pressureNote : displayName;
  }
  showPressure();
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

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.popover = 'auto';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', displayName + ' 设置');
  shadow.append(trigger, panel);
  trigger.popoverTargetElement = panel;
  let controls, release, preview, settingsIssue;
  function onRefresh() {
    controls.alert.textContent = '';
    refreshQueued = true;
    flush();
  }
  let versionRequest, checkToken = 0, checkTimer = 0;
  function onCheck(version) {
    versionRequest = version ? { kind:'installVersion', version } : { kind:'checkVersion' };
    flush();
  }
  function versionResult(token, info, local) {
    if (stopped || token !== checkToken || !checkTimer) return;
    clearTimeout(checkTimer);
    checkTimer = 0;
    if (local) {
      release = local;
      controls.updateRelease(release, upgradeRequested);
    }
    controls.showVersion(info);
    // 用户收起浮层后安装继续。失败信息保留到下次打开，便于重试。
    if (!isOpen() && !info?.error) controls.clearResult();
  }

  let upgradeRequested = false;
  function setSpeed(speed) {
    syncAppearance({ ...saved, speed });
  }
  function setDraft(next, local = false) {
    // 速度和加载效果由各自的绘制模块接收，不需要替换文档样式表。
    const restyle = appearance.styleDiffers(draft, next);
    draft = next;
    if (!flow) return;
    if (restyle && (local || (preview && document.adoptedStyleSheets.includes(preview)))) showDraft();
    else {
      flow.setSpeed(draft.speed);
      loading.update(draft);
    }
  }
  function syncAppearance(settings) {
    if (stopped) return;
    // 其他窗口或对话改了设置。只保留本窗口正在编辑、等待保存的字段。
    saved = appearance.validate(settings);
    const merged = { ...saved };
    for (const key of pending?.fields || []) merged[key] = draft[key];
    for (const key of edited) merged[key] = draft[key];
    setDraft(merged);
    if (mounted) render();
  }
  let pair = null, paletteRequest = null;
  function previewPair(colors) {
    if (stopped) return;
    pair = colors;
    controls.setEffectColors(pair || draft);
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
    if (preview && document.adoptedStyleSheets.includes(preview)) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== preview);
      if (!stopped) sending?.refresh();
    }
    if (!stopped && flow) {
      flow.setSpeed(saved.speed);
      loading.update(saved);
    }
  }
  function showDraft() {
    if (!flow) return;
    flow.setSpeed(draft.speed);
    preview ??= new CSSStyleSheet();
    const value = pair ? { ...draft, ...pair } : draft;
    const vars = appearance.variables(value);
    const rule = name => {
      const key = '--cg-' + name;
      return key + ':' + (vars[key] || 'initial') + ' !important;';
    };
    // 只给装饰层换色，避免整段对话继承预览变量。动效开关须让系统和客户端的减弱动效优先。
    preview.replaceSync('[data-composer-surface-variant],.cg-window-frame{' + appearance.variableNames.map(rule).join('') + '}' +
      '.cg-opening{' + ['a','b','display'].map(rule).join('') + '}' +
      '@media (prefers-reduced-motion:no-preference) and (update:fast){' +
      ':root:not([data-reduced-motion="true"]) .cg-opening{' + rule('still') + '}}');
    if (!document.adoptedStyleSheets.includes(preview))
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, preview];
    sending.refresh();
    loading.update(value);
  }

  let saved = appearance.defaults, draft = saved;
  const edited = new Set();
  let busy = false, deliver = null, pending = null, stopped = false;
  let mounted = false, refreshQueued = false, saveTimer = 0, noteTimer = 0;
  let flightSamples = 0, flightUntil = 0, readQueued = false;
  const flightReports = [];
  function flushFlightReport() {
    if (!stopped && mounted && deliver && !pending && !saveTimer && flightReports.length) {
      submit({ kind:'flightStats', stats:flightReports.shift() });
    }
  }
  const isOpen = () => panel.matches(':popover-open');
  const differs = value => appearance.differs(draft, value);
  // 复用现有消息通道。等浮层和一次性动效空闲，不等任务结束，也不要求清空草稿。
  function canUpgrade() {
    return !stopped && !isOpen() && !pending && !saveTimer && !paletteRequest &&
      !edited.size && !differs(saved) && !sending?.busy;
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
    release = info;
    controls?.updateRelease(info, true);
    offerUpgrade();
  }
  function replace(create) {
    // 消息往返期间可能又开始输入。新控件在脱离文档时初始化成功后再释放旧控件。
    if (!canUpgrade()) {
      upgradeRequested = true;
      return null;
    }
    const replacement = create(host, undefined, paused);
    if (!['next','setSpeed','requestUpgrade','replace','dispose'].every(key => typeof replacement?.[key] === 'function')) {
      replacement?.dispose?.();
      return null;
    }
    dispose();
    return replacement;
  }
  function render(message = '') {
    if (!controls) return;
    const { renderInputs, reset, refresh, note } = controls;
    renderInputs(draft, busy || !!settingsIssue);
    controls.setEffectColors(pair || draft);
    reset.disabled = busy || !!paletteRequest || (settingsIssue
      ? !settingsIssue.canReset || pending?.kind === 'save' : !differs(appearance.defaults));
    refresh.disabled = busy || refreshQueued || pending?.kind === 'status';
    clearTimeout(noteTimer);
    if (pending?.kind === 'save' || paletteRequest || differs(saved)) message = '保存中…';
    else if (pending?.kind === 'status') message = '检查中…';
    const status = message || (paused ? pressureNote : '');
    if (note.textContent !== status) note.textContent = status;
    if (message && !pending && !saveTimer) {
      noteTimer = setTimeout(() => { note.textContent = paused ? pressureNote : ''; }, 2400);
    }
  }
  function edit(change, continuous = false, confirmed = false) {
    if (stopped || busy || (!isOpen() && !confirmed)) return;
    const value = appearance.validate({ ...draft, ...change });
    // 读取损坏时窗口可能已在用默认外观，仍需把用户确认的完整默认值写回磁盘。
    if (!differs(value) && !(settingsIssue?.canReset && change === appearance.defaults)) return;
    const fields = Object.keys(change);
    for (const key of fields) edited.add(key);
    controls.alert.textContent = '';
    setDraft(value, true);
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
      if (differs(saved) || (settingsIssue?.canReset && fields.length === Object.keys(appearance.defaults).length))
        return submit({ kind:'save', settings:draft, fields });
      if (!pair) clearPreview();
      if (paletteRequest) return submit({ kind:'palette', action:paletteRequest.action });
      if (refreshQueued) {
        refreshQueued = false;
        return submit({ kind:'status' });
      }
      if (versionRequest) {
        const action = versionRequest;
        versionRequest = null;
        const token = ++checkToken;
        // 安装需要刷新市场并等待辅助程序就绪。只为这次操作设置超时，不轮询。
        checkTimer = setTimeout(() => versionResult(token, action.version
          ? { error:'更新超时，请重新检查' } : { error:'检查超时，请重试' }), action.version ? 75000 : 11000);
        return submit({ ...action, token });
      }
    }
    render(message);
    flushFlightReport();
  }
  function submit(event) {
    const send = deliver;
    pending = event;
    deliver = null;
    busy = event.kind === 'read' || event.kind === 'palette';
    if (event.kind !== 'flightStats') render();
    send(event);
  }
  function next(reply, mountPanel, extraCss) {
    if (stopped) return null;
    return new Promise(resolve => {
      const last = pending;
      pending = null;
      deliver = resolve;
      busy = false;
      if (!mounted) {
        // 隐藏回执往返期间窗口可能已恢复。沿用初始化时的设置和监听器。
        if (last?.kind === 'startupVisibility') {
          visibility();
          return offerUpgrade();
        }
        flightSamples = reply.flightSamples || 0;
        flightUntil = reply.flightUntil || 0;
        syncAppearance(reply.settings);
        // 初始化与收到第一次回复之间，其他窗口也可能切换模式。
        sending?.refresh();
        // 连接端明确开始接收操作后才挂载，避免初始化中途卸载留下孤立的按钮。
        window.addEventListener('resize', schedule);
        window.addEventListener('focus', schedule);
        document.addEventListener('visibilitychange', visibility);
        visibility();
        offerUpgrade();
        return;
      }
      trigger.disabled = false;
      if (shown !== lastShown) queueMicrotask(reportVisibility);
      if (mountPanel && !controls) {
        try {
          panel.replaceChildren();
          style.replaceSync(css + '\n' + extraCss);
          controls = mountPanel(panel, appearance, {
            edit, flush, onRefresh, onCheck, preview:previewPair, change:changePalette, svg, arc
          });
        } catch {
          // 设置加载失败只影响浮层。保留动效和消息通道，允许再次打开时重试。
          panel.textContent = '设置加载失败，请重新打开。';
          offerUpgrade();
          return;
        }
      }
      if (reply?.release) release = reply.release;
      if (release && (reply?.release || mountPanel)) controls?.updateRelease(release, upgradeRequested);
      if (reply?.palettes) controls.picker.setList(reply.palettes);
      if (reply?.paletteError) controls.picker.showError(reply.paletteError);
      if (controls && reply?.settingsIssue !== undefined) {
        settingsIssue = reply.settingsIssue;
        controls.showSettingsIssue(settingsIssue);
      }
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
          setDraft(merged);
          message = reply.temporary ? '发射效果仅本次生效' : '已保存';
        } else if (edited.size) {
          for (const key of last.fields) edited.add(key);
        } else {
          setDraft(saved);
          const error = reply?.error || '未能保存，请刷新后重试。';
          controls.alert.textContent = settingsIssue?.message.startsWith(error) ? '' : error;
          refreshQueued = false;
        }
      } else if (last?.kind === 'checkVersion' || last?.kind === 'installVersion') {
        if (reply?.error) versionResult(last.token, { error:reply.error });
      } else if (last?.kind === 'status') {
        if (reply?.status === '运行正常') message = paused || settingsIssue ? '' : reply.status;
        else controls.alert.textContent = reply?.status || '刷新失败，请重试。';
      } else if (reply?.settings) {
        saved = appearance.validate(reply.settings);
        draft = saved;
      } else if (reply?.error && controls) controls.alert.textContent = reply.error;
      // 单纯回收计时不刷新动效样式。往返期间如有设置操作，仍按原顺序处理。
      if (readQueued) {
        readQueued = false;
        if (isOpen() && !saveTimer && !edited.size && !differs(saved))
          return submit({ kind:'read', init:!controls });
      }
      if (last?.kind === 'flightStats' && !edited.size && !refreshQueued && !paletteRequest && !versionRequest)
        flushFlightReport();
      else pump(message);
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
    panel.style.setProperty('--panel-space', Math.max(60, window.innerHeight - top - 12) + 'px');
  }
  function closePanel() {
    if (controls) {
      controls.alert.textContent = '';
      controls.clearResult();
      controls.picker.cancel();
    }
    if (saveTimer) flush();
    trigger.setAttribute('aria-expanded', 'false');
  }
  panel.addEventListener('beforetoggle', e => {
    if (e.newState === 'closed') closePanel();
    else {
      place();
      trigger.setAttribute('aria-expanded', 'true');
      if (pending?.kind === 'flightStats' || pending?.kind === 'visibility') {
        readQueued = true;
        if (!controls) panel.textContent = '正在读取设置…';
      } else if (deliver && !pending && !saveTimer && !differs(saved)) {
        if (!controls) panel.textContent = '正在读取设置…';
        submit({ kind:'read', init:!controls });
      }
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
  const groupSelector = '[data-app-shell-header-slot="end"] [data-app-shell-control-edge] > .inline-flex,' +
    '[data-app-shell-header-slot="end"] .inline-flex.gap-toolbar-action,' +
    '[data-app-shell-main-titlebar] > .ms-auto.flex.items-center,' +
    '[data-app-shell-floating-page-actions][data-app-shell-focus-area="main"]';
  let tick = 0, retry = 0, backoff = 150;
  let lastShown = false, shown = false;
  // 沿用设置通道，在一次操作结束后补发最新状态，不覆盖正在保存的草稿。
  function reportVisibility() {
    if (!mounted || stopped || !deliver || pending || shown === lastShown) return;
    lastShown = shown;
    submit({ kind:'visibility', shown });
  }
  function checkEntry() {
    shown = host.isConnected && visible(host) && visible(trigger);
    if (shown) {
      clearTimeout(retry);
      retry = 0;
      backoff = 150;
    } else if (!retry) {
      // 标题栏可能只变了布局，或在另一个容器中出现。入口可见后立即停止重查。
      retry = setTimeout(() => {
        retry = 0;
        backoff = Math.min(backoff * 2, 30000);
        schedule();
      }, backoff);
    }
    if (mounted) return reportVisibility();
    if (!shown || !deliver) return;
    mounted = true;
    lastShown = true;
    const send = deliver;
    deliver = null;
    send({ kind:'mounted' });
  }
  function schedule() {
    if (!stopped && !document.hidden && !tick) tick = requestAnimationFrame(align);
  }
  const observer = new MutationObserver(records => {
    // 窗口的发射画布和消息里的绕边层都不影响标题栏位置。
    for (const record of records) {
      if (record.type === 'childList' &&
          [...record.addedNodes, ...record.removedNodes].every(el => el.matches?.('.cg-flight,.cg-message-pass'))) continue;
      return schedule();
    }
  });
  const resize = new ResizeObserver(schedule);
  let watched, startupHidden = false;
  function visibility() {
    // 定位入口前也要报告隐藏状态。回执还在途中时，next 会再核对一次。
    if (!mounted && deliver && startupHidden !== document.hidden) {
      startupHidden = document.hidden;
      submit({ kind:'startupVisibility', hidden:startupHidden });
    }
    // 隐藏期间保留设置和消息通道，只暂停标题栏定位。返回时重新找当前页的入口。
    if (!document.hidden) { backoff = 150; return schedule(); }
    clearTimeout(retry);
    retry = 0;
    cancelAnimationFrame(tick);
    tick = 0;
    observer.disconnect();
    resize.disconnect();
    watched = undefined;
  }
  function visible(item, allowEmpty = false) {
    if (item.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
    const rect = item.getBoundingClientRect();
    return (rect.width > 0 || allowEmpty) && rect.height > 0 && rect.bottom > 0 && rect.top < 84 &&
      (rect.left < window.innerWidth || (allowEmpty && rect.left === window.innerWidth)) && rect.right > 0 &&
      getComputedStyle(item).visibility !== 'hidden';
  }
  function find(selector) {
    return Array.from(document.querySelectorAll(selector)).find(item => visible(item));
  }
  function monitor(header = null) {
    if (header === watched) return;
    watched = header;
    observer.disconnect();
    resize.disconnect();
    if (!header) {
      observer.observe(document, { childList:true, subtree:true });
      return;
    }
    observer.observe(header, { childList:true, subtree:true, attributes:true,
      attributeFilter:['aria-hidden','inert','hidden','aria-label','class'] });
    resize.observe(header);
    resize.observe(trigger);
    for (let parent = header.parentElement; parent; parent = parent.parentElement)
      observer.observe(parent, { childList:true });
  }
  function align() {
    tick = 0;
    if (stopped || document.hidden) return;
    const anchor = find(shareSelector) || find(usageSelector);
    // 对话页可能隐藏分享、用量和整组操作。优先沿用原按钮位置，空行也能放入圆环。
    const group = anchor ? null : Array.from(document.querySelectorAll(groupSelector))
      .find(item => visible(item, true) && getComputedStyle(item).display.includes('flex'));
    const main = anchor || group ? null : find('[data-app-shell-main-titlebar]');
    const target = anchor || group || main;
    const header = target?.closest('[data-app-shell-titlebar]') || target?.closest(headerSelector);
    const bar = header || target?.parentElement || find(headerSelector);
    // 主窗口只挂一圈。标题栏换页或暂时收起时保留它，避免随对话重建。
    if (flow && !flow.frame.isConnected && document.body && (bar || document.querySelector('[data-app-shell-frame]')))
      document.body.append(flow.frame);
    monitor(bar);
    let row = group || main;
    let before = group ? Array.from(group.children).find(node => node !== host) ?? null : null;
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
    if (!row) {
      if (host.parentNode) { closePanel(); host.remove(); }
      return checkEntry();
    }
    host.style.marginInlineStart = main ? 'auto' : '';
    if (host.parentElement !== row || host.nextElementSibling !== before) {
      if (isOpen()) panel.hidePopover();
      closePanel();
      row.insertBefore(host, before);
    }
    if (isOpen()) place();
    checkEntry();
  }
  function dispose() {
    if (stopped) return;
    stopped = true;
    if (globalThis[owner]?.dispose === dispose) delete globalThis[owner];
    stopEffects();
    observer.disconnect();
    resize.disconnect();
    clearTimeout(retry);
    window.removeEventListener('focus', schedule);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('visibilitychange', visibility);
    cancelAnimationFrame(tick);
    clearTimeout(saveTimer);
    clearTimeout(noteTimer);
    clearTimeout(checkTimer);
    clearPreview();
    trigger.disabled = true;
    trigger.hidden = true;
    if (deliver) deliver(null);
    if (isOpen()) panel.hidePopover();
    host.remove();
  }
  const feedback = {
    idle:offerUpgrade,
    beginProbe(start) {
      if (!flightSamples || Date.now() >= flightUntil) return;
      flightSamples--;
      return { start, stats:{}, report(stats) {
        flightReports.push(stats);
        flushFlightReport();
      } };
    },
    renderer(mode) {
      const label = mode === 'hybrid' ? '混合绘制' : mode === 'worker' ? '独立线程' : '兼容模式';
      trigger.title = displayName + ' · 上次发送使用' + label;
    },
    previewMotion() {
      if (preview && document.adoptedStyleSheets.includes(preview)) return draft.mode === 'animated';
    }
  };
  let flow, sending, loading, intro;
  function stopEffects() {
    intro?.abort();
    loading?.dispose();
    sending?.dispose();
    flow?.dispose();
    intro = loading = sending = flow = null;
  }
  function startEffects(resuming) {
    try {
      flow = watchGlowFlow(appearance, offerUpgrade);
      sending = watchGlowSend(appearance, flow, document, feedback);
      loading = watchGlowLoading({ flow, skipExisting:resuming });
      if (resuming) {
        if (pair || differs(saved) || pending?.kind === 'save') showDraft();
        else setDraft(draft);
        schedule();
      }
    } catch (error) {
      stopEffects();
      throw error;
    }
  }
  // 暂停期间仍可保存设置。恢复只接管接下来的输入和加载，不重播开场。
  function setMemoryPressure(value) {
    if (stopped || paused === value) return;
    if (value) {
      stopEffects();
      clearPreview();
      preview = null;
    } else {
      startEffects(true);
    }
    paused = value;
    showPressure();
    if (isOpen()) render();
  }
  if (!paused) startEffects(false);
  // 启动页的结构可能随客户端版本变化。动效不可用时保留原图标和输入框功能。
  try {
    if (flow) intro = startIntro?.({ ...appearance.defaults, onImpact:at => flow?.showIntroBreath(undefined, at) });
  } catch {}
  function refreshMotion() {
    intro?.abort();
    flow?.stopIntroBreath();
    sending?.refresh();
  }
  const controller = { next, setSpeed, syncAppearance, refreshMotion, setMemoryPressure, requestUpgrade, versionResult, replace, dispose };
  globalThis[owner] = controller;
  return controller;
};
