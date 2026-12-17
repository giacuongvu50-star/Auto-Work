/** Preserve explicit object counts through planning and add constraints at the image boundary. */
export function imageObjectCounts(prompt: string): { count: number; object: string }[] {
  const numbers: Record<string, number> = {一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
  const result: {count:number;object:string}[]=[];
  const pattern=/(\d{1,2}|[一二两三四五六七八九十])\s*(?:张|个|块|台|本|只)\s*([^，。；\n]{0,16}?)(卡片|便签|色块|手机|电脑|纸张|笔记本|盒子|模块)/g;
  for(const match of prompt.matchAll(pattern)) {
    // Negative constraints do not specify the requested count.
    if(/不要|禁止|不能|不得|避免/.test(prompt.slice(Math.max(0,match.index!-8),match.index)))continue;
    const count=numbers[match[1]] ?? Number(match[1]);
    if(count<1||count>20)continue;
    const object=match[3];
    if(!result.some(item=>item.object===object && item.count===count))result.push({count,object});
  }
  return result;
}

/** Conditional directions must not add people to an otherwise inanimate scene. */
export const IMAGE_ANATOMY_RULES = "仅对画面实际可见的手部或肢体连接检查：保持既定人物数量和动作，不额外添加手臂或旁人的手。肩、上臂、肘、前臂、手腕到手掌必须连续连接，左右手与所属肩臂一致，拇指朝向符合该侧手掌；不能把左臂接成右手。完整可见的手应有五根手指，拇指与四指区分，关节和持笔姿势自然；遮挡的手指不强行露出，不得出现缺指、多指、融合手指或反折手腕。保留用户构图、自然遮挡和裁切，不为展示肩肘腕而扩大脸部特写或改变自拍机位；只纠正实际可见的错误连接。若原构思没有人物，不添加人物或手。";

export function prepareImageVisualPrompt(prompt: string): string {
  const counts=imageObjectCounts(prompt);
  return `${prompt.trim()}\n\n画面执行要求：所有纸张、表格、便签、卡片和屏幕表面只用空白色面或无文字图形；不生成汉字、英文、字母、数字、乱码、签名、水印或伪文字，不生成模糊的文字笔画。若需要标题或标签，由程序另行排版，不在这张底图中绘制。焦点、景深、运动模糊、肤理和表面质感服从已确认构思，保持必要主体细节，不把自然虚化和手机直出质感改成全画面锐化。${counts.length ? `\n数量必须准确：${counts.map(item=>`${item.object}恰好 ${item.count} 个`).join('；')}。逐个完整展示，彼此分离，无额外同类物体，无叠放遮挡或重复背景物体；不得自行增减数量。` : ''}\n${IMAGE_ANATOMY_RULES}`;
}

export function assertImageCountsPreserved(original: string, expanded: string): void {
  const next=imageObjectCounts(expanded);
  for(const required of imageObjectCounts(original)) {
    const matches=next.filter(item=>item.object===required.object);
    if(!matches.some(item=>item.count===required.count) || matches.some(item=>item.count!==required.count))throw new Error(`扩充方案改变了${required.object}数量，应保留 ${required.count} 个，请重试或编辑描述`);
  }
}
