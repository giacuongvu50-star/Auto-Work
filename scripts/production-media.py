"""Private, bounded media preparation. Uses the local Comfy runtime, never a model API."""
import argparse
import base64
import json
import subprocess
import tempfile
import math
from pathlib import Path

import av
import imageio_ffmpeg


def probe(source, max_seconds=120.15):
    with av.open(str(source)) as container:
        video = next(iter(container.streams.video), None)
        if video is None:
            raise ValueError("NO_VIDEO")
        if not (2 <= video.width <= 8192 and 2 <= video.height <= 8192):
            raise ValueError('INVALID_FRAME_SIZE')
        duration = float(video.duration * video.time_base) if video.duration else float(container.duration or 0) / av.time_base
        if not 2 <= duration <= max_seconds:
            raise ValueError("INVALID_DURATION")
        return {"duration": round(duration, 3), "hasAudio": bool(container.streams.audio), 'width': video.width, 'height': video.height}


def crop_bounds(region, width, height):
    if not isinstance(region, dict):
        raise ValueError('INVALID_REGION')
    values = [region.get(k) for k in ('x', 'y', 'width', 'height')]
    if any(type(v) not in (float, int) or not math.isfinite(v) for v in values):
        raise ValueError('INVALID_REGION')
    x, y, w, h = values
    if x < 0 or y < 0 or w < .02 or h < .02 or x+w > 1.000001 or y+h > 1.000001:
        raise ValueError('INVALID_REGION')
    left, top = math.ceil(x*width/2)*2, math.ceil(y*height/2)*2
    right, bottom = math.floor((x+w)*width/2)*2, math.floor((y+h)*height/2)*2
    if right-left < 2 or bottom-top < 2:
        raise ValueError('REGION_TOO_SMALL')
    return left, top, right-left, bottom-top


def convert(source, start=None, end=None, region=None, max_seconds=120.15):
    metadata = probe(source, max_seconds)
    crop = crop_bounds(region, metadata['width'], metadata['height']) if region is not None else None
    ratio = crop[2]/crop[3] if crop else metadata['width']/metadata['height']
    if start is not None and not .4 <= ratio <= 2.5:
        raise ValueError('UNSUPPORTED_REFERENCE_RATIO')
    if start is not None and (end is None or start < 0 or end > metadata['duration'] + .01 or not 2 <= end-start <= 6):
        raise ValueError("INVALID_REFERENCE_WINDOW")
    with tempfile.TemporaryDirectory(prefix='gravity-media-') as directory:
        target = Path(directory) / 'analysis.mp4'
        command = [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-nostdin', '-y', '-i', str(source)]
        if start is not None:
            command += ['-ss', str(start), '-t', str(end-start)]
        filters = (f'crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]},' if crop else '') + 'scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2'
        command += ['-map', '0:v:0', '-map', '0:a:0?', '-vf', filters,
                    '-r', '24', '-c:v', 'libx264', '-preset', 'fast', '-crf', '28', '-maxrate', '320k', '-bufsize', '640k',
                    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-ac', '2', '-movflags', '+faststart', str(target)]
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=150)
        info = probe(target, max_seconds)
        if metadata['hasAudio'] and not info['hasAudio']:
            raise ValueError('AUDIO_LOST')
        expected = end-start if start is not None else metadata['duration']
        if abs(info['duration']-expected) > .16:
            raise ValueError('DURATION_CHANGED')
        # Decode every frame, rather than trusting an MP4 header or a cover image.
        with av.open(str(target)) as container:
            if sum(1 for _ in container.decode(video=0)) < 2:
                raise ValueError('EMPTY_VIDEO')
        data = target.read_bytes()
        if len(data) > 7_000_000:
            raise ValueError('MEDIA_TOO_LARGE')
        return {**info, 'data': 'data:video/mp4;base64,' + base64.b64encode(data).decode('ascii')}


def continuity_frames(source):
    """Decode actual output; endpoints are visual references, never assumed keyframe control."""
    import io
    with av.open(str(source)) as container:
        first, last, count = None, None, 0
        for frame in container.decode(video=0):
            image = frame.to_image()
            if first is None:
                first = image
            last = image
            count += 1
        if count < 2:
            raise ValueError('EMPTY_VIDEO')
    def encode(image):
        image.thumbnail((1024, 1024))
        buf = io.BytesIO()
        image.save(buf, format='PNG')
        return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
    return {**probe(source), 'first': encode(first), 'last': encode(last)}


def extract_shot(source, target, start, end):
    metadata = probe(source)
    if start is None or end is None or start < 0 or end > metadata['duration'] + .2 or not 4 <= end-start <= 15:
        raise ValueError('INVALID_SHOT_WINDOW')
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-nostdin', '-y', '-i', str(source), '-ss', str(start), '-t', str(end-start), '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', str(target)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=150)
    return continuity_frames(target)


def fit_provider_shot(source, target, expected):
    info = probe(source)
    duration = info['duration']
    if abs(duration - expected) <= .5:
        return {'adjusted': False}
    speed = duration / expected
    if not 4 <= expected <= 15 or not .92 <= speed <= 1.08:
        raise ValueError('SHOT_MEDIA_MISMATCH')
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-nostdin', '-y', '-i', source,
           '-map', '0:v:0', '-vf', f'setpts=(PTS-STARTPTS)/{speed},fps=30', '-c:v', 'libx264', '-crf', '17']
    if info['hasAudio']:
        cmd.extend(['-map', '0:a:0', '-af', f'atempo={speed}', '-c:a', 'aac'])
    subprocess.run(cmd + ['-movflags', '+faststart', target], check=True, timeout=150)
    return {'adjusted': True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source')
    parser.add_argument('--start', type=float)
    parser.add_argument('--end', type=float)
    parser.add_argument('--region', type=json.loads)
    parser.add_argument('--edit-preview', action='store_true')
    parser.add_argument('--frames', action='store_true')
    parser.add_argument('--shot-output')
    parser.add_argument('--fit-output')
    args = parser.parse_args()
    try:
        print(json.dumps(fit_provider_shot(args.source,args.fit_output,args.end) if args.fit_output else extract_shot(args.source, args.shot_output, args.start, args.end) if args.shot_output else continuity_frames(args.source) if args.frames else convert(args.source, args.start, args.end, args.region, 127 if args.edit_preview else 120.15)))
    except Exception:
        raise SystemExit('MEDIA_PREPARATION_FAILED')
