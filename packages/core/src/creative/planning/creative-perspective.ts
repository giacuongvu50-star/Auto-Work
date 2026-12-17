export type ShotCamera = 'selfie' | 'pov' | 'external';
export interface CreativePerspective {
  camera: ShotCamera | 'mixed' | 'reference' | 'unspecified';
  narration: 'first_person' | 'third_person' | 'none' | 'unspecified';
  basis: string;
}
export function parseCreativePerspective(value: unknown): CreativePerspective {
  const v = value as CreativePerspective;
  if (!v || !['selfie','pov','external','mixed','reference','unspecified'].includes(v.camera)
    || !['first_person','third_person','none','unspecified'].includes(v.narration)
    || typeof v.basis !== 'string' || !v.basis.trim() || v.basis.length > 800) throw Error('创作视角或依据不完整，请保留用户原意重新整理');
  return { camera:v.camera, narration:v.narration, basis:v.basis.trim() };
}
export function shotCameraInstruction(camera: ShotCamera): string {
  return camera === 'selfie'
    ? '自拍机位：由画面中的记录者自己持机，镜头朝向本人，保持自拍距离、视线和持机关系；不能变成第三方摄影机观察或跟拍这个人。'
    : camera === 'pov'
    ? '主观机位：摄影机就是记录者的眼睛，画面呈现眼前场景及需要的双手；不从外部拍记录者的正脸、背影或全身，不切成他人跟拍。'
    : '外部机位：摄影机从角色之外观察场景；只有用户明确允许或参考证据支持时采用。';
}

export const CREATIVE_CAMERA_LABELS: Record<CreativePerspective['camera'], string> = {selfie:'自拍视角',pov:'主观视角',external:'外部视角',mixed:'自拍与主观视角混合',reference:'按参考逐镜安排',unspecified:'视角尚未明确'};
