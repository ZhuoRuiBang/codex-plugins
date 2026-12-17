'use strict';

// 两个面板共用同一组控制点。图上第 4 秒和第 0 秒共用一个速度。
function mountSpeedCurve(root, appearance, { edit, flush }) {
  const { min, max } = appearance.ranges.speed;
  const span = max - min;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  function make(parent, tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    if (tag === 'button') el.type = 'button';
    parent.append(el);
    return el;
  }
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', '速度曲线，每 4 秒循环');
  const head = make(root, 'div', 'curve-head');
  make(head, 'span', '', '速度曲线');
  const flat = make(head, 'button', 'curve-flat', '匀速');
  flat.title = '全程使用所选点的速度';
  const time = make(head, 'span', 'curve-time');
  // 投影原生输入框，便于桌面端识别当前输入焦点。
  const tree = root.getRootNode();
  const field = document.createElement('input');
  if (tree instanceof ShadowRoot) {
    make(head, 'slot').name = field.slot = 'cg-speed';
    const panel = root.closest('[popover]');
    // 按需加载时浮层可能已经打开，首轮无需等待下一次 beforetoggle。
    if (!panel || panel.matches(':popover-open')) tree.host.append(field);
    if (panel) panel.addEventListener('beforetoggle', e => {
      if (e.newState === 'open') tree.host.append(field);
      else {
        drag = null;
        field.remove();
        if (points) field.value = points[selected][1];
      }
    });
  } else head.append(field);
  Object.assign(field, { type:'number', inputMode:'numeric', min, max, step:1, required:true,
    autocomplete:'off', title:min + ' 至 ' + max + ' px/s，回车返回控制点' });
  make(head, 'span', 'curve-unit', 'px/s');

  const plot = make(root, 'div', 'curve-plot');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const line = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 4 ' + span);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  line.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.append(line);
  plot.append(svg);
  make(plot, 'span', 'curve-max', max);
  make(plot, 'span', 'curve-min', min);

  let points, lastSpeed, selected = 2, drag = null;
  function select(i) {
    selected = i;
    const [t, v] = points[i];
    const label = t.toFixed(1) + ' 秒';
    if (time.textContent !== label) {
      time.textContent = label;
      field.setAttribute('aria-label', label + '的速度，每秒像素');
    }
    if (document.activeElement !== field) field.value = v;
    handles.forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)));
  }
  function move(i, t, v) {
    const [oldT, oldV] = points[i];
    // 在十分之一秒的整数坐标上限制间距，避免浮点误差。
    t = i === 0 || i === 4 ? oldT :
      clamp(Math.round(t * 10), points[i - 1][0] * 10 + 4, points[i + 1][0] * 10 - 4) / 10;
    v = clamp(v, min, max);
    if (t === oldT && v === oldV) return;
    const speed = points.slice(0, 4);
    speed[i % 4] = [i === 4 ? 0 : t, v];
    edit({ speed }, true);
  }
  const handles = [0, 1, 2, 3, 4].map(i => {
    make(plot, 'span', 'curve-tick', i + '秒').style.left = i * 25 + '%';
    const el = make(plot, 'button', 'curve-point');
    el.title = i === 0 || i === 4 ? '上下拖动，首尾速度同步' : '左右调整时间，上下调整速度';
    el.onfocus = () => select(i);
    el.onpointerdown = e => {
      if (!e.isTrusted || !e.isPrimary || e.button !== 0 || el.disabled || drag) return;
      el.focus({ preventScroll:true });
      el.setPointerCapture(e.pointerId);
      const { width, height } = plot.getBoundingClientRect();
      drag = { id:e.pointerId, x:e.clientX, y:e.clientY, width, height, start:points[i] };
    };
    el.onpointermove = e => {
      if (!e.isTrusted || drag?.id !== e.pointerId || el.disabled) return;
      const [t, v] = drag.start;
      const dx = (e.clientX - drag.x) * 4 / drag.width;
      const dy = (drag.y - e.clientY) * span / drag.height;
      move(i, t + dx, dy ? Math.round((v + dy) / 10) * 10 : v);
    };
    el.onlostpointercapture = e => {
      if (drag?.id !== e.pointerId) return;
      drag = null;
      flush();
    };
    el.onkeydown = e => {
      if (!e.isTrusted || !e.key.startsWith('Arrow') || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      const [t, v] = points[i];
      move(i, t + (e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0),
        v + (e.key === 'ArrowUp' ? 10 : e.key === 'ArrowDown' ? -10 : 0));
    };
    el.onkeyup = e => { if (e.key.startsWith('Arrow')) flush(); };
    el.onclick = e => {
      if (!e.isTrusted) return;
      select(i);
      if (e.pointerType !== 'touch') {
        field.focus({ preventScroll:true });
        field.select();
      }
    };
    return el;
  });
  flat.onclick = e => { if (e.isTrusted) edit({ speed:points[selected][1] }); };
  field.oninput = e => {
    if (e.isTrusted && field.validity.valid && Number.isInteger(field.valueAsNumber))
      move(selected, points[selected][0], field.valueAsNumber);
  };
  field.onblur = () => {
    field.value = points[selected][1];
    if (!field.disabled) flush();
  };
  field.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      if (field.reportValidity()) handles[selected].focus({ preventScroll:true });
    }
  };
  return function update(draft, busy) {
    const disabled = !!busy || draft.mode !== 'animated';
    if (lastSpeed === draft.speed && disabled === field.disabled) return;
    lastSpeed = draft.speed;
    points = appearance.speedPoints(draft.speed);
    root.setAttribute('aria-disabled', String(disabled));
    flat.disabled = disabled || !Array.isArray(draft.speed);
    field.disabled = disabled;
    let d = 'M0 ' + (max - points[0][1]);
    points.forEach(([t, v], i) => {
      const el = handles[i];
      el.disabled = disabled;
      el.style.left = t * 25 + '%';
      el.style.top = (max - v) * 100 / span + '%';
      el.setAttribute('aria-label', t + ' 秒，' + v + ' 像素每秒');
      if (!i) return;
      const [prevT, prevV] = points[i - 1];
      const third = (t - prevT) / 3;
      d += ' C' + [prevT + third, max - prevV, t - third, max - v, t, max - v].join(' ');
    });
    line.setAttribute('d', d);
    select(selected);
  };
}
