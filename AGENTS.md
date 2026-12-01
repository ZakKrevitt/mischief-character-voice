# AGENTS.md

Notes for coding agents working in this repo or copying from it.

## What this repo is

A talking character on one OpenRouter key. A chat model answers in character with a line and a mood, a speech model says the line in a fixed voice, and the page plays mischief mood loops under it: talking while the audio plays, the mood for a moment after, idle otherwise. It is not lip sync.

- `src/mischief.ts`: the shared mischief client from mischief-template, byte for byte. Change it there first, then copy it here.
- `src/app/loops.ts`: the paid part that matters most. Mood takes with hash names, resume, the `.unknown` block, `createBatchGuard`, and ping-pong loops.
- `src/app/openrouter.ts`: `chatJson`, `makeStill` and `speak`. One POST each, never retried.
- `src/app/reply.ts`: one conversation turn, with the speech cache.
- `src/app/fake-openrouter.ts`: a fake OpenRouter installed as global `fetch`. Mock mode and every test use it.

## Models and prices

Checked against the OpenRouter models API on 2026-12-01. Check again before you rely on them: `GET /api/v1/models?output_modalities=image`, `GET /api/v1/audio/speech/models`, `GET /api/v1/videos/models`.

| Job | Default model | Price | Status |
| --- | --- | --- | --- |
| Mood takes | `tbc/mischief-1` | 0.5 cents per second at 480p, 1 cent at 720p. A 3 s 480p take is $0.015 | Tested (mischief-template probe) |
| Portrait | `google/gemini-3-pro-image` via `/api/v1/chat/completions`, `modalities: ["image","text"]`, `image_config.aspect_ratio: "16:9"` | about $0.134 per 1K image, plus the prompt; we estimate $0.14 | Tested here 2026-12-01: $0.138 reported, 18 s |
| Chat | `google/gemini-3.5-flash-lite` with `response_format: {type: "json_object"}` | $0.30 per million input tokens, $2.50 per million output | Request shape is standard; this model untested by us |
| Speech | `elevenlabs/eleven-v4-turbo`, voice `charlie`, `mp3` | listed as $0.00004 per input unit, which we read as per character: about $0.004 per 100 characters | Tested here 2026-12-01: MP3 back, no cost reported. See below |

Override any of them in `.env` with `CHAT_MODEL`, `IMAGE_MODEL` or `SPEECH_MODEL`, or per character with `voice.model` in the character file.

### Speech

`POST /api/v1/audio/speech` with `{ model, input, voice, response_format }`, OpenAI compatible, returns the audio bytes. The speech models list shows each model's voices and formats (for example ElevenLabs: `mp3` or `pcm`; Gemini TTS: `pcm` or `wav`, plus `instructions`).

Tested on 2026-12-01 with `elevenlabs/eleven-v4-turbo`, voice `charlie`, `mp3`: a 64-character line came back as 3.44 s of 128 kbps MP3 (`media/mister-whistle-hello.mp3`) in 1.2 s. The response carries no cost, so speech costs here are estimates from the listed price. Other speech models are untested. The code is defensive about them:

- It names the file by its first bytes (`ID3` or an MP3 frame, `RIFF`, `OggS`), and wraps anything else as 16-bit PCM in a 24 kHz mono WAV. If a model sends PCM at another rate, the voice plays at the wrong pitch: fix the rate in `asPlayableAudio`.
- The reply carries no `usage.cost`, so speech costs are estimates from the listed price. Check https://openrouter.ai/activity for the real number.
- `npm run say` is the cheapest real check: one line, under a cent. Run it when you switch speech model or voice.

## Rules for code here

- Every POST is a paid call. Never retry one automatically. Polls and downloads are retried by the mischief client; nothing else is.
- Save a video job to `<take>.job.json` the moment `submit()` returns. On the next run, `resume(job)` finishes it (poll and download only).
- A submit that failed with a 5xx or a network error may have started a paid job. Count its estimate in the bill and write `<take>.unknown`; that take is not submitted again until the user deletes the file after checking https://openrouter.ai/activity.
- A job that ended `failed`, `cancelled` or `expired` was not billed: delete its job file so the next run submits fresh.
- Run at most 3 takes at once (`mapWithConcurrency`) and stop when `createBatchGuard().failed(err)` returns true: a 401, 402 or 403, 3 server errors in a row at submit, or 5 submits that may have been billed.
- Name every paid output by a hash of its inputs (portrait bytes, prompt, length, quality, take number; or model, voice and text for speech). A changed input makes a new file; an unchanged one is never paid for twice.
- Show the cost and wall time of every call and the total. Use the reported cost when there is one and the price table otherwise, and say which.
- The key comes from `OPENROUTER_API_KEY` in `.env`. The local server answers only `localhost`, refuses POSTs from other origins, and takes JSON only, so another website cannot spend your credits.
- Do not clone a real person's voice or animate a real person's face without their consent.

## mischief limits that shape this kit

- Image to video only, so every take starts from the portrait. Frame the face in the middle third: other shapes are center-cropped to 16:9.
- No `last_frame`, so a take never ends where it began. The ping-pong loop (forward, then reversed) hides the seam. Keep the motion prompts small and centred, or the reverse half looks odd.
- 3 or 5 s, 16 fps, no audio. 3 s is enough for a loop.
- The seed is not repeatable. To keep a take, keep the MP4. That is why takes are starred, not regenerated.
- Outputs expire after 24 hours. Takes are downloaded as soon as they finish. A finished take whose output is gone (a 410, or a download error after `expires_at`) drops its job file: the next run makes it again as a new paid take. A bare 404 can be brief, so it keeps the job file and the next run collects the same job.

## Extending

- More moods: add an id to `MOOD_IDS` and a prompt to `DEFAULT_MOOD_PROMPTS` in `character.ts`. If the chat model may pick it, add it to `REACTIONS`.
- Speech input (talk instead of type): `GET /api/v1/models?output_modalities=transcription`, then `POST /api/v1/audio/transcriptions` with base64 `input_audio`. Untested by us.
- A final, sharper take of a mood: send the portrait and the mood prompt to `bytedance/seedance-2.0` (4 to 15 s, about $0.76 for 5 s at 720p). See mischief-swarm's `src/app/seedance.ts`.
- Run `npm test` (offline) and `npm run typecheck` before pushing.

## What broke or surprised

- The speech endpoint reports no cost (checked 2026-12-01), unlike chat and image calls, which report `usage.cost`.
- The first idle take (3 s, 480p) took 31 s from submit to download, a little above the 16 to 27 s the template probe saw.
