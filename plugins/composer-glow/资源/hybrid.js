'use strict';

// 两层门环底色和两颗光点按两倍分辨率预绘。旋转弧光与星尘在实时画布上叠加。
function makeGlowSprites({first,second,dark}) {
  function tile(w,h,paint) {
    const canvas=new OffscreenCanvas(w*2,h*2);
    const ctx=canvas.getContext('2d');
    ctx.setTransform(2,0,0,2,w,h);
    paint(createGlowTrailBrush(ctx,createGlowFlare(ctx)));
    return {anchor:w/2,bitmap:canvas.transferToImageBitmap()};
  }
  const colors=[first,second];
  const rings=colors.map(ink=>tile(96,48,brush=>brush.ring(24,ink,dark,1)));
  const heads=colors.map((ink,i)=>tile(52,52,brush=>brush.glint(0,0,i ? 4.05 : 3.65,ink,1,i ? 24 : 18)));
  return [...rings,...heads];
}

function glowSpriteFrames(plan) {
  const route=glowPortalRoute(plan), layers=[];
  function frame(layer,offset,x,y,angle,scale,opacity) {
    const transform='translate3d('+x+'px,'+y+'px,0) rotate('+angle+'rad) scale('+Math.max(.001,scale)+')';
    (layers[layer] ??= []).push({offset,transform,opacity});
  }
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
      frame(i,ms/route.end,g.x,g.y,g.angle,scale,g.alpha);
    });
    sample(i ? [291,294,317,route.hit,route.hit+80] : [50,60,104,232,244,292],ms=>{
      const {head,alpha}=route.comet(i,ms);
      frame(i+2,ms/route.end,head.x,head.y,0,1,alpha);
    });
  }
  // 显式保持透明，避免浏览器用元素的默认样式补齐首尾帧。
  for (const frames of layers) {
    if (frames[0].offset>0) frames.unshift({...frames[0],offset:0,opacity:0});
    if (frames.at(-1).offset<1) frames.push({...frames.at(-1),offset:1,opacity:0});
  }
  return {layers,split:route.hit/route.end};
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

function playGlowSprites(nodes,{layers,split},plan,layer) {
  if (!nodes?.length || nodes.length!==layers.length || nodes[0].parentNode) return;
  const clip=document.createElement('div');
  clip.className='cg-flight cg-projectile';
  clip.setAttribute('aria-hidden','true');
  Object.assign(clip.style,{position:'absolute',inset:'0',pointerEvents:'none',
    clipPath:'inset('+(plan.endY-1)+'px 0 -100% 0)',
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

  // 两端相对位置变化时，重算门环和光点轨迹。原动画继续播放，进度和命中时间不变。
  function retarget() {
    const next=glowSpriteFrames(plan);
    for (const [i,track] of tracks.entries()) track.effect.setKeyframes(next.layers[i]);
  }
  return {stop,retarget};
}

function createGlowSpriteCache() {
  const pending=new Map();
  let cache,serial=0;
  // 只缓存当前配色的一套位图，旧配色的回包不能覆盖新素材。门环内侧也跟随明暗主题。
  function preload(worker,palette) {
    if (!worker || !palette || !Element.prototype.animate) return;
    const key=[palette.first,palette.second,palette.dark].join('|');
    if (cache?.key===key) return cache;
    try { worker.postMessage({art:palette,key}); } catch { return; }
    cache={key};
    return cache;
  }
  function receive(data) {
    if (data.sprites) {
      try {
        if (cache && data.key===cache.key) cache.nodes=data.sprites.length ? data.sprites.map(glowSpriteNode) : null;
      } catch { cache.nodes=null; }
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
      // 预绘和关键帧由同一个 Worker 按顺序返回，首次切换配色也能用上位图。
      const nodes=entry.nodes;
      begin(frames && nodes?.length ? layer=>playGlowSprites(nodes,frames,plan,layer) : null);
    }
    // 只等待视觉素材，不阻塞消息提交。超时或连续发送时由原画布完整绘制。
    const timer=setTimeout(finish,48);
    pending.set(motion,finish);
    try { worker.postMessage({motion,plan}); }
    catch { finish(); }
    return ()=>{ clearTimeout(timer); pending.delete(motion); };
  }
  function clear() {
    cache=null;
    for (const finish of pending.values()) finish();
  }
  return {preload,receive,prepare,clear};
}
