"""Gravity's private execution nodes. Graphs contain IDs only, never prompts or keys."""
import base64
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
from pathlib import Path
import socket
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import av
from PIL import Image, ImageDraw
import folder_paths


def job_id(value):
    if str(uuid.UUID(value)) != value:
        raise ValueError("INVALID_JOB")
    return value


def directory():
    root = Path(folder_paths.get_output_directory()) / "gravity"
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    root.chmod(0o700)
    return root


def broker(identifier, data=None, artifact=False, shot=None, upload=None):
    job_id(identifier)
    secret = os.environ.get("GRAVITY_COMFY_BROKER_SECRET", "")
    if len(secret) < 32:
        raise RuntimeError("BROKER_NOT_CONFIGURED")
    origin = os.environ.get("GRAVITY_COMFY_BROKER_URL", "http://127.0.0.1:3000")
    parsed = urllib.parse.urlparse(origin)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "::1"):
        raise RuntimeError("BROKER_INVALID_ADDRESS")
    token = hmac.new(secret.encode(), ("gravity-comfy:" + identifier).encode(), hashlib.sha256).hexdigest()
    url = origin.rstrip("/") + "/api/internal/production/" + identifier + ("?shot=" + str(shot) if shot is not None else "?artifact=trial" if artifact else "")
    request = urllib.request.Request(url, data=upload if upload is not None else json.dumps(data).encode() if data is not None else None, method="PUT" if upload is not None else None,
        headers={"Authorization": "Bearer " + token, "X-Gravity-Shot-Protocol": "1", "Content-Type": "video/mp4" if upload is not None else "application/json"})
    try:
        # The validated loopback broker must never use OS proxy discovery or redirects.
        # No provider credentials ever leave the Gravity service.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=210) as response:
            content = response.read(512 * 1024 * 1024 + 1)
            if len(content) > 512 * 1024 * 1024:
                raise RuntimeError("BROKER_RESPONSE_TOO_LARGE")
            return content if artifact or shot is not None and upload is None else json.loads(content)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"BROKER_HTTP_{error.code}") from None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def public_media_addresses(host):
    addresses = list(dict.fromkeys(item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)))
    # Some local proxies return benchmark-network fake IPs. Resolve through a
    # fixed HTTPS DNS endpoint instead; never allow the reserved range itself.
    if addresses and all(ipaddress.ip_address(a) in ipaddress.ip_network("198.18.0.0/15") for a in addresses):
        request = urllib.request.Request("https://cloudflare-dns.com/dns-query?" + urllib.parse.urlencode({"type":"A", "name":host}), headers={"Accept":"application/dns-json"})
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(65537)
            if len(raw)>65536:
                raise RuntimeError("INVALID_MEDIA_DNS")
            records = json.loads(raw)
        addresses = [record["data"] for record in records.get("Answer", []) if record.get("type")==1]
    if not addresses or any(not ipaddress.ip_address(a).is_global for a in addresses):
        raise RuntimeError("INVALID_MEDIA_HOST")
    return addresses


class PinnedMediaConnection(http.client.HTTPSConnection):
    """Connect to the validated address while verifying TLS against the original host."""
    def __init__(self, host, address):
        super().__init__(host, timeout=90, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        sock = socket.create_connection((self.address, 443), self.timeout)
        try:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
        except Exception:
            sock.close()
            raise


def download(url, target):
    """Validate each redirect, pin the public IP and preserve TLS host verification."""
    for _ in range(6):
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None, 443):
            raise RuntimeError("INVALID_MEDIA_URL")
        addresses = public_media_addresses(parsed.hostname)
        connection = PinnedMediaConnection(parsed.hostname, addresses[0])
        try:
            connection.request("GET", urllib.parse.urlunsplit(("", "", parsed.path or "/", parsed.query, "")))
            with connection.getresponse() as response:
                if response.status in (301, 302, 303, 307, 308):
                    location = response.getheader("Location")
                    if not location:
                        raise RuntimeError("MEDIA_REDIRECT_INVALID")
                    url = urllib.parse.urljoin(url, location)
                    continue
                if response.status != 200:
                    raise RuntimeError("MEDIA_DOWNLOAD_FAILED")
                size = 0
                with open(str(target) + ".partial", "wb") as output:
                    while chunk := response.read(1024 * 1024):
                        size += len(chunk)
                        if size > 512 * 1024 * 1024:
                            raise RuntimeError("MEDIA_TOO_LARGE")
                        output.write(chunk)
                os.replace(str(target) + ".partial", target)
                return
        finally:
            connection.close()
    raise RuntimeError("MEDIA_REDIRECT_LIMIT")


def inspect_video(target):
    with av.open(str(target)) as container:
        videos = container.streams.video
        if not videos or not container.duration:
            raise RuntimeError("INVALID_VIDEO")
        stream = videos[0]
        duration = container.duration / av.time_base
        if not 0 < duration <= 240 or stream.width < 16 or stream.height < 16:
            raise RuntimeError("INVALID_VIDEO")
        # Decode every frame: a header or cover image is not a successful video.
        if sum(1 for _ in container.decode(video=0)) < 2:
            raise RuntimeError("INCOMPLETE_VIDEO")
        has_audio = bool(container.streams.audio)
        result = {"duration": duration, "audio": has_audio, "width": stream.width, "height": stream.height}
    if has_audio:
        with av.open(str(target)) as audio:
            if sum(frame.samples for frame in audio.decode(audio=0)) == 0:
                raise RuntimeError("INCOMPLETE_AUDIO")
    return result


def receipt(identifier, target, task_ids):
    raw = target.read_bytes()
    media_type = "video/mp4" if target.suffix == ".mp4" else "image/png"
    details = inspect_video(target) if media_type == "video/mp4" else {}
    return {"artifact": {"filename": target.name, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw), "mime": media_type,
            **{k: v for k, v in details.items() if k in ("duration", "audio")}}, "taskIds": task_ids}


class GravityDiagnostic:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"job_id": ("STRING", {"default": ""})}}
    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True
    CATEGORY = "Gravity/Connection"

    def run(self, job_id):
        identifier = globals()["job_id"](job_id)
        target = directory() / (identifier + ".png")
        image = Image.new("RGB", (640, 360), "#101c34")
        drawing = ImageDraw.Draw(image)
        for i, color in enumerate(["#5273ff", "#965ee8", "#36baa8", "#efb662"]):
            drawing.rounded_rectangle((40 + i * 145, 90, 160 + i * 145, 250), radius=20, fill=color)
        drawing.text((40, 32), "Gravity / ComfyUI - real execution", fill="white")
        image.save(target)
        return {"ui": {"images": [{"filename": target.name, "subfolder": "gravity", "type": "output"}], "gravity_result": [receipt(identifier, target, [])]}}


class GravityGenerate:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"job_id": ("STRING", {"default": ""})}}
    RETURN_TYPES = ("GRAVITY_MEDIA",)
    FUNCTION = "run"
    CATEGORY = "Gravity/Production"

    def run(self, job_id):
        identifier = globals()["job_id"](job_id)
        plan = broker(identifier)
        root = directory()
        files, ids = [], []
        if plan["kind"] == "final" and not plan.get("checkpointProtocol"):
            first = root / (identifier + "-0.mp4")
            if not first.exists():
                first.write_bytes(broker(identifier, artifact=True))
            inspect_video(first)
            files.append(str(first))
            ids.extend(plan["trialTaskIds"])
        for index in plan["shotIndices"]:
            image = plan["kind"] == "image"
            target = root / (identifier + "-" + str(index) + (".png" if image else ".mp4"))
            if index in plan.get("reuseIndices", []):
                # Broker verifies the immutable checkpoint and ownership before download.
                target.write_bytes(broker(identifier, shot=index))
                checked = inspect_video(target)
                if abs(checked["duration"] - plan["durations"][index]) > .5 or plan.get("requiresAudio") and not checked["audio"]:
                    raise RuntimeError("REUSED_SHOT_INVALID")
                ids.extend(plan.get("shotTaskIds", {}).get(str(index), []))
                files.append(str(target))
                continue
            submitted = broker(identifier, {"index": index, "operation": "submit"})
            if image:
                if not target.exists():
                    encoded = submitted.get("data", {}).get("image_base64", [])
                    if not encoded:
                        raise RuntimeError("IMAGE_BYTES_MISSING")
                    from io import BytesIO
                    with Image.open(BytesIO(base64.b64decode(encoded[0]))) as generated:
                        generated.load()
                        generated.convert("RGB").save(target, format="PNG")
            else:
                ids.append(submitted["task_id"])
                if not target.exists():
                    deadline = time.monotonic() + 1800
                    while time.monotonic() < deadline:
                        status = broker(identifier, {"index": index, "operation": "query"})
                        v2 = status.get("task", {})
                        if v2.get("status") == "succeeded":
                            if v2.get("checkpoint") is True:
                                target.write_bytes(broker(identifier, shot=index))
                                break
                            url = v2.get("content", {}).get("url")
                            break
                        if status.get("status") == "Success":
                            url = broker(identifier, {"index": index, "operation": "file"}).get("file", {}).get("download_url")
                            break
                        if v2.get("status") in ("failed", "cancelled") or status.get("status") == "Fail":
                            raise RuntimeError("PROVIDER_GENERATION_FAILED")
                        time.sleep(10)
                    else:
                        raise RuntimeError("PROVIDER_STILL_RUNNING")
                    if not target.exists():
                        if not url:
                            raise RuntimeError("VIDEO_URL_MISSING")
                        download(url, target)
                checked = inspect_video(target)
                expected = plan.get("durations", [])[index]
                requested = plan.get("requestDurations", plan["durations"])[index]
                if requested and expected and requested > expected and abs(checked["duration"] - requested) <= .5:
                    import imageio_ffmpeg
                    cropped = target.with_suffix(".trim.mp4")
                    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-i", str(target),
                                    "-t", str(expected), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264",
                                    "-crf", "18", "-c:a", "aac", str(cropped)], check=True, timeout=150)
                    cropped.replace(target)
                    checked = inspect_video(target)
                if expected is not None and abs(checked["duration"] - expected) > 0.5:
                    raise RuntimeError("SHOT_DURATION_MISMATCH")
                if plan.get("requiresAudio") and not checked["audio"]:
                    raise RuntimeError("REQUIRED_AUDIO_MISSING")
            if not image and plan.get("checkpointProtocol"):
                broker(identifier, shot=index, upload=target.read_bytes())
            files.append(str(target))
        return ({"files": files, "taskIds": ids, "kind": plan["kind"]},)


class GravityDeliver:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"job_id": ("STRING", {"default": ""}), "media": ("GRAVITY_MEDIA",)}}
    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True
    CATEGORY = "Gravity/Production"

    def run(self, job_id, media):
        identifier = globals()["job_id"](job_id)
        target = directory() / (identifier + (".png" if media["kind"] == "image" else ".mp4"))
        files = [Path(value) for value in media["files"]]
        if len(files) == 1:
            target.write_bytes(files[0].read_bytes())
        else:
            # Normalize frame rate/pixel format while preserving every source audio track.
            import imageio_ffmpeg
            inspected = [inspect_video(file) for file in files]
            if any((m["width"], m["height"]) != (inspected[0]["width"], inspected[0]["height"]) for m in inspected):
                raise RuntimeError("SHOT_DIMENSION_MISMATCH")
            args = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y"]
            filters, segments = [], []
            for file in files:
                args += ["-i", str(file)]
            for i, info in enumerate(inspected):
                filters.append(f"[{i}:v]fps=30,format=yuv420p,setpts=PTS-STARTPTS[v{i}]")
                if info["audio"]:
                    filters.append(f"[{i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration={info['duration']},asetpts=PTS-STARTPTS[a{i}]")
                else:
                    filters.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={info['duration']}[a{i}]")
                segments.append(f"[v{i}][a{i}]")
            filters.append("".join(segments) + f"concat=n={len(files)}:v=1:a=1[v][a]")
            args += ["-filter_complex", ";".join(filters), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-movflags", "+faststart", str(target)]
            completed = subprocess.run(args, capture_output=True, timeout=600)
            if completed.returncode:
                raise RuntimeError("ASSEMBLY_FAILED")
            result = inspect_video(target)
            if abs(result["duration"] - sum(x["duration"] for x in inspected)) > 0.5:
                raise RuntimeError("ASSEMBLY_DURATION_MISMATCH")
        return {"ui": {"gravity_result": [receipt(identifier, target, media["taskIds"])]}}


NODE_CLASS_MAPPINGS = {"GravityDiagnostic": GravityDiagnostic, "GravityGenerate": GravityGenerate, "GravityDeliver": GravityDeliver}
NODE_DISPLAY_NAME_MAPPINGS = {"GravityDiagnostic": "Gravity · 免费连接验证", "GravityGenerate": "Gravity · 执行已确认的媒体任务", "GravityDeliver": "Gravity · 合成、检查与交付"}


# Private cleanup route for account/job deletion. No public ComfyUI exposure is supported.
try:
    from server import PromptServer
    from aiohttp import web
except ImportError:
    pass  # Standalone media tests do not start the ComfyUI server.
else:
    @PromptServer.instance.routes.delete("/gravity/artifacts/{identifier}")
    async def delete_artifacts(request):
        identifier = request.match_info["identifier"]
        try:
            job_id(identifier)
        except (ValueError, AttributeError):
            return web.json_response({"error": "Invalid job"}, status=400)
        secret = os.environ.get("GRAVITY_COMFY_BROKER_SECRET", "")
        expected = hmac.new(secret.encode(), ("gravity-comfy:" + identifier).encode(), hashlib.sha256).hexdigest()
        if len(secret) < 32 or not hmac.compare_digest(request.headers.get("Authorization", ""), "Bearer " + expected):
            return web.json_response({"error": "Unauthorized"}, status=401)
        queue = PromptServer.instance.prompt_queue
        belongs = lambda item: any(isinstance(node, dict) and node.get("inputs", {}).get("job_id") == identifier for node in item[2].values())
        running, pending = queue.get_current_queue_volatile()
        for item in pending:
            if belongs(item):
                queue.delete_queue_item(lambda queued: queued[1] == item[1])
        if any(belongs(item) for item in running):
            return web.json_response({"error": "Execution still active"}, status=409)
        pattern = re.compile(re.escape(identifier) + r"(?:-\d{1,2})?\.(?:png|mp4)(?:\.partial)?$")
        for file in directory().iterdir():
            if pattern.fullmatch(file.name) and file.is_file():
                file.unlink(missing_ok=True)
        return web.json_response({"ok": True})
