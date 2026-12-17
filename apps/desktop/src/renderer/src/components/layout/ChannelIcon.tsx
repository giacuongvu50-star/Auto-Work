import type { Channel } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";
import { Globe } from "lucide-react";
const files: Partial<Record<Channel, string>> = { douyin: "douyin.ico", xiaohongshu: "xiaohongshu.png", zhihu: "zhihu.png", bilibili: "bilibili.ico" };
export default function ChannelIcon({ channel, size = 28 }: { channel: Channel; size?: number }) {
  const file = files[channel];
  size = size <= 24 ? 30 : size <= 36 ? 38 : size <= 48 ? 46 : size;
  return <span className="gravity-channel-icon" style={{ width: size, height: size }} title={CHANNEL_LABELS[channel]}>{file ? <img src={`./brands/${file}`} alt={CHANNEL_LABELS[channel]} width={size} height={size} /> : <Globe size={size * .7} aria-label={CHANNEL_LABELS[channel]} />}</span>;
}
