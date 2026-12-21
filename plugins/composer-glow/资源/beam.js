'use strict';

// 经典光束按弧长加速。以按钮顶端为原点，每条消息只计算一次弧长表。
function glowBeamX(dx,p) {
  return dx*p*p*(2.55-1.55*p)+128*p*p*(1-p)*(1-p);
}

function glowBeamTime(distance,initialSpeed,acceleration) {
  const impactSpeed=Math.sqrt(initialSpeed**2+2*acceleration*distance);
  return 2000*distance/(initialSpeed+impactSpeed);
}

function planGlowBeam(count,dx,travel) {
  const q=2/Math.PI*Math.atan(Math.sqrt(count/14)), amount=q*1.2;
  const segments=64, lengths=new Float64Array(segments+1);
  for (let i=1;i<=segments;i++) {
    const step=glowBeamX(dx,i/segments)-glowBeamX(dx,(i-1)/segments);
    lengths[i]=lengths[i-1]+Math.hypot(step,travel/segments);
  }
  const distance=lengths[segments];
  // 保留起步速度，单独降低加速度。拖尾仍按发射倍率采样。
  const launchRate=1.7;
  const initialSpeed=360*launchRate, acceleration=(2200+1200*q)*launchRate**2*.88;
  // 短程也要看清起步和加速。把整条运动曲线拉到至少 180ms，光头和拖尾共用同一时钟。
  const natural=glowBeamTime(distance,initialSpeed,acceleration);
  const flight=Math.max(180,natural);
  const trail=(34+80*amount+42*Math.log2(1+count/24))/launchRate;
  const tailEnd=Math.max(trail,155/launchRate);
  return { dx, travel, lengths, distance, initialSpeed, acceleration, natural, flight,
    amount, launchRate, trail, tailEnd };
}

// 绘制线程和兼容模式共用这套光束、伴飞粒子和扇形火花。
function createGlowBeamPainter(ctx, { palette, beam }, mark, flare, clamp) {
  const { dx, travel, lengths, distance, initialSpeed, acceleration, natural, flight,
    amount, launchRate, trail, tailEnd }=beam;
  const segments=lengths.length-1;
  const pathX=p=>glowBeamX(dx,p), pathY=p=>-travel*p;
  function distanceAt(ms) {
    if (ms>=flight) return distance;
    const seconds=ms*(natural/flight)/1000;
    return seconds*(initialSpeed+.5*acceleration*seconds);
  }
  function positionAt(ms,span=1) {
    if (ms<=0) return 0;
    const s=span*distanceAt(ms);
    if (s>=distance) return 1;
    let lo=0, hi=segments;
    while (hi-lo>1) {
      const mid=(lo+hi)>>1;
      if (lengths[mid]<s) lo=mid;
      else hi=mid;
    }
    return (lo+(s-lengths[lo])/(lengths[hi]-lengths[lo]))/segments;
  }
  const { first:blue, second:violet, beam:indigo, center:white }=palette;
  const colors=[blue,violet,indigo,white];
  const sparkCount=10+Math.round(amount*8);
  const sparks=Array.from({length:sparkCount},(_,i)=>{
    const theta=(i+.35)*Math.PI/sparkCount;
    const power=.55+((i*7)%13)/27, x=Math.cos(theta)*power;
    return { x, dy:Math.sin(theta)*(20+21*amount)*power,
      ink:i%3===0?white:x<0?blue:violet, size:i%3===0?1.75:1.15 };
  });
  function scatter(ms,span) {
    const t=clamp(ms/335), energy=1-t;
    flare(0,0,span*(.5+t),12+10*t,violet,.88*energy*energy);
    flare(0,0,span,5,blue,energy*energy);
    flare(0,0,20,9,white,1-clamp(ms/130));
    ctx.lineCap='round';
    const p=1-energy**3, tail=Math.max(0,p-.29*energy), drop=5*t*t;
    ctx.globalAlpha=energy**1.45;
    for (const {x,dy,ink,size} of sparks) {
      const dx=x*span;
      ctx.strokeStyle=ink;
      ctx.lineWidth=size;
      ctx.beginPath();
      ctx.moveTo(dx*tail,dy*tail+drop);
      ctx.lineTo(dx*p,dy*p+drop);
      ctx.stroke();
    }
  }
  // 四层光束共用中线和宽度曲线，每帧只采样一次，保留原来的 24 段曲线。
  const steps=24, xs=new Float64Array(steps+1), ys=new Float64Array(steps+1);
  const shape=Float64Array.from(xs,(_,i)=>Math.sin(i/steps*Math.PI)*(1.2-.85*i/steps));
  function ribbon(half,ink,alpha,bend=0) {
    ctx.globalAlpha=clamp(alpha);ctx.fillStyle=ink;
    ctx.beginPath();
    ctx.moveTo(xs[0],ys[0]);
    for (let side=-1;side<=1;side+=2) {
      let prevX,prevY;
      for (let i=1;i<=steps;i++) {
        const k=side<0?i:steps-i;
        const x=xs[k]+shape[k]*(bend+side*half), y=ys[k];
        if (i>1) ctx.quadraticCurveTo(prevX,prevY,(prevX+x)/2,(prevY+y)/2);
        prevX=x; prevY=y;
      }
      ctx.lineTo(prevX,prevY);
    }
    ctx.fill();
  }
  const strands=Array.from({length:4+Math.round(13*amount)},(_,i)=>({
    dx:Math.sin(i*2.4)*(.4+.6*((i*7)%11)/10)*(9+26*amount),
    lag:((i*17)%89)/launchRate, span:.34+((i*29)%57)/100,
    ink:colors[i%4], size:i%3===0?1.9:1.1
  }));

  const half=(3+7*amount)*1.2;
  // 覆盖最宽的光带、光头和描边。伴飞粒子另外计入两个端点。
  const margin=half*3+2;
  const strandDuration=flight+55/launchRate, strandTrail=(10+12*amount)/launchRate;
  return function paintBeam(plan,now,sinceImpact) {
    const { endX,endY,fromX,fromY,pad }=plan;
    if (sinceImpact<tailEnd) {
      // 落点移动时只平移余下轨迹，保留原来弧线上的加速进度和尾迹长度。
      const p=glowFlightProgress(plan,now), u=plan.progress+(1-plan.progress)*p;
      const t=u*flight+Math.max(0,sinceImpact);
      const ox=fromX+(endX-fromX)*p-dx*u, oy=fromY+(endY-fromY)*p+travel*u;
      ctx.save();
      ctx.translate(ox,oy);
      // 用过去的位置画拖尾，速度越快，光束越长。撞击当帧交给卡片分流。
      const a=positionAt(t), hx=pathX(a), y=pathY(a);
      const tail=positionAt(t-trail);
      const dissolve=1-clamp(sinceImpact/trail);
      let left=hx, right=hx, bottom=pathY(tail);
      ctx.lineCap='round';
      for (const s of strands) {
        const v=(t-s.lag)/strandDuration;
        if (v<=0 || v>=1) continue;
        const p=positionAt(v*flight,s.span), prev=positionAt(v*flight-strandTrail,s.span);
        const shift=s.dx*Math.sin(v*1.8), px=pathX(p)+shift;
        const tx=pathX(prev)+shift-s.dx*.08, ty=pathY(prev);
        left=Math.min(left,px,tx);
        right=Math.max(right,px,tx);
        bottom=Math.max(bottom,ty);
        ctx.globalAlpha=Math.sin(v*Math.PI)*.88;
        ctx.strokeStyle=s.ink;ctx.lineWidth=s.size;
        ctx.beginPath();ctx.moveTo(px,pathY(p));ctx.lineTo(tx,ty);ctx.stroke();
      }
      if (a>tail && dissolve>0) {
        for (let i=0;i<=steps;i++) {
          const p=a+(tail-a)*i/steps;
          xs[i]=pathX(p);
          ys[i]=pathY(p);
          left=Math.min(left,xs[i]);
          right=Math.max(right,xs[i]);
        }
        ribbon(half*2.3,indigo,.12*dissolve);
        ribbon(half*1.42,violet,.67*dissolve,5*amount);
        ribbon(half,blue,.98*dissolve,-4*amount);
        ribbon(half*.42,white,dissolve);
      }
      const core=clamp(-y/24)*(1-clamp(sinceImpact/60));
      flare(hx,y,half*2,half*2,blue,.85*core);
      flare(hx,y,half*.95,half,white,core);
      ctx.save();
      ctx.translate(hx,y);
      ctx.rotate(Math.atan2(pathX(a+.002)-pathX(a-.002),.004*travel));
      ctx.strokeStyle=white;ctx.lineWidth=2.1;ctx.globalAlpha=1-clamp((a-.65)/.35);ctx.lineJoin='round';
      ctx.beginPath();ctx.moveTo(-5,1);ctx.lineTo(0,-5);ctx.lineTo(5,1);ctx.stroke();
      ctx.restore();
      ctx.restore();
      // 光头总在拖尾和伴飞粒子上方。只清除这一帧经过的区域，避免逐帧擦除整个航程。
      mark(ox+left-margin,oy+y-margin,ox+right+margin,oy+bottom+margin);
    }
    if (sinceImpact>=0 && sinceImpact<335) {
      mark(endX-pad,endY-24,endX+pad,endY+58);
      ctx.save();
      ctx.translate(endX,endY);
      scatter(sinceImpact,plan.span);
      ctx.restore();
    }
    return true;
  };
}
