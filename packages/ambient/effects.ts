/** Visual effects only: never handles authentication, downloads or application data. */
export function mountAmbient(root: HTMLElement) {
  const cleanups: Array<() => void> = [];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mouse = { x: 0, y: 0 };
  const listen = (node: EventTarget, name: string, handler: EventListener) => {
    node.addEventListener(name, handler);
    cleanups.push(() => node.removeEventListener(name, handler));
  };
  listen(root, 'pointermove', ((event: PointerEvent) => {
    mouse.x = event.clientX / innerWidth - .5;
    mouse.y = event.clientY / innerHeight - .5;
  }) as EventListener);
  root.querySelectorAll<HTMLCanvasElement>('canvas[data-orbit]').forEach(canvas => {
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.parentElement) return;
    const parent = canvas.parentElement;
    const admin = !!canvas.closest('.admin');
    let w = 0, h = 0, frame = 0, visible = true, t = 0, last = 0, mx = 0, my = 0;
    let seed = 41;
    const random = () => { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646; };
    const points = Array.from({ length: innerWidth < 700 ? 1900 : 4400 }, () => ({ a: random() * Math.PI * 2, r: .7 + random() * .47, z: (random() - .5) * .13, size: .3 + random() * 1.2, k: random() }));
    const size = () => {
      const rect = parent.getBoundingClientRect(); w = rect.width; h = rect.height;
      const d = Math.min(devicePixelRatio, 1.5); canvas.width = w * d; canvas.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    const resize = new ResizeObserver(size); resize.observe(parent); size();
    const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; }); observer.observe(parent);
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - last < 32 || !visible || document.hidden || !ctx) return;
      const dt = Math.min(now - last, 60); last = now;
      if (!reduced.matches) { t += dt * .0001; mx += (mouse.x - mx) * .035; my += (mouse.y - my) * .035; }
      ctx.clearRect(0, 0, w, h);
      const cx = w * .5 + mx * 13, cy = h * .48 + my * 10, radius = Math.min(w * .44, h * .48);
      if (radius <= 0) return;
      const fx = cx + Math.sin(t * .6) * radius * .18, fy = cy + Math.cos(t * .5) * radius * .12;
      const fog = ctx.createRadialGradient(fx, fy, 0, fx, fy, radius * 1.6);
      fog.addColorStop(0, admin ? 'rgba(45,93,115,.13)' : 'rgba(108,72,143,.24)'); fog.addColorStop(.6, 'rgba(103,61,131,.08)'); fog.addColorStop(1, 'transparent');
      ctx.fillStyle = fog; ctx.fillRect(0, 0, w, h);
      const angle = -.31 + Math.sin(t * .5) * .07;
      for (const p of points) {
        const a = p.a + t * (.13 + p.k * .06), r = p.r + Math.sin(a * 3 + t * .55) * .024;
        const x = Math.cos(a) * r * radius, y = Math.sin(a) * r * radius * .48, z = Math.sin(a) * r;
        const px = cx + x * Math.cos(angle) - y * Math.sin(angle), py = cy + x * Math.sin(angle) + y * Math.cos(angle) + p.z * radius;
        const alpha = .3 + (.58 + .36 * Math.sin(p.a * 3 + t * 1.3)) * .45;
        ctx.fillStyle = `rgba(${admin ? '143,200,212' : p.k > .6 ? '228,202,245' : '157,159,217'},${alpha})`;
        ctx.beginPath(); ctx.arc(px, py, p.size * (.65 + (z + 1) * .27), 0, Math.PI * 2); ctx.fill();
      }
      for (let lane = 0; lane < 5; lane++) {
        const r = .74 + lane * .085; ctx.beginPath();
        for (let j = 0; j < 115; j++) {
          const a = t * .22 + lane * 1.1 + j * .012, x = Math.cos(a) * r * radius, y = Math.sin(a) * r * radius * .48;
          const px = cx + x * Math.cos(angle) - y * Math.sin(angle), py = cy + x * Math.sin(angle) + y * Math.cos(angle);
          if (j) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.strokeStyle = admin ? 'rgba(147,203,218,.14)' : 'rgba(198,170,237,.15)'; ctx.lineWidth = .6; ctx.stroke();
      }
      for (let i = 0; i < 65; i++) { ctx.fillStyle = 'rgba(182,174,209,.27)'; ctx.fillRect(i * 197.3 % w, (i * 113.7 + t * 9) % h, i % 5 === 0 ? 1.5 : .7, i % 5 === 0 ? 1.5 : .7); }
    }
    frame = requestAnimationFrame(draw);
    cleanups.push(() => { cancelAnimationFrame(frame); resize.disconnect(); observer.disconnect(); });
  });
  root.querySelectorAll<HTMLElement>('.channel-choice').forEach(card => {
    let rect: DOMRect | null = null;
    listen(card, 'pointerenter', () => { rect = card.getBoundingClientRect(); });
    listen(card, 'pointermove', ((event: PointerEvent) => {
      if (reduced.matches || event.pointerType === 'touch') return;
      rect ??= card.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      card.classList.add('tracking');
      for (const [key, value] of Object.entries({ '--rx': `${(.5-y)*8}deg`, '--ry': `${(x-.5)*10}deg`, '--ix': `${(.5-x)*7}px`, '--iy': `${(.5-y)*7}px`, '--px': `${x*100}%`, '--py': `${y*100}%` })) card.style.setProperty(key, value);
    }) as EventListener);
    const reset = () => { rect = null; card.classList.remove('tracking'); ['--rx','--ry','--ix','--iy','--px','--py'].forEach(key => card.style.removeProperty(key)); };
    listen(card, 'pointerleave', reset); listen(card, 'blur', reset);
  });
  const fx = document.createElement('div'); fx.className = 'energy-fx'; fx.setAttribute('aria-hidden', 'true'); root.append(fx);
  const animations = new Set<Animation>();
  const run = (el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    fx.append(el); const animation = el.animate(frames, options); animations.add(animation);
    void animation.finished.catch(() => {}).finally(() => { animations.delete(animation); el.remove(); });
  };
  root.querySelectorAll<HTMLElement>('.energy-btn').forEach(button => {
    let rect: DOMRect | null = null;
    listen(button, 'pointerenter', () => { rect = button.getBoundingClientRect(); });
    listen(button, 'pointermove', ((event: PointerEvent) => {
      if (reduced.matches || event.pointerType === 'touch' || button.matches(':disabled')) return;
      rect ??= button.getBoundingClientRect(); const x = event.clientX - rect.left, y = event.clientY - rect.top;
      button.style.setProperty('--mx', `${(x/rect.width-.5)*9}px`); button.style.setProperty('--my', `${(y/rect.height-.5)*7}px`);
      button.style.setProperty('--bx', `${x}px`); button.style.setProperty('--by', `${y}px`);
    }) as EventListener);
    const reset = () => { rect = null; button.style.setProperty('--mx', '0px'); button.style.setProperty('--my', '0px'); };
    listen(button, 'pointerleave', reset); listen(button, 'blur', reset);
    listen(button, 'click', ((event: MouseEvent) => {
      if (reduced.matches || button.matches(':disabled') || animations.size > 65) return;
      const rect = button.getBoundingClientRect(), x = event.detail ? event.clientX : rect.left + rect.width/2, y = event.detail ? event.clientY : rect.top + rect.height/2;
      const ring = document.createElement('i'); ring.className = 'energy-wave'; ring.style.left = `${x-12}px`; ring.style.top = `${y-12}px`;
      run(ring, [{transform:'scale(.2)',opacity:.9},{transform:'scale(6)',opacity:0}], {duration:700,easing:'cubic-bezier(.15,.8,.2,1)'});
      for (let i=0;i<15;i++) {
        const angle = Math.PI*2*i/15, distance = 35+Math.random()*65, dot = document.createElement('i'); dot.className='energy-particle'; dot.style.left=`${x}px`;dot.style.top=`${y}px`;dot.style.background=i%3===0?'#b1e9ff':'#d5abff';
        run(dot,[{transform:'translate(0,0) scale(1)',opacity:1},{transform:`translate(${Math.cos(angle)*distance}px,${Math.sin(angle)*distance}px) scale(0)`,opacity:0}],{duration:450+Math.random()*450,easing:'cubic-bezier(.1,.65,.2,1)'});
      }
    }) as EventListener);
  });
  const observer = new IntersectionObserver(entries => entries.forEach(entry => {
    entry.target.classList.toggle('in-view', entry.isIntersecting);
    const word = root.querySelector<HTMLElement>('#flow-word');
    const text = (entry.target as HTMLElement).dataset.word;
    if (entry.isIntersecting && word && text && word.textContent !== text) {
      word.textContent = text;
      if (!reduced.matches) {
        const animation = word.animate([{opacity:.3,transform:'translateY(14px)',filter:'blur(4px)'},{opacity:1,transform:'translateY(0)',filter:'blur(0)'}],{duration:650,easing:'cubic-bezier(.16,1,.3,1)'});
        animations.add(animation); void animation.finished.catch(() => {}).finally(() => animations.delete(animation));
      }
    }
  }), {rootMargin:'-20% 0px -25% 0px',threshold:.15});
  root.querySelectorAll('.flow-step').forEach(el => observer.observe(el));
  cleanups.push(() => { observer.disconnect(); animations.forEach(a => a.cancel()); fx.remove(); });
  return () => cleanups.forEach(cleanup => cleanup());
}
