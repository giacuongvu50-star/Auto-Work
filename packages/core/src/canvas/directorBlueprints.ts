import {
  createEdgeId,
  createNodeId,
  PORT_COLORS,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type DirectorPlan,
  type DirectorPlanShot,
} from './types';

export type CanvasWorkflowMode = 'video' | 'photo_carousel';

export interface BuiltinCanvasBlueprint {
  id: string;
  name: string;
  tag: string;
  description: string;
  build: () => { nodes: CanvasNodeRecord[]; edges: CanvasEdgeRecord[] };
}

export function fallbackDirectorPlan(
  brief: string,
  style = '电影大片',
  shotCount = 3
): DirectorPlan {
  const cleanBrief = brief.trim() || '产品核心卖点短视频';
  const count = Math.min(8, Math.max(1, shotCount));
  const beatTemplates: Array<[string, string, string]> = [
    ['建立镜头', '全景建立环境氛围与光线质感，迅速交代人物与场景关系', '镜头缓慢推进，展现环境层次与自然情绪'],
    ['核心瞬间', '中近景聚焦人物神态与关键动作，强化情感张力', '平滑跟拍，人物自然转身或推进互动'],
    ['高潮定格', '电影感特写与温暖光线收束，留下记忆点画面', '缓慢定格或轻推收尾，自然流畅的动态过渡'],
    ['反转余韵', '浅景深中景留白，情绪自然沉淀', '缓缓拉远，画面留出呼吸空间'],
  ];

  const shots: DirectorPlanShot[] = [];
  for (let i = 0; i < count; i += 1) {
    const [label, imgCue, vidCue] = beatTemplates[i % beatTemplates.length];
    shots.push({
      title: `镜 ${i + 1} · ${label}`,
      image_prompt: `${style}风格，${cleanBrief}，${imgCue}，电影级打光与构图`,
      video_prompt: `${cleanBrief}，${vidCue}，自然流畅的物理动态`,
      duration_seconds: 5,
      dialogue: null,
    });
  }

  return {
    title: `${cleanBrief.slice(0, 16)} 导演方案`,
    characters: [
      {
        name: '主角设定',
        prompt: `${style}风格角色定妆照，根据创意「${cleanBrief}」设计主角面部特征、发型与标志服装，干净柔和光影`,
      },
    ],
    scenes: [
      {
        name: '核心场景',
        prompt: `${style}风格核心场景概念图，根据创意「${cleanBrief}」构建空间布局、氛围光影与色调`,
      },
    ],
    shots,
    source: 'fallback',
  };
}

/** 将结构化导演方案转为 4 分区预连线画布骨架（设定区 → 分镜图区 → 视频区 → 最终成片区） */
export function buildGraphFromDirectorPlan(
  plan: DirectorPlan,
  origin: { x: number; y: number } = { x: 80, y: 110 },
  options: {
    continuityChain?: boolean;
    aspectRatio?: string;
    imageModel?: string;
    videoModel?: string;
  } = {}
): { nodes: CanvasNodeRecord[]; edges: CanvasEdgeRecord[] } {
  const nodes: CanvasNodeRecord[] = [];
  const edges: CanvasEdgeRecord[] = [];
  const continuityChain = Boolean(options.continuityChain);
  const aspectRatio = options.aspectRatio || '9:16';
  const imageModel = options.imageModel || 'default';
  const videoModel = options.videoModel || 'default';

  const assetX = origin.x;
  const shotImgX = origin.x + 440;
  const shotVidX = origin.x + 880;
  const finalCutX = origin.x + 1340;
  const audioX = origin.x + 440;

  const assetItems = [
    ...plan.characters.map((c) => ({
      kind: 'character' as const,
      name: `角色 · ${c.name}`,
      prompt: c.prompt,
    })),
    ...plan.scenes.map((s) => ({
      kind: 'scene' as const,
      name: `场景 · ${s.name}`,
      prompt: s.prompt,
    })),
  ];

  const assetStepY = 440;
  const shotStepY = 490;

  if (assetItems.length > 0) {
    nodes.push({
      id: createNodeId('zone_assets'),
      type: 'GroupFrame',
      position: { x: assetX - 44, y: origin.y - 68 },
      style: { width: 396, height: Math.max(460, assetItems.length * assetStepY + 60) },
      zIndex: -1,
      data: { tone: 'purple', snapshot: { name: '1. 角色与场景设定区' } },
    });
  }

  if (plan.shots.length > 0) {
    nodes.push({
      id: createNodeId('zone_shot_imgs'),
      type: 'GroupFrame',
      position: { x: shotImgX - 44, y: origin.y - 68 },
      style: { width: 396, height: Math.max(480, plan.shots.length * shotStepY + 60) },
      zIndex: -1,
      data: { tone: 'amber', snapshot: { name: '2. 分镜画面生成区' } },
    });
    nodes.push({
      id: createNodeId('zone_shot_vids'),
      type: 'GroupFrame',
      position: { x: shotVidX - 44, y: origin.y - 68 },
      style: { width: 416, height: Math.max(480, plan.shots.length * shotStepY + 60) },
      zIndex: -1,
      data: { tone: 'rose', snapshot: { name: '3. 动态视频成片区' } },
    });
    nodes.push({
      id: createNodeId('zone_final_cut'),
      type: 'GroupFrame',
      position: { x: finalCutX - 44, y: origin.y - 68 },
      style: { width: 416, height: 480 },
      zIndex: -1,
      data: { tone: 'emerald', snapshot: { name: '4. 最终成片交付区' } },
    });
  }

  const assetNodeIds: string[] = [];
  assetItems.forEach((item, idx) => {
    const nid = createNodeId(`dir_${item.kind}`);
    assetNodeIds.push(nid);
    nodes.push({
      id: nid,
      type: 'ImageGenNode',
      position: { x: assetX, y: origin.y + idx * assetStepY },
      data: {
        characterName: item.kind === 'character' ? plan.characters[idx].name : undefined,
        snapshot: { name: item.name },
        params: {
          prompt: item.prompt,
          model: imageModel,
          aspect_ratio: item.kind === 'character' ? '3:4' : aspectRatio,
        },
        versions: [],
      },
    });
  });

  const shotVidIds: string[] = [];
  plan.shots.forEach((shot, idx) => {
    const rowY = origin.y + idx * shotStepY;
    const imgNodeId = createNodeId(`dir_shot_img_${idx + 1}`);
    const vidNodeId = createNodeId(`dir_shot_vid_${idx + 1}`);
    shotVidIds.push(vidNodeId);

    nodes.push({
      id: imgNodeId,
      type: 'ImageGenNode',
      position: { x: shotImgX, y: rowY },
      data: {
        snapshot: { name: `${shot.title} · 画面` },
        params: {
          prompt: shot.image_prompt,
          model: imageModel,
          aspect_ratio: aspectRatio,
        },
        versions: [],
      },
    });

    nodes.push({
      id: vidNodeId,
      type: 'VideoGenNode',
      position: { x: shotVidX, y: rowY },
      data: {
        snapshot: { name: `${shot.title} · 视频` },
        params: {
          prompt: shot.video_prompt,
          model: videoModel,
          duration_seconds: shot.duration_seconds ?? 5,
          aspect_ratio: aspectRatio,
        },
        versions: [],
      },
    });

    const visible = shot.cast?.map(name => name.trim()).filter(name => plan.characters.some(c => c.name === name));
    const restrict = visible && (visible.length > 0 || shot.cast?.length === 0);
    const castIds = restrict
      ? [...new Set(visible)].map(name => assetNodeIds[plan.characters.findIndex(c => c.name === name)])
      : assetNodeIds.slice(0, plan.characters.length);
    [...castIds, ...assetNodeIds.slice(plan.characters.length)].forEach((srcId) => {
      edges.push({
        id: createEdgeId(srcId, imgNodeId),
        source: srcId,
        target: imgNodeId,
        sourceHandle: 'image',
        targetHandle: 'ref_images',
        type: 'default',
        style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
        data: { portType: 'image', role: 'reference' },
      });
    });

    if (continuityChain && idx > 0) {
      const prevVidId = shotVidIds[idx - 1];
      edges.push({
        id: createEdgeId(prevVidId, vidNodeId),
        source: prevVidId,
        target: vidNodeId,
        sourceHandle: 'last_frame',
        targetHandle: 'first_frame',
        type: 'default',
        animated: true,
        style: { stroke: '#f59e0b', strokeWidth: 2 },
        data: { portType: 'image', role: 'continuity_next' },
      });
      edges.push({
        id: createEdgeId(imgNodeId, vidNodeId),
        source: imgNodeId,
        target: vidNodeId,
        sourceHandle: 'image',
        targetHandle: 'ref_images',
        type: 'default',
        style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
        data: { portType: 'image', role: 'reference' },
      });
    } else {
      edges.push({
        id: createEdgeId(imgNodeId, vidNodeId),
        source: imgNodeId,
        target: vidNodeId,
        sourceHandle: 'image',
        targetHandle: 'first_frame',
        type: 'default',
        style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
        data: { portType: 'image', role: 'first_frame' },
      });
    }

    if (shot.dialogue && shot.dialogue.trim()) {
      const audioId = createNodeId(`dir_aud_${idx + 1}`);
      nodes.push({
        id: audioId,
        type: 'AudioCard',
        position: { x: audioX + 20, y: rowY + 370 },
        data: {
          text: shot.dialogue.trim(),
          speaker: shot.speaker,
          voiceover: shot.voiceover,
          snapshot: { name: `${shot.title} · 配音${shot.speaker ? " · " + shot.speaker : ""}` },
        },
      });
      edges.push({
        id: createEdgeId(audioId, vidNodeId),
        source: audioId,
        target: vidNodeId,
        sourceHandle: 'audio',
        targetHandle: 'ref_audio',
        type: 'default',
        style: { stroke: PORT_COLORS.audio.stroke, strokeWidth: 2 },
        data: { portType: 'audio', role: 'ref_audio' },
      });
    }
  });

  if (shotVidIds.length > 0) {
    const finalCutId = createNodeId('dir_final_cut');
    nodes.push({
      id: finalCutId,
      type: 'FinalCutNode',
      position: {
        x: finalCutX,
        y: origin.y + 24,
      },
      data: {
        snapshot: { name: `${plan.title} · 最终成片` },
        params: { aspect_ratio: aspectRatio },
        versions: [],
      },
    });
    shotVidIds.forEach((vidId) => {
      edges.push({
        id: createEdgeId(vidId, finalCutId),
        source: vidId,
        target: finalCutId,
        sourceHandle: 'video',
        targetHandle: 'clips',
        type: 'default',
        style: { stroke: '#10b981', strokeWidth: 2 },
        data: { portType: 'video', role: 'reference' },
      });
    });
  }

  return { nodes, edges };
}

/** 将结构化方案转为 2 分区多图图文套图骨架（风格基准区 → 封面 + N 张内页配图，小红书 / 抖音图文通用） */
export function buildPhotoCarouselGraphFromPlan(
  plan: DirectorPlan,
  origin: { x: number; y: number } = { x: 80, y: 110 },
  options: {
    aspectRatio?: string;
    imageModel?: string;
  } = {}
): { nodes: CanvasNodeRecord[]; edges: CanvasEdgeRecord[] } {
  const nodes: CanvasNodeRecord[] = [];
  const edges: CanvasEdgeRecord[] = [];
  const aspectRatio = options.aspectRatio || '3:4';
  const imageModel = options.imageModel || 'image-01';

  const styleX = origin.x;
  const slidesX = origin.x + 440;
  const styleId = createNodeId('photo_style');

  const stylePromptParts = [
    plan.scenes[0]?.prompt,
    plan.characters[0]?.prompt,
  ].filter((p): p is string => Boolean(p && p.trim()));
  const stylePrompt =
    stylePromptParts.length > 0
      ? `确立整套图文的统一光线、配色与构图质感（画面干净无乱码文字）：${stylePromptParts.join('；')}`
      : `围绕「${plan.title}」确立整套图文的统一视觉风格参考图：柔和自然光线、清晰质感、低饱和杂志风生活实拍，画面干净无乱码文字`;

  const slides = plan.shots.length > 0 ? plan.shots : fallbackDirectorPlan(plan.title, '轻快种草', 4).shots;
  const rows = Math.ceil(slides.length / 2);

  nodes.push(
    {
      id: createNodeId('zone_photo_style'),
      type: 'GroupFrame',
      position: { x: styleX - 44, y: origin.y - 68 },
      style: { width: 396, height: 460 },
      zIndex: -1,
      data: { tone: 'purple', snapshot: { name: '1. 视觉风格基准区' } },
    },
    {
      id: createNodeId('zone_photo_slides'),
      type: 'GroupFrame',
      position: { x: slidesX - 44, y: origin.y - 68 },
      style: { width: 836, height: Math.max(480, rows * 450 + 80) },
      zIndex: -1,
      data: { tone: 'amber', snapshot: { name: `2. 封面与内页套图生成区（${aspectRatio}）` } },
    },
    {
      id: styleId,
      type: 'ImageGenNode',
      position: { x: styleX, y: origin.y },
      data: {
        snapshot: { name: '风格基准参考图' },
        params: {
          prompt: stylePrompt,
          model: imageModel,
          aspect_ratio: aspectRatio,
        },
        versions: [],
      },
    }
  );

  slides.forEach((shot, idx) => {
    const slideId = createNodeId(`photo_slide_${idx + 1}`);
    const labelSuffix = idx === 0 ? '封面主图' : shot.title.replace(/^镜\s*\d+\s*·?\s*/, '') || `内页 ${idx}`;
    nodes.push({
      id: slideId,
      type: 'ImageGenNode',
      position: {
        x: slidesX + (idx % 2) * 400,
        y: origin.y + Math.floor(idx / 2) * 450,
      },
      data: {
        snapshot: { name: `图 ${idx + 1} · ${labelSuffix}` },
        params: {
          prompt: `${shot.image_prompt}，与参考图保持统一光影与色调，干净无乱码文字`,
          model: imageModel,
          aspect_ratio: aspectRatio,
        },
        versions: [],
      },
    });
    edges.push({
      id: createEdgeId(styleId, slideId),
      source: styleId,
      target: slideId,
      sourceHandle: 'image',
      targetHandle: 'ref_images',
      type: 'default',
      style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
      data: { portType: 'image', role: 'reference' },
    });
  });

  return { nodes, edges };
}

export const BUILTIN_WORKFLOW_BLUEPRINTS: BuiltinCanvasBlueprint[] = [
  {
    id: 'builtin-short-drama',
    name: '竖屏剧情短片标准流水线',
    tag: '角色一致 + 自动合片',
    description: '角色定妆 + 场景概念 → 三镜连贯画面 → 视频生成 → 最终 MP4 成片交付',
    build: () =>
      buildGraphFromDirectorPlan(
        fallbackDirectorPlan('温情写实短片，三镜起承转合讲述核心故事', '写实电影感', 3),
        { x: 80, y: 110 },
        { aspectRatio: '9:16', continuityChain: false }
      ),
  },
  {
    id: 'builtin-product-promo',
    name: '产品卖点宣传片流水线',
    tag: '开场吸睛 + 卖点演示',
    description: '痛点钩子 → 核心演示 → 高光收尾，适合抖音/视频号/小红书产品推广',
    build: () =>
      buildGraphFromDirectorPlan(
        fallbackDirectorPlan('产品痛点引入、核心功能直观展示与行动号召收尾', '高质感商业广告', 3),
        { x: 80, y: 110 },
        { aspectRatio: '9:16', continuityChain: true }
      ),
  },
  {
    id: 'builtin-sequence-grid',
    name: '四宫格连贯分镜工作流',
    tag: '2×2 四连镜',
    description: '设定参考 → 四宫格分镜板（一次生成 4 连镜）→ 精选镜头生视频',
    build: () => {
      const charId = createNodeId('bp_char');
      const gridId = createNodeId('bp_grid');
      const vidId = createNodeId('bp_vid');
      const finalId = createNodeId('bp_final');
      return {
        nodes: [
          {
            id: charId,
            type: 'ImageGenNode',
            position: { x: 80, y: 120 },
            data: {
              snapshot: { name: '主角定妆照' },
              params: { prompt: '电影级角色半身定妆照，清晰面部特征与标志服装', aspect_ratio: '3:4' },
              versions: [],
            },
          },
          {
            id: gridId,
            type: 'SequenceGridNode',
            position: { x: 480, y: 120 },
            data: {
              snapshot: { name: '四宫格分镜板' },
              params: { prompt: '主角步入镜头 → 发现线索停步 → 特写眼神变化 → 动作转折', aspect_ratio: '16:9' },
              versions: [],
            },
          },
          {
            id: vidId,
            type: 'VideoGenNode',
            position: { x: 880, y: 120 },
            data: {
              snapshot: { name: '动态视频镜头' },
              params: { prompt: '平滑跟拍推进，动作自然连贯', duration_seconds: 5, aspect_ratio: '9:16' },
              versions: [],
            },
          },
          {
            id: finalId,
            type: 'FinalCutNode',
            position: { x: 1300, y: 120 },
            data: {
              snapshot: { name: '最终成片交付' },
              params: { aspect_ratio: '9:16' },
              versions: [],
            },
          },
        ],
        edges: [
          {
            id: createEdgeId(charId, gridId),
            source: charId,
            target: gridId,
            sourceHandle: 'image',
            targetHandle: 'ref_images',
            type: 'default',
            style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
            data: { portType: 'image', role: 'reference' },
          },
          {
            id: createEdgeId(gridId, vidId),
            source: gridId,
            target: vidId,
            sourceHandle: 'image',
            targetHandle: 'first_frame',
            type: 'default',
            style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
            data: { portType: 'image', role: 'first_frame' },
          },
          {
            id: createEdgeId(vidId, finalId),
            source: vidId,
            target: finalId,
            sourceHandle: 'video',
            targetHandle: 'clips',
            type: 'default',
            style: { stroke: '#10b981', strokeWidth: 2 },
            data: { portType: 'video', role: 'reference' },
          },
        ],
      };
    },
  },
  {
    id: 'builtin-photo-carousel',
    name: '多图图文套图工作流',
    tag: '3:4 套图 · 风格统一',
    description: '视觉风格基准 → 封面主图 + 3 张内页配图，适合小红书 / 抖音图文笔记与轮播套图',
    build: () => {
      const styleId = createNodeId('bp_style');
      const slideSpecs = [
        {
          key: 'cover',
          name: '图 1 · 吸睛封面主图',
          prompt: '小红书 / 抖音图文 3:4 封面主图：简洁干净的暖光生活场景特写，主体突出、留白舒适，一眼传达核心痛点与情绪，不带乱码文字',
        },
        {
          key: 'pain',
          name: '图 2 · 痛点与场景展开',
          prompt: '统一风格的 3:4 图文内页：真实日常使用痛点与前后对比细节，自然光线与生活化质感，构图克制清晰',
        },
        {
          key: 'feature',
          name: '图 3 · 核心亮点特写',
          prompt: '统一风格的 3:4 图文内页：聚焦核心功能或关键步骤的近景实拍质感，视觉焦点明确，色调与封面保持一致',
        },
        {
          key: 'summary',
          name: '图 4 · 总结与行动收尾',
          prompt: '统一风格的 3:4 图文尾图：温暖松弛的完成态生活桌面或使用结果氛围图，留出清晰视觉呼吸感，方便读者收藏回看',
        },
      ];
      const slideIds = slideSpecs.map((s) => createNodeId(`bp_slide_${s.key}`));
      const nodes: CanvasNodeRecord[] = [
        {
          id: createNodeId('zone_photo_style'),
          type: 'GroupFrame',
          position: { x: 36, y: 42 },
          style: { width: 396, height: 460 },
          zIndex: -1,
          data: { tone: 'purple', snapshot: { name: '1. 视觉风格基准区' } },
        },
        {
          id: createNodeId('zone_photo_slides'),
          type: 'GroupFrame',
          position: { x: 476, y: 42 },
          style: { width: 836, height: 960 },
          zIndex: -1,
          data: { tone: 'amber', snapshot: { name: '2. 封面与内页套图生成区（3:4）' } },
        },
        {
          id: styleId,
          type: 'ImageGenNode',
          position: { x: 80, y: 110 },
          data: {
            snapshot: { name: '风格基准参考图' },
            params: {
              prompt: '确立整套图文的统一光影、色彩与材质基调：柔和晨光、暖白橡木质感、低饱和杂志风生活实拍，画面干净无文字',
              aspect_ratio: '3:4',
            },
            versions: [],
          },
        },
        ...slideSpecs.map((spec, idx) => ({
          id: slideIds[idx],
          type: 'ImageGenNode' as const,
          position: {
            x: 520 + (idx % 2) * 400,
            y: 110 + Math.floor(idx / 2) * 450,
          },
          data: {
            snapshot: { name: spec.name },
            params: {
              prompt: spec.prompt,
              aspect_ratio: '3:4',
            },
            versions: [],
          },
        })),
      ];
      const edges: CanvasEdgeRecord[] = slideIds.map((targetId) => ({
        id: createEdgeId(styleId, targetId),
        source: styleId,
        target: targetId,
        sourceHandle: 'image',
        targetHandle: 'ref_images',
        type: 'default',
        style: { stroke: PORT_COLORS.image.stroke, strokeWidth: 2 },
        data: { portType: 'image', role: 'reference' },
      }));
      return { nodes, edges };
    },
  },
];
