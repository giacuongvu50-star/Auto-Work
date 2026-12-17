// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useWorkspaceScroll } from './useWorkspaceScroll';
afterEach(()=>{cleanup();localStorage.clear();});
function View({scope='p:calendar',location='task:media'}:{scope?:string;location?:string}){const ref=useRef<HTMLDivElement>(null);useWorkspaceScroll(ref,scope);return <div ref={ref} data-testid="root"><section data-work-location={location}>正文</section><div data-scroll-memory="editor" data-testid="editor"/></div>;}
it('正文异步出现后恢复滚动，用户移动后保存，隔离工作空间',async()=>{
 localStorage.setItem('gravity:scroll:p:calendar:task:media:main','120');const view=render(<View/>);const root=screen.getByTestId('root');Object.defineProperty(root,'scrollHeight',{configurable:true,value:1000});Object.defineProperty(root,'clientHeight',{configurable:true,value:400});view.rerender(<View location="task:media"/>);
 expect(root.scrollTop).toBe(120);fireEvent.wheel(root);root.scrollTop=240;fireEvent.scroll(root);expect(localStorage.getItem('gravity:scroll:p:calendar:task:media:main')).toBe('240');view.rerender(<View scope="other:calendar"/>);await waitFor(()=>expect(root.scrollTop).toBe(0));
});
