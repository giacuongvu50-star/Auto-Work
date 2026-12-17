import type { ProductProfile, ProductStrategy, PlanTask, ContentVariant } from '../../types';

/** Fixed identity makes creation idempotent. No credentials, published records or metrics. */
export const SHANHAI_DEMO_ID = 'demo_shanhai_coffee_v1';
export function shanhaiDemoRows(now = Date.now()) {
  const profile: ProductProfile = {
    id: SHANHAI_DEMO_ID, kind: 'product', name: '山海咖啡 · 演示工作空间',
    problem: '帮助咖啡新手开始日常手冲', targetUsers: '希望在家尝试手冲的咖啡新手',
    scenarios: '选豆、基础冲煮、记录自己的口味', differentiation: '用简单步骤记录真实尝试',
    pricing: '演示档案，未设置真实商品或价格', notes: '虚构演示素材，不代表真实客户、账号、销量或经营数据。',
    createdAt: now, updatedAt: now,
  };
  const strategy: ProductStrategy = {
    id: `${SHANHAI_DEMO_ID}_strategy`, profileId: profile.id, kind:'product',
    positioning:'从第一杯手冲开始，让咖啡回到日常。', personas:['咖啡新手'],
    sellingPoints:['从口味出发','一次只调整一个变量'], channelPriority:['xiaohongshu','douyin','zhihu','bilibili'],
    goals30d:[], cadence:[], topicDirections:['第一次手冲','如何选豆','冲煮记录'],
    confirmedAt:now, createdAt:now,
  };
  const planId = `${profile.id}_plan`;
  const day = new Date(now); const date = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`;
  const titles = ['第一次手冲，不必买齐所有装备','新手选豆，先从风味开始','咖啡太苦了，先调哪一步？'];
  const tasks: PlanTask[] = titles.map((topic,i) => ({id:`${profile.id}_task_${i}`,planId,profileId:profile.id,date,channel:i===1?'douyin':'xiaohongshu',format:i===1?'video_script':'note',topic,angle:'演示选题',goal:'练习内容创作',status:'review',contentId:`${profile.id}_content_${i}`}));
  return {
    profile:{id:profile.id,kind:profile.kind,data:profile as unknown as Record<string,unknown>,createdAt:now,updatedAt:now},
    strategy:{id:strategy.id,profileId:profile.id,kind:strategy.kind,channelPriority:strategy.channelPriority,goals30d:strategy.goals30d,cadence:strategy.cadence,data:strategy as unknown as Record<string,unknown>,confirmedAt:now,createdAt:now},
    plan:{id:planId,strategyId:strategy.id,profileId:profile.id,startDate:date,days:30,rationale:'独立演示计划，所有内容均为草稿。',createdAt:now},
    tasks:tasks.map(t=>({...t,profileId:profile.id})),
    contents:tasks.map((t,i)=>({id:t.contentId!,taskId:t.id,profileId:profile.id,channel:t.channel,format:t.format,variants:[{id:`${t.contentId}_variant`,title:t.topic,body:i===0?'刚开始在家冲咖啡时，我也以为设备越齐全，咖啡就会越好喝。\n\n先从三件小事开始：\n1. 选一包风味描述让你心动的豆子。\n2. 固定一个简单的冲煮方法，每次只调整一个变量。\n3. 记下你喜欢的那一杯。\n\n你第一次冲咖啡时，遇到过什么问题？':i===1?'先想想你喜欢什么味道：巧克力、坚果，还是花香和柑橘？\n\n记录一次尝试，再决定下一包豆子。':'记录水温、粉量和冲煮时间。\n\n下一杯只改变一个变量，对照自己的口味做选择。',hashtags:['手冲入门','在家喝咖啡'],notes:'演示内容；发布前需替换为自己的真实经验。'} satisfies ContentVariant],usedAssetIds:[] as string[],createdAt:now})),
  };
}
