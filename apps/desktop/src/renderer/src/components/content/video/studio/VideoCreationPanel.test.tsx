// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import VideoCreationPanel from './ExplainerPanel';
vi.mock('./StudioPanel',()=>({default:({sourceVariant}:{sourceVariant?:{id:string}})=><label>画面草稿<input defaultValue={sourceVariant?.id}/></label>}));
vi.mock('./SequenceVideoPanel',()=>({default:({mode}:{mode:string})=><label>{mode}<input/></label>}));
afterEach(()=>{cleanup();localStorage.clear();});
it('默认画面创作，切换不同形式保留草稿与已选方案，重开恢复形式',()=>{
 const props={tasks:[],sourceVariant:{id:'chosen',title:'主题',body:'正文',hashtags:[]},onClose:vi.fn()};
 const view=render(<VideoCreationPanel {...props}/>);
 expect(screen.getByLabelText('画面草稿')).toHaveValue('chosen');
 fireEvent.change(screen.getByLabelText('画面草稿'),{target:{value:'已编辑画面'}});
 fireEvent.click(screen.getByRole('button',{name:/分镜故事/}));expect(screen.getByLabelText('story')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/配音解说/}));expect(screen.getByLabelText('narrated')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/画面视频/}));expect(screen.getByLabelText('画面草稿')).toHaveValue('已编辑画面');
 fireEvent.click(screen.getByRole('button',{name:/分镜故事/}));view.unmount();render(<VideoCreationPanel {...props}/>);expect(screen.getByRole('button',{name:/分镜故事/})).toHaveAttribute('aria-pressed','true');
});
