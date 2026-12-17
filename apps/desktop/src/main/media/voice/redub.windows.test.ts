import { expect, it } from 'vitest';
import { qwenVoiceScript } from './redub';

it.each(['arm64', 'x64'])('Windows %s loads the PyTorch CustomVoice engine', arch => {
  const script = qwenVoiceScript('win32', arch);
  expect(script).toContain('from qwen_tts import Qwen3TTSModel');
  expect(script).toContain('sf.write(output, audio[0], rate)');
  expect(script).not.toContain('mlx_audio');
});

it('keeps the existing Apple Silicon voice engine', () => {
  expect(qwenVoiceScript('darwin', 'arm64')).toContain('from mlx_audio.tts.utils import load_model');
});
