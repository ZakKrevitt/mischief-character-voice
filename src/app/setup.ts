/**
 * Setup, the paid part that runs once per character: a 16:9 portrait (or your own art padded
 * to 16:9), then mischief takes for each mood. Rerunning it only makes what is missing.
 */

import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { estimateCostUsd, type ClientOptions, type Duration, type Resolution } from "../mischief.ts";
import {
  MOOD_IDS,
  characterDir,
  portraitPrompt,
  readState,
  slugify,
  takesFor,
  writeState,
  type CharacterFile,
  type CharacterState,
  type MoodId,
} from "./character.ts";
import { estimateTakesUsd, makeTakes, takeState, type TakeResult } from "./loops.ts";
import { Bill, hasFfmpeg, hashOf, logRun, padTo169, writeAtomic } from "./media.ts";
import { OpenRouterError, PRICES, imageModel, makeStill, type CallOptions } from "./openrouter.ts";

export interface SetupOptions {
  root: string;
  /** Your own art instead of a generated portrait. Padded to 16:9 with the face in the middle. */
  image?: string;
  takes?: number;
  moods?: MoodId[];
  duration?: Duration;
  resolution?: Resolution;
  dryRun?: boolean;
  mock?: boolean;
  client?: ClientOptions;
  call?: CallOptions;
  say?: (line: string) => void;
}

export interface SetupResult {
  state?: CharacterState;
  bill: Bill;
  takes: TakeResult[];
  plannedUsd: number;
}

export async function setupCharacter(c: CharacterFile, opts: SetupOptions): Promise<SetupResult> {
  const say = opts.say ?? console.log;
  const slug = slugify(c.name);
  const dir = characterDir(opts.root, slug);
  const log = join(opts.root, "runs.jsonl");
  const bill = new Bill();
  const previous = await readState(dir);
  const takes = opts.takes ?? previous?.takes ?? 2;
  const duration = opts.duration ?? previous?.duration ?? 3;
  const resolution = opts.resolution ?? previous?.resolution ?? "480p";
  const portraitKey = opts.image
    ? hashOf("image", new Uint8Array(await readFile(opts.image))).slice(0, 12)
    : hashOf(opts.call?.model ?? imageModel(), portraitPrompt(c)).slice(0, 12); // the model actually used
  const prevPortrait = previous?.portrait && existsSync(join(dir, previous.portrait)) ? previous.portrait : undefined;
  // Reuse a portrait only if it came from the same inputs: a changed look, style or setting, or a
  // new --image, makes a new one. Art the user supplied is kept on runs without --image, a portrait
  // from before keys existed is kept rather than paid for again, and an earlier portrait from these
  // same inputs (look A, then B, then A again) is found by its name.
  const sameInputs = existsSync(dir) ? readdirSync(dir).find((f) => f.startsWith(`portrait-${portraitKey}.`)) : undefined;
  const reusePrev = !!prevPortrait &&
    (previous!.portraitKey === portraitKey || (!opts.image && (previous!.portraitSource === "image" || !previous!.portraitKey)));
  const portraitFile = reusePrev ? prevPortrait : sameInputs;
  const needPortrait = !portraitFile && !opts.image;
  const moods = opts.moods ?? [...MOOD_IDS];

  // Plan and price before spending anything.
  const clipUsd = estimateCostUsd(duration, resolution);
  let plannedUsd: number;
  if (portraitFile) {
    // The portrait this run will use and the character as it is now, not whatever state.json last saved
    // (which may name another look's portrait, or not exist if an earlier run stopped before writing it).
    const planState: CharacterState = { name: c.name, slug, source: c, portrait: portraitFile, takes, duration, resolution, starred: previous?.starred ?? {} };
    const plan = await takesFor(dir, planState, moods);
    plannedUsd = estimateTakesUsd(plan);
    say(`${c.name}: portrait ready, ${plan.length} takes planned, ${plan.filter((t) => takeState(t) === "todo").length} to make.`);
  } else {
    plannedUsd = Math.round((moods.length * takes * clipUsd + (needPortrait ? PRICES.stillUsd : 0)) * 10_000) / 10_000;
    say(`${c.name}: ${needPortrait ? "a portrait to make, then " : "your art as the portrait, then "}${moods.length * takes} takes (${moods.join(", ")}, ${takes} each, ${duration} s ${resolution}).`);
  }
  say(`Estimated cost: $${plannedUsd.toFixed(3)}${opts.mock ? " (mock: nothing is billed)" : ""}`);
  if (opts.dryRun) {
    if (needPortrait) say(`\nPortrait prompt:\n${portraitPrompt(c)}\n`);
    return { bill, takes: [], plannedUsd };
  }

  let portrait = portraitFile;
  let portraitSource = reusePrev ? previous?.portraitSource : portraitFile ? (opts.image ? "image" : "model") : undefined;
  let usedKey = reusePrev ? previous?.portraitKey : portraitFile ? portraitKey : undefined;
  if (!portrait) {
    usedKey = portraitKey;
    await mkdir(dir, { recursive: true });
    if (opts.image) {
      portraitSource = "image";
      portrait = `portrait-${portraitKey}.png`;
      if (await hasFfmpeg()) await padTo169(opts.image, join(dir, portrait));
      else {
        portrait = `portrait-${portraitKey}${extname(opts.image).toLowerCase()}`;
        await copyFile(opts.image, join(dir, portrait));
        say("ffmpeg not found: using your image as is. mischief center-crops it to 16:9, so keep the face in the middle.");
      }
    } else {
      portraitSource = "model";
      say("Making the portrait...");
      let still;
      try {
        still = await makeStill(portraitPrompt(c), opts.call);
      } catch (err) {
        // The call went through but sent no image: it was billed, so it goes on the bill and the log.
        const paid = err instanceof OpenRouterError ? err.paid : undefined;
        if (paid) {
          bill.add("portrait", paid.costUsd, paid.estimatedCostUsd, paid.wallTimeMs);
          await logRun(log, { kind: "portrait", character: slug, model: paid.model, status: "unusable reply", cost_usd: paid.costUsd, estimated_cost_usd: paid.estimatedCostUsd, wall_time_s: paid.wallTimeMs / 1000 });
        }
        throw err;
      }
      const ext = still.value.mime === "image/jpeg" ? "jpg" : still.value.mime === "image/webp" ? "webp" : "png";
      portrait = `portrait-${portraitKey}.${ext}`;
      await writeAtomic(join(dir, portrait), still.value.bytes);
      const usd = bill.add("portrait", still.costUsd, still.estimatedCostUsd, still.wallTimeMs);
      await logRun(log, { kind: "portrait", character: slug, model: still.model, cost_usd: still.costUsd, estimated_cost_usd: still.estimatedCostUsd, wall_time_s: still.wallTimeMs / 1000 });
      say(`Portrait: ${portrait}, $${usd.toFixed(3)}${still.costUsd === null ? " (estimated)" : ""}, ${(still.wallTimeMs / 1000).toFixed(0)} s`);
    }
  }

  const state: CharacterState = {
    name: c.name, slug, source: c, portrait, portraitKey: usedKey, portraitSource, takes, duration, resolution,
    starred: previous?.starred ?? {}, mock: opts.mock || undefined,
  };
  await writeState(dir, state);

  const plan = await takesFor(dir, state, moods);
  say(`Making ${plan.filter((t) => takeState(t) !== "done").length} takes, 3 at a time...`);
  const results = await makeTakes(plan, { portraitPath: join(dir, portrait), duration, resolution, client: opts.client, bill, log, onProgress: say });

  // Star the first good take of each mood that has no star yet.
  for (const r of results) {
    const mood = r.plan.mood as MoodId;
    if (r.clip && state.starred[mood] === undefined) state.starred[mood] = r.plan.take;
  }
  await writeState(dir, state);
  for (const r of results.filter((r) => r.error)) say(`  failed: ${r.plan.mood} take ${r.plan.take}: ${r.error}`);
  return { state, bill, takes: results, plannedUsd };
}

/** Picks the take used for a mood. */
export async function starTake(root: string, slug: string, mood: MoodId, take: number): Promise<CharacterState> {
  const dir = characterDir(root, slug);
  const state = await readState(dir);
  if (!state) throw new Error(`No character "${slug}" in ${root}. Run setup first.`);
  if (!MOOD_IDS.includes(mood)) throw new Error(`Unknown mood ${mood}.`);
  const plan = (await takesFor(dir, state, [mood])).find((t) => t.take === take);
  if (!plan || takeState(plan) !== "done") throw new Error(`${mood} take ${take} has not been made.`);
  state.starred[mood] = take;
  await writeState(dir, state);
  return state;
}

/** What the page shows: for each mood, its takes and the loop to play. */
export async function viewOf(root: string, slug: string) {
  const dir = characterDir(root, slug);
  const state = await readState(dir);
  if (!state) return undefined;
  const plan = await takesFor(dir, state);
  const rel = (p: string) => p.slice(dir.length + 1);
  const moods = Object.fromEntries(
    MOOD_IDS.map((mood) => {
      const takes = plan.filter((t) => t.mood === mood && takeState(t) === "done").map((t) => ({
        take: t.take,
        prompt: t.prompt,
        loop: rel(existsSync(`${t.base}.loop.mp4`) ? `${t.base}.loop.mp4` : `${t.base}.mp4`),
      }));
      const starred = takes.find((t) => t.take === state.starred[mood]) ?? takes[0];
      return [mood, { takes, starred: starred?.take ?? null, loop: starred?.loop ?? null }];
    }),
  );
  return { name: state.name, slug, portrait: state.portrait, mock: Boolean(state.mock), voice: state.source.voice, moods };
}

export async function listCharacters(root: string): Promise<{ slug: string; name: string }[]> {
  if (!existsSync(root)) return [];
  const out: { slug: string; name: string }[] = [];
  for (const slug of await readdir(root)) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) continue;
    const s = await readState(join(root, slug)).catch(() => undefined);
    if (s) out.push({ slug, name: s.name });
  }
  return out;
}

