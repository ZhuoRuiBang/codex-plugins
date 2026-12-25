'use strict';

// 位图关键帧和实时绘制共用同一条弧线、开合时序与穿门位置。时间以原预览的毫秒计。
function glowPortalRoute({x,cy,endX,endY}) {
  const dx=endX-x, dy=endY-cy, d=Math.hypot(dx,dy);
  const angle=Math.atan2(dy,dx)+Math.PI/2;
  const bow=Math.min(26,d*.09), r=Math.min(31,d*.138,-dy*.37);
  const entry=.29, exit=.72, hit=525, end=644;
  function point(t,out={}) {
    out.x=x+dx*t-Math.sin(t*Math.PI)*bow;
    out.y=cy+dy*t;
    return out;
  }
  const clamp=t=>Math.max(0,Math.min(1,t));
  const smooth=t=>{ const u=clamp(t); return u*u*(3-2*u); };
  const bell=(t,a,b,c,d)=>smooth((t-a)/(b-a))*(1-smooth((t-c)/(d-c)));
  function gate(i,ms) {
    const sign=i ? 1 : -1;
    const alpha=i ? bell(ms,176,283,452,end) : bell(ms,50,182,340,506);
    const flash=Math.exp(-(((ms-(i ? 310 : 244))/58)**2));
    return {...point(i ? exit : entry),angle:angle+sign*.14,sign,alpha,flash,
      radius:r*(.36+.64*alpha+.12*flash)};
  }
  function comet(i,ms) {
    const out=clamp((ms-294)/(hit-294));
    const hi=i ? exit+(1-exit)*out*(1.32-.32*out) : entry*clamp((ms-60)/184)**1.5;
    const lo=i ? Math.max(exit,hi-.28+.28*clamp((ms-hit)/86)) : Math.max(0,hi-.245+clamp((ms-244)/65)*.24);
    return {lo,hi,head:point(hi),alpha:i ? bell(ms,291,317,hit,hit+80) : bell(ms,50,104,232,292)};
  }
  return {dx,dy,angle,bow,r,entry,exit,hit,end,point,bell,gate,comet};
}

// 预绘和完整画布使用相同的星体、星芒和门环画法。
function createGlowTrailBrush(ctx,flare) {
  const white='#ffffff', tau=Math.PI*2;
  const clamp=t=>Math.max(0,Math.min(1,t));
  function stroke(path,ink,width,alpha) {
    if (alpha<=0) return;
    ctx.lineWidth=width;
    ctx.strokeStyle=ink;
    ctx.globalAlpha=clamp(alpha);
    if (path) ctx.stroke(path);
    else ctx.stroke();
  }
  function star(x,y,r,ink,alpha) {
    flare(x,y,4*r,4*r,ink,alpha*.45);
    flare(x,y,2*r,2*r,ink,alpha);
    spot(x,y,r,ink,alpha);
    spot(x,y,r*.58,white,alpha);
  }

  function spot(x,y,r,ink,alpha) {
    if (alpha<=0) return;
    ctx.beginPath();
    ctx.arc(x,y,r,0,tau);
    ctx.globalAlpha=clamp(alpha);
    ctx.fillStyle=ink;
    ctx.fill();
  }
  function glint(x,y,r,ink,alpha,ray=0) {
    if (alpha<=0) return;
    flare(x,y,5.8*r,5.8*r,ink,alpha*.5);
    flare(x,y,2.6*r,2.6*r,ink,alpha);
    spot(x,y,r,ink,alpha);
    spot(x,y,.69*r,white,alpha);
    if (ray) {
      flare(x,y,ray,1.8,ink,.9*alpha);
      flare(x,y,ray*.58,.85,white,.95*alpha);
      flare(x,y,1.05,ray*.59,white,.78*alpha);
    }
  }
  function ring(r,ink,dark,alpha) {
    flare(0,0,r*1.85,r*.88,ink,.45*alpha);
    flare(0,0,r*.91,r*.35,dark ? '#090912' : '#eeeef6',.93*alpha);
    const outer=new Path2D(), inner=new Path2D();
    outer.ellipse(0,0,r,r*.36,0,0,tau);
    inner.ellipse(0,0,r*.86,r*.36*.86,.04,0,tau);
    stroke(outer,ink,8,.13*alpha);
    stroke(outer,ink,3.5,.46*alpha);
    stroke(outer,ink,1.35,alpha);
    stroke(inner,ink,.8,.77*alpha);
  }
  return {stroke,star,spot,glint,ring};
}

// 每扇门只用底环和两张反向转动的圆弧。位图先在自身平面旋转，再沿门的短轴压扁。
function makeGlowPortalSprites({first,second,dark},sprite) {
  const colors=[first,second], white='#ffffff', pi=Math.PI;
  function tile(w,h,paint,anchor=w/2) {
    return sprite(w,h,anchor,ctx=>{
      const flare=createGlowFlare(ctx);
      ctx.lineCap='round';
      paint(ctx,createGlowTrailBrush(ctx,flare),flare);
    });
  }
  const rings=colors.map(ink=>tile(96,48,(_,brush,flare)=>{
    brush.ring(24,ink,dark,1);
    flare(0,0,39,3.2,ink,.58);
  }));
  const arcs=colors.map((ink,i)=>tile(72,72,(ctx,brush)=>{
    for (let j=0;j<2;j++) {
      ctx.beginPath();
      ctx.arc(0,0,24,j*pi,j*pi+2);
      brush.stroke(null,white,1.4,.87);
      brush.glint(j ? -24 : 24,0,1.65,j ? ink : colors[1-i],1);
    }
  }));
  const orbits=colors.map((ink,i)=>tile(76,76,(ctx,brush)=>{
    const accent=colors[1-i];
    for (let j=0;j<2;j++) {
      ctx.beginPath();
      ctx.arc(0,0,27.6,j*pi,j*pi+2.28);
      brush.stroke(null,j ? ink : accent,1.5,.8);
      ctx.beginPath();
      ctx.arc(0,0,17.3,j*pi,j*pi+1.55);
      brush.stroke(null,accent,1.8,.78);
    }
    for (let j=0;j<32;j++) {
      const a=j*2.4, r=25+j*7%11;
      brush.spot(r*Math.cos(a),r*Math.sin(a),.6+j%3*.35,j%4 ? ink : accent,.42+j%5*.1);
    }
  }));
  // 星尘分两批穿过两扇门，中段不连接光带。
  const dust=colors.map((ink,i)=>tile(44,52,(ctx,brush)=>{
    for (let j=0;j<13;j++) {
      const x=(j*13+i*11)%35-17, y=(j*7+i*7)%31-21;
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x,y+2+j*7%11);
      brush.stroke(null,ink,.55+j%4*.23,.32+j%5*.09);
    }
  }));
  const tails=colors.map((ink,i)=>tile(132,18,(ctx,brush)=>{
    const tint=ctx.createLinearGradient(-128,0,0,0), size=i ? 2.25 : 2.05;
    tint.addColorStop(0,ink+'00');
    tint.addColorStop(.55,ink+'b0');
    tint.addColorStop(1,ink);
    ctx.beginPath();
    ctx.moveTo(-128,0);
    ctx.lineTo(0,0);
    brush.stroke(null,tint,size*6,.11);
    brush.stroke(null,tint,size*3.2,.24);
    ctx.beginPath();
    ctx.moveTo(-128,0);
    ctx.bezierCurveTo(-54,-.4,-26,-size*1.6,0,-size*.57);
    ctx.lineTo(0,size*.57);
    ctx.bezierCurveTo(-26,size*1.6,-54,.4,-128,0);
    ctx.globalAlpha=1;
    ctx.fillStyle=tint;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-46,0);
    ctx.lineTo(0,0);
    brush.stroke(null,white,.85,.8);
  },130));
  const heads=colors.map((ink,i)=>tile(52,52,(_,brush)=>brush.glint(0,0,i ? 4.05 : 3.65,ink,1,i ? 24 : 18)));
  const onset=tile(52,52,(ctx,brush)=>{
    ctx.beginPath();
    ctx.arc(0,0,24,0,2*pi);
    brush.stroke(null,first,1.4,.82);
    brush.glint(0,0,3,first,1,18);
  });
  return [...rings,...arcs,...orbits,...dust,...tails,...heads,onset];
}

// 只采样各层可见区间，保留两次穿门、闪光和命中的精确时刻。
function glowPortalFrames(plan,frame) {
  const route=glowPortalRoute(plan), {end,hit}=route;
  function sample(times,draw,step=24) {
    for (let i=1;i<times.length;i++) {
      const a=times[i-1], b=times[i], n=Math.ceil((b-a)/step);
      for (let j=0;j<n;j++) draw(a+(b-a)*j/n);
    }
    draw(times.at(-1));
  }
  for (let i=0;i<2;i++) {
    sample(i ? [176,283,310,452,end] : [50,182,244,340,506],ms=>{
      const g=route.gate(i,ms), s=g.radius/24, spin=ms*.011*g.sign;
      frame(i,ms/end,g.x,g.y,g.angle,s,s,g.alpha);
      frame(i+2,ms/end,g.x,g.y,g.angle,s,s*.36,g.alpha,spin);
      frame(i+4,ms/end,g.x,g.y,g.angle+.08,s,s*.36,g.alpha,-.72*spin);
    });
    const start=209+i*120;
    sample([start,start+80.5,start+161],ms=>{
      const t=(ms-start)/161, p=route.point(route.entry+(route.exit-route.entry)*t);
      frame(i+6,ms/end,p.x,p.y,route.angle,route.r/24,1,t===1 ? 0 : Math.sin(Math.PI*t)**2);
    });
    sample(i ? [291,294,317,hit,hit+80] : [50,60,104,232,244,292],ms=>{
      const {lo,hi,head,alpha}=route.comet(i,ms), tail=route.point(lo);
      const dx=head.x-tail.x, dy=head.y-tail.y;
      const angle=hi>lo ? Math.atan2(dy,dx) : Math.atan2(route.dy,route.dx-Math.PI*route.bow*Math.cos(Math.PI*hi));
      frame(i+8,ms/end,head.x,head.y,angle,Math.hypot(dx,dy)/128,1,hi>lo ? alpha : 0);
      frame(i+10,ms/end,head.x,head.y,0,1,1,alpha);
    },15);
  }
  sample([0,64,85,174,199],ms=>{
    const s=(plan.buttonRadius+1+(1-Math.max(0,1-ms/174)**3)*8)/24;
    frame(12,ms/end,plan.x,plan.cy,0,s,s,route.bell(ms,0,64,85,199));
  });
  return hit/end;
}

function createGlowTrailPainter(ctx,config,mark,flare,clamp) {
  const {palette,burstDuration}=config;
  const {first,second}=palette;
  const white='#ffffff', pi=Math.PI, tau=2*pi;
  const {stroke,star,spot,glint,ring}=createGlowTrailBrush(ctx,flare);
  const mix=(a,b,t)=>a+(b-a)*t;
  // 两段尾迹依次绘制。采样点和返回路径共用一份缓冲，星尘短线直接描在当前路径上。
  const segments=24, sample={}, other=new Float64Array((segments+1)*2);
  const seeds=Array.from({length:75},(_,i)=>{
    const n=Math.sin(i*134.123+876)*942.132;
    return n-Math.floor(n);
  });
  function portal({x,y,radius:r,angle,alpha,sign,flash},ink,accent,ms) {
    if (alpha<=0 || r<.2) return;
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ring(r,ink,palette.dark,alpha);
    function orbit(size,tilt,from,to,width,color,opacity) {
      ctx.beginPath();
      ctx.ellipse(0,0,r*size,r*.36*size,tilt,from,to);
      stroke(null,color,width,opacity*alpha);
    }
    const angle0=ms*.011*sign;
    for (let i=0;i<2;i++) {
      const a=angle0+i*pi, b=-.72*angle0+i*pi;
      orbit(1.15,.08,b,b+2.28,1.1,i ? ink : accent,.8);
      orbit(.99,0,a,a+2,.95,white,.87);
      orbit(.72,-.09,b,b+1.55,1.4,accent,.78);
      glint(Math.cos(a)*r,Math.sin(a)*r*.36,1.65,i ? ink : accent,alpha);
    }
    for (let i=0;i<32;i++) {
      const a=seeds[i]*tau+ms*.0035*sign, radius=r*(1.05+seeds[i+7]*.45);
      spot(radius*Math.cos(a),radius*.36*Math.sin(a)+(seeds[i+9]-.5)*6,
        .42+seeds[i+10]*.65,i%4 ? ink : accent,alpha*(.5+.4*Math.sin(a+i*5)));
    }
    flare(0,0,r*1.62,3.2,ink,alpha*(.45+flash));
    flare(0,0,r*.9,1.3,white,alpha*flash);
    flare(0,0,5,r*1.34,ink,.72*alpha*flash);
    ctx.restore();
  }

  function jump(plan,route,ms) {
    if (ms<=0 || ms>=route.end) return;
    const {x,cy,endX,endY,buttonRadius}=plan;
    const {dx,dy,angle,bow,r,entry,exit,point:path,bell}=route;
    mark(Math.min(x,endX)-96,endY-2,Math.max(x,endX)+68,cy+68);

    const onset=bell(ms,0,64,85,199);
    if (onset>0) {
      ctx.beginPath();
      ctx.arc(x,cy,buttonRadius+1+(1-(1-clamp(ms/174))**3)*8,0,tau);
      stroke(null,first,1.4,onset*.82);
      glint(x,cy,3,first,onset,18);
    }
    portal(route.gate(0,ms),first,second,ms);
    portal(route.gate(1,ms),second,first,ms);
    const sin=Math.sin(angle), cos=Math.cos(angle);
    for (let i=0;i<26;i++) {
      const t=(ms-209-120*seeds[i+3])/161;
      if (t<=0 || t>=1) continue;
      const loc=path(mix(entry,exit,t),sample), offset=(seeds[49+i]-.5)*r*1.48;
      const len=2+seeds[i]*11;
      ctx.beginPath();
      ctx.moveTo(loc.x+offset,loc.y-offset*.33);
      ctx.lineTo(loc.x+offset-sin*len,loc.y-offset*.33+cos*len);
      stroke(null,t<.49 ? first : second,.5+seeds[9+i]*.85,Math.sin(pi*t)**2*.68);
    }

    // 两段收尖的尾迹各自止于门口，中间只留下星尘。
    function comet({lo,hi,head,alpha},ink,size,radius,ray) {
      if (alpha<=0) return;
      if (hi-lo>.001) {
        const tail=path(lo,sample), rail=new Path2D(), core=new Path2D(), rim=new Path2D();
        const tint=ctx.createLinearGradient(tail.x,tail.y,head.x,head.y);
        tint.addColorStop(0,ink+'00');
        tint.addColorStop(.55,ink+'b0');
        tint.addColorStop(1,ink);
        for (let i=0;i<=segments;i++) {
          const u=i/segments,t=mix(lo,hi,u),p=path(t,sample);
          const vx=dx-pi*bow*Math.cos(pi*t);
          const v=size*(.14+u*u)*(.5+.68*Math.sin(pi*u))/Math.hypot(vx,dy);
          rail.lineTo(p.x,p.y);
          if (u>=.64) core.lineTo(p.x,p.y);
          rim.lineTo(p.x+dy*v,p.y-vx*v);
          other[2*i]=p.x-dy*v;
          other[2*i+1]=p.y+vx*v;
        }
        for (let i=other.length-2;i>=0;i-=2) rim.lineTo(other[i],other[i+1]);
        ctx.globalAlpha=alpha;
        ctx.fillStyle=tint;
        ctx.fill(rim);
        stroke(rail,tint,size*6,.11*alpha);
        stroke(rail,tint,size*3.2,.24*alpha);
        stroke(rail,tint,.8,alpha);
        stroke(core,white,.85,.8*alpha);
      }
      glint(head.x,head.y,radius,ink,alpha,ray);
    }
    comet(route.comet(0,ms),first,2.05,3.65,18);
    comet(route.comet(1,ms),second,2.25,4.05,24);
  }

  function impact(plan,after) {
    const {endX:x,endY:y}=plan;
    const u=clamp(after/burstDuration), fade=(1-u)**2;
    const spread=Math.min(plan.span,54)*(1-(1-u)**3);
    mark(x-66,y-18,x+66,y+50);
    for (const side of [-1,1]) {
      const ink=side<0 ? first : second;
      flare(x+side*spread*.56,y,23,8,ink,.92*fade);
      for (let i=0;i<4;i++) {
        const angle=.18+i*.37;
        const length=(.55+(i%2)*.25)*spread;
        star(x+side*length*Math.cos(angle),y+length*Math.sin(angle),1.25,ink,fade);
      }
    }
    flare(x,y,32,13,second,fade);
    flare(x,y,24,5,white,fade);
    flare(x,y,10,10,white,clamp(1-after/115));
  }

  // 只在滚动或布局变化时更新几何参数，兼容主线程原地更新 plan。
  let route, originX, originY, targetX, targetY;
  return function paint(plan,now,after) {
    const {x,cy,endX,endY,view}=plan;
    if (!plan.hybrid && (!route || x!==originX || cy!==originY || endX!==targetX || endY!==targetY)) {
      route=glowPortalRoute(plan);
      originX=x; originY=cy; targetX=endX; targetY=endY;
    }
    ctx.save();
    ctx.lineJoin=ctx.lineCap='round';
    ctx.beginPath();
    ctx.rect(view.left,endY-1,view.w,view.top+view.h-endY+1);
    ctx.clip();
    if (!plan.hybrid) jump(plan,route,route.hit*(now-plan.launch)/(plan.hit-plan.launch));
    if (after>=0) impact(plan,after);
    ctx.restore();
    return true;
  };
}
