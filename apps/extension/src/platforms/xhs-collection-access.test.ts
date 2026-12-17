// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { collectionAccessFailure, verifyXhsCollectionAccount } from './xhs-collection-access';
afterEach(()=>{document.body.innerHTML='';});
it('账号不一致返回采集专用的结构化错误，不再显示停止发布',()=>{
  try { verifyXhsCollectionAccount(document,'b'.repeat(24),'a'.repeat(24));throw Error('should fail'); }
  catch(error){expect(collectionAccessFailure(error)).toEqual({error:expect.not.stringContaining('发布'),access:{kind:'mismatch',observedAccountId:'a'.repeat(24)}});}
});
it('登录和安全验证均可恢复，身份未知不能作为登录成功',()=>{
  document.body.textContent='扫码登录';expect(()=>verifyXhsCollectionAccount(document,'b'.repeat(24),null)).toThrow('登录或验证');
  document.body.textContent='安全验证';expect(()=>verifyXhsCollectionAccount(document,'b'.repeat(24),null)).toThrow('登录或验证');
  document.body.textContent='';expect(()=>verifyXhsCollectionAccount(document,'b'.repeat(24),null)).toThrow('尚未读取');
});
it('忽略自身提示但仍检查当前身份及矛盾的页面证据',()=>{
  document.body.innerHTML='<aside data-gravity-collection-login>扫码登录</aside>';
  expect(()=>verifyXhsCollectionAccount(document,'b'.repeat(24),'b'.repeat(24))).not.toThrow();
  document.body.innerHTML+='<header><a href="https://www.xiaohongshu.com/user/profile/'+ 'a'.repeat(24)+'">A</a></header>';
  expect(()=>verifyXhsCollectionAccount(document,'b'.repeat(24),'b'.repeat(24))).toThrow('不一致');
});
