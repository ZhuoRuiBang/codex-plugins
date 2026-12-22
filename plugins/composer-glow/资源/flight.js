'use strict';

// 发送动效默认按 0.7 倍速播放。预览指定慢放时使用其绝对倍速，避免重复减速。
function glowSendDurationFactor(previewFactor = 1) {
  return previewFactor === 1 ? 1 / .7 : previewFactor;
}

// 预热和实际绘制共享固定图形。不同消息各自保留画布、颜色和动画进度。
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

// 滚动只改变轨迹的空间位置。主体、粒子和命中回弹始终共用起飞时的进度。
function glowFlightProgress(plan, now) {
  if (now>=plan.hit) return 1;
  return Math.max(0,(now-plan.launch)/(plan.hit-plan.launch));
}

// 位图尾焰和实时绘制的弹芯、电弧共用同一条弧线和横向缩放。
function glowEnergyPose(plan,u,q) {
  const {x,cy,endX,endY,radius,bendSide,bendLimit}=plan;
  const smooth=v=>{ const a=Math.min(1,Math.max(0,v)); return a*a*(3-2*a); };
  const dx=endX-x, dy=endY-cy, distance=Math.hypot(dx,dy);
  const p=u*(.7+.3*u), length=distance*p;
  // 沿航线法向偏移，短程逐渐拉直。横向距离很大时仍保证弹头向上命中。
  const bend=bendSide*Math.min(bendLimit,-dy*.16,distance*.1*smooth((distance-64)/176));
  const offset=4*bend*p*(1-p), nx=-dy/distance, ny=dx/distance;
  const lift=smooth(length/(radius*2.9)), r=radius*(.84+.38*smooth(p));
  const center=Math.max(0,length-radius*1.22*p);
  const reach=Math.min(9.6*r,Math.hypot(2.55*r,(.71+.13*q)*center));
  // 尾焰指向刚飞过的那一段弧线，起飞时朝上，转弯时不再始终指向按钮。
  const slope=4*bend*(1-2*p+Math.min(p,reach/distance));
  const angle=Math.atan2(dy+ny*slope,dx+nx*slope);
  const vx=Math.cos(angle), vy=Math.sin(angle);
  const lead=Math.min(distance-length,center+r-length);
  const tipX=x+dx*p+nx*offset+vx*lead, tipY=cy+dy*p+ny*offset+vy*lead;
  // 聚气保持圆形，离开按钮后收细弹身，保留尾焰长度和命中碎光。
  const flightWidth=.255+.075*q, width=1-(1-flightWidth)*lift;
  return {tipX,tipY,angle,vx,vy,r,lift,center,reach,width};
}

// 只在绘制端确实漏掉起飞阶段时校准一次。只补时间，保留最新的按钮和气泡位置。
function glowFlightStall(plan, lastPaint, now) {
  if (plan.hybrid || !plan.fired || plan.delay!=null || now<=plan.launch || now>=plan.hit) return;
  const at=Math.max(plan.launch,lastPaint ?? plan.launch);
  if (now-at<80 || at>=plan.launch+(plan.hit-plan.launch)*.55) return;
  return {at};
}

// 每一层从圆弧前缘连续画到分叉的尾焰。各层尖端错开，白芯始终短于外焰。
function glowFlame(ctx,ink,reach,r,phase,alpha) {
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
  const { palette, q, initialRadius, gather, factor, absorbing, burstDuration }=config;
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
  // 记录本帧实际绘制范围。光束的尾迹和命中火花可能同时出现。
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
  const flare=createGlowFlare(ctx);
  function withView(draw) {
    return function paint(plan,now,sample) {
      const firstStats=sample && !sample.stats.frames && sample.stats;
      const viewStart=firstStats && performance.now();
      const resized=setView(plan.view);
      if (firstStats) firstStats.firstViewCost=performance.now()-viewStart;
      if (sample) sample.resized=resized;
      if (clearW) ctx.clearRect(clearX,clearY,clearW,clearH);
      clearW=0;
      const sinceImpact=(now-plan.hit)/factor;
      if (plan.fired && sinceImpact>=burstDuration) return false;
      return draw(plan,now,sinceImpact);
    };
  }
  if (config.beam) return withView(createGlowBeamPainter(ctx,config,mark,flare,clamp));
  if (palette.sendEffect==='pounce') return withView(createGlowPouncePainter(ctx,config,mark));
  if (palette.sendEffect==='portal') return withView(createGlowTrailPainter(ctx,config,mark,flare,clamp));

  const smooth=v=>{ const u=clamp(v); return u*u*(3-2*u); };
  const depth=20+26*q, release=108+40*q;
  const margin=72;
  const shapes=glowFlightShapes ??= makeGlowFlightShapes();
  const { spikes,arcs,bends }=shapes;
  const intakeRays=absorbing ? shapes.inner : shapes.outer;
  const pulses=new Float64Array(spikes.length);
  const knots=bends.map(()=>({}));
  let x,cy,buttonRadius,radius,span,pad,joined,t;
  // 吸入、能量弹和碎光沿用同一套颜色。
  const { first, second, beam:middle, center:highlight }=palette;
  const intakeColors=[second,first,middle];
  const burstColors=[second,first,highlight];
  // 短消息只溅起几颗碎光，长消息增加尖焰和碎光的密度。
  const tips=5+Math.round(7*q), shardCount=7+Math.round(22*q);
  const burstPoints=Array.from({length:2*tips+1},(_,i)=>{
    const angle=Math.PI*i/(2*tips), r=i%2 ? 1 : 1-(i*3%7)*.055;
    return {x:r*Math.cos(angle),y:r*Math.sin(angle)};
  });
  let fullFlash;
  function burstOutline(flash) {
    // 爆闪最亮时轮廓不变。淡出时只有尖焰之间的凹口逐渐收紧。
    if (flash===1 && fullFlash) return fullFlash;
    const outline=new Path2D();
    outline.moveTo(-.25,-.17);
    outline.lineTo(.25,-.17);
    for (let i=0;i<burstPoints.length;i++) {
      const r=i%2 ? .26+.22*flash : 1;
      outline.lineTo(r*burstPoints[i].x,r*burstPoints[i].y);
    }
    outline.closePath();
    if (flash===1) fullFlash=outline;
    return outline;
  }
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
      const outline=burstOutline(flash);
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
    for (let edge=3;edge>=1;edge-=2) {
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
  function energy(r,reach,lift,impact,hybrid) {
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
    if (lift>0 && !hybrid) {
      ctx.save();
      ctx.translate(r,0);
      const phase=t*.034;
      flare(-reach*.31,0,reach*.62,r*1.95,middle,.64*lift*power);
      glowFlame(ctx,second,reach,r*1.04,phase,.74*lift*(1-collapse));
      glowFlame(ctx,second,reach*.92,r,phase+.5,lift*(1-collapse));
      glowFlame(ctx,first,reach*.81,r*.91,phase+1.2,lift*(1-smooth(progress/.81)));
      ctx.translate(-r*.08*power,0);
      glowFlame(ctx,highlight,reach*(.52+.08*Math.sin(phase)),r*.59,phase+1.8,(1-(1-lift)**3)*power);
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
  function charge(u,plan) {
    // 先汇聚成球，最后约四分之一拍压缩。出波的第一帧从同一半径接上。
    const grow=smooth(u/.75), squeeze=smooth((u-.73)/.27);
    // 提前聚气时还不知道方向和距离。用剩余时间转向并适配短程尺寸。
    const aim=joined ? smooth((u-joined)/(1-joined)) : 1;
    const r=(initialRadius+(radius-initialRadius)*aim)*(.2+.8*grow-.16*squeeze);
    const halo=r*2.25;
    const extent=Math.max(margin,4*r+2,buttonRadius+4);
    mark(x-extent,cy-extent,x+extent,cy+extent);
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
    const angle=plan.fired ? glowEnergyPose(plan,0,q).angle : -Math.PI/2;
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
        const y=side+j*2.7, dx=head-tip-j*j*run*.24;
        const w=j===0 ? 1.15 : .56;
        ctx.moveTo(dx,y);
        ctx.lineTo(dx-run*.48,y-w);
        ctx.lineTo(dx-run*(j===0 ? 1 : .62),y);
        ctx.lineTo(dx-run*.4,y+w);
      }
      ctx.fill();
    }
  }
  function wave(plan,now,sinceImpact) {
    const {tipX,tipY,angle,vx,vy,r,lift,center,reach,width}=glowEnergyPose(plan,glowFlightProgress(plan,now),q);
    const press=smooth(sinceImpact/65);
    const tx=tipX-vx*reach, ty=tipY-vy*reach;
    const extent=(lift<1 ? 4 : 3)*r+2;
    const spread=sinceImpact>=0 ? Math.max(extent,pad) : extent;
    const below=sinceImpact>=0 ? Math.max(extent,64) : extent;
    mark(Math.min(tipX-spread,tx-extent),Math.min(tipY,ty)-extent,
      Math.max(tipX+spread,tx+extent),Math.max(tipY+below,ty+extent));
    ctx.save();
    // 斜向命中时也让展开的波头抵住下沿，不遮住卡片里的字。
    if (plan.endY<cy && tipY-plan.endY<margin) {
      ctx.beginPath();
      ctx.rect(minX,plan.endY-1,w,minY+h-plan.endY+1);
      ctx.clip();
    }
    if (t<62) {
      mark(x-48,cy-48,x+48,cy+48);
      ctx.save();
      ctx.translate(x,cy);
      ctx.rotate(angle);
      rays(radius*.68,43,.52*Math.sin(Math.PI*t/62));
      ctx.restore();
    }
    ctx.translate(tipX-vx*r,tipY-vy*r);
    ctx.rotate(angle);
    ctx.scale(1,width);
    // 两侧的速度线等弹体越过按钮边缘再浮现，避免扫过旁边的文字。
    const streaks=smooth((center-buttonRadius)/buttonRadius);
    speedLines(center,Math.min(19,r),lift*streaks*(1-press));
    energy(r,reach,lift,sinceImpact,plan.hybrid);
    ctx.restore();
  }

  return withView(function paintEnergy(plan,now,sinceImpact) {
    ({ x,cy,buttonRadius,radius,span,pad,joined }=plan);
    t=(now-plan.launch)/factor;
    if (!plan.fired) t=Math.min(t,-.28*gather);
    if (t<=0) {
      charge(1+t/gather,plan);
      return plan.fired || t<-.28*gather;
    }
    const { endX, endY }=plan;
    if (sinceImpact<release) {
      wave(plan,now,sinceImpact);
    } else {
      mark(endX-pad,endY-24,endX+pad,endY+64);
    }
    if (sinceImpact>=0) {
      ctx.save();
      ctx.translate(endX,endY);
      scatter(sinceImpact);
      ctx.restore();
    }
    return true;
  });
}

// 一个窗口只启动一个绘制线程。连续发送的每条消息独立计时，共用帧回调。
function runGlowFlightWorker() {
  // 在小画布上走一次真实聚气绘制，预先初始化图形、渐变和路径。画布不挂到页面上。
  const warmStart=performance.now();
  let warmOk=0;
  try {
    const canvas=new OffscreenCanvas(128,128);
    const palette={first:'#26d7ab',second:'#2687ff',beam:'#86eaff',center:'#ffffff'};
    const draw=createGlowPainter(canvas,{palette,q:0,initialRadius:14,gather:126,factor:1});
    draw({x:64,cy:64,buttonRadius:16,radius:14,launch:126,endX:64,endY:0,
      view:{left:0,top:0,w:128,h:128,pw:128,ph:128}},63);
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
          stats.fired=+job.plan.fired;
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
        if (job.active && job.plan.fired && t>=hit) {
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
      else if (job.plan.fired) jobs.delete(id);
    }
    return more;
  }
  self.onmessage=({data:{id,canvas,config,epoch,plan,timing,trackingWindow,art,key,motion}})=>{
    if (art) {
      const effect=art.sendEffect;
      try {
        const sprites=makeGlowSprites(art);
        self.postMessage({key,effect,sprites},sprites.map(s=>s.bitmap));
      } catch { self.postMessage({key,effect,sprites:[]}); }
      return;
    }
    if (motion) {
      let frames;
      try { frames=glowSpriteFrames(plan,config); } catch { /* 使用完整画布。 */ }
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
      const code=["'use strict'; let glowFlightShapes;",makeGlowFlightShapes,glowFlightProgress,glowFlightStall,
        glowBeamX,glowBeamPosition,glowEnergyPose,glowFlame,createGlowFlare,
        createGlowTrailBrush,glowPortalRoute,glowPounceEase,glowPounceBounds,glowPounceStar,
        paintGlowPounceStar,createGlowPouncePainter,
        makeGlowSprites,glowSpriteFrames,
        createGlowBeamPainter,createGlowTrailPainter,createGlowPainter,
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
function createGlowFlight(source,count,palette,previewFactor,intake,pool,probe) {
  const factor=glowSendDurationFactor(previewFactor);
  const classic=palette.sendEffect==='beam';
  const portal=palette.sendEffect==='portal';
  const pounce=palette.sendEffect==='pounce';
  const originY=rect=>classic ? rect.top-1 : rect.top+rect.height/2;
  // 单字用最小尺寸，21 字达到增幅的一半，长文逐渐趋近上限。
  const extra=Math.max(0,count-1), q=extra/(extra+20);
  const gather=palette.sendEffect==='energy' ? 126+42*q : 0, settle=340;
  const buttonRadius=Math.min(source.width,source.height)/2, radiusScale=1+.46*q;
  const initialRadius=Math.min(15,buttonRadius)*radiusScale;
  const absorbing=intake?.absorb(source,gather*factor);
  const config={palette,q,initialRadius,gather,burstDuration:250+186*q,factor,absorbing};
  const plan={x:source.left+source.width/2,cy:originY(source),buttonRadius,
    radius:initialRadius,span:34+79*q,pad:0,joined:0,fired:false};
  const stage=createGlowFlightLayer();
  let canvas,job,draw,drawFrame,frame,timeout,hold,reveal,rebound,pass,getBubble,arrive,done;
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
    intake?.dispose();
    hold?.cancel();
    reveal?.cancel();
    rebound?.cancel();
    // 正常命中后绕边会比画布持续更久，由它自己收尾。
    if (!delivered) pass?.stop();
    releaseCanvas();
    done?.();
  }
  // 包住整个航程，主线程即使暂时繁忙也不会裁掉飞出原位置的弹头。
  // 滚动超出边界时才扩张，并留出余量。高分屏仍限制在 140 万像素内。
  function fit() {
    const {x,cy,endX,endY,view}=plan;
    const edge=portal ? 96 : Math.max(72,Math.ceil(4*Math.max(initialRadius,plan.radius))+3);
    const hitPad=Math.max(edge,plan.pad);
    // 提前聚气时为常见的左上方气泡留出空间，减少从聚气到起飞的扩容。
    let left=Math.floor(Math.min(x-edge,endX-hitPad));
    let right=Math.ceil(Math.max(x+edge,endX+hitPad));
    let top=Math.floor(Math.min(cy,endY)-edge);
    let bottom=Math.ceil(Math.max(cy,endY)+edge);
    if (pounce) ({left,top,right,bottom}=glowPounceBounds(plan));
    if (!view && !plan.fired) {
      left-=Math.min(220,Math.max(0,left));
      top-=Math.min(300,Math.max(0,top));
    }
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
  function followButton(origin) {
    if (!origin || !moveOrigin(origin)) return;
    plan.endX=plan.x;
    plan.endY=plan.cy-1;
    present();
  }
  // 先在按钮上聚气。尚无气泡时停在 72%，只让合成器做明暗呼吸。
  function prime(originAt) {
    plan.launch=performance.now()+gather*factor;
    plan.endX=plan.x;
    plan.endY=plan.cy-1;
    present();
    function grow(time) {
      if (stopped || document.hidden) return;
      followButton(originAt(time));
      if (time<plan.launch-.28*gather*factor) frame=requestAnimationFrame(grow);
      else hold=canvas.animate([{opacity:1},{opacity:.72},{opacity:1}],{duration:480,iterations:6});
    }
    frame=requestAnimationFrame(grow);
  }
  function animateBubble(bubble,now,animateEntry) {
    if (pounce) return;
    const transformOrigin='50% 100%';
    if (animateEntry) {
      // 有蓄力时气泡先显形，直接起飞时气泡随飞行显形。
      const duration=gather ? Math.min(110*factor,plan.launch-now) : (plan.hit-now)*.62;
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
    const origin=!pounce && now<plan.hit && (originAt(sample.time) || source);
    if (origin && rect.bottom>=originY(origin)) return stop();
    stage.follow(target,dx,dy);
    if (pounce) {
      // 只在可用空间或相对落点变化时重排。滚动位移由外层跟随。
      const next=glowPounceLayout(rect,innerWidth,innerHeight), old=plan.pounce;
      if (next.side===old.side && Math.abs(next.scale-old.scale)<.002 &&
          Math.abs(next.dx-old.dx)<.25 && Math.abs(next.dy-old.dy)<.25 &&
          Math.abs(next.reach-old.reach)<.25) return;
      plan.pounce=next;
    } else if (!origin || !moveOrigin(origin,dx,dy)) return;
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
      // 去掉起飞前的聚气和命中后的碎光，两端都以发送绘制任务为零点。
      const from=Math.max(previous,plan.launch)-sent, to=Math.min(now,plan.hit)-sent;
      if (to-from>(stats.trackingGap ?? 0)) {
        stats.trackingGap=to-from;
        stats.trackingFrom=from;
        probe.trackingWindow={from,to};
      }
      probe.last=now;
    }
    if (intake && now>=plan.launch-.22*gather*factor) {
      intake.dispose();
      intake=null;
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
    cancelAnimationFrame(frame);
    hold?.cancel();
    hold=null;
    getBubble=follow;
    arrive=onImpact;
    done=onDone;
    const {rect:card,animateEntry=true}=getBubble();
    // 气泡布局或宿主任务可能已经用掉整帧。不要把提交前的等待算进飞行进度。
    const now=performance.now();
    moveOrigin(origin);
    const endX=card.left+card.width/2, endY=card.bottom;
    if (stopped || (!pounce && plan.cy<=endY)) {
      if (probe) probe.report({reason:'noRoute',wait:now-probe.start});
      if (stopped) { preparePass(now); arrive(); done(); return; }
      frame=requestAnimationFrame(time=>{
        if (getBubble(time)) preparePass(time);
        arrive();
        stop();
      });
      return;
    }
    const distance=Math.hypot(endX-plan.x,endY-plan.cy);
    let duration;
    if (classic) {
      const beam=planGlowBeam(count,endX-plan.x,plan.cy-endY);
      config.beam=beam;
      config.burstDuration=Math.max(335,beam.trail);
      plan.span=Math.min(card.width*.44,38+32*beam.amount);
      duration=beam.flight;
    } else if (portal) {
      // 星空跃沿用预览的 525 ms 节奏。
      config.burstDuration=253*.7;
      duration=525*.7;
    } else if (pounce) {
      plan.pounce=glowPounceLayout(card,innerWidth,innerHeight);
      duration=glowPounceTiming.tap*.7;
      config.burstDuration=glowPounceTiming.finish*.7;
    } else {
      // 滚动或换行时只调整弧度，避免气泡横跨按钮中心时突然翻向另一边。
      plan.bendSide=endX>=plan.x ? -1 : 1;
      const room=plan.bendSide>0 ? innerWidth-plan.x : plan.x;
      plan.bendLimit=Math.max(0,Math.min(48,room-24));
      duration=Math.max(228,112+10.8*Math.sqrt(distance)/(1+.12*q),distance/2);
    }
    const flight=duration*factor;
    const launch=plan.launch==null ? now+gather*factor : Math.max(plan.launch,now+.28*gather*factor);
    const span=classic ? plan.span : Math.min(plan.span,24+card.width*.4);
    Object.assign(plan,{fired:true,launch,hit:launch+flight,endX,endY,
      joined:gather ? Math.max(0,1-(launch-now)/(gather*factor)) : 0,
      radius:Math.min(15,Math.max(5,(distance-origin.height/2)*.17))*radiusScale,
      span,pad:Math.max(72,Math.ceil(span*1.5)+2)});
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
      plan.launch=launch+start-now;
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
      if (mount && !draw) projectile=mount(stage.layer);
      plan.hybrid=!!projectile;
      animateBubble(sample.target,ready,sample.animateEntry ?? animateEntry);
      retarget(sample,ready);
      if (stopped) return;
      // 兼容模式先取得本帧的新起点，再绘制。提前聚气留下的回调也按这个顺序重排。
      frame=requestAnimationFrame(track);
      if (drawFrame) {
        cancelAnimationFrame(drawFrame);
        drawFrame=0;
      }
      present();
      if (stopped) return;
      // 提前聚气时画布已确认过首帧，这次只更新主体的绘制状态。
      if (plan.hybrid && job) pool.report?.('hybrid');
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
  return { prime, followButton, fire, stop };
}
