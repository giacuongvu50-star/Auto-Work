import type { CreativeAudio } from './creativeWorkspace';

export function validateCreativeAudio(value: unknown): CreativeAudio {
  const audio = value as CreativeAudio | undefined;
  if (!audio || ['music', 'narration', 'ambient'].some(key => typeof (audio as unknown as Record<string, unknown>)[key] !== 'boolean')) {
    throw Error('视频必须明确声音要求：music（配乐）、narration（旁白与人声）、ambient（环境声）均为布尔值');
  }
  return { music: audio.music, narration: audio.narration, ambient: audio.ambient };
}

export function creativeAudioEnabled(audio: CreativeAudio): boolean {
  return audio.music || audio.narration || audio.ambient;
}

export function withCreativeAudio(prompt: string, audio: CreativeAudio): string {
  const rules = [
    audio.music ? '允许配乐' : '禁止任何配乐、背景音乐、旋律或乐器声（No music, no soundtrack, no musical score）',
    audio.narration ? '允许旁白与人声' : '禁止旁白、对白、歌声和其他人声（No narration, no speech, no vocals）',
    audio.ambient ? '保留与画面一致的自然环境声' : '不要环境声',
  ];
  return prompt + '\n\n声音要求：' + (creativeAudioEnabled(audio) ? rules.join('；') : '完全静音，不生成音轨（Silent video, no audio）') + '。';
}
