/**
 * Starts the chat page.
 *
 *   npm run dev          real replies, needs OPENROUTER_API_KEY in .env and a character set up
 *   npm run dev:mock     no key and no spend: sets up a placeholder character the first time
 *
 * PORT sets the port (default 3000).
 */

import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
const { createApp } = await import("./server.ts");
const { listCharacters, setupCharacter } = await import("./setup.ts");
const { loadCharacterFile } = await import("./character.ts");
const { MOCK_CLIENT, MOCK_ROOT, startMock } = await import("./mock.ts");

const mock = process.argv.includes("--mock") || process.env.MISCHIEF_MOCK === "1";
const root = mock ? MOCK_ROOT : process.env.CHARACTERS_DIR || "characters";

if (mock) {
  await startMock();
  if ((await listCharacters(root)).length === 0) {
    console.log("Mock mode: setting up a placeholder Mister Whistle (no API calls)...");
    await setupCharacter(await loadCharacterFile("samples/mister-whistle.json"), { root, takes: 2, mock: true, client: MOCK_CLIENT, say: () => {} });
  }
} else {
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn("OPENROUTER_API_KEY is not set: copy .env.example to .env and add your key, or run npm run dev:mock.");
  }
  if ((await listCharacters(root)).length === 0) {
    console.warn(`No characters in ${root}/ yet. Run: npm run setup -- samples/mister-whistle.json`);
  }
}

const port = Number(process.env.PORT ?? 3000);
createApp({ root, mock }).listen(port, "127.0.0.1", () => {
  console.log(`mischief character voice${mock ? " (mock mode, no API calls)" : ""} on http://localhost:${port}`);
});
