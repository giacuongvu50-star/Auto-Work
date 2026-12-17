# Image planning and review

## Brief and series

For each image retain source passage, one message, subject, action/relationship, purpose, exact object counts, framing and separately typed Chinese copy. A series shares medium, palette, light and recurring subject identity; repeat that information in every independent request. Each page needs its own source evidence. Four or more pages require meaningful content, not repeated office scenes under different headings. Do not reduce the requested count silently.

Use supplied character references when character continuity matters, subject to model support. Character reference is not a mechanism for faithfully reproducing arbitrary software screenshots. Real interface content comes from real screenshots. A seed can assist reproducibility but does not guarantee identity, anatomy or cross-prompt consistency.

Only extend an existing concept when that preserves its subject and counts. Do not automatically enable upstream prompt optimization for an already approved precise brief; compare any rewritten brief before submission. Exact Chinese titles, diagrams and tables belong to a deterministic layout renderer with Chinese-capable fonts on macOS and Windows.

## Structured visual review

Provide the reviewer the actual image, approved no-text brief, exact counts and relevant source passage. Ask it to evaluate the image rather than infer success from the prompt. A suggested review shape is:

```json
{
  "verdict": "pass | reject | uncertain",
  "checks": {
    "relevance": "pass | reject | uncertain",
    "textArtifacts": "pass | reject | uncertain",
    "anatomy": "pass | reject | uncertain | not_applicable",
    "objectCounts": "pass | reject | uncertain | not_applicable",
    "seriesConsistency": "pass | reject | uncertain | not_applicable"
  },
  "defects": [{"region": "image region", "evidence": "visible defect", "repair": "targeted change"}]
}
```

Check finger/hand structure, shoulder-elbow-wrist connection, left/right hand orientation, occlusion and impossible gestures. Count visible objects; do not claim hidden fingers are missing. For a series, inspect the whole set as well as each page. Models can miss defects: treat ambiguous judgments as uncertain. OCR and vision complement each other; OCR cannot review anatomy.

## Known Gravity failure and repair

A real image returned nine or more alphabetic labels at Vision confidence approximately 0.30. The former single-line 0.35 threshold missed them. Current detector rejects either one sufficiently confident word or at least three word-like lines at confidence 0.20 or higher. This is a heuristic, not a guarantee against all pseudo-text; a reference-image exemption must not become a blanket quality pass.

Keep raw artwork review separate from final typography review. Check the composed output for exact Chinese wording, clipping, overlap and small-size legibility. A rejection is not itself a better image: identify a targeted change, preserve successful pages, and only perform an authorized bounded repair. Do not cover a failed image with new labels or hide defects by cropping without user intent.

## Runtime integration

Gravity now sends actual generated pixels and the approved visual brief to the MiniMax VLM endpoint used by the official CLI. The reviewer validates a bounded structured verdict and defect list. Definite anatomy/count/relevance/text/composition defects feed one targeted redraw; OCR and VLM inspect the replacement. Uncertain, malformed, unavailable or unauthorized review is not a quality pass. Successful images retain a sidecar review report. This does not guarantee a model verdict is correct or establish series consistency from a single-image review.

## What was retained from MMX

Image generation parameters, real character references, explicit prompt-optimizer choice, base64 download as an available provider option, and `vision describe` as an optional review tool. Excluded: claims that CLI replacement fixes quality, seed guarantees consistency, or a subject reference recreates a genuine UI. Inspect actual model support before adding flags to requests.

Source: [official MMX image and vision commands](https://github.com/MiniMax-AI/cli/blob/main/skill/SKILL.md). The review schema and Gravity policies above are local design decisions, not an upstream API response schema.
