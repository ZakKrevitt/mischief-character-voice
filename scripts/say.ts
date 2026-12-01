/**
 * Says one line in a character's voice: the cheapest way to check a speech model and voice
 * before setting anything else up. Cached, so the same line is never paid for twice.
 *
 *   npm run say -- samples/mister-whistle.json "Good evening, night owls."
 *   npm run say -- samples/mister-whistle.json "Hello" --mock
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadCharacterFile, slugify, voiceOf } from "../src/app/character.ts";
import { MOCK_ROOT, startMock } from "../src/app/mock.ts";
import { speakCached } from "../src/app/reply.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values, positionals } = parseArgs({ allowPositionals: true, options: { mock: { type: "boolean", default: false } } });
const [file = "samples/mister-whistle.json", text = "Good evening, night owls, you're on the air with Mister Whistle."] = positionals;
if (values.mock) await startMock();
const c = await loadCharacterFile(file);
const root = values.mock ? MOCK_ROOT : process.env.CHARACTERS_DIR || "characters";
const dir = join(root, slugify(c.name));
const v = voiceOf(c);
const r = await speakCached(c, text, { dir, log: join(root, "runs.jsonl") });
const cost = r.cached ? "cached, $0" : `$${(r.costUsd ?? r.estimatedCostUsd).toFixed(4)}${r.costUsd === null ? " (estimated: the speech API reports no cost)" : ""}`;
console.log(`${v.model} / ${v.voice}: ${join(dir, "speech", r.file)}, ${cost}, ${(r.wallTimeMs / 1000).toFixed(1)} s`);
