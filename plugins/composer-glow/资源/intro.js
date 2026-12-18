'use strict';

// 预览和真实窗口共用同一段时间轴。客户端只能延长中间的扫光，不能截短汇聚或散开。
const glowIntroRelease = 2050;
const glowIntroReveal = 260;
const glowIntroImpact = 460; // 最早一批粒子在 40ms 后出发，飞行 420ms。
const glowIntroEnd = 1150; // 最后一批粒子触边后再保留三分之一飞行时间的余光。
const glowIntroDiameter = (width, height) => Math.max(56, Math.min(98, height * .168, width * .165));

function watchGlowIntro({ first, second, onImpact }) {
  const root = document.documentElement;
  const motion = matchMedia('screen and (forced-colors:none) and (prefers-reduced-motion:no-preference) and (update:fast)');
  const lightScheme = matchMedia('(prefers-color-scheme: light)');
  const loaderSelector = '#root > .startup-loader:not(.desktop-switch-loader), ' +
    'body > .startup-loader:not(.desktop-switch-loader)';
  const shellSelector = '#root:not([inert]) :is([data-app-shell-frame], [data-app-shell-main-titlebar], [data-app-shell-titlebar])';
  let startupMotion = root.dataset.startupReducedMotion;
  function allowed(starting) {
    startupMotion = root.dataset.startupReducedMotion ?? startupMotion;
    if (!motion.matches || startupMotion === 'on') return false;
    // 设置读取完成前客户端会临时写入 reducedMotion=true。原生启动层还在时，
    // 沿用预加载的偏好；交接后立即以实际设置为准。
    return root.dataset.reducedMotion !== 'true' ||
      (starting && (startupMotion === 'system' || startupMotion === 'off'));
  }
  if (!motion.matches || startupMotion === 'on') return;
  const events = new AbortController();
  const { signal } = events;
  const stop = () => events.abort();
  const options = { signal, capture:true };
  let canvas, path, player, worker, url, timeout, firstFrameTimeout, frame;
  let view, theme, playing = false, advanced = false, painted = false;
  let waiting = false, releasing = false, interactive = false;
  const observer = new MutationObserver(schedule);
  function armTimeout(delay) {
    clearTimeout(timeout);
    timeout = setTimeout(stop, delay);
  }
  function disposeWorker() {
    clearTimeout(firstFrameTimeout);
    worker?.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  armTimeout(30000);
  signal.addEventListener('abort', () => {
    clearTimeout(timeout);
    observer.disconnect();
    cancelAnimationFrame(frame);
    disposeWorker();
    player?.dispose();
    canvas?.remove();
    // 已移交的 DOM 画布不能再改宽高，离屏缓冲随临时线程一起释放。
    if (player) canvas.width = canvas.height = 0;
    player = canvas = null;
  }, { once:true });

  function progress(stage) {
    if (signal.aborted) return;
    switch (stage) {
      case 'painted':
        painted = true;
        clearTimeout(firstFrameTimeout);
        break;
      case 'started':
        advanced = true;
        break;
      case 'waiting':
        // 已经显示过完整的汇聚，撤下首帧占位色，后续底色只由画布控制。
        canvas.style.backgroundColor = '';
        waiting = true;
        schedule();
        break;
      case 'reveal':
        interactive = true;
        canvas.style.pointerEvents = 'none';
        break;
      case 'impact':
        onImpact?.();
        break;
      case 'done':
        stop();
        break;
    }
  }

  function fallback() {
    disposeWorker();
    if (signal.aborted || painted) return stop();
    try {
      // 移交后无法收回控制权。仅在首帧前允许换用本地画布，避免中途从头重播。
      const local = canvas.cloneNode(false);
      canvas.replaceWith(local);
      canvas = local;
      player = createGlowIntroPlayer(canvas, path, progress);
      player.update({ view, theme, play:playing });
    } catch { stop(); }
  }

  function start() {
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' ||
        !canvas.transferControlToOffscreen) return fallback();
    try {
      const code = [
        "'use strict';",
        `const glowIntroRelease=${glowIntroRelease}, glowIntroReveal=${glowIntroReveal},
          glowIntroImpact=${glowIntroImpact}, glowIntroEnd=${glowIntroEnd};`,
        createGlowIntro, createGlowIntroPlayer, '(' + runGlowIntroWorker + ')();'
      ].join('\n');
      url = URL.createObjectURL(new Blob([code], { type:'text/javascript' }));
      const thread = worker = new Worker(url, { name:'ComposerGlowIntro' });
      thread.onmessage = ({ data }) => {
        if (worker === thread) progress(data);
      };
      thread.onerror = thread.onmessageerror = event => {
        if (worker !== thread) return;
        event.preventDefault();
        fallback();
      };
      const surface = canvas.transferControlToOffscreen();
      thread.postMessage({ canvas:surface, path, view, theme, play:playing }, [surface]);
    } catch { fallback(); }
  }

  // 主线程只在客户端状态或窗口发生变化时同步，不参与逐帧计时和绘制。
  function schedule() {
    if (!signal.aborted && frame == null) frame = requestAnimationFrame(sync);
  }
  function observeStartup(loader, watchShell) {
    // 原生启动层会从 #root 移到 body。只在等待主界面出现时才观察应用内部的挂载。
    observer.disconnect();
    observer.observe(root, {
      childList:true, attributeFilter:['data-startup-reduced-motion', 'data-reduced-motion', 'data-theme']
    });
    observer.observe(document.body, { childList:true, attributeFilter:['data-desktop-starting'] });
    if (loader) observer.observe(loader, { subtree:true, childList:true, attributeFilter:['hidden', 'aria-hidden', 'class'] });
    const app = document.getElementById('root');
    if (app && !releasing) observer.observe(app, {
      childList:true, subtree:watchShell,
      attributeFilter:['inert', 'data-app-shell-frame', 'data-app-shell-main-titlebar', 'data-app-shell-titlebar']
    });
  }
  function sync() {
    frame = null;
    if (signal.aborted) return;
    try {
      if (!innerWidth || !innerHeight) {
        if (canvas) stop();
        return;
      }
      if (playing && document.hidden) return stop();
      const loader = document.querySelector(loaderSelector);
      if (!canvas && !loader) {
        if (document.querySelector('.desktop-switch-loader')) return stop();
        if (!document.querySelector(shellSelector)) return;
      }
      const starting = document.body.hasAttribute('data-desktop-starting') ||
        (loader && !loader.hidden && loader.ariaHidden !== 'true');
      if (!allowed(starting) || loader?.querySelector('.startup-loader__status:not([hidden])')) return stop();
      const changes = {};
      if (!playing && !document.hidden && document.hasFocus()) {
        changes.play = playing = true;
        armTimeout(20000);
      }
      if (waiting && !releasing && !starting) {
        // 等真实界面解除交互限制再收紧图标。登录等其他页面直接让出窗口。
        if (document.querySelector(shellSelector)) {
          changes.release = releasing = true;
          armTimeout(6000);
        } else if (!loader) return stop();
      }
      const light = root.dataset.theme ? root.dataset.theme === 'light' : lightScheme.matches;
      if (theme?.light !== light) {
        const style = getComputedStyle(root);
        const value = name => style.getPropertyValue('--cg-' + name).trim();
        if (value('still') === 'none') return stop();
        changes.theme = theme = { first:value('a') || first, second:value('b') || second, light };
      }
      if (!view || view[0] !== innerWidth || view[1] !== innerHeight || view[2] !== devicePixelRatio) {
        changes.view = view = [innerWidth, innerHeight, devicePixelRatio, glowIntroDiameter(innerWidth, innerHeight)];
      }
      observeStartup(loader, waiting && !starting);
      if (!canvas) {
        path = loader?.querySelector('#startup-logo-shape path')?.getAttribute('d') || glowIntroLogoPath;
        canvas = document.createElement('canvas');
        canvas.className = 'cg-intro';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.backgroundColor = light ? '#fafafb' : '#18191c';
        document.body.append(canvas);
        start();
      } else {
        if (!canvas.isConnected) document.body.append(canvas);
        if (Object.keys(changes).length) {
          if (worker) worker.postMessage(changes);
          else player.update(changes);
        }
      }
      // 窗口可能长时间处于后台，从真正开始播放时才计算首帧超时。
      if (changes.play && worker && !painted) firstFrameTimeout = setTimeout(stop, 1500);
    } catch { stop(); }
  }

  function skip(event) {
    if (!event.isTrusted || interactive) return;
    // 激活窗口的第一次点击不跳过汇聚。遮挡期间的回车不能误发已恢复的草稿。
    if (event.type === 'pointerdown' && canvas && !advanced) return;
    if (canvas?.isConnected && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    stop();
  }
  window.addEventListener('pagehide', stop, options);
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, skip, options);
  motion.addEventListener('change', stop, { signal });
  lightScheme.addEventListener('change', schedule, { signal });
  window.addEventListener('focus', schedule, { signal });
  window.addEventListener('resize', schedule, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) stop();
    else if (!document.hidden) schedule();
  }, { signal });
  observer.observe(document, { subtree:true, childList:true, attributeFilter:['inert'] });
  sync();
  return events;
}

function runGlowIntroWorker() {
  let player;
  self.onmessage = ({ data }) => {
    if (data.canvas) player = createGlowIntroPlayer(data.canvas, data.path, stage => self.postMessage(stage), true);
    player.update(data);
    if (data.canvas) self.postMessage('painted');
  };
}

// 独立线程和兼容路径共用时钟。主界面忙时继续扫光，只在阶段切换时通知页面。
function createGlowIntroPlayer(canvas, path, notify, threaded = false) {
  const painter = createGlowIntro(canvas, new Path2D(path));
  let frame, timer, last, lastFill = -Infinity, ms = 0, release;
  let waiting = false, revealed = false, hit = false, stopped = false;
  function dispose() {
    stopped = true;
    if (frame != null) cancelAnimationFrame(frame);
    clearTimeout(timer);
  }
  function draw() {
    const out = release == null ? -Infinity : ms - release;
    painter.draw(ms, out);
    if (!waiting && ms >= glowIntroRelease - 160) {
      waiting = true;
      notify('waiting');
    }
    if (!revealed && out >= glowIntroReveal) {
      revealed = true;
      notify('reveal');
    }
    if (!hit && out >= glowIntroImpact) {
      hit = true;
      notify('impact');
    }
    if (out >= glowIntroEnd) {
      dispose();
      notify('done');
      return false;
    }
    return true;
  }
  function tick(now) {
    if (stopped) return;
    try {
      if (!ms && now > last) notify('started');
      ms += Math.min(50, now - last);
      last = now;
      if (draw()) schedule();
    } catch {
      dispose();
      notify('done');
    }
  }
  function onFrame() {
    frame = null;
    const now = performance.now();
    // 只去掉紧随补帧的重复回调，正常高刷帧不设最小间隔，也不推迟下次补帧。
    if (now - lastFill < 8) {
      frame = requestAnimationFrame(onFrame);
      return;
    }
    tick(now);
  }
  function schedule() {
    if (frame == null && typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(onFrame);
    }
    if (threaded) {
      clearTimeout(timer);
      // 帧回调迟到时保留原请求，定时器按真实经过的时间补画。
      timer = setTimeout(() => {
        lastFill = performance.now();
        tick(lastFill);
      }, 24);
    }
  }
  function update({ theme, view, play, release:ready }) {
    if (stopped) return;
    if (theme) painter.palette(theme, theme.light);
    if (view) painter.resize(...view);
    if (ready) release = ms + 160;
    // 调整尺寸会清空画布，同一轮内重画，防止底下的界面短暂露出。
    if (view || theme) draw();
    if (play && last == null) {
      last = performance.now();
      schedule();
    }
  }
  return { update, dispose };
}

// 时间由外部提供。聚合结束后可以一直停在扫光阶段，等主界面就绪再散开。
function createGlowIntro(canvas, logo) {
  const ctx = canvas.getContext('2d');
  const tau = 2 * Math.PI;
  const clamp = t => Math.max(0, Math.min(1, t));
  function smooth(a, b, t) {
    const u = clamp((t - a) / (b - a));
    return u * u * (3 - 2 * u);
  }
  function blend(a, b, k) {
    return '#' + [1, 3, 5].map(i => {
      const x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16);
      return Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
    }).join('');
  }
  let width, height, halfW, halfH, size, fullArea, centerArea;
  let empty = true, wasHolding = false;
  let light, colors, sparks, flare, ink;
  let grains = [], arms = [];

  // 亮芯、柔光和远处的微尘复用纹理，运动时不做逐粒模糊。
  function sprite(color, core) {
    const r = core ? 32 : 128;
    const tile = typeof document === 'undefined' ? new OffscreenCanvas(2 * r, 2 * r) :
      Object.assign(document.createElement('canvas'), { width:2 * r, height:2 * r });
    const c = tile.getContext('2d');
    const fill = c.createRadialGradient(r, r, 0, r, r, r);
    if (core) {
      fill.addColorStop(0, light ? color : '#ffffff');
      fill.addColorStop(.1, light ? color : blend(color, '#ffffff', .65));
      fill.addColorStop(.2, color + 'df');
      fill.addColorStop(.37, color + '4c');
    } else {
      fill.addColorStop(0, color);
      fill.addColorStop(.26, color + '86');
      fill.addColorStop(.63, color + '25');
    }
    fill.addColorStop(1, color + '00');
    c.fillStyle = fill;
    c.fillRect(0, 0, 2 * r, 2 * r);
    return tile;
  }
  function palette({ first, second }, onLight) {
    light = onLight;
    wasHolding = false;
    const a = light ? blend(first, '#041443', .29) : first;
    const b = light ? blend(second, '#22033f', .21) : second;
    colors = [a, b, blend(a, b, .5)];
    ink = light ? '#142239' : '#f6fdff';
    sparks = colors.map(c => sprite(c, true));
    flare = colors.map(c => sprite(c, false));
  }
  function glow(tile, x, y, rx, ry, alpha) {
    if (alpha < .004) return;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(tile, x - rx, y - ry, 2 * rx, 2 * ry);
  }

  // 直接在启动图标的矢量轮廓内取落点，保留六瓣之间的留白。
  // 固定分布使拖动进度、调整窗口和换色都不会把粒子重新洗牌。
  function resize(w, h, ratio, diameter) {
    if (!(w > 0 && h > 0)) return;
    width = w;
    height = h;
    halfW = w / 2;
    halfH = h / 2;
    size = diameter;
    const dpr = Math.min(ratio, 2, Math.sqrt(3200000 / (w * h)));
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    // 等待时最远的是两侧柔光，横向半径最多 2.6 倍图标直径，中心偏移 .56 倍。
    // 裁到整像素，避免反复清除时留下半透明接缝。
    const left = Math.max(0, Math.floor((halfW - 3.2 * size) * canvas.width / w));
    const top = Math.max(0, Math.floor((halfH - 2.7 * size) * canvas.height / h));
    fullArea = [0, 0, canvas.width, canvas.height];
    centerArea = [left, top, canvas.width - 2 * left, canvas.height - 2 * top];
    wasHolding = false;
    empty = true;
    let seed = 1527;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    function rim(theta) {
      const x = Math.cos(theta), y = Math.sin(theta);
      const r = Math.min(halfW / Math.abs(x), halfH / Math.abs(y));
      return [r * x, r * y];
    }
    // 六股光丝分别旋入图标的六瓣。每一股共用弯曲方向，起点和曲率略有偏移。
    arms = Array.from({ length: 6 }, (_, i) => {
      const angle = tau * i / 6 - .18;
      const [x, y] = rim(angle - 1.14);
      const reach = Math.hypot(x, y);
      return {
        x, y, angle, color: i % 2,
        ax: Math.cos(angle - 1.06) * reach * .5,
        ay: Math.sin(angle - 1.06) * reach * .5,
        bx: Math.cos(angle - .66) * size * 1.1,
        by: Math.sin(angle - .66) * size * 1.1,
        tx: Math.cos(angle) * size * .41, ty: Math.sin(angle) * size * .41
      };
    });
    grains = [];
    const count = Math.round(Math.min(640, Math.max(320, Math.sqrt(w * h) * .72)));
    for (let attempt = 0; grains.length < count && attempt < count * 20; attempt++) {
      const x = random() * 17 - 8.5, y = random() * 17 - 8.5;
      if (!ctx.isPointInPath(logo, x + 10.401755, y + 10.09092)) continue;
      const a = Math.atan2(y, x);
      const arm = arms[(Math.round((a + .18) * 6 / tau) + 6) % 6];
      const scatter = random() ** 2;
      const theta = arm.angle - 1.14 + (random() - .5) * (.14 + 3 * scatter);
      const [sx, sy] = rim(theta);
      const thetaOut = a + (random() - .5) * 1.1;
      const [ex, ey] = rim(thetaOut);
      const spread = (random() - .5) * size * (.22 + scatter * 1.9);
      const weight = random();
      const fly = .75 + random() * .36;
      const spin = (random() - .24) * .44;
      grains.push({
        x: x * size / 16.65, y: y * size / 16.65,
        sx: sx * fly, sy: sy * fly,
        ax: arm.ax * (1 - scatter) + sx * .62 * scatter + spread,
        ay: arm.ay * (1 - scatter) + sy * .62 * scatter - spread,
        bx: arm.bx + spread, by: arm.by + spread * .7,
        ex, ey, spin, color: random() < .18 ? 2 : arm.color,
        radius: (.45 + 1.54 * weight ** 3) * Math.min(1.1, size / 72),
        strength: .42 + .58 * random(), phase: random() * tau,
        start: random() * 525 - 115, duration: 520 + random() * 310,
        release: 40 + random() * 150, travel: 420 + random() * 290
      });
    }
  }

  function ribbons(ms) {
    const opacity = smooth(0, 330, ms) * (1 - smooth(680, 1210, ms));
    if (!opacity) return;
    for (const arm of arms) {
      const { x, y, ax, ay, bx, by, tx, ty, color } = arm;
      const band = ctx.createLinearGradient(x, y, tx, ty);
      const c = colors[color];
      band.addColorStop(0, c + '00');
      band.addColorStop(.55, c + '44');
      band.addColorStop(.9, c);
      band.addColorStop(1, c + '00');
      ctx.strokeStyle = band;
      for (let i = -2; i <= 2; i++) {
        const s = Math.sin(ms / 240 + arm.angle + i * .51) * size * .055;
        const offset = size * i * .072;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(ax - offset, ay + offset, bx + offset + s, by - s, tx, ty);
        ctx.globalAlpha = opacity * (i === 0 ? .18 : .09);
        ctx.lineWidth = i === 0 ? 1.2 : .7;
        ctx.stroke();
        if (!i) {
          ctx.globalAlpha = opacity * .028;
          ctx.lineWidth = size * .13;
          ctx.stroke();
        }
      }
    }
  }
  function dust(ms, out) {
    const formation = 1 - smooth(920, 1340, ms);
    const breakUp = smooth(0, 115, out);
    if (!formation && !breakUp) return;
    for (const p of grains) {
      let x, y, dx, dy, opacity;
      if (out < 0) {
        const u = smooth(0, 1, (ms - p.start) / p.duration), v = 1 - u;
        if (!u) continue;
        x = v*v*v*p.sx + 3*v*v*u*p.ax + 3*v*u*u*p.bx + u*u*u*p.x;
        y = v*v*v*p.sy + 3*v*v*u*p.ay + 3*v*u*u*p.by + u*u*u*p.y;
        // 三次曲线的切线给出彗尾方向。越接近落点，尾迹越短。
        const k = (.04 + p.radius * .077) * 4 * u * v;
        dx = k * (v*v*(p.ax-p.sx) + 2*v*u*(p.bx-p.ax) + u*u*(p.x-p.bx));
        dy = k * (v*v*(p.ay-p.sy) + 2*v*u*(p.by-p.ay) + u*u*(p.y-p.by));
        opacity = formation * smooth(0, .12, u) * (1 - .85 * smooth(.84, 1, u));
      } else {
        const t = (out - p.release) / p.travel;
        if (t >= 1) {
          // 碎光命中窗口时朝切线方向铺开。
          const s = (t - 1) * 3;
          if (s < 1 && p.radius > .72) {
            const alongX = Math.abs(p.ey) >= halfH - .01;
            const len = (12 + s * 46) * p.radius;
            glow(flare[p.color], p.ex, p.ey, alongX ? len : 8, alongX ? 8 : len,
              (1 - s) ** 2 * .7 * p.strength);
          }
          continue;
        }
        const v = Math.max(0, t), u = v * (1.8 - .8 * v);
        const q = u * (1 - u) * p.spin;
        x = p.x + u * (p.ex - p.x) - q * p.ey;
        y = p.y + u * (p.ey - p.y) + q * p.ex;
        const k = Math.min(u, (.012 + p.radius * .03) * (1.8 - v * 1.6));
        dx = k * (p.ex - p.x - (1 - 2*u) * p.spin * p.ey);
        dy = k * (p.ey - p.y + (1 - 2*u) * p.spin * p.ex);
        opacity = breakUp * (.16 + .84 * smooth(0, .18, v)) * (1 - .36 * smooth(.64, 1, v));
      }
      const alpha = opacity * p.strength * (.91 + .17 * Math.cos(ms * .016 + p.phase));
      const r = p.radius;
      if (r > .7 && dx*dx + dy*dy > 2) {
        ctx.strokeStyle = colors[p.color];
        ctx.globalAlpha = .54 * alpha;
        ctx.lineWidth = r * .65;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - dx, y - dy);
        ctx.stroke();
      }
      glow(sparks[p.color], x, y, r * 4.1, r * 4.1, alpha);
    }
  }

  // 最后一点星尘在扫光经过时闪烁，随标志收紧后一起散开。
  function afterglow(ms, out) {
    const arrival = smooth(740, 1050, ms);
    const hold = arrival * (1 - smooth(-160, 65, out));
    if (!hold) return;
    for (let i = 0; i < grains.length; i += 8) {
      const p = grains[i];
      const angle = p.phase + ms * (.00017 + p.strength * .00028);
      const distance = size * (.46 + hold * (.12 + .88 * (1 - p.strength) + .26 * p.radius));
      const x = Math.cos(angle) * distance, y = Math.sin(angle) * distance;
      const shine = (.5 + .5 * Math.sin(ms * .007 + p.start)) ** 3;
      const r = 1.8 + 2.4 * shine;
      glow(sparks[p.color], x, y, r, r, hold * (.12 + .54 * shine));
    }
  }

  function blossom(ms, out) {
    const fade = 1 - smooth(20, 195, out);
    if (!fade) return;
    const solid = smooth(450, 1080, ms);
    const ignite = smooth(-135, 15, out) * (1 - smooth(15, 190, out));
    const pulse = Math.sin(ms * .003);
    const k = size / 16.65 * (.94 + .06 * solid + .012 * pulse - .065 * ignite + .24 * (1 - fade));
    ctx.save();
    ctx.scale(k, k);
    ctx.translate(-10.401755, -10.09092);
    const fill = ctx.createLinearGradient(3, 4, 17, 16);
    fill.addColorStop(0, colors[0]);
    fill.addColorStop(.44, blend(colors[0], ink, .56));
    fill.addColorStop(.6, blend(colors[1], ink, .48));
    fill.addColorStop(1, colors[1]);
    ctx.fillStyle = fill;
    ctx.globalAlpha = (.22 + .78 * solid) * fade;
    ctx.fill(logo);
    ctx.clip(logo);
    const axis = ((ms + 900) % 1580) / 1580 * 37 - 8;
    const gleam = ctx.createLinearGradient(axis - 5, 9, axis + 5, 12);
    gleam.addColorStop(0, '#ffffff00');
    gleam.addColorStop(.52, '#ffffff');
    gleam.addColorStop(1, '#ffffff00');
    ctx.globalAlpha = solid * fade * (light ? .55 : .92);
    ctx.fillStyle = gleam;
    ctx.fillRect(0, 0, 21, 21);
    ctx.fillStyle = ink;
    ctx.globalAlpha = ignite * fade * .86;
    ctx.fillRect(0, 0, 21, 21);
    ctx.restore();
  }
  function draw(ms, out = -Infinity) {
    if (!width || !height || (empty && out >= glowIntroEnd)) return;
    // 进入等待的第一帧仍要清除远处的粒子。拖动预览进度跨过阶段时同样整幅重画。
    const holding = ms >= 1340 && out <= -160;
    const area = holding && wasHolding ? centerArea : fullArea;
    wasHolding = holding;
    ctx.resetTransform();
    ctx.clearRect(...area);
    empty = out >= glowIntroEnd;
    if (empty) return;
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.translate(halfW, halfH);
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const pulse = .5 + .5 * Math.cos((ms - 925) / 370);
    const strike = smooth(-110, 65, out) * (1 - smooth(65, 430, out));
    const energy = (.13 + .87 * smooth(50, 950, ms)) * (1 - smooth(30, 510, out));
    const span = size * (2.1 + pulse * .5 + strike * 1.1);
    for (let i = 0; i < 2; i++) {
      const dir = i ? 1 : -1;
      glow(flare[i], dir * size * .56, dir * size * .24, span, span * .92,
        energy * (.085 + .05 * pulse + strike * .11));
      glow(flare[i], dir * size * .32, dir * size * .19, size * .86, size * .86,
        energy * (.125 + .08 * pulse + .18 * strike));
    }
    ribbons(ms);
    afterglow(ms, out);
    blossom(ms, out);
    dust(ms, out);
    glow(flare[2], 0, 0, size * 2.65, size * .18, strike * .4);
    // 底色在粒子背后单独淡出。离屏画布没有 DOM 样式，也无需逐帧通知页面。
    if (out < glowIntroReveal) {
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.globalAlpha = 1 - smooth(0, glowIntroReveal, out);
      ctx.fillStyle = light ? '#fafafb' : '#18191c';
      ctx.fillRect(...area);
    }
  }
  return { resize, palette, draw };
}

// 本机 Codex 的 21 单位 startup-logo-shape，供预览和原生图标已经卸载的首次启动共用。
const glowIntroLogoPath = 'M11.6475 18.3409C11.0975 18.3409 10.575 18.2364 10.08 18.0274C9.58502 17.8184 9.14502 17.5269 8.76002 17.1529C8.34202 17.2959 7.90751 17.3674 7.45651 17.3674C6.71951 17.3674 6.03751 17.1859 5.41051 16.8229C4.78351 16.4599 4.27751 15.9649 3.89251 15.3379C3.51851 14.7109 3.33151 14.0124 3.33151 13.2424C3.33151 12.9234 3.37551 12.5769 3.46351 12.2029C3.02351 11.7959 2.68251 11.3284 2.44051 10.8004C2.19851 10.2614 2.07751 9.70044 2.07751 9.11744C2.07751 8.52344 2.20401 7.95144 2.45701 7.40144C2.71001 6.85144 3.06201 6.37844 3.51301 5.98244C3.97501 5.57544 4.50851 5.29494 5.11351 5.14094C5.23451 4.51394 5.48751 3.95294 5.87251 3.45794C6.26851 2.95194 6.75252 2.55594 7.32452 2.26994C7.89652 1.98394 8.50702 1.84094 9.15602 1.84094C9.70602 1.84094 10.2285 1.94544 10.7235 2.15444C11.2185 2.36344 11.6585 2.65494 12.0435 3.02894C12.4615 2.88594 12.896 2.81444 13.347 2.81444C14.084 2.81444 14.766 2.99594 15.393 3.35894C16.02 3.72194 16.5205 4.21694 16.8945 4.84394C17.2795 5.47094 17.472 6.16944 17.472 6.93944C17.472 7.25844 17.428 7.60494 17.34 7.97894C17.78 8.38594 18.121 8.85894 18.363 9.39794C18.605 9.92594 18.726 10.4814 18.726 11.0644C18.726 11.6584 18.5995 12.2304 18.3465 12.7804C18.0935 13.3304 17.736 13.8089 17.274 14.2159C16.823 14.6119 16.295 14.8869 15.69 15.0409C15.569 15.6679 15.3105 16.2289 14.9145 16.7239C14.5295 17.2299 14.051 17.6259 13.479 17.9119C12.907 18.1979 12.2965 18.3409 11.6475 18.3409ZM7.57201 16.2784C8.12201 16.2784 8.60051 16.1629 9.00751 15.9319L12.1095 14.1499C12.2195 14.0729 12.2745 13.9684 12.2745 13.8364V12.4174L8.28152 14.7109C8.03952 14.8539 7.79751 14.8539 7.55552 14.7109L4.43701 12.9124C4.43701 12.9454 4.43151 12.9839 4.42051 13.0279C4.42051 13.0719 4.42051 13.1379 4.42051 13.2259C4.42051 13.7869 4.55252 14.3039 4.81651 14.7769C5.09152 15.2389 5.47101 15.6019 5.95501 15.8659C6.43901 16.1409 6.97801 16.2784 7.57201 16.2784ZM7.73701 13.5889C7.80301 13.6219 7.86351 13.6384 7.91851 13.6384C7.97351 13.6384 8.02852 13.6219 8.08352 13.5889L9.32101 12.8794L5.34451 10.5694C5.10251 10.4264 4.98151 10.2119 4.98151 9.92594V6.34544C4.43151 6.58744 3.99151 6.96144 3.66151 7.46744C3.33151 7.96244 3.16651 8.51244 3.16651 9.11744C3.16651 9.65644 3.30401 10.1734 3.57901 10.6684C3.85401 11.1634 4.21151 11.5374 4.65151 11.7904L7.73701 13.5889ZM11.6475 17.2519C12.2305 17.2519 12.7585 17.1199 13.2315 16.8559C13.7045 16.5919 14.0785 16.2289 14.3535 15.7669C14.6285 15.3049 14.766 14.7879 14.766 14.2159V10.6519C14.766 10.5199 14.711 10.4209 14.601 10.3549L13.347 9.62894V14.2324C13.347 14.5184 13.226 14.7329 12.984 14.8759L9.86551 16.6744C10.4045 17.0594 10.9985 17.2519 11.6475 17.2519ZM12.2745 11.2129V8.96894L10.41 7.91294L8.52902 8.96894V11.2129L10.41 12.2689L12.2745 11.2129ZM7.45651 5.94944C7.45651 5.66344 7.57752 5.44894 7.81952 5.30594L10.938 3.50744C10.399 3.12244 9.80502 2.92994 9.15602 2.92994C8.57302 2.92994 8.04501 3.06194 7.57201 3.32594C7.09902 3.58994 6.72502 3.95294 6.45002 4.41494C6.18602 4.87694 6.05401 5.39394 6.05401 5.96594V9.51344C6.05401 9.64544 6.10901 9.74994 6.21902 9.82694L7.45651 10.5529V5.94944ZM15.8385 13.8364C16.3885 13.5944 16.823 13.2204 17.142 12.7144C17.472 12.2084 17.637 11.6584 17.637 11.0644C17.637 10.5254 17.4995 10.0084 17.2245 9.51344C16.9495 9.01844 16.592 8.64444 16.152 8.39144L13.0665 6.60944C13.0005 6.56544 12.94 6.54894 12.885 6.55994C12.83 6.55994 12.775 6.57644 12.72 6.60944L11.4825 7.30244L15.4755 9.62894C15.5965 9.69494 15.6845 9.78294 15.7395 9.89294C15.8055 9.99194 15.8385 10.1129 15.8385 10.2559V13.8364ZM12.522 5.45444C12.764 5.30044 13.006 5.30044 13.248 5.45444L16.383 7.28594C16.383 7.20894 16.383 7.10994 16.383 6.98894C16.383 6.46094 16.251 5.96044 15.987 5.48744C15.734 5.00344 15.3655 4.61844 14.8815 4.33244C14.4085 4.04644 13.8585 3.90344 13.2315 3.90344C12.6815 3.90344 12.203 4.01894 11.796 4.24994L8.69402 6.03194C8.58402 6.10894 8.52902 6.21344 8.52902 6.34544V7.76444L12.522 5.45444Z';
