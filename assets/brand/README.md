# Gravity 品牌图标

`gravity-master.png` 为已确认的引力光环精修版原图。保留原图作为所有平台图标的唯一来源。

在仓库根目录安装依赖后运行 `node scripts/generate-brand-icons.mjs`，使用工作区已有的 sharp 生成桌面端和网站 PNG、Windows ICO、macOS ICNS 以及 Windows 托盘资源。生成结果应一并提交，正常构建无需再次生成。

macOS 图标采用深蓝满幅底图，由系统处理遮罩与间距，避免重复透明留白产生套框；Windows ICO 包含 16–256 像素共七档尺寸。网站通过 Next.js 的 favicon、icon、apple-icon 文件约定加载图标。
