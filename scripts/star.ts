/**
 * Picks the take a mood uses.
 *
 *   npm run star -- mister-whistle talking 2          (add --mock for mock characters)
 */
import { parseArgs } from "node:util";
import type { MoodId } from "../src/app/character.ts";
import { MOCK_ROOT } from "../src/app/mock.ts";
import { starTake } from "../src/app/setup.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { mock: { type: "boolean", default: false } } });
const [slug, mood, take] = positionals;
if (!slug || !mood || !take) throw new Error("Usage: npm run star -- <character> <mood> <take>");
const state = await starTake(values.mock ? MOCK_ROOT : process.env.CHARACTERS_DIR || "characters", slug, mood as MoodId, Number(take));
console.log(`${state.name}: ${mood} now uses take ${take}. Starred: ${JSON.stringify(state.starred)}`);
