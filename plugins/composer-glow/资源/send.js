'use strict';

// 只监听当前编辑区，不拦截按键、改变焦点或代替应用发消息。
function watchGlowSend(appearance, flow, root = document, feedback = {}) {
  const surfaceSelector = '[data-composer-surface-variant]:not([data-composer-appearance="discussion"])';
  const editorSelector = 'textarea,[contenteditable="true"]';
  const sendSelector = [
    'button[data-cg-send]', 'button[aria-label="发送"]', 'button[aria-label="Send" i]',
    'button[aria-label="发送消息"]', 'button[aria-label="Send message" i]',
    'button.size-token-button-composer.bg-composer-primary.text-composer-primary',
    '[data-composer-trailing-controls] button[type="submit"]'
  ].join(',');
  const queueSelector = '[data-composer-rail-item="present"] button:is(' +
    '[aria-label="删除排队的消息"],[aria-label="Delete queued message" i],' +
    '[aria-label="刪除已加入佇列的訊息"],[aria-label="刪除已排入佇列的訊息"])';
  const hidden = '[hidden],[aria-hidden="true"],[data-codex-inactive-chat-pane]';
  const inactive = hidden + ',[inert]';
  const motion = matchMedia('screen and (forced-colors:none) and (prefers-reduced-motion:no-preference) and (update:fast)');
  const events = new AbortController();
  const options = { capture:true, passive:true, signal:events.signal };
  let segmenter;
  let editor, surface, button, charge, composition, edit, count = 0, frame = 0;
  let armed, pending, deferred = 0, pasteUntil = 0, factor = 1;
  const flights = new Set();

  function size(text) {
    if (!text) return 0;
    if (/^[\x00-\x7f\u3000-\u9fff\uff01-\uff60]*$/.test(text)) return text.replace(/\s+/g, '').length;
    let n = 0;
    segmenter ??= new Intl.Segmenter('zh', { granularity:'grapheme' });
    for (const part of segmenter.segment(text)) if (/[^\s\u200b\ufeff]/.test(part.segment)) n++;
    return n;
  }
  const contents = field => field.value ?? field.textContent;
  const measure = field => size(contents(field));
  const enabled = el => motion.matches && !document.hidden && document.documentElement.dataset.reducedMotion !== 'true'
    && getComputedStyle(el).getPropertyValue('--cg-still').trim() !== 'none';
  function sendButton(el, task = flow.taskButton(el)) {
    if (task) return flow.isFollowUp(task) ? task : null;
    for (const candidate of el.querySelectorAll(sendSelector)) {
      if (candidate.closest(inactive) || candidate.matches('[data-composer-voice-start],[aria-busy="true"],.bg-neutral-solid') ||
          /^(停止|继续|排队|加入佇列|引导|引導|stop|resume|queue|steer)/i.test(candidate.ariaLabel || '')) continue;
      if (candidate.getClientRects().length && getComputedStyle(candidate).visibility === 'visible') return candidate;
    }
  }
  function findEditor(box) {
    return Array.from(box.querySelectorAll(editorSelector)).find(el =>
      el.closest('[data-composer-input]') && !el.closest(inactive) && el.getClientRects().length);
  }
  function dropCharge() {
    charge?.dispose();
    armed = charge = button = null;
  }
  function detach() {
    changes.disconnect();
    cancelAnimationFrame(frame);
    dropCharge();
    editor = surface = composition = edit = null;
    pasteUntil = deferred = count = frame = 0;
    feedback.idle?.();
  }
  function cancelSend() {
    pending?.finish();
    for (const stop of flights) stop();
    flow.stopPasses();
  }
  function beginEdit() {
    // 上一条已经清稿时，新一轮输入不应撤掉正在等气泡就位的发送。
    if (pending && !pending.cleared()) pending.finish();
  }
  function reset() {
    cancelSend();
    detach();
    feedback.charge?.(0);
  }
  function bind(field, initial = true) {
    if (!field) return false;
    if (field === editor) return true;
    if (!field.matches?.(editorSelector) || !field.closest('[data-composer-input]') || !root.contains(field)) return false;
    const box = field.closest(surfaceSelector);
    if (!box || field.closest(inactive) || !enabled(box)) return false;
    detach();
    editor = field;
    surface = box;
    count = initial ? measure(field) : 0;
    // 只观察当前输入框。兼容编辑器自己处理的粘贴、退格和按钮替换。
    changes.observe(box, { childList:true, subtree:true, characterData:true,
      attributeFilter:['aria-label', 'aria-busy', 'data-composer-voice-start', 'hidden', 'disabled', 'inert'] });
    return true;
  }
  function refresh() {
    if (events.signal.aborted) return;
    if (!editor && !bind(root === document ? document.activeElement : findEditor(root))) return;
    if (!frame) frame = requestAnimationFrame(sync);
  }
  const changes = new MutationObserver(records => {
    // 富文本编辑器可自行处理粘贴，只变更编辑区节点，不派发 input。
    if (pasteUntil && performance.now() < pasteUntil &&
        records.some(r => r.type !== 'attributes' && editor.contains(r.target))) edit = 'paste';
    refresh();
  });
  function sync() {
    frame = 0;
    if (!surface.isConnected || !surface.contains(editor)) return detach();
    if (!enabled(surface)) return reset();
    // Codex 提交追问时会短暂禁用输入框，再清稿并恢复。保留提交前的按钮和气泡快照。
    if (surface.inert && (pending || armed?.queue)) {
      if (!pending && count && !composition && edit !== 'delete') waitForBubble(button, count, armed);
      return;
    }
    if (editor.closest(inactive)) return detach();
    const next = composition ? composition.base + composition.size : measure(editor);
    // 粘贴替换选区时字数可能不变甚至减少，吸入只触发一次，蓄力按最终字数计算。
    const pasting = pasteUntil > 0 && performance.now() < pasteUntil;
    const pasted = next > 0 && (edit === 'paste' || (pasting && next !== count));
    if (!pasting || pasted) pasteUntil = 0;
    let delta = 0;
    if (pasted) delta = 1;
    else if (edit === 'delete') delta = Math.min(0, next-count);
    else if (edit === 'insert') delta = Math.max(0, next-count);
    // 宿主快捷键可能在捕获阶段就清稿。沿用蓄力时的快照，仍需匹配新气泡。
    if (!next && count && armed && !pending && !composition && !pasting && edit !== 'delete' && armed.page === location.pathname)
      waitForBubble(button, count, armed);
    count = next;
    edit = null;
    feedback.charge?.(count);
    // 删空后原按钮可能已换成语音按钮，仍从上次的位置完成最后一次散开。
    if (!count) {
      armed = null;
      deferred = 0;
      if (pending) dropCharge();
      else charge?.update(0, delta);
      return;
    }
    // 停止按钮只定位光点。排队和引导也能发送，切换时重新记录发送前的目标。
    const running = flow.taskButton(surface);
    const sender = sendButton(surface, running);
    const current = sender || running;
    if (!current) {
      dropCharge();
      // 空框从语音切换到发送可能晚一帧，保留首字的吸入。
      if (delta > 0) deferred = performance.now() + (pasted ? 1000 : 250);
      return;
    }
    if (charge && !charge.follow(current)) dropCharge();
    button = current;
    charge ??= createGlowCharge(current, factor);
    if (!sender) armed = null;
    else if (root === document && !composition && !pending && (!armed || !!armed.queue !== !!running))
      armed = snapshot(sender);
    charge.update(count, delta || (performance.now() < deferred ? 1 : 0), pasted);
    deferred = 0;
  }

  // 读取输入框实际生效的颜色，包括浮层未保存的试色和备用面板里的局部变量。
  function palette(box) {
    const style = getComputedStyle(box);
    const variable = name => style.getPropertyValue('--cg-' + name).trim();
    const color = (key, fallback) => /^#[0-9a-f]{6}$/i.test(variable(key)) ? variable(key) : fallback;
    let first = color('ice', appearance.defaults.first), second = color('lilac', appearance.defaults.second);
    if (variable('flip') === 'scaleX(-1)') [first, second] = [second, first];
    const width = parseFloat(variable('width')) || appearance.defaults.width;
    return { first, second, width, beam:color('beam', first), center:color('center', '#ffffff') };
  }
  function launch(box, source, getBubble, power, colors) {
    const release = () => box.removeAttribute('data-cg-launch');
    const stop = launchGlowFlight(source, getBubble, power, colors, now => {
      release();
      flow.pass(getBubble, colors, now);
      feedback.impact?.();
    }, () => { release(); flights.delete(stop); feedback.idle?.(); }, factor);
    flights.add(stop);
  }
  const turn = bubble => bubble.closest('[data-turn-key]')?.dataset.turnKey || bubble;
  // 同一轮可以追加用户消息。只记轮次和气泡数，虚拟列表重建旧节点不算发送。
  function scanBubbles(existing, preferred) {
    const counts = new Map();
    let latest;
    for (const el of root.querySelectorAll('[data-user-message-bubble]')) {
      if (el.closest(inactive)) continue;
      const key = turn(el), index = (counts.get(key) || 0) + 1;
      counts.set(key, index);
      if (!existing || index <= (existing.get(key) || 0)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || getComputedStyle(el).visibility !== 'visible') continue;
      if (key === preferred) return el;
      latest = el;
    }
    return existing ? latest : counts;
  }
  // 队列可能同时有多条消息。只看行节点，不读取排队内容，也不把整块队列当气泡。
  function queueRows() {
    const rows = [];
    for (const button of root.querySelectorAll(queueSelector)) {
      const row = button.closest('[data-composer-rail-item] .group.flex.items-center.justify-between');
      if (row && !row.closest(inactive)) rows.push(row);
    }
    return rows;
  }
  function snapshot(sender) {
    const queue = flow.isFollowUp(sender) ? queueRows() : null;
    return { existing:scanBubbles(), queue, page:location.pathname, source:sender.getBoundingClientRect() };
  }
  function submit(sender) {
    if (!sender || sender.disabled || sender.ariaDisabled === 'true' || sender.ariaBusy === 'true' ||
        sender.closest(inactive) || composition || !enabled(surface)) return;
    const power = measure(editor);
    if (power) waitForBubble(sender, power, snapshot(sender));
  }
  function waitForBubble(sender, power, { existing, queue, page, source }) {
    if (!source.width || !source.height) return;
    const field = editor, box = surface, colors = palette(box);
    const body = box.hasAttribute('data-composer-overflow') ? box :
      box.querySelector('[data-composer-body][data-composer-layout]') || box;
    // 回车和点击可能对应同一次提交。替换未确认的等待，已发射的光束继续飞向各自的气泡。
    pending?.finish();
    armed = null;
    let tick, target, clip, previousBottom, settleUntil, launchPage, sample;
    let draftCleared = false, changed = false;
    function cleared() {
      if (!draftCleared && (!field.isConnected || !/[^\s\u200b\ufeff]/.test(contents(field)))) {
        draftCleared = true;
        if (editor === field) dropCharge();
      }
      return draftCleared;
    }
    function locate() {
      // 追问可能直接进入当前轮，也可能先在输入框上方排队。每次发送只发射一次。
      let next;
      if (queue) {
        const rows = queueRows();
        if (rows.length > queue.length) next = rows.findLast(row => !queue.includes(row));
      }
      next ||= scanBubbles(existing, target && turn(target));
      if (next !== target) {
        target = next;
        clip = target?.closest('[data-composer-rail-item] .vertical-scroll-fade-mask.scrollbar-stable');
        previousBottom = null;
        settleUntil = performance.now() + 450;
      }
      return target;
    }
    // 提交中的临时气泡可能被正式气泡替换，只在节点被换掉或隐藏时重新定位。
    function targetRect() {
      if (!target?.isConnected || target.closest(inactive + ',[data-composer-rail-item="exiting"]')) return;
      const rect = target.getBoundingClientRect();
      if (rect.width && rect.height) return rect;
    }
    // 每次发送独立缓存。光束、命中粒子和绕边在同一帧共用一次布局读取。
    function getBubble(now) {
      if (location.pathname !== launchPage) return;
      if (now == null || now === sample.time) return sample;
      const rect = targetRect() || (locate() && targetRect());
      if (!rect) return;
      sample = { time:now, target, rect };
      return sample;
    }
    function check() {
      tick = 0;
      if (((existing.size || queue) && location.pathname !== page) ||
          box.matches(hidden) || box.parentElement?.closest(inactive)) return finish();
      // 只等待本输入框的临时锁解除。下面的观察器会在 inert 移除时再次检查。
      if (box.inert) return;
      if (!cleared()) return;
      const recheck = changed && target;
      changed = false;
      let rect = targetRect();
      if (!rect && (!target?.isConnected || recheck || performance.now() >= settleUntil)) {
        if (locate()) rect = targetRect();
      }
      if (!rect) {
        if (target && performance.now() < settleUntil) schedule();
        return;
      }
      // 长草稿清空后输入框会收起，原按钮也可能被停止按钮替换。
      const anchor = flow.taskButton(box) || sender;
      const latest = anchor.getBoundingClientRect();
      const origin = latest.width && latest.height ? latest : source;
      // 插入时气泡可能仍在输入框后面。等自动滚动把底边露出来，再确认一帧。
      const bounds = clip?.getBoundingClientRect();
      const top = bounds ? bounds.bottom + 1 : body.getBoundingClientRect().top;
      const limit = Math.min(origin.top - 12, top > 0 ? top : innerHeight);
      if (rect.bottom <= 0 || rect.bottom > limit || (bounds && rect.top < bounds.top - 1) ||
          rect.right <= 0 || rect.left >= innerWidth) {
        // 只有结构变化时才重查屏外目标，滚动帧不重复扫描整段对话。
        if (recheck && queue && !clip) locate();
        // 布局过渡未必会产生滚动事件，只在气泡刚插入时逐帧等待。
        if (performance.now() < settleUntil) schedule();
        return;
      }
      const moved = previousBottom == null || Math.abs(rect.bottom - previousBottom) > 2;
      previousBottom = rect.bottom;
      if (moved) return schedule();
      launchPage = location.pathname;
      sample = { target, rect };
      finish(true);
      launch(box, origin, getBubble, power, colors);
    }
    function schedule() {
      if (!tick) tick = requestAnimationFrame(check);
    }
    function releaseBorder() {
      box.removeAttribute('data-cg-launch');
    }
    function finish(launching = false) {
      box.removeAttribute('data-cg-follow-up');
      if (!launching) releaseBorder();
      watcher.disconnect();
      root.removeEventListener('scroll', schedule, true);
      cancelAnimationFrame(tick);
      clearTimeout(timer);
      pending = null;
      refresh();
      if (!launching) feedback.idle?.();
    }
    // 空闲时的首发等光束抵达再开始流动，已在运行的边框始终保持原进度。
    if (queue) box.setAttribute('data-cg-follow-up', '');
    else if (!flow.taskButton(box)) box.setAttribute('data-cg-launch', '');
    // 同一帧可能经过清稿、插入、替换和滚动。合并后只读一次布局。
    const watcher = new MutationObserver(() => { changed = true; schedule(); });
    watcher.observe(root, { childList:true, subtree:true,
      attributeFilter:['data-turn-key', 'data-user-message-bubble', 'data-composer-rail-item', 'hidden', 'inert', 'aria-hidden'] });
    // 清稿可能只修改文本节点，无需监听整段对话的流式文字。
    watcher.observe(field, { subtree:true, characterData:true });
    root.addEventListener('scroll', schedule, options);
    const timer = setTimeout(finish, 2600);
    pending = { finish, cleared };
    schedule();
  }

  // 拼音预编辑期间按候选串增量吸入。选字会缩短候选串，只有主动删除才散开。
  function preview(text) {
    if (text == null) return;
    const n = size(text);
    if (n > composition.size) edit = 'insert';
    else if (n < composition.size) edit = composition.deleting ? 'delete' : null;
    composition.size = n;
    composition.deleting = false;
    refresh();
  }
  function handle(e) {
    if (e.type === 'click') {
      const sender = e.target.closest?.('button'), box = sender?.closest(surfaceSelector);
      if (!box || sendButton(box) !== sender) return;
      // 面板复用一个气泡展示最新消息，实际会话则允许不同气泡的动画同时播完。
      if (root !== document) cancelSend();
      if (bind(findEditor(box))) submit(sender);
      return;
    }
    const field = e.type === 'paste' ? e.target.closest?.(editorSelector) : e.target;
    if (!bind(field, e.type !== 'input')) return;
    // 宿主可能接管快捷键。只记录粘贴意图，不读取剪贴板，等编辑器确认写入。
    if (e.type === 'paste' || (e.type === 'keydown' && (e.metaKey || e.ctrlKey) && e.code === 'KeyV')) {
      beginEdit();
      pasteUntil = performance.now() + 1000;
      return refresh();
    }
    switch (e.type) {
      case 'keydown':
        pasteUntil = 0;
        if (composition) composition.deleting = /^(Backspace|Delete)$/.test(e.code) || /^(Backspace|Delete)$/.test(e.key);
        else if (root === document && e.key === 'Enter' && !e.shiftKey && !e.repeat && !e.isComposing && e.keyCode !== 229)
          submit(sendButton(surface));
        else if (e.key === 'Backspace' || e.key === 'Delete') edit = 'delete';
        else return;
        break;
      case 'compositionstart':
        pasteUntil = 0;
        composition = { base:measure(editor), size:0 };
        break;
      case 'compositionupdate':
        if (composition) { composition.updated = true; preview(e.data); }
        break;
      case 'compositionend':
        if (composition?.deleting && !e.data) edit = 'delete';
        else if (composition && !composition.size && e.data) edit = 'insert';
        composition = null;
        feedback.idle?.();
        break;
      case 'beforeinput':
      case 'input':
        // 回车后的换段或清稿也会触发 beforeinput，不能在这里撤销本次发送。
        if (pending && e.type === 'beforeinput' && /^insert(Text|FromPaste|CompositionText|FromDrop)/.test(e.inputType)) beginEdit();
        if (e.inputType?.startsWith('insertFromPaste')) {
          pasteUntil = performance.now() + 1000;
          if (e.type === 'input') edit = 'paste';
        } else if (composition) {
          if (/^delete(Content|Word|SoftLine|HardLine)/.test(e.inputType)) composition.deleting = true;
          if (!composition.updated && e.isComposing && e.type === 'input') preview(e.data);
        } else if (e.inputType?.startsWith('delete')) {
          pasteUntil = 0;
          edit = 'delete';
        } else if (!/^(history|insertFromComposition)/.test(e.inputType)) edit = 'insert';
        break;
    }
    refresh();
  }
  // 在宿主的文档快捷键处理前记录按钮位置和当前轮次，不干预回车本身。
  const capture = root === document ? window : root;
  capture.addEventListener('keydown', handle, options);
  capture.addEventListener('paste', handle, options);
  for (const type of ['focusin','beforeinput','input','compositionstart','compositionupdate','compositionend','click'])
    root.addEventListener(type, handle, options);
  function restart() {
    reset();
    refresh();
  }
  const reduced = new MutationObserver(restart);
  reduced.observe(document.documentElement, { attributeFilter:['data-reduced-motion'] });
  motion.addEventListener('change', restart, options);
  document.addEventListener('visibilitychange', restart, options);
  window.addEventListener('pagehide', reset, options);
  refresh();
  return { refresh, reset,
    get busy() { return !!(composition || pending || flights.size || flow.passing); },
    setFactor(value) {
      factor = value;
      dropCharge();
      flow.setFactor(value);
      refresh();
    },
    previewEdit(field, action) {
      if (!bind(field, false)) return;
      edit = action;
      cancelAnimationFrame(frame);
      sync();
    },
    dispose() {
      events.abort();
      reduced.disconnect();
      reset();
    }
  };
}
