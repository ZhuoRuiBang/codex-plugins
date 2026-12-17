'use strict';

// 路径只随尺寸改变。曲线按时间循环，浏览器在两次关键帧更新之间自行播放。
function watchGlowFlow(appearance, onIdle) {
  const loops = new Map(), passes = new Set();
  const events = new AbortController();
  let speed = appearance.defaults.speed, distances = null, factor = 1;
  let lastPass;

  // 与 flow.css 对应。运行时优先跟随输入框末端的追问按钮。
  const available = ':not([hidden], [aria-hidden="true"], [data-composer-voice-start])';
  const followUp = 'button:is(.size-token-button-composer, [data-composer-trailing-controls] button):is(' +
    '[aria-label="排队"], [aria-label="加入佇列"], [aria-label="Queue" i],' +
    '[aria-label="引导"], [aria-label="引導"], [aria-label="Steer" i])' + available;
  const stopButton = 'button:is(.size-token-button-composer.bg-neutral-solid.text-neutral-solid,' +
    '[aria-label="停止"], [aria-label="Stop" i], [aria-label="停止生成"], [aria-label="Stop generation" i])' + available;
  function taskButton(surface) {
    return surface.querySelector(followUp) || surface.querySelector(stopButton);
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

  // 两条路径都从底边中点向左。输入框两束光相隔半周，气泡两束光左右镜像。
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
      // 气泡沿两边镜像分流。持续流光只移动小光点，第二组由 CSS 旋转半圈。
      if (!loop) return (x - trail.x) + 'px ' + (y - trail.y) + 'px';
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
    const keys = [...stops].sort((a, b) => a - b).map(d => ({
      offset:d / length, backgroundPosition:lightsAt(d) + ',' + lightsAt(d - lag),
      opacity:Math.min(1, (length - d) / lag)
    }));
    // 单侧路程很短时，给分流和汇合多留一点时间。长气泡保持原速。
    const compact = Math.max(0, Math.min(1, (230 - half) / 130));
    const travel = Math.max(440, 1000 * length / 840) / .65;
    lastPass = { w, h, r, keys, trail, baseDuration:travel + 260 * compact };
    return lastPass;
  }

  // 伪元素动画只负责指示任务状态并提供时钟。合成层仅在有任务时存在。
  function mount(loop) {
    const layer = document.createElement('div');
    layer.className = 'cg-orbit';
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 2; i++) {
      const pair = document.createElement('span');
      pair.append(document.createElement('i'), document.createElement('i'));
      layer.append(pair);
    }
    loop.animation.effect.target.append(layer);
    loop.layer = layer;
    for (const dot of layer.querySelectorAll('i')) {
      loop.tracks.push(dot.animate([], { duration:4000, iterations:Infinity }));
    }
  }
  function frames(loop, iteration) {
    const { route, samples, origin, tracks } = loop;
    const { length, lightsAt, lag } = route;
    const start = (origin + iteration * samples.at(-1)) % length;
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
    // tracks[0] 是时钟，其后按尾、头的顺序排列两组光点。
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
    if (!distances) phase = progress;
    else if (!old || samples.length === 2) phase = 0;
    const duration = loopDuration(route);
    loop.route = route;
    loop.samples = distances || [0, route.length];
    const offset = progress * route.length - distanceAt(loop.samples, phase);
    loop.origin = (offset % route.length + route.length) % route.length;
    if (!loop.layer) mount(loop);
    for (const track of loop.tracks) track.effect.updateTiming({ duration });
    frames(loop, 0);
    for (const track of loop.tracks) track.currentTime = phase * duration;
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
  function retime(animation, duration) {
    const time = animation.currentTime, previous = animation.effect.getComputedTiming().duration;
    if (duration === previous) return;
    animation.effect.updateTiming({ duration });
    if (time !== null) animation.currentTime = time * duration / previous;
  }
  // 气泡由宿主管理。在独立图层上描一次边，滚动时跟随，汇合后立即移除。
  function stopPasses() {
    for (const entry of passes) entry.stop();
  }
  function pass(getBubble, colors, impactTime, elapsed = 0) {
    const entry = { stop };
    const light = document.createElement('div');
    light.className = 'cg-message-pass';
    light.setAttribute('aria-hidden', 'true');
    const style = light.style;
    // 独立图层在输入框外，默认色也要覆盖已保存的根节点配色。
    style.setProperty('--cg-ice', colors.first);
    style.setProperty('--cg-lilac', colors.second);
    style.setProperty('--cg-center', colors.center || '#fff');
    style.setProperty('--cg-width', colors.width + 'px');
    let animation, frame, w, h, previous, lastTarget;
    function stop() {
      if (!passes.delete(entry)) return;
      cancelAnimationFrame(frame);
      animation?.cancel();
      light.remove();
      if (!passes.size) onIdle?.();
    }
    function follow(now) {
      const sample = getBubble(now);
      if (!sample || sample.rect.bottom < 0 || sample.rect.top >= innerHeight) return stop();
      const { target, rect } = sample;
      // 滚动和静止时复用布局尺寸。入场缩放只更新变换，换行或换节点再计算路径。
      const replaced = target !== lastTarget;
      const resized = replaced || rect.width !== previous.width || rect.height !== previous.height;
      const width = resized ? target.offsetWidth : w, height = resized ? target.offsetHeight : h;
      if (!width || !height) return stop();
      if (replaced || width !== w || height !== h) {
        w = width; h = height;
        lastTarget = target;
        const r = radiusFor(getComputedStyle(target).borderTopLeftRadius, w, h);
        Object.assign(style, { width:w+'px', height:h+'px', borderRadius:r+'px' });
        const { keys, baseDuration, trail } = path(w, h, r, false);
        const duration = baseDuration * glowSendDurationFactor(factor);
        style.setProperty('--cg-reach-x', trail.x + 'px');
        style.setProperty('--cg-reach-y', trail.y + 'px');
        if (animation) {
          animation.effect.setKeyframes(keys);
          retime(animation, duration);
        } else {
          // 主线程忙时，独立画布可能已经命中。绕边从同一时间轴继续。
          if (elapsed >= duration) return stop();
          document.body.append(light);
          animation = light.animate(keys, { duration, easing:'linear' });
          animation.startTime = impactTime - elapsed;
          entry.animation = animation;
          animation.onfinish = stop;
        }
      }
      if (resized || previous.left !== rect.left || previous.top !== rect.top) {
        style.transform = 'translate('+rect.left+'px,'+rect.top+'px) scale('+rect.width/w+','+rect.height/h+')';
        previous = rect;
      }
      frame = requestAnimationFrame(follow);
    }
    passes.add(entry);
    follow(impactTime);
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
  function followLoop(el, loop) {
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
    for (const [el, loop] of loops) followLoop(el, loop);
    listenForCycles();
  }
  function untrack(el) {
    const loop = loops.get(el);
    if (!loop) return;
    loops.delete(el);
    observer.unobserve(el);
    viewport.unobserve(el);
    for (let i = 1; i < loop.tracks.length; i++) loop.tracks[i].cancel();
    loop.layer?.remove();
  }
  function track(animation) {
    if (animation.animationName !== 'cg-border-loop' || animation.effect?.pseudoElement !== '::after') return;
    const el = animation.effect.target;
    if (!el || loops.get(el)?.animation === animation) return;
    // 快速切换模式时旧动画的 cancel 可能还没到，重新观察以取得新动画的首帧。
    untrack(el);
    const loop = { animation, tracks:[animation], visible:true };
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
  for (const animation of document.getAnimations()) track(animation);
  return {
    get passing() { return passes.size > 0; },
    pass, stopPasses, taskButton, isFollowUp:button => button.matches(followUp),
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
      for (const entry of passes) scale(entry.animation, passRatio);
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
      stopPasses();
      document.removeEventListener('animationstart', start, true);
      document.removeEventListener('animationiteration', repeat, true);
      for (const el of loops.keys()) untrack(el);
      viewport.disconnect();
      observer.disconnect();
      lastPass = null;
    }
  };
}
