import { Component, type ReactNode } from 'react';
export default class WorkspaceRecovery extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-8" role="alert">
      <h1 className="text-xl font-semibold">工作台显示遇到问题</h1>
      <p className="text-sm text-muted-foreground">已保存的草稿和任务记录仍保留。后台请求可能仍在执行；重新加载只恢复页面，不会重新提交生成或投稿。</p>
      <button className="self-start rounded-md border border-border px-4 py-2 text-sm focus-visible:outline focus-visible:outline-2" onClick={()=>window.location.reload()}>重新加载工作台</button>
      <p className="text-xs text-muted-foreground">如果仍然出现此提示，请保留本机数据并联系支持，无需清空任务。</p>
    </main>;
  }
}
