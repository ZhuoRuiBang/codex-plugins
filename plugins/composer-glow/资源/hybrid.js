'use strict';

// 每种配色只预绘一组小图。线程繁忙或连续发送时，页面也能直接生成同样的图层。
function makeGlowSprites(palette,local=false) {
  function sprite(w,h,anchor,paint) {
    const canvas=local ? document.createElement('canvas') : new OffscreenCanvas(w*2,h*2);
    if (local) { canvas.width=w*2; canvas.height=h*2; }
    const ctx=canvas.getContext('2d');
    ctx.setTransform(2,0,0,2,anchor*2,h);
    paint(ctx);
    return local ? {anchor,node:canvas} : {anchor,bitmap:canvas.transferToImageBitmap()};
  }
  if (palette.sendEffect==='portal') return makeGlowPortalSprites(palette,sprite);
  if (palette.sendEffect==='beam') return makeGlowBeamSprites(palette,sprite);
  // 聚气末尾的星芒逐渐融入尾焰。交替显示两个相位，电弧和速度线随弹身一起收窄。
  const flames=[0,2.6].map(phase=>sprite(208,128,176,ctx=>{
    ctx.translate(-18,0);
    createGlowEnergyBrush(ctx,palette,createGlowFlare(ctx))(18,160,1,0,phase/.034,1,160);
  }));
  const core=sprite(100,100,50,ctx=>{
    createGlowEnergyBrush(ctx,palette,createGlowFlare(ctx))(16,0,0,0,0);
  });
  return [...flames,core];
}

// 起飞前一次提交从按钮到气泡的位移、旋转、缩放和透明度。命中是精确的采样点。
function glowSpriteFrames(plan,config) {
  const {beam,q,factor,palette}=config;
  const layers=[];
  const clamp=v=>Math.max(0,Math.min(1,v));
  function frame(layer,offset,hx,hy,angle,sx,sy,opacity,spin) {
    (layers[layer] ??= []).push({offset,x:hx,y:hy,angle,sx:Math.max(.001,sx),sy,opacity:clamp(opacity),spin});
  }
  const {x,cy,endX,endY,buttonRadius}=plan;
  const origin={x,cy,endX,endY,buttonRadius};
  if (beam) return {layers,split:glowBeamFrames(plan,config,frame),origin};
  if (palette.sendEffect==='portal') {
    const split=glowPortalFrames(plan,frame);
    for (const frames of layers) {
      if (frames[0].offset>0) frames.unshift({...frames[0],offset:0,opacity:0});
      if (frames.at(-1).offset<1) frames.push({...frames.at(-1),offset:1,opacity:0});
    }
    return {layers,split,origin};
  }
  const flight=(plan.hit-plan.launch)/factor, tail=108+40*q;
  const split=flight/(flight+tail);
  for (let i=0;i<=32;i++) {
    const u=Math.min(1,i/24), fade=Math.max(0,(i-24)/8);
    const offset=split*u+(1-split)*fade;
    const {tipX,tipY,angle,vx,vy,r,lift,reach,width}=glowEnergyPose(plan,u,q);
    const collapse=fade*fade*(3-2*fade);
    const sx=reach/160*(1-fade), sy=r/18*width*(1-.36*collapse);
    const alpha=lift*(1-collapse), mix=.5-.5*Math.cos(u*flight*.034);
    frame(0,offset,tipX,tipY,angle,sx,sy,alpha*(1-mix*mix));
    frame(1,offset,tipX,tipY,angle,sx,sy,alpha*mix);
    frame(2,offset,tipX-vx*r,tipY-vy*r,angle,r/16,r/16*width,(1-lift)*(1-collapse));
  }
  return {layers,split,origin};
}

// 保存数值轨迹。换轨时按浏览器当前时间取样，无需读回图层样式或解析 transform。
function glowSpriteKey({offset,x,y,angle,sx,sy,opacity,spin}) {
  const transform='translate3d('+x+'px,'+y+'px,0) rotate('+angle+'rad) scale('+sx+','+sy+')'+
    (spin==null ? '' : ' rotate('+spin+'rad)');
  return {offset,transform,opacity};
}

function glowSpriteSampler(keys) {
  let i=1;
  return offset=>{
    while (i<keys.length-1 && keys[i].offset<offset) i++;
    const a=keys[i-1], b=keys[i];
    const u=Math.max(0,Math.min(1,(offset-a.offset)/(b.offset-a.offset)));
    const mix=(x,y)=>x+(y-x)*u;
    return {offset,x:mix(a.x,b.x),y:mix(a.y,b.y),angle:mix(a.angle,b.angle),
      sx:mix(a.sx,b.sx),sy:mix(a.sy,b.sy),opacity:mix(a.opacity,b.opacity),
      spin:a.spin==null ? undefined : mix(a.spin,b.spin)};
  };
}

// 起点沿用上次实际提交的轨迹，终点落在新气泡。两端的混合权重变化率均为零，
// 换轨时保留原来的前进方向和速度，命中时接回新的余焰，不累积旧轨迹。
function continueGlowSprites(previous,next,from,hit,orientation,aim,rebase) {
  const matrix=value=>value && value!=='none' ? new DOMMatrix(value) : new DOMMatrix();
  const inverse=(aim!==orientation || rebase) && matrix(aim).inverse();
  const relative=inverse && inverse.multiply(matrix(orientation));
  const turn=relative && Math.atan2(relative.b,relative.a);
  const flip=relative && relative.a*relative.d-relative.b*relative.c<0;
  return next.map((keys,i)=>{
    const before=glowSpriteSampler(previous[i]), after=glowSpriteSampler(keys);
    // 保留穿门等精确时刻。即将命中时，即使原采样点已经用尽也能从当前位置接出。
    const offsets=new Set([from,hit]);
    for (let j=1;j<4;j++) offsets.add(from+(hit-from)*j/4);
    for (const key of keys) if (key.offset>from) offsets.add(key.offset);
    const path=[];
    for (const offset of [...offsets].sort((a,b)=>a-b)) {
      const pose=after(offset);
      if (offset<hit) {
        const old=before(offset);
        if (relative) {
          // 整层换向或镜像后，旧位置先投影到新局部坐标，保持屏幕上的位置不变。
          const {x,y,angle}=old, {a,b,c,d,e,f}=relative;
          // 旧滚动层的位移随航程增长。把它沿屏幕 Y 轴投到新坐标后再平滑换轨。
          const shift=rebase*offset/hit;
          old.x=a*x+c*y+e+inverse.c*shift;
          old.y=b*x+d*y+f+inverse.d*shift;
          old.angle=turn+(flip ? -angle : angle);
        }
        const u=(offset-from)/(hit-from), weight=u*u*(3-2*u);
        const delta=pose.angle-old.angle;
        pose.angle=old.angle+Math.atan2(Math.sin(delta),Math.cos(delta))*weight;
        for (const key of ['x','y','sx','sy','opacity']) pose[key]=old[key]+(pose[key]-old[key])*weight;
      }
      // 跨过 ±π 时保持短向旋转，避免光头和尾迹突然转一整圈。
      if (path.length) pose.angle+=Math.round((path.at(-1).angle-pose.angle)/(2*Math.PI))*2*Math.PI;
      path.push(pose);
    }
    return path;
  });
}

// DOM 只接管已完成的位图。动画结束后复用画布，不在发送时读回像素或创建大图集。
function glowSpriteNode({bitmap,anchor,node=document.createElement('canvas')}) {
  if (bitmap) {
    node.width=bitmap.width;
    node.height=bitmap.height;
    node.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
  }
  const mid=node.height/4;
  Object.assign(node.style,{position:'absolute',left:-anchor+'px',top:-mid+'px',
    width:node.width/2+'px',height:mid*2+'px',maxWidth:'none',maxHeight:'none',
    transformOrigin:anchor+'px '+mid+'px',pointerEvents:'none',opacity:'0'});
  return node;
}

function playGlowSprites(nodes,frames,plan,config,layer,delay) {
  // 预绘回包前可能已找到正式气泡，首次挂载就使用最新坐标。
  if (!frames || Object.keys(frames.origin).some(key=>frames.origin[key]!==plan[key]))
    frames=glowSpriteFrames(plan,config);
  const {split}=frames;
  let layers=frames.layers, orientation=layer.style.transform;
  if (!nodes?.length || nodes.length!==layers.length || nodes[0].parentNode) return;
  const clip=document.createElement('div');
  clip.className='cg-flight cg-projectile';
  clip.setAttribute('aria-hidden','true');
  Object.assign(clip.style,{position:'absolute',inset:'0',pointerEvents:'none',
    clipPath:'inset('+(plan.endY-1)+'px 0 -100% 0)',
    zIndex:'2147483644'});
  const tracks=[];
  const duration=(plan.hit-plan.launch)/split;
  let clipTop=plan.endY;
  function trim(top) {
    clipTop=top;
    clip.style.clipPath=top==null ? 'none' : 'inset('+(top-1)+'px 0 -100% 0)';
  }
  // 列表快速往按钮方向移动时，滚动补偿可能超过弹头自身的前进量。
  // 只扣去倒退的部分，剩余航程内线性还原，命中时修正量必为零。
  let correction,bias=0,lastTime,lastY,lastScroll;
  function correct(p,dy) {
    // 只提交剩下这段位移。临近命中时不把修正量反推成很大的起始偏移。
    const transform='translateY('+dy+'px)';
    const keys=[{offset:0,transform},{offset:p,transform},{offset:1,transform:'translateY(0px)'}];
    try {
      if (correction) correction.effect.setKeyframes(keys);
      else {
        correction=clip.animate(keys,{duration:duration*split});
        correction.startTime=tracks[0].startTime+delay;
      }
      bias=dy/(1-p);
      return true;
    } catch {
      correction?.cancel();
      correction=null;
      bias=0;
      return false;
    }
  }
  function followScroll(scroll) {
    const clock=tracks[0], time=clock.currentTime-delay, flight=duration*split;
    if (time<=0 || time>=flight || clock.startTime==null) return;
    const p=time/flight;
    const head=config.beam ? 4 : config.palette.sendEffect==='portal' ? (p<.55 ? 8 : 9) : 0;
    const y=glowSpriteSampler(layers[head])(time/duration).y+scroll*p;
    let screenY=y+bias*(1-p);
    // 气泡已越过弹头时允许转向。长任务过后以合成器已播到的位置为准，避免拉回旧帧。
    if (scroll>lastScroll && time>lastTime && time-lastTime<64 && screenY>lastY) {
      const remaining=(time-lastTime)/(flight-lastTime);
      const limit=lastY+Math.max(0,plan.endY+scroll-lastY)*remaining;
      if (screenY>limit+.25 && correct(p,limit-y)) screenY=limit;
    }
    lastTime=time;
    lastY=screenY;
    lastScroll=scroll;
  }
  function retarget(now,rebase=0) {
    try {
      const next=glowSpriteFrames(plan,config);
      const time=tracks[0].currentTime;
      const from=(time==null ? now-plan.launch : time-delay)/duration;
      const aim=layer.style.transform;
      if (from>0 && from<split) {
        next.layers=continueGlowSprites(layers,next.layers,from,split,orientation,aim,rebase);
        // 新气泡可能已移动到弹头下方。续飞过程中不能被新的裁剪边界截断。
        trim(aim!==orientation || rebase || clipTop==null ? null : Math.min(clipTop,plan.endY));
      } else trim(plan.endY);
      tracks.forEach((track,i)=>track.effect.setKeyframes(next.layers[i].map(glowSpriteKey)));
      // 滚动范围变化时，旧位移已计入续飞轨迹。上一帧的读数也要换到新原点，
      // 否则恰好跨过这帧的快速滚动会漏掉一次修正。
      if (rebase && lastScroll!=null) lastScroll-=rebase;
      if (aim!==orientation) {
        lastScroll=undefined;
        correction?.cancel();
        correction=null;
        bias=0;
      }
      layers=next.layers;
      orientation=aim;
      return true;
    } catch { return false; }
  }
  function stop() {
    correction?.cancel();
    for (const track of tracks) track.cancel();
    clip.remove();
    clip.replaceChildren();
  }
  try {
    clip.append(...nodes);
    layer.append(clip);
    for (const [i,node] of nodes.entries()) {
      tracks.push(node.animate(layers[i].map(glowSpriteKey),{duration,delay,fill:'forwards'}));
    }
  } catch { stop(); return; }
  const clock=tracks[0];
  // ready 可能在耗时的布局任务末尾才执行，此时文档时钟仍指向旧帧。
  // 仅在尚未走出起飞首帧时跳过这段等待，已在合成器上播放的航程不倒回。
  function alignStart(now) {
    const elapsed=clock.currentTime;
    if (elapsed==null || elapsed>delay+24 || now-clock.startTime-elapsed<80) return clock.startTime;
    const start=now-elapsed;
    for (const track of tracks) track.startTime=start;
    return start;
  }
  return {stop,retarget,followScroll,clock,alignStart,land:()=>trim(plan.endY)};
}

function createGlowSpriteCache() {
  const cache=new Map(), pending=new Map();
  let selected,serial=0;
  // 只常驻当前效果。已起飞的图层仍持有自己的素材，不改动它的画布。
  function preload(worker,palette) {
    if (!worker || !palette || !Element.prototype.animate) return;
    const effect=palette.sendEffect;
    const key=[palette.first,palette.second,palette.beam,palette.center,palette.dark].join('|');
    let entry=cache.get(effect);
    if (entry?.key!==key) {
      try { worker.postMessage({art:palette,key}); } catch { return; }
      entry={key,requested:0};
      cache.set(effect,entry);
    }
    if (effect!==selected) {
      // 尚在预绘的素材可能有发送正在等它，等回包后再移出缓存。
      if (cache.get(selected)?.nodes!==undefined) cache.delete(selected);
      selected=effect;
    }
    return entry;
  }
  function receive(data) {
    if (data.sprites) {
      const entry=cache.get(data.effect);
      try {
        if (!entry || data.key!==entry.key) return;
        if (data.effect!==selected) {
          cache.delete(data.effect);
          if (!entry.requested) return;
        }
        entry.nodes=data.sprites.length ? data.sprites.map(glowSpriteNode) : null;
      } catch { entry.nodes=null; }
      finally { for (const {bitmap} of data.sprites) bitmap.close(); }
    } else pending.get(data.motion)?.(data.frames);
  }
  function prepare(worker,config,plan,begin) {
    const entry=preload(worker,config.palette);
    function mount(frames) {
      if (!Element.prototype.animate) return null;
      return (layer,delay)=>{
        try {
          let nodes=entry?.nodes;
          if (!nodes?.length || nodes[0].parentNode) nodes=makeGlowSprites(config.palette,true).map(glowSpriteNode);
          return playGlowSprites(nodes,frames,plan,config,layer,delay);
        } catch { return; }
      };
    }
    if (!entry || entry.nodes===null || entry.nodes?.[0]?.parentNode) return begin(mount());
    entry.requested++;
    const motion=++serial;
    function finish(frames) {
      if (!pending.delete(motion)) return;
      entry.requested--;
      clearTimeout(timer);
      // 预绘和关键帧由同一个 Worker 按顺序返回，首次切换效果也能用上位图。
      begin(mount(frames));
    }
    // 只等待视觉素材，不阻塞消息提交。超过 48ms 时页面直接补齐缺少的素材或轨迹。
    const timer=setTimeout(finish,48);
    pending.set(motion,finish);
    try { worker.postMessage({motion,config,plan}); }
    catch { finish(); }
    return ()=>{
      clearTimeout(timer);
      if (pending.delete(motion)) entry.requested--;
    };
  }
  function clear() {
    selected=null;
    cache.clear();
    for (const finish of pending.values()) finish();
  }
  return {preload,receive,prepare,clear};
}
