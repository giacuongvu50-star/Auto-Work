/** 此代码只在应用自有的沙箱录制页运行，第三方网页无法取得流或录制文件。 */
export function recorderPageScript(): string { return `(${recorderPage.toString()})()`; }

function recorderPage() {
  const state = { error: '', chunks: [] as string[], bytes: 0, stopped: false, frames: 0 };
  let stream: MediaStream | undefined, output: MediaStream | undefined, recorder: MediaRecorder | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let conversion = Promise.resolve();
  const input = document.createElement('video'); input.muted = true;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!;
  const cleanup = () => { clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); output?.getTracks().forEach(t => t.stop()); input.srcObject = null; };
  const fail = (message: string) => { state.error = message; if (recorder?.state !== 'inactive') recorder?.stop(); cleanup(); };
  const api = {
    async prepare(rect: { x: number; y: number; width: number; height: number; viewportWidth: number; viewportHeight: number }) {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (stream.getVideoTracks().length !== 1 || stream.getAudioTracks().length !== 1) throw Error('未取得完整画面和网页音轨');
        for (const track of stream.getTracks()) track.onended = () => { if (!state.stopped) fail('录制的音视频轨道已中断'); };
        input.srcObject = stream; await input.play();
        const scale = Math.min(1, 1280 / Math.max(rect.width, rect.height));
        canvas.width = Math.max(2, Math.floor(rect.width * scale / 2) * 2);
        canvas.height = Math.max(2, Math.floor(rect.height * scale / 2) * 2);
        const draw = () => {
          const sx = input.videoWidth / rect.viewportWidth, sy = input.videoHeight / rect.viewportHeight;
          if (!sx || !sy) return;
          ctx.drawImage(input, rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy, 0, 0, canvas.width, canvas.height);
          state.frames++;
        };
        draw(); timer = setInterval(draw, 1000 / 30);
        output = canvas.captureStream(30); output.addTrack(stream.getAudioTracks()[0]);
        const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'].find(m => MediaRecorder.isTypeSupported(m));
        if (!mimeType) throw Error('当前浏览器不支持连续音视频录制');
        recorder = new MediaRecorder(output, { mimeType, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 });
        recorder.ondataavailable = event => {
          conversion = conversion.then(async () => {
            state.bytes += event.data.size;
            if (state.bytes > 200 * 1024 * 1024) { fail('录制超过200MB，请选择更短的参考视频'); return; }
            if (!event.data.size) return;
            const encoded = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader(); reader.onerror = () => reject(Error('录制片段读取失败'));
              // codecs=vp9,opus 本身含逗号，不能按第一个逗号截断 Data URL。
              reader.onload = () => { const value=String(reader.result), start=value.indexOf(';base64,'); start<0?reject(Error('录制片段编码无效')):resolve(value.slice(start+8)); }; reader.readAsDataURL(event.data);
            });
            state.chunks.push(encoded);
          }).catch(() => { state.error = '录制片段读取失败'; });
        };
        recorder.onerror = () => fail('浏览器音视频编码失败');
        return { width: canvas.width, height: canvas.height };
      } catch (error) { cleanup(); throw error; }
    },
    start() { if (!recorder || state.error) throw Error(state.error || '录制未准备好'); recorder.start(500); },
    async drain() { await conversion; return { ...state, chunks: state.chunks.splice(0) }; },
    async stop() {
      state.stopped = true;
      if (recorder && recorder.state !== 'inactive') await new Promise<void>(resolve => { recorder!.onstop = () => resolve(); recorder!.stop(); });
      await conversion; cleanup(); return api.drain();
    },
    progress(seconds: number, duration: number) { document.getElementById('progress')!.textContent = `已录制 ${Math.floor(seconds)} / ${Math.ceil(duration)} 秒`; },
  };
  Object.assign(window, { gravityRecorder: api });
}

export const referencePlayerPrepareScript = `(${preparePlayer.toString()})()`;
function preparePlayer() {
  const videos = Array.from(document.querySelectorAll('video')).filter(v => v.getClientRects().length);
  const v = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (!v || v.readyState < 2) throw Error('请先在参考窗口播放视频，画面出现后再录制');
  if (!Number.isFinite(v.duration) || v.duration <= 0 || v.duration > 300) throw Error('请选择不超过5分钟的视频');
  if (v.mediaKeys) throw Error('此播放器使用受保护媒体，无法录制为参考');
  if (Array.from(document.querySelectorAll('video,audio')).some(e => e !== v && !(e as HTMLMediaElement).paused && !(e as HTMLMediaElement).muted)) throw Error('参考页还有其他声音正在播放，请暂停其他播放器再录制');
  v.scrollIntoView({ block: 'center' });
  const r = v.getBoundingClientRect();
  if (r.width < 80 || r.height < 80 || r.x < 0 || r.y < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) throw Error('请将整个播放器显示在参考窗口内后重试');
  const initial = { time: v.currentTime, muted: v.muted, volume: v.volume, rate: v.playbackRate, loop: v.loop };
  v.pause(); v.currentTime = 0; v.muted = false; v.volume = 1; v.playbackRate = 1; v.loop = false;
  const state = { v, initial, source: v.currentSrc, finished: null as Record<string, unknown> | null, cleanup: () => {} };
  const ended = (event: Event) => {
    // 平台可能在 ended 回调中立即重播；先保存真实终点，不能等主进程轮询再判断。
    const r = v.getBoundingClientRect();
    state.finished = { time: v.currentTime, duration: v.duration, paused: true, ended: true, seeking: false, ready: v.readyState, rate: v.playbackRate, muted: v.muted, volume: v.volume,
      rect: { x: r.x, y: r.y, width: r.width, height: r.height, viewportWidth: innerWidth, viewportHeight: innerHeight } };
    event.stopImmediatePropagation(); v.pause();
  };
  v.addEventListener('ended', ended, true);
  const observer = new MutationObserver(() => { if (v.loop) v.loop = false; });
  observer.observe(v, { attributes: true, attributeFilter: ['loop'] });
  state.cleanup = () => { observer.disconnect(); v.removeEventListener('ended', ended, true); };
  // 仅保存此元素的引用和状态；不是向第三方页面授予捕获权限。
  Object.assign(window, { gravityReferencePlayer: state });
  return { duration: v.duration, rect: { x: r.x, y: r.y, width: r.width, height: r.height, viewportWidth: innerWidth, viewportHeight: innerHeight } };
}
export const referencePlayerStateScript = `(()=>{
 const s=window.gravityReferencePlayer;if(!s||!s.v.isConnected)throw Error('参考播放器已改变');
 if(s.finished)return s.finished;
 const v=s.v,r=v.getBoundingClientRect();
 if(v.currentSrc!==s.source||v.mediaKeys)throw Error('参考视频来源已改变');
 if(Array.from(document.querySelectorAll('video,audio')).some(e=>e!==v&&!e.paused&&!e.muted))throw Error('参考页出现其他播放声音，录制已中断');
 return {time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended,seeking:v.seeking,ready:v.readyState,rate:v.playbackRate,muted:v.muted,volume:v.volume,rect:{x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight}};
})()`;
export const referencePlayerRestoreScript = `(()=>{const s=window.gravityReferencePlayer;s?.cleanup();if(s?.v.isConnected){s.v.pause();s.v.currentTime=s.initial.time;s.v.muted=s.initial.muted;s.v.volume=s.initial.volume;s.v.playbackRate=s.initial.rate;s.v.loop=s.initial.loop;}delete window.gravityReferencePlayer;})()`;
