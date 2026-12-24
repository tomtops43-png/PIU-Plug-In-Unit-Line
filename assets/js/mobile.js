/* ==========================================================
   PIU Line Web — phone layer (Android + iOS)
   - splash screen while the app starts
   - top loading bar + "กำลังโหลด" pill for every Apps Script call
   - bottom tab bar + "เมนู" sheet (phones only, <= 820 px)
   - pull down to refresh, tap ripple, light haptics (Android)
   - install hint (Android prompt / iOS "Add to Home Screen")
   Loaded BEFORE api.js so the fetch counter sees every request.
   ========================================================== */
(function () {
  "use strict";
  const PHONE = window.matchMedia("(max-width: 820px)");
  const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  document.documentElement.classList.toggle("is-ios", isIOS);
  document.documentElement.classList.toggle("is-standalone", standalone);
  const buzz = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) { /* iOS has no vibrate */ } };

  // ---------------- network activity (top bar + pill) ----------------
  let pending = 0, slowTimer = 0, doneTimer = 0;
  function netUi() {
    const bar = document.getElementById("netBar"), pill = document.getElementById("netWait");
    if (!bar) return;
    if (pending > 0) {
      clearTimeout(doneTimer);
      bar.classList.remove("done"); bar.classList.add("run");
      if (!slowTimer) slowTimer = setTimeout(() => { if (pending > 0 && pill) pill.classList.add("show"); }, 900);
    } else {
      clearTimeout(slowTimer); slowTimer = 0;
      if (pill) pill.classList.remove("show");
      if (bar.classList.contains("run")) { bar.classList.add("done"); doneTimer = setTimeout(() => bar.classList.remove("run", "done"), 450); }
    }
  }
  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    let cross = false;
    try { cross = new URL(url, location.href).origin !== location.origin; } catch (e) { /* ignore */ }
    if (!cross) return realFetch(input, init); // own files (service worker, fonts) are not "loading data"
    pending++; netUi();
    return realFetch(input, init).finally(() => { pending = Math.max(0, pending - 1); netUi(); });
  };

  // ---------------- splash ----------------
  const t0 = Date.now();
  const again = sessionStorage.getItem("piu.splashSeen") === "1";
  function hideSplash() {
    const sp = document.getElementById("splash");
    if (!sp || sp.classList.contains("out")) return;
    const wait = Math.max(0, (again ? 350 : 1300) - (Date.now() - t0));
    setTimeout(() => {
      sp.classList.add("out");
      sessionStorage.setItem("piu.splashSeen", "1");
      setTimeout(() => sp.remove(), 650);
    }, wait);
  }
  document.addEventListener("piu:ready", hideSplash);
  setTimeout(hideSplash, 4000); // never block the line if the network is slow

  // ---------------- bottom tab bar + menu sheet ----------------
  const PRIMARY = ["pack", "line", "plan", "andon"];
  // new main menu: add its button to a .nav-group in #mainNav (index.html) and a short label here
  const SHORT = { pack: "สแกนแพ็ค", line: "ไลน์ผลิต", daily: "Daily Check", plan: "แผนผลิต", ng: "NG / ซ่อม", andon: "Andon", dash: "Dashboard", history: "วิเคราะห์", report: "รายงาน", test: "ผลเทส ST.07", docs: "เอกสาร", skill: "Skill Matrix", exam: "ข้อสอบ", practice: "ซ้อมประกอบ", team: "พนักงาน" };
  // short tab-bar labels for the English / Chinese UI (Thai ones above are the source)
  const SHORT_I18N = {
    en: { pack: "Pack", line: "Line", daily: "Daily Check", plan: "Plan", ng: "NG", andon: "Andon", dash: "Dashboard", history: "Analytics", report: "Report", test: "Test ST.07", docs: "Docs", skill: "Skills", exam: "Exams", practice: "Practice", team: "Staff" },
    zh: { pack: "包装", line: "产线", daily: "日常点检", plan: "计划", ng: "不良", andon: "安灯", dash: "看板", history: "分析", report: "报表", test: "测试 ST.07", docs: "文件", skill: "技能", exam: "考试", practice: "练习", team: "员工" }
  };
  if (window.PIU_I18N && SHORT_I18N[PIU_I18N.lang]) Object.assign(SHORT, SHORT_I18N[PIU_I18N.lang]);
  const MENU_ICO = '<svg viewBox="0 0 24 24" class="ico"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>';

  // menus the user has no permission for are hidden in #mainNav, so they are left out here too
  function navButtons() { return Array.from(document.querySelectorAll("#mainNav button[data-view]")).filter((b) => !b.hidden); }
  function iconOf(b) { const s = b.querySelector("svg"); return s ? s.outerHTML : ""; }
  function badgeOf(b) {
    const g = b.querySelector(".nav-badge");
    return g && !g.hidden ? `<b class="nav-badge${g.classList.contains("alarm") ? " alarm" : ""}">${g.textContent}</b>` : "";
  }
  function go(view) {
    const b = document.querySelector(`#mainNav button[data-view="${view}"]`);
    if (b) { buzz(8); b.click(); }
    closeSheet();
  }

  function renderTabbar() {
    const bar = document.getElementById("tabbar");
    if (!bar) return;
    const btns = navButtons();
    const active = (btns.find((b) => b.classList.contains("active")) || {}).dataset;
    const cur = active ? active.view : "";
    // first 4 allowed of PRIMARY, topped up from the other allowed menus
    const prim = PRIMARY.filter((v) => btns.some((b) => b.dataset.view === v));
    btns.forEach((b) => { if (prim.length < PRIMARY.length && !prim.includes(b.dataset.view)) prim.push(b.dataset.view); });
    const inMore = cur && !prim.includes(cur);
    const moreBadge = btns.filter((b) => !prim.includes(b.dataset.view)).map(badgeOf).find(Boolean) || "";
    bar.innerHTML = prim.map((v) => {
      const b = btns.find((x) => x.dataset.view === v);
      if (!b) return "";
      return `<button type="button" data-go="${v}" class="${v === cur ? "on" : ""}${b.classList.contains("locked") ? " locked" : ""}">${iconOf(b)}<span>${SHORT[v] || v}</span>${badgeOf(b)}</button>`;
    }).join("") + `<button type="button" data-go="__more" class="${inMore ? "on" : ""}">${inMore ? iconOf(btns.find((x) => x.dataset.view === cur)) : MENU_ICO}<span>${inMore ? SHORT[cur] || "เมนู" : "เมนู"}</span>${inMore ? "" : moreBadge}</button>`;

    const grid = document.getElementById("sheetGrid");
    if (grid) {
      // same groups as the PC side bar (#mainNav .nav-group), each with its own heading and colour
      let i = 0;
      const tile = (b) => `<button type="button" data-go="${b.dataset.view}" class="${b.dataset.view === cur ? "on" : ""}${b.classList.contains("locked") ? " locked" : ""}" style="--i:${i++}"><span class="sg-ico">${iconOf(b)}</span><span class="sg-lbl">${(b.querySelector("span") || {}).textContent || b.dataset.view}</span>${badgeOf(b)}</button>`;
      const groups = Array.from(document.querySelectorAll("#mainNav .nav-group"));
      const loose = btns.filter((b) => !b.closest(".nav-group"));
      grid.innerHTML = groups.map((g) => {
        const gb = btns.filter((b) => g.contains(b));
        if (!gb.length) return "";
        const t = g.querySelector(".nav-gt-txt");
        return `<section class="sg-sec" data-g="${g.dataset.group}"><h4>${t ? t.textContent : ""}</h4><div class="sg-tiles">${gb.map(tile).join("")}</div></section>`;
      }).join("") + (loose.length ? `<section class="sg-sec"><div class="sg-tiles">${loose.map(tile).join("")}</div></section>` : "");
    }
  }

  function openSheet() {
    const sh = document.getElementById("menuSheet");
    if (!sh) return;
    renderTabbar(); renderInstall();
    sh.hidden = false;
    requestAnimationFrame(() => sh.classList.add("open"));
    document.body.classList.add("sheet-open");
    buzz(10);
  }
  function closeSheet() {
    const sh = document.getElementById("menuSheet");
    if (!sh || sh.hidden) return;
    sh.classList.remove("open");
    document.body.classList.remove("sheet-open");
    setTimeout(() => { if (!sh.classList.contains("open")) sh.hidden = true; }, 320);
  }

  // ---------------- install hint ----------------
  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; renderInstall(); });
  window.addEventListener("appinstalled", () => { deferredPrompt = null; renderInstall(); });
  function renderInstall() {
    const box = document.getElementById("installBox");
    if (!box) return;
    if (standalone) { box.hidden = true; return; }
    if (deferredPrompt) {
      box.hidden = false;
      box.innerHTML = `<div><b>ติดตั้งแอพ PIU Line</b><small>เปิดจากหน้าจอโฮมได้เลย เต็มจอเหมือนแอพ</small></div><button type="button" class="btn btn-primary" id="installGo">ติดตั้ง</button>`;
      document.getElementById("installGo").onclick = async () => { deferredPrompt.prompt(); try { await deferredPrompt.userChoice; } catch (e) { /* ignore */ } deferredPrompt = null; renderInstall(); };
    } else if (isIOS) {
      box.hidden = false;
      box.innerHTML = `<div><b>ติดตั้งบน iPhone / iPad</b><small>ใน Safari แตะ <span class="ios-share" aria-label="แชร์"><svg viewBox="0 0 24 24" class="ico"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg></span> แล้วเลือก <b>"เพิ่มไปยังหน้าจอโฮม"</b></small></div>`;
    } else box.hidden = true;
  }

  // ---------------- pull to refresh ----------------
  function bindPull() {
    const ind = document.getElementById("ptr");
    if (!ind) return;
    let y0 = null, dy = 0, busy = false;
    const MAX = 110, FIRE = 72;
    const blocked = (t) => document.body.classList.contains("gated") || document.body.classList.contains("sheet-open") ||
      document.querySelector("dialog[open]") || (t && t.closest && t.closest(".table-wrap, .skm-wrap, input, textarea, select, [data-no-ptr]"));
    window.addEventListener("touchstart", (e) => {
      if (busy || window.scrollY > 0 || e.touches.length !== 1 || blocked(e.target)) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    window.addEventListener("touchmove", (e) => {
      if (y0 == null) return;
      dy = Math.min(MAX, Math.max(0, (e.touches[0].clientY - y0) * 0.5));
      if (dy > 4 && window.scrollY <= 0) {
        ind.classList.add("pull");
        ind.style.setProperty("--pull", dy + "px");
        ind.classList.toggle("ready", dy >= FIRE);
      }
    }, { passive: true });
    window.addEventListener("touchend", async () => {
      if (y0 == null) return;
      y0 = null;
      if (dy >= FIRE && window.PIU_APP && window.PIU_APP.refresh) {
        busy = true; buzz(15);
        ind.classList.remove("pull"); ind.classList.add("spin");
        try { await window.PIU_APP.refresh(); } catch (e) { /* app shows its own error */ }
        setTimeout(() => { ind.classList.remove("spin", "ready"); busy = false; }, 350);
      } else {
        ind.classList.remove("pull", "ready");
      }
      ind.style.removeProperty("--pull");
      dy = 0;
    });
  }

  // ---------------- tap ripple ----------------
  function bindRipple() {
    document.addEventListener("pointerdown", (e) => {
      const b = e.target.closest(".btn, .tabbar button, .sheet-grid button, .model-btn");
      if (!b || b.disabled) return;
      const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
      const s = document.createElement("span");
      s.className = "ripple";
      s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
      b.appendChild(s);
      setTimeout(() => s.remove(), 600);
    }, { passive: true });
  }

  // ---------------- wire up ----------------
  function start() {
    const nav = document.getElementById("mainNav");
    const bar = document.getElementById("tabbar");
    if (nav && bar) {
      renderTabbar();
      // keep the phone bar in step with the main menu (active view, locks, NG/Andon badges)
      new MutationObserver(() => { clearTimeout(start.t); start.t = setTimeout(renderTabbar, 30); })
        .observe(nav, { subtree: true, attributes: true, childList: true, characterData: true });
      bar.addEventListener("click", (e) => {
        const b = e.target.closest("[data-go]");
        if (!b) return;
        if (b.dataset.go === "__more") { const sh = document.getElementById("menuSheet"); if (sh && !sh.hidden) closeSheet(); else openSheet(); }
        else go(b.dataset.go);
      });
    }
    const sh = document.getElementById("menuSheet");
    if (sh) {
      sh.addEventListener("click", (e) => {
        const b = e.target.closest("[data-go]");
        if (b) go(b.dataset.go);
        else if (e.target === sh || e.target.closest("[data-close]")) closeSheet();
      });
      // swipe the sheet down to close
      const panel = sh.querySelector(".sheet");
      let sy = null;
      panel.addEventListener("touchstart", (e) => { sy = e.touches[0].clientY; }, { passive: true });
      panel.addEventListener("touchmove", (e) => { if (sy == null) return; const d = e.touches[0].clientY - sy; if (d > 0 && panel.scrollTop <= 0) panel.style.transform = `translateY(${d}px)`; }, { passive: true });
      panel.addEventListener("touchend", (e) => { if (sy == null) return; const d = (e.changedTouches[0].clientY - sy); panel.style.transform = ""; sy = null; if (d > 90) closeSheet(); });
    }
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
    PHONE.addEventListener("change", () => { if (!PHONE.matches) closeSheet(); });
    bindPull();
    bindRipple();
    renderInstall();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
