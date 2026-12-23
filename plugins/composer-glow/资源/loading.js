'use strict';

// 只在新增节点中找原生等待标记，打开旧窗口时补查一次。无需读取消息内容。
function watchGlowLoading({ defaults, flow, skipExisting = false } = {}) {
  const selector = '[data-thread-opening-pending]';
  const transcript = '[data-thread-user-message-navigation-content]';
  const runningTurn = '[data-talvt-turn-state="in_progress"]';
  const placeholder = '[data-thread-opening-composer]';
  const rowSelector = '[data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-kind="local"]';
  const activeRow = rowSelector + '[data-app-action-sidebar-thread-active="true"]';
  const working = '[data-sidebar-indicator="working"], [data-sidebar-indicator="workingWithSideChatError"]';
  const composerId = '[data-codex-composer-root][data-composer-placement="thread"] > [data-above-composer-conversation-id]';
  const taskNodes = flow && [runningTurn, placeholder, composerId, flow.taskSurface].join(', ');
  const rowAttributes = ['data-sidebar-indicator', 'data-app-action-sidebar-thread-active',
    'data-app-action-sidebar-thread-id', 'data-app-action-sidebar-thread-host-id', 'data-sidebar-archive-thread-id',
    'data-app-shell-active-page', 'data-codex-inactive-chat-pane'];
  // 排队和引导与发送共用主色按钮，不能单凭颜色认定空闲。空稿时发送按钮可能被禁用。
  const idleButtons = 'button:is([data-composer-voice-start], [data-cg-send], ' +
    '[aria-label="发送"], [aria-label="發送"], [aria-label="傳送"], [aria-label="Send" i], ' +
    '[aria-label="发送消息"], [aria-label="傳送訊息"], [aria-label="Send message" i], ' +
    '[aria-label="继续"], [aria-label="繼續"], [aria-label="Resume" i], ' +
    '[data-composer-trailing-controls] button[type="submit"]:not([aria-label])):not([aria-busy="true"])';
  const controls = flow && flow.taskButtons + ', ' + idleButtons;
  const visibility = { visibilityProperty:true, opacityProperty:true };
  const ancestorVisibility = ['inert', 'hidden', 'aria-hidden'];
  const inactive = '[hidden], [aria-hidden="true"], [data-codex-inactive-chat-pane], [data-app-shell-active-page="false"]';
  const hidden = ':is([inert], ' + inactive + ')';
  const visibleTranscript = transcript + ':not(' + hidden + ', ' + hidden + ' *)';
  const active = new Map();
  const finishing = new Map();
  const motion = matchMedia('screen and (prefers-reduced-motion: no-preference) and (forced-colors: none) and (update: fast)');
  // 本地预览有默认值，正式窗口等首次设置到达后再决定是否观察文档。
  let settings = defaults ?? { mode:'off' };
  function canAnimate() {
    return settings.mode === 'animated' && motion.matches && !document.hidden &&
      document.documentElement?.dataset.reducedMotion !== 'true';
  }
  function minimum(view) {
    const duration = settings.loadingMinSeconds && canAnimate() ? settings.loadingMinSeconds * 1000 : 0;
    // 首次确认空闲已超过最短时长时，仍可提示原生等待，正文就绪后不再补时。
    return view?.idleAfter >= duration ? 0 : duration;
  }
  function add(parent, name, cls) {
    const item = document.createElement(name);
    if (cls) item.className = cls;
    parent.append(item);
    return item;
  }
  function clear(view) {
    view.tasks?.disconnect();
    view.tasks = view.blocker = null;
    clearLayer(view);
  }
  function clearLayer(view) {
    clearTimeout(view.timer);
    view.timer = null;
    view.shownAt = null;
    view.waitForContent?.disconnect();
    view.exit?.cancel();
    view.enter?.cancel();
    view.events?.abort();
    view.layer?.remove();
    // 可复用的图案不保留上一轮的父图层和过渡。
    view.art?.remove();
    view.art = view.waitForContent = view.exit = view.enter = null;
    view.events = null;
    view.layer = null;
  }
  function routeId() {
    const route = document.querySelector('meta[name="desktop-frame-revision"]')
      ? new URLSearchParams(location.hash.slice(1)).get('initialRoute') : location.pathname;
    return /^\/local\/([^/?#]+)/.exec(route)?.[1];
  }
  // 侧栏在切换前已有任务状态。只保留本次操作的行标识和运行标记，不读取标题或正文。
  let selection;
  function rememberRow(event) {
    selection = null;
    const row = event.target.closest?.(rowSelector);
    if (!row || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
        (event.type === 'keydown' ? !['Enter', ' '].includes(event.key) : event.button !== 0)) return;
    if (row.matches(activeRow) || row.closest('[data-sidebar-thread-drag-overlay]') ||
        event.target.closest('button')?.parentElement?.closest(rowSelector)) return;
    selection = { id:row.dataset.sidebarArchiveThreadId, key:row.dataset.appActionSidebarThreadId,
      hostId:row.dataset.appActionSidebarThreadHostId, running:row.matches(working),
      previous:routeId() ?? document.querySelector(activeRow)?.dataset.sidebarArchiveThreadId, at:performance.now() };
    // 缓存对话可能直接沿用主栏，既不挂等待标记，也不立即替换输入框。
    for (const view of active.values()) if (switching(view)) {
      // 结束旧一轮，不把它的跳过状态沿用到同栏下一枚等待标记。
      active.delete(view.host);
      clear(view);
    }
    for (const view of finishing.values()) if (switching(view)) finish(view);
    function switching({ target, host }) {
      if (!target?.main || host.closest(hidden)) return false;
      return target.key && selection.key ? target.key !== selection.key : target.id !== selection.id;
    }
  }
  function openingTarget(host) {
    const panel = host.closest('[data-app-shell-tab-panel-controller]');
    const tab = panel?.dataset.tabId;
    if (tab?.startsWith('sidechat:')) return { id:tab.slice('sidechat:'.length) };
    const main = !panel && !host.closest('[data-floating-chat-surface], [data-artifact-chat-pane]') &&
      host.closest('[data-app-shell-focus-area="main"], [data-app-shell-main-pane]');
    if (!main) return {};
    // 只在新一轮主栏加载开始时取走点击记录，上一轮清理和侧聊天均不能消费。
    const clicked = selection;
    selection = null;
    const id = routeId();
    // 地址更新可能晚于等待标记。旧地址不能盖掉刚选中的对话。
    if (clicked && performance.now() - clicked.at < 1500 &&
        (!id || id === clicked.previous || id === clicked.id)) return { main:true, ...clicked };
    return { main:true, id };
  }
  function sidebarState(target) {
    const { id, key, hostId } = target;
    if (!id && !key && !target.main) return;
    const query = key ? rowSelector + '[data-app-action-sidebar-thread-id="' + CSS.escape(key) + '"]'
      : id ? rowSelector + '[data-sidebar-archive-thread-id="' + CSS.escape(id) + '"]' : activeRow;
    let match;
    for (const row of document.querySelectorAll(query)) {
      if (row.closest('[data-sidebar-thread-drag-overlay]')) continue;
      const data = row.dataset;
      if (hostId && hostId !== data.appActionSidebarThreadHostId) continue;
      if (id && data.sidebarArchiveThreadId && id !== data.sidebarArchiveThreadId) continue;
      if (match && (match.dataset.appActionSidebarThreadId !== data.appActionSidebarThreadId ||
          match.dataset.appActionSidebarThreadHostId !== data.appActionSidebarThreadHostId)) return;
      if (!match || row.matches(working)) match = row;
    }
    if (!match) return target.at != null ? 'idle' : undefined;
    // 没有目标 ID 时，活动行可能还在切换，首帧前需再次按当前活动行确认。
    if (id || key) {
      target.key = match.dataset.appActionSidebarThreadId;
      target.hostId = match.dataset.appActionSidebarThreadHostId;
    }
    return match.matches(working) ? 'running' : 'idle';
  }
  // 本栏运行信号优先。普通对话一旦确认，输入框按钮短暂消失不打断本次计时。
  function taskState(view) {
    if (!flow) return 'idle'; // 本地预览没有客户端按钮。
    const { host } = view;
    const blocker = host.closest(hidden);
    if (blocker) {
      // 启动交接可能只解除 #root 的 inert。只观察当前挡住本栏的祖先自身。
      if (blocker !== host && view.blocker !== blocker) {
        view.blocker = blocker;
        view.tasks?.observe(blocker, { attributeFilter:ancestorVisibility });
      }
      return 'unknown';
    }
    const target = view.target ??= openingTarget(host);
    if (target.running) return 'running';
    const opening = !!host.querySelector(placeholder);
    // 分栏、浮窗和后台页不能借用主页面的活动行。忽略切换时尚未卸载的旧输入框。
    const nodes = host.querySelectorAll(taskNodes);
    for (const portal of nodes) {
      const id = portal.dataset.aboveComposerConversationId;
      if (!id || portal.closest(inactive) || !portal.parentElement.checkVisibility()) continue;
      if (target.id && target.id !== id) {
        // 对话一旦挂上自己的输入框，再回到上一个 ID 就是新切换，旧层应立即撤下。
        if (!target.confirmed && target.at != null && (opening || id === target.previous))
          return sidebarState(target);
        if (view.layer) return 'replaced';
        view.idleAfter = null;
        view.target = { id, confirmed:true, main:target.main };
      } else {
        target.id = id;
        target.confirmed = true;
      }
      break;
    }
    let state = sidebarState(view.target);
    if (state === 'running') return state;
    for (const el of nodes) {
      if (el.closest(inactive)) continue;
      // 最短显示期间正文由插件设为 visibility:hidden，仍需识别新出现的运行标记。
      if (el.matches(runningTurn)) {
        if (el.checkVisibility()) return 'running';
        continue;
      }
      if (!el.matches(flow.taskSurface) || el.closest('[data-composer-placement="home"], [data-turn-key]')) continue;
      if (el.hasAttribute('data-cg-follow-up') && el.checkVisibility(visibility)) return 'running';
      // 从按钮本身检查到祖先。窗口外圈保留的后台按钮不能用于本栏的判断。
      for (const button of el.querySelectorAll(controls)) {
        if (button.closest(inactive) || !button.checkVisibility(visibility)) continue;
        if (button.matches(flow.taskButtons)) return 'running';
        if (!opening) state = 'idle';
      }
    }
    return state;
  }
  function skip(view) {
    if (active.get(view.host) !== view) return finish(view);
    // 保留等待标记，避免切换样式或客户端替换读屏节点时重播。
    view.skipped = true;
    clear(view);
  }
  function allow(view) {
    if (view.skipped) return false;
    const state = taskState(view);
    if (state === 'running' || state === 'replaced') {
      skip(view);
      return false;
    }
    if (state === 'idle') view.idleAfter ??= performance.now() - view.startedAt;
    return view.idleAfter != null;
  }
  function syncTask(view) {
    if (!allow(view)) return;
    // 自动模式的 150 毫秒从原生等待开始计；确认空闲时不再重计。
    if (active.get(view.host) === view && pending(view) && (minimum() || view.timer == null)) render(view);
  }
  // 状态变化只影响本栏。输入框挂载、按钮替换、隐藏容器展开均在下一次绘制前复判。
  function watchTask(view) {
    function contains(nodes, selector) {
      for (const node of nodes) {
        if (node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))) return true;
      }
      return false;
    }
    function changed({ target, attributeName, addedNodes, removedNodes }) {
      if (ancestorVisibility.includes(attributeName) && target.contains(view.host)) return true;
      if (target.closest('.cg-opening, .cg-charge, .cg-orbit')) return false;
      if (attributeName === 'data-talvt-turn-state' || attributeName === 'data-thread-opening-composer' ||
          attributeName === 'data-composer-surface-variant' || attributeName === 'data-composer-appearance' ||
          attributeName === 'data-above-composer-conversation-id' || attributeName === 'data-cg-follow-up') return true;
      // 忽略输入文字和装饰节点。按钮或它的容器改变可见性时才重新查询本栏。
      const selector = target.closest(flow.taskSurface) ? 'button' : taskNodes;
      if (!attributeName) return contains(addedNodes, selector) || contains(removedNodes, selector);
      return target.matches(selector) || !!target.querySelector(selector);
    }
    view.tasks = new MutationObserver(records => {
      if (records.some(changed)) syncTask(view);
    });
    view.tasks.observe(view.host, { subtree:true, childList:true,
      attributeFilter:[...flow.taskAttributes, 'data-talvt-turn-state', 'data-thread-opening-composer',
        'data-composer-placement', 'data-above-composer-conversation-id', 'data-cg-send',
        'aria-busy', 'type', 'inert', 'style'] });
    if (view.blocker) view.tasks.observe(view.blocker, { attributeFilter:ancestorVisibility });
  }
  // 分栏初次挂载时尺寸可能尚未确定。比较相邻两帧的中心，避免在临时位置亮起。
  function reveal(view) {
    const { layer, events:{ signal } } = view;
    let frame;
    function settle(before) {
      frame = requestAnimationFrame(() => {
        if (signal.aborted || !layer.isConnected) return;
        const rect = layer.getBoundingClientRect();
        if (rect.width < 96 || rect.height < 96) return;
        if (Math.abs(rect.left + rect.width/2 - before.left - before.width/2) > 1 ||
            Math.abs(rect.top + rect.height/2 - before.top - before.height/2) > 1) {
          settle(rect);
          return;
        }
        if (!allow(view)) return;
        layer.setAttribute('data-cg-ready', '');
        if (canAnimate()) view.shownAt = performance.now();
        if (active.get(view.host) === view) maskPending(view);
        else waitOrFade(view);
      });
    }
    const layout = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      const rect = layer.getBoundingClientRect();
      if (rect.width < 96 || rect.height < 96) {
        view.shownAt = null;
        layer.removeAttribute('data-cg-ready');
        layer.removeAttribute('data-cg-hold');
        finish(view);
      } else if (!layer.hasAttribute('data-cg-ready')) settle(rect);
    });
    layout.observe(layer);
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(frame);
      layout.disconnect();
    }, { once:true });
  }
  function svg(parent, name, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.append(node);
    return node;
  }
  // 只在第一次选用时生成星尘。相同粒径、颜色的点合成一条圆头路径，之后按分栏复用。
  let dustTemplate;
  function stardust() {
    if (dustTemplate) return dustTemplate.parentNode ? dustTemplate.cloneNode(true) : dustTemplate;
    const dust = document.createElement('div');
    dust.className = 'cg-dust';
    let seed = 237;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const colors = ['var(--cg-ice)', 'var(--cg-lilac)', 'var(--cg-glint)'];
    const sizes = [.8, 1.35, 2.2, 3.5];
    // 前后两层投影到球面，外侧两层交错收拢。路径只描述形状，主题和配色由 CSS 接管。
    for (let i = 0; i < 4; i++) {
      const outer = i >= 2;
      const plane = add(dust, 'div', outer ? 'cg-infall' : 'cg-sphere');
      const field = svg(plane, 'svg', {
        viewBox:outer ? '-310 -220 620 440' : '-110 -110 220 220',
        fill:'none', 'stroke-linecap':'round'
      });
      const paths = Array(colors.length * sizes.length).fill('');
      for (let n = 0; n < (outer ? 180 : 500); n++) {
        const theta = random() * 2 * Math.PI;
        const r = outer ? 105 + 106 * random() : (84 + 16 * random()) * Math.sqrt(1 - random() ** 2);
        const x = Math.round(Math.cos(theta) * r * (outer ? 1.43 : 1));
        const y = Math.round(Math.sin(theta) * r);
        const tint = random() < .09 ? 2 : x + y * .6 > (random() - .5) * 100 ? 1 : 0;
        const size = Math.floor(4 * random() ** (outer ? 1.5 : 2.7));
        paths[tint * sizes.length + size] += 'M' + x + ' ' + y + 'h0';
      }
      paths.forEach((d, index) => {
        if (!d) return;
        const size = index % sizes.length;
        svg(field, 'path', { d, stroke:colors[Math.floor(index / sizes.length)],
          'stroke-width':sizes[size], opacity:.29 + .15 * size });
      });
    }
    return dustTemplate = dust;
  }
  // 每个速度层按色阶合并字符。排版只做一次，不为每个字符创建节点或启动动画。
  let rainTemplate;
  function codeRain() {
    if (rainTemplate) return rainTemplate.parentNode ? rainTemplate.cloneNode(true) : rainTemplate;
    const rain = document.createElement('div');
    rain.className = 'cg-rain';
    const curtain = add(rain, 'div', 'cg-rain-curtain');
    const alphabet = '01A7E8B3$;<>/={}[]()+-:';
    let seed = 7917;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let plane = 0; plane < 2; plane++) {
      const field = svg(add(curtain, 'div'), 'svg', {
        viewBox:'0 0 768 768', preserveAspectRatio:'xMidYMin slice'
      });
      const tones = Array.from({ length:11 }, () => ({ x:[], y:[], text:'' }));
      for (let col = plane; col < 46; col += 2) {
        const x = Math.round(9 + col * 16.7);
        const head = Math.floor(random() * 300);
        const count = 5 + Math.floor(random() * 6);
        const tint = col % 3 ? 0 : 5;
        for (let k = 0; k < count; k++) {
          const tone = tones[k === 0 ? 10 : tint + Math.floor(5 * (1 - k / count))];
          const glyph = alphabet[Math.floor(random() * alphabet.length)];
          // 440px 可见区 + 300px 循环位移，余下 28px 给边缘的完整字符。
          for (let y = (head - k * 15 + 300) % 300; y < 768; y += 300) {
            tone.x.push(x);
            tone.y.push(y);
            tone.text += glyph;
          }
        }
      }
      tones.forEach(({ x, y, text }, i) => {
        if (!text) return;
        svg(field, 'text', {
          x:x.join(' '), y:y.join(' '), opacity:i === 10 ? 1 : .08 + .17 * (i % 5),
          'font-weight':i === 10 ? 700 : 400, 'font-size':i === 10 ? 14 : 12,
          fill:i === 10 ? 'var(--cg-rain-tip)' : i < 5 ? 'var(--cg-rain-a)' : 'var(--cg-rain-b)'
        }).textContent = text;
      });
    }
    const prompt = add(rain, 'div', 'cg-rain-prompt');
    const mark = svg(prompt, 'svg', {
      viewBox:'0 0 64 48', fill:'none', stroke:'var(--cg-rain-tip)',
      'stroke-width':5, 'stroke-linecap':'round', 'stroke-linejoin':'round'
    });
    svg(mark, 'path', { d:'M8 8L25 24 8 40' });
    add(prompt, 'i');
    return rainTemplate = rain;
  }
  function watchRain(rain, signal) {
    let visible = false;
    const sync = () => rain.toggleAttribute('data-paused', !visible || document.hidden);
    const viewport = new IntersectionObserver(entries => {
      if (signal.aborted) return;
      visible = entries.at(-1).isIntersecting;
      sync();
    });
    sync();
    viewport.observe(rain);
    document.addEventListener('visibilitychange', sync, { signal });
    signal.addEventListener('abort', () => viewport.disconnect(), { once:true });
  }
  // 正文可能比等待标记的移除早一帧。先在本栏预留布局，交接时再放开正文。
  function maskPending(view) {
    const hold = !!minimum(view) && !view.host.closest(hidden);
    if (hold && view.layer.hasAttribute('data-cg-ready')) view.shownAt ??= performance.now();
    view.layer.toggleAttribute('data-cg-hold', hold);
  }
  function render(view) {
    const effect = settings.loadingEffect;
    if (view.skipped) return;
    if (settings.mode === 'off') return clear(view);
    if (view.layer && view.effect === effect) return maskPending(view);
    clearLayer(view);
    view.effect = effect;
    const layer = view.layer = document.createElement('div');
    layer.className = 'cg-opening';
    view.events = new AbortController();
    layer.setAttribute('aria-hidden', 'true');
    if (effect === 'shimmer') {
      const history = add(layer, 'div', 'cg-history');
      for (let i = 0; i < 5; i++) add(history, 'i').style.setProperty('--cg-line', i);
    } else {
      const center = add(layer, 'div', 'cg-open-center');
      if (effect === 'aurora') {
        const orbit = add(center, 'div', 'cg-aurora');
        add(orbit, 'i');
        add(orbit, 'i');
      } else if (effect === 'rain') {
        const rain = view.art = codeRain();
        center.append(rain);
        watchRain(rain, view.events.signal);
      } else {
        view.art = stardust();
        center.append(view.art);
        const star = svg(add(center, 'div', 'cg-spark'), 'svg', { viewBox:'0 0 64 64' });
        svg(star, 'path', { d:'M32 0Q35 29 64 32Q35 35 32 64Q29 35 0 32Q29 29 32 0Z' });
      }
    }
    maskPending(view);
    view.host.append(layer);
    reveal(view);
  }
  function pending(view) {
    return view.host.isConnected && view.marker.parentElement === view.host && view.marker.matches(selector);
  }
  function track(marker, host = marker.parentElement, skipped = false) {
    if (!host?.matches('.relative.flex-1') || active.has(host) || !host.isConnected) return;
    const previous = finishing.get(host);
    if (previous) finish(previous);
    const view = { host, marker, skipped, startedAt:performance.now() };
    active.set(host, view);
    if (skipped) return;
    const ready = allow(view);
    if (!view.skipped) {
      if (flow) watchTask(view);
      if (minimum()) {
        if (ready) render(view);
      } else {
        view.timer = setTimeout(() => {
          view.timer = null;
          syncTask(view);
        }, Math.max(0, 150 - (performance.now() - view.startedAt)));
      }
    }
    if (!pending(view)) untrack(view);
  }
  function finish(view) {
    if (finishing.get(view.host) !== view) return;
    finishing.delete(view.host);
    clear(view);
  }
  // 只淡入当前分栏的消息正文。保留客户端原本的透明度和滚动位置。
  function fadeTranscript(view, alpha, timing) {
    function start() {
      // 找到首个可见的正文容器就停止，避免继续遍历长对话。
      const content = view.host.querySelector(visibleTranscript);
      if (!content) return;
      view.waitForContent?.disconnect();
      const { progress } = view.exit.effect.getComputedTiming();
      if (progress == null || progress >= 1) return;
      view.enter = content.animate([{ opacity:1 - .9 * alpha }, {}], timing);
      view.enter.currentTime = view.exit.currentTime;
    }
    start();
    if (view.enter) return;
    // 正文可能稍后插入，或先挂载再解除隐藏。只在淡出期间等待，接入同一进度。
    view.waitForContent = new MutationObserver(start);
    view.waitForContent.observe(view.host, {
      subtree:true, childList:true,
      attributeFilter:['hidden', 'inert', 'aria-hidden', 'data-codex-inactive-chat-pane',
        'data-app-shell-active-page', 'data-thread-user-message-navigation-content']
    });
  }
  function untrack(view) {
    // 快速打开时真实输入框可能和正文同批挂载。原生等待已超过设置时长时不再补播。
    const quick = !view.layer && performance.now() - view.startedAt < minimum();
    const eligible = view.host.isConnected && (quick || view.layer?.isConnected) && allow(view);
    if (eligible && quick) render(view);
    active.delete(view.host);
    if (!eligible) return clear(view);
    finishing.set(view.host, view);
    waitOrFade(view);
  }
  function waitOrFade(view) {
    const { host, layer } = view;
    if (finishing.get(host) !== view || view.exit) return;
    clearTimeout(view.timer);
    if (!layer.isConnected || !canAnimate() || host.closest(hidden)) return finish(view);
    const duration = minimum(view);
    if (duration) {
      // 快速打开时正文可能比动画首帧更早就绪。先隐藏本栏正文，布局始终未就绪则放行。
      const now = performance.now();
      if (view.shownAt == null) {
        // 拖动滑块时也只给未就绪的图层一次等待机会。
        view.layoutDeadline ??= now + 500;
        if (now >= view.layoutDeadline) return finish(view);
        layer.setAttribute('data-cg-hold', '');
        view.timer = setTimeout(() => finish(view), Math.ceil(view.layoutDeadline - now));
        return;
      }
      const remaining = view.shownAt + duration - now;
      if (remaining > 0) {
        layer.setAttribute('data-cg-hold', '');
        view.timer = setTimeout(() => waitOrFade(view), Math.ceil(remaining));
        return;
      }
    }
    layer.removeAttribute('data-cg-hold');
    if (!layer.hasAttribute('data-cg-ready')) return finish(view);
    const style = getComputedStyle(layer);
    const alpha = Number(style.opacity);
    if (style.display === 'none' || style.getPropertyValue('--cg-still').trim() === 'none' ||
        alpha < .03) return finish(view);
    // 可能尚在淡入，按当前亮度交接。动画结束前各层继续运动。
    const timing = { duration:Math.round(180 + 180 * alpha), easing:'cubic-bezier(.32,0,.22,1)' };
    view.exit = layer.animate([{ opacity:alpha }, { opacity:0 }], { ...timing, fill:'forwards' });
    const done = () => finish(view);
    view.exit.finished.then(done, done);
    fadeTranscript(view, alpha, timing);
  }
  function syncActive() {
    // 从后台恢复时，原来的 150 毫秒定时器可能还没触发。
    for (const view of active.values()) if (pending(view)) syncTask(view);
  }
  function syncVisibility() {
    syncActive();
    if (!canAnimate()) for (const view of finishing.values()) finish(view);
  }
  const changes = new MutationObserver(records => {
    let sidebarChanged = false;
    for (const view of finishing.values()) if (!view.layer.isConnected) finish(view);
    for (const view of active.values()) {
      if (pending(view)) continue;
      // 客户端会把静默等待的 span 换成读屏用的状态节点，中间不应闪回空白。
      const replacement = view.host.isConnected && Array.from(view.host.children).find(node => node.matches(selector));
      if (replacement && view.marker.localName === 'span' && replacement.localName !== 'span') view.marker = replacement;
      else untrack(view);
    }
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.attributeName === 'data-reduced-motion') syncVisibility();
        else if (record.attributeName !== 'data-thread-opening-pending') sidebarChanged = true;
        else if (record.target.matches(selector)) track(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (!node.isConnected) {
          // 同一轮 DOM 更新内已添加又移除的等待标记。只接受原分栏已有正文的情况。
          if (node.matches(selector) && minimum() && record.target.matches?.('.relative.flex-1') &&
              !record.target.querySelector(':scope > ' + selector) && record.target.querySelector(visibleTranscript))
            track(node, record.target);
          continue;
        }
        if (node.matches(selector)) track(node);
        // 等待标记在正文之外。内容追加和装饰层挂载时无需搜索它们的子树。
        else if ((node.childElementCount || (flow && node.matches(rowSelector))) &&
            !node.matches('.cg-opening, ' + transcript) && !record.target.closest?.(transcript)) {
          if (node.childElementCount) node.querySelectorAll(selector).forEach(marker => track(marker));
          if (flow && !sidebarChanged && (active.size || finishing.size) &&
              (node.matches(rowSelector) || (node.childElementCount && node.querySelector(rowSelector))))
            sidebarChanged = true;
        }
      }
    }
    if (sidebarChanged) {
      syncActive();
      for (const view of finishing.values()) allow(view);
    }
  });
  function start() {
    if (flow) {
      window.addEventListener('click', rememberRow, true);
      window.addEventListener('keydown', rememberRow, true);
    }
    const attributeFilter = ['data-thread-opening-pending'];
    if (flow) attributeFilter.push(...rowAttributes);
    changes.observe(document, { subtree:true, childList:true, attributeFilter });
    if (document.documentElement) changes.observe(document.documentElement, { attributeFilter:['data-reduced-motion'] });
    document.addEventListener('visibilitychange', syncVisibility);
    motion.addEventListener('change', syncVisibility);
    // 内存压力解除后不为已经在等待的对话补播，也不让读屏标记替换触发重播。
    document.querySelectorAll(selector).forEach(marker => track(marker, marker.parentElement, skipExisting));
    skipExisting = false;
  }
  function stop() {
    selection = null;
    window.removeEventListener('click', rememberRow, true);
    window.removeEventListener('keydown', rememberRow, true);
    changes.disconnect();
    document.removeEventListener('visibilitychange', syncVisibility);
    motion.removeEventListener('change', syncVisibility);
    for (const view of active.values()) clear(view);
    active.clear();
    for (const view of finishing.values()) finish(view);
    dustTemplate = rainTemplate = null;
  }
  if (settings.mode !== 'off') start();
  return {
    update(next) {
      if (next.loadingEffect === settings.loadingEffect && next.mode === settings.mode &&
          next.loadingMinSeconds === settings.loadingMinSeconds) return;
      const wasOff = settings.mode === 'off';
      settings = next;
      if (next.mode === 'off') return stop();
      if (wasOff) return start();
      for (const view of finishing.values()) {
        if (next.mode !== 'animated') finish(view);
        else if (!view.exit) waitOrFade(view);
      }
      syncActive();
    },
    dispose:stop
  };
}
