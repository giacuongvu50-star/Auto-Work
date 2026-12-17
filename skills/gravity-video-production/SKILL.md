---
name: gravity-video-production
description: Create or repair Gravity's end-to-end video workflow from idea and product evidence through script, visual direction, storyboard, generation, in-app checks, and user review.
---

# Gravity video production

Use this skill for a Gravity video task or changes to its production flow. Read [the project retrospective](../../docs/gravity-project-retrospective.md) for known defects and confirmed product requirements, then trace current implementation before editing.

## Prepare one versioned brief

Keep the user's idea, confirmed product facts, reference evidence, selected script type, total duration, aspect ratio, visual style, model, resolution, and current task together. New tasks default to narrative mode. Let the user set total duration before writing scenes; model clip duration is not the finished video's duration. Default an unspecified video model to H3 Lite at 480p where that production entry supports it, and record any user override.

Preserve the requested division of script engines: narrative scripts and their storyboards should use VedMax; feature demonstrations should use Gravity. Trace the actual API and credentials before claiming this is implemented. The current code path recorded in the retrospective still routes narrative planning through Gravity's production text provider, so treat that as an outstanding mismatch.

## Carry the creative intent through each stage

Use this order when building the product workflow:

1. Capture the idea, audience, product facts, requested style, reference choice, total duration, and aspect ratio.
2. Draft the concept and script in the selected mode. For a story, check that the conflict has a clear cause, the character's actions make sense, and the ending pays off the setup. For a feature demonstration, show a verifiable question, real product action, and visible result.
3. Establish characters, props, locations, product UI, and art direction.
4. Break the approved script into timed shots with visible action, framing, speaker/listener, sound, and continuity from the prior shot.
5. Generate with the selected model and resolution, preserving job IDs and task ownership so an interrupted request can be resumed without accidental duplicate charges.
6. Run the checks available in Gravity, identify defects by shot and evidence, and repair only affected material while retaining good candidates.
7. Show the complete video to the user. The user's decision determines whether it meets the brief and whether to publish.

When a user names a style, keep it through script, art, shot directions, and generation prompts. Turn descriptors such as slapstick, deadpan, exaggerated reaction, or visual reversal into actions and timing rather than leaving them as a single style label.

Use actual product screenshots, logos, cards, and exact Chinese text as source assets or post-production overlays. Do not rely on a video model to invent exact software UI or readable text. Check physical plausibility, speaker ownership, mouth visibility, hands/phone placement, and prop continuity before acceptance.

## Do not overclaim review

Automated checks can catch structure, required facts, continuity contradictions, missing media, and some visual defects. They cannot prove audience appeal, exact lip sync, or publishable quality on their own. Mark unavailable or uncertain checks as such. Never publish before the user's review and approval.

For task/archive visibility, confirm the same task ID appears in its workspace, production UI, and task board. A task selector listing an item while the board hides it is a workflow defect.
