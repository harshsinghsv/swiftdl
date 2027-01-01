// The periodic update reminder card: a small card in the bottom-right
// corner, with the release notes, for when the main window is hidden in
// the tray and its banner cannot be seen. It never takes keyboard focus
// when it appears (Rust builds it focused(false)).

import "./language";
import "./focus";
import "./styles.css";
import "./download.css";
import "./update.css";
import { invoke, listen, currentWindow, $ } from "./api";
import type { UpdateInfo } from "./api";
import { icon, esc } from "./util";
import { t, tm } from "./i18n";
import { TIME, calm } from "./motion";

const root = $("root"), view = $("view");

// ---------- the card's size ----------
// Copied from the download cards: the card sits in its transparent window
// and its height glides. Rust grows the update card upwards from the
// bottom-right corner, so its bottom edge stays put.
const MARGIN = 32;
let shown = 0, shrinkWait: (() => void) | null = null;
// The height the screen has room for, as fit_window last said. The page's own
// screen.availHeight leaves out Windows' text size.
let room = Infinity;
async function fit() {
  const screenHeight = screen?.availHeight > 0 ? screen.availHeight : 812;
  const max = Math.max(208, Math.min(748, Math.min(screenHeight, room) - 2 * MARGIN));
  view.style.maxHeight = `${max}px`;
  const height = view.offsetHeight;
  if (!height || height === shown) return;
  const first = !shown, grows = height > shown;
  shown = height;
  shrinkWait?.();
  shrinkWait = null;
  const resize = () => invoke("fit_window", { height: height + MARGIN, ratio: devicePixelRatio }).then((r) => { room = r; if (height > Math.max(208, room - 2 * MARGIN)) setTimeout(fit); }).catch(() => { shown = 0; setTimeout(fit, 400); });
  if (first || grows) await resize();
  if (shown && shown !== height) return;
  root.style.height = `${height}px`;
  if (first) requestAnimationFrame(() => root.classList.add("ready"));
  else if (!grows) {
    const shrink = calm() ? resize : () => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clean();
        if (shrinkWait === clean) shrinkWait = null;
        resize();
      };
      const onEnd = (e: TransitionEvent) => {
        if (e.target === root && e.propertyName === "height") finish();
      };
      const timer = window.setTimeout(finish, TIME * 2);
      const clean = () => {
        root.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
      };
      root.addEventListener("transitionend", onEnd);
      shrinkWait = clean;
    };
    shrink();
  }
}
new ResizeObserver(fit).observe(view);
window.addEventListener("load", () => [100, 400, 1200].forEach((t) => setTimeout(fit, t)));
// Another interface size, or a screen with another scale: the same card takes
// another number of screen pixels, so its window has to be sized again.
let ratio = devicePixelRatio;
const rescale = () => { room = Infinity; shown = 0; void fit(); };
window.addEventListener("resize", () => { if (devicePixelRatio !== ratio) { ratio = devicePixelRatio; rescale(); } });
let uiScale = 0;

const setTitle = (s: string) => { if (document.title === s) return; document.title = s; currentWindow()?.setTitle(s); };
const closeWindow = () => (currentWindow() ? currentWindow()!.close() : window.close());

let appVersion = "";
let update: UpdateInfo | null = null;

// ---------- the install's phase ----------
type Phase =
  | { kind: "idle" }
  | { kind: "downloading"; downloaded: number; total: number | null }
  | { kind: "verifying" }
  | { kind: "starting" }
  | { kind: "error"; message: string };
let phase: Phase = { kind: "idle" };
const busy = () => phase.kind !== "idle" && phase.kind !== "error";

// ---------- release notes, as text ----------
// A small markdown subset, built with createElement and textContent only:
// nothing in the notes ever becomes markup. Only http(s) links are links;
// anything else stays plain text.
function inlineInto(parent: HTMLElement, text: string) {
  const link = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0, m: RegExpExecArray | null;
  const chunk = (s: string) => {
    // **bold** and `code`, nested no further than that.
    let rest = s;
    for (;;) {
      const bold = rest.indexOf("**");
      const code = rest.indexOf("`");
      if (bold < 0 && code < 0) { if (rest) parent.append(rest); return; }
      const at = bold >= 0 && (code < 0 || bold < code) ? bold : code;
      if (at > 0) parent.append(rest.slice(0, at));
      if (at === bold) {
        const end = rest.indexOf("**", at + 2);
        if (end < 0) { parent.append(rest.slice(at)); return; }
        const b = document.createElement("b");
        b.textContent = rest.slice(at + 2, end);
        parent.append(b);
        rest = rest.slice(end + 2);
      } else {
        const end = rest.indexOf("`", at + 1);
        if (end < 0) { parent.append(rest.slice(at)); return; }
        const c = document.createElement("code");
        c.textContent = rest.slice(at + 1, end);
        parent.append(c);
        rest = rest.slice(end + 1);
      }
    }
  };
  while ((m = link.exec(text))) {
    if (m.index > last) chunk(text.slice(last, m.index));
    const a = document.createElement("a");
    const url = m[2];
    a.href = url;
    a.textContent = m[1];
    a.addEventListener("click", (e) => { e.preventDefault(); invoke("open_url", { url }).catch(() => {}); });
    parent.append(a);
    last = m.index + m[0].length;
  }
  if (last < text.length) chunk(text.slice(last));
}

function renderNotesInto(box: HTMLElement, notes: string) {
  box.replaceChildren();
  const label = document.createElement("h3");
  label.className = "upd-notes-title";
  label.textContent = t("What's new");
  box.append(label);
  let list: HTMLUListElement | null = null;
  const flush = () => { list = null; };
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const h = document.createElement("h3");
      inlineInto(h, heading[2]);
      box.append(h);
      continue;
    }
    if (line.startsWith("- ")) {
      if (!list) { list = document.createElement("ul"); box.append(list); }
      const li = document.createElement("li");
      inlineInto(li, line.slice(2));
      list.append(li);
      continue;
    }
    flush();
    const p = document.createElement("p");
    inlineInto(p, line);
    box.append(p);
  }
}

// ---------- the card ----------
const top = (title: string) => `<div class="card-top" data-tauri-drag-region>
  <img src="logo.svg" alt="" width="36" height="36" data-tauri-drag-region><strong class="num" id="w-title" data-tauri-drag-region>${esc(title)}</strong>
  <button type="button" class="act" id="w-close" title="${t("Close (Esc)")}" aria-label="${t("Close")}">${icon("x")}</button></div>`;
const swap = (html: string) => { view.innerHTML = html; };

function phaseLabel(): string {
  return phase.kind === "downloading" ? t("Downloading the update…")
    : phase.kind === "verifying" ? t("Checking the download…")
    : t("Installing the update. SwiftDL will restart.");
}

function fmtMb(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderProgress(p: { downloaded: number; total: number | null }) {
  if (phase.kind !== "downloading") return;
  phase.downloaded = p.downloaded;
  if (p.total != null) phase.total = p.total;
  const fill = view.querySelector<HTMLElement>(".upd-fill");
  const host = view.querySelector<HTMLElement>(".upd-progress");
  const percentEl = view.querySelector(".up-percent");
  if (!host) return;
  const total = phase.total;
  host.hidden = total == null || total === 0;
  if (total != null && total > 0) {
    const percent = Math.min(100, Math.max(0, (p.downloaded / total) * 100));
    if (fill) fill.style.width = `${percent}%`;
    host.setAttribute("aria-valuenow", String(Math.round(percent)));
    const of = t("{done} of {total}", { done: fmtMb(p.downloaded), total: fmtMb(total) });
    host.setAttribute("aria-valuetext", of);
    if (percentEl) percentEl.textContent = ` ${Math.round(percent)}%, ${of}`;
  } else if (percentEl) {
    percentEl.textContent = ` ${fmtMb(p.downloaded)}`;
  }
}

function render() {
  if (!update) return;
  const u = update;
  const hero = `<div class="filebox upd-hero"><span class="tile">${icon("download")}</span><span class="fbody">
    <b class="upd-title">${t("SwiftDL {version} is available", { version: esc(u.version) })}</b>
    <small>${t("You have version {version}.", { version: esc(appVersion) })}</small></span></div>`;
  const links = `<div class="upd-links"><button type="button" class="link-btn" id="u-full">${t("View full release notes")}</button><button type="button" class="link-btn" id="u-skip">${t("Skip this version")}</button></div>`;

  if (busy()) {
    swap(`${top(t("Update available"))}${hero}
      <p class="upd-status" aria-live="polite"><span id="u-phase">${esc(phaseLabel())}</span><span class="up-percent"></span></p>
      <div class="upd-progress" role="progressbar" aria-label="${t("Downloading the update…")}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <i class="upd-fill"></i></div>
      <div class="two"><button type="button" class="btn" id="u-later" disabled>${t("Later")}</button><button type="button" class="btn primary" id="u-install" disabled>${u.canInstall ? t("Install and restart") : t("Get it")}</button></div>`);
    if (phase.kind === "downloading") renderProgress(phase);
    return;
  }

  if (phase.kind === "error") {
    swap(`${top(t("Update available"))}${hero}
      <p id="u-err" role="alert">${esc(tm(phase.message))}</p>
      <div id="u-notes" class="upd-notes"></div>
      ${links}
      <div class="two"><button type="button" class="btn" id="u-later">${t("Later")}</button><button type="button" class="btn primary" id="u-install">${t("Retry")}</button></div>`);
    renderNotesInto($("u-notes"), u.notes);
    $("u-notes").hidden = !u.notes.trim();
    return;
  }

  swap(`${top(t("Update available"))}${hero}
    <div id="u-notes" class="upd-notes"></div>
    ${links}
    <div class="two"><button type="button" class="btn" id="u-later">${t("Later")}</button><button type="button" class="btn primary" id="u-install">${u.canInstall ? t("Install and restart") : t("Get it")}</button></div>`);
  renderNotesInto($("u-notes"), u.notes);
  $("u-notes").hidden = !u.notes.trim();
}

// ---------- choices ----------
async function later() {
  if (busy() || !update) return;
  try { await invoke("snooze_update_version", { version: update.version }); } catch {}
  closeWindow();
}
async function skip() {
  if (busy() || !update) return;
  try { await invoke("set_skipped_update_version", { version: update.version }); } catch {}
  closeWindow();
}
async function install() {
  if (busy() || !update) return;
  const u = update;
  // Without an in-place install the backend only opens the release page;
  // open it here so the card never claims to be downloading.
  if (!u.canInstall) {
    invoke("open_url", { url: u.page }).catch(() => {});
    return;
  }
  phase = { kind: "downloading", downloaded: 0, total: u.size || null };
  render();
  try {
    await invoke("install_update", { version: u.version });
    phase = { kind: "idle" };
    render();
  } catch (err) {
    phase = { kind: "error", message: String(err) };
    render();
    // The release may have moved since the card was shown; if it has, the
    // card switches to the new release, otherwise the error stands.
    try {
      const fresh = await invoke("check_update");
      if (!fresh) { closeWindow(); return; }
      if (fresh.version !== u.version) {
        update = fresh;
        phase = { kind: "idle" };
        render();
      }
    } catch {}
  }
}
view.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  if (el.closest("#w-close")) { void later(); return; }
  if (el.closest("#u-later")) { void later(); return; }
  if (el.closest("#u-skip")) { void skip(); return; }
  if (el.closest("#u-install")) { void install(); return; }
  if (el.closest("#u-full")) { if (update && !busy()) invoke("open_url", { url: update.page }).catch(() => {}); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); void later(); }
});
document.addEventListener("contextmenu", (e) => { e.preventDefault(); });

// ---------- theme ----------
invoke("get_state").then((s) => {
  appVersion = s.version;
  window.setTheme(s.settings.theme);
  if (update) render();
}).catch(() => {});
listen("settings", (e) => {
  window.setTheme(e.payload.theme);
  // Not every system tells the page about it, so look once it has taken effect.
  if (uiScale !== e.payload.uiScale) { uiScale = e.payload.uiScale; setTimeout(rescale, 200); }
}).catch(() => {});

// ---------- events ----------
listen("update", async (e) => {
  const fresh = e.payload;
  if (!fresh) { if (!busy()) closeWindow(); return; }
  if (busy()) return;
  if (phase.kind === "error" && fresh.version !== update?.version) phase = { kind: "idle" };
  update = fresh;
  render();
}).catch(() => {});
listen("update-progress", (e) => {
  const { phase: kind, downloaded, total } = e.payload;
  if (phase.kind !== "downloading" && phase.kind !== "verifying") return;
  if (kind === "downloading") renderProgress({ downloaded, total });
  else if (kind === "verifying" || kind === "starting") {
    if (phase.kind !== kind) { phase = { kind }; render(); }
  }
}).catch(() => {});
listen("update-skipped", (e) => {
  if (!busy() && update && e.payload === update.version) closeWindow();
}).catch(() => {});

// ---------- boot ----------
setTitle(t("Update available"));
(async () => {
  try { update = await invoke("get_update"); } catch { update = null; }
  if (!update) {
    try { update = await invoke("check_update"); } catch { update = null; }
  }
  if (!update) { closeWindow(); return; }
  render();
})();
