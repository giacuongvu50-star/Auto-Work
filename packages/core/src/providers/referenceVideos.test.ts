import {expect,it,vi} from 'vitest';
import {parseReferenceVideos,searchReferenceVideos,resolveReferenceVideo} from './referenceVideos';
const id='7471252140422401337',config={clientKey:'app',clientSecret:'secret',deviceId:'1234'};
const row={item_id:id,title:'小程序报价拆解',nickname:'作者',cover:'https://example.com/cover.jpg'};
const response=(raw:unknown)=>new Response(JSON.stringify(raw));
const result={err_no:0,data:{data:{video_list:[row]}}};
it('按官方搜索契约解析并去重，不将文章或任意地址当视频',()=>{
 expect(parseReferenceVideos({data:{data:{video_list:[row,row,{title:'文章'},{...row,item_id:'../x'}]}}})).toEqual([{id,platform:'douyin',title:row.title,author:'作者',coverUrl:row.cover,url:'https://www.douyin.com/video/'+id}]);
 expect(()=>parseReferenceVideos({})).toThrow('格式异常');
});
it('使用官方稳定应用凭证和关键词搜索，结果不含密钥',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({data:{error_code:0,access_token:'token'}})).mockResolvedValueOnce(response(result));
 const items=await searchReferenceVideos(config,'小程序 报价',fetcher);
 expect(fetcher.mock.calls[0][0]).toBe('https://open.douyin.com/oauth/stable_client_token/');
 expect(new URL(fetcher.mock.calls[1][0]).searchParams.get('keyword')).toBe('小程序 报价');
 expect(fetcher.mock.calls[1][1].headers['access-token']).toBe('token');expect(JSON.stringify(items)).not.toContain('secret');
});
it('缺配置不联网，未开通权限明确报错并隐藏上游内容',async()=>{
 const fetcher=vi.fn();await expect(searchReferenceVideos({...config,clientSecret:''},'报价',fetcher)).rejects.toMatchObject({status:503});expect(fetcher).not.toHaveBeenCalled();
 fetcher.mockResolvedValueOnce(response({data:{error_code:0,access_token:'token'}})).mockResolvedValueOnce(response({err_no:28001018,err_msg:'secret'}));
 await expect(searchReferenceVideos(config,'报价',fetcher)).rejects.toThrow('尚未开通');
});
it('官方内嵌响应只返回经过验证的播放器地址，不返回或执行HTML',async()=>{
 const fetcher=vi.fn().mockResolvedValue(response({err_no:0,data:{iframe_code:`<iframe src="https://open.douyin.com/player/video?vid=${id}&autoplay=1"></iframe><script>bad()</script>`}}));
 expect(await resolveReferenceVideo(id,fetcher)).toEqual({embedUrl:`https://open.douyin.com/player/video?vid=${id}&autoplay=0`});
 expect(fetcher.mock.calls[0][1].headers).toBeUndefined();
});
it('拒绝恶意播放器地址、错配ID及非公开视频',async()=>{
 for(const src of ['https://evil.test/player/video?vid='+id,'https://open.douyin.com/player/video?vid=1111111111111111111','https://evil@open.douyin.com/player/video?vid='+id]){
  await expect(resolveReferenceVideo(id,vi.fn().mockResolvedValue(response({err_no:0,data:{iframe_code:`<iframe src="${src}">`}})))).rejects.toThrow('地址无效');
 }
 await expect(resolveReferenceVideo(id,vi.fn().mockResolvedValue(response({err_no:28003004,data:{}})))).rejects.toMatchObject({status:422});
 const fetcher=vi.fn();await expect(resolveReferenceVideo('../bad',fetcher)).rejects.toMatchObject({status:400});expect(fetcher).not.toHaveBeenCalled();
});
