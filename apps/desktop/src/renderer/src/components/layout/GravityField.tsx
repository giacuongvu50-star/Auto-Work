import { useEffect, useRef } from 'react';
/** Decorative field, never used as a data chart. Animation suspends off screen. */
export default function GravityField(){
 const canvasRef=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const canvas=canvasRef.current;if(!canvas)return;const ctx=canvas.getContext('2d');if(!ctx)return;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');let frame=0,width=1,height=1,visible=true,phase=0,last=0;
  const particles=Array.from({length:480},(_,i)=>({angle:i*.13127,radius:1+Math.sin(i*1.73)*.09,z:Math.sin(i*2.57)*.1,layer:i%3}));
  function draw(now:number){if(!ctx||!canvas)return;frame=0;if(last)phase+=Math.min(.04,(now-last)/1000)*.055;last=now;ctx.clearRect(0,0,width,height);const cx=width/2,cy=height/2;
   for(let i=0;i<3;i++){ctx.beginPath();ctx.ellipse(cx,cy,width*(.38+i*.025),height*(.23+i*.022),-.29+i*.18,0,Math.PI*2);ctx.strokeStyle=['#b7ceff55','#86aaf526','#bcb0ff33'][i];ctx.lineWidth=.8;ctx.stroke()}
   particles.forEach((p,i)=>{const a=p.angle+phase*(p.layer===1?-1:1),x=Math.cos(a)*width*.4*p.radius,y=Math.sin(a)*height*.24*p.radius;ctx.beginPath();ctx.arc(cx+x*.958+y*.286,cy-x*.286+y*.958+p.z*30,i%17===0?1.6:.7,0,Math.PI*2);ctx.fillStyle=`rgba(174,204,255,${.25+(Math.sin(a)+1)*.2})`;ctx.fill()});
   if(visible&&!document.hidden&&!reduce.matches)frame=requestAnimationFrame(draw);
  }
  function start(){cancelAnimationFrame(frame);last=0;draw(performance.now())}
  const resize=new ResizeObserver(()=>{const r=canvas.getBoundingClientRect();width=r.width;height=r.height;const d=Math.min(devicePixelRatio||1,2);canvas.width=width*d;canvas.height=height*d;ctx.setTransform(d,0,0,d,0,0);start()});resize.observe(canvas);
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;start()});observer.observe(canvas);document.addEventListener('visibilitychange',start);reduce.addEventListener('change',start);
  return()=>{cancelAnimationFrame(frame);resize.disconnect();observer.disconnect();document.removeEventListener('visibilitychange',start);reduce.removeEventListener('change',start)};
 },[]);
 return <canvas ref={canvasRef} className="gravity-field-canvas" aria-hidden="true"/>;
}
