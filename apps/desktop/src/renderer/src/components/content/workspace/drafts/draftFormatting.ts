export interface EditorRange { start: number; end: number }

function insertLine(body: string, range: EditorRange, line: string) {
  const start = Math.max(0, Math.min(range.start, body.length));
  const end = Math.max(start, Math.min(range.end, body.length));
  const before = body.slice(0, start);
  const after = body.slice(end);
  const prefix = before && !before.endsWith("\n") ? "\n" : "";
  const suffix = after && !after.startsWith("\n") && !line.endsWith("\n") ? "\n" : "";
  const tail = line.endsWith("\n") && after.startsWith("\n") ? after.slice(1) : after;
  return { body: before + prefix + line + suffix + tail, caret: before.length + prefix.length + line.length };
}

export function insertHeading(body: string, range: EditorRange, heading: string) {
  return insertLine(body, range, `## ${heading.trim().replace(/[\r\n]+/g, " ")}\n`);
}

export function insertNumberedItem(body: string, range: EditorRange) {
  const lines = body.slice(0, Math.max(0, Math.min(range.start, body.length))).split("\n");
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  const previous = lines[lines.length - 1]?.match(/^\s*(\d+)\.\s/);
  const number = previous ? Number(previous[1]) + 1 : 1;
  return { ...insertLine(body, range, `${number}. `), number };
}
