import importlib.util
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
import uuid
from unittest.mock import patch, MagicMock

import av
import imageio_ffmpeg
import numpy as np

class ExecutionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="gravity 制作 #节点-")
        sys.modules["folder_paths"] = types.SimpleNamespace(get_output_directory=lambda: self.temp.name)
        spec = importlib.util.spec_from_file_location("gravity_test_nodes", Path(__file__).parent / "gravity/__init__.py")
        self.nodes = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.nodes)

    def tearDown(self):
        self.temp.cleanup()

    def test_private_broker_bypasses_system_proxy_and_rejects_redirects(self):
        seen=[]
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append(self.path)
                if len(seen)==1:
                    self.send_response(200); self.end_headers(); self.wfile.write(b'{"kind":"trial"}')
                else:
                    self.send_response(302); self.send_header("Location", "/must-not-follow"); self.end_headers()
            def log_message(self, *args): pass
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with patch.dict(os.environ,{"GRAVITY_COMFY_BROKER_URL":f"http://127.0.0.1:{server.server_port}","GRAVITY_COMFY_BROKER_SECRET":"test-only-"*8}), patch.object(self.nodes.urllib.request,"getproxies",return_value={"http":"http://127.0.0.1:1"}):
                self.assertEqual(self.nodes.broker(str(uuid.uuid4())),{"kind":"trial"})
                with self.assertRaisesRegex(RuntimeError,"BROKER_HTTP_302"):
                    self.nodes.broker(str(uuid.uuid4()))
            self.assertEqual(len(seen),2)
        finally:
            server.shutdown();server.server_close();thread.join()

    def test_real_diagnostic_png_receipt(self):
        identifier = str(uuid.uuid4())
        result = self.nodes.GravityDiagnostic().run(identifier)["ui"]["gravity_result"][0]
        self.assertEqual(result["taskIds"], [])
        self.assertEqual(result["artifact"]["mime"], "image/png")
        self.assertTrue((Path(self.temp.name) / "gravity" / (identifier + ".png")).exists())

    def test_multishot_assembly_keeps_duration_and_audio(self):
        files=[]
        for i, color in enumerate(["red", "blue"]):
            target=Path(self.temp.name) / (str(i)+".mp4")
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-f", "lavfi", "-i", f"color={color}:s=160x90:r=24:d=1", "-f", "lavfi", "-i", f"sine=frequency={440+i*440}:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(target)],check=True,capture_output=True)
            files.append(str(target))
        identifier=str(uuid.uuid4())
        result=self.nodes.GravityDeliver().run(identifier,{"kind":"final","files":files,"taskIds":["one","two"]})["ui"]["gravity_result"][0]
        self.assertAlmostEqual(result["artifact"]["duration"],2,delta=0.15)
        self.assertTrue(result["artifact"]["audio"])
        output=Path(self.temp.name)/"gravity"/(identifier+".mp4")
        with av.open(str(output)) as container:
            samples=np.concatenate([frame.to_ndarray().reshape(-1) for frame in container.decode(audio=0)])
            # Both halves contain actual sound, not merely an empty audio stream.
            self.assertGreater(float(np.abs(samples[:len(samples)//2]).mean()),0.01)
            self.assertGreater(float(np.abs(samples[len(samples)//2:]).mean()),0.01)
        with av.open(str(output)) as container:
            frames=[f.to_ndarray(format="rgb24").mean(axis=(0,1)) for f in container.decode(video=0)]
            self.assertGreater(frames[0][0],frames[0][2])
            self.assertGreater(frames[-1][2],frames[-1][0])

    def test_blocks_private_download_destinations(self):
        with patch.object(self.nodes.socket,"getaddrinfo",return_value=[(2,1,6,'',('127.0.0.1',443))]):
            with self.assertRaisesRegex(RuntimeError,"INVALID_MEDIA_HOST"):
                self.nodes.download("https://example.test/private",Path(self.temp.name)/"file.mp4")

    def test_fake_ip_resolves_public_dns_but_never_allows_private_answers(self):
        resolver = MagicMock()
        response = resolver.open.return_value.__enter__.return_value
        with patch.object(self.nodes.socket,"getaddrinfo",return_value=[(2,1,6,'',('198.18.0.4',443))]), patch.object(self.nodes.urllib.request,"build_opener",return_value=resolver):
            response.read.return_value=b'{"Answer":[{"type":1,"data":"1.1.1.1"}]}'
            self.assertEqual(self.nodes.public_media_addresses("cdn.example.test"),["1.1.1.1"])
            response.read.return_value=b'{"Answer":[{"type":1,"data":"127.0.0.1"}]}'
            with self.assertRaisesRegex(RuntimeError,"INVALID_MEDIA_HOST"):
                self.nodes.public_media_addresses("cdn.example.test")
            response.read.return_value=b'{"Answer":[]}'
            with self.assertRaisesRegex(RuntimeError,"INVALID_MEDIA_HOST"):
                self.nodes.public_media_addresses("cdn.example.test")

    def test_download_pins_checked_address_and_rechecks_redirect(self):
        connection=MagicMock()
        response=connection.getresponse.return_value.__enter__.return_value
        response.status=302; response.getheader.return_value="https://internal.example.test/secret"
        with patch.object(self.nodes.socket,"getaddrinfo",side_effect=[[(2,1,6,'',('1.1.1.1',443))],[(2,1,6,'',('127.0.0.1',443))]]), patch.object(self.nodes,"PinnedMediaConnection",return_value=connection) as factory:
            with self.assertRaisesRegex(RuntimeError,"INVALID_MEDIA_HOST"):
                self.nodes.download("https://cdn.example.test/file?token=test",Path(self.temp.name)/"file.mp4")
            factory.assert_called_once_with("cdn.example.test","1.1.1.1")
            connection.request.assert_called_once_with("GET","/file?token=test")
            connection.close.assert_called_once()

    def test_pinned_connection_keeps_original_tls_hostname(self):
        context=MagicMock(); sock=MagicMock()
        with patch.object(self.nodes.ssl,"create_default_context",return_value=context), patch.object(self.nodes.socket,"create_connection",return_value=sock) as connect:
            connection=self.nodes.PinnedMediaConnection("cdn.example.test","1.1.1.1")
            connection.connect()
            connect.assert_called_once_with(("1.1.1.1",443),90)
            context.wrap_socket.assert_called_once_with(sock,server_hostname="cdn.example.test")

    def test_required_audio_cannot_silently_disappear(self):
        identifier=str(uuid.uuid4())
        target=self.nodes.directory()/(identifier+"-0.mp4")
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-v","error","-f","lavfi","-i","color=blue:s=160x90:r=24:d=1","-c:v","libx264","-pix_fmt","yuv420p",str(target)],check=True,capture_output=True)
        with patch.object(self.nodes,"broker",side_effect=[{"kind":"trial","shotIndices":[0],"durations":[1],"requiresAudio":True},{"task_id":"existing-task"}]):
            with self.assertRaisesRegex(RuntimeError,"REQUIRED_AUDIO_MISSING"):
                self.nodes.GravityGenerate().run(identifier)

    def test_h3_padding_is_removed_before_saving_picture_and_sound(self):
        identifier = str(uuid.uuid4())
        target = self.nodes.directory() / (identifier + "-0.mp4")
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-f", "lavfi", "-i", "color=blue:s=160x90:r=24",
                        "-f", "lavfi", "-i", "sine=frequency=300", "-t", "5", "-c:v", "libx264", "-c:a", "aac", str(target)], check=True)
        plan = {"kind":"trial","checkpointProtocol":1,"shotIndices":[0],"durations":[4],"requestDurations":[5],"requiresAudio":True}
        with patch.object(self.nodes, "broker", side_effect=[plan, {"task_id":"h3-task"}, {"ok":True}]) as broker:
            self.nodes.GravityGenerate().run(identifier)
            self.assertEqual(broker.call_args.kwargs["upload"], target.read_bytes())
        with av.open(str(target)) as media:
            self.assertEqual(sum(1 for _ in media.decode(video=0)), 96)
        with av.open(str(target)) as media:
            seconds = sum(frame.samples / frame.sample_rate for frame in media.decode(audio=0))
            self.assertAlmostEqual(seconds, 4, delta=.04)

    def test_checkpoint_protocol_only_regenerates_selected_shot_then_reuses_it_on_resume(self):
        identifier=str(uuid.uuid4())
        target=self.nodes.directory()/(identifier+"-1.mp4")
        target.write_bytes(b"new-middle")
        plan={"kind":"final","checkpointProtocol":1,"shotIndices":[0,1,2],"reuseIndices":[0,2],"shotTaskIds":{"0":["old-first"],"2":["old-last"]},"durations":[4,4,4],"requiresAudio":True}
        with patch.object(self.nodes,"broker") as broker, patch.object(self.nodes,"inspect_video",return_value={"duration":4,"audio":True}):
            broker.side_effect=[plan,b"first",{"task_id":"new-middle"},{"ok":True},b"last"]
            result=self.nodes.GravityGenerate().run(identifier)[0]
            self.assertEqual(result["taskIds"],["old-first","new-middle","old-last"])
            self.assertEqual([Path(f).read_bytes() for f in result["files"]],[b"first",b"new-middle",b"last"])
            self.assertEqual(broker.call_args_list[2].args,(identifier,{"index":1,"operation":"submit"}))
            self.assertEqual(broker.call_args_list[3].kwargs,{"shot":1,"upload":b"new-middle"})
            broker.reset_mock()
            resumed={**plan,"reuseIndices":[0,1,2],"shotTaskIds":{"0":["old-first"],"1":["new-middle"],"2":["old-last"]}}
            broker.side_effect=[resumed,b"first",b"new-middle",b"last"]
            retried=self.nodes.GravityGenerate().run(identifier)[0]
            self.assertEqual(retried["taskIds"],result["taskIds"])
            self.assertTrue(all(len(call.args)==1 for call in broker.call_args_list))

    def test_does_not_submit_confirmed_trial_again_during_final(self):
        # A single-shot final should only retrieve the already approved trial.
        with patch.object(self.nodes,"broker") as broker, patch.object(self.nodes,"inspect_video",return_value={"duration":1,"audio":True}):
            broker.side_effect=[{"kind":"final","shotIndices":[],"trialTaskIds":["saved-task"]},b"approved-video"]
            result=self.nodes.GravityGenerate().run(str(uuid.uuid4()))[0]
            self.assertEqual(result["taskIds"],["saved-task"])
            self.assertEqual(broker.call_count,2)
            self.assertTrue(broker.call_args.kwargs["artifact"])

if __name__ == "__main__":
    unittest.main()
