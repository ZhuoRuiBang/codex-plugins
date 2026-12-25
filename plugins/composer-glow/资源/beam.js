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
  return { lengths, distance, initialSpeed, acceleration, natural, flight,
    amount, launchRate, trail, tailEnd };
}

// 主体关键帧和实时伴飞粒子按同一张弧长表取样。
function glowBeamPosition(beam,ms,span=1) {
  if (ms<=0) return 0;
  const { lengths,distance,initialSpeed,acceleration,natural,flight }=beam;
  const seconds=ms*(natural/flight)/1000;
  const s=span*(ms>=flight ? distance : seconds*(initialSpeed+.5*acceleration*seconds));
  if (s>=distance) return 1;
  const segments=lengths.length-1;
  let lo=0, hi=segments;
  while (hi-lo>1) {
    const mid=(lo+hi)>>1;
    if (lengths[mid]<s) lo=mid;
    else hi=mid;
  }
  return (lo+(s-lengths[lo])/(lengths[hi]-lengths[lo]))/segments;
}

function makeGlowBeamSprites({first,second,beam,center},sprite) {
  // 把伴飞粒子分成三簇，按前、中、后段错开。每簇共用一张小图和一条轨道。
  const colors=[first,second,beam,center];
  const strands=Array.from({length:3},(_,group)=>sprite(32,64,28,ctx=>{
    ctx.lineCap='round';
    for (let j=0;j<4;j++) {
      const i=group*4+j;
      const x=-((i*17)%11), y=Math.sin(i*2.4)*(.4+.6*((i*7)%11)/10)*30;
      ctx.strokeStyle=colors[j];
      ctx.lineWidth=i%3===0 ? 1.9 : 1.1;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-6-(i*5)%9,y*.92);ctx.stroke();
    }
  }));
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
    function glow(r,color) {
      const g=ctx.createRadialGradient(0,0,0,0,0,r);
      g.addColorStop(0,color);
      g.addColorStop(1,color+'00');
      ctx.fillStyle=g;
      ctx.fillRect(-r,-r,2*r,2*r);
    }
    glow(20,first);
    glow(10,center);
    ctx.lineJoin='round';
    ctx.strokeStyle=center;
    ctx.lineWidth=2.1;
    ctx.beginPath();ctx.moveTo(-1,-5);ctx.lineTo(5,0);ctx.lineTo(-1,5);ctx.stroke();
  });
  return [...strands,tail,head];
}

function glowBeamFrames(plan,{beam},frame) {
  const {x,cy,endX,endY}=plan, dx=endX-x, dy=endY-cy;
  const {flight,trail,amount,launchRate}=beam, split=flight/(flight+trail);
  const clamp=v=>Math.max(0,Math.min(1,v));
  const scale=(3+7*amount)*.12;
  for (let i=0;i<=32;i++) {
    const u=Math.min(1,i/24), fade=Math.max(0,(i-24)/8);
    const offset=split*u+(1-split)*fade, t=u*flight+fade*trail;
    const a=glowBeamPosition(beam,t), b=glowBeamPosition(beam,t-trail);
    const hx=x+glowBeamX(dx,a), hy=cy+dy*a;
    const vx=hx-x-glowBeamX(dx,b), vy=dy*(a-b);
    const angle=Math.atan2(dy*.004,glowBeamX(dx,a+.002)-glowBeamX(dx,a-.002));
    frame(3,offset,hx,hy,a>b ? Math.atan2(vy,vx) : angle,Math.hypot(vx,vy)/240,scale,clamp(t/14)*(1-fade));
    frame(4,offset,hx,hy,angle,scale,scale,1-clamp(fade*trail/Math.min(trail,60)));
    // 伴飞粒子也沿弧长表加速，只取一半采样点。拖尾随局部速度拉长，横向随字数展开。
    if (i%2) continue;
    for (let j=0;j<3;j++) {
      const lag=j*34/launchRate, span=.88-j*.24;
      const v=clamp((t-lag)/(flight+55/launchRate));
      const p=glowBeamPosition(beam,v*flight,span);
      const prev=glowBeamPosition(beam,v*flight-(10+12*amount)/launchRate,span);
      const px=glowBeamX(dx,p), tx=px-glowBeamX(dx,prev), ty=dy*(p-prev);
      const length=Math.min(2,.35+Math.hypot(tx,ty)/10);
      const spread=.35+(.15+.8*amount)*Math.sin(v*1.8);
      frame(j,offset,x+px,cy+dy*p,p>prev ? Math.atan2(ty,tx) : angle,length,spread,
        Math.sin(v*Math.PI)*.88*(1-fade));
    }
  }
  return split;
}

function createGlowBeamPainter(ctx, { palette, beam }, mark, flare, clamp) {
  const { flight, amount, launchRate, trail, tailEnd }=beam;
  const positionAt=(ms,span)=>glowBeamPosition(beam,ms,span);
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
    const { x:ox,cy:oy,endX,endY,pad }=plan;
    if (!plan.hybrid && sinceImpact<tailEnd) {
      // 保留原弧长表的加速进度，光头、拖尾和伴飞粒子一起映射到当前两端。
      const dx=endX-ox, travel=oy-endY;
      const pathX=p=>glowBeamX(dx,p), pathY=p=>-travel*p;
      const t=glowFlightProgress(plan,now)*flight+Math.max(0,sinceImpact);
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
