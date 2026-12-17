# Gravity integration

Source: https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering
Commit: 9ff0c99108b36d3b886defd825d8ac1f47dba374
Skill: skills/context-optimization/SKILL.md, MIT, original copyright preserved in LICENSE.

Applied as deterministic runtime controls, not a long prompt inserted in every call:
- Stable system instructions precede changing workspace/date information.
- Retry context preserves the original request and only one bounded failed draft.
- Chat and its nested model tools share an invocation/token budget.
- Reasoning/cache token details are read from upstream usage; no inferred savings claims.

Gravity's task-to-effort mapping is its own policy using official DeepSeek controls.
The Commons-Clause extended-thinking-architect skill is not vendored or copied.
Raw skill suggestions (e.g. multi-agent partitioning, claimed savings percentages) are not enabled automatically.

Runtime: packages/core/src/providers/efficiency.ts; engine/structured.ts;
apps/desktop/src/main/agent/service.ts; apps/site/app/api/v1/proxy/llm/route.ts.
