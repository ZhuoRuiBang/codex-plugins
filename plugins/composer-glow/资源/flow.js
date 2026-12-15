'use strict';

// 路径只随尺寸改变。曲线按时间循环，浏览器在两次关键帧更新之间自行播放。
function watchGlowFlow(appearance) {
  const loops = new Map();
  let speed = appearance.defaults.speed, distances = null;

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

  function path(w, h, r) {
    const top = w - 2 * r, side = h - 2 * r, arc = Math.PI * r / 2;
    const half = top + side + 2 * arc, length = 2 * half;
    // 从上边的左端出发。两束光相隔半周，200% 的背景图向反方向平移。
    function pair(distance) {
      const d = distance % half;
      let x, y;
      if (d <= top) {
        x = r + d; y = 0;
      } else if (d < top + arc) {
        const angle = (d - top) / r;
        x = w - r + r * Math.sin(angle); y = r - r * Math.cos(angle);
      } else if (d <= top + arc + side) {
        x = w; y = r + d - top - arc;
      } else {
        const angle = (half - d) / r;
        x = w - r + r * Math.sin(angle); y = h - r + r * Math.cos(angle);
      }
      const a = (x - w) + 'px ' + (y - h) + 'px';
      const b = -x + 'px ' + -y + 'px';
      return distance < half ? a + ',' + b : b + ',' + a;
    }
    // 光尾也要在转角处取样，避免从斜线切过圆角。每段直线只需首尾两帧。
    const lag = Math.min(52, half / 4);
    const stops = new Set([0, length]);
    for (const start of [top, top + arc + side]) {
      for (let i = 0; i <= 4; i++) {
        const d = start + arc * i / 4;
        for (const offset of [0, lag, half, half + lag]) stops.add((d + offset) % length);
      }
    }
    const position = d => pair(d % length) + ',' + pair((d + length - lag) % length) + ',0 0';
    return { w, h, r, length, stops, position, split:(top + arc) / length };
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
    let progress = 0.17, phase = timing.progress || 0;
    if (old) {
      const d = loop.origin + timing.currentIteration * samples.at(-1) + distanceAt(samples, phase);
      const p = (d % old.length) / old.length;
      // 尺寸改变时保留所在边的相对位置，曲线本身的时间不随宽高缩放。
      const base = p >= 0.5 ? 0.5 : 0, t = p - base;
      progress = base + (t < old.split ? t * route.split / old.split :
        route.split + (t - old.split) * (0.5 - route.split) / (0.5 - old.split));
    }
    if (!distances) phase = progress;
    else if (!old || samples.length === 2) phase = 0;
    const duration = distances ? 4000 : 1000 * route.length / (Array.isArray(speed) ? speed[0][1] : speed);
    loop.route = route;
    loop.samples = distances || [0, route.length];
    const offset = progress * route.length - distanceAt(loop.samples, phase);
    loop.origin = (offset % route.length + route.length) % route.length;
    animation.effect.updateTiming({ duration });
    frames(loop, 0);
    animation.currentTime = phase * duration;
  }
  function fit(el) {
    const loop = loops.get(el);
    const w = el.clientWidth, h = el.clientHeight;
    if (!loop || !w || !h) return;
    const radius = getComputedStyle(el, '::after').borderTopLeftRadius;
    const unit = radius.endsWith('%') ? Math.min(w, h) / 100 : 1;
    const r = Math.min(w / 2, h / 2, parseFloat(radius) * unit || 0);
    const old = loop.route;
    if (old && old.w === w && old.h === h && old.r === r) return;
    update(loop, path(w, h, r));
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
    observer.observe(el, { box:'border-box' });
    animation.addEventListener('cancel', () => {
      if (loops.get(el)?.animation !== animation) return;
      loops.delete(el);
      observer.unobserve(el);
    }, { once:true });
  }
  function start(event) {
    if (event.animationName !== 'cg-border-loop' || event.pseudoElement !== '::after') return;
    for (const animation of event.target.getAnimations({ subtree:true })) track(animation);
  }
  document.addEventListener('animationstart', start, true);
  for (const animation of document.getAnimations()) track(animation);
  return {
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
      document.removeEventListener('animationstart', start, true);
      document.removeEventListener('animationiteration', repeat, true);
      observer.disconnect();
      loops.clear();
    }
  };
}
