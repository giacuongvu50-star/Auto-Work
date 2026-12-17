// Runs in the public page's renderer. Scroll to reveal deferred sections and observe
// auto-rotating demos without activating any buttons or following navigation.
export function productPageSnapshot(step: 'scan' | 'observe' | 'restore') {
  const root = document.scrollingElement;
  const body = document.body?.innerText.trim() ?? '';
  const progress = document.getAnimations().find(animation => {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof HTMLElement)) return false;
    const button = effect.target.closest('button, [role="tab"]');
    const duration = Number(effect.getTiming().duration);
    return button && duration >= 2000 && duration <= 10000 &&
      (button.parentElement?.querySelectorAll(':scope > button, :scope > [role="tab"]').length ?? 0) > 1;
  });
  const active = (progress?.effect as KeyframeEffect | undefined)?.target?.closest('button, [role="tab"]');
  const group = active?.parentElement;
  const tabs = group ? Array.from(group.querySelectorAll(':scope > button, :scope > [role="tab"]'), el => el.textContent?.trim()).filter(Boolean) : [];
  const section = group?.closest('section') ?? group?.parentElement;
  const sceneText = section instanceof HTMLElement ? section.innerText.trim().slice(0,6000) : '';
  const atEnd = !root || root.scrollTop + innerHeight >= root.scrollHeight - 2;
  if (step === 'restore') window.scrollTo({ top: 0, behavior: 'instant' });
  if (step === 'scan' && body && !atEnd) window.scrollBy({ top: Math.max(400, innerHeight * 0.9), behavior: 'instant' });
  if (step === 'observe' && group) group.scrollIntoView({ block: 'center', behavior: 'instant' });
  return {
    text: [document.title, document.querySelector('meta[name="description"]')?.getAttribute('content'), body].filter(Boolean).join('\n').slice(0, 64000),
    sceneText, bodyLength: body.length, clipped: body.length > 64000, atEnd, active: active?.textContent?.trim(), tabCount: new Set(tabs).size,
    links: Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'), a => ({ url: a.href, label: (a.textContent || a.getAttribute('aria-label') || '').trim().slice(0, 200) })).slice(0, 1000),
    url: location.href,
  };
}

export async function collectProductPage(
  sample: (step: Parameters<typeof productPageSnapshot>[0]) => Promise<ReturnType<typeof productPageSnapshot>>,
  delay: (ms: number) => Promise<unknown>,
  observeScenes: boolean,
  captureScene?: (label:string,url:string)=>Promise<void>,
) {
  const started = Date.now();
  const lines = new Set<string>();
  const links = new Map<string, { url: string; label: string }>();
  const scenes = new Map<string,string>();
  const captured = new Set<string>();
  let observedLabel = '';
  let visitedEnd = false;
  let sceneCount = 0;
  let stable = 0;
  let previous = '';
  let clipped = false;
  let observing = false;
  let raw;
  do {
    await delay(observing ? 750 : 300);
    raw = await sample(observing ? 'observe' : 'scan');
    if (!raw || typeof raw.text !== 'string' || !Array.isArray(raw.links)) throw Error('网页读取失败');
    if (raw.bodyLength >= 30) {
      for (const line of raw.text.split(/\n+/)) {
        if (line.trim()) lines.add(line.trim());
      }
    }
    for (const link of raw.links) if (link.label || !links.has(link.url)) links.set(link.url, link);
    visitedEnd ||= raw.atEnd;
    if (observing && raw.active && raw.sceneText){
      const previousScene=scenes.get(raw.active)??'';
      if(raw.sceneText.length>=previousScene.length)scenes.set(raw.active,raw.sceneText);
      if(raw.active===observedLabel && !captured.has(raw.active) && captured.size<12){
        await captureScene?.(raw.active,raw.url);
        captured.add(raw.active);
      }
      observedLabel=raw.active;
    }
    sceneCount = Math.max(sceneCount, raw.tabCount || 0);
    clipped ||= raw.clipped;
    stable = previous === raw.text ? stable + 1 : 0;
    previous = raw.text;
    const elapsed = Date.now() - started;
    if (!observing && visitedEnd && raw.bodyLength >= 30) {
      if(observeScenes && sceneCount>0)observing=true;
      else if(stable>=2 && (links.size || elapsed>=3500))break;
    }
    if (observing && sceneCount>0 && captured.size>=sceneCount) break;
    if (elapsed >= (observing ? 30000 : 6500)) break;
  } while (true);
  const incomplete = clipped || !visitedEnd || (observeScenes && captured.size < sceneCount);
  await sample('restore');
  return { ...raw, text: [...Array.from(scenes,([label,scene])=>'【官网场景：'+label+'】\n'+scene), ...lines].join('\n'), links: [...links.values()], incomplete };
}
