---
name: gravity-project-operations
description: Classify and troubleshoot cross-module Gravity production issues using current source evidence, then route to the relevant workflow, video, research, editing, or voice skill.
---

# Gravity project operations

Use this skill when a Gravity issue spans multiple production stages, the correct module is unclear, or the user asks for a retrospective of project problems and fixes.

## Start with the issue catalog

Read [the project retrospective](../../docs/gravity-project-retrospective.md) to identify prior incidents, product decisions, known mismatches, and the skill for each functional area. For current behavior, inspect the named implementation and follow the request from UI through IPC/API, service/provider, persistence, and task display.

Classify the work before changing code:

- Admin workflow graph, draft/undo/publish, revision conflicts: use gravity-admin-workflow.
- Idea-to-video production, script type, duration, visual plan, model selection, review gate: use gravity-video-production.
- Product website research or relevant video references: use gravity-product-research.
- Workspace/archive/task board/calendar/publish-state ownership: use gravity-task-lifecycle.
- Provider keys, quotas, media model errors, paid-job retries, and recovery: use gravity-provider-integration.
- Audio generation, line replacement, timing, and voice review: use gravity-voice-workflow.
- Existing footage selection, cuts, continuity, or edit repairs: use gravity-video-edit.
- MiniMax/H3-specific provider behavior: use minimax-media-workflow.
- Article illustrations and exact typography: use content-image-direction.

## Keep the status accurate

Separate user-approved product behavior from implemented behavior. Confirm both the UI label and actual call path before reporting a model or provider as connected. Existing tests and implementation notes are evidence, but do not claim a fresh test, live generation, or visual inspection unless it was run in the current task.

Preserve task, archive, source asset, and generated candidate lineage. Keep the original result available when adding a candidate. Do not delete old assets unless the current user explicitly authorizes the scope.

For publish-facing work, perform the app's available checks first and leave the final acceptance decision with the user. Do not publish automatically unless the user expressly asked for publication.
