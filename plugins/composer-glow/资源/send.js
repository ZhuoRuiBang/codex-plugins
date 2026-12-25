'use strict';

// 只监听当前编辑区，不拦截按键、改变焦点或代替应用发消息。
function watchGlowSend(appearance, flow, root = document, feedback = {}) {
  const surfaceSelector = '[data-composer-surface-variant]:not([data-composer-appearance="discussion"])';
  const editorSelector = 'textarea,[contenteditable="true"]';
  const sendSelector = [
    'button[data-cg-send]', 'button[aria-label="发送"]', 'button[aria-label="Send" i]',
    'button[aria-label="发送消息"]', 'button[aria-label="Send message" i]',
    'button[aria-label="傳送"]', 'button[aria-label="傳送訊息"]',
    'button.size-token-button-composer.bg-composer-primary.text-composer-primary',
    '[data-composer-trailing-controls] button[type="submit"]'
  ].join(',');
  // 新版客户端的删除按钮带队列序号，旧版仍使用固定名称。
  const queueSelector = '[data-composer-rail-item="present"] button:is(' +
    '[aria-label^="删除队列中第"][aria-label$="条消息"],[aria-label^="Delete queued message " i],' +
    '[aria-label^="刪除佇列中的第"][aria-label$="則訊息"],' +
    '[aria-label="删除排队的消息"],[aria-label="Delete queued message" i],' +
    '[aria-label="刪除已加入佇列的訊息"],[aria-label="刪除已排入佇列的訊息"])';
  const queueClip = '[data-composer-rail-item] .vertical-scroll-fade-mask.scrollbar-stable';
  const hidden = '[hidden],[aria-hidden="true"],[data-codex-inactive-chat-pane],[data-app-shell-active-page="false"]';
  const inactive = hidden + ',[inert]';
  const placement = field => field.closest('[data-composer-placement]')?.dataset.composerPlacement ||
    field.closest('[data-composer-input-variant="home"]')?.dataset.composerInputVariant;
  const motion = matchMedia('screen and (forced-colors:none) and (prefers-reduced-motion:no-preference) and (update:fast)');
  const modeRoot = root === document ? document.documentElement : root;
  const events = new AbortController();
  const options = { capture:true, passive:true, signal:events.signal };
  let segmenter, inputEvents, suspended, warmOnBind = false;
  let editor, surface, button, charge, composition, edit, count = 0, countDirty = false, frame = 0;
  let armed, pending, deferred = 0, pasteUntil = 0, factor = 1, cleanup = 0;
  // pending 只关联当前草稿。已清稿的请求各自等候，起飞后继续保留目标归属。
  const requests = new Set();
  let submission = 0;
  // 聊天窗口和发送预览共享独立绘制路径。
  const painters = createGlowFlightPool(root === document || feedback.worker === true, feedback.renderer);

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
  const canAnimate = () => motion.matches && !document.hidden && document.documentElement.dataset.reducedMotion !== 'true';
  const moving = el => getComputedStyle(el).getPropertyValue('--cg-still').trim() !== 'none';
  // listen 在模式切换时检查 --cg-still。输入同步时复用监听状态，避免强制刷新页面样式。
  const enabled = () => !!inputEvents && canAnimate();
  function sendButton(el, task = flow.taskButton(el)) {
    if (task) return flow.isFollowUp(task) ? task : null;
    for (const candidate of el.querySelectorAll(sendSelector)) {
      if (candidate.closest(inactive) || candidate.matches('[data-composer-voice-start],[aria-busy="true"],.bg-neutral-solid') ||
          /^(停止|继续|繼續|恢復|排队|加入佇列|引导|引導|stop|resume|queue|steer)/i.test(candidate.ariaLabel || '')) continue;
      if (candidate.getClientRects().length && getComputedStyle(candidate).visibility === 'visible') return candidate;
    }
  }
  function findEditor(box) {
    return Array.from(box.querySelectorAll(editorSelector)).find(el =>
      el.closest('[data-composer-input]') && !el.closest(inactive) && el.getClientRects().length);
  }
  function dropCharge() {
    clearTimeout(cleanup);
    cleanup = 0;
    charge?.dispose();
    armed = charge = button = null;
  }
  function detach() {
    changes.disconnect();
    flow.watchComposer(null);
    cancelAnimationFrame(frame);
    dropCharge();
    editor = surface = composition = edit = null;
    pasteUntil = deferred = count = frame = 0;
    feedback.idle?.();
  }
  function cancelSend() {
    for (const request of requests) {
      if (request.waiting) request.finish();
      else request.stop();
    }
    flow.stopPasses();
  }
  function beginEdit() {
    // 上一条已经清稿时，新一轮输入不应撤掉正在等气泡就位的发送。
    if (!pending) return;
    if (pending.cleared()) {
      pending.dropIntake();
      pending = null;
    } else pending.finish();
  }
  function reset() {
    suspended = null;
    warmOnBind = false;
    cancelSend();
    painters.dispose();
    detach();
    feedback.charge?.(0);
  }
  function bind(field, initial = true) {
    if (!field) return false;
    if (field === editor) return true;
    if (!field.matches?.(editorSelector) || !field.closest('[data-composer-input]') || !root.contains(field)) return false;
    const box = field.closest(surfaceSelector);
    if (!box || field.closest(inactive) || !enabled()) return false;
    detach();
    editor = field;
    surface = box;
    flow.watchComposer(box, detach);
    if (warmOnBind) {
      warmOnBind = false;
      painters.warm(palette(modeRoot));
    }
    count = initial ? measure(field) : 0;
    countDirty = !initial;
    // 只观察当前输入框。兼容编辑器自己处理的粘贴、退格和按钮替换。
    changes.observe(box, { childList:true, subtree:true, characterData:true,
      attributeFilter:['aria-label', 'aria-busy', 'data-composer-voice-start', 'hidden', 'disabled', 'inert'] });
    return true;
  }
  function refresh() {
    if (!inputEvents || events.signal.aborted) return;
    if (!editor && !bind(root === document ? document.activeElement : findEditor(root))) {
      // 焦点可能还在标题栏或设置浮层。只接回原页面上仍可见的那个输入框。
      if (suspended?.page !== location.pathname) return;
      const field = suspended.field.deref();
      if (!field?.isConnected || !field.getClientRects().length ||
          getComputedStyle(field).visibility !== 'visible' || !bind(field)) return;
    }
    if (!frame) frame = requestAnimationFrame(sync);
  }
  // 光点、画布和绕边层都是插件自己的节点，不触发新一轮输入同步或气泡查找。
  function decoration(record) {
    if (record.type !== 'childList') return false;
    const { target, addedNodes, removedNodes } = record;
    if (target.parentElement?.classList.contains('cg-charge')) return true;
    return addedNodes.length + removedNodes.length === 1 &&
      (addedNodes[0] || removedNodes[0]).matches?.('.cg-charge,.cg-flight,.cg-message-pass,.cg-orbit');
  }
  function handleChanges(records) {
    // 宿主单独移除仍在使用的蓄力层时，由下一帧重新挂载。
    if (records.every(decoration) && !(charge && records.some(r => r.removedNodes[0]?.matches?.('.cg-charge')))) return;
    // 富文本编辑器可自行处理粘贴，只变更编辑区节点，不派发 input。
    if (records.some(r => r.type !== 'attributes' && editor.contains(r.target))) {
      countDirty = true;
      if (pasteUntil && performance.now() < pasteUntil) edit = 'paste';
    }
    refresh();
  }
  const changes = new MutationObserver(handleChanges);
  function sync() {
    frame = 0;
    if (!surface.isConnected || !surface.contains(editor)) return detach();
    if (!enabled()) return suspend();
    // Codex 提交追问时会短暂禁用输入框，再清稿并恢复。保留提交前的按钮和气泡快照。
    if (surface.inert && (pending || armed?.followUp)) {
      if (!pending && count && !composition && edit !== 'delete') waitForBubble(button, count, armed);
      return;
    }
    if (editor.closest(inactive)) return detach();
    // 按钮或主题变化时复用字数，不缓存原文。textarea.value 可由宿主静默写入。
    let next = count;
    if (composition) next = composition.base + composition.size;
    else if (countDirty || 'value' in editor) {
      next = measure(editor);
      countDirty = false;
    }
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
      pending?.cleared();
      charge?.update(0, delta);
      // 等最后一批散开结束再释放光点和尺寸监听。发送时由聚气动画接管。
      if (charge && !pending && !cleanup) cleanup = setTimeout(() => {
        cleanup = 0;
        if (!count && !pending) dropCharge();
      }, 400 * factor);
      return;
    }
    if (cleanup) {
      clearTimeout(cleanup);
      cleanup = 0;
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
    if (!sender) armed = null;
    else if (root === document && !composition && !pending && (!armed || armed.followUp !== !!running))
      armed = snapshot(sender);
    charge ??= createGlowCharge(current, factor);
    charge.update(count, delta || (performance.now() < deferred ? 1 : 0), pasted);
    deferred = 0;
  }

  // 每次提交只读一次，切换发射效果或试色不改变已在飞行的轨迹。
  function palette(box) {
    const style = getComputedStyle(box);
    const variable = name => style.getPropertyValue('--cg-' + name).trim();
    const color = (key, fallback) => {
      const value = variable(key);
      return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    };
    let first = color('ice', color('a', appearance.defaults.first));
    let second = color('lilac', color('b', appearance.defaults.second));
    if (variable('flip') === 'scaleX(-1)') [first, second] = [second, first];
    const width = parseFloat(variable('width')) || appearance.defaults.width;
    const selected = variable('send-effect');
    const sendEffect = appearance.sendEffects.some(([, value]) => value === selected) ? selected : appearance.defaults.sendEffect;
    const palette = { first, second, width, sendEffect, beam:color('beam', color('mid', '#95c6ff')), center:color('center', '#ffffff') };
    if (sendEffect === 'portal') {
      const scheme = style.colorScheme;
      palette.dark = scheme === 'dark' || (scheme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    }
    return palette;
  }
  function launch(box, source, getBubble, colors, flight, home, probe, stopTracking, request) {
    let held = !request.followUp && box.hasAttribute('data-cg-launch'), border;
    function release() {
      if (!held) return;
      held = false;
      box.removeAttribute('data-cg-launch');
    }
    request.stop = flight.stop;
    flight.fire(source, getBubble, hit => {
      if (home && held && hit > performance.now()) border = flow.prepareBorder(box, hit, probe);
      const pass = flow.pass(getBubble, colors, hit, border);
      if (border) release();
      return pass;
    }, () => {
      release();
      feedback.impact?.();
    }, () => { stopTracking(); border?.stop(); release(); feedback.idle?.(); },
    () => border?.prime());
  }
  const turn = bubble => bubble.closest('[data-turn-key]')?.dataset.turnKey || bubble;
  const activePage = el => el.closest('[data-app-shell-active-page]') || root;
  const conversation = el => el.closest('[data-request-input-activity-root]') || activePage(el);
  // 发送时宿主可能重建输入框。只在原来的底栏或分栏内接回，不能借用同页的另一个输入框。
  function composerScope(box) {
    const owner = box.closest('[data-codex-composer-root]');
    const lane = box.closest('[data-request-input-activity-root]');
    const id = owner?.querySelector('[data-above-composer-conversation-id]')?.dataset.aboveComposerConversationId;
    return { owner, lane, id };
  }
  // 气泡自身可能也能滚动，落点只跟随它外面的消息列表。
  function messageList(el) {
    for (; el; el = el.parentElement) {
      if (el === document.scrollingElement) return el;
      if (el.scrollHeight <= el.clientHeight) continue;
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)) return el;
    }
  }
  function awayFromEnd(list, reverse, tolerance) {
    return (reverse ? -list.scrollTop : list.scrollHeight - list.clientHeight - list.scrollTop) > tolerance;
  }
  const activeContent = ':not(:is(' + hidden + '),:is(' + hidden + ') *)';
  // 只有还没有气泡坐标时才估算方向。用按钮高度估算一行气泡，再加上临时落点的间距。
  const bubbleGap = 24;
  function scrollContext(box, origin) {
    const scope = conversation(box);
    const bubble = scope.querySelector('[data-user-message-bubble]' + activeContent);
    const anchor = bubble?.parentElement ||
      scope.querySelector(':is([data-turn-key],[data-thread-user-message-navigation-content])' + activeContent);
    if (!anchor || conversation(anchor) !== scope) return;
    const scroller = messageList(anchor);
    if (!scroller) return;
    const reverse = getComputedStyle(scroller).flexDirection === 'column-reverse';
    const clearance = origin.height + bubbleGap;
    return { scroller, reverse, scrollTop:scroller.scrollTop, clearance, below:awayFromEnd(scroller, reverse, clearance) };
  }
  function estimatedDirection(view) {
    if (!view?.scroller) return 0;
    const { scroller, reverse, scrollTop, clearance } = view;
    const below = scroller.isConnected && scroller.scrollTop !== scrollTop
      ? awayFromEnd(scroller, reverse, clearance) : view.below;
    return below ? 1 : 0;
  }
  function threadSurface(bubble) {
    const scope = conversation(bubble), page = activePage(bubble);
    function find(container, selector) {
      for (const el of container.querySelectorAll(selector)) {
        if (el.closest(inactive)) continue;
        const field = el.querySelector('[data-composer-input]');
        if (field && placement(field) !== 'home' && el.getClientRects().length &&
            getComputedStyle(el).visibility === 'visible') return el;
      }
    }
    // 有些布局把底栏挂在对话区域外。此时只认同一活动页上明确标记的对话输入框。
    return find(scope, surfaceSelector) ||
      (scope !== page && find(page, '[data-composer-placement="thread"] ' + surfaceSelector));
  }
  function bubbleRect(el, home) {
    const rect = el.getBoundingClientRect();
    if (rect.width && rect.height && (!home || getComputedStyle(el).visibility === 'visible')) return rect;
  }
  // 同一轮可以追加用户消息。只记轮次和气泡数，虚拟列表重建旧节点不算发送。
  function scanBubbles(scope, { existing, preferred, locked, home = false, candidates } = {}) {
    const counts = locked ? null : new Map();
    let latest, waiting, matched = 0;
    for (const el of scope.querySelectorAll('[data-user-message-bubble]')) {
      if ((!home || existing) && el.closest(inactive)) continue;
      const key = turn(el);
      if (locked && key !== locked.key) continue;
      const index = locked ? ++matched : (counts.get(key) || 0) + 1;
      counts?.set(key, index);
      if (!existing || index <= (existing.get(key) || 0)) continue;
      if (locked && index !== locked.index) continue;
      if (candidates) {
        candidates.push({ key, index, node:el });
        continue;
      }
      const rect = bubbleRect(el, home);
      if (!rect) {
        if (locked) return { target:el, key, index };
        waiting = el;
        continue;
      }
      // 新打开的历史对话也可能是在提交后才挂载，不能把其中最后一条误认成首发。
      if (home && latest && conversation(latest.target) === conversation(el)) return;
      latest = { target:el, rect, key, index };
      if (key === preferred) break;
    }
    if (!existing) return counts;
    return latest || (waiting && { waiting });
  }
  // 队列可能同时有多条消息。只看行节点，不读取排队内容，也不把整块队列当气泡。
  function queueRows(box) {
    const rows = [], page = activePage(box), scope = conversation(box);
    const composer = box.closest('[data-codex-composer-root]');
    let shared;
    for (const button of page.querySelectorAll(queueSelector)) {
      const row = button.closest('[data-composer-rail-item] .group.flex.items-center.justify-between');
      if (!row || row.closest(inactive) || activePage(row) !== page) continue;
      // 排队区可能挂在输入框外。优先认所属输入框或分栏，页面级队列只在归属唯一时接管。
      const owner = row.closest(surfaceSelector) || row.closest('[data-codex-composer-root]');
      const lane = conversation(row);
      if (owner) {
        if (owner !== box && owner !== composer) continue;
      } else if (scope !== page && lane !== page) {
        if (lane !== scope) continue;
      } else {
        shared ??= Array.from(page.querySelectorAll(surfaceSelector)).some(el =>
          el !== box && activePage(el) === page && !el.closest(hidden) && el.getClientRects().length);
        if (shared) continue;
      }
      rows.push(row);
    }
    return rows;
  }
  // 出队和入队可能合并到同一帧。只有明确追问且旧行确实被移除时，才接受总数未增长的新行。
  function newRowIndex(rows, { queue, followUp, explicit }) {
    if (!queue || (rows.length <= queue.length &&
        !(explicit && followUp && queue.some(row => !row.isConnected)))) return -1;
    return rows.findLastIndex(row => !queue.includes(row));
  }
  // 同栏连发可能在同一帧才挂载多个目标。从最后一次提交倒推，每条只占一个新增位置。
  // 数量不够时先等，不能把仅剩的后一条分给前一条。节点只用于识别复用，不读取内容。
  function assignTargets(request, box) {
    const group = [...requests].filter(item => item.scope === request.scope && !item.claim);
    if (!group.length || (group.length === 1 && group[0] === request)) return true;
    const candidates = [];
    if (!group.some(item => item.browsing()))
      scanBubbles(conversation(box), { existing:group[0].existing, candidates });
    const rows = group.some(item => item.queue) ? queueRows(box) : [];
    const claims = [];
    for (const item of group.reverse()) {
      const row = newRowIndex(rows, item);
      if (row >= 0) claims.push({ row:rows.splice(row, 1)[0] });
      else {
        const i = candidates.findLastIndex(({key,index}) => index > (item.existing.get(key) || 0));
        if (i < 0) return false;
        claims.push(candidates.splice(i, 1)[0]);
      }
    }
    group.forEach((item, i) => { item.claim = claims[i]; });
    return true;
  }
  function snapshot(sender, { followUp = flow.isFollowUp(sender), explicit = false } = {}) {
    const kind = placement(editor);
    const home = root === document && !followUp && (kind === 'home' || (!kind && location.pathname === '/'));
    // 任务刚开始时按钮文案可能仍是「发送」。输入框状态按按钮处理，实际落点按新增节点确定。
    const queue = !home && (followUp || explicit) ? queueRows(surface) : null;
    // 首页可能与历史会话同时挂载。把后台已有轮次也排除，不向切回来的旧气泡发射。
    const existing = scanBubbles(home ? root : conversation(surface), { home });
    return { existing, home, queue, followUp, explicit, page:location.pathname, source:sender.getBoundingClientRect() };
  }
  function submit(sender, shortcut = false) {
    if (composition || !enabled()) return;
    const ready = sender && !sender.disabled && sender.ariaDisabled !== 'true' &&
      sender.ariaBusy !== 'true' && !sender.closest(inactive);
    if (!ready && (!shortcut || pending || editor.closest(inactive))) return;
    // 提交可能早于本轮变更通知。先处理未投递的记录，未变的富文本直接复用蓄力字数。
    const records = changes.takeRecords();
    if (records.length) handleChanges(records);
    const power = countDirty || 'value' in editor ? measure(editor) : count;
    if (!power) return;
    if (ready) return waitForBubble(sender, power, snapshot(sender, { explicit:true }));
    // 快速输入后按回车，语音/停止按钮可能还没切成发送/追问。只借用位置，
    // 仍需清稿且出现新气泡或排队行，不把选字、换行或删空当作发送。
    const running = flow.taskButton(surface);
    const anchor = running || sender || surface.querySelector('button[data-composer-voice-start]');
    if (anchor) waitForBubble(anchor, power, snapshot(anchor, { followUp:!!running }));
  }
  function waitForBubble(sender, power, { existing, home, queue, followUp, explicit, page, source }) {
    if (!source.width || !source.height) return;
    const serial = ++submission;
    // 已清稿的等待与新输入分开保留。回车触发的点击仍只替换同一次未清稿提交。
    if (pending?.cleared()) pending = null;
    // 回车和由它触发的按钮点击共用一个起点，确认清稿后才占用一次采样。
    const submitted = home && feedback.beginProbe ? pending?.submitted ?? performance.now() : undefined;
    let probe;
    const field = editor, colors = palette(surface);
    const clearDeadline = performance.now() + 250;
    // 回车可能紧接着触发按钮点击。复用第一次提交时的列表位置，避免读到自动滚动后的底部。
    const repeated = pending?.field === field && performance.now() < pending.clearDeadline;
    const view = !home && explicit ? (repeated && pending.view) || scrollContext(surface, source) : null;
    painters.warm(colors);
    pending?.finish();
    armed = null;
    let box = surface, tick, target, waiting, clip, body, settleUntil, sample, intake, preparing, identity;
    let composer = home ? null : composerScope(box), reconnectUntil;
    let allowPrime = !home && colors.sendEffect === 'energy';
    let draftCleared = false, changed = false, navigated = false;
    // 首页提交后，地址、气泡和对话输入框的挂载顺序不固定。只允许首条消息跨一次页面。
    function samePage() {
      if (page === location.pathname) return true;
      if (!home || navigated || (sample && (!box.isConnected || box.closest(inactive)))) return false;
      navigated = true;
      page = location.pathname;
      return true;
    }
    function dropIntake() {
      allowPrime = false;
      preparing?.stop();
      preparing = null;
      intake?.dispose();
      intake = null;
    }
    function reconnectComposer() {
      const container = composer.owner?.isConnected ? composer.owner : composer.lane;
      if (!container?.isConnected || container.closest(hidden)) return false;
      reconnectUntil ??= performance.now() + 450;
      let replacement;
      for (const next of container.querySelectorAll(surfaceSelector)) {
        if (next.closest(hidden) || next.closest('[data-composer-placement="home"]')) continue;
        const current = composerScope(next);
        if (current.lane !== composer.lane || (composer.id && current.id !== composer.id)) continue;
        if (replacement) return false;
        replacement = next;
      }
      // 一帧可能已经跨过整个等待期，恢复后先确认同栏输入框是否已挂回。
      if (!replacement) return performance.now() < reconnectUntil ? null : false;
      if (!sample) {
        // 重建编辑器也可能保留原草稿。此时仅凭旧节点断开不能确认发送。
        const replacementField = findEditor(replacement);
        if (!draftCleared && (!replacementField || measure(replacementField))) explicit = false;
        const flag = followUp ? 'data-cg-follow-up' : 'data-cg-launch';
        if (box.hasAttribute(flag)) {
          box.removeAttribute(flag);
          replacement.setAttribute(flag, '');
        }
      }
      box = replacement;
      composer = composerScope(box);
      reconnectUntil = undefined;
      return true;
    }
    function cleared() {
      if (!draftCleared && (!field.isConnected || !/[^\s\u200b\ufeff]/.test(contents(field)) ||
          (home && (navigated || field.closest(inactive) || !field.getClientRects().length)))) {
        draftCleared = true;
        if (!followUp) flow.beginTask();
        if (home) probe = feedback.beginProbe?.(submitted);
        // 仅能量弹吸入旧光点。未清稿的回车不影响当前输入。
        if (editor === field) {
          if (colors.sendEffect !== 'energy') dropCharge();
          else {
            intake = charge;
            armed = charge = button = null;
          }
        }
        // 气泡可能先于清稿出现。textarea.value 的变化不会触发节点观察器。
        schedule();
      }
      return draftCleared;
    }
    // 单行输入框的按钮可能紧贴排队区。用列表内实际可见的边缘作为落点和绕边路径。
    function visibleRow(rect, bounds, tracking = false) {
      const top = Math.max(0, rect.top, bounds?.top ?? 0);
      const bottom = Math.min(innerHeight, rect.bottom, bounds?.bottom ?? innerHeight);
      if (!rect.width || bottom <= top || (!tracking && bottom - top < rect.height / 2) ||
          rect.right <= Math.max(0, bounds?.left ?? 0) ||
          rect.left >= Math.min(innerWidth, bounds?.right ?? innerWidth)) return;
      if (top === rect.top && bottom === rect.bottom) return rect;
      return { left:rect.left, right:rect.right, width:rect.width, top, bottom, height:bottom-top,
        trimTop:(top-rect.top)/rect.height, trimBottom:(rect.bottom-bottom)/rect.height };
    }
    function browsing() {
      const list = sample || view;
      const scrolling = list?.scrolled || (list?.scroller && list.scroller.scrollTop !== list.scrollTop);
      return scrolling && (!list.scroller?.isConnected ||
        awayFromEnd(list.scroller, list.reverse, list.clearance ?? source.height + bubbleGap));
    }
    function locate() {
      // 追问可能直接进入当前轮，也可能先在输入框上方排队。每次发送只发射一次。
      let next, rect, candidate, queued;
      // 碎光收尾后仅绕边还会请求重接，不能参与下一条消息的分配或借用它的气泡。
      if (ended && serial !== submission) request.pin();
      if (!ended && !home && requests.size > 1 && !request.claim && !assignTargets(request, box)) return;
      const claim = request.claim;
      if (queue && (!claim || claim.row) && (!sample?.message || !sample.target)) {
        const rows = queueRows(box);
        if (claim) next = rows.find(row => row === claim.row);
        else next = rows[newRowIndex(rows, request)];
        // 追问可能先插入隐藏行，再直接进入正文。优先找真实气泡，找不到再等排队行显示。
        if (next && !sample?.target) {
          const row = next.getBoundingClientRect();
          const bounds = next.closest(queueClip)?.getBoundingClientRect();
          if (!visibleRow(row, bounds) ||
              next.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) === false) {
            if (!view?.below && !sample) queued = next;
            next = null;
          } else rect = row;
        }
      }
      if (!next) {
        // 没有明确轮次，且用户仍在滚动历史时，不能把重新出现的旧消息当作落点。
        const scrolling = browsing();
        if (!sample?.target && (sample || view)?.scroller?.isConnected && scrolling) return;
        const scope = home && !sample ? root : conversation(box);
        // 自动滚到底时临时轮次可能刚换成正式轮次。只有仍在翻看历史或目标在屏外才锁定旧轮次。
        const locked = claim || (sample?.message && ((sample.outside && !sample.partial) || scrolling) ? identity : null);
        const match = !claim?.row && scanBubbles(scope, { existing, preferred:identity?.key, locked, home });
        next = match?.target;
        rect = match?.rect;
        if (!sample && next && !rect) { candidate = next; next = null; }
        else if (next) identity = { key:match.key, index:match.index };
        else if (queued) next = queued;
        else if (!sample) candidate = match?.waiting;
      }
      if (next !== target || candidate !== waiting) {
        target = next;
        waiting = candidate;
        clip = target?.closest(queueClip);
        settleUntil = performance.now() + 450;
      }
      return rect || targetRect();
    }
    // 提交中的临时气泡可能被正式气泡替换，只在节点被换掉或隐藏时重新定位。
    function targetRect() {
      if (!target?.isConnected || target.closest(inactive + ',[data-composer-rail-item="exiting"]')) return;
      if (identity && (sample?.message || request.claim) && turn(target) !== identity.key) return;
      const rect = target.getBoundingClientRect();
      if (rect.width && rect.height) return rect;
    }
    // 消息区可能被底栏遮住，也可能只占窗口的一部分。排队行仍由自己的列表裁剪。
    function readSample(now, rect) {
      // 等候选有实际尺寸后再找滚动容器，避免在列表尚未排版时误用外层页面。
      if (sample.target !== target || reconnecting || (sample.scroller && !sample.scroller.contains(target))) {
        sample.message = target.hasAttribute('data-user-message-bubble');
        sample.scroller = messageList(target.parentElement);
        sample.reverse = sample.scroller && getComputedStyle(sample.scroller).flexDirection === 'column-reverse';
      }
      const list = sample.scroller;
      sample.time = now;
      sample.target = target;
      sample.rect = rect;
      sample.scrollTop = list?.scrollTop;
      sample.outside = 0;
      if (sample.message) {
        const bounds = list && list !== document.scrollingElement ? list.getBoundingClientRect() : null;
        const top = Math.max(0, bounds?.top ?? 0);
        const composerTop = (body.isConnected ? body : box).getBoundingClientRect().top;
        const bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight, composerTop > 0 ? composerTop : innerHeight);
        sample.top = top;
        sample.bottom = bottom;
        // 底边刚被裁掉时仍朝可见的那部分飞，整个气泡离开后再飞出窗口。
        sample.partial = rect.top < bottom && rect.bottom > bottom;
        sample.outside = rect.bottom <= top ? -1 : rect.bottom > bottom ? 1 : 0;
      }
      // 占位节点可能有尺寸但还未显形，或在换成正式消息之前先隐藏。
      sample.concealed = !sample.outside &&
        target.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) === false;
      return sample;
    }
    // 飞行与绕边共用同一段重接时间。滚出消息区仍保留真实落点，跨页立即结束。
    let missingUntil, retryAt, reconnecting = false, ended = false;
    function stopTracking() {
      ended = true;
      watcher.disconnect();
      releaseRequest();
    }
    function releaseRequest() {
      requests.delete(request);
      if (request.claim) return;
      for (const item of requests) if (item.waiting && item.scope === request.scope) item.schedule();
    }
    function getBubble(now, hit = 0) {
      if (!samePage()) return;
      if (now == null || now === sample.time) return sample;
      if (!box.isConnected) {
        const connected = reconnectComposer();
        if (!connected) return connected === null ? null : undefined;
      }
      if (box.closest(hidden)) return;
      const list = sample.scroller;
      if (list && list.scrollTop !== sample.scrollTop) sample.scrolled = true;
      let rect = targetRect();
      if (!rect && !sample.target) {
        const time = performance.now();
        // 已经起飞的临时落点只在飞行期间重查。即使列表未挂载，也不能在第一帧丢掉发射。
        sample.time = now;
        // 客户端可能在气泡挂载前就已滚回底部。
        sample.outside = estimatedDirection(sample);
        if (time < retryAt && (!hit || time < hit)) return sample;
        retryAt = time + 40;
        rect = locate();
        if (!rect) return sample;
      }
      if (!rect) {
        const time = performance.now();
        if (sample.message && list?.isConnected && (!sample.outside || sample.partial)) {
          const y = sample.rect.bottom + sample.scrollTop - list.scrollTop;
          sample.partial = y - sample.rect.height < sample.bottom && y > sample.bottom;
          sample.outside = y <= sample.top ? -1 : y > sample.bottom ? 1 : 0;
        }
        // 列表停止滚动后也可能异步挂回同一气泡。只在屏外落点丢失期间复用提交观察器，
        // 结构变化只标记一次，下一次飞行采样按轮次定位，无需定时遍历整段对话。
        if (sample.outside && !sample.partial) {
          sample.time = now;
          if (time < retryAt && (!hit || time < hit)) return sample;
          if (!reconnecting && !ended) {
            watcher.observe(conversation(box), { childList:true, subtree:true,
              attributeFilter:['data-turn-key','data-user-message-bubble','hidden','inert','aria-hidden'] });
            reconnecting = true;
          }
          const top = list?.isConnected ? list.scrollTop : null;
          if (!changed && time >= missingUntil && top === sample.lastSearch) return sample;
          sample.lastSearch = top;
          changed = false;
        }
        // 主线程卡顿时仍让画布飞完剩余路程。只延长同一条消息的重接，不延长排队行。
        missingUntil ??= time + 100;
        const deadline = sample.message ? Math.max(missingUntil, hit) : missingUntil;
        // 同一帧内绕边和飞行可能同时找目标。限制长对话的重复扫描，截止时再找一次。
        if (time < retryAt && time < deadline) return null;
        rect = locate();
        if (!rect) {
          retryAt = time + 24;
          if (sample.outside && !sample.partial) return sample;
          // null 表示同一对话的临时气泡正在替换，undefined 表示跟踪结束。
          return time < deadline ? null : undefined;
        }
      }
      // 排队列表可独立滚动。落点离开列表时结束飞行，避免悬浮画布覆盖相邻行或输入框。
      if (queue && !target.hasAttribute('data-user-message-bubble')) {
        rect = visibleRow(rect, clip?.getBoundingClientRect(), true);
        if (!rect) return;
      }
      retryAt = missingUntil = undefined;
      readSample(now,rect);
      if (reconnecting) {
        watcher.disconnect();
        reconnecting = false;
        sample.lastSearch = undefined;
      }
      return sample;
    }
    function launchPoint(current) {
      // 对话页的停止按钮可能还没出现，此时取同一输入框末尾的主按钮。
      const anchor = flow.taskButton(current) || (home
        ? current.querySelector('[data-composer-trailing-controls] button.size-token-button-composer') || sendButton(current, null)
        : current.contains(sender) ? sender : sendButton(current, null));
      const rect = anchor?.getBoundingClientRect();
      if (rect?.width && rect.height && getComputedStyle(anchor).visibility === 'visible') return rect;
      // 首页的发送按钮在窗口中部，不能用它的快照代替对话页的起点。
      if (!home) return originRect || source;
    }
    // 聚气与气泡检查共用本帧的按钮位置。收起多行草稿或切到停止按钮时跟随新位置。
    let originTime, originRect;
    function originAt(now) {
      if (originTime !== now) {
        originRect = launchPoint(box);
        originTime = now;
      }
      return originRect;
    }
    // 只在确认清稿后接管旧光点。首页必须等对话页的真实按钮出现。
    function prime(now) {
      if (!allowPrime || !box.isConnected) return;
      const origin = originAt(now);
      if (preparing) return preparing.followButton(origin);
      preparing = createGlowFlight(origin, power, colors, factor, intake, painters);
      intake = null;
      preparing.prime(originAt);
    }
    function check(now) {
      tick = 0;
      if (!samePage()) return finish();
      if (!home) {
        if (!box.isConnected) {
          const connected = reconnectComposer();
          if (!connected) return connected === null ? schedule() : finish();
        }
        if (box.matches(hidden) || box.parentElement?.closest(inactive)) return finish();
        if (box.inert && !explicit) return;
      }
      if (!cleared()) {
        // 原生文本框可能只改 value，没有 DOM 变更通知。
        if (explicit && 'value' in field && performance.now() < clearDeadline) schedule();
        return;
      }
      // 仅完成布局或 CSS 显形不会通知 MutationObserver。先复查这一个节点，
      // 就绪后再按轮次和首发规则确认，避免每帧扫描对话或误认历史消息。
      if (waiting?.isConnected && !changed && !bubbleRect(waiting, home)) return retryLayout();
      const recheck = changed && target;
      changed = false;
      let rect = targetRect();
      if ((recheck && queue && !target.hasAttribute('data-user-message-bubble')) ||
          (!rect && (!target?.isConnected || recheck || performance.now() >= settleUntil))) {
        rect = locate();
      }
      // 同一个节点已改给下一轮，且旧轮次没有挂到别处。结束旧聚气，不再占着按钮等超时。
      const claim = request.claim;
      if (!target && !waiting && claim?.node?.isConnected && turn(claim.node) !== claim.key) return finish();
      // 有候选节点就等它排版。尚无候选时，仅允许明确位于屏外的发射先行。
      if (!rect && (home || !explicit || waiting || target)) {
        if (explicit || target) prime(now);
        return retryLayout();
      }
      // 首页可能被保留在后台。用气泡所在对话的输入框接管发射位置和边框。
      const current = home ? threadSurface(target) : box;
      if (!current) return retryLayout();
      // 长草稿清空后输入框会收起，原按钮也可能被停止按钮替换。
      body = current.hasAttribute('data-composer-overflow') ? current :
        current.querySelector('[data-composer-body][data-composer-layout]') || current;
      const origin = home ? launchPoint(current) : originAt(now);
      if (!origin) return retryLayout();
      if (!rect) {
        const list = view || scrollContext(box, origin);
        const outside = estimatedDirection(list);
        if (!outside) {
          // 能量弹可先聚气。等新增节点或列表滚动唤醒检查，不向估算的屏内坐标发射。
          prime(now);
          return;
        }
        const right = origin.left + origin.width / 2;
        const width = Math.min(160, box.clientWidth * .4);
        const bottom = Math.min(origin.top - 32, (body.getBoundingClientRect().top || origin.top) - bubbleGap);
        sample = { ...list, time:now, message:true, outside, originAt, animateEntry:false,
          rect:{ left:right-width, right, width, bottom } };
        retryAt = performance.now() + 16;
        return fire(origin);
      }
      if (current !== box) {
        dropIntake();
        releaseBorder();
        box = current;
        box.setAttribute('data-cg-launch', '');
      }
      // 追问也可能直接进入对话，屏内气泡和排队行都要有可见落点。
      const message = target.hasAttribute('data-user-message-bubble');
      if (!message) rect = visibleRow(rect, clip?.getBoundingClientRect());
      if (message ? rect.right <= 0 || rect.left >= innerWidth : !rect || rect.bottom > origin.top) {
        prime(now);
        return retryLayout();
      }
      sample = { originAt, animateEntry:!home };
      readSample(now,rect);
      if (sample.concealed) {
        sample = null;
        prime(now);
        return schedule();
      }
      fire(origin);
    }
    function fire(origin) {
      if (home) composer = composerScope(box);
      finish(true);
      const flight = preparing || createGlowFlight(origin, power, colors, factor, intake, painters, probe);
      launch(box, origin, getBubble, colors, flight, home, probe, stopTracking, request);
      preparing = intake = null;
    }
    // 布局过渡未必会产生滚动或节点变化，只在气泡刚插入时逐帧等待。
    function retryLayout() {
      if (waiting?.isConnected || (target && performance.now() < settleUntil)) schedule();
    }
    function schedule() {
      if (!tick) tick = requestAnimationFrame(check);
    }
    function releaseBorder() {
      box.removeAttribute('data-cg-launch');
    }
    function finish(launching = false) {
      if (!request.waiting) return;
      request.waiting = false;
      if (followUp && ![...requests].some(item => item.waiting && item.followUp && item.box === box))
        box.removeAttribute('data-cg-follow-up');
      if (!launching) {
        releaseRequest();
        dropIntake();
        if (!followUp && ![...requests].some(item => !item.followUp && item.box === box)) releaseBorder();
        if (probe) probe.report({ reason:'noBubble', wait:performance.now() - probe.start });
      }
      watcher.disconnect();
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule, true);
      cancelAnimationFrame(tick);
      clearTimeout(timer);
      if (pending === request) pending = null;
      refresh();
      if (!launching) feedback.idle?.();
    }
    // 空闲时的首发等命中后再开始流动，已在运行的边框始终保持原进度。
    if (followUp) box.setAttribute('data-cg-follow-up', '');
    else if (!flow.taskButton(box)) box.setAttribute('data-cg-launch', '');
    // 同一帧可能经过清稿、插入、替换和滚动。合并后只读一次布局。
    const watcher = new MutationObserver(records => {
      if (reconnecting) {
        if (!changed) changed = records.some(r => r.type === 'attributes' ||
          (r.addedNodes.length && !decoration(r) && Array.prototype.some.call(r.addedNodes, node => node.nodeType === 1)));
        return;
      }
      if (records.every(decoration)) return;
      changed = true;
      schedule();
    });
    watcher.observe(root, { childList:true, subtree:true,
      attributeFilter:['data-turn-key', 'data-user-message-bubble', 'data-composer-rail-item', 'hidden', 'inert', 'aria-hidden',
        'data-app-shell-active-page', 'data-codex-inactive-chat-pane', 'data-composer-placement',
        'data-composer-input-variant', 'data-cg-hold'] });
    // 清稿可能只修改文本节点，无需监听整段对话的流式文字。
    watcher.observe(field, { subtree:true, characterData:true });
    // 预览容器外的页面也能滚动。仅在本次等待期间跟随视口，和节点变化合并到同一帧。
    document.addEventListener('scroll', schedule, options);
    window.addEventListener('resize', schedule, options);
    function expire() {
      // 卡顿恢复后，超时任务可能抢在已排队的帧前执行。先按原规则核对本次提交。
      if (tick && enabled() && request.waiting) {
        cancelAnimationFrame(tick);
        check(performance.now());
      }
      if (request.waiting) finish();
    }
    // 最短显示可达 3 秒。只有原等待期满且本栏正文仍被加载动画隐藏时，才延长找气泡的时间。
    let timer = setTimeout(() => {
      if (!home && box.isConnected && !box.closest(inactive) &&
          conversation(box).querySelector('.cg-opening[data-cg-hold]')) {
        timer = setTimeout(expire, 3400);
      } else expire();
    }, home ? 6000 : 2600);
    const request = { finish, cleared, dropIntake, submitted, field, clearDeadline, view, schedule, browsing,
      scope:home ? null : composer.lane || composer.owner || conversation(box), existing, queue, followUp,
      waiting:true, get box() { return box; }, get explicit() { return explicit; },
      pin() { request.claim ??= identity ? { ...identity, node:target } : target ? { row:target } : null; } };
    // 旧气泡一旦被新提交的快照包含，之后即使被卸载，也不能接到新消息上。
    if (!home && requests.size) {
      for (const item of requests) if (item.scope === request.scope) item.pin();
      assignTargets(request, box);
    }
    requests.add(request);
    pending = request;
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
          submit(sendButton(surface), true);
        else if (e.key === 'Backspace' || e.key === 'Delete') {
          if (pending && !pending.cleared()) pending.finish();
          edit = 'delete';
        }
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
        countDirty = true;
        if (composition?.deleting && !e.data) edit = 'delete';
        else if (composition && !composition.size && e.data) edit = 'insert';
        composition = null;
        feedback.idle?.();
        break;
      case 'beforeinput':
      case 'input':
        countDirty = true;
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
  function suspend(event) {
    // 隐藏窗口会暂停输入动效，开场呼吸仍按触边时刻继续计时。
    if (!document.hidden || event?.type === 'pagehide') flow.stopIntroBreath();
    if (!inputEvents) return;
    inputEvents.abort();
    inputEvents = null;
    // 不保留草稿或脱离文档的节点。恢复时重新计数，不补播隐藏期间的输入。
    const previous = root === document && editor?.isConnected
      ? { field:new WeakRef(editor), page:location.pathname } : null;
    reset();
    suspended = previous;
  }
  // 只在窗口可见且允许动效时接收输入。临时试用的模式优先于根样式中的已保存模式。
  function listen() {
    if (events.signal.aborted) return;
    if (!canAnimate() || !(feedback.previewMotion?.() ?? moving(modeRoot))) return suspend();
    // 未聚焦且还没有编辑器的窗口先不分配绘制线程，首次接入输入框时再预热。
    // 前台窗口沿用原先的预热时机。切换对话时复用已工作的线程。
    if (!inputEvents) warmOnBind = root === document && !document.hasFocus();
    if (!warmOnBind) painters.warm(palette(modeRoot));
    if (!inputEvents) {
      inputEvents = new AbortController();
      const capture = root === document ? window : root;
      const inputOptions = { ...options, signal:inputEvents.signal };
      for (const type of ['keydown','paste','click']) capture.addEventListener(type, handle, inputOptions);
      for (const type of ['focusin','beforeinput','input','compositionstart','compositionupdate','compositionend'])
        root.addEventListener(type, handle, inputOptions);
    }
    refresh();
    suspended = null;
  }
  const reduced = new MutationObserver(listen);
  reduced.observe(document.documentElement, { attributeFilter:['data-reduced-motion'] });
  motion.addEventListener('change', listen, options);
  document.addEventListener('visibilitychange', listen, options);
  window.addEventListener('pagehide', suspend, options);
  window.addEventListener('pageshow', listen, options);
  listen();
  return { refresh:listen, reset,
    get busy() { return !!(composition || requests.size || flow.passing); },
    setFactor(value) {
      factor = value;
      dropCharge();
      flow.setFactor(value);
      refresh();
    },
    previewEdit(field, action) {
      if (!inputEvents || !bind(field, false)) return;
      countDirty = true;
      edit = action;
      cancelAnimationFrame(frame);
      sync();
    },
    dispose() {
      inputEvents?.abort();
      events.abort();
      reduced.disconnect();
      reset();
    }
  };
}
