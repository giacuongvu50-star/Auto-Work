---
name: gravity-voice-workflow
description: Troubleshoot or extend local TTS and per-line video redubbing in Gravity, including CosyVoice, Qwen3-TTS, audio timing, previews, and publishing handoff.
---

# Gravity voice workflow

Use this skill when integrating or repairing speech generation in Gravity, comparing voice engines against Gravity footage, or changing the per-line redubbing and review flow. It is for this repository's desktop production workflow, not general audio editing or standalone TTS setup.

## Start from the current implementation

Inspect the current configuration and call chain before changing behavior. The main entry points are:

- Engine execution and line validation in `apps/desktop/src/main/media/voice/redub.ts`.
- Task ownership, source selection and asset persistence in `apps/desktop/src/main/production/workflow/productionVideo.ts`.
- The review UI in `apps/desktop/src/renderer/src/components/content/video/production/ProductionVoiceReview.tsx`.
- Secure renderer APIs in `apps/desktop/src/preload/index.ts`.
- Preview exclusion from task media in `packages/core/src/workspace/tasks/task-media.ts`.
- User setup in `docs/local-voice.md`.

Read [the integration incident review](../../docs/gravity-voice-integration-retrospective.md) when investigating runtime failures, comparing engines, or modifying audio replacement. It records observed failures and their fixes.

For issues that span video production, task visibility, product research, or admin workflow, start at [the Gravity project retrospective](../../docs/gravity-project-retrospective.md) and route to its functional skill map.

## Preserve the product behavior

- Keep the generated video's original audio as the starting version. Generation creates a candidate. Only an explicit user choice should adopt it for the publishing handoff. Preserve a direct way to restore the original.
- Bind the task, profile, original production asset, candidate lineage, and file paths at the main-process boundary. Do not trust renderer-supplied paths or asset tags without resolving them against current repository checks.
- Keep candidates tagged as previews so task publishing and asset selection exclude them. Adoption should create a durable user-selected asset with its link to the original.
- Use CosyVoice reference audio for character dialogue. Use Qwen3-TTS CustomVoice for assistant narration and voiceover. Recheck the current user request and available models before assuming this mapping is still desired.
- Validate the chosen line interval against the source duration. Measure the synthesized WAV duration before muxing and report when it does not fit. Prompted speaking speed is not a reliable duration guarantee.
- Preserve the original video stream and all audio outside the selected interval. A stereo center-channel mix can also attenuate centered music or sound effects inside that interval, so expose or explain this when relevant and review the actual result.
- Keep model paths and executables in the user's local `~/.gravity/voice.json` or the `GRAVITY_VOICE_CONFIG` override. Do not add model weights, local absolute paths, or user credentials to source control or logs.

## Diagnose from evidence

Separate configuration, dynamic-library loading, model loading, inference, duration fit, muxing, asset persistence, and UI playback failures. Check the exact executable and model path, OS and architecture, subprocess stderr, generated WAV metadata, output video duration/audio stream, and candidate tags. Do not treat a failed MLX call in a headless or sandboxed process as proof that Qwen weights are broken. Do not silently substitute an engine when the configured one fails.

For a comparison, hold the source line, actor reference clip and transcript, target text, intended timing, and playback loudness constant. Keep the original take. Listen for pronunciation and performance rather than using speech recognition as the sole acceptance check. Chinese ASR has confused the brand “钳多多” with “钱多多” and misrecognized some price/product words in the comparison. Mark uncertain recognition for human listening.

Model runtimes, flags, releases and licenses change. Check the installed binary's help and the official project/model documentation for the exact version in use. A license declared for application code does not establish rights for model weights, cloned voices, or generated output.

When asked to verify a change, follow the relevant package checks and run a real short local generation only when the configured runtime and model are available. A successful WAV generation alone does not verify the mux, task ownership, candidate exclusion or adoption path.
