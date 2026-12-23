'use strict';

// 预览和真实窗口共用同一段时间轴。客户端只能延长中间的扫光，不能截短汇聚或散开。
const glowIntroGather = 1890;
const glowIntroFlash = 160;
const glowIntroRelease = glowIntroGather + glowIntroFlash;
const glowIntroReveal = 260;
const glowIntroImpact = 460; // 最早一批粒子在 40ms 后出发，飞行 420ms。
const glowIntroEnd = 1150; // 最后一批粒子触边后再保留三分之一飞行时间的余光。
const glowIntroDiameter = (width, height) => Math.max(56, Math.min(98, height * .168, width * .165));

// 正式启动和预览 A 都走六笔齐绘。只在页面上采样一次，绘制线程无需访问 SVG。
function glowIntroShape(d, mode = 'quick') {
  const single = mode === 'single', quick = mode === 'quick';
  const turn = Math.PI / 3;
  function rotate(i, x, y) {
    const c = Math.cos(i * turn), s = Math.sin(i * turn);
    return [x * c - y * s, x * s + y * c];
  }

  // 一瓣由外弧、向内的折线和六边形的一条边组成。交点共用，笔尖能沿原路回转。
  const rim = i => rotate(i, -4.88, -4.42);
  const inner = i => rotate(i, -2.44, 2.44 / Math.sqrt(3));
  const arc = i => ' C' + rotate(i, .71, -7.28) + ' ' + rotate(i, -.21, -7.706) +
    ' ' + rotate(i, -1.246, -7.706) + ' C' + rotate(i, -3.16, -7.706) +
    ' ' + rotate(i, -4.72, -6.25) + ' ' + rim(i);
  const inward = i => ' L' + rotate(i, -4.88, -.3) + ' Q' + rotate(i, -4.88, 0) +
    ' ' + rotate(i, -4.62, .15) + ' L' + inner(i);
  const outward = i => ' L' + rotate(i, -4.62, .15) + ' Q' + rotate(i, -4.88, 0) +
    ' ' + rotate(i, -4.88, -.3) + ' L' + rim(i);
  const edge = i => ' L' + inner(i);
  function continuous() {
    // 从上方绕完外圈，再沿已有的弧换到下一对折线，最后在中心孔收笔。全程不抬笔。
    let d = 'M' + rim(1);
    for (const i of [0, 5, 4, 3, 2, 1]) d += arc(i);
    for (const i of [1, 5, 3]) d += inward(i) + edge(i - 1) + outward(i - 1) + arc(i - 2);
    d += inward(1);
    for (const i of [2, 3, 4, 5, 0]) d += edge(i);
    return d;
  }

  // 笔尖、拖尾和实笔都按弧长查同一份坐标。
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  function sample(d, density = 4) {
    path.setAttribute('d', d);
    const length = path.getTotalLength(), count = Math.ceil(length * density);
    const points = Array.from({ length:count + 1 }, (_, i) => {
      const { x, y } = path.getPointAtLength(length * i / count);
      return { x, y };
    });
    return { length, count, points };
  }
  // A 从原来的飞入落点顺时针沿外弧行进。交织处沿短弧移笔，只在原笔画上留色。
  function clockwise(i) {
    const outer = sample('M' + rim(i + 1) + arc(i));
    outer.points.reverse();
    const fold = sample('M' + inner(i + 3) + outward(i + 3));
    const inside = sample('M' + inner(i + 5) + edge(i + 6));
    const cross = (j, x1, y1, x2, y2) => sample('M' + rim(j) + ' C' +
      rotate(j, x1, y1) + ' ' + rotate(j, x2, y2) + ' ' + inner(j + 2));
    const parts = [outer, cross(i + 1, -3.5, -4.6, -1.3, -2.07),
      fold, cross(i + 3, -4.88, -5, -1.5, -3.68), inside];
    const points = [], ink = [];
    let length = 0;
    for (const [j, part] of parts.entries()) {
      length += part.length;
      for (let k = j ? 1 : 0; k <= part.count; k++) {
        points.push(part.points[k]);
        ink.push(j % 2 === 0 || k === part.count);
      }
    }
    return { length, count:points.length - 1, points, ink };
  }
  // 六笔齐绘的路径互为旋转。只采样、传输第一笔，其余五笔在绘制端展开。
  const routes = quick ? [clockwise(1)] : single ? [sample(continuous())] : Array.from({ length:6 }, (_, n) => {
    const i = -n;
    return sample('M' + rim(i + 1) + arc(i) + inward(i) + edge(i - 1));
  });
  // 只有预览 B、C 使用笔尖延长线飞入，A 的粒子从窗口边缘沿三次曲线飞来。
  const entry = quick ? null : sample('M16 -13 C8 -13 5.2 -6.42 1.92 -6.42 Q1.54 -6.42 1.3 -6.66', 8);
  return { d:d || glowIntroLogoPath, mode, routes, entry };
}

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
  let canvas, shape, player, worker, url, timeout, firstFrameTimeout, handoffTimeout, frame;
  let view, theme, advanced = false;
  let readyAt = null, hidden, windowVisible, queued = false;
  let releasing = false, interactive = false;
  const observer = new MutationObserver(schedule);
  function armTimeout(delay, expire = stop) {
    clearTimeout(timeout);
    timeout = setTimeout(expire, delay);
  }
  function finishWaiting() {
    // 就绪变更和绘制线程的回执都可能堵在主线程队列中。到期时再核对一次，
    // 防止已开始交接的画布在散开前被旧的等待超时撤下。
    if (signal.aborted || releasing) return;
    cancelAnimationFrame(frame);
    sync();
    if (signal.aborted || releasing) return;
    if (readyAt != null) armTimeout(6000);
    else stop();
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
    clearTimeout(handoffTimeout);
    observer.disconnect();
    cancelAnimationFrame(frame);
    disposeWorker();
    player?.dispose();
    canvas?.remove();
    // 已移交的 DOM 画布不能再改宽高，离屏缓冲随临时线程一起释放。
    if (player) canvas.width = canvas.height = 0;
    player = canvas = shape = null;
  }, { once:true });

  function progress(stage, at) {
    if (signal.aborted) return;
    switch (stage) {
      case 'started':
        advanced = true;
        clearTimeout(firstFrameTimeout);
        // 首帧推进后不再回退，页面无需继续保留路径副本和绘制脚本。
        shape = null;
        if (url) URL.revokeObjectURL(url);
        url = null;
        // 首帧已推进，底色交给画布。即使页面随后繁忙，绘制线程也能独立淡出。
        canvas.style.backgroundColor = '';
        break;
      case 'releasing':
        releasing = true;
        armTimeout(6000);
        break;
      case 'reveal':
        // 后台恢复时旧画面可能还在，等绘制端确认底色已清除再放行点击。
        interactive = true;
        canvas.style.pointerEvents = 'none';
        break;
      case 'impact':
        onImpact?.(at - performance.timeOrigin);
        break;
      case 'done':
        stop();
        break;
    }
  }

  function initialState() {
    return { view, theme, hidden, readyAt };
  }

  function fallback() {
    disposeWorker();
    if (signal.aborted || advanced) return stop();
    try {
      // 第 0 帧只有底色。只有在动效还没推进时才可换用本地画布，避免中途重播。
      const local = canvas.cloneNode(false);
      canvas.replaceWith(local);
      canvas = local;
      player = createGlowIntroPlayer(createGlowIntro(canvas, shape), progress);
      player.update(initialState());
    } catch { stop(); }
  }

  function start() {
    window.removeEventListener('message', windowState);
    window.removeEventListener('focus', schedule);
    armTimeout(20000, finishWaiting);
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' ||
        !canvas.transferControlToOffscreen) return fallback();
    try {
      url = glowIntroWorkerURL(runGlowIntroWorker);
      const thread = worker = new Worker(url, { name:'ComposerGlowIntro' });
      thread.onmessage = ({ data }) => {
        if (worker === thread) progress(data.stage, data.at);
      };
      thread.onerror = thread.onmessageerror = event => {
        if (worker !== thread) return;
        event.preventDefault();
        fallback();
      };
      const surface = canvas.transferControlToOffscreen();
      thread.postMessage({ canvas:surface, shape, ...initialState() }, [surface]);
      if (!hidden) firstFrameTimeout = setTimeout(fallback, 1500);
    } catch { fallback(); }
  }

  // Electron 会在主窗显示前预绘页面，此时 document.hidden 可能已经是 false，
  // 连续的帧回调也会正常到达。只取当前窗口发布的显示状态，允许不抢焦点的启动。
  function windowState(event) {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.type !== 'electron-window-focus-changed' || typeof data.isVisible !== 'boolean') return;
    windowVisible = data.isVisible;
    schedule();
  }

  // 隐藏窗口可能收不到帧回调，仍需及时记录主界面就绪的时间。
  function schedule() {
    if (signal.aborted || frame != null || queued) return;
    if (!worker && !player && (document.hidden || document.readyState === 'loading')) return;
    if (document.hidden) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        sync();
      });
    } else frame = requestAnimationFrame(sync);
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
      if (!worker && !player && (document.hidden || !innerWidth || !innerHeight)) return;
      const loader = document.querySelector(loaderSelector);
      if (!canvas && !loader) {
        if (document.querySelector('.desktop-switch-loader')) return stop();
        if (!document.querySelector(shellSelector)) {
          // 等显示通知时启动层也可能已移除，此时继续观察主界面的嵌套挂载。
          if (document.body) observeStartup(null, true);
          return;
        }
      }
      const starting = document.body.hasAttribute('data-desktop-starting') ||
        (loader && !loader.hidden && loader.ariaHidden !== 'true');
      if (!allowed(starting) || loader?.querySelector('.startup-loader__status:not([hidden])')) return stop();
      const changes = {};
      if (hidden !== document.hidden) {
        changes.hidden = hidden = document.hidden;
        clearTimeout(firstFrameTimeout);
        if (worker && !advanced && !hidden) firstFrameTimeout = setTimeout(fallback, 1500);
      }
      if (!releasing) {
        const ready = !starting && !!document.querySelector(shellSelector);
        if (ready !== (readyAt != null)) {
          changes.readyAt = readyAt = ready ? performance.timeOrigin + performance.now() : null;
        }
        // 原生启动层消失和主界面解除 inert 不一定在同一帧。给交接留出时间，
        // 若进入登录等无主界面的页面，仍及时撤下画布。
        if (ready || starting || loader) {
          clearTimeout(handoffTimeout);
          handoffTimeout = null;
        } else if (handoffTimeout == null) {
          handoffTimeout = setTimeout(() => {
            handoffTimeout = null;
            if (!document.querySelector(shellSelector) && !document.querySelector(loaderSelector) &&
                !document.body?.hasAttribute('data-desktop-starting')) stop();
          }, 2000);
        }
      }
      const light = root.dataset.theme ? root.dataset.theme === 'light' : lightScheme.matches;
      if (theme?.light !== light) {
        const style = getComputedStyle(root);
        const value = name => style.getPropertyValue('--cg-' + name).trim();
        if (value('still') === 'none') return stop();
        changes.theme = theme = { first:value('a') || first, second:value('b') || second, light };
      }
      // 最小化时尺寸可能暂时为零，保留时间轴和上次有效尺寸。
      if (innerWidth && innerHeight &&
          (!view || view[0] !== innerWidth || view[1] !== innerHeight || view[2] !== devicePixelRatio)) {
        changes.view = view = [innerWidth, innerHeight, devicePixelRatio, glowIntroDiameter(innerWidth, innerHeight)];
      }
      observeStartup(loader, !starting && readyAt == null);
      if (!view) return;
      if (!worker && !player) {
        // 已聚焦的主窗可能在插件挂载前就显示了。无窗口通知的旧客户端等主界面就绪。
        const shown = windowVisible ?? (document.hasFocus() || readyAt != null);
        if (!canvas) {
          // 预绘时先覆盖原生的完整图标，避免它在六笔起笔之前闪现。
          // 没有原生启动层时，仍等窗口显示后才覆盖可操作的界面。
          if (!shown && !(loader && starting)) return;
          shape = glowIntroShape(loader?.querySelector('#startup-logo-shape path')?.getAttribute('d'));
          canvas = document.createElement('canvas');
          canvas.className = 'cg-intro';
          canvas.setAttribute('aria-hidden', 'true');
          canvas.style.backgroundColor = light ? '#fafafb' : '#18191c';
          document.body.append(canvas);
          return schedule();
        }
        // 提前挂载只负责遮住原图标。显示信号到达前不创建播放器、不消耗进场时间。
        if (!shown) return;
      }
      if (!canvas.isConnected) document.body.append(canvas);
      if (!worker && !player) return start();
      if (Object.keys(changes).length) {
        if (worker) worker.postMessage(changes);
        else player.update(changes);
      }
    } catch { stop(); }
  }

  function skip(event) {
    if (!event.isTrusted || interactive) return;
    // 首帧尚未推进时忽略点击。遮挡期间的回车不能误发已恢复的草稿。
    if (event.type === 'pointerdown' && !advanced && (canvas || !document.querySelector(shellSelector))) return;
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
  window.addEventListener('message', windowState, { signal });
  window.addEventListener('focus', schedule, { signal });
  window.addEventListener('resize', schedule, { signal });
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(frame);
    frame = null;
    if (worker || player) sync();
    else schedule();
  }, { signal });
  observer.observe(document, { subtree:true, childList:true, attributeFilter:['inert'] });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule, { signal, once:true });
  else schedule();
  return events;
}

function glowIntroWorkerURL(run) {
  const code = [
    "'use strict';",
    `const glowIntroGather=${glowIntroGather}, glowIntroFlash=${glowIntroFlash}, glowIntroReveal=${glowIntroReveal},
      glowIntroImpact=${glowIntroImpact}, glowIntroEnd=${glowIntroEnd};`,
    createGlowIntroStrokes, createGlowIntro, createGlowIntroPlayer, '(' + run + ')();'
  ].join('\n');
  return URL.createObjectURL(new Blob([code], { type:'text/javascript' }));
}

function runGlowIntroWorker() {
  let player;
  self.onmessage = ({ data }) => {
    if (data.canvas) {
      const painter = createGlowIntro(data.canvas, data.shape);
      player = createGlowIntroPlayer(painter, (stage, at) => self.postMessage({ stage, at }), true);
    }
    player.update(data);
  };
}

// 独立线程和兼容路径共用时钟。主界面忙时继续扫光，只在阶段切换时通知页面。
function createGlowIntroPlayer(painter, notify, threaded = false) {
  let frame, timer, start, last, release, readyAt, hidden, lastFill = -Infinity;
  let advanced = false, revealed = false, hit = false, stopped = false;
  function dispose() {
    stopped = true;
    if (frame != null) cancelAnimationFrame(frame);
    clearTimeout(timer);
  }
  function draw(now, catchUp = hidden) {
    // 进场时六笔共用一帧进度，冷启动遇到长帧时一次最多推进约 33ms。
    // 定格、等待和后台恢复仍按实际时间推进。
    if (start == null) start = now;
    else if (!catchUp && last - start < painter.flightEnd) {
      start += Math.max(0, now - last - 1000 / 30);
    } else if (!catchUp && release != null && !hit) {
      start += Math.max(0, now - last - 100);
    }
    last = now;
    const ms = now - start;
    // 由实际绘制的一端决定何时提亮。前台不回填已经过去的退场帧。
    if (release == null && readyAt != null && ms >= glowIntroGather) {
      const flashAt = catchUp ? Math.max(glowIntroGather, readyAt - start) : ms;
      release = flashAt + glowIntroFlash;
      notify('releasing');
    }
    const out = release == null ? -Infinity : ms - release;
    painter.draw(ms, out);
    if (!advanced && ms > 0) {
      advanced = true;
      notify('started');
    }
    if (!revealed && out >= glowIntroReveal) {
      revealed = true;
      notify('reveal');
    }
    if (!hit && out >= glowIntroImpact) {
      hit = true;
      notify('impact', performance.timeOrigin + start + release + glowIntroImpact);
    }
    if (out >= glowIntroEnd) {
      dispose();
      notify('done');
      return;
    }
    schedule(ms, out, now);
  }
  function tick(now) {
    if (stopped) return;
    try {
      draw(now);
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
  function wakeAt(ms) {
    // 从同一个起点计算余量，避免把本帧绘制耗时叠加到定格或后台等待时间。
    timer = setTimeout(() => tick(performance.now()), Math.max(0, Math.ceil(start + ms - performance.now())));
  }
  function schedule(ms, out, frameStart) {
    clearTimeout(timer);
    const waiting = ms >= glowIntroGather;
    if (hidden) {
      // 后台只在阶段交接时唤醒。恢复可见时 update 会立刻按当前进度重画。
      if (waiting && release == null) return;
      const next = !revealed ? glowIntroReveal : !hit ? glowIntroImpact : glowIntroEnd;
      wakeAt(waiting ? release + next : glowIntroGather);
      return;
    }
    // 收笔定格和两次扫光之间无需逐帧唤醒。切换主题、窗口尺寸或就绪状态会主动重画。
    const resume = painter.idleUntil(ms);
    if (resume > ms && out < -glowIntroFlash) {
      if (frame != null) cancelAnimationFrame(frame);
      frame = null;
      wakeAt(Math.min(resume, waiting ? Infinity : glowIntroGather, (release ?? Infinity) - glowIntroFlash));
      return;
    }
    if (frame == null && typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(onFrame);
    }
    // 和普通预览一样，飞入和六笔描画由帧回调推进。否则合成停顿时，连续的定时器
    // 补画也能在两个屏幕帧之间跑完整段笔迹。没有帧回调的线程仍用定时器绘制。
    if (threaded && (ms >= painter.flightEnd || frame == null)) {
      // 从本帧开始计 24ms，绘制耗时不再叠加到补帧等待中。保留原生帧请求。
      const delay = Math.max(4, 24 - (performance.now() - frameStart));
      timer = setTimeout(() => {
        lastFill = performance.now();
        tick(lastFill);
      }, delay);
    }
  }
  function update({ theme, view, readyAt:ready, hidden:background }) {
    if (stopped) return;
    const wasHidden = hidden;
    if (background != null) {
      hidden = background;
      if (hidden && frame != null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
    }
    if (theme) painter.palette(theme, theme.light);
    if (view) painter.resize(...view);
    if (ready !== undefined) readyAt = ready == null ? null : ready - performance.timeOrigin;
    // 前台进场中途的尺寸和主题变化只重画当前帧，不额外推进六笔。
    if (frame != null && !wasHidden && !hidden && last - start < painter.flightEnd) {
      if (theme || view) painter.draw(last - start);
      return;
    }
    draw(performance.now(), wasHidden || hidden);
  }
  return { update, dispose };
}

// 保持所有笔触运算独立于页面环境，主线程和离屏线程共用。
function createGlowIntroStrokes({ mode, routes:paths, entry }, formedAt) {
  const single = mode === 'single', quick = mode === 'quick';
  const turn = Math.PI / 3, tau = 2 * Math.PI;
  const clamp = t => Math.max(0, Math.min(1, t));
  const ease = t => { t = clamp(t); return t * t * (3 - 2 * t); };
  const routes = quick ? Array.from({ length:6 }, (_, i) => {
    const c = Math.cos(-i * turn), s = Math.sin(-i * turn);
    const path = paths[0];
    const points = i ? path.points.map(({ x, y }) => ({
      x:c * x - s * y, y:s * x + c * y
    })) : path.points;
    return { ...path, points };
  }) : paths;
  const beams = Array.from({ length:6 }, (_, i) => ({
    route:routes[single ? 0 : i], c:Math.cos(-i * turn), s:Math.sin(-i * turn),
    color:i % 2
  }));
  const contact = quick ? 355 : 410;
  const lift = 76;
  const duration = quick ? 650 : formedAt - contact - lift;
  const flightEnd = contact + duration + lift;
  function distance(route, t) {
    const u = clamp(t / duration);
    // 入纸和离纸略慢，弧段保持行进感。
    return route.length * (u - .059 * Math.sin(u * tau));
  }

  // 负弧长沿飞入曲线向外延伸。B 的六条曲线在同一个落笔点相接。
  const position = {};
  function locate(beam, d, lane = 0) {
    const { route, c, s } = beam;
    if (d < 0) {
      const pos = Math.max(0, 1 + d / entry.length) * entry.count;
      const i = Math.min(entry.count - 1, Math.floor(pos));
      const a = entry.points[i], b = entry.points[i+1], end = entry.points[entry.count];
      const dx = b.x - a.x, dy = b.y - a.y;
      const k = lane * entry.count / entry.length;
      const x = a.x + dx * (pos - i) + dy * k - end.x + Math.max(0, -d - entry.length);
      const y = a.y + dy * (pos - i) - dx * k - end.y;
      position.x = route.points[0].x + c * x - s * y;
      position.y = route.points[0].y + s * x + c * y;
    } else {
      const pos = clamp(d / route.length) * route.count;
      const i = Math.min(route.count - 1, Math.floor(pos));
      const a = route.points[i], b = route.points[i+1];
      const k = lane * route.count / route.length;
      position.x = a.x + (b.x - a.x) * (pos - i) + (b.y - a.y) * k;
      position.y = a.y + (b.y - a.y) * (pos - i) - (b.x - a.x) * k;
    }
    return position;
  }

  // 笔迹从尖端的细线长到完整宽度，只让笔尖已经走过的部分落在图标内。
  function paint({ ctx, logo, logoX, logoY }) {
    ctx.save();
    ctx.clip(logo);
    ctx.beginPath();
    for (const route of routes) {
      if (route.age < 0) continue;
      const pressure = route.front + 3 * ease((route.age - duration) / lift);
      for (let i = 0; i <= route.count; i++) {
        const behind = pressure - route.length * i / route.count;
        if (behind < 0) break;
        if (route.ink && !route.ink[i]) continue;
        const point = route.points[i];
        const radius = .13 + .71 * ease(behind / 3);
        // 落在原生图标坐标系中，避免收笔时渐变随原点一起移动。
        ctx.moveTo(logoX + point.x + radius, logoY + point.y);
        ctx.arc(logoX + point.x, logoY + point.y, radius, 0, tau);
      }
    }
    ctx.fill();
    ctx.restore();
  }

  // A 沿用 1.5.0 的窗边取样和三次曲线。每颗星尘都有独立的起点、曲率和飞行时间。
  // 在图标坐标系中计算，换色、暂停、倒拖时不重新抽样。
  const diameter = 16.65;
  let viewW, viewH;
  function layoutFlight(w, h) {
    if (w === viewW && h === viewH) return;
    viewW = w;
    viewH = h;
    let seed = 1527;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    function border(theta) {
      const x = Math.cos(theta), y = Math.sin(theta);
      const r = Math.min(w / Math.abs(x), h / Math.abs(y));
      return [r * x, r * y];
    }
    beams.forEach((beam, i) => {
      const angle = -(i + 1) * turn - .18;
      const [x, y] = border(angle - 1.14);
      const reach = Math.hypot(x, y);
      const ax = Math.cos(angle - 1.06) * reach * .5, ay = Math.sin(angle - 1.06) * reach * .5;
      const bx = Math.cos(angle - .66) * diameter * 1.1, by = Math.sin(angle - .66) * diameter * 1.1;
      const grains = Array.from({ length:132 }, () => {
        const scatter = random() ** 2;
        const [sx, sy] = border(angle - 1.14 + (random() - .5) * (.14 + 3 * scatter));
        const spread = (random() - .5) * diameter * (.22 + scatter * 1.9);
        const fly = .75 + random() * .36;
        const p = {
          sx:sx * fly, sy:sy * fly,
          ax:ax * (1 - scatter) + sx * .62 * scatter + spread,
          ay:ay * (1 - scatter) + sy * .62 * scatter - spread,
          bx:bx + spread, by:by + spread * .7,
          color:random() < .18 ? 2 : beam.color, radius:.45 + 1.54 * random() ** 3,
          strength:.42 + .58 * random(), phase:random() * tau,
          start:random() * 525 - 115, duration:520 + random() * 310,
          lag:random(), lane:random() * 2 - 1
        };
        p.lane *= .18 + .95 * p.lag;
        const landing = locate(beam, 0, p.lane);
        p.landingX = landing.x;
        p.landingY = landing.y;
        return p;
      });
      beam.flight = { x, y, ax, ay, bx, by, angle, grains };
    });
  }

  function flyIn({ ctx, ms, scale, size, colors, sparks, glow }, beam) {
    const { route, color, flight } = beam;
    const { x, y, ax, ay, bx, by, angle, grains } = flight;
    const start = route.points[0];
    // 首批粒子在旧版第 405ms 抵达。让它们正好赶上 A 的六笔同时起笔。
    const time = ms * 405 / contact;
    const opacity = ease(time / 330) * (1 - ease((time - 680) / 530));
    if (opacity > 0) {
      if (flight.tint !== colors[color]) {
        const band = ctx.createLinearGradient(x, y, start.x, start.y);
        band.addColorStop(0, colors[color] + '00');
        band.addColorStop(.55, colors[color] + '44');
        band.addColorStop(.9, colors[color]);
        band.addColorStop(1, colors[color] + '00');
        flight.band = band;
        flight.tint = colors[color];
      }
      ctx.strokeStyle = flight.band;
      for (let i = -2; i <= 2; i++) {
        const sway = Math.sin(time / 240 + angle + i * .51) * diameter * .055;
        const offset = diameter * i * .072;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(ax - offset, ay + offset, bx + offset + sway, by - sway, start.x, start.y);
        ctx.globalAlpha = opacity * (i === 0 ? .18 : .09);
        ctx.lineWidth = (i === 0 ? 1.2 : .7) / scale;
        ctx.stroke();
        if (i === 0) {
          ctx.globalAlpha = opacity * .028;
          ctx.lineWidth = diameter * .13;
          ctx.stroke();
        }
      }
    }
    const release = 1 - ease((route.age - duration) / lift);
    const flightSize = Math.min(1.1, size / 72);
    const tipSize = Math.min(1.1, diameter * scale / 72);
    for (const p of grains) {
      const u = ease((time - p.start) / p.duration), v = 1 - u;
      if (!u) continue;
      const alpha = release * ease(u / .12) * (1 - .85 * ease((u - .84) / .16)) *
        p.strength * (.91 + .17 * Math.cos(time * .016 + p.phase));
      if (alpha < .004) continue;
      // 靠近外沿后再顺着笔锋走，避免迟到的粒子向对面的笔尖抄近路穿过中心孔。
      const follow = ease((u - .64) / .36);
      let tx = p.landingX, ty = p.landingY;
      if (follow && route.age > p.lag * 270) {
        const target = locate(beam, distance(route, route.age - p.lag * 270) * follow, p.lane);
        tx = target.x;
        ty = target.y;
      }
      const px = v*v*v*p.sx + 3*v*v*u*p.ax + 3*v*u*u*p.bx + u*u*u*tx;
      const py = v*v*v*p.sy + 3*v*v*u*p.ay + 3*v*u*u*p.by + u*u*u*ty;
      const r = p.radius * (flightSize + (tipSize - flightSize) * follow);
      if (r > .7 && u < 1) {
        const k = (.04 + r * .077) * 4 * u * v;
        const dx = k * (v*v*(p.ax-p.sx) + 2*v*u*(p.bx-p.ax) + u*u*(tx-p.bx));
        const dy = k * (v*v*(p.ay-p.sy) + 2*v*u*(p.by-p.ay) + u*u*(ty-p.by));
        if ((dx*dx + dy*dy) * scale * scale > 2) {
          ctx.strokeStyle = colors[p.color];
          ctx.globalAlpha = .54 * alpha;
          ctx.lineWidth = r * .65 / scale;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - dx, py - dy);
          ctx.stroke();
        }
      }
      const radius = r * 4.1 / scale;
      glow(sparks[p.color], px, py, radius, radius, alpha);
    }
  }

  // 同一串光屑从窗边跟进笔尖，靠近笔画时收紧。位置只依赖进度，回放和倒拖一致。
  function stream(frame, beam, i) {
    const { ctx, glow, sparks, flare, colors, ink, light, scale, halfW, halfH } = frame;
    const { route, color, c, s } = beam;
    const age = route.age, end = age - duration;
    const merging = single && i !== 0;
    const flight = quick ? 0 : contact;
    if (end >= lift || age < -flight || (merging && age >= 170)) return;
    const reach = Math.min(halfW / Math.abs(c), halfH / Math.abs(s)) / scale;
    const at = t => {
      if (quick || t >= 0) return merging ? 0 : distance(route, t);
      const u = -t / flight;
      return -18 * u - Math.max(8, reach - 12) * u * u;
    };
    const focus = ease((age + 170) / 170);
    const strength = ease((age + flight) / (quick ? 38 : 90)) * (1 - ease(end / lift));
    const tip = strength * (merging ? 1 - ease((age + 54) / 64) : 1);
    const r = quick || single ? .59 : .43;

    const history = single ? 98 : quick ? 82 : 370;
    const particleSpan = 170 + (merging ? 0 : 100 * focus);
    const front = at(age);
    if (tip > 0) {
      ctx.lineCap = ctx.lineJoin = 'round';
      const tail = Math.min(12, front - at(age - history));
      const { x, y } = locate(beam, front);
      for (let band = 0; band < 5; band++) {
        const length = tail * (1 - .2 * band);
        ctx.strokeStyle = band < 3 ? colors[color] : ink;
        ctx.globalAlpha = tip * (.09 + .052 * band);
        ctx.lineWidth = .41 - .064 * band;
        ctx.beginPath();
        ctx.moveTo(x, y);
        if (quick) {
          // A 的拖尾始终在已采样的笔画上，五层共用笔尖，只插值尾端。
          const step = route.length / route.count;
          for (let j = Math.ceil(front / step) - 1; j * step > front - length; j--) {
            const point = route.points[j];
            ctx.lineTo(point.x, point.y);
          }
          const end = locate(beam, front - length);
          ctx.lineTo(end.x, end.y);
        } else {
          for (let j = 1; j <= 30; j++) {
            const p = locate(beam, front - length * j / 30);
            ctx.lineTo(p.x, p.y);
          }
        }
        ctx.stroke();
      }
    }
    for (let j = 0; !quick && j < 44; j++) {
      const seed = j * 17.413 + i * 5.21;
      const lag = (j + .5 + .44 * Math.sin(seed)) / 44;
      const t = age - lag * particleSpan;
      if (t < -flight || t >= duration || (merging && t >= 0)) continue;
      const d = at(t);
      const width = d < 0 ? .38 + Math.min(2.2, -d * .12) : .18 + .95 * lag;
      const p = locate(beam, d, width * Math.sin(seed * 3.81));
      const radius = .44 + .44 * (.5 + .5 * Math.cos(seed));
      const opacity = ease((t + flight) / 110) * (1 - lag * .77) * (1 - ease(end / lift));
      glow(sparks[color], p.x, p.y, radius, radius, opacity * (merging ? .54 : .76));
    }
    if (tip <= 0) return;
    const p = locate(beam, front);
    const radius = r * (.44 + .56 * focus) * (merging ? .6 : 1);
    glow(flare[color], p.x, p.y, radius * 5.4, radius * 5.4, tip * .8);
    glow(sparks[color], p.x, p.y, radius * 3.8, radius * 3.8, tip);
    ctx.fillStyle = light ? ink : '#fff';
    ctx.globalAlpha = tip;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, tau);
    ctx.fill();
  }

  function draw(frame) {
    const { ctx, ms, logoX, logoY } = frame;
    for (const route of routes) {
      route.age = ms - contact;
      route.front = distance(route, route.age);
    }
    if (ms >= contact) paint(frame);
    ctx.translate(logoX, logoY);
    if (quick) {
      layoutFlight(frame.halfW / frame.scale, frame.halfH / frame.scale);
      for (const beam of beams) flyIn(frame, beam);
    }
    for (let i = beams.length - 1; i >= 0; i--) stream(frame, beams[i], i);
  }
  return { draw, flightEnd };
}

// 时间由外部提供。聚合结束后可以一直停在扫光阶段，等主界面就绪再散开。
function createGlowIntro(canvas, shape) {
  const ctx = canvas.getContext('2d');
  const logo = new Path2D(shape.d);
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
  let empty = true, wasCentered = false;
  const logoX = 10.401755, logoY = 10.09092, logoSize = 16.65;
  // A 收笔后定格到 1666ms 再扫光，图标始终使用原生 56px 方框（含留白）。
  const formedAt = 1666;
  let strokes = createGlowIntroStrokes(shape, formedAt);
  const { flightEnd } = strokes;
  // 正式启动与性能预览的绘制线程都只向前播放。页面上的预览需要随时倒拖。
  const forwardOnly = typeof document === 'undefined';
  const quick = shape.mode === 'quick';
  const fixedScale = quick ? 56 / 21 : undefined;
  let light, colors, sparks, flare, ink, fill;
  const grains = [];
  let grainCount = 0;
  let originSeed = 1527;

  function sprite(color, core, tile) {
    const r = core ? 32 : 128;
    const reuse = !!tile;
    if (!reuse) tile = typeof document === 'undefined' ? new OffscreenCanvas(2 * r, 2 * r) :
      Object.assign(document.createElement('canvas'), { width:2 * r, height:2 * r });
    const c = tile.getContext('2d');
    if (reuse) c.clearRect(0, 0, 2 * r, 2 * r);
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
    wasCentered = false;
    const a = light ? blend(first, '#041443', .29) : first;
    const b = light ? blend(second, '#22033f', .21) : second;
    colors = [a, b, blend(a, b, .5)];
    ink = light ? '#142239' : '#f6fdff';
    fill = ctx.createLinearGradient(3, 4, 17, 16);
    fill.addColorStop(0, colors[0]);
    fill.addColorStop(.44, blend(colors[0], ink, .56));
    fill.addColorStop(.6, blend(colors[1], ink, .48));
    fill.addColorStop(1, colors[1]);
    sparks = colors.map((c, i) => sprite(c, true, sparks?.[i]));
    flare = colors.map((c, i) => sprite(c, false, flare?.[i]));
  }
  function glow(tile, x, y, rx, ry, alpha) {
    if (alpha < .004) return;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(tile, x - rx, y - ry, 2 * rx, 2 * ry);
  }

  // 散开的碎光从图标笔画内部出发。
  // 固定分布使拖动进度、调整窗口和换色都不会把粒子重新洗牌。
  function resize(w, h, ratio, diameter) {
    if (!(w > 0 && h > 0)) return;
    width = w;
    height = h;
    halfW = w / 2;
    halfH = h / 2;
    size = diameter;
    const dpr = Math.min(ratio, 2, Math.sqrt(3200000 / (w * h)));
    const nextW = Math.max(1, Math.round(w * dpr)), nextH = Math.max(1, Math.round(h * dpr));
    // 横竖屏切换时先缩后放，避免短暂分配新宽度乘旧高度的大缓冲。
    if (nextH < canvas.height) canvas.height = nextH;
    if (nextW !== canvas.width) canvas.width = nextW;
    if (nextH > canvas.height) canvas.height = nextH;
    // 正式版收笔后只有 56px 图标在动。预览 B、C 还要覆盖两侧的柔光。
    // 裁到整像素，避免反复清除时留下半透明接缝。
    const left = Math.max(0, Math.floor((halfW - (quick ? 30 : 3.2 * size)) * canvas.width / w));
    const top = Math.max(0, Math.floor((halfH - (quick ? 30 : 2.7 * size)) * canvas.height / h));
    fullArea = [0, 0, canvas.width, canvas.height];
    centerArea = [left, top, canvas.width - 2 * left, canvas.height - 2 * top];
    wasCentered = false;
    // 正式绘制线程不倒拖，散开粒子等六笔完成再准备。
    if (!forwardOnly || !quick || !strokes) layoutGrains();
  }
  function layoutGrains() {
    ctx.resetTransform();
    let seed = originSeed;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    // 轮廓内的起点、方向与窗口无关。放大时从上次种子继续，只补新增的点。
    const count = Math.round(Math.min(640, Math.max(320, Math.sqrt(width * height) * .72)));
    for (let attempt = 0; grains.length < count && attempt < count * 20; attempt++) {
      const x = random() * 17 - 8.5, y = random() * 17 - 8.5;
      if (!ctx.isPointInPath(logo, x + logoX, y + logoY)) continue;
      const angle = Math.atan2(y, x);
      const theta = angle + (random() - .5) * 1.1;
      grains.push({
        startX:x, startY:y, dirX:Math.cos(theta), dirY:Math.sin(theta),
        spin: (random() - .24) * .44,
        color: random() < .18 ? 2 : (Math.round((angle + .18) * 6 / tau) + 6) % 2,
        baseRadius: .45 + 1.54 * random() ** 3,
        strength: .42 + .58 * random(), phase: random() * tau, twinkle: random() * tau,
        release: 40 + random() * 150, travel: 420 + random() * 290
      });
    }
    originSeed = seed;
    const scale = fixedScale ?? size / logoSize;
    grainCount = Math.min(count, grains.length);
    for (let i = 0; i < grainCount; i++) {
      const p = grains[i];
      const reach = Math.min(halfW / Math.abs(p.dirX), halfH / Math.abs(p.dirY));
      p.x = p.startX * scale;
      p.y = p.startY * scale;
      p.ex = p.dirX * reach;
      p.ey = p.dirY * reach;
      p.radius = p.baseRadius * Math.min(1.1, size / 72);
      // 二次曲线的位置和切线共用系数。按时间直接求值，倒拖时无需回放。
      p.bendX = p.spin * p.ey;
      p.bendY = -p.spin * p.ex;
      p.vx = p.ex - p.x - p.bendX;
      p.vy = p.ey - p.y - p.bendY;
    }
  }

  function scatter(ms, out) {
    const breakUp = smooth(0, 115, out);
    if (!breakUp) return;
    for (let i = 0; i < grainCount; i++) {
      const p = grains[i];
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
      const opacity = breakUp * (.16 + .84 * smooth(0, .18, v)) * (1 - .36 * smooth(.64, 1, v));
      const alpha = opacity * p.strength * (.91 + .17 * Math.cos(ms * .016 + p.phase));
      if (alpha < .004) continue;
      const x = p.x + u * (p.vx + u * p.bendX);
      const y = p.y + u * (p.vy + u * p.bendY);
      const r = p.radius;
      if (r > .7 && u > 0) {
        const k = Math.min(u, (.012 + r * .03) * (1.8 - v * 1.6));
        const dx = k * (p.vx + 2 * u * p.bendX);
        const dy = k * (p.vy + 2 * u * p.bendY);
        if (dx*dx + dy*dy > 2) {
          ctx.strokeStyle = colors[p.color];
          ctx.globalAlpha = .54 * alpha;
          ctx.lineWidth = r * .65;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - dx, y - dy);
          ctx.stroke();
        }
      }
      glow(sparks[p.color], x, y, r * 4.1, r * 4.1, alpha);
    }
  }

  // 预览 B、C 的外围星尘随扫光闪烁，A 只保留图标内部的扫光。
  function afterglow(ms, out) {
    const arrival = smooth(formedAt - 128, formedAt, ms);
    const hold = arrival * (1 - smooth(-glowIntroFlash, 65, out));
    if (!hold) return;
    for (let i = 0; i < grainCount; i += 8) {
      const p = grains[i];
      const angle = p.phase + ms * (.00017 + p.strength * .00028);
      const distance = size * (.46 + hold * (.12 + .88 * (1 - p.strength) + .26 * p.radius));
      const x = Math.cos(angle) * distance, y = Math.sin(angle) * distance;
      const shine = (.5 + .5 * Math.sin(ms * .007 + p.twinkle)) ** 3;
      const r = 1.8 + 2.4 * shine;
      glow(sparks[p.color], x, y, r, r, hold * (.12 + .54 * shine));
    }
  }

  const sweepPeriod = 1580;
  function idleUntil(ms) {
    if (!quick || ms < flightEnd) return 0;
    if (ms < formedAt) return formedAt;
    // 扫光的渐变带在 650ms 时已经完全移出 21 单位的图标方框。
    const phase = (ms - formedAt) % sweepPeriod;
    return phase >= 650 ? ms - phase + sweepPeriod : 0;
  }
  function blossom(ms, out) {
    const fade = 1 - smooth(20, 195, out);
    if (!fade) return;
    const ignite = smooth(-135, 15, out) * (1 - smooth(15, 190, out));
    const pulse = Math.sin(ms * .003) * smooth(formedAt, formedAt + 200, ms);
    const k = fixedScale ?? size / logoSize * (1 + .012 * pulse - .065 * ignite + .24 * (1 - fade));
    ctx.save();
    ctx.scale(k, k);
    ctx.translate(-logoX, -logoY);
    ctx.fillStyle = fill;
    ctx.globalAlpha = fade;
    if (ms < flightEnd) {
      strokes.draw({ ctx, ms, logo, logoX, logoY, scale:k, size, halfW, halfH,
        colors, ink, light, glow, sparks, flare });
      ctx.restore();
      return;
    }
    ctx.fill(logo);
    if (ms < formedAt) {
      ctx.restore();
      return;
    }
    ctx.clip(logo);
    const axis = (ms - formedAt) % sweepPeriod * .053 - 4;
    const gleam = ctx.createLinearGradient(axis - 5, 9, axis + 5, 12);
    gleam.addColorStop(0, '#ffffff00');
    gleam.addColorStop(.52, '#ffffff');
    gleam.addColorStop(1, '#ffffff00');
    ctx.globalAlpha = fade * (light ? .55 : .92);
    ctx.fillStyle = gleam;
    ctx.fillRect(0, 0, 21, 21);
    ctx.fillStyle = ink;
    ctx.globalAlpha = ignite * fade * .86;
    ctx.fillRect(0, 0, 21, 21);
    ctx.restore();
  }
  function draw(ms, out = -Infinity) {
    if (!width || !height || (empty && out >= glowIntroEnd)) return;
    // 粒子全部进入中央区域的第一帧仍做全幅清理，支持预览跨阶段倒拖。
    const centered = ms >= flightEnd && out <= -glowIntroFlash;
    if (forwardOnly && strokes && ms >= flightEnd) {
      // 放开飞入粒子和笔迹路径。普通预览保留它们以支持倒拖。
      strokes = null;
      if (quick && out < glowIntroEnd) layoutGrains();
    }
    const area = centered && wasCentered ? centerArea : fullArea;
    wasCentered = centered;
    ctx.resetTransform();
    ctx.clearRect(...area);
    empty = out >= glowIntroEnd;
    if (empty) return;
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.translate(halfW, halfH);
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const strike = quick ? 0 : smooth(-110, 65, out) * (1 - smooth(65, 430, out));
    if (!quick) {
      const pulse = .5 + .5 * Math.cos((ms - 925) / 370);
      const energy = (.13 + .87 * smooth(50, 950, ms)) * (1 - smooth(30, 510, out));
      const span = size * (2.1 + pulse * .5 + strike * 1.1);
      for (let i = 0; i < 2; i++) {
        const dir = i ? 1 : -1;
        glow(flare[i], dir * size * .56, dir * size * .24, span, span * .92,
          energy * (.085 + .05 * pulse + strike * .11));
        glow(flare[i], dir * size * .32, dir * size * .19, size * .86, size * .86,
          energy * (.125 + .08 * pulse + .18 * strike));
      }
      afterglow(ms, out);
    }
    blossom(ms, out);
    if (out >= 0) scatter(ms, out);
    if (strike) glow(flare[2], 0, 0, size * 2.65, size * .18, strike * .4);
    // 底色在粒子背后单独淡出。离屏画布没有 DOM 样式，也无需逐帧通知页面。
    if (out < glowIntroReveal) {
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.globalAlpha = 1 - smooth(0, glowIntroReveal, out);
      ctx.fillStyle = light ? '#fafafb' : '#18191c';
      ctx.fillRect(...area);
    }
  }
  return { resize, palette, draw, idleUntil, formedAt, flightEnd };
}

// 本机 Codex 的 21 单位 startup-logo-shape，供预览和原生图标已经卸载的首次启动共用。
const glowIntroLogoPath = 'M11.6475 18.3409C11.0975 18.3409 10.575 18.2364 10.08 18.0274C9.58502 17.8184 9.14502 17.5269 8.76002 17.1529C8.34202 17.2959 7.90751 17.3674 7.45651 17.3674C6.71951 17.3674 6.03751 17.1859 5.41051 16.8229C4.78351 16.4599 4.27751 15.9649 3.89251 15.3379C3.51851 14.7109 3.33151 14.0124 3.33151 13.2424C3.33151 12.9234 3.37551 12.5769 3.46351 12.2029C3.02351 11.7959 2.68251 11.3284 2.44051 10.8004C2.19851 10.2614 2.07751 9.70044 2.07751 9.11744C2.07751 8.52344 2.20401 7.95144 2.45701 7.40144C2.71001 6.85144 3.06201 6.37844 3.51301 5.98244C3.97501 5.57544 4.50851 5.29494 5.11351 5.14094C5.23451 4.51394 5.48751 3.95294 5.87251 3.45794C6.26851 2.95194 6.75252 2.55594 7.32452 2.26994C7.89652 1.98394 8.50702 1.84094 9.15602 1.84094C9.70602 1.84094 10.2285 1.94544 10.7235 2.15444C11.2185 2.36344 11.6585 2.65494 12.0435 3.02894C12.4615 2.88594 12.896 2.81444 13.347 2.81444C14.084 2.81444 14.766 2.99594 15.393 3.35894C16.02 3.72194 16.5205 4.21694 16.8945 4.84394C17.2795 5.47094 17.472 6.16944 17.472 6.93944C17.472 7.25844 17.428 7.60494 17.34 7.97894C17.78 8.38594 18.121 8.85894 18.363 9.39794C18.605 9.92594 18.726 10.4814 18.726 11.0644C18.726 11.6584 18.5995 12.2304 18.3465 12.7804C18.0935 13.3304 17.736 13.8089 17.274 14.2159C16.823 14.6119 16.295 14.8869 15.69 15.0409C15.569 15.6679 15.3105 16.2289 14.9145 16.7239C14.5295 17.2299 14.051 17.6259 13.479 17.9119C12.907 18.1979 12.2965 18.3409 11.6475 18.3409ZM7.57201 16.2784C8.12201 16.2784 8.60051 16.1629 9.00751 15.9319L12.1095 14.1499C12.2195 14.0729 12.2745 13.9684 12.2745 13.8364V12.4174L8.28152 14.7109C8.03952 14.8539 7.79751 14.8539 7.55552 14.7109L4.43701 12.9124C4.43701 12.9454 4.43151 12.9839 4.42051 13.0279C4.42051 13.0719 4.42051 13.1379 4.42051 13.2259C4.42051 13.7869 4.55252 14.3039 4.81651 14.7769C5.09152 15.2389 5.47101 15.6019 5.95501 15.8659C6.43901 16.1409 6.97801 16.2784 7.57201 16.2784ZM7.73701 13.5889C7.80301 13.6219 7.86351 13.6384 7.91851 13.6384C7.97351 13.6384 8.02852 13.6219 8.08352 13.5889L9.32101 12.8794L5.34451 10.5694C5.10251 10.4264 4.98151 10.2119 4.98151 9.92594V6.34544C4.43151 6.58744 3.99151 6.96144 3.66151 7.46744C3.33151 7.96244 3.16651 8.51244 3.16651 9.11744C3.16651 9.65644 3.30401 10.1734 3.57901 10.6684C3.85401 11.1634 4.21151 11.5374 4.65151 11.7904L7.73701 13.5889ZM11.6475 17.2519C12.2305 17.2519 12.7585 17.1199 13.2315 16.8559C13.7045 16.5919 14.0785 16.2289 14.3535 15.7669C14.6285 15.3049 14.766 14.7879 14.766 14.2159V10.6519C14.766 10.5199 14.711 10.4209 14.601 10.3549L13.347 9.62894V14.2324C13.347 14.5184 13.226 14.7329 12.984 14.8759L9.86551 16.6744C10.4045 17.0594 10.9985 17.2519 11.6475 17.2519ZM12.2745 11.2129V8.96894L10.41 7.91294L8.52902 8.96894V11.2129L10.41 12.2689L12.2745 11.2129ZM7.45651 5.94944C7.45651 5.66344 7.57752 5.44894 7.81952 5.30594L10.938 3.50744C10.399 3.12244 9.80502 2.92994 9.15602 2.92994C8.57302 2.92994 8.04501 3.06194 7.57201 3.32594C7.09902 3.58994 6.72502 3.95294 6.45002 4.41494C6.18602 4.87694 6.05401 5.39394 6.05401 5.96594V9.51344C6.05401 9.64544 6.10901 9.74994 6.21902 9.82694L7.45651 10.5529V5.94944ZM15.8385 13.8364C16.3885 13.5944 16.823 13.2204 17.142 12.7144C17.472 12.2084 17.637 11.6584 17.637 11.0644C17.637 10.5254 17.4995 10.0084 17.2245 9.51344C16.9495 9.01844 16.592 8.64444 16.152 8.39144L13.0665 6.60944C13.0005 6.56544 12.94 6.54894 12.885 6.55994C12.83 6.55994 12.775 6.57644 12.72 6.60944L11.4825 7.30244L15.4755 9.62894C15.5965 9.69494 15.6845 9.78294 15.7395 9.89294C15.8055 9.99194 15.8385 10.1129 15.8385 10.2559V13.8364ZM12.522 5.45444C12.764 5.30044 13.006 5.30044 13.248 5.45444L16.383 7.28594C16.383 7.20894 16.383 7.10994 16.383 6.98894C16.383 6.46094 16.251 5.96044 15.987 5.48744C15.734 5.00344 15.3655 4.61844 14.8815 4.33244C14.4085 4.04644 13.8585 3.90344 13.2315 3.90344C12.6815 3.90344 12.203 4.01894 11.796 4.24994L8.69402 6.03194C8.58402 6.10894 8.52902 6.21344 8.52902 6.34544V7.76444L12.522 5.45444Z';
