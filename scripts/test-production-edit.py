"""Decode the delivered MP4 to verify an actual picture cut and an earlier audio cut."""
import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import av
import imageio_ffmpeg
import numpy as np
from PIL import Image

spec = importlib.util.spec_from_file_location('edit', Path(__file__).with_name('production-edit.py'))
edit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(edit)


class EditorialRenderTest(unittest.TestCase):
    def test_split_edit(self):
        with tempfile.TemporaryDirectory() as directory:
            sources = []
            for i, color in enumerate(('red', 'blue')):
                source = Path(directory) / f'{i}.mp4'
                subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'lavfi', '-i',
                                f'color={color}:s=160x90:r=30:d=4', '-f', 'lavfi', '-i',
                                f'sine=frequency={440 if i == 0 else 880}:duration=4', '-c:v', 'libx264',
                                '-c:a', 'aac', '-shortest', str(source)], check=True)
                sources.append({'file': str(source), 'frames': 120})
            # 0.4s of unused tail provides a live reaction shot after the next voice begins.
            cuts = [{'head': 0, 'tail': 12, 'pictureDelay': 10}, {'head': 0, 'tail': 0, 'pictureDelay': 0}]
            output = Path(directory) / 'final.mp4'
            result = edit.render({'sources': sources, 'cuts': cuts, 'target': 240}, output)
            self.assertAlmostEqual(result['duration'], 8, delta=.05)
            with av.open(str(output)) as media:
                red = [f.to_ndarray(format='rgb24')[0, 0, 0] > 150 for f in media.decode(video=0)]
            self.assertEqual(len(red), 240)
            self.assertAlmostEqual(red.index(False) / 30, (118 / 30) * 240 / 228, delta=.05)
            with av.open(str(output)) as media:
                samples = np.concatenate([f.to_ndarray()[0] for f in media.decode(audio=0)])
            for start, frequency in [(3.55, 440), (3.94, 880)]:
                section = samples[int(start*48000):int((start+.1)*48000)]
                peak = np.argmax(np.abs(np.fft.rfft(section))) * 48000 / len(section)
                self.assertAlmostEqual(peak, frequency, delta=12)


    def test_card_exits_on_the_next_retained_picture(self):
        with tempfile.TemporaryDirectory() as directory:
            sources = []
            for i, color in enumerate(('red', 'blue')):
                source = Path(directory) / f'{i}.mp4'
                subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'lavfi', '-i',
                                f'color={color}:s=320x240:r=30:d=2.1', '-c:v', 'libx264', str(source)], check=True)
                sources.append({'file': str(source), 'frames': 63})
            cuts = [{'head': 0, 'tail': 0, 'pictureDelay': 0}, {'head': 0, 'tail': 6, 'pictureDelay': 0}]
            output = Path(directory) / 'final.mp4'
            with patch.object(edit, 'card_image', lambda card, size, file: Image.new('RGB', size, 'white').save(file)):
                edit.render({'sources': sources, 'cuts': cuts, 'target': 120,
                             'cards': [{'start': 1, 'end': 2, 'endsWithShot': 0, 'text': 'record'}]}, output)
            with av.open(str(output)) as media:
                colors = [f.to_ndarray(format='rgb24')[0, 0] for f in media.decode(video=0)]
            self.assertEqual(len(colors), 120)
            self.assertGreater(min(colors[59]), 220)
            self.assertGreater(colors[60][2], 220)
            self.assertLess(colors[60][0], 30)


if __name__ == '__main__':
    unittest.main()
