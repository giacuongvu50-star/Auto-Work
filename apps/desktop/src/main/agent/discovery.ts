import type { ChatMessage, Line } from "@gravity/core";
import { newProfileRequest } from "@gravity/core";
import { PERSONAL_GREETING, PRODUCT_GREETING } from "../../../../../packages/core/src/prompts/discovery";

/** Upgrade only an unanswered opening on read; never rewrite a user's conversation or database. */
export function upgradeUnansweredGreeting(messages:ChatMessage[]):ChatMessage[] {
 const visible=messages.filter(message=>message.role!=="system");
 if(visible.length!==1 || visible[0].role!=="assistant")return messages;
 const first=visible[0];
 const greeting=(/^好[，,]我们从了解你开始。\s*简单聊聊[:：]/.test(first.content)
  || first.content.startsWith('不用现在就想好做什么账号，我们可以边聊边找方向。\n\n先从你熟悉的日常开始：'))
  ? PERSONAL_GREETING
  : (/^好[，,]我们来把你的产品档案建起来。\s*可以一次性告诉我[:：]/.test(first.content) || first.content.startsWith("我们先把产品最值得讲的地方找出来，再一起考虑怎么推广。\n\n先聊一件事："))
   ? PRODUCT_GREETING : null;
 return greeting?messages.map(message=>message===first?{...message,content:greeting}:message):messages;
}

const unsure = (text:string) => /^(我)?(还|暂时)?(不太清楚|不知道|不确定|没想好|没什么擅长的|先随便看看)[。！!，,\s]*$/.test(text.trim());
/** Offline walkthrough only: keep each answer rather than inventing a profile from the latest sentence. */
export function mockDiscovery(line:Line, history:string[]):{reply:string}|{answers:string[];hours?:number} {
 const answers=history.map(text=>newProfileRequest(text)?text.split(/[，,。；;\n]/).slice(1).join("，"):text).filter(text=>text.trim() && !unsure(text));
 if(unsure(history.at(-1)??"")){
  const supports=line==="personal" ? [
   "没关系，先不用定义自己。你最近更常停下来看的内容是什么？比如实用教程、生活记录、某个兴趣话题，也可以说一个最近看过的例子。",
   "没关系，我们先找一个具体例子。最近有没有一件小事，你愿意多花一点时间了解？生活里的兴趣也可以。",
   "目标可以边做边明确。你愿意先把这个账号当作记录生活、认识同好，还是一个小小的副业尝试？也可以都不选，先探索。",
   "投入不用一步定死。每周先试 1 小时、2 小时，还是暂时没有固定时间，哪种更接近你现在的情况？",
  ] : [
   "可以先从一次实际使用说起。有没有一个你自己或别人用它省下麻烦的例子？暂时没有也可以说说你为什么开始做它。",
   "还没命名也可以先用工作名称。你想暂时叫它什么？",
   "可以先从身边的人找起。你接触过的人里，谁最常遇到刚才说的麻烦？",
  ];
  return {reply:supports[Math.min(answers.length,supports.length-1)]};
 }
 const questions=line==="personal" ? [
  "先从你的想法开始：最近有没有一件你想记录、分享，或者说说感受的事？",
  "这部分想法先记下了。你最想留下哪个片段，或讲清哪一点？说一个具体例子就好。",
  "这些经历可以成为探索方向的素材。做这个账号，你现在更希望得到哪一种收获？比如记录生活、认识同好，或尝试副业；也可以先探索。",
  "方向先不急着定下来。按你现在的生活节奏，每周愿意给这件事留多少时间？可以先按 1 小时、2 小时或一个自己能坚持的数字来试。",
 ] : [
  "先聊一个具体场景：你的产品想帮人解决什么麻烦？",
  "这个场景先记下了。你的产品叫什么名字？",
  "接下来找最先能帮到的人。你希望哪一类人先用上它？说一个你接触过的具体用户也可以。",
 ];
 if(answers.length<questions.length)return {reply:questions[answers.length]};
 if(line==="personal"){
  const time=answers.slice(3).reverse().map(text=>text.match(/(?:^|每周|一周|大概|约|能|留|投入|花|\s)(\d+(?:\.\d+)?|[零一二两三四五六七八九十])\s*(?:个)?小时/)).find(Boolean);
  const chinese:Record<string,number>={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
  const hours=time?(chinese[time[1]]??Number(time[1])):NaN;
  if(!Number.isFinite(hours)||hours<0||hours>168)return {reply:"我们先找一个能坚持的节奏。你愿意每周先试多少小时？可以直接说“每周 2 小时”，以后再调整。"};
  return {answers,hours};
 }
 return {answers};
}
