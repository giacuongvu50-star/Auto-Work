/** Electron IPC 会包装异常；产品界面只显示恢复操作所需的信息。 */
export function referenceError(error:unknown):string {
  const message=error instanceof Error?error.message:String(error);
  return message.replace(/^Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/,'').replace(/^Error:\s*/,'');
}
