export default function UsageGuide() {
  return <details className="rounded-lg border border-border bg-card p-3 text-sm">
    <summary className="cursor-pointer font-medium text-primary">使用教程 · 从建档到发布与数据读取</summary>
    <ol className="mt-3 list-decimal space-y-3 pl-5 text-muted-foreground">
      <li><strong className="text-foreground">完成准备：</strong>在设置 → 服务与数据连接并登录 Gravity 服务端，在工作台完成建档、策略和任务计划。素材库导入要发布的图片。</li>
      <li><strong className="text-foreground">绑定账号：</strong>在媒体账号中心绑定小红书。绑定成功后，在安装插件的 Chrome 或 Edge 中也登录同一小红书账号；绑定窗口的登录状态不会自动复制到插件浏览器。</li>
      <li><strong className="text-foreground">配置与连接：</strong>到数据中心选择账号，在小红书网页点击“我”，将本人主页的地址保存到“用于核对身份的账号主页”。地址形如 https://www.xiaohongshu.com/user/profile/账号ID。第一次发布或读取时，按页面里的“连接并准备”向导安装插件、连接浏览器、填写一次配对码；Windows 点一次“连接浏览器”即可，macOS 按向导里的命令注册。**配对成功后这台浏览器会被记住**，重启 Gravity 或重新打开浏览器会自动恢复，不需要每次重新填；只有重装、更换浏览器配置或点“忘记这台浏览器”后才需要重新配对。浏览器和 Gravity 须保持运行（Windows 上关闭窗口会收进系统托盘，Gravity 仍在后台运行）。</li>
      <li><strong className="text-foreground">审核后发布：</strong>在任务看板打开任务，生成内容并审核通过。在发布助手选择账号，图文选择 1–9 张图片，视频选择一段 MP4，核对标题和配文后点击“发布到小红书”。保持 Gravity 和插件浏览器运行，插件核对账号后上传素材、填写并提交。仅打开备用发布入口不会触发自动填写。</li>
      <li><strong className="text-foreground">查看结果：</strong>发布助手显示准备、上传、提交、审核中或发布成功。成功后自动保存作品链接。遇到登录或验证，请在浏览器完成，再按提示继续；结果待确认时点击“核对平台结果”，不要重复发布。</li>
      <li><strong className="text-foreground">已经手动发布：</strong>在插件浏览器打开该篇作品详情页，然后在发布助手选择账号，点击“从浏览器读取作品”。插件核对作者、登录身份和当前方案标题后保存链接，无需复制网址。标题被手动改过时先在 Gravity 对齐方案；多篇匹配时关闭无关详情页。</li>
      <li><strong className="text-foreground">删除后重发：</strong>先在小红书删除原作品，再回到原任务，勾选“我已在小红书删除”并确认。旧记录和指标会保留。自动重发点击“重新发布到小红书”；已手动重发则打开新作品详情页，在原任务点击“从浏览器读取新作品”。链接检查不能代替删除确认，发布结果待核对时不要重复提交。</li>
      <li><strong className="text-foreground">读取数据：</strong>账号指标：浏览器打开本人主页，在媒体账号中心点击刷新。作品指标：打开已登记作品详情页，在数据中心选择对应账号和作品，点击“读取并保存”。页面不可见的指标不会被填成零。</li>
    </ol>
    <p className="mt-3 text-xs text-muted-foreground">0.8.51 起会提前提示浏览器里的平台登录状态；0.8.54 起会定时核实知乎已发布长文是否还在创作中心列表，连续两次找不到只提示「疑似已删除」，不会自动删记录。旧版插件仍可发布，只是没有这些提前检查。小红书视频需要 0.8.49 或以上版本插件。升级插件后重新加载扩展、配对并刷新小红书页面。若没有进度或报错，请反馈发布助手的完整提示；“审核中”需要平台实际回执，不能仅凭页面打开判断成功。</p>
  </details>;
}
