import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import {
  buildCanvasAgentSystemPrompt,
  buildProfileContextSummary,
  createCanvasAgentMessageId,
  fallbackCanvasAgentReply,
  parseCanvasAgentOutput,
  summarizeCanvasContext,
  type CanvasAgentAction,
  type CanvasAgentChatRequest,
  type CanvasAgentChatResponse,
  type CanvasAgentMessage,
  type LLMMessage,
} from '@gravity/core';
import { currentProvider, hasRealProvider } from '../../llmProvider';
import { getActiveProfile, getActiveProfileId, getPlanTask } from '../../repo';
import { getCanvasRepo } from './canvasRepo';

const MAX_HISTORY_MESSAGES = 60;
const CONTEXT_TURNS = 12;

function sanitizePathSegment(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || fallback;
}

async function resolveHistoryPath(canvasId: string, overrideDir?: string): Promise<string> {
  if (overrideDir) {
    await mkdir(overrideDir, { recursive: true });
    return join(overrideDir, `${sanitizePathSegment(canvasId, 'canvas')}.agent-chat.json`);
  }
  const profileId = sanitizePathSegment((await getActiveProfileId()) || 'default', 'default');
  const safeCanvasId = sanitizePathSegment(canvasId, 'canvas');
  const dir = join(app.getPath('userData'), 'assets', profileId, 'canvas', safeCanvasId);
  await mkdir(dir, { recursive: true });
  return join(dir, 'agent-chat.json');
}

async function readHistoryFile(filePath: string): Promise<CanvasAgentMessage[]> {
  try {
    const raw = await readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CanvasAgentMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string'
    );
  } catch {
    return [];
  }
}

async function writeHistoryFile(filePath: string, messages: CanvasAgentMessage[]): Promise<void> {
  const trimmed = messages.slice(-MAX_HISTORY_MESSAGES);
  const tmpPath = `${filePath}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(trimmed, null, 2), 'utf-8');
  await rename(tmpPath, filePath);
}

export async function getCanvasAgentHistory(
  canvasId: string,
  opts?: { storageDir?: string }
): Promise<CanvasAgentMessage[]> {
  const path = await resolveHistoryPath(canvasId, opts?.storageDir);
  return readHistoryFile(path);
}

export async function clearCanvasAgentHistory(
  canvasId: string,
  opts?: { storageDir?: string }
): Promise<{ ok: boolean }> {
  const path = await resolveHistoryPath(canvasId, opts?.storageDir);
  await writeHistoryFile(path, []);
  return { ok: true };
}

export async function markCanvasAgentMessageApplied(
  canvasId: string,
  messageId: string,
  summary?: string,
  opts?: { storageDir?: string }
): Promise<CanvasAgentMessage[]> {
  const path = await resolveHistoryPath(canvasId, opts?.storageDir);
  const history = await readHistoryFile(path);
  const next = history.map((msg) =>
    msg.id === messageId
      ? { ...msg, applied: true, appliedSummary: summary || msg.appliedSummary || '已应用' }
      : msg
  );
  await writeHistoryFile(path, next);
  return next;
}

export async function chatWithCanvasAgent(
  input: CanvasAgentChatRequest,
  opts?: { storageDir?: string }
): Promise<CanvasAgentChatResponse> {
  const trimmedMessage = input.message.trim();
  if (!trimmedMessage) {
    throw new Error('请输入想要讨论或调整的指令');
  }

  const canvas = await getCanvasRepo(input.canvasId);
  const nodes = input.nodes ?? canvas?.nodes ?? [];
  const edges = input.edges ?? canvas?.edges ?? [];
  const selectedNodeIds = input.selectedNodeIds ?? [];

  const [profile, task] = await Promise.all([
    getActiveProfile().catch(() => null),
    canvas?.taskId ? getPlanTask(canvas.taskId).catch(() => null) : Promise.resolve(null),
  ]);

  const profileContext = buildProfileContextSummary(profile, task);
  const canvasSummary = summarizeCanvasContext(nodes, edges, selectedNodeIds);

  const historyPath = await resolveHistoryPath(input.canvasId, opts?.storageDir);
  const priorHistory = await readHistoryFile(historyPath);

  const userMsg: CanvasAgentMessage = {
    id: createCanvasAgentMessageId('user'),
    role: 'user',
    content: trimmedMessage,
    createdAt: Date.now(),
  };

  let reply = '';
  let actions: CanvasAgentAction[] = [];
  let source: 'llm' | 'fallback' = 'fallback';

  if (hasRealProvider()) {
    try {
      const llm = currentProvider();
      const systemPrompt = buildCanvasAgentSystemPrompt({
        canvasName: canvas?.name,
        profileContext,
        canvasSummary,
      });

      const llmMessages: LLMMessage[] = [
        { role: 'system', content: systemPrompt },
        ...priorHistory.slice(-CONTEXT_TURNS).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        { role: 'user', content: trimmedMessage },
      ];

      const raw = await Promise.race([
        llm.complete({
          messages: llmMessages,
          tier: 'flash',
          temperature: 0.4,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('画布导演对话超时')), 25000)
        ),
      ]);

      const parsed = parseCanvasAgentOutput(raw.content, nodes);
      reply = parsed.reply;
      actions = parsed.actions;
      source = 'llm';
    } catch {
      // 模型异常或超时时无缝降级到本地画布感知兜底，不中断创作流
      const fb = fallbackCanvasAgentReply({
        message: trimmedMessage,
        nodes,
        selectedNodeIds,
        profileContext,
      });
      reply = fb.reply;
      actions = fb.actions;
      source = 'fallback';
    }
  } else {
    const fb = fallbackCanvasAgentReply({
      message: trimmedMessage,
      nodes,
      selectedNodeIds,
      profileContext,
    });
    reply = fb.reply;
    actions = fb.actions;
    source = 'fallback';
  }

  const assistantMsg: CanvasAgentMessage = {
    id: createCanvasAgentMessageId('assistant'),
    role: 'assistant',
    content: reply,
    createdAt: Date.now(),
    source,
    ...(actions.length > 0 ? { actions, applied: false } : {}),
  };

  const nextHistory = [...priorHistory, userMsg, assistantMsg].slice(-MAX_HISTORY_MESSAGES);
  await writeHistoryFile(historyPath, nextHistory);

  return {
    assistantMessage: assistantMsg,
    history: nextHistory,
  };
}
