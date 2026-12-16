'use strict';

// 直接沿用蓄力演示的 launch，只有起止节点、取色、滚动跟随和清理交给插件。
function launchGlowFlight(source, getBubble, count, palette, arrive, done, factor=1) {
  const bubble=getBubble();
  const canvas=document.createElement('canvas');
  canvas.className='cg-flight';
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d');
  let frame,timeout,reveal,stopped=false;
  function stop() {
    if (stopped) return;
    stopped=true;
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    reveal?.cancel();
    canvas.width=canvas.height=1;
    canvas.remove();
    done();
  }
  const clamp=v=>Math.max(0,Math.min(1,v));
  const intensity=count=>2/Math.PI*Math.atan(Math.sqrt(count/14));
  const settings={strength:120};
  const q=intensity(count);
  const card=bubble.getBoundingClientRect(), scene=bubble.closest('[data-cg-scene]');
  // 演示直接使用原画布边界；真实窗口中消息可能不靠右，确保画布覆盖按钮和气泡。
  const rect=scene ? scene.getBoundingClientRect() : {
    top:card.bottom-53, right:Math.max(card.right,source.right+20)
  };
  const height=Math.floor(source.top-rect.top), cy=height-1, endY=card.bottom-rect.top;
  if (!ctx || cy<=endY) {
    frame=requestAnimationFrame(()=>{ arrive(); stop(); });
    return stop;
  }
  const width=Math.ceil((scene ? card.width : rect.right-Math.min(card.left,source.left-20))+20);
  const scale=Math.min(3,Math.max(2,Math.ceil((devicePixelRatio || 1)*1.5)),
    Math.sqrt(1400000/(width*height)),4096/Math.max(width,height));
  const left=rect.right+8-width, x=source.left+source.width/2-left, endX=card.left+card.width/2-left;
  const travel=cy-endY;
  const pathX=p=>x+(endX-x)*p*p*(2.55-1.55*p)+128*p*p*(1-p)*(1-p);
  const pathY=p=>cy-travel*p;
  // 每次发送只量一次弧长，让光束在转弯时也沿路径持续加速。
  const segments=64, lengths=new Float64Array(segments+1);
  for (let i=1;i<=segments;i++) {
    const dx=pathX(i/segments)-pathX((i-1)/segments);
    lengths[i]=lengths[i-1]+Math.hypot(dx,travel/segments);
  }
  const distance=lengths[segments];
  // 保留起步速度，单独降低加速度。拖尾仍按发射倍率采样。
  const launchRate=1.7;
  const initialSpeed=360*launchRate, acceleration=(2200+1200*q)*launchRate**2*.88;
  const impactSpeed=Math.sqrt(initialSpeed**2+2*acceleration*distance);
  // 短程也要看清起步和加速。把整条运动曲线拉到至少 180ms，光头和拖尾共用同一时钟。
  const natural=2000*distance/(initialSpeed+impactSpeed);
  const flight=Math.max(180,natural);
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
  canvas.width=Math.ceil(width*scale);
  canvas.height=Math.ceil(height*scale);
  Object.assign(canvas.style, {
    position:'fixed', left:left+'px', top:rect.top+'px', width:width+'px', height:height+'px',
    pointerEvents:'none', zIndex:'2147483645', maxWidth:'none', maxHeight:'none', contain:'strict'
  });
  document.body.append(canvas);
  ctx.scale(canvas.width/width,canvas.height/height);
  const { first:blue, second:violet, beam:indigo, center:white }=palette;
  const colors=[blue,violet,indigo,white];
  const amount=q*settings.strength/100;
  const trail=(34+80*amount+42*Math.log2(1+count/24))/launchRate;
  const fade=flight+Math.max(335,trail);
  const lead=flight*.62, settle=340, duration=lead+settle;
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
  function flare(px,py,rx,ry,ink,alpha) {
    if (alpha<=0 || rx<=0 || ry<=0) return;
    ctx.save();
    ctx.translate(px,py); ctx.scale(rx,ry);
    ctx.globalAlpha=clamp(alpha);
    const g=ctx.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,ink);g.addColorStop(1,'transparent');
    ctx.fillStyle=g;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  function scatter(ms) {
    const t=clamp(ms/335), energy=1-t;
    const span=Math.min(card.width*.44,38+32*amount);
    flare(0,0,span*(.5+t),12+10*t,violet,.88*energy*energy);
    flare(0,0,span,5,blue,energy*energy);
    flare(0,0,20,9,white,1-clamp(ms/130));
    ctx.lineCap='round';
    const n=10+Math.round(amount*8);
    for (let i=0;i<n;i++) {
      const theta=(i+.35)*Math.PI/n;
      const power=.55+((i*7)%13)/27;
      const dx=Math.cos(theta)*span*power, dy=Math.sin(theta)*(20+21*amount)*power;
      const p=1-energy**3, tail=Math.max(0,p-.29*energy);
      ctx.strokeStyle=i%3===0?white:dx<0?blue:violet;
      ctx.globalAlpha=energy**1.45;
      ctx.lineWidth=i%3===0?1.75:1.15;
      ctx.beginPath();
      ctx.moveTo(dx*tail,dy*tail+5*t*t);
      ctx.lineTo(dx*p,dy*p+5*t*t);
      ctx.stroke();
    }
  }
  function ribbon(head,tail,half,ink,alpha,bend=0) {
    if (head<=tail || alpha<=0) return;
    ctx.globalAlpha=clamp(alpha);ctx.fillStyle=ink;
    ctx.beginPath();
    ctx.moveTo(pathX(head),pathY(head));
    const steps=24;
    for (const side of [-1,1]) {
      let prevX,prevY;
      for (let i=1;i<=steps;i++) {
        const k=side<0?i/steps:1-i/steps, p=head+(tail-head)*k;
        const envelope=Math.sin(k*Math.PI)*(1.2-.85*k);
        const x=pathX(p)+envelope*(bend+side*half), y=pathY(p);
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
  let last, t=0, shiftX=0, shiftY=0, delivered=false, dirtyHeight=height;
  function advance(dt,dx,dy) {
    const moveX=dx-shiftX, moveY=dy-shiftY;
    if (t>=flight || Math.hypot(moveX,moveY)<.01) {
      t+=dt;
      shiftX=dx;
      shiftY=dy;
      return;
    }
    // 已飞过的距离不受滚动影响。只把目标的位移分给剩余路程，目标变远就延长飞行。
    const p=positionAt(t), rx=endX-pathX(p), ry=endY-pathY(p);
    const extra=Math.max(0,Math.hypot(rx+moveX,ry+moveY)-Math.hypot(rx,ry));
    const covered=distanceAt(t), remaining=Math.max(.001,distance-covered);
    t+=dt*remaining/(remaining+extra);
    const step=t>=flight ? 1 : clamp((distanceAt(t)-covered)/remaining);
    shiftX+=moveX*step;
    shiftY+=moveY*step;
  }
  function paint(now) {
    if (stopped || document.hidden) return stop();
    const target=getBubble();
    if (!target || target.closest('[data-codex-inactive-chat-pane], [inert], [aria-hidden="true"]')) return stop();
    const live=target.getBoundingClientRect();
    if (!live.width || !live.height || live.bottom<=0 || live.bottom>innerHeight ||
        live.right<=0 || live.left>=innerWidth) return stop();
    // 宿主提交消息时可能有一帧长布局，不把首次绘制前的等待算进飞行时间。
    const dt=last==null?0:Math.max(0,now-last)/factor;
    last=now;
    advance(dt,live.left+live.width/2-(left+endX),live.bottom-card.bottom);
    const sinceImpact=t-flight;
    if (shiftX || shiftY || canvas.style.transform) {
      canvas.style.transform='translate('+shiftX+'px,'+shiftY+'px)';
    }
    if (!delivered) {
      reveal.currentTime=t*factor;
      if (sinceImpact>=0) { delivered=true; reveal.play(); arrive(); }
    }
    if (t>=fade) return stop();
    ctx.clearRect(0,0,width,dirtyHeight);
    if (sinceImpact<Math.max(trail,155/launchRate)) {
      // 用过去的位置画拖尾，速度越快，光束越长。撞击当帧交给卡片分流。
      const a=positionAt(t), hx=pathX(a), y=pathY(a);
      const tail=positionAt(t-trail);
      const dissolve=1-clamp(sinceImpact/trail);
      for (const s of strands) {
        const v=clamp((t-s.lag)/(flight+55/launchRate));
        if (v<=0 || v>=1) continue;
        const p=positionAt(v*flight,s.span), px=pathX(p)+s.dx*Math.sin(v*1.8), py=pathY(p);
        const prev=positionAt(v*flight-(10+12*amount)/launchRate,s.span);
        ctx.globalAlpha=Math.sin(v*Math.PI)*.88;
        ctx.strokeStyle=s.ink;ctx.lineWidth=s.size;ctx.lineCap='round';
        ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px+pathX(prev)-pathX(p)-s.dx*.08,pathY(prev));ctx.stroke();
      }
      const half=(3+7*amount)*1.2;
      ribbon(a,tail,half*2.3,indigo,.12*dissolve);
      ribbon(a,tail,half*1.42,violet,.67*dissolve,5*amount);
      ribbon(a,tail,half,blue,.98*dissolve,-4*amount);
      ribbon(a,tail,half*.42,white,dissolve);
      const core=clamp((cy-y)/24)*(1-clamp(sinceImpact/60));
      flare(hx,y,half*2,half*2,blue,.85*core);
      flare(hx,y,half*.95,half,white,core);
      ctx.save();
      ctx.translate(hx,y);
      ctx.rotate(Math.atan2(pathX(a+.002)-pathX(a-.002),.004*travel));
      ctx.strokeStyle=white;ctx.lineWidth=2.1;ctx.globalAlpha=1-clamp((a-.65)/.35);ctx.lineJoin='round';
      ctx.beginPath();ctx.moveTo(-5,1);ctx.lineTo(0,-5);ctx.lineTo(5,1);ctx.stroke();
      ctx.restore();
    } else dirtyHeight=Math.ceil(endY+58);
    if (delivered && sinceImpact<335) {
      ctx.save();
      ctx.translate(endX,endY);
      scatter(sinceImpact);
      ctx.restore();
    }
    ctx.globalAlpha=1;
    frame=requestAnimationFrame(paint);
  }
  frame=requestAnimationFrame(paint);
  timeout=setTimeout(stop,(fade+1400)*factor);
  return stop;
}
