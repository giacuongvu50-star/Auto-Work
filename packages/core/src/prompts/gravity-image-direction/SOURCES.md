# Sources and adaptation

This is a Gravity-specific adaptation, not an unmodified installation of upstream skills.

- SNS Realistic Portrait Prompt, Copyright (c) 2026 junhao-ye, MIT. Reviewed revision: `2435a2c3a1db3b56ec5443979c79ff912df78863`. Source: https://github.com/junhao-ye/sns-realistic-portrait-prompt/tree/2435a2c3a1db3b56ec5443979c79ff912df78863 . License: `licenses/SNS-MIT.txt`. Adapted conditional portrait techniques, natural texture, photographic coherence and scene-specific selection. Removed fixed English, Midjourney and 3:4 defaults; retained caller intent, references and the existing Gravity output contract.
- Replicate skills, Copyright 2025 Replicate, Inc., Apache-2.0. Reviewed revision: `2f36e415965ae63baa1c9f6635888092bcd771d3`. Source: https://github.com/replicate/skills/blob/2f36e415965ae63baa1c9f6635888092bcd771d3/skills/prompt-images/SKILL.md . License: `licenses/REPLICATE-APACHE-2.0.txt`. Adapted natural-language visual planning, scoped editing and reference-based consistency. No Replicate SDK, account, routing or paid execution is introduced.
- The selfie comparison case was supplied by the user. Its claimed video provenance was not independently verified; no prior images or historical results are claimed.

Changes authored for Gravity on 2026-11-04: Chinese runtime guidance, conditional photo/product/illustration methods, reference availability semantics, separate exact-text layout and a reproducible runtime embedding script. The noncommercial Genielabs skill was reviewed but is not incorporated.

`SKILL.md` and the four method references are bundled by `packages/core/scripts/embed-image-direction-skill.mjs`. `selfie-example.md` is a regression example only and is deliberately not injected into every model request. Verify generated source with `--check`.
