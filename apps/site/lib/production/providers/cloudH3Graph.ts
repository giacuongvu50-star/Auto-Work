/** Native H3 graph, independent of MiniMax's hosted API. Reference order is preserved. */
export type H3Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export interface CloudH3Config { origin: string; model: string; clip: string; steps: number }
export function cloudH3Origin(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !/^[a-z0-9]+-8188\.container\.x-gpu\.com$/.test(url.hostname) || url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('CLOUD_H3_ADDRESS_INVALID');
  return url.origin;
}
export function buildCloudH3Graph(config: CloudH3Config, body: Record<string, any>, id: string, files: {type: 'image'|'video'; name: string}[],audio=true): H3Graph {
  if (body.model !== 'MiniMax-H3' || !Number.isInteger(body.duration) || body.duration < 5 || body.duration > 15 || !['9:16','16:9','1:1'].includes(body.ratio) || body.resolution !== '768P') throw Error('CLOUD_H3_FORMAT_UNSUPPORTED');
  if (!/^[0-9a-f-]{36}$/.test(id) || !Number.isInteger(config.steps) || config.steps < 1 || config.steps > 30) throw Error('CLOUD_H3_CONFIG_INVALID');
  const content = body.content as Record<string, any>[];
  if (!Array.isArray(content) || content.some(c => !['text','image_url','video_url'].includes(c.type) || c.type !== 'text' && c.role !== 'reference_'+c.type.split('_')[0])) throw Error('CLOUD_H3_REFERENCE_UNSUPPORTED');
  const text = content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
  if (!text.trim() || text.length > 30000 || files.length !== content.filter(c=>c.type!=='text').length) throw Error('CLOUD_H3_INPUT_INVALID');
  const [width,height] = body.ratio === '9:16' ? [640,1152] : body.ratio === '16:9' ? [1152,640] : [864,864];
  const length = Math.ceil((body.duration * 24 - 5) / 17) * 17 + 5;
  const g: H3Graph = {};
  const node = (id: string, class_type: string, inputs: Record<string,unknown>) => {g[id]={class_type,inputs};};
  node('1','UNETLoader',{unet_name:config.model,weight_dtype:'default'});
  node('2','CLIPLoader',{clip_name:config.clip,type:'minimax',device:'default'});
  node('3','VAELoader',{vae_name:'minimax_h3_video_vae_fp16.safetensors'});
  node('4','VAELoader',{vae_name:'minimax_h3_audio_vae_fp32.safetensors'});
  node('5','MiniMaxH3MemoryEfficientSageAttentionPatch',{model:['1',0]});
  node('6','MiniMaxH3ReferenceToVideo',{clip:['2',0],vae:['3',0],audio_vae:['4',0],prompt:text,width,height,length,ref_image_size:'match'});
  let images=0,videos=0;
  files.forEach((file,i)=>{
    const ref=String(30+i);
    if(file.type==='image'){
      node(ref,'LoadImage',{image:file.name});
      g['6'].inputs[`ref_images.ref_image_${images++}`]=[ref,0];
    } else {
      // Silent visual reference: never copy unrelated voices/music from the reference.
      node(ref,'VHS_LoadVideo',{video:file.name,force_rate:24,custom_width:0,custom_height:0,frame_load_cap:360,skip_first_frames:0,select_every_nth:1,format:'None'});
      g['6'].inputs[`ref_videos.ref_video_${videos++}`]=[ref,0];
    }
  });
  if(images>9||videos>3)throw Error('CLOUD_H3_REFERENCE_LIMIT');
  node('7','RandomNoise',{noise_seed:2026110301});
  node('8','BasicGuider',{model:['5',0],conditioning:['6',0]});
  node('9','KSamplerSelect',{sampler_name:'res_multistep'});
  node('10','BasicScheduler',{model:['5',0],scheduler:'simple',steps:config.steps,denoise:1});
  node('11','SamplerCustomAdvanced',{noise:['7',0],guider:['8',0],sampler:['9',0],sigmas:['10',0],latent_image:['6',1]});
  node('12','VAEDecodeTiled',{samples:['11',0],vae:['3',0],tile_size:512,overlap:64,temporal_size:32,temporal_overlap:8});
  node('13','VAEDecodeAudio',{samples:['11',0],vae:['4',0]});
  node('15','ImageFromBatch',{image:['12',0],batch_index:0,length:body.duration*24});
  node('14','VHS_VideoCombine',{images:['15',0],...(audio?{audio:['13',0]}:{}),frame_rate:24,loop_count:0,filename_prefix:'gravity/'+id,format:'video/h264-mp4',pix_fmt:'yuv420p',crf:18,save_metadata:false,trim_to_audio:false,pingpong:false,save_output:true});
  return g;
}
