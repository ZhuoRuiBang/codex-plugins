'use strict';

// 性能视图复用启动时的时钟与补帧机制。绘制耗时只计 Canvas 提交，不含屏幕呈现。
function runIntroPerformanceWorker() {
  self.onmessage = ({ data }) => {
    const painter = createGlowIntro(data.canvas, data.shape);
    const flight = [], scatter = [];
    let complete = false;
    const draw = painter.draw;
    painter.draw = (ms, out) => {
      const start = performance.now();
      draw(ms, out);
      complete = out >= glowIntroEnd;
      const frames = out >= 0 && !complete ? scatter : ms < painter.flightEnd ? flight : null;
      if (frames) frames.push({ start, cost:performance.now() - start });
    };
    function summarize(frames) {
      if (!frames.length) return '未采到帧';
      const costs = frames.map(f => f.cost).sort((a, b) => a - b);
      const p95 = costs[Math.ceil(costs.length * .95) - 1];
      let gap = 0, drawing = 0;
      for (let i = 1; i < frames.length; i++) {
        const delta = frames[i].start - frames[i-1].start;
        if (delta > gap) {
          gap = delta;
          drawing = frames[i-1].cost;
        }
      }
      const detail = frames.length < 2 ? '' : ' · 最大间隔 ' + gap.toFixed(1) +
        ' ms（绘制 ' + drawing.toFixed(1) + '，等待 ' + (gap - drawing).toFixed(1) + '）';
      return frames.length + ' 帧 · 绘制 P95 ' + p95.toFixed(2) + ' ms' + detail;
    }
    const player = createGlowIntroPlayer(painter, stage => {
      if (stage === 'waiting') self.postMessage(stage);
      if (stage === 'done') self.postMessage(complete ?
        ['飞入  ' + summarize(flight), '散开  ' + summarize(scatter)] : ['未完成绘制，已丢弃本次采样']);
    }, true);
    player.update(data);
  };
}

function showIntroPerformance(scene, shape, theme, autoplay) {
  const app = scene.querySelector('.app'), takes = document.getElementById('takes');
  scene.classList.remove('compare');
  scene.ariaLabel = '独立线程启动预览';
  document.querySelector('h1').textContent = '启动性能 · 正式插件（A 六笔齐绘）';
  for (const node of document.querySelectorAll('#modes, .themes, .frame-setting')) node.hidden = true;
  const replay = document.getElementById('replay'), result = document.createElement('output');
  result.style.whiteSpace = 'pre-line';
  replay.title = '重新采样';
  document.querySelector('footer').replaceChildren(replay, result);
  let worker, url;
  function stop() {
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    worker = url = null;
    takes.replaceChildren();
  }
  function finish(message) {
    stop();
    app.style.opacity = 1;
    result.textContent = message;
  }
  function play() {
    stop();
    if (document.hidden) return finish('请在页面可见时重播');
    app.style.opacity = 0;
    const canvas = document.createElement('canvas');
    takes.append(canvas);
    const { width:w, height:h } = scene.getBoundingClientRect();
    const view = [w, h, devicePixelRatio, glowIntroDiameter(w, h)];
    result.textContent = '正在采样独立线程…';
    try {
      const surface = canvas.transferControlToOffscreen();
      url = glowIntroWorkerURL(runIntroPerformanceWorker);
      const current = worker = new Worker(url, { name:'ComposerGlowIntro' });
      current.onmessage = ({ data }) => {
        if (current !== worker) return;
        if (data === 'waiting') app.style.opacity = 1;
        else finish(data.join('\n'));
      };
      current.onerror = () => { if (current === worker) finish('独立线程绘制失败'); };
      current.postMessage({ canvas:surface, shape, theme, view, release:glowIntroRelease,
        startTime:performance.timeOrigin + performance.now() }, [surface]);
    } catch { finish('无法启动离屏绘制'); }
  }
  replay.onclick = play;
  window.addEventListener('resize', () => {
    if (worker) finish('窗口尺寸已改变，请重播以重新采样');
  });
  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && worker) finish('页面已隐藏，请重播以重新采样');
  });
  if (autoplay) play();
  else result.textContent = '点按重播开始采样';
}
