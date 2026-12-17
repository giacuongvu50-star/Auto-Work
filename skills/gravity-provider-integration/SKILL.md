---
name: gravity-provider-integration
description: Integrate or troubleshoot Gravity media providers, service keys, user quotas, model errors, paid task submission, recovery, and billing boundaries.
---

# Gravity provider integration

Use this skill when a Gravity media request fails, reports a confusing balance, needs a provider/model change, or may have been charged despite a timeout. Read [the project retrospective](../../docs/gravity-project-retrospective.md) and follow the request through configuration, provider adapter, job persistence, UI error mapping, and recovery controls.

## Separate product quota from provider credentials

Treat Gravity user entitlement, Gravity administrator service configuration, and upstream provider balance/model access as separate states. End users should see Gravity quota and a clear next action. Do not tell them to inspect an internal developer account or expose a raw provider response when Gravity is operating the configured key. Keep provider diagnostics in the authorized admin path and never show secrets.

Before claiming a model is available, verify its current API contract, account permissions, selected credentials, supported duration/resolution/aspect ratio, and the actual request body. Use the exact model name; do not infer provider support from a UI label.

## Make paid jobs recoverable

- Validate task ownership and input before submitting a paid request.
- Persist an idempotency key and provider task ID as soon as available.
- Distinguish rejected-before-creation, accepted/pending, completed, download failure, and unknown submission outcome.
- On timeout or polling failure, inspect the existing submission and resume it. Do not submit another paid generation while the first outcome is unknown.
- Save and verify the returned media before marking the asset successful. Quality acceptance is a separate state.
- Map provider-specific errors to stable internal codes. Keep error copy useful without exposing keys, signed URLs, or raw sensitive responses.

Tests with mocked providers can validate request and recovery logic, but they do not prove real account balance, model permission, or final media quality. Use live calls only within the user's requested scope and budget.
