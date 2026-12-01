/**
 * The chat page: a small node:http server with no framework.
 *
 *   npm run dev          talks to OpenRouter (needs OPENROUTER_API_KEY and a character set up)
 *   npm run dev:mock     no key, no spend: a fake OpenRouter and a placeholder character
 *
 * API
 *   GET  /api/config                        mode, prices
 *   GET  /api/characters                    characters that are set up
 *   GET  /api/characters/:slug              moods, takes, the loop to play for each
 *   POST /api/characters/:slug/chat         { history, text } -> { text, mood, audio, costUsd }
 *   POST /api/characters/:slug/star         { mood, take }
 *   GET  /files/:slug/...                   portrait, loops and speech (with Range for video)
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { MOOD_IDS, characterDir, readState, type MoodId } from "./character.ts";
import { PRICES } from "./openrouter.ts";
import { reply, type Turn } from "./reply.ts";
import { listCharacters, starTake, viewOf } from "./setup.ts";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "public");
const MAX_BODY = 64 * 1024;

export interface ServerOptions {
  root: string;
  mock?: boolean;
}

class BadRequest extends Error {}

export function createApp(opts: ServerOptions) {
  const root = resolve(opts.root);
  const log = join(root, "runs.jsonl");

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";

    // Replies cost money, so only this machine's own page may call the API. The Host check stops
    // DNS rebinding; a POST from another site, or without a JSON content type, is refused.
    if (!isLocalHost(req.headers.host)) return json(res, 403, { error: "Open the app at http://localhost." });
    if (method === "POST") {
      const origin = req.headers.origin;
      if (origin && originHost(origin) !== req.headers.host) return json(res, 403, { error: "Requests from other sites are refused." });
      if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "Send JSON." });
    }

    if (method === "GET" && (path === "/" || path === "/index.html")) return sendFile(res, join(PUBLIC, "index.html"));
    if (method === "GET" && /^\/(app\.js|styles\.css)$/.test(path)) return sendFile(res, join(PUBLIC, path.slice(1)));
    if (method === "GET" && path === "/api/config") {
      return json(res, 200, { mock: Boolean(opts.mock), prices: PRICES, moods: MOOD_IDS });
    }
    if (method === "GET" && path === "/api/characters") return json(res, 200, await listCharacters(root));

    const m = path.match(/^\/api\/characters\/([a-z0-9-]{1,40})(\/chat|\/star)?$/);
    if (m) {
      const slug = m[1]!;
      if (method === "GET" && !m[2]) {
        const view = await viewOf(root, slug);
        return view ? json(res, 200, view) : json(res, 404, { error: `No character "${slug}". Run npm run setup first.` });
      }
      if (method === "POST" && m[2] === "/chat") {
        const state = await readState(characterDir(root, slug));
        if (!state) return json(res, 404, { error: `No character "${slug}".` });
        const body = await readJson(req);
        const history: Turn[] = Array.isArray(body.history)
          ? body.history.filter((t: any) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
          : [];
        const r = await reply(state.source, history, String(body.text ?? ""), { dir: characterDir(root, slug), log });
        // Mock replies come from the fake OpenRouter: nothing is billed, so show no estimate either.
        const cost = opts.mock ? { costUsd: 0, estimated: false } : {};
        return json(res, 200, { ...r, ...cost, audio: `/files/${slug}/speech/${r.audio}` });
      }
      if (method === "POST" && m[2] === "/star") {
        const body = await readJson(req);
        await starTake(root, slug, body.mood as MoodId, Number(body.take));
        return json(res, 200, await viewOf(root, slug));
      }
    }

    const f = path.match(/^\/files\/([a-z0-9-]{1,40})\/(.+)$/);
    if (method === "GET" && f) {
      const base = characterDir(root, f[1]!);
      const file = normalize(join(base, decodeURIComponent(f[2]!)));
      if (!file.startsWith(base + sep) || file.endsWith("state.json")) return json(res, 404, { error: "Not found." });
      return sendFile(res, file, req.headers.range);
    }
    return json(res, 404, { error: "Not found." });
  }

  return createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err instanceof BadRequest ? 400 : typeof err?.status === "number" && err.status >= 400 ? 502 : 500;
      json(res, status, { error: err instanceof Error ? err.message : String(err) });
    });
  });
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

function isLocalHost(host: string | undefined): boolean {
  return !!host && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new BadRequest("The message is too long.");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("The request body is not valid JSON.");
  }
}

function json(res: ServerResponse, status: number, data: unknown) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function sendFile(res: ServerResponse, file: string, range?: string) {
  if (!existsSync(file)) return json(res, 404, { error: "Not found." });
  const { size } = await stat(file);
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && size > 0) {
    // Safari will not play media without byte ranges.
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (!m[1]) start = Math.max(0, start);
    if (start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { "Content-Type": type, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes" });
    return createReadStream(file, { start, end }).pipe(res);
  }
  if (type.startsWith("text/")) {
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    return res.end(await readFile(file));
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
  createReadStream(file).pipe(res);
}
