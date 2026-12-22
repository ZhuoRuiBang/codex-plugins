'use strict';

// 发送动效默认按 0.7 倍速播放。预览指定慢放时使用其绝对倍速，避免重复减速。
function glowSendDurationFactor(previewFactor = 1) {
  return previewFactor === 1 ? 1 / .7 : previewFactor;
}

// 只在绘制端确实漏掉起飞阶段时校准一次。只补时间，保留最新的按钮和气泡位置。
function glowFlightStall(plan, lastPaint, now) {
  if (plan.hybrid || plan.delay!=null || now<=plan.launch || now>=plan.hit) return;
  const at=Math.max(plan.launch,lastPaint ?? plan.launch);
  if (now-at<80 || at>=plan.launch+(plan.hit-plan.launch)*.55) return;
  return {at};
}

// 预绘的小画布与飞行画布使用相同的渐变。渐变缓存只在创建它的上下文内复用。
function createGlowFlare(ctx) {
  const glows=new Map();
  return function flare(px,py,rx,ry,ink,alpha) {
    if (alpha<=0 || rx<=0 || ry<=0) return;
    if (!glows.has(ink)) {
      const gradient=ctx.createRadialGradient(0,0,0,0,0,1);
      gradient.addColorStop(0,ink);
      gradient.addColorStop(1,ink+'00');
      glows.set(ink,gradient);
    }
    ctx.save();
    ctx.translate(px,py); ctx.scale(rx,ry);
    ctx.globalAlpha=Math.min(1,alpha);
    ctx.fillStyle=glows.get(ink);
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  };
}

// 只使用可传递的数据和 Canvas 2D 接口，无需在绘制帧里访问页面或等待消息。
function createGlowPainter(canvas, config) {
  const {factor,burstDuration}=config;
  const ctx=canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建流光画布');
  const clamp=v=>Math.max(0,Math.min(1,v));
  let minX,minY,w,h,clearX,clearY,clearW=0,clearH=0;
  function setView(view) {
    if (minX===view.left && minY===view.top && w===view.w && h===view.h) return false;
    ({left:minX, top:minY, w, h}=view);
    // 首帧已在移交前定好尺寸。仅变换坐标时仍需按旧坐标清除上一帧。
    const resized=canvas.width!==view.pw || canvas.height!==view.ph;
    if (!resized) {
      if (clearW) ctx.clearRect(clearX,clearY,clearW,clearH);
    } else {
      if (canvas.width!==view.pw) canvas.width=view.pw;
      if (canvas.height!==view.ph) canvas.height=view.ph;
    }
    const sx=canvas.width/w, sy=canvas.height/h;
    ctx.setTransform(sx,0,0,sy,-minX*sx,-minY*sy);
    clearW=0;
    return resized;
  }
  // 记录本帧实际绘制范围。门环、星尘和命中火花可能同时出现。
  function mark(left,top,right,bottom) {
    if (clearW) {
      left=Math.min(left,clearX);
      top=Math.min(top,clearY);
      right=Math.max(right,clearX+clearW);
      bottom=Math.max(bottom,clearY+clearH);
    }
    clearX=Math.floor(left);
    clearY=Math.floor(top);
    clearW=Math.ceil(right)-clearX;
    clearH=Math.ceil(bottom)-clearY;
  }
  const draw=createGlowTrailPainter(ctx,config,mark,createGlowFlare(ctx),clamp);
  return function paint(plan,now,sample) {
    const firstStats=sample && !sample.stats.frames && sample.stats;
    const viewStart=firstStats && performance.now();
    const resized=setView(plan.view);
    if (firstStats) firstStats.firstViewCost=performance.now()-viewStart;
    if (sample) sample.resized=resized;
    if (clearW) ctx.clearRect(clearX,clearY,clearW,clearH);
    clearW=0;
    const sinceImpact=(now-plan.hit)/factor;
    if (sinceImpact>=burstDuration) return false;
    return draw(plan,now,sinceImpact);
  };
}

// 一个窗口只启动一个绘制线程。连续发送的每条消息独立计时，共用帧回调。
function runGlowFlightWorker() {
  // 在小画布上绘制一次星空跃，预先初始化图形、渐变和路径。画布不挂到页面上。
  const warmStart=performance.now();
  let warmOk=0;
  try {
    const canvas=new OffscreenCanvas(128,128);
    const palette={first:'#26d7ab',second:'#2687ff',dark:true};
    const draw=createGlowPainter(canvas,{palette,factor:1,burstDuration:253});
    draw({x:64,cy:112,buttonRadius:16,launch:0,hit:525,endX:64,endY:16,
      view:{left:0,top:0,w:128,h:128,pw:128,ph:128}},225);
    canvas.transferToImageBitmap().close();
    warmOk=1;
  } catch { /* 预热失败时仍允许真实画布尝试独立绘制。 */ }
  const warmEnd=performance.now();
  const jobs=new Map();
  // 只保留首发计时，画布自然结束后仍能在收到 stop 时汇总。逐帧不跨线程发消息。
  const samples=new Map();
  const fallbackDelay=24, minAfterFill=8;
  let workerJob=0, pendingTick;
  function cancelTick() {
    if (!pendingTick) return;
    cancelAnimationFrame(pendingTick.frame);
    clearTimeout(pendingTick.timer);
    pendingTick=null;
  }
  function requestFrame(tick) {
    tick.requested=performance.now();
    tick.frame=requestAnimationFrame(stamp=>{
      if (pendingTick!==tick) return;
      const entered=performance.now();
      // 即使刚补过帧，也记录原回调实际迟到了多久。
      for (const [id,sample] of samples) {
        if (!jobs.get(id)?.active) continue;
        const wait=entered-Math.max(tick.requested,sample.received);
        sample.stats.rafCallbacks++;
        sample.stats.rafWaitMax=Math.max(sample.stats.rafWaitMax,wait);
      }
      // 刚画完就收到回调时，保留下一次补帧的期限，避免连画两次。
      if (tick.lastFill!=null && entered-tick.lastFill<minAfterFill) return requestFrame(tick);
      clearTimeout(tick.timer);
      pendingTick=null;
      if (render(tick,entered,stamp)) schedule();
    });
  }
  function armTimer(tick) {
    tick.armed=performance.now();
    tick.timer=setTimeout(()=>{
      if (pendingTick!==tick) return;
      // 保留正在等待的帧请求。长时间没有回调时，按真实经过的时间继续画。
      tick.lastFill=performance.now();
      if (render(tick,tick.lastFill)) armTimer(tick);
      else cancelTick();
    },fallbackDelay);
  }
  function schedule() {
    const tick=pendingTick={};
    requestFrame(tick);
    armTimer(tick);
  }
  function render(tick,entered,stamp) {
    const now=performance.timeOrigin+entered, byTimer=stamp==null;
    let more=false;
    for (const [id,job] of jobs) {
      if (!job.active) continue;
      const sample=samples.size && samples.get(id);
      const stats=sample && sample.stats;
      const wall=stats && !stats.frames ? Date.now()-sample.wall : 0;
      const start=stats && performance.now();
      const time=now-job.epoch;
      const stall=glowFlightStall(job.plan,job.lastPaint,time);
      if (stall) {
        // 仅在漏帧时请页面确认。收到统一的命中时间前保留上一帧，不单独回拨画布。
        job.active=false;
        job.waiting=true;
        self.postMessage({id,stall});
        continue;
      }
      job.lastPaint=time;
      job.active=job.draw(job.plan,time,sample);
      if (stats) {
        const end=performance.now(), cost=end-start;
        const t=now-job.epoch-sample.sent;
        if (!stats.frames) {
          stats.first=t;
          stats.firstWall=wall;
          stats.firstCost=cost;
          stats.firstActive=+job.active;
          stats.fired=1;
          stats.firstHit=job.plan.hit-sample.sent;
          stats.firstExpiry=stats.firstHit+sample.burst;
        } else if (t-stats.last>stats.maxGap) {
          stats.maxGap=t-stats.last;
          stats.maxGapAt=t;
          stats.maxGapDraw=sample.lastCost;
          stats.maxGapByTimer=+byTimer;
        }
        stats.frames++;
        if (byTimer) {
          // 动画可能先于原生回调结束，单独保留补画时已观察到的等待下限。
          const pending=entered-Math.max(tick.requested,sample.received);
          stats.rafPendingMax=Math.max(stats.rafPendingMax,pending);
          if (job.active) stats.timerFrames++;
        }
        sample.draws.push(t);
        const hit=job.plan.hit-sample.sent;
        if (t>=job.plan.launch-sample.sent && t<hit) stats.flightFrames++;
        // 只计实际绘制碎光的帧，不含结束时清空画布的那一帧。
        if (job.active && t>=hit) {
          if (byTimer) stats.burstTimerFrames++;
          stats.burstFirst ??= t;
          stats.burstCostMax=Math.max(stats.burstCostMax ?? 0,cost);
          // 只拆分同一个最长帧间隔。首次命中到首帧的等待由 burstFirst 单独记录。
          if (sample.burstStart!=null && start-sample.burstStart>(stats.burstGap ?? 0)) {
            stats.burstGap=start-sample.burstStart;
            stats.burstGapAt=t+(start-entered);
            stats.burstGapDraw=sample.burstEnd-sample.burstStart;
            stats.burstGapWait=start-sample.burstEnd;
            stats.burstGapResize=sample.burstResized;
            stats.burstGapQueue=tick.armed-sample.burstEnd;
            stats.burstGapScheduled=entered-tick.armed;
            stats.burstGapByTimer=+byTimer;
            stats.burstGapStamp=!byTimer && sample.stamp!=null ? stamp-sample.stamp : undefined;
            stats.burstGapBeforeDraw=start-entered;
          }
          sample.burstStart=start;
          sample.burstEnd=end;
          sample.burstResized=+sample.resized;
          stats.burstLast=t;
          stats.burstFrames=(stats.burstFrames ?? 0)+1;
        } else sample.burstStart=null;
        sample.stamp=stamp;
        sample.lastCost=cost;
        stats.last=t;
      }
      if (!job.started) {
        job.started=true;
        // 把首帧结果随原有确认一起送回，切到后台销毁线程时仍可判断有没有提前结束。
        self.postMessage(stats ? {id,ack:stats} : id);
      }
      if (job.active) more=true;
      else jobs.delete(id);
    }
    return more;
  }
  self.onmessage=({data:{id,canvas,config,epoch,plan,timing,trackingWindow,art,key,motion}})=>{
    if (art) {
      try {
        const sprites=makeGlowSprites(art);
        self.postMessage({key,sprites},sprites.map(s=>s.bitmap));
      } catch { self.postMessage({key,sprites:[]}); }
      return;
    }
    if (motion) {
      let frames;
      try { frames=glowSpriteFrames(plan); } catch { /* 使用完整画布。 */ }
      self.postMessage({motion,frames});
      return;
    }
    if (!plan) {
      const sample=samples.get(id);
      if (sample) {
        const {stats}=sample;
        stats.reason=jobs.has(id) ? 'stopped' : 'expired';
        // 只在结束时对齐两个线程的时间。统计飞行中页面跟踪中断期间的绘制，不把绘制当成上屏。
        if (trackingWindow) {
          const {from,to}=trackingWindow;
          let last=from, gap=0, count=0;
          for (const t of sample.draws) {
            if (t<=from || t>=to) continue;
            gap=Math.max(gap,t-last);
            last=t;
            count++;
          }
          stats.drawsDuringGap=count;
          stats.drawGapInWindow=Math.max(gap,to-last);
        }
        samples.delete(id);
        self.postMessage({id,stats});
      }
      jobs.delete(id);
      if (pendingTick && ![...jobs.values()].some(job=>job.active)) cancelTick();
      return;
    }
    if (canvas) {
      const received=timing && performance.now(), wallNow=timing && Date.now();
      workerJob++;
      const before=timing && performance.now();
      const draw=createGlowPainter(canvas,config);
      if (timing) {
        const painterCost=performance.now()-before;
        const {sent,wall}=timing;
        samples.set(id,{sent,wall,received,draws:[],burst:config.burstDuration*config.factor,stats:{
          received:performance.timeOrigin+received-epoch-sent,receivedWall:wallNow-wall,
          workerJob,warmOk,warmCost:warmEnd-warmStart,warmLead:epoch+sent-performance.timeOrigin-warmEnd,
          painterCost,frames:0,flightFrames:0,maxGap:0,
          timerFrames:0,burstTimerFrames:0,rafCallbacks:0,rafWaitMax:0,rafPendingMax:0}});
      }
      jobs.set(id,{draw,epoch});
    }
    const job=jobs.get(id);
    if (!job) return;
    if (job.waiting && plan.delay==null) return;
    job.waiting=false;
    job.plan=plan;
    job.active=true;
    if (!pendingTick) schedule();
  };
}

// 窗口可见且允许动效时复用线程。空闲时不请求帧，每条消息结束就释放它的画布。
function createGlowFlightPool(allowed, report) {
  let worker, url, serial=0;
  const jobs=new Map();
  const probes=new Map();
  const sprites=createGlowSpriteCache();
  function finishProbe(id,stats) {
    const probe=probes.get(id);
    if (!probe) return;
    probes.delete(id);
    // 对齐碎光最长的两帧之间页面跟踪回调的次数，不传逐帧记录。
    if (stats.burstGap) {
      const to=stats.burstGapAt, from=to-stats.burstGap;
      stats.mainDuringBurstGap=probe.ticks.filter(t=>t>from && t<to).length;
    }
    probe.report({...probe.stats,...stats});
  }
  function dispose(reason='disposed') {
    worker?.terminate();
    worker=null;
    if (url) URL.revokeObjectURL(url);
    url=null;
    for (const id of probes.keys()) finishProbe(id,{reason});
    sprites.clear();
  }
  function release(id) {
    clearTimeout(jobs.get(id)?.timer);
    jobs.delete(id);
  }
  function fail(reason='error') {
    allowed=false;
    for (const [id,job] of jobs) {
      release(id);
      job.fallback();
    }
    dispose(reason);
  }
  function warm() {
    if (!allowed || worker || typeof Worker!=='function' || typeof OffscreenCanvas!=='function' ||
        !HTMLCanvasElement.prototype.transferControlToOffscreen) return;
    try {
      // 本地脚本和聊天窗口都用同一份函数，无需额外请求或改变页面策略。
      const code=["'use strict';",glowFlightStall,createGlowFlare,
        createGlowTrailBrush,glowPortalRoute,makeGlowSprites,glowSpriteFrames,
        createGlowTrailPainter,createGlowPainter,
        '('+runGlowFlightWorker+')();'].join('\n');
      url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      const thread=worker=new Worker(url,{name:'ComposerGlowFlight'});
      thread.onmessage=({data})=>{
        if (thread!==worker) return;
        if (data.sprites || data.motion) return sprites.receive(data);
        if (data.stats) return finishProbe(data.id,data.stats);
        if (data.stall) return jobs.get(data.id)?.postpone(data.stall);
        const id=data.id ?? data, probe=probes.get(id);
        if (probe) Object.assign(probe.stats,data.ack,{ack:performance.now()-probe.sent});
        const job=jobs.get(id);
        if (!job) return;
        clearTimeout(job.timer);
        report?.(job.plan.hybrid ? 'hybrid' : 'worker');
      };
      thread.onerror=thread.onmessageerror=event=>{
        if (thread!==worker) return;
        event.preventDefault();
        fail();
      };
    } catch { fail(); }
  }
  function start(element,config,plan,fallback,probe,postpone) {
    warm();
    if (!worker) {
      if (probe) probe.report({reason:'local',wait:performance.now()-probe.start});
      return fallback(false);
    }
    const id=++serial;
    try {
      // 必须先移交控制权。移交后的 DOM 画布不能再获取 2D 上下文。
      const transferStart=probe && performance.now();
      const canvas=element.transferControlToOffscreen();
      const message={id,canvas,config,plan,epoch:performance.timeOrigin};
      if (probe) {
        const sent=probe.sent=performance.now();
        probe.stats.transferCost=sent-transferStart;
        probe.ticks=[];
        message.timing={sent,wall:Date.now()};
        Object.assign(probe.stats,{wait:sent-probe.start,launch:plan.launch-sent,hit:plan.hit-sent,
          expires:plan.hit-sent+config.burstDuration*config.factor,mainFrames:0,mainGap:0,retargets:0});
        probes.set(id,probe);
      }
      const postStart=probe && performance.now();
      worker.postMessage(message,[canvas]);
      if (probe) probe.stats.postCost=performance.now()-postStart;
    } catch {
      if (probe && !probes.has(id)) probe.report({reason:'error',wait:performance.now()-probe.start});
      fail();
      return fallback();
    }
    jobs.set(id,{plan,fallback,postpone,timer:setTimeout(()=>fail('timeout'),1000)});
    return {
      update(next) { worker.postMessage({id,plan:next}); },
      stop() {
        if (!jobs.has(id)) return;
        if (probe) {
          probe.stats.stop=performance.now()-probe.sent;
          probe.stats.finalHit=plan.hit-probe.sent;
        }
        worker.postMessage(probe ? {id,trackingWindow:probe.trackingWindow} : {id});
        release(id);
      }
    };
  }
  return {
    warm(palette) { warm(); sprites.preload(worker,palette); },
    prepare(config,plan,begin) { return sprites.prepare(worker,config,plan,begin); },
    start, dispose, report
  };
}

// 画布和位图共用气泡的坐标系。滚动由浏览器同步，换行、布局变化和节点替换由实测位置校正。
function createGlowFlightLayer() {
  const layer=document.createElement('div');
  layer.className='cg-flight';
  layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{position:'fixed',inset:'0',pointerEvents:'none',zIndex:'2147483645'});
  let target,source,scroll,range,base;
  function scrollParent(bubble) {
    if (typeof ScrollTimeline!=='function') return;
    // 从父级开始，气泡正文自己的滚动不移动落点。
    for (let el=bubble.parentElement;el;el=el.parentElement) {
      if (el.scrollHeight<=el.clientHeight) continue;
      if (el===document.scrollingElement || /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)) return el;
    }
  }
  function syncScroll(top) {
    // 反向列表的 scrollTop 可能为负，直接按气泡实测位置跟随。
    const next=top<0 ? 0 : source.scrollHeight-source.clientHeight;
    if (range===next) return;
    range=next;
    base=top;
    if (range<=0) {
      scroll?.cancel();
      scroll=null;
      return;
    }
    const keys={translate:['0 '+base+'px','0 '+(base-range)+'px']};
    try {
      if (scroll) scroll.effect.setKeyframes(keys);
      else scroll=layer.animate(keys,{timeline:new ScrollTimeline({source,axis:'y'}),fill:'both'});
    } catch {
      scroll?.cancel();
      scroll=source=null;
    }
  }
  function follow(bubble,dx,dy) {
    if (bubble!==target) {
      scroll?.cancel();
      scroll=null;
      target=bubble;
      source=scrollParent(bubble);
      range=0;
    }
    if (source) {
      const top=source.scrollTop;
      syncScroll(top);
      // 浏览器已平移 base - top，只补布局变化。长对话首帧也从零位移开始。
      if (scroll) dy+=top-base;
    }
    layer.style.transform='translate('+dx+'px,'+dy+'px)';
  }
  function stop() {
    scroll?.cancel();
    layer.remove();
  }
  return {layer,follow,stop};
}

// 主线程负责测量按钮和气泡。发射时一次给出完整轨迹和命中时间，不用每帧催促 Worker。
function createGlowFlight(source,count,palette,previewFactor,pool,probe) {
  const factor=glowSendDurationFactor(previewFactor);
  const originY=rect=>rect.top+rect.height/2;
  // 保持预览的 525ms 飞行和 253ms 碎光时长，慢放与气泡绕边使用同一倍率。
  const flight=525*.7*factor, settle=340;
  const config={palette,burstDuration:253*.7,factor};
  const plan={x:source.left+source.width/2,cy:originY(source),
    buttonRadius:Math.min(source.width,source.height)/2};
  const stage=createGlowFlightLayer();
  let canvas,job,draw,drawFrame,frame,timeout,reveal,rebound,pass,getBubble,arrive,done;
  let stopped=false,delivered=false,lastPaint,projectile,cancelPreparation;
  function releaseProjectile() {
    projectile?.stop();
    projectile=null;
    plan.hybrid=false;
  }
  function releaseCanvas() {
    cancelPreparation?.();
    releaseProjectile();
    cancelAnimationFrame(drawFrame);
    job?.stop();
    job=draw=null;
    stage.stop();
    canvas=null;
  }
  function stop() {
    if (stopped) return;
    stopped=true;
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    reveal?.cancel();
    rebound?.cancel();
    // 正常命中后绕边会比画布持续更久，由它自己收尾。
    if (!delivered) pass?.stop();
    releaseCanvas();
    done?.();
  }
  // 门环、星尘和碎光都在气泡底边以下。滚动超出边界时才扩张，
  // 高分屏仍限制在 140 万像素内。
  function fit() {
    const {x,cy,endX,endY,view}=plan;
    let left=Math.floor(Math.min(x,endX)-96), right=Math.ceil(Math.max(x,endX)+68);
    let top=Math.floor(endY-2), bottom=Math.ceil(cy+68);
    if (view) {
      if (left>=view.left && right<=view.left+view.w && top>=view.top && bottom<=view.top+view.h) return;
      left=left<view.left ? left-32 : view.left;
      right=right>view.left+view.w ? right+32 : view.left+view.w;
      top=top<view.top ? top-64 : view.top;
      bottom=bottom>view.top+view.h ? bottom+32 : view.top+view.h;
    }
    const w=right-left, h=bottom-top;
    const scale=Math.min(2,Math.max(1,devicePixelRatio || 1),Math.sqrt(1400000/(w*h)),4096/Math.max(w,h));
    plan.view={ left,top,w,h,pw:Math.ceil(w*scale),ph:Math.ceil(h*scale) };
    Object.assign(canvas.style,{width:w+'px',height:h+'px',transform:'translate('+left+'px,'+top+'px)'});
  }
  function postpone(stall) {
    if (!stall || stopped || !canvas || plan.delay!=null) return;
    const now=performance.now();
    // 已到命中点时也要答复线程，按原进度画碎光，避免回弹后再次发射。
    plan.delay=0;
    if (!delivered && now<plan.hit) {
      plan.delay=Math.min(360,now-stall.at-24);
      plan.launch+=plan.delay;
      plan.hit+=plan.delay;
      if (rebound) rebound.startTime=plan.hit;
      pass?.schedule(plan.hit);
      if (probe && job) probe.stats.passRetimed=now-probe.sent;
    }
    job?.update(plan);
  }
  function drawLocal() {
    drawFrame=0;
    if (!draw) return;
    const now=performance.now();
    postpone(glowFlightStall(plan,lastPaint,now));
    lastPaint=now;
    if (draw(plan,now)) drawFrame=requestAnimationFrame(drawLocal);
  }
  function fallback(transferred=true) {
    if (stopped || !canvas) return;
    job=null;
    releaseProjectile();
    // 兼容模式直接使用原画布。仅在线程接管后出错时替换画布，沿用发送进度。
    if (transferred) {
      const replacement=canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas=replacement;
    }
    try { draw=createGlowPainter(canvas,config); }
    catch { stop(); return; }
    pool.report?.('local');
    drawLocal();
  }
  function present() {
    if (!canvas) {
      const before=probe && performance.now();
      canvas=document.createElement('canvas');
      canvas.className='cg-flight';
      canvas.setAttribute('aria-hidden','true');
      Object.assign(canvas.style,{position:'absolute',left:'0',top:'0',pointerEvents:'none',
        zIndex:'2147483645',maxWidth:'none',maxHeight:'none',contain:'strict'});
      fit();
      canvas.width=plan.view.pw;
      canvas.height=plan.view.ph;
      stage.layer.append(canvas);
      if (!stage.layer.isConnected) document.body.append(stage.layer);
      if (probe) probe.stats.canvasCost=performance.now()-before;
      job=pool.start(canvas,config,plan,fallback,probe,postpone);
    } else {
      fit();
      if (job) job.update(plan);
      else if (draw && !drawFrame) drawLocal();
    }
  }
  function moveOrigin(origin,dx=0,dy=0) {
    const x=origin.left+origin.width/2-dx, cy=originY(origin)-dy;
    if (Math.abs(x-plan.x)<.25 && Math.abs(cy-plan.cy)<.25) return false;
    plan.x=x;
    plan.cy=cy;
    plan.buttonRadius=Math.min(origin.width,origin.height)/2;
    return true;
  }
  function animateBubble(bubble,now,animateEntry) {
    const transformOrigin='50% 100%';
    if (animateEntry) {
      const duration=(plan.hit-now)*.62;
      reveal=bubble.animate([
        {opacity:.45,transform:'scale(.965)',transformOrigin},
        {opacity:1,transform:'scale(1)',transformOrigin}
      ],{duration,easing:'ease-out',fill:'both'});
      reveal.startTime=now;
    }
    // 单独排好命中回弹。滚动时保留原进度，避免气泡重新变暗。
    rebound=bubble.animate([
      {transform:'scaleY(1)',transformOrigin,easing:'cubic-bezier(.24,.5,.32,1)'},
      {transform:'scaleY(1.025)',transformOrigin,offset:114/settle,easing:'ease-in-out'},
      {transform:'scaleY(1)',transformOrigin}
    ],{duration:settle*factor});
    rebound.startTime=plan.hit;
  }
  function retarget(sample,now) {
    const {rect,target,originAt}=sample;
    const dx=rect.left+rect.width/2-plan.endX, dy=rect.bottom-plan.endY;
    const origin=now<plan.hit && (originAt(sample.time) || source);
    if (origin && rect.bottom>=originY(origin)) return stop();
    stage.follow(target,dx,dy);
    if (!origin || !moveOrigin(origin,dx,dy)) return;
    if (probe && job) probe.stats.retargets++;
    if (projectile) {
      try { projectile.retarget(); }
      catch { releaseProjectile(); pool.report?.('worker'); }
    }
    return true;
  }
  function inView(rect) {
    if (!rect || rect.right<=0 || rect.left>=innerWidth) return false;
    return rect.bottom>0 && rect.bottom<=innerHeight;
  }
  function track(frameTime) {
    if (stopped || document.hidden) {
      if (probe && job) probe.stats.end='hidden';
      return stop();
    }
    const readStart=probe && job ? performance.now() : 0;
    const sample=getBubble(frameTime), live=sample?.rect;
    const readCost=probe && job ? performance.now()-readStart : 0;
    // 命中后的碎光仍要跟随气泡，沿用飞行阶段的短暂重接期限。
    if (sample===null) {
      frame=requestAnimationFrame(track);
      return;
    }
    if (!inView(live)) {
      if (probe && job) probe.stats.end='lostTarget';
      if (delivered) pass?.stop();
      return stop();
    }
    if (rebound && rebound.effect.target!==sample.target) {
      if (reveal) reveal.effect.target=sample.target;
      rebound.effect.target=sample.target;
      pass?.attach(sample.target);
    }
    // 页面线程刚恢复时，帧时间戳可能早于 Worker 已经画出的命中帧。
    const now=performance.now();
    if (draw) postpone(glowFlightStall(plan,lastPaint,now));
    if (probe && job) {
      const {stats,sent}=probe, previous=probe.last ?? sent;
      stats.mainFrames++;
      probe.ticks.push(now-sent);
      if (now-previous>stats.mainGap) {
        stats.mainGap=now-previous;
        stats.mainGapAt=now-sent;
      }
      stats.maxBubbleRead=Math.max(stats.maxBubbleRead ?? 0,readCost);
      // 去掉起飞前的等待和命中后的碎光，两端都以发送绘制任务为零点。
      const from=Math.max(previous,plan.launch)-sent, to=Math.min(now,plan.hit)-sent;
      if (to-from>(stats.trackingGap ?? 0)) {
        stats.trackingGap=to-from;
        stats.trackingFrom=from;
        probe.trackingWindow={from,to};
      }
      probe.last=now;
    }
    if (retarget(sample,now)) present();
    if (stopped) return;
    const elapsed=now-plan.hit;
    if (elapsed>=0 && !delivered) {
      delivered=true;
      if (probe && job) {
        probe.stats.impact=now-probe.sent;
        if (pass?.startTime!=null) probe.stats.passScheduled=pass.startTime-probe.sent;
      }
      arrive();
    }
    if (elapsed>=config.burstDuration*factor) {
      if (probe && job) probe.stats.end='complete';
      releaseCanvas();
      if (!rebound || rebound.playState==='finished' || elapsed>=settle*factor) return stop();
      rebound.onfinish=rebound.oncancel=stop;
      return;
    }
    frame=requestAnimationFrame(track);
  }
  function fire(origin,follow,preparePass,onImpact,onDone,onReady) {
    getBubble=follow;
    arrive=onImpact;
    done=onDone;
    const {rect:card,animateEntry=true}=getBubble();
    // 气泡布局或宿主任务可能已经用掉整帧。不要把提交前的等待算进飞行进度。
    const now=performance.now();
    moveOrigin(origin);
    const endX=card.left+card.width/2, endY=card.bottom;
    if (stopped || plan.cy<=endY) {
      if (probe) probe.report({reason:'noRoute',wait:now-probe.start});
      if (stopped) { preparePass(now); arrive(); done(); return; }
      frame=requestAnimationFrame(time=>{
        if (getBubble(time)) preparePass(time);
        arrive();
        stop();
      });
      return;
    }
    // 碎光随字数和气泡宽度扩大，最大半径为 54px。
    const extra=Math.max(0,count-1);
    const span=Math.min(54,34+79*extra/(extra+20),24+card.width*.4);
    Object.assign(plan,{endX,endY,span});
    // 准备好绘制资源后再对齐时间，避免首帧直接跳到落点。
    function begin(mount) {
      if (stopped || document.hidden) return stop();
      // 准备关键帧期间，临时气泡可能已被正式消息替换。沿用跟踪阶段的重接期限。
      const sample=getBubble(performance.now());
      if (sample===null) {
        frame=requestAnimationFrame(()=>begin(mount));
        return;
      }
      const live=sample?.rect;
      if (!inView(live)) return stop();
      const start=performance.now();
      plan.launch=start;
      plan.hit=plan.launch+flight;
      pass=preparePass(plan.hit);
      const ready=performance.now();
      if (ready-start>16) {
        plan.launch+=ready-start;
        plan.hit=plan.launch+flight;
        pass?.schedule(plan.hit);
      }
      if (probe && pass?.startTime!=null) probe.stats.passLead=plan.hit-ready;
      if (!stage.layer.isConnected) document.body.append(stage.layer);
      if (mount) projectile=mount(stage.layer);
      plan.hybrid=!!projectile;
      animateBubble(sample.target,ready,sample.animateEntry ?? animateEntry);
      retarget(sample,ready);
      if (stopped) return;
      // 兼容模式先取得本帧的新起点，再绘制。
      frame=requestAnimationFrame(track);
      present();
      if (stopped) return;
      onReady?.();
      timeout=setTimeout(()=>{
        if (probe && job) probe.stats.end='deadline';
        stop();
      },plan.hit-ready+(Math.max(settle,config.burstDuration)+1400)*factor);
    }
    cancelPreparation=pool.prepare(config,plan,mount=>{
      // 将异步收到的主体留到浏览器准备呈现的当帧再起计时。
      if (mount) frame=requestAnimationFrame(()=>begin(mount));
      else begin();
    });
  }
  return { fire, stop };
}
