---
name: gravity-task-lifecycle
description: Repair Gravity workspace, archive, task-board, media ownership, calendar, and publish-state issues while preserving task lineage.
---

# Gravity task lifecycle

Use this skill when a Gravity task is hard to find, appears in one selector but not another, belongs to the wrong archive, or moves between creation, review, scheduling, and publishing. Start with [the project retrospective](../../docs/gravity-project-retrospective.md) and inspect task management and asset ownership before changing UI.

## Keep one canonical task identity

Follow the task and profile IDs from creation through the main process/API, persisted records, asset library, task board, calendar, and publish queue. Validate ownership at the trusted boundary; do not trust a renderer-provided profile or file path.

Make the task board discoverable for all relevant current tasks, including unscheduled work. A publishing calendar may focus on scheduled items, but it should link back to the task or provide a clearly labeled task list. A task selector listing an item while the board cannot open it is a defect.

Preserve the relationship among source assets, generated candidates, approved output, and publish receipts. Switching workspace must not display or mutate another profile's drafts, history, assets, or account state.

Deletion and cleanup can remove durable user data. Perform it only when the user explicitly requests the target and scope; otherwise archive, hide, or preserve the source.

Before calling the lifecycle complete, trace the item from creation to the user's next actionable screen. Distinguish a generation success from an accepted deliverable and from a scheduled or published post.
