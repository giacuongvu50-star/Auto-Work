import { readFileSync, writeFileSync } from "node:fs";

const source = new URL("../src/prompts/gravity-copywriting/SKILL.md", import.meta.url);
const output = new URL("../src/prompts/copywritingSkillSource.generated.ts", import.meta.url);
const markdown = readFileSync(source, "utf8");
writeFileSync(output, `// Generated from gravity-copywriting/SKILL.md by sync-copywriting-skill.mjs.\nexport const copywritingSkillSource = ${JSON.stringify(markdown)};\n`);

const bundled = new URL("../src/prompts/gravity-copywriting/skillContent.generated.ts", import.meta.url);
writeFileSync(bundled, `// Generated from SKILL.md by sync-copywriting-skill.mjs.\nexport const GRAVITY_COPYWRITING_SKILL_SOURCE = ${JSON.stringify(markdown)};\n`);
