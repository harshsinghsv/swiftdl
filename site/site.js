// Shared by every page: release data from GitHub, OS detection, and the
// small interactions (the split demo, the resume card, the light/dark view).

const REPO = "harshsinghsv/swiftdl";
const GITHUB = `https://github.com/${REPO}`;

// Used when the GitHub API can't be reached (offline, rate limited), so the
// download buttons still point at real files.
const FALLBACK = [{
  tag_name: "v0.6.8",
  name: "SwiftDL v0.6.8",
  published_at: "2026-12-25T09:09:30Z",
  html_url: `${GITHUB}/releases/tag/v0.6.8`,
  body: "",
  assets: [
    ["SwiftDL_0.6.8_x64-setup.exe", 6207974],
    ["SwiftDL_0.6.8_x64_en-US.msi", 8704000],
    ["SwiftDL_0.6.8_arm64_installer.exe", 5601809],
    ["SwiftDL_0.6.8_arm64_en-US.msi", 8323072],
    ["SwiftDL_0.6.8_universal.dmg", 15863553],
    ["SwiftDL_universal.app.tar.gz", 15718783],
    ["SwiftDL_0.6.8_amd64.AppImage", 89176568],
    ["SwiftDL_0.6.8_amd64.deb", 9620326],
    ["SwiftDL-0.6.8-1.x86_64.rpm", 9627993],
    ["swiftdl-extension.zip", 38581],
  ].map(([name, size]) => ({ name, size, browser_download_url: `${GITHUB}/releases/download/v0.6.8/${name}` })),
}];

async function getReleases() {
  const KEY = "swiftdl-releases";
  try {
    const cached = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.data;
  } catch {}
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=50`, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(r.status);
    const data = (await r.json()).filter((x) => !x.draft && !x.prerelease);
    if (!data.length) throw new Error("no releases");
    try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), data })); } catch {}
    return data;
  } catch {
    return FALLBACK;
  }
}

function detectOS() {
  const p = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent).toLowerCase();
  if (p.includes("win")) return "windows";
  if (p.includes("mac") || /iphone|ipad/.test(p)) return "macos";
  if (p.includes("linux") || p.includes("x11") || p.includes("cros")) return "linux";
  return "windows";
}

const OS_NAMES = { windows: "Windows", macos: "macOS", linux: "Linux" };

// What each release file is, in the order it should be offered.
const KINDS = [
  { test: /-setup\.exe$/i, os: "windows", label: "Installer", ext: ".exe", note: "Recommended. Installs for your user, no admin rights needed.", primary: true },
  { test: /arm64_installer\.exe$/i, os: "windows", label: "For ARM (experimental)", ext: ".exe", note: "Windows on ARM." },
  { test: /arm64.*\.msi$/i, os: "windows", label: "MSI for ARM", ext: ".msi", note: "Windows on ARM, for managed installs." },
  { test: /\.msi$/i, os: "windows", label: "MSI package", ext: ".msi", note: "For managed installs and IT deployment." },
  { test: /\.dmg$/i, os: "macos", label: "Disk image", ext: ".dmg", note: "Recommended. Universal: Apple silicon and Intel.", primary: true },
  { test: /\.app\.tar\.gz$/i, os: "macos", label: "App archive", ext: ".app.tar.gz", note: "The app bundle on its own, for scripted installs." },
  { test: /\.AppImage$/i, os: "linux", label: "AppImage", ext: ".AppImage", note: "Recommended. Runs on most distributions without installing.", primary: true },
  { test: /\.deb$/i, os: "linux", label: "Debian package", ext: ".deb", note: "Ubuntu, Debian, Mint, Pop!_OS." },
  { test: /\.rpm$/i, os: "linux", label: "RPM package", ext: ".rpm", note: "Fedora, RHEL, openSUSE." },
  { test: /extension\.zip$/i, os: "extension", label: "Browser extension", ext: ".zip", note: "Already included with the app. Only needed without it." },
];

function classify(asset) {
  const k = KINDS.find((k) => k.test.test(asset.name));
  return k ? { ...k, order: KINDS.indexOf(k) + (/ARM/.test(k.label) ? 100 : 0), asset } : null;
}

const filesFor = (release, os) => release.assets.map(classify).filter((f) => f && f.os === os).sort((a, b) => a.order - b.order);

function fmtSize(n) {
  if (!n) return "";
  const u = ["B", "KB", "MB", "GB"]; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
const fmtDate = (s) => new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
const version = (r) => r.tag_name.replace(/^v/, "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const ICONS = {
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>',
  windows: '<path d="M4 5.5 11 4.5v7H4zM13 4.2 20 3v8.5h-7zM4 12.5h7v7l-7-1zM13 12.5h7V21l-7-1z"/>',
  macos: '<path d="M15.5 3.5c-.9.1-2 .7-2.6 1.5-.6.7-1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3.6-.8 1-1.8.9-2.9zM18.7 16.6c-.5 1.1-.7 1.6-1.4 2.6-.9 1.4-2.2 3.1-3.8 3.1-1.4 0-1.8-.9-3.7-.9s-2.4.9-3.8.9c-1.6 0-2.8-1.6-3.7-3-2.5-3.9-2.8-8.5-1.2-10.9 1.1-1.7 2.9-2.7 4.6-2.7 1.7 0 2.8.9 4.2.9 1.4 0 2.2-.9 4.2-.9 1.5 0 3.1.8 4.2 2.2-3.7 2-3.1 7.3.4 8.7z"/>',
  linux: '<path d="M12 3c-2 0-3.2 1.7-3.2 4 0 1.4.4 2.3-.4 3.7C7.3 12.6 5.5 15 6 17.5c.3 1.5 1.5 2.5 3 2.5h6c1.5 0 2.7-1 3-2.5.5-2.5-1.3-4.9-2.4-6.8-.8-1.4-.4-2.3-.4-3.7 0-2.3-1.2-4-3.2-4z"/><path d="M10.5 7.5h.01M13.5 7.5h.01"/>',
  github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  star: '<path fill="currentColor" stroke="none" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  puzzle: '<path d="M9 4h3.5a1.5 1.5 0 0 1 3 0H19v3.5a1.5 1.5 0 0 1 0 3V14h-3.5a1.5 1.5 0 0 0-3 0H9v-3.5a1.5 1.5 0 0 0 0-3z"/><path d="M9 14v6H4v-6"/>',
};
const icon = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const isPhone = () => navigator.userAgentData?.mobile || /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);

// Fills in the latest version, and points [data-download] at the right
// installer. Phones can't run SwiftDL, so there it stays a link to #download.
async function hydrateLatest() {
  const [latest] = await getReleases();
  const os = detectOS();
  document.querySelectorAll("[data-version]").forEach((el) => { el.textContent = `v${version(latest)}`; });
  document.querySelectorAll("[data-released]").forEach((el) => { el.textContent = `Released ${fmtDate(latest.published_at)}`; });
  if (isPhone()) { document.getElementById("phone")?.removeAttribute("hidden"); return latest; }
  const main = filesFor(latest, os).find((f) => f.primary);
  if (main) document.querySelectorAll("[data-download]").forEach((el) => {
    el.href = main.asset.browser_download_url;
    el.querySelector("[data-download-label]")?.replaceChildren(`Download for ${OS_NAMES[os]}`);
  });
  return latest;
}

// Three platforms: the recommended file as the button, up to `max` other
// formats listed under it.
const PLATFORM_SUB = { windows: "Windows 10 and 11", macos: "Apple silicon and Intel", linux: "64-bit, most distributions" };
function renderPlatforms(el, release, max = 9) {
  const here = isPhone() ? "" : detectOS();
  el.innerHTML = ["windows", "macos", "linux"].map((os) => {
    const files = filesFor(release, os);
    const main = files.find((f) => f.primary) || files[0];
    const rest = files.filter((f) => f !== main && !(max < 9 && f.label === "MSI for ARM")).slice(0, max);
    return `<div>
      <div class="sys"><span class="logo os-${os}"></span><h3>${OS_NAMES[os]}</h3><p>${PLATFORM_SUB[os]}</p></div>
      ${main ? `<a class="get ${os === here ? "mine" : ""}" href="${esc(main.asset.browser_download_url)}">${icon("download", "ic")}Download ${main.ext}<small>${fmtSize(main.asset.size)}</small></a>` : `<a class="get" href="${esc(release.html_url)}">See files on GitHub</a>`}
      ${rest.map((f) => `<a class="alt" href="${esc(f.asset.browser_download_url)}">${f.label}<span>${f.ext} · ${fmtSize(f.asset.size)}</span></a>`).join("")}
    </div>`;
  }).join("");
}

// GitHub stars in the header, once there are enough to be worth showing.
async function showStars() {
  const el = document.querySelector("[data-stars]");
  if (!el) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}`);
    const n = (await r.json()).stargazers_count;
    if (n >= 10) { el.textContent = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n; el.hidden = false; }
  } catch {}
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The split demo: a 192 MB file from a server that gives each connection
// 2 MB/s at most, in real time. A connection that finishes takes half of the
// biggest part left, like the engine.
function runDemo() {
  const $ = (id) => document.getElementById(id);
  const desk = $("desk");
  if (!desk) return;
  const SIZE = 192, STEP = 100;
  let n = 8, segs = [], state = "idle", timer, last = 0, shown = "";
  const rate = () => 1.55 + Math.random() * .45;
  const reset = () => { segs = Array.from({ length: n }, (_, i) => ({ start: SIZE * i / n, pos: SIZE * i / n, end: SIZE * (i + 1) / n, rate: rate() })); };
  const LABEL = { idle: "Ready", run: "Downloading", paused: "Paused. Progress saved.", offline: "No connection. Progress saved.", done: "Download complete" };
  const ACT = { idle: "Start download", run: "Pause", paused: "Resume", offline: "Reconnect", done: "Download again" };

  const draw = () => {
    const done = segs.reduce((a, s) => a + s.pos - s.start, 0);
    const active = segs.filter((s) => s.pos < s.end);
    const speed = active.reduce((a, s) => a + s.rate, 0);
    const pct = state === "done" ? 100 : Math.min(99, Math.floor(done / SIZE * 100));
    $("d-bar").style.width = `${done / SIZE * 100}%`;
    $("d-pct").textContent = `${pct}%`;
    $("d-title").textContent = state === "done" ? "Download complete" : `${pct}% · field-recordings.zip`;
    $("d-done").textContent = `${Math.round(done)} MB of ${SIZE} MB`;
    $("d-meta").textContent = state === "run" ? `${speed.toFixed(1)} MB/s · ${Math.max(1, Math.ceil((SIZE - done) / speed))}s left · ${active.length} connection${active.length === 1 ? "" : "s"}`
      : state === "done" ? "Written straight into the file. Nothing to join." : state === "idle" ? `Up to ${n} connection${n === 1 ? "" : "s"}` : `${Math.round(SIZE - done)} MB left`;
    $("d-parts").textContent = `${segs.length} part${segs.length === 1 ? "" : "s"}`;
    $("d-lanes").innerHTML = [...segs].sort((a, b) => a.start - b.start).map((s) =>
      `<i class="${s.pos >= s.end ? "done" : ""}" style="left:${s.start / SIZE * 100}%;width:calc(${(s.end - s.start) / SIZE * 100}% - 2px);--f:${(s.pos - s.start) / (s.end - s.start) * 100}%"></i>`).join("");
    if (shown !== state) {
      shown = state;
      desk.dataset.state = state;
      $("d-state").textContent = LABEL[state];
      $("d-act").textContent = ACT[state];
      $("wifi").textContent = state === "offline" ? "Reconnect" : "Cut the Wi-Fi";
      $("wifi").disabled = state !== "run" && state !== "offline";
    }
  };
  const tick = () => {
    const now = performance.now(), dt = Math.min(.5, (now - last) / 1000);
    last = now;
    for (const s of segs) if (s.pos < s.end) s.pos = Math.min(s.end, s.pos + s.rate * dt);
    let busy = segs.filter((s) => s.pos < s.end);
    while (n > 1 && busy.length && busy.length < n) {
      const big = busy.reduce((a, b) => (b.end - b.pos > a.end - a.pos ? b : a));
      if (big.end - big.pos < 1) break;
      const mid = (big.pos + big.end) / 2;
      segs.push({ start: mid, pos: mid, end: big.end, rate: rate() });
      big.end = mid;
      busy = segs.filter((s) => s.pos < s.end);
    }
    if (!busy.length) go("done"); else draw();
  };
  const go = (next) => {
    clearInterval(timer);
    state = next;
    if (state === "run") { last = performance.now(); timer = setInterval(tick, STEP); }
    draw();
  };

  $("d-act").onclick = () => { if (state === "done") reset(); go(state === "run" ? "paused" : "run"); };
  $("wifi").onclick = () => go(state === "offline" ? "run" : "offline");
  document.querySelectorAll("[data-n]").forEach((b) => b.onclick = () => {
    n = Number(b.dataset.n);
    document.querySelectorAll("[data-n]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    reset();
    go("run");
  });
  reset();
  draw();
  if (!reduced()) new IntersectionObserver(([e], io) => { if (e.isIntersecting) { io.disconnect(); if (state === "idle") go("run"); } }, { threshold: .4 }).observe(desk);
}

// The paused download on the lighthouse scene.
function runResume() {
  const box = document.getElementById("nap");
  if (!box) return;
  const SIZE = 6.1, bar = box.querySelector(".bar i"), text = document.getElementById("nap-text"), act = document.getElementById("nap-act");
  let at = 1.94, timer;
  act.onclick = () => {
    const run = box.dataset.state === "paused";
    clearInterval(timer);
    box.dataset.state = run ? "run" : "paused";
    act.textContent = run ? "Pause" : "Resume";
    text.textContent = `${run ? "Carrying on from" : "Paused at"} ${at.toFixed(2)} GB of ${SIZE.toFixed(2)} GB`;
    if (run) timer = setInterval(() => { at = at > 6 ? 1.94 : at + .0032; bar.style.width = `${at / SIZE * 100}%`; }, 100);
  };
}

// Light and dark screenshots of the app, by day and by night.
function runLook() {
  const view = document.getElementById("view");
  document.querySelectorAll("button[data-look]").forEach((b) => b.onclick = () => {
    view.dataset.look = b.dataset.look;
    document.getElementById("view-img").src = `assets/app-${b.dataset.look}.webp`;
    document.querySelectorAll("button[data-look]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  document.querySelectorAll("[data-year]").forEach((el) => { el.textContent = new Date().getFullYear(); });
  showStars();
});
