import {expect,it} from 'vitest';
import type {Asset} from '@gravity/core';
import {assetLibraryPage} from './assetLibraryPage';
const item=(id:string,tags:string[]=[]):Asset=>({id,kind:'real',type:'text',title:id,body:'内容',tags,createdAt:1});
it('excludes intent history before counting and paging while keeping real references',()=>{
 const rows=[...Array.from({length:65},(_,i)=>item(`intent${i}`,['task-creative-intent'])),item('参考',['creative-reference']),...Array.from({length:60},(_,i)=>item(`文档${i}`))];
 const first=assetLibraryPage(rows,{libraryOnly:'1'}),second=assetLibraryPage(rows,{libraryOnly:'1',cursor:first.nextCursor!});
 expect(first.total).toBe(61);expect(first.assets).toHaveLength(60);expect(first.assets[0].id).toBe('参考');expect(second.assets).toHaveLength(1);expect(second.nextCursor).toBeNull();expect(assetLibraryPage(rows,{}).total).toBe(126);
});
it('applies query and type filters without exposing internal history',()=>{
 expect(assetLibraryPage([item('想法',['task-creative-intent']),item('参考')],{libraryOnly:'1',query:'想法'}).total).toBe(0);
 expect(assetLibraryPage([item('参考')],{libraryOnly:'1',type:'image'}).total).toBe(0);
});
