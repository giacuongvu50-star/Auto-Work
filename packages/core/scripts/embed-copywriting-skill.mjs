import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../src/prompts/gravity-copywriting/SKILL.md", import.meta.url));
const output = fileURLToPath(new URL("../src/prompts/gravity-copywriting/skillContent.generated.ts", import.meta.url));
const text = readFileSync(source, "utf8");
writeFileSync(output, `// Generated from SKILL.md by scripts/embed-copywriting-skill.mjs. Do not edit directly.\nexport const GRAVITY_COPYWRITING_SKILL_SOURCE = ${JSON.stringify(text)};\n`);
