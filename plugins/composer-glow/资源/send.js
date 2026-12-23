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
  const hidden = '[hidden],[aria-hidden="true"],[data-codex-inactive-chat-pane],[data-app-shell-active-page="false"]';
  const inactive = hidden + ',[inert]';
  const placement = field => field.closest('[data-composer-placement]')?.dataset.composerPlacement ||
    field.closest('[data-composer-input-variant="home"]')?.dataset.composerInputVariant;
  const motion = matchMedia('screen and (forced-colors:none) and (prefers-reduced-motion:no-preference) and (update:fast)');
  const modeRoot = root === document ? document.documentElement : root;
  const events = new AbortController();
  const options = { capture:true, passive:true, signal:events.signal };
  let segmenter, inputEvents, suspended;
  let editor, surface, button, charge, composition, edit, count = 0, countDirty = false, frame = 0;
  let armed, pending, deferred = 0, pasteUntil = 0, factor = 1, cleanup = 0;
  const flights = new Set();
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
          /^(停止|继续|排队|加入佇列|引导|引導|stop|resume|queue|steer)/i.test(candidate.ariaLabel || '')) continue;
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
    if (!pending) return;
    if (pending.cleared()) pending.dropIntake();
    else pending.finish();
  }
  function reset() {
    suspended = null;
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
    if (surface.inert && (pending || armed?.queue)) {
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
    else if (root === document && !composition && !pending && (!armed || !!armed.queue !== !!running))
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
  function launch(box, source, getBubble, colors, flight, home, probe) {
    let held = box.hasAttribute('data-cg-launch'), border;
    function release() {
      if (!held) return;
      held = false;
      box.removeAttribute('data-cg-launch');
    }
    const { stop } = flight;
    flights.add(stop);
    flight.fire(source, getBubble, hit => {
      if (home && held && hit > performance.now()) border = flow.prepareBorder(box, hit, probe);
      const pass = flow.pass(getBubble, colors, hit, border);
      if (border) release();
      return pass;
    }, () => {
      release();
      feedback.impact?.();
    }, () => { border?.stop(); release(); flights.delete(stop); feedback.idle?.(); },
    () => border?.prime());
  }
  const turn = bubble => bubble.closest('[data-turn-key]')?.dataset.turnKey || bubble;
  const activePage = el => el.closest('[data-app-shell-active-page]') || root;
  const conversation = el => el.closest('[data-request-input-activity-root]') || activePage(el);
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
  // 同一轮可以追加用户消息。只记轮次和气泡数，虚拟列表重建旧节点不算发送。
  function scanBubbles(scope, { existing, preferred, home = false } = {}) {
    const counts = new Map();
    let latest;
    for (const el of scope.querySelectorAll('[data-user-message-bubble]')) {
      if ((!home || existing) && el.closest(inactive)) continue;
      const key = turn(el), index = (counts.get(key) || 0) + 1;
      counts.set(key, index);
      if (!existing || index <= (existing.get(key) || 0)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || getComputedStyle(el).visibility !== 'visible') continue;
      // 新打开的历史对话也可能是在提交后才挂载，不能把其中最后一条误认成首发。
      if (home && latest && conversation(latest.target) === conversation(el)) return;
      latest = { target:el, rect };
      if (key === preferred) break;
    }
    return existing ? latest : counts;
  }
  // 队列可能同时有多条消息。只看行节点，不读取排队内容，也不把整块队列当气泡。
  function queueRows(box) {
    const rows = [], page = activePage(box), scope = conversation(box);
    let shared;
    for (const button of page.querySelectorAll(queueSelector)) {
      const row = button.closest('[data-composer-rail-item] .group.flex.items-center.justify-between');
      if (!row || row.closest(inactive) || activePage(row) !== page) continue;
      // 排队区可能挂在输入框外。优先认所属输入框或分栏，页面级队列只在归属唯一时接管。
      const owner = row.closest(surfaceSelector), lane = conversation(row);
      if (owner) {
        if (owner !== box) continue;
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
  function snapshot(sender) {
    const queue = flow.isFollowUp(sender) ? queueRows(surface) : null;
    const kind = placement(editor);
    const home = root === document && !queue && (kind === 'home' || (!kind && location.pathname === '/'));
    // 首页可能与历史会话同时挂载。把后台已有轮次也排除，不向切回来的旧气泡发射。
    const existing = scanBubbles(home ? root : conversation(surface), { home });
    return { existing, home, queue, page:location.pathname, source:sender.getBoundingClientRect() };
  }
  function submit(sender) {
    if (!sender || sender.disabled || sender.ariaDisabled === 'true' || sender.ariaBusy === 'true' ||
        sender.closest(inactive) || composition || !enabled()) return;
    // 提交可能早于本轮变更通知。先处理未投递的记录，未变的富文本直接复用蓄力字数。
    const records = changes.takeRecords();
    if (records.length) handleChanges(records);
    const power = countDirty || 'value' in editor ? measure(editor) : count;
    if (power) waitForBubble(sender, power, snapshot(sender));
  }
  function waitForBubble(sender, power, { existing, home, queue, page, source }) {
    if (!source.width || !source.height) return;
    // 回车和由它触发的按钮点击共用一个起点，确认清稿后才占用一次采样。
    const submitted = home && feedback.beginProbe ? pending?.submitted ?? performance.now() : undefined;
    let probe;
    const field = editor, colors = palette(surface);
    painters.warm(colors);
    // 回车和点击可能对应同一次提交。只替换未确认的等待，已发射的动效继续播放。
    pending?.finish();
    armed = null;
    let box = surface, tick, target, clip, settleUntil, sample, intake, preparing;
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
    function cleared() {
      if (!draftCleared && (!field.isConnected || !/[^\s\u200b\ufeff]/.test(contents(field)) ||
          (home && (navigated || field.closest(inactive) || !field.getClientRects().length)))) {
        draftCleared = true;
        if (!queue) flow.beginTask();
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
    function locate() {
      // 追问可能直接进入当前轮，也可能先在输入框上方排队。每次发送只发射一次。
      let next, rect;
      if (queue) {
        const rows = queueRows(box);
        if (rows.length > queue.length) next = rows.findLast(row => !queue.includes(row));
      }
      if (!next) {
        const scope = home && !sample ? root : conversation(box);
        const preferred = target || sample?.target;
        const match = scanBubbles(scope, { existing, preferred:preferred && turn(preferred), home });
        next = match?.target;
        rect = match?.rect;
      }
      if (next !== target) {
        target = next;
        clip = target?.closest('[data-composer-rail-item] .vertical-scroll-fade-mask.scrollbar-stable');
        settleUntil = performance.now() + 450;
      }
      return rect || targetRect();
    }
    // 提交中的临时气泡可能被正式气泡替换，只在节点被换掉或隐藏时重新定位。
    function targetRect() {
      if (!target?.isConnected || target.closest(inactive + ',[data-composer-rail-item="exiting"]')) return;
      const rect = target.getBoundingClientRect();
      if (rect.width && rect.height) return rect;
    }
    // 飞行与绕边共用同一段重接时间。跨页或确实滚出窗口时不等待。
    let missingUntil, retryAt;
    function getBubble(now) {
      if (!samePage()) return;
      if (now == null || now === sample.time) return sample;
      let rect = targetRect();
      if (!rect) {
        if (box.closest(hidden)) return;
        const time = performance.now();
        // 同一帧内绕边和飞行可能同时找目标。限制长对话的重复扫描，截止时再找一次。
        if (time < retryAt && time < missingUntil) return null;
        rect = locate();
        if (!rect) {
          missingUntil ??= time + 100;
          retryAt = time + 24;
          // null 表示同一对话的临时气泡正在替换，undefined 表示跟踪结束。
          return time < missingUntil ? null : undefined;
        }
      }
      // 排队列表可独立滚动。落点离开列表时结束飞行，避免悬浮画布覆盖相邻行或输入框。
      if (clip) {
        const bounds = clip.getBoundingClientRect();
        if (rect.bottom <= bounds.top || rect.bottom > bounds.bottom + 1 ||
            rect.right <= bounds.left || rect.left >= bounds.right) return;
      }
      retryAt = missingUntil = undefined;
      sample.time = now;
      sample.target = target;
      sample.rect = rect;
      return sample;
    }
    function launchPoint(current) {
      // 对话页的停止按钮可能还没出现，此时取同一输入框末尾的主按钮。
      const anchor = flow.taskButton(current) || (home
        ? current.querySelector('[data-composer-trailing-controls] button.size-token-button-composer') || sendButton(current, null)
        : sender);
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
        if (box.matches(hidden) || box.parentElement?.closest(inactive)) return finish();
        if (box.inert) return;
      }
      if (!cleared()) return;
      const recheck = changed && target;
      changed = false;
      let rect = targetRect();
      if (!rect && (!target?.isConnected || recheck || performance.now() >= settleUntil)) {
        rect = locate();
      }
      if (!rect) {
        prime(now);
        return retryLayout();
      }
      // 首页可能被保留在后台。用气泡所在对话的输入框接管发射位置和边框。
      const current = home ? threadSurface(target) : box;
      if (!current) return retryLayout();
      // 长草稿清空后输入框会收起，原按钮也可能被停止按钮替换。
      const body = current.hasAttribute('data-composer-overflow') ? current :
        current.querySelector('[data-composer-body][data-composer-layout]') || current;
      const origin = home ? launchPoint(current) : originAt(now);
      if (!origin) return retryLayout();
      // 先确认底边进入可见区域，后续自动滚动由飞行动效跟随。
      const bounds = clip?.getBoundingClientRect();
      const top = bounds ? bounds.bottom + 1 : body.getBoundingClientRect().top;
      const limit = Math.min(origin.top - 12, top > 0 ? top : innerHeight);
      if (current !== box) {
        dropIntake();
        releaseBorder();
        box = current;
        box.setAttribute('data-cg-launch', '');
      }
      if (rect.bottom <= 0 || rect.bottom > limit || (bounds && rect.top < bounds.top - 1) ||
          rect.right <= 0 || rect.left >= innerWidth) {
        prime(now);
        // 只有结构变化时才重查屏外目标，滚动帧不重复扫描整段对话。
        if (recheck && queue && !clip) locate();
        return retryLayout();
      }
      // 宿主可能先给气泡占位，再淡入整行。完全透明时留在按钮聚气，
      // CSS 动画不触发节点变化，继续检查直到可见或本次发送等待超时。
      if (target.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) === false) {
        prime(now);
        return schedule();
      }
      // 新聊天切到对话页时直接显示首条消息。
      sample = { time:now, target, rect, originAt, animateEntry:!home };
      finish(true);
      const flight = preparing || createGlowFlight(origin, power, colors, factor, intake, painters, probe);
      launch(box, origin, getBubble, colors, flight, home, probe);
      preparing = intake = null;
    }
    // 布局过渡未必会产生滚动或节点变化，只在气泡刚插入时逐帧等待。
    function retryLayout() {
      if (target && performance.now() < settleUntil) schedule();
    }
    function schedule() {
      if (!tick) tick = requestAnimationFrame(check);
    }
    function releaseBorder() {
      box.removeAttribute('data-cg-launch');
    }
    function finish(launching = false) {
      box.removeAttribute('data-cg-follow-up');
      if (!launching) {
        dropIntake();
        releaseBorder();
        if (probe) probe.report({ reason:'noBubble', wait:performance.now() - probe.start });
      }
      watcher.disconnect();
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule, true);
      cancelAnimationFrame(tick);
      clearTimeout(timer);
      pending = null;
      refresh();
      if (!launching) feedback.idle?.();
    }
    // 空闲时的首发等命中后再开始流动，已在运行的边框始终保持原进度。
    if (queue) box.setAttribute('data-cg-follow-up', '');
    else if (!flow.taskButton(box)) box.setAttribute('data-cg-launch', '');
    // 同一帧可能经过清稿、插入、替换和滚动。合并后只读一次布局。
    const watcher = new MutationObserver(records => {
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
    // 最短显示可达 3 秒。只有原等待期满且本栏正文仍被加载动画隐藏时，才延长找气泡的时间。
    let timer = setTimeout(() => {
      if (!home && box.isConnected && !box.closest(inactive) &&
          conversation(box).querySelector('.cg-opening[data-cg-hold]')) {
        timer = setTimeout(finish, 3400);
      } else finish();
    }, home ? 6000 : 2600);
    pending = { finish, cleared, dropIntake, submitted };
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
    // 在输入前预热。切换对话只替换编辑器，暂停动效或离开页面才释放线程。
    painters.warm(palette(modeRoot));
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
    get busy() { return !!(composition || pending || flights.size || flow.passing); },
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
