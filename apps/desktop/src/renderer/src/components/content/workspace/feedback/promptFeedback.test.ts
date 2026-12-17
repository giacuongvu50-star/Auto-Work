import {expect,it} from 'vitest';
import {promptErrorMessage} from './promptFeedback';
it('响应中断显示可操作提示而非原始 terminated',()=>{
 expect(promptErrorMessage('terminated')).toBe('描述生成连接中断，尚未收到完整结果，请重试未完成项');
});
