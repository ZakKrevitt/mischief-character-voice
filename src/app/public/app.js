// The chat page. One character at a time; the first one set up, or ?c=<slug>.
//
// Playback is a small state machine:
//   idle      the idle loop plays
//   waiting   the reply is on its way: the thinking loop plays
//   talking   the reply's audio plays over the talking loop
//   reacting  the reply's mood loop plays for REACT_MS, then back to idle
// Each mood has its own <video> stacked in the stage; switching moods only swaps which one shows.

const REACT_MS = 1400;
const $ = (id) => document.getElementById(id);

let character = null;
let history = [];
let total = 0;
let playback = "idle";
let reactTimer = 0;
const audio = new Audio();

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

function fileUrl(rel) {
  return `/files/${character.slug}/${rel}`;
}

function buildStage() {
  const stage = $("stage");
  stage.replaceChildren();
  // The still sits under the loops and shows until a loop can play (or if none was made).
  const still = document.createElement("img");
  still.id = "still";
  still.src = fileUrl(character.portrait);
  still.alt = `${character.name}, still`;
  stage.append(still);
  for (const [mood, m] of Object.entries(character.moods)) {
    if (!m.loop) continue;
    const v = document.createElement("video");
    v.dataset.mood = mood;
    v.src = fileUrl(m.loop);
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = "auto";
    v.setAttribute("aria-hidden", "true");
    stage.append(v);
  }
}

/** Shows a mood's loop, falling back to idle, then to the still. */
function show(mood) {
  const stage = $("stage");
  const target = stage.querySelector(`video[data-mood="${mood}"]`) || stage.querySelector('video[data-mood="idle"]');
  for (const el of stage.querySelectorAll("video, img")) {
    const on = el === (target || $("still"));
    el.classList.toggle("on", on);
    if (el.tagName === "VIDEO") on ? el.play().catch(() => {}) : el.pause();
  }
}

function setPlayback(next, mood) {
  playback = next;
  clearTimeout(reactTimer);
  const labels = { idle: "Idle", waiting: "Thinking", talking: "Talking", reacting: `Reacting: ${mood}` };
  $("now").textContent = labels[next];
  if (next === "idle") show("idle");
  if (next === "waiting") show("thinking");
  if (next === "talking") show("talking");
  if (next === "reacting") {
    show(mood);
    reactTimer = setTimeout(() => setPlayback("idle"), mood === "idle" ? 0 : REACT_MS);
  }
}

function speakReply(r) {
  audio.src = r.audio;
  audio.onended = () => setPlayback("reacting", r.mood);
  audio.onerror = () => setPlayback("reacting", r.mood);
  setPlayback("talking");
  audio.play().catch(() => setPlayback("reacting", r.mood));
}

function addTurn(role, text, r) {
  const li = document.createElement("li");
  li.className = `turn ${role}`;
  const p = document.createElement("p");
  p.textContent = text;
  li.append(p);
  if (r) {
    const meta = document.createElement("div");
    meta.className = "meta";
    const cost = r.cached ? "speech from cache" : `$${r.costUsd.toFixed(4)}${r.estimated ? " est." : ""}`;
    meta.append(`${r.mood}, ${cost}, ${(r.wallTimeMs / 1000).toFixed(1)} s · `);
    const replay = document.createElement("button");
    replay.type = "button";
    replay.className = "replay";
    replay.textContent = "Play again";
    replay.addEventListener("click", () => speakReply(r));
    meta.append(replay);
    li.append(meta);
  }
  $("log").append(li);
  li.scrollIntoView({ block: "end", behavior: "smooth" });
}

function renderTakes() {
  const wrap = $("moods");
  wrap.replaceChildren();
  for (const [mood, m] of Object.entries(character.moods)) {
    const box = document.createElement("div");
    box.className = "mood";
    const h = document.createElement("h3");
    h.textContent = mood[0].toUpperCase() + mood.slice(1);
    box.append(h);
    const row = document.createElement("div");
    row.className = "row";
    if (!m.takes.length) {
      const p = document.createElement("p");
      p.className = "none";
      p.textContent = "Not made yet";
      row.append(p);
    }
    for (const t of m.takes) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "take";
      b.setAttribute("aria-pressed", String(t.take === m.starred));
      b.setAttribute("aria-label", `${mood} take ${t.take}${t.take === m.starred ? ", in use" : ""}`);
      b.title = t.prompt;
      const v = document.createElement("video");
      v.src = fileUrl(t.loop);
      v.muted = true;
      v.loop = true;
      v.autoplay = true;
      v.playsInline = true;
      const label = document.createElement("span");
      label.textContent = `Take ${t.take}`;
      b.append(v, label);
      b.addEventListener("click", async () => {
        try {
          character = await api(`/api/characters/${character.slug}/star`, { mood, take: t.take });
          buildStage();
          renderTakes();
          setPlayback(playback === "talking" ? "talking" : "idle");
        } catch (err) {
          showError(err.message);
        }
      });
      row.append(b);
    }
    box.append(row);
    wrap.append(box);
  }
}

function showError(msg) {
  $("error").textContent = msg;
  $("error").hidden = !msg;
}

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!text) return;
  showError("");
  $("send").disabled = true;
  $("send").textContent = "Sending";
  addTurn("user", text);
  $("text").value = "";
  audio.pause();
  setPlayback("waiting");
  try {
    const r = await api(`/api/characters/${character.slug}/chat`, { history, text });
    history.push({ role: "user", content: text }, { role: "assistant", content: r.text });
    total += r.costUsd;
    $("total").textContent = `$${total.toFixed(3)} this session`;
    addTurn("assistant", r.text, r);
    speakReply(r);
  } catch (err) {
    showError(`${err.message} Nothing was retried.`);
    setPlayback("idle");
  } finally {
    $("send").disabled = false;
    $("send").textContent = "Send";
    $("text").focus();
  }
});

$("text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});

async function start() {
  const [config, list] = await Promise.all([api("/api/config"), api("/api/characters")]);
  $("mode").hidden = !config.mock;
  const wanted = new URLSearchParams(location.search).get("c");
  const pick = list.find((c) => c.slug === wanted) || list[0];
  if (!pick) {
    $("empty").hidden = false;
    return;
  }
  character = await api(`/api/characters/${pick.slug}`);
  document.title = `${character.name}, character voice`;
  $("name").textContent = character.name;
  $("app").hidden = false;
  buildStage();
  renderTakes();
  setPlayback("idle");
}

start().catch((err) => {
  $("empty").hidden = false;
  $("empty").querySelector("p").textContent = err.message;
});
