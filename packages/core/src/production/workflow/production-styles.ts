export const productionStyles = ['自然写实', '电影叙事', '产品演示', '二维动画', '三维动画'] as const;
export type ProductionStyle = (typeof productionStyles)[number];
