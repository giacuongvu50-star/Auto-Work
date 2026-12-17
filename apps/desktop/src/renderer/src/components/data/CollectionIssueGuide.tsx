import type { ScheduledWork } from '../../../../shared/collectionSchedule';
export function collectionIssueSteps(reason: string): string[] {
  if (/绑定|归属/.test(reason)) return ['在下方选择这条作品所属的媒体账号，再选择该作品。', '核对账号与作品一致后，点击「读取并保存」。'];
  if (/主页链接/.test(reason)) return ['在下方账号信息中填写该账号的个人主页链接并保存。', '确认所选作品后，点击「读取并保存」。'];
  if (/登录|验证码|身份|不一致/.test(reason)) return ['打开所选账号的平台页面，登录正确账号；如有验证码，请自行完成。', '返回这里，确认账号与作品后，点击「读取并保存」。'];
  if (/标题|未找到|找不到|作品链接|请打开目标|页面已离开/.test(reason)) return ['打开下方「查看已登记作品」核对作品是否存在，以及是否属于当前账号。', '作品存在：确认平台已登录正确账号，再点击「读取并保存」。作品已删除：确认后可用「标为失效」停止后续采集。'];
  if (/插件|连接|通信/.test(reason)) return ['按下方连接提示恢复浏览器采集连接，并保持浏览器打开。', '连接就绪后，点击「读取并保存」。'];
  if (/不支持/.test(reason)) return ['该渠道暂不支持自动读取，当前无法通过重试解决。可在数据中心手动回填已核实的指标。'];
  return ['确认平台页面可以正常打开、当前账号已登录；若有其他采集正在运行，请等待它完成。', '在下方确认目标作品，再点击「读取并保存」。'];
}
export default function CollectionIssueGuide({ work, onClose, completed }: { work: ScheduledWork; onClose: () => void; completed: boolean }) {
  const reason = (work.blocked || work.result || '采集未完成').replace(/https?:\/\/[^\s；，]+/g, '作品页面');
  return <aside className="gravity-collection-issue" role="status" aria-label="作品问题处理提示">
    <div className="flex items-center justify-between gap-4"><h3>{completed ? '本次读取已完成' : '接下来这样处理'}</h3><button type="button" className="wb-link" onClick={onClose}>关闭提示</button></div>
    {completed ? <p>本次数据已保存，可返回作品表现查看。</p> : <><p>{reason}</p><ol>{collectionIssueSteps(reason).map(step => <li key={step}>{step}</li>)}</ol></>}
  </aside>;
}
