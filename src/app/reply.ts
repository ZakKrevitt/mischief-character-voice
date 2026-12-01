/**
 * One turn of conversation: the chat model answers in character with a line and a mood, then
 * the speech model says the line in the character's fixed voice. Speech is cached by a hash of
 * model, voice and text, so a repeated line is never paid for twice.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { REACTIONS, voiceOf, type CharacterFile, type MoodId } from "./character.ts";
import { Bill, hashOf, logRun, writeAtomic } from "./media.ts";
import { OpenRouterError, chatJson, speak, type CallOptions, type ChatMessage } from "./openrouter.ts";

export const MAX_REPLY_CHARS = 280;
const MAX_HISTORY = 12;

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export interface Reply {
  text: string;
  mood: MoodId;
  /** File name under the character's speech/ folder. */
  audio: string;
  cached: boolean;
  /** This reply's cost: chat plus speech (speech is 0 when cached). */
  costUsd: number;
  /** True when any part had no reported cost and was estimated. */
  estimated: boolean;
  wallTimeMs: number;
}

export function systemPrompt(c: CharacterFile): string {
  return [
    `You are ${c.name}. Stay in character for the whole conversation.`,
    c.persona.trim(),
    `Answer in one to three short spoken sentences, under ${MAX_REPLY_CHARS} characters, with no stage directions, emoji or markdown: every word you write is read aloud.`,
    `Reply only with JSON: {"text": "<what you say>", "mood": "<${REACTIONS.join("|")}>"}. The mood is how you feel right after saying it.`,
  ].join("\n");
}

/** Pulls a usable line and mood out of whatever the model sent. */
export function parseReply(value: unknown): { text: string; mood: MoodId } {
  const v = (value ?? {}) as { text?: unknown; mood?: unknown };
  const text = typeof v.text === "string" ? v.text.replace(/\s+/g, " ").trim() : "";
  if (!text) throw new Error("The chat model sent no line to say.");
  const mood = REACTIONS.includes(v.mood as MoodId) ? (v.mood as MoodId) : "idle";
  return { text: text.length > MAX_REPLY_CHARS ? `${text.slice(0, MAX_REPLY_CHARS - 1).replace(/\s+\S*$/, "")}…` : text, mood };
}

export async function reply(
  c: CharacterFile,
  history: Turn[],
  userText: string,
  opts: { dir: string; log: string; call?: CallOptions; chatModel?: string },
): Promise<Reply> {
  const said = userText.trim().slice(0, 1000);
  if (!said) throw new Error("Type something to say first.");
  const started = Date.now();
  const bill = new Bill();
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(c) },
    ...history.slice(-MAX_HISTORY).map((t) => ({ role: t.role, content: String(t.content).slice(0, 1000) })),
    { role: "user", content: said },
  ];
  let chat;
  try {
    chat = await chatJson(messages, { ...opts.call, model: opts.chatModel ?? opts.call?.model });
  } catch (err) {
    // The call went through but the reply was not JSON: it was billed, so log it before failing.
    const paid = err instanceof OpenRouterError ? err.paid : undefined;
    if (paid) await logRun(opts.log, { kind: "chat", model: paid.model, status: "unusable reply", cost_usd: paid.costUsd, estimated_cost_usd: paid.estimatedCostUsd, wall_time_s: paid.wallTimeMs / 1000, error: (err as Error).message.slice(0, 300) });
    throw err;
  }
  bill.add("chat", chat.costUsd, chat.estimatedCostUsd, chat.wallTimeMs);
  const { text, mood } = parseReply(chat.value);
  await logRun(opts.log, { kind: "chat", model: chat.model, cost_usd: chat.costUsd, estimated_cost_usd: chat.estimatedCostUsd, wall_time_s: chat.wallTimeMs / 1000 });

  const speech = await speakCached(c, text, opts);
  if (!speech.cached) bill.add("speech", speech.costUsd, speech.estimatedCostUsd, speech.wallTimeMs);
  return { text, mood, audio: speech.file, cached: speech.cached, costUsd: bill.totalUsd, estimated: bill.describe().includes("estimated"), wallTimeMs: Date.now() - started };
}

/** Says a line in the character's voice, from the cache when it was said before. */
export async function speakCached(
  c: CharacterFile,
  text: string,
  opts: { dir: string; log: string; call?: CallOptions },
): Promise<{ file: string; cached: boolean; costUsd: number | null; estimatedCostUsd: number; wallTimeMs: number }> {
  const v = voiceOf(c);
  const key = hashOf(v.model, v.voice, v.instructions ?? "", text).slice(0, 16);
  for (const ext of ["mp3", "wav", "ogg"]) {
    const file = `${key}.${ext}`;
    if (existsSync(join(opts.dir, "speech", file))) return { file, cached: true, costUsd: 0, estimatedCostUsd: 0, wallTimeMs: 0 };
  }
  const said = await speak(text, { ...opts.call, model: v.model, voice: v.voice, instructions: v.instructions });
  const file = `${key}.${said.value.ext}`;
  await writeAtomic(join(opts.dir, "speech", file), said.value.bytes);
  await logRun(opts.log, {
    kind: "speech", model: said.model, voice: v.voice, chars: text.length, file,
    cost_usd: said.costUsd, estimated_cost_usd: said.estimatedCostUsd, wall_time_s: said.wallTimeMs / 1000,
  });
  return { file, cached: false, costUsd: said.costUsd, estimatedCostUsd: said.estimatedCostUsd, wallTimeMs: said.wallTimeMs };
}
