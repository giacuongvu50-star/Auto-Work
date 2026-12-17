---
name: content-image-direction
description: Direct article covers and inline illustrations from source copy, diagnose unrelated visuals or garbled typography, and implement image pipelines with separate visual and exact-text layers. Use for content-to-image workflows, not general UI redesign or video generation.
---

# Content image direction

Preserve the selected task, selected variant, picture purpose, user style and reference images. Read the actual source copy and generation boundary before changing prompts. A skill guides the workflow; it cannot make an image model reliably spell words.

## Establish a single image brief

Record purpose, source title, one message, supporting source passage, visual subject, relationship/action, composition and separately typeset copy. The subject must show what the article discusses; props alone are not evidence of relevance. Distinguish a claim from its visual metaphor and do not invent prices, features or results. Use article-specific objects/actions rather than repeating an example's business modules for every task.

A cover introduces the article with one visual hook. An illustration explains one source passage. If the supplied concept describes several pages, select only the requested page; never pass the whole series to a single raster image call. Preserve the selected page's specific subject, palette and object counts. A raw file name is not an image reference: resolve and attach the asset, or say it is unavailable. Never hallucinate a product screenshot from its filename.

## Separate layout from generated art

For exact titles, labels, dense lists, tables or screenshots, use a layout renderer and real source assets. Generate only the illustration/background; render confirmed copy with HTML/CSS, canvas or an equivalent native typesetter. Existing model/provider selection stays intact. Do not claim a negative prompt guarantees the absence of stray lettering.

For a user-selected no-text illustration, exclude text directives, quoted titles, filenames, later-page instructions and faux website chrome from the image-model brief. Keep useful scene constraints. If removal leaves no drawable concept, use a source-grounded visual brief and disclose fallback; do not silently generate a generic office or a decorative webpage. Show the separate exact-copy fields to the user.

For user-requested real interfaces, use an attached screenshot; retain its factual content without fabricating controls. Any programmatic overlay must use Chinese-capable font fallbacks for Windows and macOS, adequate resolution and overflow checks.

## Planning and failure

Ask the planning model for concise structured visual data and separately typed text. Do not send opposing instructions such as “draw this title” and “no text”. If planning is truncated, apply the same page-selection and layer separation to the fallback. Keep the original concept editable; explain what was adapted. Do not silently label template output as a successful model plan.

## Verify the result

Check topic/message alignment against the source, one-page scope, exact text and language, object counts, thumbnail hierarchy, full-size legibility and overflow. Use actual rendered artifacts when available. Unit tests can verify routing and compilation but cannot prove image quality. Report which checks were real and which remain unverified; do not replace a failed visual review with more adjective-heavy prompts.

## MiniMax series and visual review

For MiniMax workflows, use [the media workflow reference](../minimax-media-workflow/references/image-review.md). Keep an explicit shared visual direction across independent pages; each page must have its own source evidence. Use real character references where supported, not fabricated screenshots. Supplement OCR with a capable vision model or human review for anatomy, counts and relevance; uncertain review is not acceptance. Repair only the defective page within authorized generation limits. A CLI, seed or added negative prompt does not guarantee image quality.

## Implementation in Gravity

Trace `planGeneratePrompt.ts` → `StudioPanel.tsx` → `imageArtworkPrompt.ts` → image provider → `imageCardRender.ts`. Keep task and draft persistence intact. Ensure both normal and fallback paths select one picture and that layout copy never leaks into the visual model payload. Keep pure illustration and typeset Chinese modes explicit. Test the user's mixed “cover + subsequent pages + exact title” brief, source facts, custom scene/count preservation and unavailable screenshot references.

## Related approaches

- [Poster Generator](https://github.com/howardz27/poster-generator-skill): source extraction, information hierarchy and composition selected from content.
- [Heytea Style](https://github.com/Hchen1218/heytea-style/blob/main/SKILL.md): distinct text and no-text visual workflows.
- [PosterVerse](https://arxiv.org/abs/2601.03993): image generation with a separate HTML typography stage.

These are conceptual references, not dependencies or a request to change the user's aesthetic to those styles.
