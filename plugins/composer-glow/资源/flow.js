'use strict';

// 路径只随尺寸改变。曲线按时间循环，浏览器在两次关键帧更新之间自行播放。
function watchGlowFlow(appearance, onIdle) {
  const loops = new Map(), passes = new Set();
  const events = new AbortController();
  let speed = appearance.defaults.speed, distances = null, factor = 1;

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

  // 两条路径都从底边中点向左。输入框两束光相隔半周，气泡两束光左右镜像。
  function path(w, h, r, loop = true) {
    const run = w / 2 - r, arc = Math.PI * r / 2, half = 2*run + 2*arc + h - 2*r;
    const reach = Math.min(38, w * .3, h * .8);
    const lag = loop ? Math.min(52, half / 4, h * .65) : reach * .48;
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
      // 气泡只计算左半边的光头和拖尾，右半边镜像同一帧，渐变不会跨过中线。
      // 与 flow.css 的固定渐变尺寸对应，背景原点在光心左上方一个半径处。
      if (!loop) return (x - 38) + 'px ' + (y - 38) + 'px';
      const a = (x - 76) + 'px ' + (y - 76) + 'px';
      const b = (w - x - 76) + 'px ' + (h - y - 76) + 'px';
      return s > half ? b + ',' + a : a + ',' + b;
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
    // 输入框多一层静态底色，始终固定在原位。
    const position = d => lightsAt(d) + ',' + lightsAt(d - lag) + (loop ? ',0 0' : '');
    if (loop) return { w, h, r, length, stops, position, split:(run + arc / 2) / length };
    const keys = [...stops].sort((a, b) => a - b).map(d => ({
      offset:d / length, backgroundPosition:position(d), opacity:Math.min(1, (length - d) / lag)
    }));
    // 单侧路程很短时，给分流和汇合多留一点时间。长气泡保持原速。
    const compact = Math.max(0, Math.min(1, (230 - half) / 130));
    const travel = Math.max(440, 1000 * length / 840) / .65;
    return { keys, reach, duration:(travel + 260 * compact) * factor };
  }

  function frames(loop, iteration) {
    const { route, samples, origin, animation } = loop;
    const { length, position } = route;
    const start = (origin + iteration * samples.at(-1)) % length;
    const end = start + samples.at(-1);
    const marks = new Set(samples.map(d => start + d));
    // 单个节奏周期可能跨过多圈，也可能只走过一条边。
    for (let lap = 0; lap < end; lap += length) {
      for (const d of route.stops) if (lap + d > start && lap + d < end) marks.add(lap + d);
    }
    let i = 1;
    const keys = [...marks].sort((a, b) => a - b).map(d => {
      while (i < samples.length - 1 && start + samples[i] < d) i++;
      const ratio = (d - start - samples[i - 1]) / (samples[i] - samples[i - 1]);
      const offset = d === end ? 1 : (i - 1 + ratio) / (samples.length - 1);
      return { offset, backgroundPosition:position(d) };
    });
    animation.effect.setKeyframes(keys);
    loop.iteration = iteration;
  }
  function distanceAt(samples, phase) {
    const p = phase * (samples.length - 1), i = Math.min(Math.floor(p), samples.length - 2);
    return samples[i] + (samples[i + 1] - samples[i]) * (p - i);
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
    const duration = factor * (distances ? 4000 : 1000 * route.length / (Array.isArray(speed) ? speed[0][1] : speed));
    loop.route = route;
    loop.samples = distances || [0, route.length];
    const offset = progress * route.length - distanceAt(loop.samples, phase);
    loop.origin = (offset % route.length + route.length) % route.length;
    animation.effect.updateTiming({ duration });
    frames(loop, 0);
    animation.currentTime = phase * duration;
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
  function pass(getBubble, colors, impactTime) {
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
    let animation, frame, w, h, previous;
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
      // 入场时仅做跟随缩放，气泡真正换行或改变大小时再计算圆角路径。
      const width = target.offsetWidth, height = target.offsetHeight;
      if (!width || !height) return stop();
      if (width !== w || height !== h) {
        w = width; h = height;
        previous = null;
        const r = radiusFor(getComputedStyle(target).borderTopLeftRadius, w, h);
        Object.assign(style, { width:w+'px', height:h+'px', borderRadius:r+'px' });
        const { keys, duration, reach } = path(w, h, r, false);
        style.setProperty('--cg-reach', reach + 'px');
        if (animation) {
          animation.effect.setKeyframes(keys);
          retime(animation, duration);
        } else {
          document.body.append(light);
          animation = light.animate(keys, { duration, easing:'linear' });
          entry.animation = animation;
          animation.onfinish = stop;
        }
      }
      if (previous?.left !== rect.left || previous.top !== rect.top ||
          previous.width !== rect.width || previous.height !== rect.height) {
        style.transform = 'translate('+rect.left+'px,'+rect.top+'px) scale('+rect.width/w+','+rect.height/h+')';
        previous = rect;
      }
      frame = requestAnimationFrame(follow);
    }
    passes.add(entry);
    follow(impactTime);
  }
  function repeat(event) {
    if (!distances || event.animationName !== 'cg-border-loop' || event.pseudoElement !== '::after') return;
    const loop = loops.get(event.target);
    if (!loop?.route) return;
    const iteration = loop.animation.effect.getComputedTiming().currentIteration;
    if (iteration !== null && iteration !== loop.iteration) frames(loop, iteration);
  }
  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) fit(target);
  });
  function track(animation) {
    if (animation.animationName !== 'cg-border-loop' || animation.effect?.pseudoElement !== '::after') return;
    const el = animation.effect.target;
    if (!el || loops.get(el)?.animation === animation) return;
    // 快速切换模式时旧动画的 cancel 可能还没到，重新观察以取得新动画的首帧。
    if (loops.has(el)) observer.unobserve(el);
    loops.set(el, { animation });
    fit(el);
    observer.observe(el, { box:'border-box' });
    animation.addEventListener('cancel', () => {
      if (loops.get(el)?.animation !== animation) return;
      loops.delete(el);
      observer.unobserve(el);
    }, { once:true, signal:events.signal });
  }
  function start(event) {
    if (event.animationName !== 'cg-border-loop' || event.pseudoElement !== '::after') return;
    for (const animation of event.target.getAnimations({ subtree:true })) track(animation);
  }
  document.addEventListener('animationstart', start, true);
  for (const animation of document.getAnimations()) track(animation);
  return {
    get passing() { return passes.size > 0; },
    pass, stopPasses, taskButton, isFollowUp:button => button.matches(followUp),
    // 慢放只改变播放时间，切换时保留光点所在的位置和曲线当前的周期。
    setFactor(value = 1) {
      const next = value === 2 ? 2 : 1;
      if (next === factor) return;
      const ratio = next / factor;
      factor = next;
      const scale = animation => retime(animation, animation.effect.getComputedTiming().duration * ratio);
      for (const loop of loops.values()) if (loop.route) scale(loop.animation);
      for (const entry of passes) scale(entry.animation);
    },
    setSpeed(value) {
      if (appearance.sameSpeed(value, speed)) return;
      speed = value;
      distances = Array.isArray(value) && value.some(p => p[1] !== value[0][1])
        ? sample(appearance.speedPoints(value)) : null;
      if (distances) document.addEventListener('animationiteration', repeat, true);
      else document.removeEventListener('animationiteration', repeat, true);
      for (const loop of loops.values()) if (loop.route) update(loop, loop.route);
    },
    dispose() {
      events.abort();
      stopPasses();
      document.removeEventListener('animationstart', start, true);
      document.removeEventListener('animationiteration', repeat, true);
      observer.disconnect();
      loops.clear();
    }
  };
}
