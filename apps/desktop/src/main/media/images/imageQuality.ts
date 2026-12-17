import { nativeImage } from 'electron';

/** Inspect a small decoded bitmap, before saving or recording local usage. */
export function assertUsableGeneratedImage(bytes: Uint8Array): void {
  const decoded=nativeImage.createFromBuffer(Buffer.from(bytes));
  if(decoded.isEmpty())throw new Error('图片模型返回了无法读取的文件，请重试');
  const pixels=decoded.resize({width:96,height:96,quality:'good'}).toBitmap();
  let sum=0,sum2=0,visible=0,dark=0;
  for(let i=0;i<pixels.length;i+=4){
    const alpha=pixels[i+3]/255;
    const light=(pixels[i]+pixels[i+1]+pixels[i+2])/3*alpha+255*(1-alpha);
    sum+=light;sum2+=light*light;if(light<240)visible++;if(light<200)dark++;
  }
  const count=pixels.length/4,mean=sum/count,variance=sum2/count-mean*mean;
  if(count===0 || variance<1 || (mean>247 && visible/count<.015 && dark/count<.005))throw new Error('图片模型返回了近乎空白的图片，本次未保存为新素材。请精简描述或更换画风后重试');
}
