'use strict';

// 路径只随尺寸改变。曲线按时间循环，浏览器在两次关键帧更新之间自行播放。
function watchGlowFlow(appearance, onIdle) {
  const loops = new Map(), passes = new Set();
  const borderStarts = new WeakMap();
  const events = new AbortController();
  const frame = document.createElement('div');
  frame.className = 'cg-window-frame';
  frame.setAttribute('aria-hidden', 'true');
  let speed = appearance.defaults.speed, distances = null, factor = 1;
  let lastPass, introBreath, taskSeen = false;

  // 与 flow.css 对应。运行时优先跟随输入框末端的追问按钮。
  const available = ':not([hidden], [aria-hidden="true"], [data-composer-voice-start])';
  const followUpSelector = 'button:is(.size-token-button-composer, [data-composer-trailing-controls] button):is(' +
    '[aria-label="排队"], [aria-label="加入佇列"], [aria-label="Queue" i],' +
    '[aria-label="引导"], [aria-label="引導"], [aria-label="Steer" i])';
  const stopSelector = 'button:is(.size-token-button-composer.bg-neutral-solid.text-neutral-solid,' +
    '[aria-label="停止"], [aria-label="Stop" i], [aria-label="停止生成"], [aria-label="Stop generation" i])';
  const followUp = followUpSelector + available;
  const stopButton = stopSelector + available;
  const taskSurface = '[data-composer-surface-variant]:not([data-composer-appearance="discussion"])';
  const taskAttributes = ['aria-label', 'aria-hidden', 'class', 'hidden', 'data-composer-trailing-controls',
    'data-composer-surface-variant', 'data-app-shell-active-page', 'data-codex-inactive-chat-pane',
    'data-composer-appearance', 'data-composer-voice-start', 'data-cg-follow-up'];
  // 当前输入框只认可见按钮，窗口外圈的全局扫描保留后台分栏的任务按钮。
  function taskButton(surface) {
    return surface.querySelector(followUp) || surface.querySelector(stopButton);
  }
  function hasTask(surface) {
    if (surface.hasAttribute('data-cg-follow-up') || taskButton(surface)) return true;
    // 后台分栏可能连同按钮一起隐藏。前台已收起的停止按钮不能让外圈继续呼吸。
    return !!surface.closest('[hidden], [aria-hidden="true"], [data-codex-inactive-chat-pane], [data-app-shell-active-page="false"]') &&
      !!(surface.querySelector(followUpSelector) || surface.querySelector(stopSelector));
  }

  // 曲线每段为 v0 + (v1 - v0) * (3u² - 2u³)。用其积分取每 0.1 秒的累计路程。
  function sample(points) {
    const result = [0];
    for (let i = 1; i < points.length; i++) {
      const [t0, v0] = points[i - 1], [t1, v1] = points[i];
      const steps = Math.round((t1 - t0) * 10), start = result.at(-1);
      for (let j = 1; j <= steps; j++) {
        const u = j / steps;
        result.push(start + j / 10 * (v0 + (v1 - v0) * u * u * (1 - u / 2)));
      }
    }
    return result;
  }

  // 短气泡沿用原来的圆形拖尾。长消息沿长边拉伸，短边限制渐变，避免另一边提前亮起。
  function messageTrail(w, h, half) {
    const base = Math.min(38, w * .3, h * .8);
    const reach = Math.min(112, base + Math.max(0, (half - 230) * .2, (h - 100) * .45));
    const x = Math.min(reach, w * .3, h * 2);
    const y = Math.min(reach, h * .8);
    // 拖尾中心落在亮芯后方。即使气泡很窄，转弯时两层也保持相接。
    const lag = Math.min(.48 * Math.sqrt(x * y), .8 * Math.min(x, y));
    return { x, y, lag };
  }

  // 两条路径都从底边中点向左。循环的两束光相隔半周，气泡两束光左右镜像。
  function path(w, h, r, loop = true) {
    // 气泡只保留最近一组尺寸的关键帧。颜色由样式继承，慢放倍速在播放时应用。
    if (!loop && lastPass?.w === w && lastPass.h === h && lastPass.r === r) return lastPass;
    const run = w / 2 - r, arc = Math.PI * r / 2, half = 2*run + 2*arc + h - 2*r;
    const trail = loop ? null : messageTrail(w, h, half);
    const lag = loop ? Math.min(52, half / 4, h * .65) : trail.lag;
    const length = loop ? 2*half : half + lag;
    function lightsAt(distance) {
      const s = loop ? (distance + length) % length : Math.max(0, Math.min(half, distance));
      const d = s > half ? s - half : s, u = Math.min(d, half - d);
      let x, y;
      if (u <= run) {
        x = w / 2 - u; y = h;
      } else if (u < run + arc) {
        const angle = (u - run) / r;
        x = r - r * Math.sin(angle); y = h - r + r * Math.cos(angle);
      } else {
        x = 0; y = h - r - (u - run - arc);
      }
      if (d > half / 2) y = h - y;
      // 气泡的左右分流和持续流光的半圈旋转都由 CSS 处理。
      if (s > half) { x = w - x; y = h - y; }
      return 'translate3d(' + x + 'px,' + y + 'px,0)';
    }
    // 光尾也要在转角处取样，避免从斜线切过圆角。每段直线只需首尾两帧。
    const stops = new Set([0, length]);
    for (const shift of loop ? [0, lag, half, half + lag] : [0, lag]) {
      const mark = d => stops.add(loop ? (d + shift) % length : d + shift);
      mark(0);
      mark(half);
      for (let i = 0; i <= 6; i++) {
        const d = run + arc * i / 6;
        mark(d);
        mark(half - d);
      }
    }
    if (loop) return { w, h, r, length, stops, lightsAt, lag, split:(run + arc / 2) / length };
    const marks = [...stops].sort((a, b) => a - b);
    const motion = shift => marks.map(d => ({ offset:d / length, transform:lightsAt(d - shift) }));
    const tails = motion(lag), heads = motion(0);
    // 汇合时让整组光点一起淡出，重叠区域的亮度保持不变。
    const fade = [{ opacity:1 }, { offset:half / length, opacity:1 }, { opacity:0 }];
    const keys = [fade, tails, heads, tails, heads];
    // 短消息留足分流时间。长消息加快整条路径，默认倍速下最长约两秒，仍走到顶部中央。
    const compact = Math.max(0, Math.min(1, (230 - half) / 130));
    const travel = Math.max(440, 1000 * length / 840) / .65;
    const bounded = travel <= 1050 ? travel : 1400 - 350 * Math.exp((1050 - travel) / 350);
    lastPass = { w, h, r, keys, trail, baseDuration:bounded + 260 * compact };
    return lastPass;
  }

  // 每束光先放拖尾，再放亮芯。只移动小光点，不逐帧重绘气泡背景。
  function beamLayer(className, beams) {
    const layer = document.createElement('div');
    layer.className = className;
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < beams; i++) {
      const pair = document.createElement('span');
      pair.append(document.createElement('i'), document.createElement('i'));
      layer.append(pair);
    }
    return layer;
  }
  // 输入框的伪元素为两束持续流光提供时钟。
  function mount(loop) {
    const target = loop.animation.effect.target;
    const layer = beamLayer('cg-orbit', 2);
    target.append(layer);
    loop.layer = layer;
    for (const dot of layer.querySelectorAll('i')) {
      loop.tracks.push(dot.animate([], { duration:4000, iterations:Infinity }));
    }
  }
  function beamFrames(route, samples, start) {
    const { length, lightsAt, lag } = route;
    const end = start + samples.at(-1);
    const marks = new Set(samples.map(d => start + d));
    // 单个节奏周期可能跨过多圈，也可能只走过一条边。
    for (let lap = 0; lap < end; lap += length) {
      for (const d of route.stops) if (lap + d > start && lap + d < end) marks.add(lap + d);
    }
    let i = 1;
    const heads = [], tails = [];
    for (const d of [...marks].sort((a, b) => a - b)) {
      while (i < samples.length - 1 && start + samples[i] < d) i++;
      const ratio = (d - start - samples[i - 1]) / (samples[i] - samples[i - 1]);
      const offset = d === end ? 1 : (i - 1 + ratio) / (samples.length - 1);
      heads.push({ offset, transform:lightsAt(d) });
      tails.push({ offset, transform:lightsAt(d - lag) });
    }
    return [tails, heads];
  }
  function frames(loop, iteration) {
    const { route, samples, origin, tracks } = loop;
    const start = (origin + iteration * samples.at(-1)) % route.length;
    const [tails, heads] = beamFrames(route, samples, start);
    // tracks[0] 是时钟，每束光按尾、头的顺序排列。
    for (let j = 1; j < tracks.length; j++) tracks[j].effect.setKeyframes(j % 2 ? tails : heads);
    loop.iteration = iteration;
  }
  function distanceAt(samples, phase) {
    const p = phase * (samples.length - 1), i = Math.min(Math.floor(p), samples.length - 2);
    return samples[i] + (samples[i + 1] - samples[i]) * (p - i);
  }
  function loopDuration(route) {
    return factor * (distances ? 4000 : 1000 * route.length / (Array.isArray(speed) ? speed[0][1] : speed));
  }
  // 新聊天首发时提前挂好光点。与气泡共用命中时间，页面忙时不必等撞击回调。
  function prepareBorder(surface, hit, probe) {
    const start = { hit, prime, apply, schedule, stop };
    borderStarts.set(surface, start);
    function prime() {
      if (borderStarts.get(surface) !== start || !taskButton(surface)) return;
      // 确定起飞时刻后就准备彩边，避免 animationstart 也被页面长任务推迟。
      // 已流动的输入框由 track 去重，不重置进度。晚出现的按钮仍由事件接管。
      const before = probe && performance.now();
      for (const animation of surface.getAnimations({ subtree:true })) track(animation);
      if (probe) probe.stats.borderPrimeCost = performance.now() - before;
    }
    function apply(loop) {
      start.loop = loop;
      for (const track of loop.tracks) track.startTime = start.hit;
      if (probe && probe.sent != null) {
        probe.stats.borderLead ??= start.hit - performance.now();
        probe.stats.borderScheduled = loop.tracks[1].startTime - probe.sent;
      }
    }
    function schedule(next) {
      if (borderStarts.get(surface) !== start) return;
      start.hit = next;
      if (start.loop) apply(start.loop);
    }
    function stop() {
      if (borderStarts.get(surface) !== start) return;
      borderStarts.delete(surface);
      // 飞行提前取消，仍在运行的输入框恢复正常流动。
      const now = performance.now();
      if (start.loop && start.hit > now)
        for (const track of start.loop.tracks) track.startTime = now;
    }
    return start;
  }
  function update(loop, route) {
    const { animation, route:old, samples } = loop;
    const timing = animation.effect.getComputedTiming();
    let progress = .5, phase = timing.progress || 0;
    if (old) {
      const d = loop.origin + timing.currentIteration * samples.at(-1) + distanceAt(samples, phase);
      const p = (d % old.length) / old.length;
      // 尺寸改变时保留所在边的相对位置，曲线本身的时间不随宽高缩放。
      const base = p >= .5 ? .5 : 0, t = p - base, u = Math.min(t, .5 - t);
      const v = u < old.split ? u * route.split / old.split :
        route.split + (u - old.split) * (.25 - route.split) / (.25 - old.split);
      progress = base + (t > .25 ? .5 - v : v);
    } else {
      // 与发射路径衔接，第一束从按钮正上方开始，另一束在对侧。
      const el = animation.effect.target;
      const surface = el.closest('[data-composer-surface-variant]') || el;
      const button = taskButton(surface) || surface.querySelector('button[data-cg-send]');
      if (button) {
        const rect = button.getBoundingClientRect();
        let x = rect.left + rect.width / 2 - el.getBoundingClientRect().left;
        if (getComputedStyle(el).getPropertyValue('--cg-flip').trim() === 'scaleX(-1)') x = route.w - x;
        progress = (route.length / 2 + x - route.w / 2) / route.length;
      }
    }
    const start = borderStarts.get(loop.surface);
    const scheduled = start && (!old || (start.loop === loop && performance.now() < start.hit));
    // 等待期间进度为零，按钮位置由路径原点保留。调整尺寸也不能提前开跑。
    if (scheduled) phase = 0;
    else if (!distances) phase = progress;
    else if (!old || samples.length === 2) phase = 0;
    const duration = loopDuration(route);
    loop.route = route;
    loop.samples = distances || [0, route.length];
    const offset = progress * route.length - distanceAt(loop.samples, phase);
    loop.origin = (offset % route.length + route.length) % route.length;
    if (!loop.layer) mount(loop);
    for (const track of loop.tracks) track.effect.updateTiming({ duration });
    frames(loop, 0);
    if (scheduled) start.apply(loop);
    else for (const track of loop.tracks) track.currentTime = phase * duration;
  }
  function radiusFor(radius, w, h) {
    const unit = radius.endsWith('%') ? Math.min(w, h) / 100 : 1;
    return Math.min(w / 2, h / 2, parseFloat(radius) * unit || 0);
  }
  function fit(el) {
    const loop = loops.get(el);
    const w = el.clientWidth, h = el.clientHeight;
    if (!loop || !w || !h) return;
    const radius = getComputedStyle(el, '::after').borderTopLeftRadius;
    const r = radiusFor(radius, w, h);
    const old = loop.route;
    if (old && old.w === w && old.h === h && old.r === r) return;
    update(loop, path(w, h, r));
  }
  function stopIntroBreath() {
    if (!introBreath) return;
    frame.removeAttribute('data-cg-intro');
    introBreath = null;
  }
  // 启动时只呼吸一次。预览页直接定位同一段 CSS 动画，支持暂停、慢放和回拖。
  function showIntroBreath(elapsed, startedAt = performance.now()) {
    if (elapsed < 0) return stopIntroBreath();
    if (events.signal.aborted) return;
    const breath = introBreath ??= { startedAt, preview:elapsed != null };
    if (!breath.preview) {
      // 与 cg-window-intro 共用触边时刻。窗口重新显示时只播放剩余的呼吸。
      elapsed = Math.max(0, performance.now() - breath.startedAt);
      if (elapsed >= 1800) return stopIntroBreath();
    }
    if (document.hidden) return;
    if (!breath.tracks) {
      syncFrame();
      if (taskSeen || document.querySelector('[data-cg-launch]')) return stopIntroBreath();
      // 主界面已就绪时，标题栏可能还没完成首次定位。
      if (!frame.isConnected) document.body.append(frame);
      frame.setAttribute('data-cg-intro', '');
      const tracks = frame.getAnimations({ subtree:true }).filter(a => a.animationName === 'cg-window-intro');
      if (!tracks.length) return stopIntroBreath();
      breath.tracks = tracks;
      if (!breath.preview) tracks[0].onfinish = () => {
        if (introBreath === breath) stopIntroBreath();
      };
      else for (const track of tracks) track.pause();
    }
    for (const track of breath.tracks) track.currentTime = elapsed;
  }
  function retime(animation, duration) {
    const time = animation.currentTime, previous = animation.effect.getComputedTiming().duration;
    if (duration === previous) return;
    animation.effect.updateTiming({ duration });
    // 预排的绕边在命中前时间为负。只缩放播放进度，不能缩放剩余等待时间。
    if (time > 0) animation.currentTime = time * duration / previous;
  }
  // 绕边层随气泡一起滚动和回弹，汇合后立即移除。
  function stopPasses() {
    for (const entry of passes) entry.stop();
  }
  function pass(getBubble, colors, impactTime, border) {
    const tracks = [];
    const entry = { stop, tracks };
    const light = beamLayer('cg-message-pass', 2);
    const style = light.style;
    // 沿用发射时的配色，避免气泡和排队行继承到不同的设置。
    style.setProperty('--cg-ice', colors.first);
    style.setProperty('--cg-lilac', colors.second);
    style.setProperty('--cg-center', colors.center || '#fff');
    style.setProperty('--cg-width', colors.width + 'px');
    let route, scrollTrack, retry, scrollRange, trimTop = 0, trimBottom = 0;
    const resize = new ResizeObserver(([{ contentRect }]) => {
      if (light.isConnected && contentRect.width && contentRect.height) attach(light.parentElement);
      else reconnect();
    });
    const visibility = new IntersectionObserver(entries => {
      if (!passes.has(entry) || entries.at(-1).isIntersecting) return;
      reconnect();
    });
    // 碎光结束后，绕边仍可能遇到临时气泡卸载。只在节点丢失时复用发送跟踪的重接期限。
    function reconnect() {
      if (!passes.has(entry) || retry) return;
      retry = requestAnimationFrame(time => {
        retry = 0;
        const sample = getBubble(time, impactTime);
        if (sample === null) return reconnect();
        if (!sample?.target?.isConnected) {
          if (sample && time < impactTime) return;
          return stop();
        }
        // 命中前由飞行决定是否落地。命中后只露出上半截也要让光点沿剩余边框走完。
        if (time >= impactTime && sample.outside && !sample.partial) return stop();
        attach(sample.target);
      });
    }
    function schedule(hit) {
      impactTime = hit;
      for (const track of tracks) track.startTime = hit;
      border?.schedule(hit);
    }
    function stop() {
      if (!passes.delete(entry)) return;
      cancelAnimationFrame(retry);
      resize.disconnect();
      visibility.disconnect();
      scrollTrack?.cancel();
      for (const track of tracks) track.cancel();
      tracks.length = 0;
      light.remove();
      if (!passes.size) onIdle?.();
    }
    // 队列独立滚动时，绕边层与弹体共用可见范围。比例相对行高，避免入场缩放改变裁剪量。
    function fitRow({ trimTop:top = 0, trimBottom:bottom = 0 }) {
      if (top === trimTop && bottom === trimBottom) return;
      trimTop = top;
      trimBottom = bottom;
      style.top = top ? top * 100 + '%' : '';
      style.bottom = bottom ? bottom * 100 + '%' : '';
    }
    function attach(target) {
      if (!passes.has(entry)) return;
      if (!target) return stop();
      // 与输入框一样按局部尺寸生成路径。滚动和 transform 不改变布局尺寸。
      fitRow(getBubble()?.rect || {});
      const w = target.clientWidth, height = target.clientHeight;
      const h = height * (1 - trimTop - trimBottom);
      if (!w || !h) return performance.now() < impactTime + 100 ? reconnect() : stop();
      const moved = light.parentElement !== target;
      const css = getComputedStyle(target);
      const r = radiusFor(css.borderTopLeftRadius, w, h);
      const range = css.overflowY === 'auto' || css.overflowY === 'scroll' ? target.scrollHeight - height : 0;
      if (moved) {
        visibility.unobserve(light);
        visibility.takeRecords();
        target.append(light);
        visibility.observe(light);
      }
      if (!moved && scrollRange === range && route?.w === w && route.h === h && route.r === r) return;
      scrollRange = range;
      // 只有气泡本身能滚动时才抵消正文的位移。由浏览器同步，不监听对话滚动。
      scrollTrack?.cancel();
      if (range > 0 && typeof ScrollTimeline === 'function') {
        scrollTrack = light.animate({ transform:['translateY(0)', 'translateY('+range+'px)'] },
          { timeline:new ScrollTimeline({ source:target, axis:'y' }), fill:'both' });
      }
      if (route && route.w === w && route.h === h && route.r === r) return;
      route = path(w, h, r, false);
      const { keys, baseDuration, trail } = route;
      const duration = baseDuration * glowSendDurationFactor(factor);
      style.setProperty('--cg-reach-x', trail.x + 'px');
      style.setProperty('--cg-reach-y', trail.y + 'px');
      if (tracks.length) {
        tracks.forEach((track, i) => {
          track.effect.setKeyframes(keys[i]);
          retime(track, duration);
        });
      } else {
        // 在飞行开始时就提交绕边，命中时无需等页面回调再创建图层。
        if (performance.now() >= impactTime + duration) return stop();
        for (const el of [light, ...light.querySelectorAll('i')])
          tracks.push(el.animate(keys[tracks.length], { duration, easing:'linear' }));
        schedule(impactTime);
        tracks[0].onfinish = () => { if (tracks[0]?.playState === 'finished') stop(); };
        tracks[0].oncancel = stop;
        resize.observe(light, { box:'border-box' });
      }
    }
    passes.add(entry);
    attach(getBubble()?.target);
    return { stop, schedule, attach, fitRow,
      get startTime() { return tracks[0]?.startTime; },
      get running() { return tracks[0]?.currentTime > 0; }
    };
  }
  function syncIteration(loop) {
    if (!distances || !loop?.route) return;
    const iteration = loop.animation.effect.getComputedTiming().currentIteration;
    if (iteration !== null && iteration !== loop.iteration) frames(loop, iteration);
  }
  function repeat(event) {
    if (event.animationName === 'cg-border-loop' && event.pseudoElement === '::after')
      syncIteration(loops.get(event.target));
  }
  function listenForCycles() {
    if (distances && loops.size && !document.hidden) document.addEventListener('animationiteration', repeat, true);
    else document.removeEventListener('animationiteration', repeat, true);
  }
  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) fit(target);
  });
  const viewport = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const loop = loops.get(target);
      if (!loop || loop.visible === isIntersecting) continue;
      loop.visible = isIntersecting;
      followLoop(target, loop);
    }
  });
  let frameSync = 0;
  function scheduleFrameSync() {
    if (frameSync || events.signal.aborted) return;
    frameSync = requestAnimationFrame(() => {
      frameSync = 0;
      syncFrame();
    });
  }
  function hasVisibleLoop() {
    if (!loops.size) return false;
    for (const [el, loop] of loops) if (loop.visible && el.isConnected) return true;
    return false;
  }
  function mayChangeTask(nodes) {
    // 文本替换和普通叶节点不可能增减输入框或任务按钮。保留整棵子树移动的检查。
    for (const node of nodes) {
      if (node.nodeType === 1 && (node.childElementCount || node.localName === 'button' ||
          node.hasAttribute('data-composer-surface-variant'))) return true;
    }
    return false;
  }
  function affectsTask(record) {
    if (record.type === 'childList') return mayChangeTask(record.addedNodes) || mayChangeTask(record.removedNodes);
    if (record.attributeName === 'class' || record.attributeName === 'aria-label' ||
        record.attributeName === 'data-composer-voice-start') return record.target.localName === 'button';
    return true;
  }
  // 输入框自身的观察器收不到整个分栏被移除的通知。复用任务观察器，
  // 每批只查已绑定容器的连接状态，重排后仍在文档内的输入框保持原绑定。
  let composer, onDetach;
  function watchComposer(surface, detach) {
    composer = surface;
    onDetach = detach;
  }
  const taskObserver = new MutationObserver(records => {
    if (composer && !composer.isConnected) onDetach();
    // 可见的输入框流光已经能确认任务在运行。隐藏、取消或移除时再检查其他分栏。
    if (!frameSync && !hasVisibleLoop() && records.some(affectsTask)) scheduleFrameSync();
  });
  function beginTask() {
    taskSeen = true;
    scheduleFrameSync();
  }
  // 任一分栏还在运行时，窗口外圈保持呼吸。任务状态跨对话共享。
  function syncFrame() {
    let running = hasVisibleLoop();
    if (!running) {
      for (const surface of document.querySelectorAll(taskSurface)) {
        if (hasTask(surface)) { running = true; break; }
      }
    }
    // 已开始的首次呼吸自然接入任务节奏。极短任务结束时，描边和光晕一起恢复静止。
    if (running) taskSeen = true;
    else if (frame.hasAttribute('data-cg-running')) stopIntroBreath();
    frame.toggleAttribute('data-cg-running', running);
  }
  function followLoop(el, loop) {
    syncFrame();
    if (document.hidden || !loop.visible) {
      for (const track of loop.tracks) track.playbackRate = 0;
      observer.unobserve(el);
      return;
    }
    for (const track of loop.tracks) if (!track.playbackRate) track.playbackRate = 1;
    fit(el);
    syncIteration(loop);
    observer.observe(el, { box:'border-box' });
  }
  function visibility() {
    if (!document.hidden && introBreath && !introBreath.preview) showIntroBreath();
    for (const [el, loop] of loops) followLoop(el, loop);
    listenForCycles();
  }
  function untrack(el) {
    const loop = loops.get(el);
    if (!loop) return;
    const start = borderStarts.get(loop.surface);
    if (start?.loop === loop) start.loop = null;
    loops.delete(el);
    if (!events.signal.aborted) syncFrame();
    observer.unobserve(el);
    viewport.unobserve(el);
    for (let i = 1; i < loop.tracks.length; i++) loop.tracks[i].cancel();
    loop.layer?.remove();
  }
  function track(animation) {
    if (animation.animationName !== 'cg-border-loop' || animation.effect?.pseudoElement !== '::after') return;
    const el = animation.effect.target;
    if (!el || loops.get(el)?.animation === animation) return;
    const surface = el.closest('[data-composer-surface-variant]');
    if (!surface) return;
    // 快速切换模式时旧动画的 cancel 可能还没到，重新观察以取得新动画的首帧。
    untrack(el);
    const loop = { animation, surface, tracks:[animation], visible:true };
    loops.set(el, loop);
    viewport.observe(el);
    followLoop(el, loop);
    listenForCycles();
    animation.addEventListener('cancel', () => {
      if (loops.get(el)?.animation !== animation) return;
      untrack(el);
      listenForCycles();
    }, { once:true, signal:events.signal });
  }
  function start(event) {
    if (event.animationName !== 'cg-border-loop' || event.pseudoElement !== '::after') return;
    for (const animation of event.target.getAnimations({ subtree:true })) track(animation);
  }
  document.addEventListener('animationstart', start, true);
  document.addEventListener('visibilitychange', visibility, { signal:events.signal });
  taskObserver.observe(document, { childList:true, subtree:true, attributeFilter:taskAttributes });
  for (const animation of document.getAnimations()) track(animation);
  syncFrame();
  return {
    frame,
    get passing() { return passes.size > 0; },
    pass, stopPasses, prepareBorder, beginTask, showIntroBreath, stopIntroBreath, watchComposer,
    taskSurface, taskAttributes, taskButtons:followUp + ', ' + stopButton,
    taskButton, isFollowUp:button => button.matches(followUp),
    // 慢放只改变播放时间，切换时保留光点所在的位置和曲线当前的周期。
    setFactor(value = 1) {
      const next = value === 2 ? 2 : 1;
      if (next === factor) return;
      const loopRatio = next / factor;
      const passRatio = glowSendDurationFactor(next) / glowSendDurationFactor(factor);
      factor = next;
      const scale = (animation, ratio) => retime(animation, animation.effect.getComputedTiming().duration * ratio);
      for (const loop of loops.values()) if (loop.route)
        for (const track of loop.tracks) scale(track, loopRatio);
      for (const entry of passes) for (const track of entry.tracks) scale(track, passRatio);
    },
    setSpeed(value) {
      if (appearance.sameSpeed(value, speed)) return;
      const wasLinear = !distances;
      speed = value;
      distances = Array.isArray(value) && value.some(p => p[1] !== value[0][1])
        ? sample(appearance.speedPoints(value)) : null;
      listenForCycles();
      for (const loop of loops.values()) {
        if (!loop.route) continue;
        // 匀速之间切换只改变时长，沿用已有路径和关键帧。
        if (wasLinear && !distances) {
          const duration = loopDuration(loop.route);
          for (const track of loop.tracks) retime(track, duration);
        }
        else update(loop, loop.route);
      }
    },
    dispose() {
      events.abort();
      stopIntroBreath();
      cancelAnimationFrame(frameSync);
      stopPasses();
      frame.remove();
      taskObserver.disconnect();
      watchComposer(null);
      document.removeEventListener('animationstart', start, true);
      document.removeEventListener('animationiteration', repeat, true);
      for (const el of loops.keys()) untrack(el);
      viewport.disconnect();
      observer.disconnect();
      lastPass = null;
    }
  };
}
