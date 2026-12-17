---
name: gravity-admin-workflow
description: Inspect or change Gravity's administrator workflow graph, including node connections, draft recovery, undo, publishing, revision conflicts, and task-version activation.
---

# Gravity administrator workflow

Use this skill for the admin content-production workflow editor or its published configuration. Read [the project retrospective](../../docs/gravity-project-retrospective.md), then inspect apps/site/components/admin/VedmaxGraph.tsx, the route/actions that load and publish its graph, and the task execution code that consumes it.

## Make the graph explain actual work

Show the real stages and distinguish Gravity orchestration from VedMax generation. Make flow, prompt, and reference-material connections visually distinct; align each line to its actual input/output ports. The selected node should own the inspector content. Avoid repeating the same generic explanation below the canvas. A descriptive blueprint is not an executable workflow.

Node labels, node details, edge wiring, request payloads, and the production path must agree. Do not imply that an admin click generated media if it only changes configuration.

## Preserve draft and version behavior

- A draft is visibly different from the published baseline and survives the intended refresh/re-auth behavior.
- Undo restores the currently published baseline and clears only that draft.
- Publish persists a new revision, reports success only after the server confirms it, handles re-authentication, and rejects stale drafts without overwriting a newer revision.
- The published revision should be pinned to each newly created production task. A task already in progress keeps its pinned revision until it completes; publishing a new revision must not change that task mid-run.
- If task-level version pinning is absent, document it as an implementation gap rather than assuming that versioned publishing already provides it.

Use the existing focused tests as a starting point, but verify current runtime behavior before claiming the admin page works. Preserve user changes when a stale draft is detected; do not silently discard or overwrite them.
