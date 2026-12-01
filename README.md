# mischief-character-voice

A chat character with its own voice and a portrait that idles, talks and reacts. Type a message: the character answers in its own voice, the talking loop plays while it speaks, then a short reaction loop (happy, surprised, thinking), then idle. Built on [tbc/mischief-1](https://openrouter.ai/tbc/mischief-1) and one OpenRouter key for chat, speech, stills and video.

It is mood loops, not lip sync. The mouth moves on its own and is not matched to the words, and the page says so. If you need real lip sync, look for a lip sync or avatar model in `GET /api/v1/videos/models` and check its price.

The sample character is Mister Whistle, a tin kettle who hosts a late-night radio call-in show, drawn as a 1930s rubber-hose cartoon.

![Mister Whistle, a cream tin kettle with pie-cut eyes and a red bow tie, breathing and blinking beside a radio microphone in a 1930s diner kitchen at night](media/mister-whistle-idle.gif)

One real run on 2026-12-01: the portrait with google/gemini-3-pro-image, **$0.138** in 18 s, and the idle take, 3 s at 480p, **$0.015** in 31 s, ping-ponged into the loop above. Hear the voice in [media/mister-whistle-hello.mp3](media/mister-whistle-hello.mp3): elevenlabs/eleven-v4-turbo, voice charlie, 3.4 s of audio in 1.2 s. The other four moods are not in this demo yet.

## Copy for AI

```text
Build a talking character in this project on OpenRouter: a chat agent with a fixed persona,
its replies spoken with a text-to-speech voice, and a portrait that switches between
tbc/mischief-1 loops for idle, talking and reacting moods while it speaks. It is mood loops,
not lip sync: say so in the UI.
Use https://github.com/ZakKrevitt/mischief-character-voice as the reference implementation,
especially src/mischief.ts (copy it in as-is), src/app/loops.ts, src/app/reply.ts and AGENTS.md.
Setup (paid, once per character): one 16:9 portrait from an image model (or the user's art
padded to 16:9, face in the middle third), then mischief takes for idle, talking, happy,
surprised and thinking, 2 takes each at 3 s 480p. The user stars one per mood. Make each take
loop by ping-pong with ffmpeg (mischief has no last_frame).
Runtime (per message): the chat model replies with JSON {text, mood}; speak the text with a
speech model at a fixed voice id (POST /api/v1/audio/speech, OpenAI compatible); play the
talking loop while the audio plays, then the mood loop for a second, then idle. Cache speech
by a hash of model, voice and text.
Check the current model ids and prices first: GET /api/v1/models?output_modalities=image,
GET /api/v1/audio/speech/models, GET /api/v1/videos/models. Do not trust ids from memory.
mischief is image to video only: every clip needs a start image AND a prompt. 16:9 only, 3 or
5 s, 480p (832x480) or 720p, 16 fps, no audio, seed not repeatable. The video API is async:
POST /api/v1/videos, poll the polling_url until completed, download
/api/v1/videos/{id}/content?index=0 within 24 hours.
Read the key from OPENROUTER_API_KEY in .env and never hardcode it. Run at most 3 video jobs at
once and stop a batch when createBatchGuard says so. Save each job id as soon as it is
submitted, and name every paid output by a hash of its inputs so a rerun never pays twice.
Show the cost and wall time of every call and the total. Never retry a paid call automatically.
```

## Quickstart

Needs Node 20.12 or newer. ffmpeg is optional but recommended: it makes the seamless loops and pads your own art to 16:9.

```bash
git clone https://github.com/ZakKrevitt/mischief-character-voice && cd mischief-character-voice
npm install
cp .env.example .env                                   # then paste your key from openrouter.ai/settings/keys
npm run say -- samples/mister-whistle.json "Hello"     # one spoken line, under a cent: checks the voice works
npm run setup -- samples/mister-whistle.json --dry-run # the plan, the portrait prompt and the cost, nothing made
npm run setup -- samples/mister-whistle.json           # portrait + 5 moods x 2 takes, about $0.29
npm run dev                                            # open http://localhost:3000 and say hello
```

No key yet? `npm run dev:mock` runs the whole page against a fake OpenRouter: a placeholder portrait, fake loops, canned replies and a hum for a voice. Nothing is sent anywhere and nothing is billed.

Use your own art instead of a generated portrait (it is padded to 16:9 with the face kept in the middle, because mischief center-crops anything else):

```bash
npm run setup -- samples/mister-whistle.json --image my-character.png
```

Make your own character by copying `samples/mister-whistle.json`: a name, a persona, a look, a setting, a style paragraph and a voice. Pick a voice id from `GET https://openrouter.ai/api/v1/audio/speech/models` (every model lists its voices).

## What it costs

| Step | Cost |
| --- | --- |
| Portrait, google/gemini-3-pro-image | about $0.14 |
| One mood take, 3 s at 480p | $0.015 |
| Setup with 5 moods x 2 takes | about $0.29 |
| One reply: chat, google/gemini-3.5-flash-lite | well under $0.001 |
| One reply: speech, elevenlabs/eleven-v4-turbo | about $0.004 per 100 characters (estimated: the API reports no cost) |

Prices from the OpenRouter models API on 2026-12-01. Every call prints what it cost and how long it took, and `characters/runs.jsonl` keeps a line per call. The speech endpoint returns raw audio with no cost in it, so speech costs are estimates from the listed price; check [openrouter.ai/activity](https://openrouter.ai/activity) for the real number.

## How it works

1. Setup makes the portrait, then the takes, 3 at a time. Each take is named by a hash of the portrait, prompt, length, quality and take number, so running setup again only makes what is missing. A job is saved the moment it is submitted, so an interrupted run picks it up again instead of paying twice.
2. Each take is played forward then backward (ping-pong), so it loops without a jump.
3. In the page, every message goes to the chat model with the persona, and comes back as a line and a mood. The line is spoken in the character's fixed voice and cached, so a line said before costs nothing.
4. The page stacks one video per mood and shows the right one: thinking while it waits, talking while the audio plays, the mood for a moment after, then idle.

[AGENTS.md](AGENTS.md) has the API facts, the rules and what is still untested.

## When not to use it

- You need the mouth to match the words. This kit cannot do that; use a lip sync model.
- You want a character from a real person's face or voice without their consent. Do not.
- You need portrait (vertical) output. mischief is 16:9 only; crop afterwards with ffmpeg.

## Layout

```text
src/mischief.ts            the shared mischief client (from mischief-template, unchanged)
src/app/openrouter.ts      chat, still and speech calls, with cost and wall time
src/app/loops.ts           mood takes: hash names, resume, batch guard, ping-pong loops
src/app/character.ts       the character file, mood prompts, the portrait prompt
src/app/setup.ts           the paid setup, starring, what the page shows
src/app/reply.ts           one turn: chat to a line and a mood, then cached speech
src/app/server.ts          the local page and its API
src/app/fake-openrouter.ts the fake API behind mock mode and the tests
src/app/public/            the page
scripts/                   setup, star, say, test-run, check-keys
samples/                   the sample character
AGENTS.md                  for coding agents: API facts, rules, what is untested
PROMPT.md                  the Copy for AI prompt
DESIGN.md                  the page's design brief
```

## Keys

The key lives only in `.env`, which git ignores. `npm install` turns on a pre-push hook that refuses to push anything that looks like a key, in the files or in history. Run it by hand with `npm run check-keys`.

## License

MIT.
