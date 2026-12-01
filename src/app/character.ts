/**
 * A character: who it is (persona), how it looks (portrait prompt), how it sounds (a fixed
 * voice), and how it moves (one mischief prompt per mood). Loaded from a JSON file such as
 * samples/pip.json. Everything made for it lives in characters/<slug>/.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Duration, Resolution } from "../mischief.ts";
import type { Mood, TakePlan } from "./loops.ts";
import { planTakes } from "./loops.ts";
import { speechModel } from "./openrouter.ts";
import { writeAtomic } from "./media.ts";

/** The moods every character has. idle and talking are the base loops; the rest are reactions. */
export const MOOD_IDS = ["idle", "talking", "happy", "surprised", "thinking"] as const;
export type MoodId = (typeof MOOD_IDS)[number];
/** Moods the chat model may pick for the moment after a reply. */
export const REACTIONS: MoodId[] = ["happy", "surprised", "thinking", "idle"];

export const DEFAULT_MOOD_PROMPTS: Record<MoodId, string> = {
  idle: "The camera stays still. The character breathes gently and blinks once, a small sway, nothing else moves much.",
  talking: "The camera stays still. The character is mid-sentence: the mouth opens and closes, small nods and hand gestures, as if explaining something.",
  happy: "The camera stays still. The character breaks into a wide smile, bounces once on the spot and laughs.",
  surprised: "The camera stays still. The character's eyes go wide and it leans back in surprise, then settles.",
  thinking: "The camera stays still. The character looks up and to one side and taps its chin, thinking.",
};

export interface CharacterFile {
  name: string;
  /** Who they are and how they talk. Goes into the chat model's system prompt. */
  persona: string;
  /** What they look like, for the portrait. */
  look: string;
  /** Where they are, for the portrait's background. */
  setting: string;
  /** The art style, as words. One paragraph. */
  style: string;
  voice: { model?: string; voice: string; instructions?: string };
  /** Optional overrides for the mood prompts. */
  moods?: Partial<Record<MoodId, string>>;
}

export interface CharacterState {
  name: string;
  slug: string;
  /** The file it was set up from, so the server can read the persona again. */
  source: CharacterFile;
  portrait: string;
  /** Hash of what made the portrait (model and prompt, or the supplied image), so a changed look makes a new one. */
  portraitKey?: string;
  /** "image" when the user supplied the art: kept on later runs without --image. */
  portraitSource?: "image" | "model";
  takes: number;
  duration: Duration;
  resolution: Resolution;
  /** Which take is used for each mood. */
  starred: Partial<Record<MoodId, number>>;
  mock?: boolean;
}

export async function loadCharacterFile(path: string): Promise<CharacterFile> {
  const c = JSON.parse(await readFile(path, "utf8")) as Partial<CharacterFile>;
  for (const key of ["name", "persona", "look", "setting", "style"] as const) {
    if (typeof c[key] !== "string" || !c[key]!.trim()) throw new Error(`${path}: "${key}" is missing.`);
  }
  if (!c.voice || typeof c.voice.voice !== "string") throw new Error(`${path}: "voice": { "voice": "<voice id>" } is missing.`);
  for (const k of Object.keys(c.moods ?? {})) {
    if (!(MOOD_IDS as readonly string[]).includes(k)) throw new Error(`${path}: unknown mood "${k}". Moods are ${MOOD_IDS.join(", ")}.`);
  }
  return c as CharacterFile;
}

export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "character";
}

export function moodsFor(c: CharacterFile, only?: MoodId[]): Mood[] {
  return MOOD_IDS.filter((id) => !only || only.includes(id)).map((id) => ({ id, prompt: c.moods?.[id] ?? DEFAULT_MOOD_PROMPTS[id] }));
}

export function portraitPrompt(c: CharacterFile): string {
  return [
    c.style.trim(),
    "",
    `One character: ${c.look.trim()}`,
    "Framed from the waist up, facing the viewer, centred in the middle third of a wide 16:9 frame, with clear space on both sides.",
    `Background: ${c.setting.trim()}`,
    "The mouth is visible and slightly open, so it can move. No text, captions, speech bubbles or logos.",
  ].join("\n");
}

export function voiceOf(c: CharacterFile): { model: string; voice: string; instructions?: string } {
  return { model: c.voice.model ?? speechModel(), voice: c.voice.voice, instructions: c.voice.instructions };
}

export function characterDir(root: string, slug: string): string {
  if (!/^[a-z0-9-]{1,40}$/.test(slug)) throw new Error(`Bad character name: ${slug}`);
  return join(root, slug);
}

export async function readState(dir: string): Promise<CharacterState | undefined> {
  const file = join(dir, "state.json");
  if (!existsSync(file)) return undefined;
  return JSON.parse(await readFile(file, "utf8")) as CharacterState;
}

export async function writeState(dir: string, state: CharacterState): Promise<void> {
  await writeAtomic(join(dir, "state.json"), JSON.stringify(state, null, 2) + "\n");
}

/** Every take this character's setup plans, from its portrait and settings. */
export async function takesFor(dir: string, state: CharacterState, only?: MoodId[]): Promise<TakePlan[]> {
  const portrait = new Uint8Array(await readFile(join(dir, state.portrait)));
  return planTakes(portrait, moodsFor(state.source, only), state.takes, join(dir, "takes"), state.duration, state.resolution);
}
