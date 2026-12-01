/**
 * Sets up a character: portrait, then mischief takes for each mood. Paid, once per character.
 * Rerunning it only makes what is missing, and resumes jobs an interrupted run left behind.
 *
 *   npm run setup -- samples/mister-whistle.json --dry-run        the plan, the portrait prompt and the cost
 *   npm run setup -- samples/mister-whistle.json                  portrait + 5 moods x 2 takes, 3 s at 480p
 *   npm run setup -- samples/mister-whistle.json --image art.png  your own art as the portrait
 *   npm run setup -- samples/mister-whistle.json --moods idle --takes 1
 *   npm run setup -- samples/mister-whistle.json --mock           no key, no spend (into characters-mock/)
 */

import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { MOOD_IDS, loadCharacterFile, type MoodId } from "../src/app/character.ts";
import { MOCK_CLIENT, MOCK_ROOT, startMock } from "../src/app/mock.ts";
import { setupCharacter } from "../src/app/setup.ts";
import type { Duration, Resolution } from "../src/mischief.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    image: { type: "string" },
    takes: { type: "string" },
    moods: { type: "string" },
    duration: { type: "string" },
    resolution: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    mock: { type: "boolean", default: false },
  },
});

const file = positionals[0] ?? "samples/mister-whistle.json";
const moods = values.moods?.split(",").map((m) => m.trim()) as MoodId[] | undefined;
for (const m of moods ?? []) if (!MOOD_IDS.includes(m)) throw new Error(`Unknown mood "${m}". Moods: ${MOOD_IDS.join(", ")}.`);

if (values.mock) await startMock();
const started = Date.now();
const result = await setupCharacter(await loadCharacterFile(file), {
  root: values.mock ? MOCK_ROOT : process.env.CHARACTERS_DIR || "characters",
  image: values.image,
  takes: values.takes ? Number(values.takes) : undefined,
  moods,
  duration: values.duration ? (Number(values.duration) as Duration) : undefined,
  resolution: values.resolution as Resolution | undefined,
  dryRun: values["dry-run"],
  mock: values.mock,
  client: values.mock ? MOCK_CLIENT : undefined,
});
if (!values["dry-run"]) {
  const failed = result.takes.filter((t) => t.error).length;
  console.log(`\nBill: ${result.bill.describe()}, wall time ${((Date.now() - started) / 1000).toFixed(0)} s${failed ? `, ${failed} takes failed (not retried)` : ""}.`);
  console.log(`Starred takes: ${JSON.stringify(result.state?.starred ?? {})}. Change one with: npm run star -- ${result.state?.slug} <mood> <take>`);
  console.log(`Chat with it: npm run dev${values.mock ? ":mock" : ""}`);
  if (failed) process.exitCode = 1;
}
