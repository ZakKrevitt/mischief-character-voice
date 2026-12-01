/**
 * The smallest paid run that shows the kit working: the portrait and one idle take
 * (3 s at 480p), about $0.155. It copies both into media/ for the README.
 *
 *   npm run test-run                       samples/mister-whistle.json
 *   npm run test-run -- --mock             no key, no spend
 */
import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadCharacterFile } from "../src/app/character.ts";
import { MOCK_CLIENT, MOCK_ROOT, startMock } from "../src/app/mock.ts";
import { setupCharacter } from "../src/app/setup.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values, positionals } = parseArgs({ allowPositionals: true, options: { mock: { type: "boolean", default: false } } });
if (values.mock) await startMock();
const root = values.mock ? MOCK_ROOT : process.env.CHARACTERS_DIR || "characters";
const started = Date.now();
const r = await setupCharacter(await loadCharacterFile(positionals[0] ?? "samples/mister-whistle.json"), {
  root,
  moods: ["idle"],
  takes: 1,
  mock: values.mock,
  client: values.mock ? MOCK_CLIENT : undefined,
});
const take = r.takes[0];
if (!r.state || !take?.clip) {
  console.error(`No clip: ${take?.error ?? "unknown error"}. Bill: ${r.bill.describe()}`);
  process.exit(1);
}
if (!values.mock) {
  await mkdir("media", { recursive: true });
  const dir = join(root, r.state.slug);
  await copyFile(join(dir, r.state.portrait), join("media", `${r.state.slug}-portrait.${r.state.portrait.split(".").pop()}`));
  await copyFile(take.clip, join("media", `${r.state.slug}-idle.mp4`));
  if (take.loop && take.loop !== take.clip) await copyFile(take.loop, join("media", `${r.state.slug}-idle-loop.mp4`));
}
console.log(`Bill: ${r.bill.describe()}, wall time ${((Date.now() - started) / 1000).toFixed(0)} s. Each call is logged in ${root}/runs.jsonl.`);
