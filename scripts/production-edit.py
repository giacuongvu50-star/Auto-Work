"""Render a checked Gravity edit plan at 30 fps, with independent sound and picture cuts."""
import json
import subprocess
import sys
import os
from tempfile import TemporaryDirectory
from pathlib import Path

import av
import imageio_ffmpeg


def black_handles(file):
    """Report contiguous near-black handles on the source clock, including a black tail at EOF."""
    with av.open(file) as media:
        first_pts = None
        first_visible = None
        tail = None
        end = 0
        for frame in media.decode(video=0):
            if first_pts is None:
                first_pts = frame.time
            at = frame.time - first_pts
            pixels = frame.reformat(width=64, height=36, format='gray').to_ndarray()
            if (pixels <= 20).mean() >= .99:
                if tail is None:
                    tail = at
            else:
                if first_visible is None:
                    first_visible = at
                tail = None
            end = at + 1 / float(media.streams.video[0].average_rate or 30)
    if first_visible is None:
        return {'allBlack': True}
    return {'blackHead': round(first_visible * 30), 'blackTail': round((end - tail) * 30) if tail is not None else 0}


def card_image(card, size, file):
    from PIL import Image, ImageDraw, ImageFont
    font_paths = [os.environ.get("GRAVITY_CARD_FONT"), "/System/Library/Fonts/Hiragino Sans GB.ttc",
                  "C:/Windows/Fonts/msyh.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"]
    font_path = next((p for p in font_paths if p and Path(p).is_file()), None)
    if not font_path:
        raise ValueError("No CJK font available for the screen card")
    w, h = size
    margin = round(min(size) * .09)
    canvas = Image.new("RGB", size, "#faf7f1")
    draw = ImageDraw.Draw(canvas)
    for px in range(max(20, round(min(size)*.075)), 13, -1):
        font = ImageFont.truetype(font_path, px)
        lines = []
        for paragraph in card["text"].split("\n"):
            line = ""
            for char in paragraph:
                if line and draw.textlength(line + char, font=font) > w-2*margin:
                    lines.append(line)
                    line = ""
                line += char
            lines.append(line)
        step = round(px*1.5)
        if len(lines)*step <= h-2*margin:
            break
    else:
        raise ValueError("Screen card does not fit")
    top = (h-len(lines)*step)//2
    for line in lines:
        draw.text((margin, top), line, font=font, fill="#25211e")
        top += step
    canvas.save(file)


def render(plan, output):
    sources, cuts, target = plan['sources'], plan['cuts'], plan['target']
    args = [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-nostdin', '-y']
    filters = []
    previous_delay = 0
    kept = 0
    for i, (source, cut) in enumerate(zip(sources, cuts, strict=True)):
        args.extend(['-i', source['file']])
        with av.open(source['file']) as media:
            has_audio = bool(media.streams.audio)
        head, end = cut['head'], source['frames'] - cut['tail']
        first, last = head + previous_delay, end + cut['pictureDelay']
        if not 0 <= head < end <= source['frames'] or not 0 <= first < last <= source['frames']:
            raise ValueError('Invalid source range')
        # Source metadata can include a partial last frame or AAC padding.
        filters.append(f'[{i}:v]setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=0.5,'
                       f'trim=start_frame={first}:end_frame={last},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[v{i}]')
        audio = (f'[{i}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,apad'
                 if has_audio else 'anullsrc=r=48000:cl=stereo')
        filters.append(f'{audio},atrim=start_sample={head * 1600}:end_sample={end * 1600},asetpts=PTS-STARTPTS[a{i}]')
        previous_delay = cut['pictureDelay']
        kept += end - head
    if previous_delay or target <= 0 or abs(kept / target - 1) > .08:
        raise ValueError('Invalid final timing')
    # A split edit changes the picture boundary while dialogue remains on the original clock.
    # Join each track separately: paired concat would pad the shorter side at every cut.
    n = len(sources)
    filters.append(''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0[picture]')
    filters.append(''.join(f'[a{i}]' for i in range(n)) + f'concat=n={n}:v=0:a=1[sound]')
    # A card that ends with its shot must reveal the next retained picture on the
    # very next frame. Use that picture cut as a common clock anchor for both tracks.
    card_ends = {card['endsWithShot']: round(card['end'] * 30) for card in plan.get('cards', [])
                 if 'endsWithShot' in card}
    anchors = [(0, 0)]
    elapsed = 0
    for i, (source, cut) in enumerate(zip(sources, cuts, strict=True)):
        elapsed += source['frames'] - cut['head'] - cut['tail']
        if i in card_ends and i < n - 1:
            anchors.append((elapsed + cut['pictureDelay'], card_ends[i]))
    anchors.append((kept, target))
    count = len(anchors) - 1
    filters.append(f'[picture]split={count}' + ''.join(f'[partv{i}]' for i in range(count)))
    filters.append(f'[sound]asplit={count}' + ''.join(f'[parta{i}]' for i in range(count)))
    for i, ((start, out_start), (end, out_end)) in enumerate(zip(anchors, anchors[1:])):
        length, output_frames = end - start, out_end - out_start
        if min(length, output_frames) <= 0:
            raise ValueError('Invalid card boundary')
        filters.append(f'[partv{i}]trim=start_frame={start}:end_frame={end},'
                       f'setpts=(PTS-STARTPTS)*{output_frames}/{length},fps=30,'
                       f'tpad=stop_mode=clone:stop_duration=0.1,trim=end_frame={output_frames}[outv{i}]')
        tempo = length / output_frames
        tempo_filters = []
        while tempo < 0.5:
            tempo_filters.append('atempo=0.5')
            tempo *= 2
        while tempo > 2:
            tempo_filters.append('atempo=2')
            tempo /= 2
        tempo_filters.append(f'atempo={tempo:.10f}')
        filters.append(f'[parta{i}]atrim=start_sample={start*1600}:end_sample={end*1600},'
                       f'asetpts=PTS-STARTPTS,{",".join(tempo_filters)},'
                       f'apad,atrim=end_sample={output_frames*1600}[outa{i}]')
    filters.append(''.join(f'[outv{i}]' for i in range(count)) + f'concat=n={count}:v=1:a=0[v]')
    filters.append(''.join(f'[outa{i}]' for i in range(count)) + f'concat=n={count}:v=0:a=1[a]')
    with TemporaryDirectory() as directory:
        video = '[v]'
        cards = plan.get('cards', [])
        if cards:
            with av.open(sources[0]['file']) as media:
                size = (media.streams.video[0].width, media.streams.video[0].height)
            for index, card in enumerate(cards):
                file = Path(directory) / f'card-{index}.png'
                card_image(card, size, file)
                args.extend(['-i', str(file)])
                next_video = f'[card{index}]'
                start, end = card['start'], card['end']
                filters.append(f"{video}[{n+index}:v]overlay=enable='gte(t,{start})*lt(t,{end})'{next_video}")
                video = next_video
        subprocess.run(args + ['-filter_complex', ';'.join(filters), '-map', video, '-map', '[a]',
                               '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-c:a', 'aac',
                               '-movflags', '+faststart', str(output)], check=True, timeout=280)
    with av.open(str(output)) as media:
        frames = sum(1 for _ in media.decode(video=0))
        duration = media.duration / av.time_base
    with av.open(str(output)) as media:
        samples = sum(frame.samples for frame in media.decode(audio=0))
    if frames != target or abs(samples / 48000 - target / 30) > .1:
        raise ValueError('Edited video or audio length mismatch')
    return {'duration': duration, 'audio': True}


def render_card_clip(plan, target):
    size = (plan['width'], plan['height'])
    if not all(isinstance(x, int) and 16 <= x <= 8192 for x in size) or not 4 <= plan['duration'] <= 15:
        raise ValueError('Invalid card dimensions or duration')
    with TemporaryDirectory() as directory:
        image = Path(directory) / 'card.png'
        card_image(plan, size, image)
        args = [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', str(image)]
        if plan['audio']:
            sound = 'anoisesrc=color=pink:amplitude=0.003:seed=1:r=48000' if plan['roomTone'] else 'anullsrc=r=48000:cl=stereo'
            args.extend(['-f', 'lavfi', '-i', sound, '-ac', '2', '-c:a', 'aac'])
        subprocess.run(args + ['-t', str(plan['duration']), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(target)], check=True, timeout=150)


if __name__ == '__main__':
    if sys.argv[1] == '--card-clip':
        render_card_clip(json.loads(Path(sys.argv[2]).read_text()), sys.argv[3])
    elif sys.argv[1] == '--inspect-edges':
        print(json.dumps([black_handles(file) for file in sys.argv[2:]]))
    else:
        print(json.dumps(render(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2])))
