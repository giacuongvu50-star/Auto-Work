// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ReplicaCompare from './ReplicaCompare';
const preview=vi.fn();
beforeEach(()=>{
  preview.mockReset().mockResolvedValue('/preview.webm');
  Object.defineProperty(window,'gravity',{configurable:true,value:{replica:{preview}}});
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue(undefined);
});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
it('预览读取失败后，用户可重新载入相同镜头并继续播放',async()=>{
  preview.mockRejectedValueOnce(Error('预览暂时不可用'));
  render(<ReplicaCompare taskId="t" referenceId="ref" start={0} end={3}/>);
  fireEvent.click(await screen.findByRole('button',{name:'重新载入预览'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'同步播放'})).toBeEnabled());
  expect(preview).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button',{name:'同步播放'}));
  expect(await screen.findByRole('button',{name:'暂停'})).toBeEnabled();
});
it('play 拒绝后重载双路预览，清除错误并恢复播放控制',async()=>{
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(Error('decode failed'));
  render(<ReplicaCompare taskId="t" referenceId="ref" outputId="out" start={1} end={4}/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'同步播放'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'同步播放'}));
  fireEvent.click(await screen.findByRole('button',{name:'重新载入预览'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'同步播放'})).toBeEnabled());
  expect(preview).toHaveBeenCalledTimes(4);
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'同步播放'}));
  expect(await screen.findByRole('button',{name:'暂停'})).toBeEnabled();
});
