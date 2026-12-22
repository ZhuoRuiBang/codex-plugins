'use strict';

// 只在新增节点中找原生等待标记，打开旧窗口时补查一次。无需读取消息内容。
function watchGlowLoading(appearance) {
  const selector = '[data-thread-opening-pending]';
  const transcript = '[data-thread-user-message-navigation-content]';
  const hidden = ':is([inert], [hidden], [aria-hidden="true"], [data-codex-inactive-chat-pane])';
  const visibleTranscript = transcript + ':not(' + hidden + ', ' + hidden + ' *)';
  const active = new Map();
  const fading = new Map();
  // 本地预览有默认值，正式窗口等首次设置到达后再决定是否观察文档。
  let settings = appearance?.defaults ?? { mode:'off' };
  function add(parent, name, cls) {
    const item = document.createElement(name);
    if (cls) item.className = cls;
    parent.append(item);
    return item;
  }
  function clear(view) {
    clearTimeout(view.timer);
    view.waitForContent?.disconnect();
    view.exit?.cancel();
    view.enter?.cancel();
    view.events?.abort();
    view.layer?.remove();
    view.events = null;
    view.layer = null;
  }
  // 分栏初次挂载时尺寸可能尚未确定。比较相邻两帧的中心，避免在临时位置亮起。
  function reveal(layer, signal) {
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
        layer.setAttribute('data-cg-ready', '');
      });
    }
    const layout = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      const rect = layer.getBoundingClientRect();
      if (rect.width < 96 || rect.height < 96) layer.removeAttribute('data-cg-ready');
      else if (!layer.hasAttribute('data-cg-ready')) settle(rect);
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
    if (dustTemplate) return dustTemplate.cloneNode(true);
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
    dustTemplate = dust;
    return dust.cloneNode(true);
  }
  // 每个速度层按色阶合并字符。排版只做一次，不为每个字符创建节点或启动动画。
  let rainTemplate;
  function codeRain() {
    if (rainTemplate) return rainTemplate.cloneNode(true);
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
    rainTemplate = rain;
    return rain.cloneNode(true);
  }
  function watchRain(rain, signal) {
    let visible = false;
    const sync = () => rain.toggleAttribute('data-paused', !visible || document.hidden);
    const viewport = new IntersectionObserver(entries => {
      visible = entries.at(-1).isIntersecting;
      sync();
    });
    sync();
    viewport.observe(rain);
    document.addEventListener('visibilitychange', sync, { signal });
    signal.addEventListener('abort', () => viewport.disconnect(), { once:true });
  }
  function render(view) {
    const effect = settings.loadingEffect;
    if (settings.mode === 'off') return clear(view);
    if (view.layer && view.effect === effect) return;
    clear(view);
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
        const rain = codeRain();
        center.append(rain);
        watchRain(rain, view.events.signal);
      } else {
        center.append(stardust());
        const star = svg(add(center, 'div', 'cg-spark'), 'svg', { viewBox:'0 0 64 64' });
        svg(star, 'path', { d:'M32 0Q35 29 64 32Q35 35 32 64Q29 35 0 32Q29 29 32 0Z' });
      }
    }
    view.host.append(layer);
    reveal(layer, view.events.signal);
  }
  function pending(view) {
    return view.host.isConnected && view.marker.parentElement === view.host && view.marker.matches(selector);
  }
  function track(marker) {
    const host = marker.parentElement;
    if (!host?.matches('.relative.flex-1') || active.has(host) || !host.isConnected) return;
    finishFade(host);
    const view = { host, marker };
    active.set(host, view);
    view.timer = setTimeout(() => {
      view.timer = null;
      if (pending(view)) render(view);
    }, 150);
  }
  function finishFade(host, view = fading.get(host)) {
    if (!view || fading.get(host) !== view) return;
    fading.delete(host);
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
      attributeFilter:['hidden', 'inert', 'aria-hidden', 'data-codex-inactive-chat-pane', 'data-thread-user-message-navigation-content']
    });
  }
  function untrack(view) {
    active.delete(view.host);
    const { host, layer } = view;
    if (!layer?.isConnected || !layer.hasAttribute('data-cg-ready') ||
        document.hidden || settings.mode !== 'animated') return clear(view);
    const style = getComputedStyle(layer);
    const alpha = Number(style.opacity);
    if (style.display === 'none' || style.getPropertyValue('--cg-still').trim() === 'none' ||
        alpha < .03) return clear(view);
    // 可能尚在淡入，按当前亮度交接。动画结束前各层继续运动。
    const timing = { duration:Math.round(180 + 180 * alpha), easing:'cubic-bezier(.32,0,.22,1)' };
    view.exit = layer.animate([{ opacity:alpha }, { opacity:0 }], { ...timing, fill:'forwards' });
    fading.set(host, view);
    const done = () => finishFade(host, view);
    view.exit.finished.then(done, done);
    fadeTranscript(view, alpha, timing);
  }
  const changes = new MutationObserver(records => {
    for (const view of fading.values()) if (!view.layer.isConnected) finishFade(view.host);
    for (const view of active.values()) {
      if (pending(view)) continue;
      // 客户端会把静默等待的 span 换成读屏用的状态节点，中间不应闪回空白。
      const replacement = view.host.isConnected && Array.from(view.host.children).find(node => node.matches(selector));
      if (replacement && replacement.localName !== view.marker.localName) view.marker = replacement;
      else untrack(view);
    }
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.matches(selector)) track(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.isConnected) continue;
        if (node.matches(selector)) track(node);
        // 等待标记在正文之外。内容追加和装饰层挂载时无需搜索它们的子树。
        else if (node.childElementCount && !node.matches('.cg-opening, ' + transcript) &&
            !record.target.closest?.(transcript)) node.querySelectorAll(selector).forEach(track);
      }
    }
  });
  function start() {
    changes.observe(document, { subtree:true, childList:true, attributeFilter:['data-thread-opening-pending'] });
    document.querySelectorAll(selector).forEach(track);
  }
  function stop() {
    changes.disconnect();
    for (const view of active.values()) clear(view);
    active.clear();
    for (const host of fading.keys()) finishFade(host);
  }
  if (settings.mode !== 'off') start();
  return {
    update(next) {
      if (next.loadingEffect === settings.loadingEffect && next.mode === settings.mode) return;
      const wasOff = settings.mode === 'off';
      settings = next;
      if (next.mode === 'off') return stop();
      if (wasOff) return start();
      if (next.mode !== 'animated') for (const host of fading.keys()) finishFade(host);
      for (const view of active.values()) if (view.timer === null && pending(view)) render(view);
    },
    dispose:stop
  };
}
