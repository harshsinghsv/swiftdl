// The landing page's live pieces: the app's window, the download cards, the click-through
// demos, the real-time race and the light/dark slider. Needs site.js (icons).
{
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, el = document) => el.querySelector(s);

  // Calls tick(seconds since the last frame) while el is on screen.
  function whileSeen(el, tick, onSeen) {
    let raf = 0, last = 0;
    const loop = (now) => { tick(Math.min(.1, (now - last) / 1000)); last = now; raf = requestAnimationFrame(loop); };
    new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      if (!e.isIntersecting) return;
      onSeen?.();
      if (!calm) { last = performance.now(); raf = requestAnimationFrame(loop); }
    }, { threshold: .2 }).observe(el);
  }

  // Plays a demo by itself with a drawn pointer, over and over, while it's on
  // screen and until take() says the visitor has the mouse.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function selfPlay(stage, script, onCalm) {
    const arrow = $(".arrow", stage), STOP = {};
    let mine = false, seen = false, run = 0;
    async function play() {
      const id = ++run;
      const wait = async (ms) => { await sleep(ms); if (id !== run || mine || !seen) throw STOP; };
      const p = {
        wait,
        home(x, y) { arrow.style.transform = `translate(${stage.offsetWidth * x}px, ${stage.offsetHeight * y}px)`; },
        hide() { arrow.style.opacity = 0; },
        async press(target) {
          const a = stage.getBoundingClientRect(), b = target.getBoundingClientRect();
          arrow.style.opacity = 1;
          arrow.style.transform = `translate(${b.left - a.left + b.width * .56}px, ${b.top - a.top + b.height * .5}px)`;
          await wait(1000);
          arrow.classList.add("press"); await sleep(130); arrow.classList.remove("press");
          await wait(0);
        },
      };
      try { for (;;) await script(p); } catch (e) { if (e !== STOP) throw e; }
    }
    new IntersectionObserver(([e]) => {
      const was = seen;
      seen = e.isIntersecting;
      if (calm) { if (seen && !mine) onCalm?.(); } else if (seen && !was && !mine) play();
    }, { threshold: .35 }).observe(stage);
    return () => { const first = !mine; mine = true; arrow.style.opacity = 0; return first; };
  }

  // ---------- The download card ----------
  const FILES = {
    ubuntu: { name: "ubuntu-26.04.1-desktop-amd64.iso", mb: 5900, speed: 28.8, took: 211, icon: "archive", color: "#f59e0b", dir: "Compressed", from: "releases.ubuntu.com" },
  };
  const size = (mb) => mb >= 1000 ? `${(mb / 1000).toFixed(2)} GB` : `${Math.round(mb)} MB`;
  const time = (s) => s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.max(1, Math.ceil(s))}s`;
  const top = (title) => `<div class="card-top"><img src="assets/logo.svg" width="38" height="38" alt=""><strong>${title}</strong>${icon("x")}</div>`;
  const box = (f, sub, extra = "", done = false) => `<div class="filebox"><div class="who"><span class="tile" style="--c:${f.color}">${icon(f.icon)}${done ? `<em>${icon("check")}</em>` : ""}</span><div><b>${f.name}</b><small>${sub}</small></div></div>${extra}</div>`;
  const strip = `<div class="strip">${"<i></i>".repeat(8)}</div>`;
  const place = (f) => `<dl class="rows"><dt>Save to</dt><dd>C:\\Users\\you\\Downloads\\${f.dir}</dd><dt>From</dt><dd>${f.from}</dd></dl>`;

  const VIEWS = {
    ask: (f) => `${top("New download")}${box(f, `${size(f.mb)} · ${f.from}`)}${place(f)}<div class="two"><button type="button" data-act="later">Download later</button><button type="button" class="go" data-act="start">Download</button></div>`,
    run: (f) => `${top("")}${box(f, "", strip)}${place(f)}<div class="two"><span class="hold">Pause</span><span>See in SwiftDL</span></div>`,
    done: (f) => `${top("Download complete")}${box(f, `C:\\Users\\you\\Downloads\\${f.dir}`, '<div class="strip whole"></div>', true)}<div class="stats"><span><small>Size</small>${size(f.mb)}</span><span><small>Time</small>${time(f.took || f.mb / f.speed)}</span><span><small>Average speed</small>${f.speed} MB/s</span></div><div class="two"><span>Show in folder</span><span class="go">Open</span></div>`,
  };

  // One card: show(view) swaps what's in it and glides to the new height,
  // set(share) moves the eight parts, each at its own pace.
  function makeCard(el, f) {
    const pace = [.86, 1.12, .95, .8, 1.2, 1.04, .9, 1.1];
    let view = "", wob = 0;
    const api = {
      f,
      show(next) {
        if (next === view) return;
        const from = view && el.offsetHeight;
        view = next;
        el.innerHTML = `<div class="card-in">${VIEWS[next](f)}</div>`;
        if (from && !calm) el.animate([{ height: `${from}px` }, { height: `${el.offsetHeight}px` }], { duration: 420, easing: "cubic-bezier(.2,.9,.25,1)" });
        if (from && !calm) el.firstChild.animate([{ opacity: .3, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "cubic-bezier(.2,.9,.25,1)" });
      },
      set(share, off = false) {
        wob += .02;
        el.classList.toggle("off", off);
        $(".hold", el).textContent = off ? "Resume" : "Pause";
        $("strong", el).textContent = off ? "Paused" : `${(f.speed + Math.sin(wob) * .5 + Math.sin(wob * 2.7) * .3).toFixed(1)} MB/s`;
        $("small", el).textContent = off ? `Paused at ${size(share * f.mb)} of ${size(f.mb)}` : `${size(share * f.mb)} of ${size(f.mb)} · ${time((1 - share) * f.mb / f.speed)} left`;
        el.querySelectorAll(".strip i").forEach((i, k) => i.style.setProperty("--p", Math.min(1, share ** (1 / pace[k])).toFixed(4)));
      },
    };
    return api;
  }

  // The hero's card: downloads, finishes, starts again.
  {
    const el = $("#hero-card"), card = makeCard(el, FILES.ubuntu);
    let share = .34, rest = 0;
    card.show("run"); card.set(share);
    whileSeen(el, (dt) => {
      if (rest > 0) { rest -= dt; if (rest <= 0) { share = 0; card.show("run"); } else return; }
      share += dt / 34;
      if (share >= 1) { card.show("done"); rest = 5; } else card.set(share);
    });
  }

  // The window behind it: the app's list, drawn like the app draws it.
  {
    const el = $("#app-demo"), ring = '<svg class="ring" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16.75"/><circle cx="18" cy="18" r="16.75" pathLength="100"/></svg>';
    const KIND = { video: "#8b5cf6", music: "#ec4899", app: "#3b82f6", archive: "#f59e0b", doc: "#10b981" };
    const rows = [
      { name: "ubuntu-26.04.1-desktop-amd64.iso", mb: 5900, speed: 28.8, share: .34, kind: "archive" },
      { name: "Big_Buck_Bunny_4K_60fps.mp4", mb: 812, speed: 11.9, share: .48, kind: "video" },
      { name: "blender-5.2-windows-x64.msi", mb: 412, speed: 13.1, share: .6, kind: "app" },
    ];
    const tile = (kind, in_ = ring, cls = "") => `<span class="tile ${cls}" style="--c:${KIND[kind]}">${icon(kind)}${in_}</span>`;
    const row = (r, i) => `<div class="item${i ? "" : " open"}"><div class="who">${tile(r.kind)}<div><b>${r.name}</b><small></small></div><span><b></b><small></small></span>${icon("pause")}</div>${i ? "" : `<dl><dt>Saved to</dt><dd>C:\\Users\\you\\Downloads\\Compressed</dd><dt>Address</dt><dd>https://releases.ubuntu.com/26.04/${r.name}</dd><dt>Connections</dt><dd>8<em>Fastest</em><span>31.2 MB/s</span></dd></dl><svg class="graph" viewBox="0 0 130 30" preserveAspectRatio="none"><path fill="#2a93ff" fill-opacity=".14"/><path stroke="#2a93ff" stroke-width="1.6"/></svg><div class="acts"><span>Pause</span><span>Show in folder</span><span>More</span><span>Remove</span></div>`}</div>`;
    const tab = (name, n, kind) => `<span ${kind ? `class="kind" style="--c:${KIND[kind]}"` : ""}>${kind ? icon(kind) : ""}${name}<i>${n}</i></span>`;
    const done = (name, mb, when, kind) => `<div class="item"><div class="who">${tile(kind, "", "done")}<div><b>${name}</b></div><span><small>${mb} MB &nbsp; ${when}</small></span>${icon("folder")}</div></div>`;
    el.innerHTML = `<div class="win-top"><img src="assets/logo.svg" width="34" height="34" alt=""><div><strong>SwiftDL</strong><small id="app-total"></small></div><span class="find">${icon("search")}Search<kbd>Ctrl K</kbd></span><span>${icon("pause")}Pause all</span><span class="add">${icon("plus")}New download</span><span class="ctl">${icon("min")}${icon("max")}${icon("x")}</span></div>
      <div class="tabs">${tab("All", 7)}${tab("In progress", 4)}${tab("Completed", 3)}${tab("Video", 1, "video")}${tab("Music", 1, "music")}${tab("Programs", 2, "app")}${tab("Compressed", 2, "archive")}${tab("Documents", 1, "doc")}</div>
      <h4>Downloading<i>3</i></h4>${rows.map(row).join("")}
      <h4>Paused<i>1</i></h4><div class="item"><div class="who">${tile("music", ring, "hold")}<div><b>lofi-sessions-vol3.flac</b><small class="off">Paused at 105 MB of 286 MB</small></div><span><b>286 MB</b></span>${icon("play")}</div></div>
      <h4>Completed<i>3</i></h4>${done("Annual-Report-2026.pdf", "14.2", "39m ago", "doc")}${done("wallpaper-pack-aurora.zip", "88.0", "Yesterday", "archive")}${done("VSCodeUserSetup-x64.exe", "98.0", "Yesterday", "app")}`;
    $(".hold .ring", el).style.setProperty("--p", 37);
    rows.forEach((r, i) => { r.el = el.querySelectorAll(".item")[i]; });
    const [area, line] = el.querySelectorAll(".graph path"), past = Array.from({ length: 44 }, (_, i) => 20 + Math.sin(i * .7) * 1.6 + Math.sin(i * 1.9) * 1.2);
    let wob = 0, due = 0;
    const draw = () => {
      let sum = 0;
      for (const r of rows) {
        const now = r.speed + Math.sin(wob * 1.3 + r.mb) * .5 + Math.sin(wob * 3.1 + r.mb) * .3, [, was, at, left] = r.el.querySelectorAll(".who b, .who small");
        sum += now;
        was.textContent = `${Math.floor(r.share * 100)}% · ${size(r.share * r.mb)} of ${size(r.mb)}`;
        at.textContent = `${now.toFixed(1)} MB/s`;
        left.textContent = `${time((1 - r.share) * r.mb / r.speed)} left`;
        $(".ring", r.el).style.setProperty("--p", (r.share * 100).toFixed(1));
      }
      $("#app-total").textContent = `3 downloading at ${sum.toFixed(1)} MB/s`;
      const d = past.map((v, i) => `${i ? "L" : "M"}${(i * 130 / 43).toFixed(1)} ${(30 - v).toFixed(1)}`).join("");
      line.setAttribute("d", d); area.setAttribute("d", `${d}L130 30L0 30Z`);
    };
    draw();
    whileSeen(el, (dt) => {
      wob += dt; due += dt;
      for (const r of rows) { r.share += dt * r.speed / r.mb; if (r.share >= .985) r.share = .04; }
      if (due < .25) return;
      due = 0;
      past.shift(); past.push(20 + Math.sin(wob * 2.1) * 1.6 + Math.sin(wob * 5.3) * 1.3);
      draw();
    });
  }

  // Resume: the visitor cuts the Wi-Fi. Shows itself once, then waits.
  {
    const el = $("#resume-card"), sw = $("#wifi"), card = makeCard(el, FILES.ubuntu);
    let share = .33, on = true, touched = false, shown = false;
    const flip = (v) => { on = v; sw.setAttribute("aria-checked", v); card.set(share, !on); };
    card.show("run"); card.set(share);
    sw.addEventListener("click", () => { touched = true; flip(!on); });
    whileSeen(el, (dt) => {
      if (!on) return;
      share += dt / 60;
      if (share >= .97) share = .05;
      card.set(share);
    }, () => {
      if (shown || calm) return;
      shown = true;
      setTimeout(() => { if (!touched) flip(false); }, 1800);
      setTimeout(() => { if (!touched) flip(true); }, 4600);
    });
  }

  // ---------- Browser demo ----------
  {
    const stage = $("#browser-demo"), pop = $(".pop", stage), el = $(".card", pop), hit = $("#album-dl");
    const card = makeCard(el, FILES.ubuntu);
    let share = 0, state = "idle";
    const go = (next) => {
      state = next;
      pop.classList.toggle("on", next !== "idle");
      if (next === "idle") return;
      if (next === "run") share = 0;
      card.show(next);
      if (next === "run") card.set(share);
    };
    card.show("ask");
    const take = selfPlay(stage, async (p) => {
      go("idle"); p.home(.72, .82);
      await p.wait(900); await p.press(hit);
      go("ask"); await p.wait(1300); await p.press($('[data-act="start"]', el));
      go("run"); await p.wait(500); p.hide();
      while (state !== "done") await p.wait(100);
      await p.wait(3600);
    }, () => go("ask"));
    hit.addEventListener("click", () => { take(); go("ask"); $('[data-act="start"]', el).focus({ preventScroll: true }); });
    el.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act) take();
      if (act === "start") { go("run"); if (calm) go("done"); }
      if (act === "later" || e.target.closest(".card-top svg")) go("idle");
    });
    whileSeen(stage, (dt) => {
      if (state !== "run") return;
      share += dt / 5;
      if (share >= 1) go("done"); else card.set(share);
    });
  }

  // ---------- The race ----------
  // The project's own benchmark (README), replayed in real time.
  {
    const box = $("#race"), slow = $(".file.slow", box), fast = $(".file.fast", box);
    const MIB = 64, ONE = 32, RUNS = { 8: { t: 4, v: "15.9" }, 16: { t: 2.6, v: "25.1" } };
    let n = 8, t = 0, segs = [], started = false;
    const cell = (a, b) => { const s = document.createElement("span"); s.innerHTML = "<i></i>"; size2(s, a, b); return s; };
    const size2 = (s, a, b) => { s.style.left = `calc(${a * 100}% + ${a ? 2 : 0}px)`; s.style.width = `calc(${(b - a) * 100}% - ${(a ? 2 : 0) + (b < 1 ? 2 : 0)}px)`; };
    const one = cell(0, 1);
    slow.append(one);

    // Hands out `share` of the file to the busy connections. One that runs
    // out takes half of the biggest part left, like the engine.
    function feed(share) {
      for (let guard = 0; share > 1e-7 && guard < 200; guard++) {
        const busy = segs.filter((s) => s.b - s.pos > 1e-9);
        if (!busy.length) break;
        const sum = busy.reduce((k, s) => k + s.rate, 0);
        let gave = 0;
        for (const s of busy) { const d = Math.min(s.b - s.pos, share * s.rate / sum); s.pos += d; gave += d; }
        share -= gave;
        if (busy.length < n) {
          const big = busy.reduce((x, s) => s.b - s.pos > x.b - x.pos ? s : x);
          if (big.b - big.pos > .03) {
            const mid = big.pos + (big.b - big.pos) / 2;
            const s = { a: mid, b: big.b, pos: mid, rate: .8 + Math.random() * .4 };
            big.b = mid; s.el = cell(s.a, s.b); fast.append(s.el); segs.push(s); size2(big.el, big.a, big.b);
          }
        }
      }
    }
    // The file as a field of blocks along the bottom of the panel: each block is
    // a piece of it, lit as the connection that owns it gets there.
    const field = $("#blocks"), ink = field.getContext("2d");
    const GAP = 16, DOT = 9, hash = (x, y) => { const k = Math.sin(x * 127.1 + y * 311.7) * 43758.5; return k - Math.floor(k); };
    function paint() {
      const r = Math.min(2, devicePixelRatio || 1), w = field.clientWidth, h = field.clientHeight;
      if (field.width !== Math.round(w * r)) { field.width = Math.round(w * r); field.height = Math.round(h * r); }
      ink.setTransform(r, 0, 0, r, 0, 0);
      ink.clearRect(0, 0, w, h);
      const cols = Math.ceil(w / GAP), lines = Math.floor(h / GAP), over = t >= RUNS[n].t;
      for (let x = 0; x < cols; x++) {
        for (let y = 0; y < lines; y++) {
          const up = y / lines, rnd = hash(x, y);
          if (rnd < up * 1.15 - .12) continue;
          const at = Math.min(.9999, (x + hash(y, x) * .9) / cols), s = segs.find((g) => at >= g.a && at < g.b);
          const got = s && at <= s.pos, edge = got && !over && s.pos - at < .018;
          ink.fillStyle = edge ? "#9ad0ff" : got ? (over ? "#4cba87" : "#2a93ff") : "#fff";
          ink.globalAlpha = (1 - up * .8) * (edge ? 1 : got ? .25 + .6 * hash(x + 9, y) : .05 + .06 * rnd);
          ink.beginPath(); ink.roundRect(x * GAP + 4, h - (y + 1) * GAP + 2, DOT, DOT, 2); ink.fill();
        }
      }
    }
    addEventListener("resize", () => paint());
    function draw() {
      if (t <= RUNS[n].t + .2 || calm) paint();
      const { t: end, v } = RUNS[n], done = t >= end;
      const a = Math.min(1, t / ONE);
      one.firstChild.style.setProperty("--p", a.toFixed(4));
      segs.forEach((s) => s.el.firstChild.style.setProperty("--p", ((s.pos - s.a) / (s.b - s.a)).toFixed(4)));
      box.classList.toggle("done", done);
      $("#slow-t").textContent = Math.min(ONE, t).toFixed(1);
      $("#fast-t").textContent = Math.min(end, t).toFixed(1);
      $("#slow-s").textContent = a >= 1 ? "Finished, at 2.0 MiB/s" : `${Math.round(a * MIB)} of ${MIB} MiB at 2.0 MiB/s`;
      $("#fast-s").textContent = done ? `Finished, at ${v} MiB/s` : `${Math.round(Math.min(1, t / end) * MIB)} of ${MIB} MiB at ${v} MiB/s`;
    }
    function reset() {
      t = 0; fast.replaceChildren(); box.classList.remove("done");
      segs = Array.from({ length: n }, (_, i) => { const s = { a: i / n, b: (i + 1) / n, pos: i / n, rate: .8 + Math.random() * .4 }; s.el = cell(s.a, s.b); fast.append(s.el); return s; });
      if (calm) { feed(1); t = ONE; }
      draw();
    }
    box.querySelectorAll(".pick button").forEach((b) => b.addEventListener("click", () => {
      n = +b.dataset.n;
      box.querySelectorAll(".pick button").forEach((x) => x.setAttribute("aria-pressed", x === b));
      $("#fast-n").textContent = n; reset(); started = true;
    }));
    $("#again").addEventListener("click", () => { reset(); started = true; });
    reset();
    new IntersectionObserver(([e]) => { if (e.isIntersecting) started = true; }, { threshold: .6 }).observe($(".lanes", box));
    whileSeen(box, (dt) => {
      if (!started || t >= ONE) return;
      const end = RUNS[n].t, was = Math.min(1, t / end);
      t += dt;
      const now = Math.min(1, t / end);
      if (now > was) feed(now >= 1 ? 2 : now - was);
      draw();
    });
  }

  // ---------- Video ----------
  // "Download video" opens the card, pick a quality, download it.
  {
    const box = $(".cinema"), player = $(".player"), chip = $("#film-chip"), el = $(".card", box), ask = $("#film-ask"), busy = $("#film-run"), go = $("#film-go");
    $(".wave", player).innerHTML = Array.from({ length: 33 }, (_, i) => `<i style="--h:${(12 + 34 * Math.abs(Math.sin(i * .9) * Math.cos(i * .37))).toFixed(0)};--d:${(-i * .23).toFixed(2)}s"></i>`).join("");
    const radios = [...document.querySelectorAll(".quals input")], choice = () => radios.find((r) => r.checked);
    const pick = (r) => {
      const d = r.dataset;
      r.checked = true;
      $("#film-size").textContent = d.size;
      $("#film-badge").textContent = d.badge;
      player.classList.toggle("sound", d.badge === "Audio");
    };
    let card, share = 0, state = "idle", at = 24;
    const show = (next) => {
      state = next;
      const open = next !== "idle", run = next === "run" || next === "done";
      box.classList.toggle("open", open);
      chip.setAttribute("aria-expanded", open);
      if (!open) return;
      const from = el.offsetHeight, swap = ask.hidden !== run;
      ask.hidden = run; busy.hidden = !run;
      if (next === "run") {
        const d = choice().dataset, sound = d.badge === "Audio";
        share = 0;
        card = makeCard(busy, { name: `Big Buck Bunny.${sound ? "m4a" : "mp4"}`, mb: +d.mb, speed: 28.8, icon: sound ? "music" : "video", color: sound ? "#ec4899" : "#8b5cf6", dir: sound ? "Music" : "Video", from: "youtube.com" });
        card.show("run"); card.set(0);
      }
      if (next === "done") card.show("done");
      if (swap && !calm) el.animate([{ height: `${from}px` }, { height: `${el.offsetHeight}px` }], { duration: 420, easing: "cubic-bezier(.2,.9,.25,1)" });
    };
    const take = selfPlay(box, async (p) => {
      show("idle"); pick(radios[2]); p.home(.42, .7);
      await p.wait(1100); await p.press(chip);
      show("ask"); await p.wait(900); await p.press(radios[1].parentElement);
      pick(radios[1]); await p.wait(700); await p.press(go);
      show("run"); await p.wait(500); p.hide();
      while (state !== "done") await p.wait(100);
      await p.wait(3200);
    });
    const close = () => { take(); show("idle"); chip.focus({ preventScroll: true }); };
    chip.addEventListener("click", () => { const first = take(); if (state === "ask" && !first) return close(); show("ask"); choice().focus({ preventScroll: true }); });
    radios.forEach((r) => r.addEventListener("change", () => { take(); pick(r); }));
    go.addEventListener("click", () => { take(); show("run"); if (calm) show("done"); });
    el.addEventListener("click", (e) => { if (e.target.closest(".card-top svg")) close(); });
    box.addEventListener("keydown", (e) => { if (e.key === "Escape" && state !== "idle") close(); });
    whileSeen(player, (dt) => {
      at = at >= 100 ? 0 : at + dt / 6.34;
      $(".controls > i").style.setProperty("--at", at.toFixed(2));
      const s = Math.floor(at * 6.34);
      $("#film-at").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} / 10:34`;
      if (state !== "run") return;
      share += dt / 4;
      if (share >= 1) show("done"); else card.set(share);
    });
  }

  // ---------- Folders ----------
  {
    const box = $(".sorter"), drop = $(".drop", box), bins = [...box.querySelectorAll(".bin")];
    const QUEUE = [["Annual-Report-2026.pdf", 4], ["Big_Buck_Bunny_4K.mp4", 0], ["wallpaper-pack-aurora.zip", 3], ["lofi-sessions-vol3.flac", 1], ["blender-5.2-windows-x64.msi", 2]];
    let k = 0, since = 0, flying = false;
    const load = () => {
      const tile = $(".tile", bins[QUEUE[k][1]]).cloneNode(true);
      tile.style.width = tile.style.height = "36px";
      drop.replaceChildren(tile, QUEUE[k][0]);
    };
    async function send() {
      flying = true;
      const bin = bins[QUEUE[k][1]], a = drop.getBoundingClientRect(), b = $(".tile", bin).getBoundingClientRect();
      const dx = b.left + b.width / 2 - a.left - a.width / 2, dy = b.top + b.height / 2 - a.top - a.height / 2;
      await drop.animate([
        { transform: "translateX(-50%)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), ${dy * .55}px) scale(.8)`, opacity: 1, offset: .65 },
        { transform: `translate(calc(-50% + ${dx}px), ${dy}px) scale(.2)`, opacity: 0 },
      ], { duration: 950, easing: "cubic-bezier(.6,0,.2,1)", fill: "forwards" }).finished;
      bin.classList.add("hit");
      const n = $("[data-n]", bin); n.textContent = +n.textContent + 1;
      setTimeout(() => bin.classList.remove("hit"), 700);
      k = (k + 1) % QUEUE.length; load();
      drop.getAnimations().forEach((x) => x.cancel());
      await drop.animate([{ transform: "translate(-50%, -18px)", opacity: 0 }, { transform: "translateX(-50%)", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.9,.25,1)" }).finished;
      since = 0; flying = false;
    }
    load();
    whileSeen(box, (dt) => { if (!flying && (since += dt) > 1.1) send(); });
  }

  // ---------- Light and dark ----------
  const cmp = $(".compare");
  $("input", cmp).addEventListener("input", (e) => cmp.style.setProperty("--x", `${e.target.value}%`));
}
