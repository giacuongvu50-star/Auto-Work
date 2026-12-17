"""Real encoding/decoding checks. No provider requests or user assets."""
import base64
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest

import av
import imageio_ffmpeg
import numpy as np

spec = importlib.util.spec_from_file_location('production_media', Path(__file__).with_name('production-media.py'))
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


class MediaTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gravity 声画 #1 test-')
        self.source = Path(self.temp.name) / 'reference.mp4'
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=24:d=6',
                        '-f', 'lavfi', '-i', 'sine=frequency=660:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        '-c:a', 'aac', '-shortest', str(self.source)], check=True, capture_output=True)

    def tearDown(self):
        self.temp.cleanup()

    def decode(self, result):
        target = Path(self.temp.name) / 'result.mp4'
        target.write_bytes(base64.b64decode(result['data'].split(',', 1)[1]))
        with av.open(str(target)) as container:
            frames = [frame.to_ndarray(format='rgb24') for frame in container.decode(video=0)]
        with av.open(str(target)) as container:
            samples = np.concatenate([frame.to_ndarray().reshape(-1) for frame in container.decode(audio=0)])
        self.assertGreater(float(np.abs(samples[:len(samples)//2]).mean()), .01)
        self.assertGreater(float(np.abs(samples[len(samples)//2:]).mean()), .01)
        self.assertGreater(float(np.abs(frames[0].astype(float)-frames[-1]).mean()), 1)
        return frames

    def test_analysis_retains_complete_motion_and_real_audio(self):
        result = media.convert(self.source)
        self.assertTrue(result['hasAudio'])
        self.assertAlmostEqual(result['duration'], 6, delta=.1)
        self.assertGreaterEqual(len(self.decode(result)), 142)

    def test_selected_generation_reference_keeps_audio_and_window_length(self):
        result = media.convert(self.source, 2, 4)
        self.assertTrue(result['hasAudio'])
        self.assertAlmostEqual(result['duration'], 2, delta=.1)
        self.assertGreaterEqual(len(self.decode(result)), 46)

    def test_rejects_invalid_reference_window_without_replacing_it(self):
        for start, end in [(-1, 2), (0, 1), (4, 7), (0, 8)]:
            with self.assertRaises(ValueError):
                media.convert(self.source, start, end)

    def test_region_excludes_other_version_and_preserves_motion_and_audio(self):
        stacked = Path(self.temp.name) / 'stacked.mp4'
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'lavfi', '-i',
                        'color=c=red:s=360x640:r=24:d=6', '-f', 'lavfi', '-i',
                        'testsrc2=s=360x320:r=24:d=6', '-f', 'lavfi', '-i',
                        'sine=frequency=660:duration=6', '-filter_complex', '[0:v][1:v]overlay=0:320[v]',
                        '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        '-c:a', 'aac', '-shortest', str(stacked)], check=True, capture_output=True)
        result = media.convert(stacked, region={'x': 0, 'y': .5, 'width': 1, 'height': .5})
        frames = self.decode(result)
        self.assertAlmostEqual(result['duration'], 6, delta=.1)
        self.assertAlmostEqual(frames[0].shape[1]/frames[0].shape[0], 360/320, delta=.01)
        # The upper red panel must not appear: the cropped frame top contains the test pattern.
        self.assertGreater(float(frames[0][:80,:,1].mean()), 40)
        self.assertGreater(float(frames[0][:80,:,2].mean()), 40)

    def test_continuity_uses_actual_endpoint_frames_and_legacy_shot_cut(self):
        from PIL import Image
        import io
        endpoints=media.continuity_frames(self.source)
        with av.open(str(self.source)) as container:
            frames=[frame.to_image() for frame in container.decode(video=0)]
        for key,expected in [('first',frames[0]),('last',frames[-1])]:
            actual=Image.open(io.BytesIO(base64.b64decode(endpoints[key].split(',',1)[1])))
            self.assertTrue(np.array_equal(np.array(actual),np.array(expected)))
        target=Path(self.temp.name)/'legacy-shot.mp4'
        cut=media.extract_shot(self.source,target,2,6)
        self.assertAlmostEqual(cut['duration'],4,delta=.1)
        self.assertTrue(cut['hasAudio'])
        with av.open(str(target)) as container:
            samples=np.concatenate([frame.to_ndarray().reshape(-1) for frame in container.decode(audio=0)])
        self.assertGreater(float(np.abs(samples).mean()),.01)
        with self.assertRaises(ValueError):media.extract_shot(self.source,target,3,8)

    def test_region_rounds_inward_and_rejects_invalid_bounds(self):
        self.assertEqual(media.crop_bounds({'x': .3, 'y': .5, 'width': .4, 'height': .3}, 744, 430), (224,216,296,128))
        for region in [{'x': 0, 'y': .9, 'width': 1, 'height': .5}, {'x': float('nan'), 'y': 0, 'width': 1, 'height': 1}]:
            with self.assertRaises(ValueError):
                media.crop_bounds(region,744,430)


if __name__ == '__main__':
    unittest.main()
