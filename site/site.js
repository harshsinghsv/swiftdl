// Shared by every page: release data from GitHub, OS detection, icons, and
// the header. The landing page's demos are in landing.js.

const REPO = "harshsinghsv/swiftdl";
const GITHUB = `https://github.com/${REPO}`;

// Used when the GitHub API can't be reached (offline, rate limited), so the
// download buttons still point at real files.
const FALLBACK = [{
  tag_name: "v0.10.0",
  name: "SwiftDL v0.10.0",
  published_at: "2027-01-02T10:44:37Z",
  html_url: `${GITHUB}/releases/tag/v0.10.0`,
  body: "",
  assets: [
    ["SwiftDL_0.10.0_x64-setup.exe", 6740977], ["SwiftDL_0.10.0_x64_en-US.msi", 9392128],
    ["SwiftDL_0.10.0_arm64_installer.exe", 6090531], ["SwiftDL_0.10.0_arm64_en-US.msi", 8970240],
    ["SwiftDL_0.10.0_universal.dmg", 17118395], ["SwiftDL_universal.app.tar.gz", 16973616],
    ["SwiftDL_0.10.0_amd64.AppImage", 90302968], ["SwiftDL_0.10.0_amd64.deb", 10832752],
    ["SwiftDL-0.10.0-1.x86_64.rpm", 10841581], ["swiftdl-extension.zip", 64612],
  ].map(([name, size]) => ({ name, size, browser_download_url: `${GITHUB}/releases/download/v0.10.0/${name}` })),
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

// Phones and tablets can't run SwiftDL, so they aren't offered an installer.
const isMobile = () => navigator.userAgentData?.mobile || /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);

const OS_NAMES = { windows: "Windows", macos: "macOS", linux: "Linux" };

// What each release file is, in the order it should be offered.
const KINDS = [
  { test: /-setup\.exe$/i, os: "windows", label: "Installer", ext: ".exe", note: "Recommended. Installs for your user, no admin rights needed.", primary: true },
  { test: /arm64_installer\.exe$/i, os: "windows", label: "For ARM (experimental)", ext: ".exe", note: "Windows on ARM.", last: true },
  { test: /arm64.*\.msi$/i, os: "windows", label: "MSI for ARM", ext: ".msi", note: "Windows on ARM, for managed installs.", last: true },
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
  return k ? { ...k, order: KINDS.indexOf(k), asset } : null;
}

const filesFor = (release, os) => release.assets.map(classify).filter((f) => f && f.os === os).sort((a, b) => !!a.last - !!b.last || a.order - b.order);

function fmtSize(n) {
  if (!n) return "";
  const u = ["B", "KB", "MB", "GB"]; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
const fmtDate = (s) => new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
const version = (r) => r.tag_name.replace(/^v/, "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The app's own icons (app/ui/src/util.ts), plus a few for the site.
const ICONS = {
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5a13 13 0 0 1 0 17M12 3.5a13 13 0 0 0 0 17"/>',
  chevDown: '<path d="m6 9.5 6 6 6-6"/>',
  chevRight: '<path d="m9.5 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  min: '<path d="M6 12h12"/>',
  max: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  folder: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H9l2 2h7.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  check: '<path d="m5.5 12.5 4 4 9-9"/>',
  gauge: '<path d="m12 14 3.5-3.5"/><path d="M4 18a8.5 8.5 0 1 1 16 0"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  video: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>',
  music: '<path d="M9 17.5V6.3l10-1.8v11"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  app: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9h17"/><path d="M6.6 6.8h.01M9 6.8h.01" stroke-width="2.2"/>',
  archive: '<path d="M12 3.3 20 7.4v9.2l-8 4.1-8-4.1V7.4z"/><path d="m4 7.4 8 4.1 8-4.1M12 11.5v9.2M8 5.3l8 4.1"/>',
  doc: '<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
  star: '<path fill="currentColor" stroke="none" d="m12 3.2 2.7 5.5 6 .9-4.4 4.2 1.1 6L12 17l-5.4 2.8 1.1-6L3.3 9.6l6-.9z"/>',
  tray: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 15.5h18M15.5 17.5h.01M18 17.5h.01"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  magnet: '<path d="M5 4.5h4v8a3 3 0 0 0 6 0v-8h4v8a7 7 0 0 1-14 0zM5 8.5h4M15 8.5h4"/>',
  wifi: '<path d="M3.5 9.5a12.5 12.5 0 0 1 17 0M6.5 13a8 8 0 0 1 11 0M9.5 16.3a3.8 3.8 0 0 1 5 0M12 19.3h.01"/>',
};
const icon = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// Fills every [data-version] with the latest version, and every
// [data-download] button with the right installer for this visitor.
async function hydrateLatest() {
  const [latest] = await getReleases();
  const os = detectOS();
  document.querySelectorAll("[data-version]").forEach((el) => { el.textContent = `v${version(latest)}`; });
  if (isMobile()) {
    // The buttons keep linking to download.html.
    document.querySelectorAll("[data-os]").forEach((el) => el.parentElement.replaceChildren("See downloads"));
    return latest;
  }
  const main = filesFor(latest, os).find((f) => f.primary);
  document.querySelectorAll("[data-download]").forEach((el) => {
    if (main) el.href = main.asset.browser_download_url;
    el.querySelector("[data-os]")?.replaceChildren(OS_NAMES[os]);
    const meta = el.parentElement.querySelector("[data-download-meta]");
    if (meta && main) meta.textContent = `v${version(latest)} · ${main.ext} · ${fmtSize(main.asset.size)}`;
  });
  return latest;
}

// The three systems side by side: the recommended file as the button, the
// other formats listed above it. The visitor's own system is picked out.
const PLATFORM_SUB = { windows: "Windows 10 and 11", macos: "Apple silicon and Intel", linux: "64-bit, most distributions" };
function renderPlatforms(el, release) {
  const here = isMobile() ? "" : detectOS();
  el.innerHTML = ["windows", "macos", "linux"].map((os) => {
    const files = filesFor(release, os);
    const main = files.find((f) => f.primary) || files[0];
    const rest = files.filter((f) => f !== main);
    return `<div class="platform ${os === here ? "here" : ""}">
      <span class="logo os-${os}"></span>
      <h3>${OS_NAMES[os]}</h3>
      <p>${PLATFORM_SUB[os]}</p>
      <div class="alts">${rest.map((f) => `<a href="${esc(f.asset.browser_download_url)}"><span>${f.label}</span><small>${f.ext}<i> · ${fmtSize(f.asset.size)}</i></small></a>`).join("")}</div>
      ${main ? `<a class="btn ${os === here ? "primary" : ""}" href="${esc(main.asset.browser_download_url)}">Download ${main.ext}<small>${fmtSize(main.asset.size)}</small></a>` : `<a class="btn" href="${esc(release.html_url)}">See files on GitHub</a>`}
    </div>`;
  }).join("");
}

// GitHub stars, wherever a page has a [data-stars] slot.
// The pages carry a recent count, since GitHub only answers 60 times an hour per
// network. This brings it up to date when it can.
async function showStars() {
  const slots = document.querySelectorAll("[data-stars]"), KEY = "swiftdl-stars";
  if (!slots.length) return;
  try {
    let n = +sessionStorage.getItem(KEY);
    if (!n) {
      const r = await fetch(`https://api.github.com/repos/${REPO}`);
      n = (await r.json()).stargazers_count;
      if (n) sessionStorage.setItem(KEY, n);
    }
    if (n) slots.forEach((el) => { el.querySelector("[data-stars-n]").textContent = n.toLocaleString("en"); });
  } catch {}
}

function initChrome() {
  // Set here, not with the download links, so that no page can miss it and it
  // doesn't wait for GitHub to answer.
  document.querySelectorAll("[data-os-logo]").forEach((el) => isMobile() ? el.remove() : el.classList.add(`os-${detectOS()}`));
  const header = document.querySelector(".site-header");
  if (header) {
    const onScroll = () => header.classList.toggle("scrolled", scrollY > 8);
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    const menu = header.querySelector("details");
    menu?.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
    addEventListener("click", (e) => { if (menu && !menu.contains(e.target)) menu.open = false; });
    addEventListener("keydown", (e) => { if (menu && e.key === "Escape") menu.open = false; });
  }
  // Only what starts below the first screen eases in, so nothing already on
  // screen blinks.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.remove("wait"); io.unobserve(e.target); }
  }, { rootMargin: "0px 0px -8% 0px" });
  document.querySelectorAll(".reveal").forEach((el) => {
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.classList.add("wait");
    io.observe(el);
  });
  document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  document.querySelectorAll("[data-year]").forEach((el) => { el.textContent = new Date().getFullYear(); });
}

document.addEventListener("DOMContentLoaded", () => { initChrome(); showStars(); });
