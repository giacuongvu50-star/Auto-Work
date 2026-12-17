---
name: minimax-media-workflow
description: Plan, review, and integrate MiniMax image generation and H3 or Hailuo 2.3 video workflows, including reference assets, shot continuity, native dialogue, task recovery, and output quality checks. Use for MiniMax media work, not generic text chat or publishing.
---

# MiniMax media workflow

Keep the selected task, source variant, model, picture purpose, style, reference assets and editable draft. A skill guides development or tool use; it is not an automatically installed runtime feature. Do not describe a written integration plan as a completed App capability.

## Route by the requested result

- Image generation or a faulty illustration: read [image review](references/image-review.md). Preserve exact Chinese typography outside the image model.
- H3 or Hailuo video, presenter speech, storyboard or a new provider capability: read [video workflow](references/video-workflow.md). Preserve complete user storyboards; verify rather than rewrite them unnecessarily.
- Gravity integration: inspect the existing provider and shared request contract first. Prefer the existing HTTP adapters; do not introduce a CLI dependency into the desktop App merely because this skill mentions `mmx`.

## Preparation and execution

Distinguish available App fields, official API capabilities and installed CLI flags. Check current official documentation and `--help` before using optional flags; a documented upstream capability is not necessarily wired into Gravity. Missing references must be resolved from actual assets, never inferred from a filename.

Credentials stay in the existing secure configuration or injected environment. Never print raw config or secrets, put literal keys in shell arguments, or copy App credentials into MMX without a concrete need. Determine region from account configuration, not language or location. H3 requires appropriate pay-as-you-go credentials. Do not use `--yes` as a universal default.

For CLI use, verify installation and command help before a request. Use non-interactive machine-readable output where supported. Invoke commands with an argument array; avoid shell interpolation, Bash-only patterns and hardcoded macOS paths. Windows paths containing spaces must remain one argument. CLI configuration is separate from Gravity settings.

After video submission, retain task ID before waiting. Query or download the existing task after interruption; do not submit another paid generation to recover a polling failure. A timed-out request with an unknown submission outcome needs investigation before resubmission. Separate generation success, successful download, saved asset and quality acceptance.

## Review before accepting

Use local OCR for text and a capable vision model or human review for anatomy, object counts, relevance and consistency. Never claim vision inspection happened if no vision tool/provider was available. A review prompt cannot supply image-understanding capability to a text-only model.

Only accept media against its approved brief. Record defect, page/shot, visible evidence and uncertainty. If a review is inconclusive, mark it for review, not as passed. Preserve good pages/shots and repair the defective item. Additional paid regeneration needs authorization within the user's task and budget; default to at most one authorized repair attempt, then stop and show the result. No unbounded generate-review loops.

## Gravity integration boundaries

Current entry points (paths relative to repository root):

- Images: `apps/desktop/src/main/planning/tasks/planGeneratePrompt.ts`, `imageArtworkPrompt.ts`, `imageTextInspection.ts`, `imageProviders/minimax.ts` and `imageCardRender.ts`; UI in `StudioPanel.tsx`.
- Video contracts: `packages/core/src/providers/video.ts`; validation in `apps/desktop/src/main/media/video/videoRequest.ts`.
- Providers: `apps/desktop/src/main/videoProviders/minimaxH3.ts`, `minimaxHailuo.ts`, `pollVideoTask.ts`.
- Presenter: `apps/desktop/src/main/media/video/presenterRender.ts`; preserve jointly generated native audio rather than replacing it with separately timed speech.

The current image vision adapter is `imageProviders/minimaxReview.ts`: MiniMax VLM returns pass/reject/uncertain; definite defects trigger one guided redraw in `generateReviewedImage.ts`. Accepted assets have an adjacent `.review.json` recording the verdict and generation attempts. Account authorization and actual review quality still require a live request; never treat unavailable or uncertain review as a pass. A future reference-video feature needs capability-aware UI, reference role validation, actual file metadata checks and task recovery. Add tests for those boundaries; tests do not prove final visual quality. Keep references to local files portable and confirm Windows packaging of added executables/resources.

## Upstream material

Adapted selectively, not copied wholesale, from [official MMX skill](https://github.com/MiniMax-AI/cli/blob/main/skill/SKILL.md) and [official H3 skill](https://github.com/MiniMax-AI/cli/blob/main/skill/h3-video/SKILL.md). Prefer API docs over stale CLI examples for API integrations; use installed CLI help for actual CLI flags. Last documentation check: 2026-10-09. No CLI installation or paid call is implied by reading this skill.
