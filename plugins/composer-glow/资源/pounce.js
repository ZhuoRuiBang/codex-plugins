'use strict';

const glowPounceTiming={tap:552,finish:648};

// 用气泡底边中心作为原点。单字靠近中间，长句只占右端一小段。
function glowPounceLayout(rect,width,height) {
  const above=rect.top, below=height-rect.bottom;
  const side=above<54 && below>above ? -1 : 1;
  const scale=Math.max(0,Math.min(1,.61+rect.width*.0036,
    (Math.max(above,below)-2)/52,width/190));
  const mid=rect.left+rect.width/2;
  const right=rect.right-Math.min(rect.width*.72,68*scale);
  const anchor=Math.min(width-65*scale,Math.max(87*scale,right));
  const reach=Math.min(158,82+Math.max(0,rect.width-100)*.42,
    anchor/(scale || 1)-13);
  return {dx:anchor-mid,dy:side===1 ? -rect.height : 0,side,scale,reach};
}

function glowPounceBounds({endX,endY,pounce:{dx,dy,scale,reach,side}}) {
  const x=endX+dx,y=endY+dy;
  return {left:Math.floor(x-(reach+13)*scale-3),right:Math.ceil(x+65*scale+3),
    top:Math.floor(y-(side===1 ? 52 : 7)*scale-3),
    bottom:Math.ceil(y+(side===1 ? 7 : 52)*scale+3)};
}

function glowPounceEase(a,b,t) {
  const u=Math.max(0,Math.min(1,(t-a)/(b-a)));
  return u*u*(3-2*u);
}

// 拍到星星的瞬间是全程的 46%。出爪前星星向猫靠近，出爪后沿抛物线飞走。
function glowPounceStar({endX,endY,pounce:{dx,dy,scale,side,reach}},t) {
  const rise=glowPounceEase(.015,.21,t), approach=glowPounceEase(.15,.46,t);
  const u=Math.max(0,Math.min(1,(t-.46)/.385));
  const lift=4*u*(1-u);
  const x=-71+21*approach-(reach-50)*u;
  const y=-2-25*rise+11*approach-25*lift+8*u;
  const size=rise*(1-glowPounceEase(.7,.85,t));
  return {x:endX+dx+x*scale,y:endY+dy+y*scale*side,
    scale:scale*size*(1+.15*Math.sin(Math.PI*rise)+.17*Math.sin(u*Math.PI*2)),
    angle:side*(-.78+.93*rise-.46*approach-4.7*u),alpha:size};
}

function paintGlowPounceStar(ctx,dark) {
  ctx.save();
  ctx.lineJoin='round';
  ctx.beginPath();
  for (let i=0;i<10;i++) {
    const a=i*Math.PI/5,r=i%2 ? 4.45 : 8.1;
    ctx.lineTo(r*Math.sin(a),-r*Math.cos(a));
  }
  ctx.closePath();
  ctx.lineWidth=2.4;
  ctx.strokeStyle=dark ? '#ffac39' : '#b8662c';
  ctx.stroke();
  const gold=ctx.createLinearGradient(-3,-7,3,8);
  gold.addColorStop(0,'#fff4a5');
  gold.addColorStop(.52,'#ffdb53');
  gold.addColorStop(1,'#ff9e26');
  ctx.fillStyle=gold;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-2.1,-2.2,1.9,.88,-.4,0,Math.PI*2);
  ctx.fillStyle='#fff9d0';
  ctx.fill();
  ctx.restore();
}

function createGlowPouncePainter(ctx,{palette,burstDuration,factor},mark) {
  const ease=glowPounceEase;
  const ink='#352b30', black='#50454b', cream='#fff4db', orange='#f79b49', peach='#fa9484';
  const outline=palette.dark ? '#36282b' : '#593c33';
  const head=new Path2D('M-20 -5 C-21 -10 -21 -18 -19 -20 Q-17 -22 -8 -15 Q-1 -17 7 -15 Q16 -22 18 -20 Q20 -19 20 -5 C26 8 16 15 -1 15 C-18 15 -27 8 -20 -5 Z');
  const back=new Path2D('M2 -9 C11 -22 19 -29 34 -26 C45 -24 50 -17 48 -8 Q47 -1 41 2 L3 4 Z');
  // 花纹、五官和星芒只随坐标系移动，整次发射共用路径。
  const leftPatch=new Path2D('M-24 -24 H-3 Q-5 -3 -16 -3 Q-22 -3 -24 1Z');
  const rightPatch=new Path2D('M2 -23 H25 V3 Q11 5 7 -4 Q3 -12 2 -23Z');
  const chin=new Path2D('M-23 3 Q-13 17 20 8 Q16 20 -21 17Z');
  const leftEar=new Path2D('M-17 -16 Q-16 -17 -12 -13 L-17 -10Z');
  const rightEar=new Path2D('M12 -13 L17 -16 L17 -10Z');
  const mouth=new Path2D('M0 1 Q-1 4 -3.5 2.4 M0 1 Q1 4 3.5 2.4');
  const nose=new Path2D('M-1.9 -1 Q0 -2 1.9 -1 Q.9 1.6 0 1.6 Q-.9 1.6 -1.9 -1Z');
  const paw=new Path2D('M-7 0 C-8 -8 7 -9 7 -1 Q8 5 1 5 Q-6 5 -7 0Z');
  const toes=new Path2D('M-2 4.4 L-2.5 2.2 M2.5 4.3 L2 2.2');
  const sparkle=new Path2D('M0 -1 Q.11 -.14 .8 0 Q.12 .1 0 1 Q-.11 .13 -.8 0 Q-.12 -.13 0 -1Z');
  const whiskers=new Path2D('M-17 3L-24.5 2M-17 6L-23 8.5M17 3L24.5 2M17 6L23 8.5');
  function fill(path,color,stroke=0) {
    ctx.fillStyle=color;
    ctx.fill(path);
    if (stroke) {
      ctx.lineWidth=stroke;
      ctx.strokeStyle=outline;
      ctx.stroke(path);
    }
  }
  function oval(x,y,rx,ry,color,angle=0) {
    ctx.beginPath();
    ctx.ellipse(x,y,rx,ry,angle,0,Math.PI*2);
    ctx.fillStyle=color;
    ctx.fill();
  }
  function line(path,color,width) {
    ctx.lineWidth=width;
    ctx.strokeStyle=color;
    ctx.stroke(path);
  }
  function tail(t,swat) {
    const curl=4*Math.sin(7*t-1)-5*swat;
    const path=new Path2D();
    path.moveTo(40,-7);
    path.bezierCurveTo(67,-2,62+curl,-25,53+curl,-30);
    path.bezierCurveTo(45+curl,-35,49+curl,-43,56+curl,-41);
    line(path,outline,10.5);
    line(path,orange,8);
    ctx.save();
    ctx.setLineDash([6,13]);
    ctx.lineDashOffset=-14;
    ctx.lineCap='butt';
    line(path,'#c36233',8);
    ctx.restore();
    const tip=new Path2D();
    tip.moveTo(50+curl,-38);
    tip.quadraticCurveTo(52+curl,-42,56+curl,-41);
    line(tip,cream,8);
  }
  function body() {
    fill(back,cream,1.4);
    ctx.save();
    ctx.clip(back);
    oval(25,-24,10,13,black,-.35);
    oval(44,-18,9,13,orange,-.6);
    oval(28,3,26,8,'#edc8a4');
    ctx.restore();
  }
  function face(t,watch) {
    fill(head,cream);
    ctx.save();
    ctx.clip(head);
    // 两侧花色错开，鼻梁处留白。
    fill(leftPatch,orange);
    fill(rightPatch,black);
    fill(chin,'#f3d5b2');
    ctx.restore();
    line(head,outline,1.5);
    fill(leftEar,peach);
    fill(rightEar,peach);
    const blink=ease(.495,.53,t)-ease(.55,.61,t)+ease(.81,.88,t);
    for (const side of [-1,1]) {
      const x=side*8.2-2.3-watch*1.1;
      const y=1.3-.8*watch;
      oval(x+side*3.6,5.4,3,1.55,'#faafa0');
      if (blink<.81) {
        ctx.save();
        ctx.translate(x,y);
        ctx.scale(1,1-blink*.91);
        oval(0,0,2.45,3.05,ink);
        oval(-.7,-1.1,.82,.89,'#fffcf2');
        ctx.restore();
      } else {
        const shut=new Path2D();
        shut.moveTo(x-2.6,y+.8);
        shut.quadraticCurveTo(x,y-1.8,x+2.6,y+.8);
        line(shut,ink,1.55);
      }
    }
    line(whiskers,'#966d5b',1);
    ctx.save();
    ctx.translate(-3.5-watch,4.2);
    line(mouth,ink,1.15);
    fill(nose,'#ca6458');
    ctx.restore();
  }
  function paws(lift,strike) {
    const x=-14-10*lift-13*strike,y=-2-13*lift-4*strike;
    const arm=new Path2D();
    arm.moveTo(-10,-2);
    arm.quadraticCurveTo(x*.8,1-4*lift,x,y);
    line(arm,outline,10.6);
    line(arm,cream,8.2);
    // 爪子抬起时才露出肉垫。
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-.64*lift);
    oval(0,0,7,6.35,outline);
    oval(0,0,5.7,5.1,cream);
    if (lift>.08) {
      ctx.globalAlpha*=lift;
      oval(0,.97,2.65,1.9,peach);
      for (const i of [-1,0,1]) oval(i*2.73,-2.6+Math.abs(i)*.86,.95,1.1,peach);
    }
    ctx.restore();
    ctx.save();
    ctx.translate(13,-.85);
    fill(paw,cream,1.4);
    line(toes,'#c69775',.95);
    ctx.restore();
  }
  function kitten(t) {
    const show=ease(.035,.245,t)-ease(.8,.995,t);
    if (!show) return;
    const wind=ease(.245,.383,t)-ease(.39,.48,t);
    const strike=ease(.38,.463,t)-ease(.545,.735,t);
    const lift=ease(.23,.39,t)-.35*ease(.4,.46,t)-.65*ease(.55,.73,t);
    const watch=ease(.1,.35,t)-ease(.71,.9,t);
    const bob=2*Math.sin(Math.PI*ease(.08,.32,t));
    ctx.save();
    ctx.beginPath();
    ctx.rect(-55,-52,123,57);
    ctx.clip();
    const dip=47*(1-show);
    ctx.translate(2*wind-5*strike,dip);
    ctx.globalAlpha*=Math.min(1,show*2.4);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-51,-100,120,100-dip);
    ctx.clip();
    tail(t,strike);
    body();
    ctx.save();
    ctx.translate(-2*strike,-16-bob+2.5*wind-2.2*strike);
    ctx.rotate(.06+.145*wind-.135*strike-.15*ease(.62,.78,t));
    face(t,watch);
    ctx.restore();
    ctx.restore();
    if (dip<12) {
      ctx.globalAlpha*=1-ease(2,12,dip);
      paws(lift,strike);
    }
    ctx.restore();
  }
  function accent(x,y,r,color) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(r,r);
    fill(sparkle,color);
    ctx.restore();
  }
  function flecks(plan,t) {
    const spark=ease(.45,.49,t)-ease(.53,.635,t);
    if (spark>0) {
      const d=ease(.46,.645,t);
      for (const [x,y,r] of [[-48,-28,4.5],[-63,-9,3.7],[-57,-33,2.2]]) {
        accent(x+(x+50)*d*.48,y+(y+16)*d*.53,r*spark,'#ffdf89');
      }
    }
    // 微小的星屑沿上一刻的抛物线落下，不给气泡描边。
    for (let i=1;i<=3;i++) {
      const u=t-.031*i;
      if (u<.46 || u>.85) continue;
      const past=glowPounceStar(plan,u);
      const {dx,dy,scale,side}=plan.pounce;
      const x=(past.x-plan.endX-dx)/scale;
      const y=(past.y-plan.endY-dy)*side/scale;
      accent(x,y+1.4*i,(3.8-.73*i)*past.alpha*ease(.46,.53,u),i===1 ? '#ffd067' : '#ffae50');
    }
  }
  return function draw(plan,now) {
    const t=(now-plan.launch)/(plan.hit-plan.launch+burstDuration*factor);
    const {dx,dy,side,scale}=plan.pounce;
    if (t<=0 || t>=1 || !scale) return true;
    const bounds=glowPounceBounds(plan);
    mark(bounds.left,bounds.top,bounds.right,bounds.bottom);
    ctx.save();
    ctx.lineJoin=ctx.lineCap='round';
    ctx.translate(plan.endX+dx,plan.endY+dy);
    ctx.scale(scale,scale*side);
    kitten(t);
    flecks(plan,t);
    ctx.restore();
    if (!plan.hybrid) {
      const star=glowPounceStar(plan,t);
      if (star.alpha>0) {
        ctx.save();
        ctx.translate(star.x,star.y);
        ctx.rotate(star.angle);
        ctx.scale(star.scale,star.scale);
        ctx.globalAlpha=star.alpha;
        paintGlowPounceStar(ctx,palette.dark);
        ctx.restore();
      }
    }
    return true;
  };
}
