import {minimaxFetch} from '../providers/minimaxTransport';
import { explainMinimaxBusinessError, explainMinimaxHttpError } from "../providers/minimaxErrors";

export const EXPLAINER_VOICES = {
  male: "Chinese (Mandarin)_Reliable_Executive",
  female: "Chinese (Mandarin)_News_Anchor",
} as const;

export async function synthesizeNarration(apiKey: string, text: string, voice: keyof typeof EXPLAINER_VOICES) {
  const response = await minimaxFetch(apiKey,"https://api.minimaxi.com/v1/t2a_v2", {
    method: "POST", signal: AbortSignal.timeout(120_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: "speech-2.6-turbo", text, stream: false, output_format: "hex", language_boost: "Chinese",
      voice_setting: { voice_id: EXPLAINER_VOICES[voice], speed: 1, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 } }),
  });
  if (!response.ok) throw new Error(explainMinimaxHttpError(response.status, "配音请求失败"));
  const body = await response.json() as { base_resp?: { status_code?: number; status_msg?: string }; data?: { audio?: string }; extra_info?: { audio_length?: number } };
  if (body.base_resp?.status_code) throw new Error(explainMinimaxBusinessError(body.base_resp.status_code, body.base_resp.status_msg));
  const hex = body.data?.audio;
  const duration = (body.extra_info?.audio_length ?? 0) / 1000;
  if (!hex || !/^(?:[a-f0-9]{2})+$/i.test(hex) || !Number.isFinite(duration) || duration <= 0 || duration > 120) {
    throw new Error("配音服务未返回有效音频或时长，本次未生成视频");
  }
  return { audio: Buffer.from(hex, "hex"), duration };
}
