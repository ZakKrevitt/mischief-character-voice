// Offline tests for the character kit: global fetch is a fake OpenRouter, so nothing is billed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCharacterFile, readState, slugify, type CharacterFile } from "../src/app/character.ts";
import { installFakeOpenRouter } from "../src/app/fake-openrouter.ts";
import { asPlayableAudio } from "../src/app/openrouter.ts";
import { parseReply, reply, speakCached, systemPrompt } from "../src/app/reply.ts";
import { setupCharacter, starTake, viewOf } from "../src/app/setup.ts";
import { createApp } from "../src/app/server.ts";

const FAST = { pollIntervalMs: 1, retryBaseMs: 1 };
process.env.OPENROUTER_API_KEY = "test-key";

async function sample(): Promise<CharacterFile> {
  return loadCharacterFile("samples/mister-whistle.json");
}

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), "voice-test-"));
  return { root: join(dir, "characters"), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const quiet = () => {};
const videoPosts = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === "POST" && c.path === "/api/v1/videos").length;

test("setup makes a portrait and 2 takes for each of the 5 moods, and stars take 1", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    const r = await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    assert.equal(r.takes.length, 10);
    assert.ok(r.takes.every((t) => t.clip && !t.error));
    assert.equal(videoPosts(fake.calls), 10);
    assert.deepEqual(r.state?.starred, { idle: 1, talking: 1, happy: 1, surprised: 1, thinking: 1 });
    const portraitCall = fake.calls.find((c) => c.body?.modalities?.includes("image"));
    assert.deepEqual(portraitCall?.body.image_config, { aspect_ratio: "16:9" });
    // Every take is sent with the portrait as the first frame and a prompt, 3 s at 480p.
    const v = fake.calls.find((c) => c.path === "/api/v1/videos")!.body;
    assert.equal(v.duration, 3);
    assert.equal(v.resolution, "480p");
    assert.equal(v.frame_images[0].frame_type, "first_frame");
    assert.ok(v.prompt.length > 10);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("running setup again pays for nothing that already exists", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    const before = fake.calls.length;
    const again = await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    const paid = fake.calls.slice(before).filter((c) => c.method === "POST");
    assert.equal(paid.length, 0);
    assert.equal(again.plannedUsd, 0);
    assert.equal(again.bill.totalUsd, 0);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("more takes later keeps take 1 and only makes the new ones", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    await setupCharacter(await sample(), { root, client: FAST, say: quiet, moods: ["idle"], takes: 1 });
    assert.equal(videoPosts(fake.calls), 1);
    const r = await setupCharacter(await sample(), { root, client: FAST, say: quiet, moods: ["idle"], takes: 3 });
    assert.equal(videoPosts(fake.calls), 3);
    assert.equal(r.takes.length, 3);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a job left by an interrupted run is resumed, not submitted again", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    await setupCharacter(await sample(), { root, client: FAST, say: quiet, moods: ["idle"], takes: 1 });
    const dir = join(root, "mister-whistle", "takes");
    const clip = (await readdir(dir)).find((f) => /^idle-t1-[0-9a-f]+\.mp4$/.test(f))!;
    const base = join(dir, clip.replace(/\.mp4$/, ""));
    // Pretend the run stopped after submit: the clip is gone, the job file is there.
    const submitted = fake.calls.find((c) => c.path === "/api/v1/videos" && c.method === "POST")!;
    assert.ok(submitted);
    await rm(`${base}.mp4`);
    await rm(`${base}.loop.mp4`, { force: true });
    await writeFile(`${base}.job.json`, JSON.stringify({ id: "fake-job-1", polling_url: "https://openrouter.ai/api/v1/videos/fake-job-1", status: "pending" }));
    const posts = videoPosts(fake.calls);
    const r = await setupCharacter(await sample(), { root, client: FAST, say: quiet, moods: ["idle"], takes: 1 });
    assert.equal(videoPosts(fake.calls), posts, "no new submit");
    assert.ok(r.takes[0]?.clip);
    assert.ok(!existsSync(`${base}.job.json`));
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a submit that failed with a 5xx is counted, blocked from resubmits, and stops the batch after 3 in a row", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter({ failWith: (m, p) => (m === "POST" && p === "/api/v1/videos" ? 502 : undefined) });
  try {
    const r = await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    const posts = videoPosts(fake.calls);
    assert.ok(posts >= 3 && posts <= 5, `stopped after the in-flight ones, got ${posts}`);
    assert.ok(r.takes.every((t) => t.error));
    assert.ok(r.takes.some((t) => /batch stopped/.test(t.error ?? "")));
    const unknown = (await readdir(join(root, "mister-whistle", "takes"))).filter((f) => f.endsWith(".unknown"));
    assert.equal(unknown.length, posts);
    // The fake reports the portrait at $0, so the bill is each submit that may have been charged.
    assert.equal(r.bill.totalUsd, Math.round(posts * 0.015 * 10_000) / 10_000);
    fake.restore();
    const ok = installFakeOpenRouter();
    const again = await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    assert.equal(again.takes.filter((t) => /may have gone through/.test(t.error ?? "")).length, posts);
    assert.equal(videoPosts(ok.calls), 10 - posts);
    ok.restore();
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a bad key stops the batch at the first submit", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter({ failWith: (m, p) => (m === "POST" && p === "/api/v1/videos" ? 401 : undefined) });
  try {
    const r = await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    assert.ok(videoPosts(fake.calls) <= 3, "only the first wave was in flight");
    assert.ok(r.takes.every((t) => t.error));
    assert.equal(r.bill.totalUsd, 0, "a 401 is not billed (and the fake reports the portrait at $0)");
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a dry run makes nothing and prices the whole setup", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    const r = await setupCharacter(await sample(), { root, dryRun: true, say: quiet });
    assert.equal(fake.calls.length, 0);
    assert.equal(r.plannedUsd, 0.29);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("starring picks the take a mood plays", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    await starTake(root, "mister-whistle", "talking", 2);
    const view = await viewOf(root, "mister-whistle");
    assert.equal(view?.moods.talking?.starred, 2);
    assert.match(view?.moods.talking?.loop ?? "", /^takes\/talking-t2-/);
    await assert.rejects(starTake(root, "mister-whistle", "talking", 4), /has not been made/);
    assert.equal((await readState(join(root, "mister-whistle")))?.starred.talking, 2);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a reply is a line and a mood, spoken, and the same line is never paid for twice", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter({ reply: () => JSON.stringify({ text: "Steady as a simmer, friend.", mood: "happy" }) });
  try {
    const c = await sample();
    const dir = join(root, "mister-whistle");
    const log = join(root, "runs.jsonl");
    const first = await reply(c, [], "Any advice?", { dir, log });
    assert.equal(first.text, "Steady as a simmer, friend.");
    assert.equal(first.mood, "happy");
    assert.equal(first.cached, false);
    const speech = fake.calls.filter((x) => x.path === "/api/v1/audio/speech");
    assert.equal(speech.length, 1);
    assert.deepEqual({ model: speech[0]!.body.model, voice: speech[0]!.body.voice, input: speech[0]!.body.input },
      { model: "elevenlabs/eleven-v4-turbo", voice: "charlie", input: "Steady as a simmer, friend." });
    const second = await reply(c, [{ role: "user", content: "Any advice?" }, { role: "assistant", content: first.text }], "Again?", { dir, log });
    assert.equal(second.cached, true);
    assert.equal(second.audio, first.audio);
    assert.equal(fake.calls.filter((x) => x.path === "/api/v1/audio/speech").length, 1);
    // The chat call carries the persona and the history.
    const chat = fake.calls.filter((x) => x.path === "/api/v1/chat/completions").at(-1)!.body;
    assert.equal(chat.messages[0].role, "system");
    assert.equal(chat.messages[0].content, systemPrompt(c));
    assert.match(chat.messages[0].content, /You are Mister Whistle/);
    assert.equal(chat.messages.length, 4);
    assert.deepEqual(chat.response_format, { type: "json_object" });
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("parseReply keeps a known mood, falls back to idle, and trims long lines", () => {
  assert.deepEqual(parseReply({ text: " Hi  there ", mood: "surprised" }), { text: "Hi there", mood: "surprised" });
  assert.equal(parseReply({ text: "Hi", mood: "furious" }).mood, "idle");
  assert.equal(parseReply({ text: "Hi", mood: "talking" }).mood, "idle", "talking is the loop under speech, not a reaction");
  assert.ok(parseReply({ text: "word ".repeat(100) }).text.length <= 280);
  assert.throws(() => parseReply({ mood: "happy" }), /no line/);
});

test("speech bytes are named by their container, and headerless PCM becomes WAV", () => {
  assert.equal(asPlayableAudio(new Uint8Array([0x49, 0x44, 0x33, 4, 0])).ext, "mp3");
  assert.equal(asPlayableAudio(new Uint8Array([0xff, 0xfb, 0x90, 0])).ext, "mp3");
  assert.equal(asPlayableAudio(new TextEncoder().encode("RIFF....WAVE")).ext, "wav");
  const pcm = asPlayableAudio(new Uint8Array([1, 2, 3, 4, 5, 6]));
  assert.equal(pcm.ext, "wav");
  assert.equal(new TextDecoder().decode(pcm.bytes.subarray(0, 4)), "RIFF");
  assert.equal(pcm.bytes.length, 44 + 6);
});

test("speech failures are not retried and say so", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter({ failWith: (_m, p) => (p === "/api/v1/audio/speech" ? 500 : undefined) });
  try {
    await assert.rejects(speakCached(await sample(), "Hello", { dir: join(root, "x"), log: join(root, "log") }), /OpenRouter 500/);
    assert.equal(fake.calls.filter((c) => c.path === "/api/v1/audio/speech").length, 1);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("the server answers chat from this machine and refuses other sites", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  const realFetch = fake.restore;
  try {
    await setupCharacter(await sample(), { root, client: FAST, say: quiet });
    fake.restore();
    const server = createApp({ root }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as { port: number }).port;
    const base = `http://localhost:${port}`;
    const list = await (await fetch(`${base}/api/characters`)).json();
    assert.deepEqual(list, [{ slug: "mister-whistle", name: "Mister Whistle" }]);
    const view = await (await fetch(`${base}/api/characters/mister-whistle`)).json();
    assert.equal(Object.keys(view.moods).length, 5);
    const loop = await fetch(`${base}/files/mister-whistle/${view.moods.idle.loop}`, { headers: { Range: "bytes=0-3" } });
    assert.equal(loop.status, 206);
    assert.equal((await fetch(`${base}/files/mister-whistle/state.json`)).status, 404);
    assert.equal((await fetch(`${base}/files/mister-whistle/..%2F..%2Fetc%2Fpasswd`)).status, 404);
    const cross = await fetch(`${base}/api/characters/mister-whistle/chat`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}",
    });
    assert.equal(cross.status, 403);
    const form = await fetch(`${base}/api/characters/mister-whistle/chat`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
    assert.equal(form.status, 415);
    server.close();
  } finally {
    realFetch();
    await cleanup();
  }
});

test("character files are checked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "voice-file-"));
  try {
    const bad = join(dir, "bad.json");
    await writeFile(bad, JSON.stringify({ name: "X", persona: "p", look: "l", setting: "s", style: "s" }));
    await assert.rejects(loadCharacterFile(bad), /voice/);
    await writeFile(bad, JSON.stringify({ name: "X", persona: "p", look: "l", setting: "s", style: "s", voice: { voice: "v" }, moods: { angry: "x" } }));
    await assert.rejects(loadCharacterFile(bad), /unknown mood "angry"/);
    assert.equal(slugify("Mister Whistle!"), "mister-whistle");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a chat reply that is not JSON is logged as paid and not spoken", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter({ reply: () => "Sorry, I can only talk in prose." });
  try {
    const log = join(root, "runs.jsonl");
    await assert.rejects(reply(await sample(), [], "Hi", { dir: join(root, "mister-whistle"), log }), /did not reply with JSON/);
    assert.equal(fake.calls.filter((x) => x.path === "/api/v1/audio/speech").length, 0);
    const [line] = (await readFile(log, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(line.kind, "chat");
    assert.equal(line.status, "unusable reply");
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a changed look makes a new portrait; going back reuses the first", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    const a = await sample();
    const b = { ...a, look: a.look + " A tiny bowler hat." };
    const images = () => fake.calls.filter((c) => c.body?.modalities?.includes("image")).length;
    const opts = { root, client: FAST, say: quiet, takes: 1, moods: ["idle" as const] };
    const first = (await setupCharacter(a, opts)).state!.portrait;
    await setupCharacter(a, opts);
    assert.equal(images(), 1);
    const second = (await setupCharacter(b, opts)).state!.portrait;
    assert.equal(images(), 2);
    assert.notEqual(second, first);
    const back = (await setupCharacter(a, opts)).state!.portrait;
    assert.equal(images(), 2, "look A's portrait is found again, not paid for");
    assert.equal(back, first);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("a model override is part of the portrait key", async () => {
  const { root, cleanup } = await tempRoot();
  const fake = installFakeOpenRouter();
  try {
    const a = await sample();
    const images = () => fake.calls.filter((c) => c.body?.modalities?.includes("image")).map((c) => c.body.model);
    const opts = { root, client: FAST, say: quiet, takes: 1, moods: ["idle" as const] };
    await setupCharacter(a, { ...opts, call: { model: "vendor/image-a" } });
    await setupCharacter(a, { ...opts, call: { model: "vendor/image-b" } });
    await setupCharacter(a, { ...opts, call: { model: "vendor/image-b" } });
    assert.deepEqual(images(), ["vendor/image-a", "vendor/image-b"]);
  } finally {
    fake.restore();
    await cleanup();
  }
});

test("the estimate uses the portrait this run picks, and survives a missing state file", async () => {
  const { root, cleanup } = await tempRoot();
  let refuseVideos = true;
  const fake = installFakeOpenRouter({ ffmpeg: true, failWith: (m, p) => (refuseVideos && m === "POST" && p === "/api/v1/videos" ? 400 : undefined) });
  try {
    const a = await sample();
    const b = { ...a, look: a.look + " A tiny bowler hat." };
    const opts = { root, client: FAST, say: quiet, takes: 1, moods: ["idle" as const] };
    await setupCharacter(a, opts); // look A's portrait, but its take was refused (free): A still has a take to make
    refuseVideos = false;
    await setupCharacter(b, opts); // look B, with its take made
    const back = await setupCharacter(a, { ...opts, dryRun: true });
    assert.equal(back.plannedUsd, 0.015, "A's missing take is priced, not B's finished one");
    // An earlier run that stopped before writing state.json: the cached portrait is found and priced.
    await rm(join(root, slugify(a.name), "state.json"));
    const fresh = await setupCharacter(a, { ...opts, dryRun: true });
    assert.equal(fresh.plannedUsd, 0.015);
  } finally {
    fake.restore();
    await cleanup();
  }
});
