/**
 * Mock mode: the fake OpenRouter (src/app/fake-openrouter.ts) plus canned in-character replies,
 * so the page works end to end with no key and no spend. Mock characters live in
 * characters-mock/, apart from the real ones.
 */

import { hasFfmpeg } from "./media.ts";
import { installFakeOpenRouter, type FakeOpenRouter } from "./fake-openrouter.ts";

const LINES: { text: string; mood: string }[] = [
  { text: "Well now, that's a question with some steam behind it! Let me think it over while the water warms.", mood: "thinking" },
  { text: "Oh, you've made an old kettle whistle with joy. Thank you, caller!", mood: "happy" },
  { text: "Goodness, I did not see that one coming. Hold the line while I pick my lid up off the floor.", mood: "surprised" },
  { text: "Here's the thing, friend: even the coldest pot comes to a boil if you keep the flame on low and steady.", mood: "idle" },
];

export const MOCK_ROOT = "characters-mock";

export async function startMock(): Promise<FakeOpenRouter> {
  process.env.OPENROUTER_API_KEY ||= "mock-key-not-sent-anywhere";
  let i = 0;
  return installFakeOpenRouter({
    ffmpeg: await hasFfmpeg(),
    reply: (messages) => {
      // The setup and the chat both use the chat endpoint; mock chat answers with the next canned line.
      const last = messages.at(-1)?.content ?? "";
      const line = LINES[i++ % LINES.length]!;
      return JSON.stringify(/\?$/.test(last.trim()) && i % 2 ? { ...line, mood: "thinking" } : line);
    },
  });
}

/** Mock clips finish on the first poll, so poll fast. */
export const MOCK_CLIENT = { pollIntervalMs: 50, retryBaseMs: 10 };
