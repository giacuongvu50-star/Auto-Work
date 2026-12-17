# H3 and Hailuo 2.3 video workflow

Documentation checked 2026-10-09. The tables below describe upstream capabilities, not all capabilities currently exposed in Gravity.

## Model and API boundary

| Model | API | Current documented output | Input handling |
|---|---|---|---|
| MiniMax-H3 | v2 | 768P or 2K; integer 4–15 seconds | text, first/last frame, or multimodal references |
| MiniMax-Hailuo-2.3 | v1 | 768P: 6/10 seconds; 1080P: 6 seconds | text-to-video or supported image-to-video request |

H3 requires pay-as-you-go access. Do not silently switch H3 to Hailuo or to a Fast variant. Do not send H3 content roles or audio-reference flags to Hailuo. The official H3 CLI skill currently advertises only 2K, while the API supports 768P as well: verify the installed CLI separately. H3-Max and Hailuo-Fast are distinct models, not interchangeable aliases; they are outside this integration scope.

Sources: [H3 creation](https://platform.minimax.io/docs/api-reference/video-generation-v2-create), [Hailuo text-to-video](https://platform.minimax.io/docs/api-reference/video-generation-t2v), [Hailuo image-to-video](https://platform.minimax.io/docs/api-reference/video-generation-i2v).

## References and preflight

Distinguish a character identity reference from a first frame. For H3, first/last-frame roles and reference image/video/audio roles are mutually exclusive. Preserve reference order in prompts and payloads. Check actual bytes, dimensions, duration and codec, not extension alone. Read current API limits before dispatch; the official CLI may validate a narrower set. Do not infer that every option reaches the App UI.

Current Gravity H3 adapter accepts one image and one audio reference through provider options; it does not expose general multi-reference or first/last-frame selection in the video studio. Hailuo adapter currently sends text only. Extend shared contracts, validation, UI, persistence and providers together before claiming these modes are available.

## Storyboard contract

Preserve approved narration and source facts. Each shot records its source passage, exact interval, image/video/audio reference mapping, subject, visible action, camera, initial state and end state. Use a common character/wardrobe/palette/lighting specification across shots. Time ranges must cover the requested duration without gaps or overlaps; simplify unachievable actions rather than rushing several unrelated actions into a short clip.

For meaningful handoffs or precise physical actions, track both hands, object ownership/location and camera side at boundaries. The next shot starts from the previous shot's ending state unless the script intentionally cuts to another place/time. Preserve explicitly requested reference order; do not invent a rule that every asset must be used exactly once.

A reusable local planning shape (not a provider API schema):

```json
{
  "model": "MiniMax-H3",
  "durationSec": 6,
  "ratio": "16:9",
  "look": "approved consistent medium, palette and lighting",
  "shots": [{
    "startSec": 0, "endSec": 6,
    "sourcePassage": "approved source evidence",
    "references": ["image 1"],
    "initialState": "subject, hands and props",
    "action": "one achievable action",
    "camera": "framing and movement",
    "endState": "subject, hands and props",
    "dialogue": "exact approved spoken line"
  }]
}
```

Do not add dialogue to silent material. For H3 presenter scenes, name the speaker, exact Mandarin line and voice/reference role. Review native sound and mouth motion together. Separate dubbed audio does not establish lip sync. Hailuo background footage can accompany narration, but do not advertise it as reference-audio-controlled synchronized presenter output. Subtitles and code/UI overlays are added after generation; use actual recordings for software demonstrations.

Source approach: [official H3 prompt and continuity guidance](https://github.com/MiniMax-AI/cli/blob/main/skill/h3-video/references/h3-video.md). The local schema above preserves Gravity's source and narration responsibilities.

## Tasks, downloads and review

H3 uses v2 task status and a result URL; Hailuo uses v1 status plus file ID and file retrieval. Task ID and file ID are different: check actual download-command help instead of copying inconsistent examples. Persist a returned task ID immediately. Resume polling/download after interruption; retrying a GET must not re-submit generation. Preserve the native output metadata and validate the downloaded container, duration and audio tracks.

Check beginning, each action/cut boundary and end frames plus normal-speed playback. A few frames do not prove lip sync: listen to the complete dialogue, compare transcript to the approved line and examine mouth timing during speech. Reject persistent identity changes, malformed hands, flicker, disappearing props, English/pseudo-text, incorrect narration or dropped phrases. Preserve successful clips; authorized repair targets the failed shot. Distinguish request failure, review rejection and uncertain review in status and billing.

## Optional planning service

H3-Context-IR is a separate asynchronous prompt-enhancement service, not video generation. If adopted, account for its separate request, persist its task type and review the resulting enhanced prompt against user intent before video submission. Do not automatically chain it simply because video generation is requested. [Official Context-IR API](https://platform.minimax.io/docs/api-reference/video-generation-v2-h3-context-ir).

## Portable implementation

Use request argument arrays, `path.join`, packaged resource lookup and the existing encoder abstraction. Do not depend on Swift, `/bin/bash`, system-installed FFmpeg or macOS absolute paths for shared video logic. Include optional capability checks and Windows packaging resources when adding tools. Verify request-role exclusivity, unsupported combinations, resumed tasks and native-audio retention with meaningful tests; actual generated clip quality still needs inspection.
