import { expect, it } from 'vitest';
import { watchPublishHttp, recordPublishHttp, publishHttpFailure } from './publish-http';
it('仅报告当前投稿标签页的接口 461，不把其他请求或成功响应当回执',()=>{
 const stop=watchPublishHttp(7);
 for(const detail of [{tabId:8,url:'https://creator.xiaohongshu.com/api/test',statusCode:461},{tabId:7,url:'https://creator.xiaohongshu.com/image.png',statusCode:461},{tabId:7,url:'https://creator.xiaohongshu.com/api/test',statusCode:200}])recordPublishHttp(detail);
 expect(publishHttpFailure(7)).toBeNull();
 recordPublishHttp({tabId:7,url:'https://creator.xiaohongshu.com/api/test',statusCode:461});
 expect(publishHttpFailure(7)).toContain('HTTP 461');
 stop();expect(publishHttpFailure(7)).toBeNull();
});
