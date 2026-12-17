'use strict';

// 第一次蓄力才创建这两组固定关键帧。每个光点只需单独管理播放时间和路径。
let glowChargePatterns;
function makeGlowChargePatterns() {
  const directions = [0,180,90,270,45,225,315,135];
  const capacity = directions.length * 2;
  const intake = [
    { offsetDistance:'0%', transform:'scale(.12,.6)', opacity:0, easing:'ease-in' },
    { offsetDistance:'15%', transform:'scale(.4,.78)', opacity:.84, offset:.27, easing:'cubic-bezier(.45,.21,.76,.55)' },
    { offsetDistance:'100%', transform:'scale(1,1)', opacity:1, offset:.78, easing:'cubic-bezier(.15,.6,.22,1)' },
    { offsetDistance:'100%', transform:'scale(.21,1.65)', opacity:.82, offset:.91, easing:'ease-out' },
    { offsetDistance:'100%', transform:'scale(.05,1)', opacity:0 }
  ];
  // 光头先离开按钮，拖尾随路程拉长。到达外沿后，尾巴追上光头再消失。
  const scatter = [
    { offsetDistance:'0%', transform:'scale(.22,1.4)', opacity:1, easing:'cubic-bezier(.333,.25,.667,.583)' },
    { offset:.21, transform:'scale(.44,1.1)', opacity:1 },
    { offset:.58, transform:'scale(1,1)', opacity:1 },
    { offset:.74, offsetDistance:'100%', transform:'scale(1,.98)', opacity:.98, easing:'cubic-bezier(.28,.1,.36,1)' },
    { offsetDistance:'100%', transform:'scale(.05,.58)', opacity:0 }
  ];
  return { directions, capacity, intake, scatter };
}

// 装饰层和输入框描边共用定位参照及配色，不改动发送按钮及其子节点。
function createGlowCharge(button, factor = 1) {
  const surface = button.closest('[data-composer-surface-variant]');
  const box = surface?.hasAttribute('data-composer-overflow') ? surface :
    button.closest('[data-composer-body][data-composer-layout]') || surface;
  const layer = document.createElement('div'), particles = document.createElement('div');
  layer.className = 'cg-charge';
  layer.setAttribute('aria-hidden', 'true');
  layer.append(particles);
  box?.append(layer);

  let x, y, radius, right, bottom, collapse, outward = false, nextRay = 0, nextDraw = 0;
  let pathVersion = 0;
  const rays = [];
  function refresh(origin) {
    // 删空时宿主可能先换掉按钮，保留最后的圆心供剩余光点散开。
    if ((!origin && !button.isConnected) || !layer.isConnected) return;
    const rect = origin || button.getBoundingClientRect(), area = layer.getBoundingClientRect();
    if (!rect.width || !rect.height || !area.width) return;
    const cx = rect.left - area.left + rect.width / 2, cy = rect.top - area.top + rect.height / 2;
    // 描边和光点共用按钮的实际外沿，避免在两者之间留出空隙。
    const r = Math.min(rect.width, rect.height) / 2;
    // 演示的 40px 按钮右、下各留 20px。实机留白较小时，让光点更早进入可见区。
    const nextRight = Math.min(36, Math.max(r + 4, area.width - cx - 2));
    const nextBottom = Math.min(36, Math.max(r + 4, area.height - cy - 2));
    if (r !== radius || nextRight !== right || nextBottom !== bottom) pathVersion++;
    right = nextRight;
    bottom = nextBottom;
    if (cx === x && cy === y && r === radius) return;
    x = cx; y = cy; radius = r;
    layer.style.setProperty('--cg-cx', x + 'px');
    layer.style.setProperty('--cg-cy', y + 'px');
    layer.style.setProperty('--cg-radius', radius + 'px');
  }
  const resize = new ResizeObserver(() => refresh());
  resize.observe(layer);
  resize.observe(button);
  refresh();

  // 运行中停止按钮和追问按钮可能互相替换，复用粒子层让当前动画播完。
  function follow(next) {
    if (!layer.isConnected || !box.contains(next)) return false;
    if (next !== button) {
      resize.unobserve(button);
      button = next;
      resize.observe(button);
    }
    refresh();
    return true;
  }

  const { directions, capacity, intake, scatter } = glowChargePatterns ??= makeGlowChargePatterns();
  // 轮转仍按完整容量计算。按顺序补齐本轮会用到的节点，保持 nth-child 配色。
  function rayAt(index, remaining, limit = capacity) {
    if (index < rays.length) return rays[index];
    const end = Math.min(limit, index + remaining), added = [];
    while (rays.length < end) {
      const el = document.createElement('span');
      rays.push({ el });
      added.push(el);
    }
    particles.append(...added);
    return rays[index];
  }
  function playRay(ray, timing) {
    // 换向和粘贴时 stop 已清除旧动画。同向重播只更新本次的时长与延迟。
    if (!ray.animation) {
      ray.animation = ray.el.animate(outward ? scatter : intake, timing);
      return;
    }
    ray.animation.effect.updateTiming(timing);
    ray.animation.currentTime = 0;
    ray.animation.play();
  }
  function setRayPath(ray, angle, bend) {
    // 每个光点的吸入方向固定，只有边界变化或散开改写路径后才需重画。
    if (!outward && ray.pathVersion === pathVersion) return;
    ray.pathVersion = outward ? null : pathVersion;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    // 共用吸入的边界，散开只在按钮外沿与该方向的边界之间随机取终点。
    const maxX = dx < 0 ? 56 : right, maxY = dy < 0 ? 36 : bottom;
    const limit = Math.min(maxX / Math.abs(dx), maxY / Math.abs(dy), dx > 0 && dy > 0 ? 43 : 53);
    const reach = outward ? radius + (limit-radius) * (.85 + .15*Math.random()) : limit;
    const point = (d,b = 0) => (96 + d*dx - b*dy) + ' ' + (76 + d*dy + b*dx);
    const from = outward ? radius : reach, to = outward ? reach : radius;
    ray.el.style.offsetPath = 'path("M' + point(from) + ' Q' + point((from+to)/2, bend) + ' ' + point(to) + '")';
    ray.el.style.width = Math.min(18, (reach-radius)*.8) + 'px';
  }
  function stop() {
    // 清稿时直接取消自己启动的动画，避免读取整层的动画状态再定位气泡。
    for (const ray of rays) {
      ray.animation?.cancel();
      ray.animation = null;
    }
    nextDraw = 0;
  }
  // 两组八向轨迹错开角度，对侧成对吸入。
  function drawIn(heat, duration) {
    const now = performance.now();
    if (now < nextDraw) return;
    const fresh = !nextDraw || now - nextDraw > 180 * factor;
    const burst = fresh ? directions.length : 2;
    nextDraw = now + (86 - 32 * heat) * factor;
    for (let i = 0; i < burst; i++) {
      const index = nextRay++ % capacity, ray = rayAt(index, burst - i);
      if (ray.animation?.playState === 'running') continue;
      const angle = directions[index % 8] + (index < 8 ? -6 : 13);
      setRayPath(ray, angle * Math.PI / 180, index % 3 ? -3 : 3);
      playRay(ray, { duration, delay:i * 14 * factor });
    }
  }
  function disperse(removed, empty, duration) {
    const now = performance.now();
    if (now < nextDraw && !empty && removed === 1) return;
    const fresh = !nextDraw || now - nextDraw > 160 * factor;
    nextDraw = now + 62 * factor;
    const amount = Math.min(15, (fresh ? 7 : 1) + (empty ? 3 : 0) + Math.ceil(Math.sqrt(removed)));
    const start = Math.random() * 2 * Math.PI;
    // 第一颗立即出发，其余交错释放；删空时也不把整束光同时挤在按钮边缘。
    const interval = Math.min(13, 90 / (amount - 1)) * factor;
    // 连续删除时预留四颗光点给最后一个字。
    const pool = empty ? capacity : capacity - 4;
    let emitted = 0;
    for (let i = 0; i < pool && emitted < amount; i++) {
      const ray = rayAt(nextRay++ % pool, amount - emitted, pool);
      if (ray.animation?.playState === 'running') continue;
      const angle = start + emitted * 2.4 + (Math.random() - .5) * .54;
      setRayPath(ray, angle, (Math.random() - .5) * 13);
      playRay(ray, {
        duration:duration * (.91 + Math.random() * .09),
        delay:emitted ? (emitted + (Math.random() - .5) * .7) * interval : 0
      });
      emitted++;
    }
  }
  function update(count, delta = 0, pasted = false) {
    if (!layer.isConnected) return;
    layer.toggleAttribute('data-charged', count > 0);
    if (!delta) {
      if (!count && !outward) stop();
      return;
    }
    if (!radius) return;
    // 粘贴时重新从八个方向吸入，不受上一笔打字的节流影响。
    if (pasted || outward !== (delta < 0)) stop();
    outward = delta < 0;
    // 与演示一致，删除前的蓄力决定散开时长。
    const level = outward ? count - delta : count, heat = .83 * level / (level + 12);
    const duration = (265 - 80 * heat) * factor;
    if (outward) disperse(-delta, !count, duration);
    else drawIn(heat, duration);
  }
  // 清稿后按钮可能已经换成停止按钮。让尚未到达的光点和描边一起收进同一个球心。
  function absorb(origin, duration) {
    resize.disconnect();
    if (!layer.isConnected) return false;
    if (outward) stop();
    refresh(origin);
    layer.style.transformOrigin = 'var(--cg-cx) var(--cg-cy)';
    collapse = layer.animate([
      { transform:'scale(1)', opacity:1 },
      { transform:'scale(.82)', opacity:1, offset:.38 },
      { transform:'scale(.2)', opacity:0 }
    ], { duration:duration * .76, easing:'ease-in', fill:'forwards' });
    return rays.some(ray => ray.animation?.playState === 'running');
  }
  function dispose() {
    resize.disconnect();
    collapse?.cancel();
    stop();
    layer.remove();
  }
  return { update, follow, absorb, dispose };
}
