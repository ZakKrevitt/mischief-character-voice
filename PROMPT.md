# Copy for AI

Paste this into your coding agent.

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
