// MOVIE MAX cloud broadcaster: small status page + keeps start-broadcast.sh running forever.
const http = require("http");
const fs = require("fs");
const { spawn, execFileSync } = require("child_process");

const port = Number(process.env.PORT || 3000);
const outputUrl = "https://moviemaxtv.luofilm.site/output";
const watchUrl = "https://watch.hostherb.com/movie-max-d8cd/index.m3u8";
const playerUrl = "https://watch.hostherb.com/player/movie-max-d8cd/";

let child = null, startedAt = null, restarts = 0, lastExit = null, failsInARow = 0;
let lastSending = Date.now(), hostherb = { seq: null, changedAt: Date.now(), checkedAt: null, ok: null };
const say = (m) => console.log(`${new Date().toISOString()} [keeper] ${m}`);

// Stops the broadcaster AND everything it started (browser, screen, sound, FFmpeg),
// so a restart always begins from a clean machine.
function killAll() {
  if (child && child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
  for (const pat of ["ffmpeg .*x11grab", "chrome-profile", "/app/watchdog.js", "start-broadcast.sh"]) {
    try { execFileSync("pkill", ["-9", "-f", pat], { stdio: "ignore" }); } catch {}
  }
  for (const name of ["pulseaudio", "Xvfb"]) {
    try { execFileSync("pkill", ["-9", "-x", name], { stdio: "ignore" }); } catch {}
  }
}

function start() {
  killAll();
  startedAt = new Date().toISOString();
  lastSending = Date.now();
  hostherb.changedAt = Date.now();
  try { fs.writeFileSync("/tmp/broadcast-status", "starting"); } catch {}
  // detached = own process group, so killAll can stop every child at once.
  const c = spawn("/app/start-broadcast.sh", [], { env: process.env, stdio: ["ignore", "inherit", "inherit"], detached: true });
  child = c;
  c.on("exit", (code, signal) => {
    if (child !== c) return;
    lastExit = { code, signal, at: new Date().toISOString() };
    console.error("Broadcaster stopped", lastExit, "- starting again in 5 s");
    killAll();
    child = null; restarts++;
    setTimeout(start, 5000);
  });
}

function restart(reason) {
  say(`Restarting everything: ${reason}`);
  failsInARow++;
  // Several restarts in a row did not help: quit, and Railway starts a brand-new container.
  if (failsInARow >= 4) { say("Still not sending after 4 restarts - asking Railway for a fresh container"); killAll(); process.exit(1); }
  const c = child; child = null; killAll();
  lastExit = { code: null, signal: reason, at: new Date().toISOString() };
  restarts++;
  if (c) c.removeAllListeners("exit");
  setTimeout(start, 5000);
}

// Checks HostHerb itself: are new video pieces arriving on the watch link?
async function checkHostHerb() {
  try {
    const master = await (await fetch(watchUrl, { signal: AbortSignal.timeout(10000), cache: "no-store" })).text();
    const line = master.split(/\r?\n/).find((l) => l && !l.startsWith("#"));
    let seq = null;
    if (line) {
      const variant = new URL(line.trim(), watchUrl).toString();
      const r = await fetch(variant, { signal: AbortSignal.timeout(10000), cache: "no-store" });
      if (r.ok) { const m = (await r.text()).match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/); if (m) seq = m[1]; }
    } else {
      const m = master.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/); if (m) seq = m[1];
    }
    hostherb.checkedAt = new Date().toISOString();
    hostherb.ok = seq !== null;
    if (seq !== null && seq !== hostherb.seq) { hostherb.seq = seq; hostherb.changedAt = Date.now(); }
  } catch { hostherb.checkedAt = new Date().toISOString(); hostherb.ok = false; }
}

// Every 30 s: make sure it is really on air, otherwise start everything again.
setInterval(async () => {
  if (!child) return;
  const st = status();
  if (st === "sending") lastSending = Date.now();
  if (Date.now() - lastSending > 4 * 60e3) return restart(`not sending for 4 minutes (status: ${st})`);
  await checkHostHerb();
  if (child && st === "sending" && Date.now() - hostherb.changedAt > 4 * 60e3) {
    return restart("HostHerb has received no new video for 4 minutes");
  }
  if (st === "sending" && Date.now() - hostherb.changedAt < 60e3) failsInARow = 0; // healthy again
}, 30000);

const status = () => { try { return fs.readFileSync("/tmp/broadcast-status", "utf8").trim(); } catch { return "starting"; } };
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  if (url === "/health") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ ok: true, broadcaster: child ? status() : "restarting", outputUrl, watchUrl, startedAt, restarts, lastExit, hostherb: { lastSequence: hostherb.seq, lastNewVideo: new Date(hostherb.changedAt).toISOString(), checkedAt: hostherb.checkedAt, ok: hostherb.ok } }));
  }
  if (url === "/live/index.m3u8") { res.writeHead(302, { location: watchUrl }); return res.end(); }
  if (url !== "/") { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="15"><title>MOVIE MAX Cloud Broadcaster</title>
<style>body{font:16px Arial;max-width:760px;margin:40px auto;padding:0 18px;background:#101820;color:#f4f6f8}code{word-break:break-all;color:#8ed0ff}.card{background:#1c2a35;padding:20px;border-radius:12px;margin:16px 0}a{color:#8ed0ff}</style></head>
<body><h1>MOVIE MAX Cloud Broadcaster</h1>
<div class="card"><b>Status:</b> ${esc(child ? status() : "restarting")}<br><b>Capturing:</b> <code>${esc(outputUrl)}</code><br><b>Sending to:</b> HostHerb (RTMPS)</div>
<div class="card"><b>Watch link:</b><br><code>${esc(watchUrl)}</code><br><br><b>Player page:</b><br><a href="${esc(playerUrl)}">${esc(playerUrl)}</a></div>
<p><a href="/health">Health status</a></p></body></html>`);
}).listen(port, "0.0.0.0", () => { console.log(`Status page on port ${port}`); start(); });

process.on("SIGTERM", () => { killAll(); setTimeout(() => process.exit(0), 500); });
process.on("uncaughtException", (e) => { console.error("Unexpected error (keeps running):", e); });
process.on("unhandledRejection", (e) => { console.error("Unexpected error (keeps running):", e); });
