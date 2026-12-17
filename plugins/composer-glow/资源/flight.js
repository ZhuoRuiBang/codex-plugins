'use strict';

// 发送动效默认按 0.7 倍速播放。预览指定慢放时使用其绝对倍速，避免重复减速。
function glowSendDurationFactor(previewFactor = 1) {
  return previewFactor === 1 ? 1 / .7 : previewFactor;
}

// 首次发射才计算固定图形。不同消息只共享方向和比例，各自保留画布、颜色和动画进度。
let glowFlightShapes;
function makeGlowFlightShapes() {
  // 聚气时的星芒，发射时逐渐隐入白芯。
  const spikes=[
    [1,.02],[.77,.31],[1.14,.94],[.35,.85],[.09,1.21],[-.38,.9],[-1.58,1.26],[-.97,.36],
    [-1.83,.07],[-1.23,-.4],[-1.62,-1.28],[-.45,-.92],[-.08,-1.27],[.34,-.89],[1.03,-1.04],[.8,-.31]
  ].map(([dx,dy],i,points)=>{
    const angle=(i-.5)*2*Math.PI/points.length;
    return {dx,dy,vx:Math.cos(angle),vy:Math.sin(angle)};
  });
  // 电弧由绕球的折线向后展开。每个折点都有自己的位移和粗细。
  const arcs=[
    [[.56,.38],[1.18,.63],[1.6,.98],[1.62,1.21],[1.87,1.43],[1.7,1.58],
      [1.22,1.62],[1.01,1.96],[.76,2.03],[.22,1.77]],
    [[.56,.45],[.83,.96],[.76,1.27],[.96,1.58],[.77,1.74],[.31,1.67],
      [.04,1.99],[-.22,1.7],[-.52,1.6],[-.75,1.21]]
  ];
  const bends=arcs[0].map((_,i,points)=>{
    const p=i/(points.length-1);
    return { offset:.57*p, height:1.16+1.18*Math.sin(p*2.3), taper:Math.sin(p*Math.PI) };
  });
  const rays=Array.from({length:10},(_,i)=>{
    const angle=(i+1)*Math.PI/5;
    return { dx:Math.cos(angle),dy:Math.sin(angle),stretch:.42+(i*7%11)*.026 };
  });
  const intake=(length,step)=>Array.from({length},(_,i)=>({
    dx:Math.cos(i*step),dy:Math.sin(i*step),delay:(i*5%13)*.026
  }));
  return { spikes,arcs,bends,rays,inner:intake(8,Math.PI/4),outer:intake(14,2.4) };
}

// 清稿后可以先在按钮上聚气。气泡就位后沿用同一张画布和同一份进度。
function createGlowFlight(source, count, palette, previewFactor=1, intake) {
  const factor=glowSendDurationFactor(previewFactor);
  const canvas=document.createElement('canvas');
  canvas.className='cg-flight';
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d');
  let frame,timeout,reveal,hold,stopped=false, getBubble,arrive,done;
  function releaseCanvas() {
    if (!canvas.isConnected) return;
    canvas.width=canvas.height=1;
    canvas.remove();
  }
  function stop() {
    if (stopped) return;
    stopped=true;
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    intake?.dispose();
    hold?.cancel();
    reveal?.cancel();
    releaseCanvas();
    done?.();
  }
  const clamp=v=>Math.max(0,Math.min(1,v));
  const smooth=v=>{ const u=clamp(v); return u*u*(3-2*u); };
  // 按发送时的有效字数缩放：1 字取最小值，21 字达到增幅的一半，长文逐渐趋近上限。
  const extra=Math.max(0,count-1);
  const q=extra/(extra+20);
  // 命中范围跟随字数变化。窄卡片限制横向扩散，避免碎光飞得太远。
  let span=34+79*q;
  const depth=20+26*q;
  const burstDuration=250+186*q;
  // 聚气和起飞共用按钮中心，避免发射点悬在按钮上方。
  let x=source.left+source.width/2, cy=source.top+source.height/2;
  let buttonRadius=Math.min(source.width,source.height)/2;
  const radiusScale=1+.46*q, initialRadius=Math.min(15,buttonRadius)*radiusScale;
  let radius=initialRadius, flight,lead,fade;
  const widthScale=.4+.11*q;
  const tailScale=.71+.13*q;
  // 聚气后拉长为尾焰，命中时白芯先消散，外焰和电弧随后追上。
  const gather=126+42*q, release=108+40*q;
  // 输入时已有的光点继续向球心汇聚，和聚气同时播放，不再等一轮吸入。
  const absorbing=intake?.absorb(source,gather*factor);
  const shapes=glowFlightShapes ??= makeGlowFlightShapes();
  const { spikes,arcs,bends }=shapes;
  const intakeRays=absorbing ? shapes.inner : shapes.outer;
  const pulses=new Float64Array(spikes.length);
  const knots=bends.map(()=>({}));
  const durationFor=d=>Math.max(228,112+10.8*Math.sqrt(d)/(1+.12*q),d/2);
  Object.assign(canvas.style, {
    position:'fixed', left:'0', top:'0',
    pointerEvents:'none', zIndex:'2147483645', maxWidth:'none', maxHeight:'none', contain:'strict'
  });
  // 画布只需装下同一帧的尾焰、电弧和碎光。长距离飞行、自动滚动时沿途移动复用。
  const margin=72, tailLimit=9.6;
  let w,h,maxWidth,maxHeight,pad;
  function mount(endX,endY) {
    pad=Math.max(margin,Math.ceil(span*1.5)+2);
    if (canvas.isConnected) return;
    // 尚无目标时按本条消息可能用到的尺寸分配，避免刚出按钮就扩容。
    const r=endX==null ? 15*radiusScale : radius;
    const maxTail=Math.ceil(tailLimit*r*1.22);
    const edge=Math.max(margin,Math.ceil(4*r)+2), hitPad=Math.max(edge,pad);
    maxWidth=Math.max(2*hitPad,maxTail+edge+hitPad)+2;
    maxHeight=maxTail+2*edge+2;
    const left=Math.floor(Math.min(x-edge,(endX ?? x)-hitPad));
    const right=Math.ceil(Math.max(x+edge,(endX ?? x)+hitPad));
    w=endX==null ? maxWidth : Math.min(maxWidth,right-left);
    h=endY==null ? maxHeight : Math.min(maxHeight,Math.ceil(cy+edge)-Math.floor(endY-edge));
    sizeCanvas();
    position(endX==null ? Math.floor(x-w/2) : x>endX ? right-w : left,Math.ceil(cy+edge)-h);
    document.body.append(canvas);
  }
  let minX, minY, clearX, clearY, clearW=0, clearH=0;
  function sizeCanvas() {
    const scale=Math.min(2,Math.max(1,devicePixelRatio || 1),
      Math.sqrt(1400000/(w*h)),4096/Math.max(w,h));
    canvas.width=Math.ceil(w*scale);
    canvas.height=Math.ceil(h*scale);
    canvas.style.width=w+'px';
    canvas.style.height=h+'px';
  }
  function position(left,top) {
    minX=left;
    minY=top;
    canvas.style.transform='translate('+left+'px,'+top+'px)';
    const sx=canvas.width/w, sy=canvas.height/h;
    ctx.setTransform(sx,0,0,sy,-left*sx,-top*sy);
  }
  function prepare(left,top,right,bottom) {
    // 在上一帧的坐标系中清除旧像素，再移动画布。向外取整留住抗锯齿边缘。
    if (clearW) ctx.clearRect(clearX,clearY,clearW,clearH);
    clearX=Math.floor(left);
    clearY=Math.floor(top);
    clearW=Math.ceil(right)-clearX;
    clearH=Math.ceil(bottom)-clearY;
    if (clearX>=minX && right<=minX+w && clearY>=minY && bottom<=minY+h) return;
    // 只有轨迹转向、原来的窄画布装不下时才扩容。
    if (clearW>w || clearH>h) {
      if (clearW>w) w=Math.max(clearW,maxWidth);
      if (clearH>h) h=Math.max(clearH,maxHeight);
      sizeCanvas();
    }
    position(clearX-Math.floor((w-clearW)/2),clearY-Math.floor((h-clearH)/2));
  }
  // 和吸入光点共用发送时的配色。两种原色绘制内外焰，中间色用于光晕，亮芯只做高光。
  const { first, second, beam:middle, center:highlight }=palette;
  const intakeColors=[second,first,middle];
  const burstColors=[second,first,highlight];
  function revealBubble(bubble) {
    const settle=340;
    lead=flight*.62;
    const duration=lead+settle;
    fade=Math.max(settle,burstDuration);
    reveal=bubble.animate([
      {opacity:0,transform:'scale(.965)',easing:'ease-in-out'},
      {opacity:.86,transform:'scale(1)',offset:lead/duration,easing:'cubic-bezier(.24,.5,.32,1)'},
      {opacity:1,transform:'scaleY(1.025)',offset:(lead+114)/duration,easing:'ease-in-out'},
      {opacity:1,transform:'scale(1)'}
    ].map(key=>({ ...key,transformOrigin:'50% 100%' })),{
      duration:duration*factor,delay:(flight-lead)*factor,easing:'linear',fill:'backwards'
    });
    // 气泡入场跟随实际飞行进度，命中时再播放回弹。
    reveal.pause();
  }
  const glows=new Map();
  function flare(px,py,rx,ry,ink,alpha) {
    if (alpha<=0 || rx<=0 || ry<=0) return;
    if (!glows.has(ink)) {
      const gradient=ctx.createRadialGradient(0,0,0,0,0,1);
      gradient.addColorStop(0,ink);
      gradient.addColorStop(1,ink+'00');
      glows.set(ink,gradient);
    }
    ctx.save();
    ctx.translate(px,py); ctx.scale(rx,ry);
    ctx.globalAlpha=clamp(alpha);
    ctx.fillStyle=glows.get(ink);
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  // 短消息只溅起几颗碎光，长消息增加尖焰和碎光的密度。
  const tips=5+Math.round(7*q), shardCount=7+Math.round(22*q);
  // 先记录相对位置，拿到气泡宽度后再确定实际扩散范围。
  const shards=Array.from({length:shardCount},(_,i)=>{
    const angle=Math.PI*(i+.18+(i*7%11)*.06)/shardCount;
    const force=.66+(i*11%17)/38;
    const delay=(i*5%17)*.01;
    return {
      dx:Math.cos(angle)*force*1.22, dy:depth*Math.sin(angle)*force,
      delay, life:1-delay-(i*7%23)*.01, size:(1.25+(i*5%7)*.28)*(.8+.26*q),
      ink:angle>Math.PI/2 ? first : second
    };
  });
  function scatter(ms) {
    // 爆闪、余光和碎片共用撞击进度，长消息的余光与碎片消散得更慢。
    const progress=ms/burstDuration;
    const flash=1-smooth((progress-.11)/.35);
    const glow=1-smooth((progress-.1)/.45);
    if (glow>0) {
      const spread=1-(1-progress/.55)**3;
      const w=span*(.19+.95*spread), h=depth*(.12+.84*spread);
      flare(0,h*.53,w*1.2,h*.74,middle,(.38+.36*q)*glow);
    }
    if (flash>0) {
      // 命中当帧就亮起，随后迅速撑开双色尖焰和亮芯。
      const pop=.28+.72*(1-(1-clamp(progress/.22))**3);
      flare(0,0,span*pop*1.23,9,first,flash);
      flare(0,5,span*pop*.72,15,highlight,flash);
      ctx.save();
      ctx.translate(0,2);
      ctx.scale(span*pop,depth*pop*1.14);
      ctx.globalAlpha=flash;
      // 三层尖焰只改变颜色和比例，共用本帧轮廓。
      const outline=new Path2D();
      outline.moveTo(-.25,-.17);
      outline.lineTo(.25,-.17);
      for (let i=0;i<=2*tips;i++) {
        const angle=Math.PI*i/(2*tips);
        const r=i%2 ? .26+.22*flash : 1-(i*3%7)*.055;
        outline.lineTo(r*Math.cos(angle),r*Math.sin(angle));
      }
      outline.closePath();
      for (const ink of burstColors) {
        ctx.fillStyle=ink;
        ctx.fill(outline);
        ctx.scale(.82,.81);
      }
      ctx.restore();
    }
    // 尾焰收尽后，带亮尖的碎光继续飞行，末端下坠并淡出。
    for (const {dx:relativeX,dy,delay,life,size,ink} of shards) {
      const p=clamp((progress-delay)/life);
      if (p<=0 || p>=1) continue;
      const dx=relativeX*span;
      const head=1-(1-p)**3, tail=Math.max(0,head-.36*(1-p)**1.6);
      const drop=8*p*p, x=dx*head, y=dy*head+drop;
      const w=size*(1-p), nx=dy/depth*w, ny=-relativeX*w;
      ctx.globalAlpha=smooth(p/.16)*(1-smooth((p-.4)/.6))*(1-.8*flash);
      ctx.fillStyle=ink;
      ctx.beginPath();
      ctx.moveTo(dx*tail,dy*tail+drop);
      ctx.lineTo(x+nx,y+ny);
      ctx.lineTo(x-ny*2,y+nx*2);
      ctx.lineTo(x-nx,y-ny);
      ctx.fill();
      ctx.fillStyle=highlight;
      ctx.beginPath();
      ctx.arc(x,y,w*.63,0,Math.PI*2);
      ctx.fill();
    }
  }
  function crown(ink,base,peak) {
    ctx.fillStyle=ink;
    ctx.beginPath();
    for (let i=0;i<spikes.length;i++) {
      const {dx,dy,vx,vy}=spikes[i], pulse=pulses[i];
      ctx.lineTo(vx*base,vy*base);
      ctx.lineTo(dx*peak*pulse,dy*peak*pulse);
    }
    ctx.closePath();
    ctx.fill();
  }
  function lightning(index,r,reach,lift,alpha) {
    if (alpha<=0) return;
    const points=arcs[index], phase=t*.031+index*2.7;
    const side=index ? 1 : -1;
    const ink=index ? second : first;
    const shift=.12+.13*lift+.06*Math.sin(phase*.53);
    for (let i=0;i<points.length;i++) {
      const [dx,dy]=points[i], angle=phase+i*2.3, pulse=Math.sin(angle);
      const knot=knots[i], bend=bends[i];
      knot.x=r*dx*(1-lift)+(r-(shift+bend.offset)*reach)*lift+.16*r*pulse;
      knot.y=side*r*(dy*(1-lift)+bend.height*lift+.24*Math.cos(angle*.79));
      knot.w=bend.taper*(.065+.037*pulse)*r;
      if (i===3 || i===6) flare(knot.x,knot.y,r*1.25,r*.66,ink,.31*alpha);
    }
    // 共用折线的两侧分别收尖，外层彩光比电芯略宽。
    for (const edge of [3,1]) {
      ctx.beginPath();
      for (const {x,y,w} of knots) ctx.lineTo(x+w*edge*(1-lift),y+side*w*edge);
      for (let i=knots.length-1;i>=0;i--) {
        const {x,y,w}=knots[i];
        ctx.lineTo(x-w*edge*(1-lift),y-side*w*edge);
      }
      ctx.fillStyle=edge===1 ? highlight : ink;
      ctx.globalAlpha=edge===1 ? alpha : alpha*.4;
      ctx.fill();
    }
  }
  // 每一层从圆弧前缘连续画到分叉的尾焰。各层尖端错开，白芯始终短于外焰。
  function flame(ink,reach,r,phase,alpha) {
    if (alpha<=0) return;
    const a=Math.sin(phase), b=Math.cos(phase*1.23), c=Math.sin(phase*.75+.9);
    ctx.save();
    ctx.scale(-reach,r);
    ctx.globalAlpha=alpha;
    ctx.fillStyle=ink;
    ctx.beginPath();
    ctx.moveTo(0,0);
    ctx.bezierCurveTo(0,-.95,.14,-1.25,.32+.055*a,-1.8-.12*b);
    ctx.lineTo(.21,-1.13);
    ctx.lineTo(.46+.08*b,-1.47);
    ctx.lineTo(.37,-1.04);
    ctx.quadraticCurveTo(.51,-1.32,.8+.09*c,-1.2-.18*a);
    ctx.lineTo(.63,-.84);
    ctx.lineTo(.47,-.66);
    ctx.lineTo(.65,-.63);
    ctx.lineTo(.55,-.4);
    ctx.bezierCurveTo(.77,-.59-.2*a,.83,-.13-.4*c,1+.05*b,-.12-.21*c);
    ctx.quadraticCurveTo(.82,.08-.28*c,.57,.3+.13*a);
    ctx.lineTo(.72,.62);
    ctx.lineTo(.44,.57);
    ctx.quadraticCurveTo(.61,.95,.83+.12*a,1.4+.18*b);
    ctx.lineTo(.46,1.0);
    ctx.lineTo(.59+.06*c,1.69);
    ctx.lineTo(.2,1.06);
    ctx.lineTo(.34+.05*b,1.79+.15*a);
    ctx.bezierCurveTo(.12,1.22,0,.94,0,0);
    ctx.fill();
    ctx.restore();
  }
  function energy(r,reach,lift,impact) {
    const progress=impact/release;
    const collapse=smooth(progress);
    const power=1-smooth(progress/.62);
    // 只收窄聚气时的外层光晕，球心和电弧仍使用完整半径。
    const halo=r*(1.92+.56*lift);
    flare(0,0,halo,halo,second,.56*power);
    flare(0,0,r*1.52,r*1.52,first,power);
    // 撞击后前缘进入卡片，后面的焰尾和电弧保持速度，依次越过命中点。
    if (impact>0) {
      ctx.beginPath();
      ctx.rect(-reach*1.2,-3*r,reach*1.2+2*r,6*r);
      ctx.clip();
      ctx.translate(reach*progress,0);
      ctx.scale(1,1-.36*collapse);
    }
    const electric=smooth((t+gather)/(.68*gather))*(1-collapse);
    lightning(0,r,reach,lift,electric);
    lightning(1,r,reach,lift,electric);
    if (lift<1) {
      ctx.save();
      ctx.scale(r,r);
      for (let i=0;i<spikes.length;i++) pulses[i]=1+.1*Math.sin(t*.049+i*2.7);
      ctx.globalAlpha=(1-lift)*power;
      crown(second,.75,1.08);
      crown(first,.66,.9);
      ctx.restore();
    }
    if (lift>0) {
      ctx.save();
      ctx.translate(r,0);
      const phase=t*.034;
      flare(-reach*.31,0,reach*.62,r*1.95,middle,.64*lift*power);
      flame(second,reach,r*1.04,phase,.74*lift*(1-collapse));
      flame(second,reach*.92,r,phase+.5,lift*(1-collapse));
      flame(first,reach*.81,r*.91,phase+1.2,lift*(1-smooth(progress/.81)));
      ctx.translate(-r*.08*power,0);
      flame(highlight,reach*(.52+.08*Math.sin(phase)),r*.59,phase+1.8,(1-(1-lift)**3)*power);
      ctx.restore();
    }
    // 最后画亮芯，避免球形向尾焰过渡时被半透明的外焰压暗。
    if (lift<1) {
      ctx.scale(r,r);
      ctx.globalAlpha=(1-lift)*power;
      crown(highlight,.46,.57);
    }
  }
  // 长短不一的放射光随聚气伸展。发射时只在起点爆开一次。
  function rays(r,reach,alpha) {
    if (alpha<=0) return;
    ctx.save();
    ctx.globalAlpha=alpha;
    // 同色的五条星芒互不重叠，可以一次填充。
    for (let group=0;group<2;group++) {
      const width=group ? r*.09 : r*.22;
      ctx.fillStyle=group ? second : first;
      ctx.beginPath();
      for (let i=group;i<shapes.rays.length;i+=2) {
        const {dx,dy,stretch}=shapes.rays[i];
        const length=r+(reach-r)*stretch;
        ctx.moveTo(dx*r*.55+dy*width,dy*r*.55-dx*width);
        ctx.lineTo(dx*length,dy*length);
        ctx.lineTo(dx*r*.55-dy*width,dy*r*.55+dx*width);
      }
      ctx.fill();
    }
    ctx.restore();
  }
  function charge(u,hitX,hitY) {
    // 先汇聚成球，最后约四分之一拍压缩。出波的第一帧从同一半径接上。
    const grow=smooth(u/.75), squeeze=smooth((u-.73)/.27);
    // 提前聚气时还不知道方向和距离。用剩余时间转向并适配短程尺寸。
    const aim=joined ? smooth((u-joined)/(1-joined)) : 1;
    const r=(initialRadius+(radius-initialRadius)*aim)*(.2+.8*grow-.16*squeeze);
    const halo=r*2.25;
    const extent=Math.max(margin,4*r+2,buttonRadius+4);
    prepare(x-extent,cy-extent,x+extent,cy+extent);
    ctx.save();
    ctx.translate(x,cy);
    flare(0,0,halo,halo,middle,.85*(1-squeeze));
    ctx.save();
    ctx.rotate(-.32+u*.25);
    // 有输入光点时只在按钮内补上最后一段。跨页面或快速提交时独立完成聚气。
    const reach=absorbing ? buttonRadius : 50;
    for (let i=0;i<intakeRays.length;i++) {
      const {dx,dy,delay}=intakeRays[i];
      const p=clamp((u-delay)/.67);
      if (!p || p>=1) continue;
      const alpha=Math.sin(p*Math.PI);
      const d=r+Math.max(0,reach-r)*(1-p*p), wing=(absorbing ? 5 : 14)*alpha;
      ctx.globalAlpha=alpha;
      ctx.strokeStyle=intakeColors[i%3];
      ctx.lineWidth=i%3===0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(d*dx,d*dy);
      ctx.quadraticCurveTo((d-wing*.6)*dx-dy*3,(d-wing*.6)*dy+dx*3,(d-wing)*dx,(d-wing)*dy);
      ctx.stroke();
    }
    rays(r,22+44*grow-40*squeeze,.85*Math.sin(u*Math.PI));
    ctx.restore();
    const angle=Math.atan2(hitY-cy,hitX-x);
    ctx.rotate(-Math.PI/2+(angle+Math.PI/2)*aim);
    energy(r,0,0,0);
    ctx.restore();
  }

  // 速度线只在球的两侧短暂掠过，不在聊天区铺背景。
  function speedLines(tip,r,alpha) {
    if (alpha<=0) return;
    for (let i=0;i<4;i++) {
      const p=(t/142+i*.38)%1;
      const head=tip-r*(3.2*p-.45), run=Math.min(head,r*(1.7+.3*i));
      if (run<=0) continue;
      const side=(i%2 ? -1 : 1)*r*(2.23+.28*i);
      ctx.fillStyle=i%2 ? first : second;
      ctx.globalAlpha=alpha*.76*Math.sin(Math.PI*p);
      ctx.beginPath();
      for (let j=-1;j<=1;j++) {
        const y=side+j*2.7, dx=head-j*j*run*.24;
        const w=j===0 ? 1.15 : .56;
        ctx.moveTo(dx,y);
        ctx.lineTo(dx-run*.48,y-w);
        ctx.lineTo(dx-run*(j===0 ? 1 : .62),y);
        ctx.lineTo(dx-run*.4,y+w);
      }
      ctx.fill();
    }
  }
  function wave(hx,hy,hitY,sinceImpact) {
    const length=Math.hypot(hx-x,hy-cy);
    const lift=smooth(length/(radius*2.9));
    const press=smooth(sinceImpact/65);
    const r=radius*(.84+.38*smooth(travel));
    // 球心匀速，膨胀只影响外观。到终点时恰好留出一个完整弹头的半径。
    const center=Math.max(0,length-radius*1.22*travel);
    // 起飞时以弹体大小为主，飞远后按路程延长，避免短程长消息的尾焰拖回按钮。
    const reach=Math.min(tailLimit*r,Math.hypot(2.55*r,tailScale*center));
    // 起飞的放射光留在按钮上，随后只跟踪弹头至尾焰末端。命中时合并碎光范围。
    const back=t<62 || length<=reach ? 1 : reach/length;
    const tx=hx+(x-hx)*back, ty=hy+(cy-hy)*back;
    const extent=Math.max(t<62 ? 43 : 0,(lift<1 ? 4 : 3)*r+2);
    const spread=sinceImpact>=0 ? Math.max(extent,pad) : extent;
    const below=sinceImpact>=0 ? Math.max(extent,64) : extent;
    prepare(Math.min(hx-spread,tx-extent),Math.min(hy,ty)-extent,
      Math.max(hx+spread,tx+extent),Math.max(hy+below,ty+extent));
    ctx.save();
    // 斜向命中时也让展开的波头抵住下沿，不遮住卡片里的字。
    if (hitY<cy && hy-hitY<margin) {
      ctx.beginPath();
      ctx.rect(minX,hitY-1,w,minY+h-hitY+1);
      ctx.clip();
    }
    ctx.translate(x,cy);
    ctx.rotate(Math.atan2(hy-cy,hx-x));
    if (t<62) rays(radius*.68,43,.52*Math.sin(Math.PI*t/62));
    // 聚气时保持圆形，起飞后只收窄垂直于飞行方向的宽度。
    ctx.scale(1,1-(1-widthScale)*lift);
    // 两侧的速度线等弹体越过按钮边缘再浮现，避免扫过旁边的文字。
    const streaks=smooth((center-buttonRadius)/buttonRadius);
    speedLines(center,Math.min(19,r),lift*streaks*(1-press));
    ctx.translate(center,0);
    energy(r,reach,lift,sinceImpact);
    ctx.restore();
  }

  let last, t=-gather, joined=0, waveX, waveY, speed=0, travel=0, impactAt;
  const holdTime=-.28*gather;
  function moveOrigin(origin) {
    const nx=origin.left+origin.width/2, ny=origin.top+origin.height/2;
    const moved=nx!==x || ny!==cy;
    x=nx;
    cy=ny;
    buttonRadius=Math.min(origin.width,origin.height)/2;
    return moved;
  }
  function advancePrime(now) {
    if (last!=null) t=Math.min(holdTime,t+Math.min(40,Math.max(0,now-last))/factor);
    last=now;
  }
  // 只在生长阶段跟随按钮。之后不再逐帧绘制，等待时由合成器轻微改变亮度。
  function prime(now,originAt) {
    if (!ctx) return;
    mount();
    function grow(time) {
      if (stopped || document.hidden) return;
      moveOrigin(originAt(time));
      advancePrime(time);
      charge(1+t/gather,x,cy-1);
      if (t<holdTime) frame=requestAnimationFrame(grow);
      else hold=canvas.animate([{opacity:1},{opacity:.72},{opacity:1}],{duration:480,iterations:6});
    }
    grow(now);
  }
  function followButton(origin) {
    if (hold && moveOrigin(origin)) charge(1+t/gather,x,cy-1);
  }
  function fire(origin,follow,onImpact,onDone) {
    cancelAnimationFrame(frame);
    hold?.cancel();
    hold=null;
    getBubble=follow;
    arrive=onImpact;
    done=onDone;
    const { target:bubble,rect:card,time:now }=getBubble();
    const redraw=moveOrigin(origin) || last!==now;
    waveX=x;
    waveY=cy;
    const endX=card.left+card.width/2, endY=card.bottom;
    if (!ctx || cy<=endY) {
      frame=requestAnimationFrame(time=>{ arrive(time); stop(); });
      return;
    }
    const distance=Math.hypot(endX-x,endY-cy);
    flight=durationFor(distance);
    radius=Math.min(15,Math.max(5,(distance-origin.height/2)*.17))*radiusScale;
    span=Math.min(span,24+card.width*.4);
    mount(endX,endY);
    revealBubble(bubble);
    // 两个帧回调谁先执行都只推进一次。等待时间最多抵扣生长段。
    advancePrime(now);
    joined=1+t/gather;
    if (redraw) charge(joined,endX,endY);
    frame=requestAnimationFrame(paint);
    timeout=setTimeout(stop,(-t+flight+fade+1400)*factor);
  }
  function advance(dt,hitX,hitY,halfWidth) {
    // 起飞时按实际距离定速。目标滚远时逐渐提速，滚近时提前命中，不减速等原定时间。
    const route=Math.hypot(hitX-x,hitY-cy);
    const pace=route/durationFor(route);
    speed=speed ? speed+Math.max(0,pace-speed)*Math.min(1,dt/72) : pace;
    const dx=hitX-waveX, dy=hitY-waveY;
    const remaining=Math.hypot(dx,dy), stride=speed*dt;
    // 底边滚过弹头时仅在接近命中点时交接，避免宽气泡把弹头横向拉到中心。
    if (remaining<=stride || (dy>=0 && remaining<=Math.min(radius,halfWidth))) {
      travel=1;
      return;
    }
    const step=stride/remaining;
    waveX+=dx*step;
    waveY+=dy*step;
    travel+=(1-travel)*step;
  }
  function paint(now) {
    if (stopped || document.hidden) return stop();
    const sample=getBubble(now), live=sample?.rect;
    if (!live || live.bottom<=0 || live.bottom>innerHeight ||
        live.right<=0 || live.left>=innerWidth) return stop();
    // 聚气或飞行时临时气泡可能被正式节点替换，沿用同一入场和回弹进度。
    if (reveal.effect.target!==sample.target) reveal.effect.target=sample.target;
    // 30 Hz 时每帧约 33 ms，按实际时间推进。只截断明显的卡顿，命中帧从零开始分流。
    const elapsed=Math.max(0,now-last);
    const delivered=impactAt!=null;
    const dt=(delivered ? elapsed : Math.min(40,elapsed))/factor;
    last=now;
    const hitX=live.left+live.width/2, hitY=live.bottom;
    // 电弧和尾焰使用自己的时间，气泡移动只改变位置和入场进度。
    t+=dt;
    if (!delivered && t>0) advance(Math.min(t,dt),hitX,hitY,live.width/2);
    // 吸入层在聚气的 76% 已经完全透明，提前回收，避免与起飞首帧抢时间。
    if (intake && t>=-.22*gather) {
      intake.dispose();
      intake=null;
    }
    const sinceImpact=delivered ? t-impactAt : (travel-1)*flight;
    if (sinceImpact>=fade) return stop();
    // 短消息的碎光会早于回弹结束。立即释放画布，剩余回弹由浏览器自行播完。
    if (sinceImpact>=burstDuration) {
      releaseCanvas();
      if (reveal.playState==='finished') return stop();
      reveal.onfinish=reveal.oncancel=stop;
      return;
    }
    // 让浏览器连续播放入场。只在开始、滚动造成明显偏移和命中时校准时间。
    if (!delivered && sinceImpact>=-lead) {
      const expected=travel*flight*factor;
      const playing=reveal.playState==='running';
      if (!playing || travel===1 || Math.abs(reveal.currentTime-expected)>32) reveal.currentTime=expected;
      if (!playing) reveal.play();
      if (travel===1) { impactAt=t; arrive(now); }
    }
    draw(sinceImpact,hitX,hitY);
    frame=requestAnimationFrame(paint);
  }
  function draw(sinceImpact,hitX,hitY) {
    if (t<=0) return charge(1+t/gather,hitX,hitY);
    const delivered=sinceImpact>=0;
    if (sinceImpact<release) {
      wave(delivered ? hitX : waveX,delivered ? hitY : waveY,hitY,sinceImpact);
    } else {
      prepare(hitX-pad,hitY-24,hitX+pad,hitY+64);
    }
    if (delivered) {
      ctx.save();
      ctx.translate(hitX,hitY);
      scatter(sinceImpact);
      ctx.restore();
    }
  }
  return { prime, followButton, fire, stop };
}
