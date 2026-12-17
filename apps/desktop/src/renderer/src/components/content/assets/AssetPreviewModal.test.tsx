// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '@gravity/core';
import AssetPreviewModal from './AssetPreviewModal';
const exportImage = vi.fn();
const asset: Asset = {id:'image-a',kind:'generated',type:'image',title:'自拍对照',filePath:'/assets/selfie.png',tags:[],createdAt:1};
beforeEach(() => { exportImage.mockReset(); (window as unknown as {gravity:unknown}).gravity = {assets:{exportImage}}; });
afterEach(cleanup);
it('下载仅传素材编号，保存期间禁用重复点击并显示完成反馈', async () => {
  let finish!: (value: {canceled:boolean}) => void;
  exportImage.mockReturnValue(new Promise(resolve => {finish = resolve;}));
  render(<AssetPreviewModal asset={asset} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button',{name:'下载原图'}));
  const busy = screen.getByRole('button',{name:'正在保存…'});
  expect(busy).toBeDisabled(); fireEvent.click(busy);
  expect(exportImage).toHaveBeenCalledExactlyOnceWith('image-a');
  finish({canceled:false}); expect(await screen.findByRole('status')).toHaveTextContent('原图已保存');
});
it('取消不显示成功，失败保留预览并允许重试', async () => {
  exportImage.mockResolvedValueOnce({canceled:true}).mockRejectedValueOnce(new Error("Error invoking remote method 'assets:export-image': Error: 找不到原图"));
  render(<AssetPreviewModal asset={asset} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button',{name:'下载原图'}));
  expect(await screen.findByRole('button',{name:'下载原图'})).toBeEnabled(); expect(screen.queryByRole('status')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'下载原图'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/^找不到原图$/);
  expect(screen.getByAltText('自拍对照')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'下载原图'})).toBeEnabled();
});
it('占位图、远程链接及无文件记录不提供下载', () => {
  const {rerender} = render(<AssetPreviewModal asset={{...asset,tags:['placeholder']}} onClose={vi.fn()} />);
  expect(screen.queryByRole('button',{name:'下载原图'})).not.toBeInTheDocument();
  rerender(<AssetPreviewModal asset={{...asset,filePath:undefined}} onClose={vi.fn()} />);
  expect(screen.queryByRole('button',{name:'下载原图'})).not.toBeInTheDocument();
  rerender(<AssetPreviewModal asset={{...asset,filePath:'https://example.com/image.png'}} onClose={vi.fn()} />);
  expect(screen.queryByRole('button',{name:'下载原图'})).not.toBeInTheDocument();
});
