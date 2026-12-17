// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import ManualVideoBoundary from './ManualVideoBoundary';
afterEach(cleanup);
it('opening advanced settings does not expose an old draft as the current generation action',()=>{
 const generate=vi.fn();render(<ManualVideoBoundary><p>旧通勤脚本</p><button onClick={generate}>生成视频</button></ManualVideoBoundary>);
 expect(screen.queryByRole('button',{name:'生成视频'})).toBeNull();expect(screen.getByText(/不会沿用或替换/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'我了解，打开独立手动版本'}));expect(screen.getByText('旧通勤脚本')).toBeTruthy();expect(generate).not.toHaveBeenCalled();
});
