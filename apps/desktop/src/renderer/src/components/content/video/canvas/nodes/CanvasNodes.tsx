import { FinalCutNode } from './FinalCutNode';
import { ImageGenNode, SequenceGridNode } from './ImageGenNode';
import {
  AssetCardNode,
  AudioNode,
  GroupFrameNode,
  PromptNode,
  StickyNoteNode,
} from './UtilityCanvasNodes';
import { VideoGenNode } from './VideoGenNode';

export {
  AssetCardNode,
  AudioNode,
  FinalCutNode,
  GroupFrameNode,
  ImageGenNode,
  PromptNode,
  SequenceGridNode,
  StickyNoteNode,
  VideoGenNode,
};

export const gravityCanvasNodeTypes = {
  ImageGenNode,
  VideoGenNode,
  SequenceGridNode,
  FinalCutNode,
  PromptCard: PromptNode,
  AudioCard: AudioNode,
  AssetCard: AssetCardNode,
  ImageCard: AssetCardNode,
  VideoCard: AssetCardNode,
  GroupFrame: GroupFrameNode,
  StickyNote: StickyNoteNode,
} as const;
