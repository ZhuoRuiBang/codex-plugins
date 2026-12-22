'use strict';

// Worker 只为选中的效果生成透明小图，按两倍分辨率绘制。
function makeGlowSprites({first,second,beam,center,sendEffect,dark}) {
  function sprite(w,h,anchor,paint) {
    const canvas=new OffscreenCanvas(w*2,h*2);
    const ctx=canvas.getContext('2d');
    ctx.setTransform(2,0,0,2,anchor*2,h);
    paint(ctx);
    return {anchor,bitmap:canvas.transferToImageBitmap()};
  }
  function glow(ctx,r,color) {
    const g=ctx.createRadialGradient(0,0,0,0,0,r);
    g.addColorStop(0,color);
    g.addColorStop(1,color+'00');
    ctx.fillStyle=g;
    ctx.fillRect(-r,-r,2*r,2*r);
  }
  if (sendEffect==='pounce') {
    return [sprite(24,24,12,ctx=>paintGlowPounceStar(ctx,dark))];
  }
  if (sendEffect==='portal') {
    function tile(w,h,paint) {
      return sprite(w,h,w/2,ctx=>paint(createGlowTrailBrush(ctx,createGlowFlare(ctx))));
    }
    const colors=[first,second];
    // 前两层是门环底色，后两层是入门和出门的光点。旋转弧光和星尘在画布上叠加。
    const rings=colors.map(ink=>tile(96,48,brush=>brush.ring(24,ink,dark,1)));
    const heads=colors.map((ink,i)=>tile(52,52,brush=>brush.glint(0,0,i ? 4.05 : 3.65,ink,1,i ? 24 : 18)));
    return [...rings,...heads];
  }
  if (sendEffect==='beam') {
    const tail=sprite(248,60,244,ctx=>{
      function ribbon(half,ink,alpha,bend=0) {
        ctx.globalAlpha=alpha;
        ctx.fillStyle=ink;
        ctx.beginPath();
        for (let i=0;i<=96;i++) {
          const u=1-Math.abs(1-i/48);
          const w=Math.sin(u*Math.PI)*(1.2-.85*u);
          ctx.lineTo(-240*u,w*(bend+(i<48 ? half : -half)));
        }
        ctx.fill();
      }
      ribbon(23,beam,.12);
      ribbon(14.2,second,.67,4);
      ribbon(10,first,.98,-3.2);
      ribbon(4.2,center,1);
    });
    const head=sprite(48,48,24,ctx=>{
      glow(ctx,20,first);
      glow(ctx,10,center);
      ctx.lineJoin='round';
      ctx.strokeStyle=center;
      ctx.lineWidth=2.1;
      ctx.beginPath();ctx.moveTo(-1,-5);ctx.lineTo(5,0);ctx.lineTo(-1,5);ctx.stroke();
    });
    return [tail,head];
  }
  // 两个不同相位的尾焰共用原来的轮廓，亮芯和外焰随飞行交替显现。
  return [0,2.6].map(phase=>sprite(176,88,172,ctx=>{
    glowFlame(ctx,second,160,20.8,phase,.74);
    glowFlame(ctx,second,147.2,20,phase+.5,1);
    glowFlame(ctx,first,129.6,18.2,phase+1.2,1);
    ctx.translate(-1.6,0);
    glowFlame(ctx,center,160*(.52+.08*Math.sin(phase)),11.8,phase+1.8,1);
  }));
}

// Worker 一次算完所有图层的关键帧。命中是精确的采样点，余焰另算。
function glowSpriteFrames(plan,config) {
  const {beam,q,factor,palette}=config;
  const {x,cy,endX,endY}=plan;
  const layers=[];
  const clamp=v=>Math.max(0,Math.min(1,v));
  function frame(layer,offset,hx,hy,angle,sx,sy,opacity) {
    const transform='translate3d('+hx+'px,'+hy+'px,0) rotate('+angle+'rad) scale('+Math.max(.001,sx)+','+sy+')';
    (layers[layer] ??= []).push({offset,transform,opacity:clamp(opacity)});
  }
  if (palette.sendEffect==='pounce') {
    const flight=plan.hit-plan.launch;
    const split=flight/(flight+config.burstDuration*factor);
    for (let k=0;k<=100;k++) {
      const t=k/100, p=glowPounceStar(plan,t);
      frame(0,t,p.x,p.y,p.angle,p.scale,p.scale,p.alpha);
    }
    return {layers,split};
  }
  if (palette.sendEffect==='portal') {
    const route=glowPortalRoute(plan);
    // 各层只采样可见区间，包含穿门、闪光和命中的确切时刻。
    function sample(times,draw) {
      for (let i=1;i<times.length;i++) {
        const a=times[i-1], b=times[i], n=Math.ceil((b-a)/15);
        for (let j=0;j<n;j++) draw(a+(b-a)*j/n);
      }
      draw(times.at(-1));
    }
    for (let i=0;i<2;i++) {
      sample(i ? [176,283,310,452,route.end] : [50,182,244,340,506],ms=>{
        const g=route.gate(i,ms), scale=g.radius/24;
        frame(i,ms/route.end,g.x,g.y,g.angle,scale,scale,g.alpha);
      });
      sample(i ? [291,294,317,route.hit,route.hit+80] : [50,60,104,232,244,292],ms=>{
        const {head,alpha}=route.comet(i,ms);
        frame(i+2,ms/route.end,head.x,head.y,0,1,1,alpha);
      });
    }
    // 显式保持透明，避免浏览器用元素的默认样式补齐首尾帧。
    for (const frames of layers) {
      if (frames[0].offset>0) frames.unshift({...frames[0],offset:0,opacity:0});
      if (frames.at(-1).offset<1) frames.push({...frames.at(-1),offset:1,opacity:0});
    }
    return {layers,split:route.hit/route.end};
  }
  const dx=endX-x, dy=endY-cy;
  const flight=(plan.hit-plan.launch)/factor, tail=beam ? beam.trail : 108+40*q;
  const split=flight/(flight+tail);
  const smooth=v=>{ const u=clamp(v); return u*u*(3-2*u); };
  for (let i=0;i<=32;i++) {
    const u=Math.min(1,i/24), fade=Math.max(0,(i-24)/8);
    const offset=split*u+(1-split)*fade;
    if (beam) {
      const t=u*beam.flight+fade*tail;
      const a=glowBeamPosition(beam,t), b=glowBeamPosition(beam,t-tail);
      const hx=x+glowBeamX(dx,a), hy=cy+dy*a;
      const vx=hx-x-glowBeamX(dx,b), vy=dy*(a-b);
      const angle=Math.atan2(dy*.004,glowBeamX(dx,a+.002)-glowBeamX(dx,a-.002));
      const scale=(3+7*beam.amount)*.12;
      frame(0,offset,hx,hy,a>b ? Math.atan2(vy,vx) : angle,Math.hypot(vx,vy)/240,scale,clamp(t/14)*(1-fade));
      frame(1,offset,hx,hy,angle,scale,scale,1-clamp(fade*tail/Math.min(tail,60)));
    } else {
      const {tipX,tipY,angle,r,lift,reach,width}=glowEnergyPose(plan,u,q);
      const sx=reach/160*(1-fade), sy=r/20*width*(1-.36*smooth(fade));
      const alpha=lift*(1-smooth(fade)), mix=.5-.5*Math.cos(u*flight*.034);
      for (let j=0;j<2;j++) {
        frame(j,offset,tipX,tipY,angle,sx,sy,alpha*(j ? mix : 1-mix*mix));
      }
    }
  }
  return {layers,split};
}

// DOM 只接管已完成的位图。动画结束后复用画布，不在发送时读回像素或创建大图集。
function glowSpriteNode({bitmap,anchor}) {
  const node=document.createElement('canvas');
  node.width=bitmap.width;
  node.height=bitmap.height;
  const mid=node.height/4;
  Object.assign(node.style,{position:'absolute',left:-anchor+'px',top:-mid+'px',
    width:node.width/2+'px',height:mid*2+'px',maxWidth:'none',maxHeight:'none',
    transformOrigin:anchor+'px '+mid+'px',pointerEvents:'none'});
  node.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
  return node;
}

function playGlowSprites(nodes,{layers,split},plan,config,layer) {
  if (!nodes?.length || nodes.length!==layers.length || nodes[0].parentNode) return;
  const clip=document.createElement('div');
  clip.className='cg-flight cg-projectile';
  clip.setAttribute('aria-hidden','true');
  Object.assign(clip.style,{position:'absolute',inset:'0',pointerEvents:'none',
    clipPath:config.palette.sendEffect==='pounce' ? 'none' : 'inset('+(plan.endY-1)+'px 0 -100% 0)',
    zIndex:'2147483644'});
  const tracks=[];
  const duration=(plan.hit-plan.launch)/split;
  function stop() {
    for (const track of tracks) track.cancel();
    clip.remove();
    clip.replaceChildren();
  }
  try {
    clip.append(...nodes);
    layer.append(clip);
    for (const [i,node] of nodes.entries()) {
      const track=node.animate(layers[i],{duration,fill:'both'});
      tracks.push(track);
      track.startTime=plan.launch;
    }
  } catch { stop(); return; }

  // 两端相对位置变化时，重算角度和尾焰长度。原动画继续播放，进度和命中时间不变。
  function retarget() {
    const next=glowSpriteFrames(plan,config);
    for (const [i,track] of tracks.entries()) track.effect.setKeyframes(next.layers[i]);
  }
  return {stop,retarget};
}

function createGlowSpriteCache() {
  const cache=new Map(), pending=new Map();
  let serial=0;
  // 每种效果至多保留一套，旧配色的回包不能覆盖新素材。门环内侧也跟随明暗主题。
  function preload(worker,palette) {
    if (!worker || !palette || !Element.prototype.animate) return;
    const effect=palette.sendEffect;
    const key=[palette.first,palette.second,palette.beam,palette.center,palette.dark].join('|');
    const current=cache.get(effect);
    if (current?.key===key) return current;
    const entry={key};
    try { worker.postMessage({art:palette,key}); } catch { return; }
    cache.set(effect,entry);
    return entry;
  }
  function receive(data) {
    if (data.sprites) {
      const entry=cache.get(data.effect);
      try {
        if (entry && data.key===entry.key) entry.nodes=data.sprites.length ? data.sprites.map(glowSpriteNode) : null;
      } catch { entry.nodes=null; }
      finally { for (const {bitmap} of data.sprites) bitmap.close(); }
    } else pending.get(data.motion)?.(data.frames);
  }
  function prepare(worker,config,plan,begin) {
    const entry=preload(worker,config.palette);
    if (!entry || entry.nodes===null || entry.nodes?.[0]?.parentNode) return begin();
    const motion=++serial;
    function finish(frames) {
      if (!pending.delete(motion)) return;
      clearTimeout(timer);
      // 预绘和关键帧由同一个 Worker 按顺序返回，首次切换效果也能用上位图。
      const nodes=entry.nodes;
      begin(frames && nodes?.length ? layer=>playGlowSprites(nodes,frames,plan,config,layer) : null);
    }
    // 只等待视觉素材，不阻塞消息提交。超时或同款连续发送时由原画布完整绘制。
    const timer=setTimeout(finish,48);
    pending.set(motion,finish);
    try { worker.postMessage({motion,config,plan}); }
    catch { finish(); }
    return ()=>{ clearTimeout(timer); pending.delete(motion); };
  }
  function clear() {
    cache.clear();
    for (const finish of pending.values()) finish();
  }
  return {preload,receive,prepare,clear};
}
