import { mkdtemp, mkdir, writeFile, symlink, link, rm, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it } from "vitest";
import { checkedAssetPath, assertWindowsAssetName } from "./assetOpen";
let dir:string,root:string;
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
beforeEach(async()=>{dir=await mkdtemp(join(tmpdir(),"gravity-media-security-"));root=join(dir,"assets");await mkdir(root);});
afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
it("regular local PNG and MP4 media work; folders, traversal, sibling roots and non-media files fail",async()=>{
 const image=join(root,"image.png");await writeFile(image,png);expect(await checkedAssetPath(root,image)).toBe(await realpath(image));
 const video=join(root,"video.mp4");await writeFile(video,Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109]));expect(await checkedAssetPath(root,video)).toBe(await realpath(video));
 const executable=join(root,"test.exe");await writeFile(executable,"MZ");
 for(const input of [executable,root,"image.png",join(dir,"assets-other","image.png"),join(root,"..","image.png")])await expect(checkedAssetPath(root,input)).rejects.toThrow();
});
it.skipIf(process.platform === "win32")("rejects file symlinks (Windows file symlink creation requires Developer Mode)",async()=>{
 const outside=join(dir,"outside.png");await writeFile(outside,png);
 await symlink(outside,join(root,"linked.png"));await expect(checkedAssetPath(root,join(root,"linked.png"))).rejects.toThrow();
});
it("rejects directory junctions, an asset-root junction and hard-linked media without administrator privileges",async()=>{
 const outside=join(dir,"outside");await mkdir(outside);await writeFile(join(outside,"image.png"),png);
 await symlink(outside,join(root,"nested"),"junction");await expect(checkedAssetPath(root,join(root,"nested","image.png"))).rejects.toThrow();
 await link(join(outside,"image.png"),join(root,"hard.png"));await expect(checkedAssetPath(root,join(root,"hard.png"))).rejects.toThrow();
 const alias=join(dir,"alias");await symlink(outside,alias,"junction");await expect(checkedAssetPath(alias,join(alias,"image.png"))).rejects.toThrow();
});
it("Windows paths reject ADS, reserved devices and ambiguous trailing characters",()=>{
 for(const path of ["photo.png:payload", "nested\\NUL.png", "CON.jpg", "LPT1.mp4", "COM¹.png", "nested.\\photo.png", "photo.png "])expect(()=>assertWindowsAssetName(path)).toThrow();
 for(const path of ["个人素材\\封面.png", "nested\\comparison.png", "COM10.png"])expect(()=>assertWindowsAssetName(path)).not.toThrow();
});
it("a renamed executable or SVG cannot pass as a PNG/video",async()=>{
 for(const name of ["fake.png","fake.mp4","fake.svg","fake.html","fake.lnk"]){const path=join(root,name);await writeFile(path,"<script>malicious</script>");await expect(checkedAssetPath(root,path)).rejects.toThrow();}
});
