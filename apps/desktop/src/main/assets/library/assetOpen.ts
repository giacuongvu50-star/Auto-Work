import { lstat, realpath, open } from "node:fs/promises";
import { isAbsolute, relative, resolve, dirname, extname, sep } from "node:path";

const formats: Record<string, (b: Buffer) => boolean> = {
  ".png": b => b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
  ".jpg": b => b[0]===255 && b[1]===216 && b[2]===255,
  ".jpeg": b => b[0]===255 && b[1]===216 && b[2]===255,
  ".webp": b => b.toString("ascii",0,4)==="RIFF" && b.toString("ascii",8,12)==="WEBP",
  ".gif": b => ["GIF87a", "GIF89a"].includes(b.toString("ascii", 0, 6)),
  ".mp4": b => b.toString("ascii",4,8)==="ftyp",
  ".mov": b => ["ftyp","moov","mdat","wide"].includes(b.toString("ascii",4,8)),
  ".webm": b => b.subarray(0,4).equals(Buffer.from([26,69,223,163])),
  ".mp3": b => b.toString("ascii",0,3)==="ID3" || (b.length>=2 && b[0]===0xff && (b[1]&0xe0)===0xe0),
  ".wav": b => b.toString("ascii",0,4)==="RIFF" && b.toString("ascii",8,12)==="WAVE",
};
const inside = (root:string, path:string) => { const r=relative(root,path); return r!=="" && r!==".." && !r.startsWith(`..${sep}`) && !isAbsolute(r); };

/** Windows 的设备名、尾随点/空格及 ADS 不能作为可打开的素材文件名。 */
export function assertWindowsAssetName(relativePath: string): void {
  for (const part of relativePath.split(/[\\/]/)) {
    if (part.includes(":") || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)) {
      throw new Error("素材路径含有不支持的 Windows 文件名");
    }
  }
}

/** Fail closed. Shell receives only a regular media file within the real asset root. */
export async function checkedAssetPath(root:string, input:unknown, kind: "media" | "document" = "media"):Promise<string> {
  if(typeof input!=="string" || !isAbsolute(input) || input.includes("\0"))throw new Error("请选择素材目录内的媒体文件");
  const target=resolve(input), lexicalRoot=resolve(root);
  if(!inside(lexicalRoot,target))throw new Error("只能打开素材目录里的文件");
  if(process.platform==="win32")assertWindowsAssetName(relative(lexicalRoot,target));
  const documentFormats: Record<string,(b:Buffer)=>boolean> = {
    '.pptx': b=>b[0]===80&&b[1]===75&&b[2]===3&&b[3]===4,
    '.pdf': b=>b.toString('ascii',0,5)==='%PDF-',
  };
  const checkFormat=(kind==='document'?documentFormats:formats)[extname(target).toLowerCase()];
  if(!checkFormat)throw new Error("只能打开图片或视频素材");
  // Reject the root itself and every nested symlink/junction, not only the final filename.
  let cursor=target;
  for(;;){const stat=await lstat(cursor);if(stat.isSymbolicLink())throw new Error("不能打开链接指向的素材");if(relative(lexicalRoot,cursor)==="")break;const parent=dirname(cursor);if(parent===cursor)throw new Error("素材路径无效");cursor=parent;}
  const actualRoot=await realpath(lexicalRoot), actual=await realpath(target);
  if(!inside(actualRoot,actual))throw new Error("素材路径超出允许范围");
  const file=await open(actual,"r");
  try {
    const stat=await file.stat();if(!stat.isFile() || stat.nlink!==1)throw new Error("只能打开独立的常规媒体文件");
    const bytes=Buffer.alloc(32);const {bytesRead}=await file.read(bytes,0,bytes.length,0);
    if(!checkFormat(bytes.subarray(0,bytesRead)))throw new Error("素材格式与文件类型不符");
    const final=await lstat(actual);
    if(final.isSymbolicLink() || final.dev!==stat.dev || final.ino!==stat.ino || await realpath(target)!==actual)throw new Error("素材在检查时发生变化");
    return actual;
  } finally {await file.close();}
}
