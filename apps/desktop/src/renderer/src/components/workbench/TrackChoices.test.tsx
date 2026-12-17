// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { TrackRecommendation } from '@gravity/core';
import TrackChoices from './TrackChoices';

const recommendations: TrackRecommendation[] = [
  { trackId: 'work-vlog', trackName: '打工人日常 vlog', reason: '最贴近你原话，先立人设', fitScore: 92 },
  { trackName: '职场成长', reason: '同一批素材可以接咨询', fitScore: 84 },
];

afterEach(cleanup);

describe('赛道推荐可点击选择', () => {
  it('直接点赛道就返回该赛道，不需要用户手打', () => {
    const onSelect = vi.fn();
    render(<TrackChoices recommendations={recommendations} onSelect={onSelect} />);
    const choice = screen.getByRole('button', { name: /打工人日常 vlog/ });
    expect(choice).toHaveAttribute('title', '推荐理由：最贴近你原话，先立人设');
    expect(screen.getByText('匹配 92')).toBeInTheDocument();
    fireEvent.click(choice);
    expect(onSelect).toHaveBeenCalledWith(recommendations[0]);
  });

  it('提供「都不太合适」，并遵守忙碌禁用', () => {
    const onSelect = vi.fn();
    const onNone = vi.fn();
    render(<TrackChoices recommendations={recommendations} onSelect={onSelect} onNone={onNone} />);
    fireEvent.click(screen.getByRole('button', { name: '都不太合适' }));
    expect(onNone).toHaveBeenCalledOnce();
    cleanup();
    render(<TrackChoices recommendations={recommendations} onSelect={onSelect} disabled />);
    expect(screen.getByRole('button', { name: /打工人日常 vlog/ })).toBeDisabled();
  });

  it('没有推荐时不渲染', () => {
    const { container } = render(<TrackChoices recommendations={[]} onSelect={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
