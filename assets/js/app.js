/* PIU Line Web — UI */
(function () {
  const CFG = window.PIU_CONFIG, API = window.PIU_API, LS = API.LS;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const S = {
    master: [], docs: [],
    models: CFG.MODELS.slice(), stations: CFG.STATIONS.slice(),
    user: API.normUser(LS.get("piu.user", null)),
    model: LS.get("piu.model", CFG.MODELS[0].code),
    station: null, tab: "ows", lang: LS.get("piu.lang", (window.PIU_I18N && PIU_I18N.docLang) || "TH"),
    shift: null, status: null,
    daily: {}, fp: {}, scanRes: "OK",
    view: "line", ngFilter: "open", docLang: "", docType: "", report: null
  };

  // ======================= utilities =======================
  function toast(msg, kind) {
    const t = $("#toast"); t.textContent = msg; t.className = "toast show " + (kind || "");
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = "toast"), 3200);
  }
  function beep(ok) {
    try {
      const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = ok ? 1250 : 330; o.type = ok ? "sine" : "square";
      g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start();
      o.stop(ctx.currentTime + (ok ? 0.12 : 0.45));
    } catch (e) { /* audio not available */ }
    if (navigator.vibrate) navigator.vibrate(ok ? 40 : [120, 60, 120]);
  }
  function autoShift(d) {
    d = d || new Date(); const m = d.getHours() * 60 + d.getMinutes();
    const list = CFG.SHIFTS.map((s) => ({ s, m: Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3)) })).sort((a, b) => a.m - b.m);
    let cur = list[list.length - 1].s; list.forEach((x) => { if (m >= x.m) cur = x.s; });
    return cur.code;
  }
  const shiftName = (code) => (CFG.SHIFTS.find((s) => s.code === code) || { name: code }).name;
  const modelObj = (code) => S.models.find((m) => m.code === code) || { code, short: code, desc: "" };
  const match = (v, want) => !v || v === "*" || String(v).trim() === want;
  function stationInfo(code) {
    const row = S.master.find((m) => m.type === "STATION" && m.station === code && match(m.model, S.model));
    const base = S.stations.find((s) => s.code === code) || { code };
    return { code, name: row ? row.item : base.name_th || code, desc: row ? row.criteria || "" : "" };
  }
  function catList(type, fallback) {
    const rows = S.master.filter((m) => m.type === type).map((m) => m.item).filter(Boolean);
    return rows.length ? rows : fallback;
  }
  const defectList = () => catList("DEFECT", CFG.DEFECTS);
  const andonList = () => catList("ANDON", CFG.ANDON_CATEGORIES);
  function minutesSince(date, time) {
    const t = new Date(date + "T" + (time || "00:00") + ":00");
    return Math.max(0, Math.floor((Date.now() - t.getTime()) / 60000));
  }
  const LATE_MIN = () => Number(CFG.ANDON_LATE_MIN) || 10;
  const andonLate = (a) => !!a && minutesSince(a.date, a.start) >= LATE_MIN();
  const LOC = (window.PIU_I18N && PIU_I18N.locale) || "th-TH";
  const T = (x) => (window.PIU_I18N ? PIU_I18N.t(x) : x);
  const fmtMin = (m) => (m >= 60 ? Math.floor(m / 60) + " ชม. " + (m % 60) + " น." : m + " นาที");
  function itemsFor(type) {
    return S.master.filter((m) => m.type === type && match(m.model, S.model) && (type === "DAILY" || match(m.station, S.station)));
  }

  // ======================= header =======================
  function tick() {
    const d = new Date();
    $("#gateTime").textContent = d.toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit", hour12: false });
    $("#gateClock").textContent = d.toLocaleDateString(LOC, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + " · " + shiftName(autoShift(d));
    $("#clock").textContent = d.toLocaleTimeString(LOC, { hour12: false });
    $("#dateText").textContent = d.toLocaleDateString(LOC, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const sh = autoShift(d);
    $("#shiftText").textContent = shiftName(sh);
    if (!S.shift) S.shift = sh;
  }
  function renderNet() {
    const on = navigator.onLine;
    $("#netPill").classList.toggle("offline", !on);
    $("#netText").textContent = on ? "ออนไลน์" : "ออฟไลน์";
    $("#gateNet").textContent = on ? (API.isDemo() ? "โหมด DEMO" : "ออนไลน์ พร้อมใช้งาน") : "ออฟไลน์ (เข้าได้เฉพาะคนที่เคยเข้าเครื่องนี้)";
    $("#gate .dot-ok").classList.toggle("off", !on);
    $(".line-board").classList.toggle("paused", !on);
  }
  function renderUser() {
    renderGate();
    $("#userText").textContent = S.user ? S.user.name : "เข้าสู่ระบบ";
    $("#userPill").classList.toggle("logged", !!S.user);
    const r = S.user && API.normRole(S.user.role);
    $("#userRole").hidden = !r; $("#userRole").textContent = r || ""; $("#userRole").className = "role-tag r-" + (r || "");
    // menus follow the role / personal permissions (ADMIN sets them on page พนักงาน)
    $$("#mainNav [data-view]").forEach((b) => { b.hidden = !!S.user && !API.can(S.user, "m_" + b.dataset.view); });
    syncNavGroups();
    if (S.user && S.view && !viewOk(S.view)) { const f = firstView(); if (f) setView(f); }
    if (S.station) renderSkillWarn();
  }
  function renderSkillWarn() {
    const w = $("#skillWarn"); if (!w) return;
    const bad = S.user && !API.canStation(S.user, S.station);
    w.hidden = !bad;
    if (bad) w.textContent = `${S.user.name} ยังไม่ผ่านการอบรมสถานี ${S.station} จึงสแกนที่สถานีนี้ไม่ได้ (ผ่านแล้ว: ${API.normStations(S.user.stations).join(", ")})`;
  }

  // ======================= line overview =======================
  function renderModels() {
    $("#modelSwitch").innerHTML = S.models.map((m) =>
      `<button class="model-btn ${m.code === S.model ? "active" : ""}" data-model="${esc(m.code)}" role="tab">
         <b>${esc(m.short || m.code)}</b><span>${esc(m.code)}</span>${m.desc ? `<span> · ${esc(m.desc)}</span>` : ""}
       </button>`).join("");
    $("#boardModel").textContent = S.model;
  }

  function stationState(code) {
    const st = (S.status && S.status.stations && S.status.stations[code]) || { ok: 0, ng: 0 };
    const dailyDone = !!(S.status && S.status.daily && S.status.daily[S.shift]);
    const fp = st.fp;
    let cls = "s-idle";
    if (st.andon) cls = "s-ng s-andon" + (andonLate(st.andon) ? " late" : "");
    else if (st.ng > 0 || (fp && fp.result === "NG")) cls = "s-ng";
    else if (dailyDone && fp && fp.result === "OK") cls = "s-ok";
    else if (dailyDone || fp) cls = "s-warn";
    return { st, dailyDone, fp, cls, ready: dailyDone && fp && fp.result === "OK" };
  }

  // the U conveyor runs through the middle of the top and bottom rows of cards
  function placeBelt() {
    const f = $("#lineFlow"), cards = f.querySelectorAll(".st-node");
    if (!cards.length || !f.offsetHeight) return;
    const top = cards[0], bot = cards[cards.length - 1];
    f.style.setProperty("--ut", Math.round(top.offsetTop + top.offsetHeight / 2) + "px");
    f.style.setProperty("--ub", Math.round(f.offsetHeight - bot.offsetTop - bot.offsetHeight / 2) + "px");
  }
  // re-measure whenever the board changes size (window resize, view shown again, fonts loaded)
  if (window.ResizeObserver) new ResizeObserver(() => placeBelt()).observe(document.getElementById("lineFlow"));
  else window.addEventListener("resize", () => placeBelt());
  function renderLine() {
    let ready = 0;
    const k0 = (S.status && S.status.kpi) || {};
    // U-shaped line like the Schneider layout (INDA0026 §3.3): top row runs right -> left from ST.01 (INPUT, right end),
    // turns at the left, bottom row runs left -> right and ends at packing (OUTPUT, right end). Same on PC and phone.
    const nodes = S.stations.map((s, i) => {
      const info = stationInfo(s.code), x = stationState(s.code);
      if (x.ready) ready++;
      const fpChip = x.fp ? `<span class="chip ${x.fp.result === "OK" ? "ok" : "ng"}">FP ${x.fp.result}</span>` : `<span class="chip">FP –</span>`;
      const dChip = `<span class="chip ${x.dailyDone ? "ok" : ""}">Daily ${x.dailyDone ? "✓" : "–"}</span>`;
      // scanning happens only once, at packing: cards show readiness, not per-station scan counts
      // pack NG scans made before ST.08 existed are at ST.07: show them on the packing card
      const stOf = (c) => (S.status && S.status.stations && S.status.stations[c]) || {};
      const pack = s.code === API.PACK_ST;
      const ng = pack ? (x.st.ng || 0) + (stOf("ST.07").ng || 0) : s.code === "ST.07" ? 0 : (x.st.ng || 0);
      return (pos, arr) => `<button class="st-node ${x.cls}${pack ? " st-pack" : ""}" data-station="${s.code}"${x.st.andon ? ` data-late-since="${esc(x.st.andon.date)}|${esc(x.st.andon.start)}"` : ""} style="${pos}">${arr}
          ${x.st.andon ? `<span class="andon-tag">🚨 ANDON</span>` : ""}
          ${i === 0 ? `<span class="io-tag">INPUT</span>` : ""}${i === S.stations.length - 1 ? `<span class="io-tag out">OUTPUT</span>` : ""}
          <div class="st-code">${s.code}</div>
          <div class="st-name">${esc(info.name)}</div>
          ${window.PIU_STAFF.nodeHtml(s.code)}
          <div class="st-chips">${dChip}${fpChip}${ng ? `<span class="chip ng">NG ${ng}</span>` : ""}</div>
          ${pack ? `<div class="pack-count"><b>${k0.scans || 0}</b> กล่อง · ${k0.output || 0} ชิ้น</div>` : `<div class="st-hint">แตะเพื่อดู OWS · Daily · FP</div>`}
        </button>`;
    });
    const half = Math.ceil(nodes.length / 2);
    $("#lineFlow").style.setProperty("--ucols", half);
    $("#lineFlow").innerHTML = nodes.map((f, i) => i < half
      ? f(`grid-row:1;grid-column:${half - i}`, i < half - 1 ? `<i class="flow-arr r" aria-hidden="true">◀</i>` : "")
      : f(`grid-row:3;grid-column:${i - half + 1}`, i > half ? `<i class="flow-arr r" aria-hidden="true">▶</i>` : "")).join("") +
      `<div class="u-walk" style="grid-row:2;grid-column:1/-1"><span>ทางเดิน · Walkway</span></div>`;
    window.PIU_STAFF.renderBar();
    placeBelt();
    const k = (S.status && S.status.kpi) || {};
    $("#kpiIn").textContent = k.scans != null ? k.scans : (k.output || 0);
    $("#kpiOut").textContent = k.output || 0;
    $("#kpiNg").textContent = k.ng || 0;
    $("#kpiFpy").textContent = k.fpy == null ? "–" : k.fpy + "%";
    $("#kpiFpyBar").style.width = (k.fpy || 0) + "%";
    $("#kpiReady").textContent = ready + "/" + S.stations.length;
    const o = oeeCalc(S.status, S.model, API.ymd());
    $("#kpiOee").textContent = o && o.oee != null ? pctTxt(o.oee) + "%" : "–";
    $("#kpiOee").className = "kpi-val " + (o ? oeeCls(o.oee) : "");
    $("#kpiOeeFoot").textContent = o && o.planned ? `A ${pctTxt(o.A)} · P ${pctTxt(o.P)} · Q ${pctTxt(o.Q)}` : "เริ่มคำนวณเมื่อเริ่มกะ";
    const andon = (S.status && S.status.andon) || [];
    $("#andonStrip").hidden = !andon.length;
    $("#andonStrip").innerHTML = andon.map((a) => `<button class="andon-pill${andonLate(a) ? " late" : ""}" data-andon-st="${esc(a.station)}" data-late-since="${esc(a.date)}|${esc(a.start)}">🚨 <span class="mono">${esc(a.station)}</span> ${esc(a.category)} · ${fmtMin(minutesSince(a.date, a.start))}</button>`).join("");
    $("#navAndon").hidden = !andon.length; $("#navAndon").textContent = andon.length;
    const openNg = ((S.status && S.status.ngList) || []).filter((n) => !n.repair).length;
    $("#navNg").hidden = !openNg; $("#navNg").textContent = openNg;
    renderFeed();
    if (S.view !== "line" && S.view !== "report") renderView();
  }

  function renderFeed() {
    const q = API.queue().filter((j) => j.kind === "trace" && j.data.model === S.model).reverse()
      .map((j) => ({ time: API.hm(new Date(j.createdAt)), serial: j.data.serial, station: j.data.station, result: j.data.result, name: j.data.name, queued: true }));
    const rows = q.concat((S.status && S.status.feed) || []).slice(0, 40);
    $("#feed").innerHTML = rows.length ? rows.map((r) =>
      `<li><span class="t">${esc(r.time)}</span>
        <div><div class="s">${esc(r.serial)}</div><div class="sub">${esc(r.station)} · ${esc(r.name || "")}${r.remark ? " · " + esc(r.remark) : ""}</div></div>
        <span class="badge ${r.queued ? "q" : r.result === "NG" ? "ng" : "ok"}">${r.queued ? "รอส่ง" : esc(r.result)}</span></li>`).join("")
      : `<li class="empty">วันนี้ยังไม่มีการสแกนแพ็ค</li>`;
  }

  // scans waiting in the offline queue are not on the server yet: add them so counts keep moving
  function withQueued(st) {
    if (!st) return st;
    const today = API.ymd();
    const jobs = API.queue().filter((j) => j.kind === "trace" && j.data.model === S.model && API.ymd(new Date(j.createdAt)) === today);
    if (!jobs.length) return st;
    const x = JSON.parse(JSON.stringify(st)); x.kpi = x.kpi || {}; x.hourly = x.hourly || {}; x.stations = x.stations || {};
    jobs.forEach((j) => {
      const s2 = x.stations[j.data.station]; if (s2) { if (j.data.result === "NG") s2.ng = (s2.ng || 0) + 1; else s2.ok = (s2.ok || 0) + 1; }
      if (j.data.station === S.stations[0].code) x.kpi.input = (x.kpi.input || 0) + 1;
      if (j.data.result === "NG") x.kpi.ng = (x.kpi.ng || 0) + 1;
      if (API.isPackSt(j.data.station) && j.data.result === "OK") {
        const q = Math.max(1, Number(j.data.qty) || 1);
        x.kpi.output = (x.kpi.output || 0) + q; if (x.kpi.good != null) x.kpi.good += q; x.kpi.scans = (x.kpi.scans || 0) + 1;
        const h = API.hm(new Date(j.createdAt)).slice(0, 2); x.hourly[h] = (x.hourly[h] || 0) + q;
      }
    });
    x.queuedCount = jobs.length;
    return x;
  }
  async function refreshStatus() {
    try {
      S.statusRaw = await API.status(S.model); S.statusRawModel = S.model;
      S.status = withQueued(S.statusRaw);
      if (S.status.fromCache) $("#feed").dataset.cache = "1";
    } catch (e) { /* keep last */ }
    renderLine();
    if (S.station) renderStationDots();
    if (S.view === "plan") renderPlan();
  }

  async function doTrace(serial) {
    serial = String(serial || "").trim().toUpperCase();
    if (!serial) return;
    const box = $("#traceResult");
    box.innerHTML = `<div class="empty">กำลังค้นหา…</div>`;
    try {
      const res = await API.trace(serial);
      const rows = res.rows || [];
      if (!rows.length) { box.innerHTML = `<div class="empty">ไม่พบประวัติ Serial ${esc(serial)}</div>`; return; }
      const best = {};
      rows.forEach((r) => { best[r.station] = r.result === "OK" ? "ok" : best[r.station] === "ok" ? "ok" : "ng"; });
      box.innerHTML = `<div class="tl-head">${S.stations.map((s) => `<span class="tl-step ${best[s.code] || ""}">${s.code.replace("ST.", "")}</span>`).join("")}</div>` +
        rows.map((r) => `<div class="tl-row"><span class="st">${esc(r.station)}</span>
          <div><div>${esc(r.date)} ${esc(r.time)} · ${esc(r.name || r.empId || "")}</div><div class="muted mono">${esc(r.model || "")}${r.remark ? " · " + esc(r.remark) : ""}</div></div>
          <span class="badge ${r.result === "NG" ? "ng" : "ok"}">${esc(r.result)}</span></div>`).join("");
    } catch (e) {
      box.innerHTML = `<div class="empty">ค้นหาไม่ได้: ${esc(e.message)}</div>`;
    }
  }

  // ======================= station =======================
  function openStation(code) {
    S.station = code;
    if (S.view !== "line") { S.view = "line"; $$("#mainNav button").forEach((b) => b.classList.toggle("active", b.dataset.view === "line")); $$("main > .view").forEach((v) => v.classList.remove("active")); }
    $("#view-line").classList.remove("active");
    $("#view-station").classList.add("active");
    const info = stationInfo(code);
    $("#stCode").textContent = code;
    $("#stName").textContent = info.name;
    $("#stModel").textContent = S.model + (info.desc ? " · " + info.desc : "");
    $("#goPackBtn").hidden = code !== API.PACK_ST || !viewOk("pack");
    S.daily = {}; S.fp = {};
    renderSkillWarn(); renderOws(); renderStationDocs(); renderDaily(); renderFp(); renderStationDots();
    setTab(S.tab);
    window.scrollTo({ top: 0, behavior: "smooth" });
    history.replaceState(null, "", "#" + encodeURIComponent(S.model) + "/" + code);
  }
  function closeStation() {
    S.station = null;
    $("#view-station").classList.remove("active");
    $("#view-line").classList.add("active");
    history.replaceState(null, "", "#");
    refreshStatus();
  }
  function stepStation(d) {
    const i = S.stations.findIndex((s) => s.code === S.station);
    const n = S.stations[(i + d + S.stations.length) % S.stations.length];
    openStation(n.code);
  }
  function setTab(tab) {
    S.tab = tab;
    $$("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === tab));
  }
  function renderStationDots() {
    window.PIU_STAFF.renderStation(S.station);
    const x = stationState(S.station);
    $("#andonBtn").classList.toggle("on", !!x.st.andon);
    $("#andonBtnText").textContent = x.st.andon ? `ปิด Andon (${fmtMin(minutesSince(x.st.andon.date, x.st.andon.start))})` : "เรียก Andon";
    $("#dotDaily").className = "tab-dot " + (x.dailyDone ? "ok" : "");
    $("#dotFp").className = "tab-dot " + (x.fp ? (x.fp.result === "OK" ? "ok" : "ng") : "");
    const d = S.status && S.status.daily && S.status.daily[S.shift];
    $("#dailyDone").hidden = !d;
    if (d) $("#dailyDone").textContent = `${shiftName(S.shift)}: ตรวจแล้วเวลา ${d.time} โดย ${d.name || "-"}${d.ng ? ` · พบ NG ${d.ng} ข้อ` : ""}`;
    $("#dailyDone").className = "banner " + (d && d.ng ? "ng" : "ok");
    $("#fpDone").hidden = !x.fp;
    if (x.fp) {
      $("#fpDone").textContent = `วันนี้ตรวจ First Piece แล้ว ${x.fp.time} โดย ${x.fp.name || "-"} · ผล ${x.fp.result}`;
      $("#fpDone").className = "banner " + (x.fp.result === "OK" ? "ok" : "ng");
    }
  }

  // ---------- OWS ----------
  function driveEmbed(url) {
    if (!url) return "";
    const m = url.match(/\/d\/([\w-]{20,})/) || url.match(/[?&]id=([\w-]{20,})/);
    if (m && /google\.com/.test(url)) return "https://drive.google.com/file/d/" + m[1] + "/preview";
    return url;
  }
  function revNum(r) { const m = String(r || "").match(/(\d+)/); return m ? Number(m[1]) : -1; }
  // tolerant keys: "ksb100... " = "KSB100...", "ST1" / "ST.1" / "st 01" = "ST.01", "THA"/"ไทย" = "TH"
  const nModel = (v) => String(v == null ? "" : v).toUpperCase().replace(/\s+/g, "");
  const nStation = (v) => { const s = String(v == null ? "" : v).toUpperCase().replace(/\s+/g, ""); const m = s.match(/^ST\.?0*(\d+)$/) || s.match(/^0*(\d+)$/); return m ? "ST." + m[1].padStart(2, "0") : s; };
  const nLang = (v) => { const s = String(v == null ? "" : v).toUpperCase().trim(); return /^(TH|THA|THAI|ไทย)$/.test(s) ? "TH" : /^(EN|ENG|ENGLISH)$/.test(s) ? "EN" : s; };
  const anyOr = (v, n, want) => !String(v == null ? "" : v).trim() || String(v).trim() === "*" || n(v) === n(want);
  const isOws = (d) => (String(d.docType || "OWS").toUpperCase().trim() || "OWS") === "OWS";
  const isActive = (d) => String(d.active || "").toUpperCase().trim() !== "N";
  function findDoc(lang) {
    const list = S.docs.filter((d) => isOws(d) && anyOr(d.model, nModel, S.model) && anyOr(d.station, nStation, S.station) && nLang(d.lang) === lang && d.url && isActive(d));
    list.sort((a, b) => (revNum(b.rev) - revNum(a.rev)) || String(b.updatedAt).localeCompare(String(a.updatedAt)) || ((nStation(b.station) === S.station) - (nStation(a.station) === S.station)));
    return list[0] || null;
  }
  // explains why no OWS was found, so the sheet can be fixed without guessing
  function owsWhy(lang) {
    if (API.isDemo()) return "โหมด DEMO: ยังไม่ได้ใส่ Web app URL ที่หน้าตั้งค่า (รูปเฟือง)";
    if (!S.docs.length) return "ชีต DocIndex ที่เว็บได้รับมี 0 แถว: รัน syncDocIndex ใน Apps Script แล้วกด \"โหลดข้อมูลใหม่\"";
    const ows = S.docs.filter(isOws);
    const byModel = ows.filter((d) => anyOr(d.model, nModel, S.model));
    if (!byModel.length) {
      const models = [...new Set(ows.map((d) => d.model))].slice(0, 6).join(", ");
      return `DocIndex มี ${S.docs.length} แถว แต่ไม่มีรุ่น ${S.model} (รุ่นที่พบ: ${models || "-"}) ตรวจว่าชื่อรุ่นในชื่อไฟล์ตรงกับรหัสรุ่นในเว็บ`;
    }
    const bySt = byModel.filter((d) => anyOr(d.station, nStation, S.station));
    if (!bySt.length) return `รุ่นนี้มี ${byModel.length} แถว แต่ไม่มีสถานี ${S.station} (พบ: ${[...new Set(byModel.map((d) => d.station))].join(", ")})`;
    const byLang = bySt.filter((d) => nLang(d.lang) === lang);
    if (!byLang.length) return `สถานีนี้ไม่มีภาษา ${lang} (พบ: ${[...new Set(bySt.map((d) => d.lang))].join(", ")})`;
    if (!byLang.some((d) => d.url)) return "แถวที่ตรงกันไม่มี Url";
    return "แถวที่ตรงกันถูกตั้ง Active = N ทั้งหมด";
  }
  function renderOws() {
    $$("#langSeg button").forEach((b) => b.classList.toggle("active", b.dataset.lang === S.lang));
    const doc = findDoc(S.lang);
    const f = $("#owsFrame");
    if (doc) {
      const src = driveEmbed(doc.url);
      if (f.dataset.src !== src) { f.src = src; f.dataset.src = src; }
      f.hidden = false; $("#owsEmpty").hidden = true;
      $("#owsMeta").textContent = [doc.docNo, doc.rev, doc.updatedAt && ("อัปเดต " + String(doc.updatedAt).slice(0, 10))].filter(Boolean).join(" · ");
      $("#owsOpen").href = doc.url; $("#owsOpen").hidden = false;
    } else {
      f.removeAttribute("src"); f.dataset.src = ""; f.hidden = true; $("#owsEmpty").hidden = false;
      $("#owsMeta").textContent = S.lang === "TH" ? "OWS ภาษาไทย" : "OWS English";
      $("#owsOpen").hidden = true;
      $("#owsWhy").textContent = owsWhy(S.lang);
    }
  }

  // ---------- check lists (daily + first piece) ----------
  function ckRow(kind, it, i) {
    const key = kind + ":" + it.step + ":" + i;
    const st = (kind === "daily" ? S.daily : S.fp)[key] || {};
    const res = it.inputType === "NUMBER" ? API.evalItem(it, st.value) : st.value;
    let ctrl;
    if (it.inputType === "NUMBER") {
      const rng = [it.min !== "" && it.min != null ? "≥ " + it.min : "", it.max !== "" && it.max != null ? "≤ " + it.max : ""].filter(Boolean).join("  ");
      ctrl = `<div><div class="num-wrap"><input class="input" inputmode="decimal" data-key="${key}" data-num value="${esc(st.value || "")}" placeholder="ค่าจริง"><span class="unit">${esc(it.unit || "")}</span></div>
              <div class="num-range">${esc(rng)}</div></div>`;
    } else {
      ctrl = `<div class="okng"><button type="button" data-key="${key}" data-v="OK" class="${st.value === "OK" ? "sel-ok" : ""}">OK</button>
              <button type="button" data-key="${key}" data-v="NG" class="${st.value === "NG" ? "sel-ng" : ""}">NG</button></div>`;
    }
    return `<div class="ck ${res === "OK" ? "ok" : res === "NG" ? "ng" : ""}" data-row="${key}">
        <div class="ck-no">${esc(it.step)}</div>
        <div class="ck-text"><b>${esc(it.item)}</b>${it.criteria ? `<div class="ck-crit">${esc(it.criteria)}</div>` : ""}${it.note ? `<div class="ck-note">${esc(it.note)}</div>` : ""}</div>
        <div class="ck-ctrl">${ctrl}</div>
        ${res === "NG" || st.remark ? `<input class="input remark" data-key="${key}" data-remark placeholder="ระบุอาการ / การแก้ไข" value="${esc(st.remark || "")}">` : ""}
      </div>`;
  }
  function renderList(kind) {
    const items = itemsFor(kind === "daily" ? "DAILY" : "FP");
    const box = kind === "daily" ? $("#dailyList") : $("#fpList");
    box.innerHTML = items.length ? items.map((it, i) => ckRow(kind, it, i)).join("")
      : `<div class="empty">ยังไม่มีหัวข้อตรวจในชีต Master สำหรับ ${esc(S.model)} ${kind === "fp" ? esc(S.station) : ""}</div>`;
    updateProgress(kind);
  }
  function updateProgress(kind) {
    const items = itemsFor(kind === "daily" ? "DAILY" : "FP");
    const store = kind === "daily" ? S.daily : S.fp;
    const done = items.filter((it, i) => { const v = (store[kind + ":" + it.step + ":" + i] || {}).value; return v !== undefined && v !== ""; }).length;
    $(kind === "daily" ? "#dailyProg" : "#fpProg").style.width = (items.length ? (100 * done / items.length) : 0) + "%";
    return { items, done };
  }
  function renderDaily() {
    $("#shiftSeg").innerHTML = CFG.SHIFTS.map((s) => `<button data-shift="${s.code}" class="${s.code === S.shift ? "active" : ""}">${esc(s.name)}</button>`).join("");
    renderList("daily");
  }
  function renderFp() { $("#fpSerial").value = ""; renderList("fp"); }

  function bindList(kind) {
    const box = kind === "daily" ? $("#dailyList") : $("#fpList");
    const store = () => (kind === "daily" ? S.daily : S.fp);
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]"); if (!b) return;
      const k = b.dataset.key; store()[k] = Object.assign({}, store()[k], { value: b.dataset.v });
      renderList(kind);
      if (b.dataset.v === "NG") { const r = box.querySelector(`input[data-remark][data-key="${CSS.escape(k)}"]`); if (r) r.focus(); }
    });
    box.addEventListener("input", (e) => {
      const el = e.target; const k = el.dataset.key; if (!k) return;
      if (el.hasAttribute("data-num")) {
        store()[k] = Object.assign({}, store()[k], { value: el.value.replace(",", ".") });
        const items = itemsFor(kind === "daily" ? "DAILY" : "FP");
        const idx = Number(k.split(":").pop());
        const res = API.evalItem(items[idx], store()[k].value);
        const row = el.closest(".ck"); row.classList.toggle("ok", res === "OK"); row.classList.toggle("ng", res === "NG");
        updateProgress(kind);
      } else if (el.hasAttribute("data-remark")) {
        store()[k] = Object.assign({}, store()[k], { remark: el.value });
      }
    });
    box.addEventListener("change", (e) => { if (e.target.hasAttribute("data-num")) renderList(kind); });
  }

  async function submitList(kind) {
    if (!requireUser(null, kind)) return;
    const { items, done } = updateProgress(kind);
    if (!items.length) return;
    if (done < items.length) { toast(`ยังตรวจไม่ครบ (${done}/${items.length} ข้อ)`, "warn"); return; }
    const store = kind === "daily" ? S.daily : S.fp;
    const rows = items.map((it, i) => {
      const st = store[kind + ":" + it.step + ":" + i] || {};
      return { step: it.step, item: it.item, inputType: it.inputType, min: it.min, max: it.max, unit: it.unit || "",
               value: st.value, result: it.inputType === "NUMBER" ? API.evalItem(it, st.value) : st.value, remark: st.remark || "" };
    });
    const ngNoRemark = rows.filter((r) => r.result === "NG" && !r.remark);
    if (ngNoRemark.length) { toast("ข้อที่ NG ต้องระบุอาการ / การแก้ไข", "warn"); renderList(kind); return; }
    const data = { model: S.model, station: kind === "daily" ? "LINE" : S.station, shift: S.shift, empId: S.user.empId, name: S.user.name, items: rows };
    if (kind === "fp") {
      data.serial = $("#fpSerial").value.trim().toUpperCase();
      if (!data.serial) { toast("กรอก Serial ของชิ้นงานแรก", "warn"); $("#fpSerial").focus(); return; }
    }
    const btn = kind === "daily" ? $("#dailySubmit") : $("#fpSubmit");
    btn.disabled = true;
    try {
      const res = await API.submit(kind, data);
      const ng = rows.filter((r) => r.result === "NG").length;
      const overall = res.overall || (ng ? "NG" : "OK");
      if (!res.sent) toast("ออฟไลน์: บันทึกไว้ในเครื่องแล้ว จะส่งอัตโนมัติเมื่อมีสัญญาณ", "warn");
      else toast(kind === "fp" ? `บันทึก First Piece แล้ว · ผล ${overall}` : `บันทึกใบตรวจเช็ค${shiftName(S.shift)}แล้ว${ng ? ` · NG ${ng} ข้อ` : ""}`, overall === "OK" ? "ok" : "ng");
      beep(overall === "OK");
      if (kind === "daily") S.daily = {}; else S.fp = {};
      kind === "daily" ? renderDaily() : renderFp();
      refreshStatus();
    } catch (e) {
      toast("บันทึกไม่สำเร็จ: " + e.message, "ng");
    } finally { btn.disabled = false; }
  }

  // ---------- scan result splash: full-screen colour (green OK / yellow warning / red error), never blocks the next scan ----------
  // o = { big, title, sub, extra, sticky, ms, confetti } · sticky = stays until tapped / Esc / the next scan
  const SO_ICON = {
    ok: `<path class="m" d="M30 52 L45 67 L72 37"/>`,
    ng: `<path class="m" d="M34 34 L66 66"/><path class="m m2" d="M66 34 L34 66"/>`,
    warn: `<path class="m" d="M50 26 L50 56"/><circle class="dot" cx="50" cy="72" r="6"/>`,
  };
  function flash(kind, o) {
    const f = $("#scanOverlay");
    const ic = SO_ICON[kind] || SO_ICON.warn;
    const ms = o.ms || (kind === "ok" ? 1200 : 2200);
    f.className = "scan-overlay " + kind; void f.offsetWidth; // restart the animations on back-to-back scans
    f.className = "scan-overlay show " + kind + (o.sticky ? " sticky" : "");
    f.style.setProperty("--dur", ms + "ms");
    f.innerHTML = `<div class="so-body"><svg class="so-icon" viewBox="0 0 100 100" aria-hidden="true"><circle class="c" cx="50" cy="50" r="46" transform="rotate(-90 50 50)"/>${ic}</svg>`
      + (o.big ? `<div class="so-big">${o.big}</div>` : "")
      + (o.title ? `<div class="so-title">${esc(o.title)}</div>` : "")
      + (o.sub ? `<div class="so-sub">${esc(o.sub)}</div>` : "")
      + (o.extra ? `<div class="so-extra">${esc(o.extra)}</div>` : "")
      + (o.sticky ? `<div class="so-close">แตะที่ไหนก็ได้เพื่อปิด · ยิงกล่องถัดไปได้เลย</div>` : "")
      + `</div>` + (o.sticky ? "" : `<div class="so-bar"></div>`);
    if (o.confetti) {
      const cols = ["#fde047", "#ffffff", "#38bdf8", "#f472b6", "#a3e635", "#fb923c"];
      for (let i = 0; i < 70; i++) {
        const c = document.createElement("i"); c.className = "so-conf";
        c.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};--x:${(Math.random() * 40 - 20).toFixed(0)}vw;--r:${(Math.random() * 1080 - 540).toFixed(0)}deg;--t:${(1.6 + Math.random() * 1.4).toFixed(2)}s;--d:${(Math.random() * .5).toFixed(2)}s`;
        f.appendChild(c);
      }
    }
    clearTimeout(flash._t);
    if (!o.sticky) flash._t = setTimeout(hideFlash, ms);
  }
  function hideFlash() { const f = $("#scanOverlay"); clearTimeout(flash._t); f.classList.remove("show", "sticky"); }
  // a red (sticky) result closes on any tap / Esc; preventDefault keeps the scanner focus in the scan box
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest || !e.target.closest("#scanOverlay.sticky")) return;
    e.preventDefault(); hideFlash(); if (S.view === "pack") $("#pkInput").focus();
  });
  document.addEventListener("keydown", (e) => { const f = $("#scanOverlay"); if (e.key === "Escape" && f && f.classList.contains("sticky")) hideFlash(); });
  const SC = Object.assign({ GAP_SEC: 10, MIN_LEN: 6, BLOCK_REPEAT: true }, CFG.SCAN || {});

  // ======================= main menu =======================
  // ---------- pack page lock (CFG.PACK_PIN, once per app open) ----------
  const packOk = () => !String(CFG.PACK_PIN || "") || sessionStorage.getItem("piu.packOk") === "1";
  function openPackLock() {
    const d = $("#packLockDlg"), inp = $("#pklInput");
    inp.value = ""; $("#pklErr").hidden = true; drawPackDots();
    if (!d.open) d.showModal();
    setTimeout(() => $("#pklPad button").focus(), 60); // no soft keyboard on phones: the big pad is the keyboard
  }
  function drawPackDots(bad) {
    const n = String(CFG.PACK_PIN || "").length || 4, v = $("#pklInput").value.length;
    $("#pklDots").innerHTML = Array.from({ length: Math.max(n, v) }, (_, i) => `<i class="${i < v ? "on" : ""}"></i>`).join("");
    $("#pklDots").classList.toggle("bad", !!bad);
  }
  function tryPackLock() {
    const inp = $("#pklInput");
    if (inp.value === String(CFG.PACK_PIN)) {
      sessionStorage.setItem("piu.packOk", "1");
      $("#packLockDlg").close(); setView("pack"); toast("เข้าหน้าสแกนแพ็คแล้ว", "ok");
      return true;
    }
    if (inp.value.length >= String(CFG.PACK_PIN).length) {
      $("#pklErr").hidden = false; drawPackDots(true);
      try { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); } catch (e) { /* iOS */ }
      setTimeout(() => { inp.value = ""; drawPackDots(); }, 450);
    }
    return false;
  }
  function bindPackLock() {
    const inp = $("#pklInput");
    $("#packLockDlg").addEventListener("keydown", (e) => { // PC keyboard / number pad
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); if (inp.value.length < 12) inp.value += e.key; }
      else if (e.key === "Backspace") { e.preventDefault(); inp.value = inp.value.slice(0, -1); }
      else return;
      $("#pklErr").hidden = true; drawPackDots();
      if (inp.value.length === String(CFG.PACK_PIN).length) tryPackLock();
    });
    $("#pklPad").addEventListener("click", (e) => {
      const b = e.target.closest("[data-k]"); if (!b) return;
      const k = b.dataset.k;
      if (k === "C") inp.value = ""; else if (k === "B") inp.value = inp.value.slice(0, -1); else if (inp.value.length < 12) inp.value += k;
      $("#pklErr").hidden = true; drawPackDots();
      if (inp.value.length === String(CFG.PACK_PIN).length) tryPackLock();
    });
    $("#packLockForm").addEventListener("submit", (e) => { e.preventDefault(); if (!tryPackLock() && $("#pklErr").hidden) { $("#pklErr").hidden = false; drawPackDots(true); } });
    $("#pklCancel").onclick = () => $("#packLockDlg").close();
  }

  // ---------- main menu side bar: groups fold, mini (icons only), size follows the top bar ----------
  const navMiniDefault = () => window.innerWidth <= 1180;
  function applyNavMini() {
    const v = LS.get("piu.navMini", null);
    document.documentElement.classList.toggle("nav-mini", v == null ? navMiniDefault() : !!v);
  }
  applyNavMini();
  function syncNavGroups() {
    // a group with no menu this user may open is hidden as a whole
    $$("#mainNav .nav-group").forEach((g) => { g.hidden = !g.querySelector("[data-view]:not([hidden])"); });
  }
  function initNav() {
    const top = $(".topbar");
    const closed = LS.get("piu.navClosed", []);
    $$("#mainNav .nav-group").forEach((g) => {
      const t = g.querySelector(".nav-gt");
      const set = (c) => { g.classList.toggle("closed", c); t.setAttribute("aria-expanded", String(!c)); };
      set(closed.includes(g.dataset.group));
      t.addEventListener("click", () => {
        set(!g.classList.contains("closed"));
        LS.set("piu.navClosed", $$("#mainNav .nav-group.closed").map((x) => x.dataset.group));
      });
    });
    // labels become tooltips when the bar is narrow
    $$("#mainNav [data-view]").forEach((b) => { const l = b.querySelector("span"); if (l && !b.title) b.title = l.textContent.trim(); });
    $("#navMini").addEventListener("click", () => {
      LS.set("piu.navMini", !document.documentElement.classList.contains("nav-mini"));
      applyNavMini();
    });
    const fit = () => { if (top) document.documentElement.style.setProperty("--top-h", top.offsetHeight + "px"); };
    fit();
    if (window.ResizeObserver && top) new ResizeObserver(fit).observe(top);
    window.addEventListener("resize", () => { if (LS.get("piu.navMini", null) == null) applyNavMini(); });
    syncNavGroups();
  }
  const viewOk = (v) => !S.user || API.can(S.user, "m_" + v);
  const firstView = () => ($$("#mainNav [data-view]").find((b) => viewOk(b.dataset.view)) || {}).dataset?.view;
  function setView(v) {
    if (v === "report" && !requireUser(() => setView("report"), "m_report")) return;
    if (!viewOk(v)) { toast(`${S.user.name} ไม่มีสิทธิ์เปิดเมนู ${API.PERM_LABEL["m_" + v] || v}`, "warn"); const f = firstView(); if (f && f !== v) setView(f); return; }
    if (v === "pack" && !packOk()) { openPackLock(); return; }
    S.view = v; LS.set("piu.view", v);
    if (v === "pack") setTimeout(() => $("#pkInput").focus(), 80);
    $$("#mainNav button").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
    $$("main > .view").forEach((sec) => sec.classList.remove("active"));
    if (v === "line") { (S.station ? $("#view-station") : $("#view-line")).classList.add("active"); }
    else { $("#view-" + v).classList.add("active"); }
    renderView();
    window.scrollTo({ top: 0 });
  }
  function renderView() {
    if (S.view === "plan") renderPlan();
    else if (S.view === "pack") renderPack();
    else if (S.view === "ng") renderNg();
    else if (S.view === "andon") renderAndon();
    else if (S.view === "report") loadReport();
    else if (S.view === "docs") renderDocs();
    else if (S.view === "team") loadTeam();
    else if (S.view === "history" && window.PIU_HIST) window.PIU_HIST.show();
    else if (S.view === "dash" && window.PIU_DASH) window.PIU_DASH.show();
    else if ((S.view === "skill" || S.view === "exam") && window.PIU_EXAM) window.PIU_EXAM.show(S.view);
    else if (S.view === "practice" && window.PIU_PRACTICE) window.PIU_PRACTICE.show();
  }

  // ---------- pareto helper ----------
  function pareto(el, obj, unit) {
    const rows = Object.entries(obj || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const max = rows.length ? rows[0][1] : 1;
    el.innerHTML = rows.length ? rows.map(([k, n]) => `<div class="p-row"><span class="lbl2" title="${esc(k)}">${esc(k)}</span><div class="p-track"><div class="p-fill" style="width:${(100 * n / max).toFixed(1)}%"></div></div><span class="n">${n}${unit || ""}</span></div>`).join("")
      : `<div class="empty">ไม่มีข้อมูล</div>`;
  }

  // ---------- OEE ----------
  // A = run time / planned time (planned = shift minus breaks, plus OT when used; run = planned minus Andon stops)
  // P = (ideal CT x output) / run time      Q = good first time / output      OEE = A x P x Q
  const toMin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const fmtHm = (m) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(Math.round(m % 60)).padStart(2, "0");
  function shiftWindows(st, isToday) {
    const sh = CFG.SHIFTS.find((x) => x.code === "D") || CFG.SHIFTS[0];
    const plan = st.plan, hourly = st.hourly || {};
    const start = toMin(sh.start), end = toMin(sh.end || "17:00");
    const useOt = !!(sh.ot && ((plan && plan.end && toMin(plan.end) > end) || Object.keys(hourly).some((h) => Number(h) >= Math.floor(toMin(sh.ot[0]) / 60) && hourly[h] > 0)));
    let win = [[start, end]];
    if (useOt) win.push([toMin(sh.ot[0]), toMin(plan && plan.end && toMin(plan.end) > toMin(sh.ot[0]) ? plan.end : sh.ot[1])]);
    (sh.breaks || []).forEach(([b0, b1]) => {
      const x0 = toMin(b0), x1 = toMin(b1);
      win = win.flatMap(([a, b]) => (x1 <= a || x0 >= b) ? [[a, b]] : [[a, x0], [x1, b]].filter(([p, q]) => q > p));
    });
    return { win, useOt, sh, endAll: Math.max(...win.map((w) => w[1])) };
  }
  function overlap(intervals, a, b) { return intervals.reduce((t, [x, y]) => t + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0); }
  function oeeCalc(st, model, date) {
    if (!st) return null;
    const isToday = date === API.ymd();
    const d = new Date(); const nowMin = isToday ? d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 : 24 * 60;
    const { win, useOt, endAll } = shiftWindows(st, isToday);
    const clipped = win.map(([a, b]) => [a, Math.min(b, nowMin)]).filter(([a, b]) => b > a);
    const planned = overlap(clipped, 0, 24 * 60);
    // union of all Andon stops (several stations down at once = one line stop)
    const stops = (((st.downtime || {}).list) || []).filter((x) => !x.date || x.date === date)
      .map((x) => [toMin(x.start), x.end ? toMin(x.end) : (isToday ? nowMin : endAll)]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
    const merged = [];
    stops.forEach(([a, b]) => { const l = merged[merged.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else merged.push([a, b]); });
    const down = merged.reduce((t, [a, b]) => t + overlap(clipped, a, b), 0);
    const run = Math.max(0, planned - down);
    const k = st.kpi || {};
    // pack scan: total = OK pieces + NG pieces, good = OK pieces
    const output = k.ngPcs != null ? (k.output || 0) + k.ngPcs : (k.output || 0);
    const good = k.ngPcs != null ? (k.output || 0) : k.good != null ? k.good : Math.round(output * (k.fpy == null ? 100 : k.fpy) / 100);
    const ct = modelObj(model).ct || (CFG.IDEAL_CT_SEC || {})[model] || 0; // Master sheet (Type MODEL, column CT) wins
    const ideal = ct * output / 60, idealGood = ct * good / 60;
    const A = planned > 0 ? run / planned : null;
    const P = run > 0 && ct ? ideal / run : null;
    const Q = output ? good / output : null;
    const oee = A != null && P != null && Q != null ? A * P * Q : null;
    return { A, P, Q, oee, planned, run, down, ideal, idealGood, output, good, ct, useOt, stops: merged.length,
      loss: { down, speed: Math.max(0, run - ideal), quality: Math.max(0, ideal - idealGood), good: Math.min(idealGood, planned) } };
  }
  const pctTxt = (v) => (v == null ? "–" : (Math.round(v * 1000) / 10).toFixed(1));
  const oeeCls = (v) => (v == null ? "" : v * 100 >= (CFG.OEE_TARGET || 85) ? "ok" : v >= 0.6 ? "warn" : "ng");
  function countUp(el, to, digits) {
    const from = Number(el.dataset.v || 0); el.dataset.v = to;
    if (to == null || isNaN(to)) { el.textContent = "–"; return; }
    const t0 = performance.now(), dur = 900;
    const step = (t) => { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = (from + (to - from) * e).toFixed(digits); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  // one OEE panel renderer for the plan page and the report page
  function renderOee(root, st, model, date) {
    const o = oeeCalc(st, model, date); if (!root) return o;
    const C = 2 * Math.PI * 80, ARC = 0.75; // 270-degree gauge
    const val = o && o.oee != null ? Math.min(1, o.oee) : 0;
    const tgt = (CFG.OEE_TARGET || 85) / 100;
    const mini = (key, label, en, v, detail) => {
      const c2 = 2 * Math.PI * 30, fill = v == null ? 0 : Math.min(1, v);
      return `<div class="oee-mini ${oeeCls(v)}"><svg viewBox="0 0 76 76"><circle cx="38" cy="38" r="30" class="om-bg"/><circle cx="38" cy="38" r="30" class="om-fg" style="stroke-dasharray:${c2.toFixed(1)};stroke-dashoffset:${(c2 * (1 - fill)).toFixed(1)}"/></svg>
        <div class="om-val mono">${pctTxt(v)}<small>%</small></div><div class="om-lbl"><b>${key}</b> ${label} <span class="en">${en}</span></div><div class="om-detail">${detail}</div></div>`;
    };
    if (!o || !o.planned) {
      root.innerHTML = `<div class="empty">ยังไม่ถึงเวลาทำงานของกะ · OEE จะเริ่มคำนวณเมื่อเริ่มกะ 08:00</div>`; return o;
    }
    const L = o.loss, tot = Math.max(o.planned, 1);
    const seg = (cls, v, label) => v > 0.5 ? `<div class="tb-seg ${cls}" style="flex:${v.toFixed(1)}" title="${label} ${Math.round(v)} นาที">${v / tot > (root.classList.contains("compact") ? 0.16 : 0.06) ? `<span>${label} ${Math.round(v)} น.</span>` : ""}</div>` : "";
    root.innerHTML = `
      <div class="oee-main ${oeeCls(o.oee)}">
        <svg viewBox="0 0 200 200" class="oee-gauge">
          <defs><linearGradient id="oeeGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent-2)"/></linearGradient></defs>
          <circle cx="100" cy="100" r="80" class="og-bg" style="stroke-dasharray:${(C * ARC).toFixed(1)} ${C.toFixed(1)}"/>
          <circle cx="100" cy="100" r="80" class="og-fg" style="stroke-dasharray:${(C * ARC * val).toFixed(1)} ${C.toFixed(1)}"/>
          <line x1="100" y1="12" x2="100" y2="32" class="og-tgt" transform="rotate(${(-135 + 270 * tgt).toFixed(1)} 100 100)"/>
        </svg>
        <div class="og-text"><div class="og-val mono"><span class="og-num">${pctTxt(o.oee)}</span><small>%</small></div><div class="og-lbl">OEE ${date === API.ymd() ? "ตอนนี้" : date}</div><div class="og-tgt-lbl">เป้า ${CFG.OEE_TARGET || 85}%</div></div>
      </div>
      <div class="oee-side">
        <div class="oee-minis">
          ${mini("A", "เดินไลน์", "Availability", o.A, `เดิน ${Math.round(o.run)} / ${Math.round(o.planned)} นาที${o.stops ? ` · หยุด ${o.stops} ครั้ง` : ""}`)}
          ${mini("P", "ความเร็ว", "Performance", o.P, o.ct ? `${o.output} ชิ้น × CT ${o.ct} วิ = ${Math.round(o.ideal)} นาที` : "ยังไม่ได้ตั้ง CT ของรุ่นนี้")}
          ${mini("Q", "คุณภาพ", "Quality", o.Q, `งานดี ${o.good} / ${o.output} ชิ้น`)}
        </div>
        <div class="timebar-wrap"><div class="tb-head"><b>เวลาผลิตตามแผน ${Math.round(o.planned)} นาที</b><span class="muted">${o.useOt ? "รวม OT" : "ไม่รวม OT"} · หักพัก 10:00, 12:00, 15:00</span></div>
          <div class="timebar">${seg("tb-good", L.good, "งานดี")}${seg("tb-q", L.quality, "NG")}${seg("tb-p", L.speed, "ช้ากว่า CT")}${seg("tb-a", L.down, "หยุดไลน์")}${L.good + L.quality + L.speed + L.down < 0.5 ? `<div class="tb-seg tb-empty" style="flex:1"><span>ยังไม่มีข้อมูล</span></div>` : ""}</div>
          <div class="tb-legend"><span><i class="tb-good"></i>งานดี</span><span><i class="tb-q"></i>เสียเวลาไปกับ NG</span><span><i class="tb-p"></i>ช้ากว่า CT มาตรฐาน</span><span><i class="tb-a"></i>หยุดไลน์ (Andon)</span></div>
        </div>
      </div>`;
    const fg = root.querySelector(".og-fg"); fg.style.strokeDasharray = `0 ${C.toFixed(1)}`;
    requestAnimationFrame(() => requestAnimationFrame(() => { fg.style.strokeDasharray = `${(C * ARC * val).toFixed(1)} ${C.toFixed(1)}`; }));
    const num = root.querySelector(".og-num"); num.dataset.v = root.dataset.last || 0; root.dataset.last = o.oee == null ? 0 : o.oee * 100;
    countUp(num, o.oee == null ? null : Math.round(o.oee * 1000) / 10, 1);
    return o;
  }

  // ---------- end-of-shift report (CSV that opens in Excel) ----------
  function shiftReportDue() {
    const sh = CFG.SHIFTS[0]; const d = new Date(); const m = d.getHours() * 60 + d.getMinutes();
    const ends = [toMin(sh.end)].concat(sh.ot ? [toMin(sh.ot[1])] : []);
    return ends.some((e) => m >= e && m < e + 90);
  }
  async function exportShiftReport(date) {
    date = date || API.ymd();
    try {
      toast("กำลังสร้างรายงานสิ้นกะ…");
      await API.flush();
      const [r, tr] = await Promise.all([API.report(S.model, date), API.exportRows(S.model, date).catch(() => ({ header: [], rows: [] }))]);
      const o = oeeCalc(r, S.model, date) || {};
      const k = r.kpi || {}; const p = r.plan;
      const pct = (v) => (v == null ? "-" : (Math.round(v * 1000) / 10) + "%");
      const L = [];
      L.push(["รายงานสิ้นกะ PIU Line / End-of-shift report"]);
      L.push(["รุ่น", S.model], ["วันที่", date], ["สร้างเมื่อ", API.ymd() + " " + API.hm()], ["ผู้ออกรายงาน", S.user ? S.user.name : "-"], [""]);
      L.push(["สรุป OEE"], ["OEE", pct(o.oee)], ["A เดินไลน์", pct(o.A), `เดิน ${Math.round(o.run || 0)} จาก ${Math.round(o.planned || 0)} นาที`],
        ["P ความเร็ว", pct(o.P), `${o.output || 0} ชิ้น x CT ${o.ct || "-"} วินาที`], ["Q คุณภาพ", pct(o.Q), `งานดี ${o.good || 0} จาก ${o.output || 0}`], ["เป้า OEE", (CFG.OEE_TARGET || 85) + "%"], [""]);
      L.push(["แผน vs ผลผลิต"], ["แผน", p ? p.target : "-"], ["ผลิตได้", k.output || 0], ["ส่วนต่าง", p ? (k.output || 0) - p.target : "-"], ["แพ็ค (กล่อง)", k.scans != null ? k.scans : (k.output || 0)], ["NG", k.ng || 0], ["FPY", k.fpy == null ? "-" : k.fpy + "%"], ["หยุดไลน์ (นาที)", Math.round(o.down || 0)], [""]);
      L.push(["ผลผลิตรายชั่วโมง"], ["ชั่วโมง", "ชิ้น"]);
      Object.keys(r.hourly || {}).sort().forEach((h) => L.push([h + ":00", r.hourly[h]]));
      L.push([""], ["สรุปรายสถานี"], ["สถานี", "OK", "NG", "First Piece"]);
      S.stations.forEach((s) => { const x = (r.stations || {})[s.code] || {}; L.push([s.code, x.ok || 0, x.ng || 0, x.fp ? x.fp.result + " " + x.fp.time : "ยังไม่ตรวจ"]); });
      L.push([""], ["อาการเสีย"], ["อาการ", "จำนวน"]);
      Object.entries(r.defects || {}).sort((a, b) => b[1] - a[1]).forEach(([d2, n]) => L.push([d2, n]));
      L.push([""], ["หยุดไลน์ / Andon"], ["สถานี", "เริ่ม", "จบ", "นาที", "สาเหตุ", "รายละเอียด"]);
      (((r.downtime || {}).list) || []).forEach((x) => L.push([x.station, x.start, x.end || "ยังไม่ปิด", x.minutes || 0, x.category, x.detail || ""]));
      L.push([""], ["รายการสแกนทั้งหมด"], tr.header || []);
      (tr.rows || []).forEach((row) => L.push(row));
      const csv = L.map((row) => row.map((v) => '"' + String(v == null ? "" : T(v)).replace(/"/g, '""') + '"').join(",")).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `PIU_ShiftReport_${S.model}_${date}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast("ดาวน์โหลดรายงานสิ้นกะแล้ว", "ok");
    } catch (e) { toast("สร้างรายงานไม่ได้: " + e.message, "ng"); }
  }

  // Production report as PDF (H9 style): all models of the day, printed through a hidden frame -> "Save as PDF"
  async function exportPdfReport(date) {
    date = date || API.ymd();
    if (!window.PIU_PDF) { toast("โหลดตัวสร้างรายงานไม่ได้ ลองรีเฟรชหน้าเว็บ", "ng"); return; }
    try {
      toast("กำลังสร้างรายงาน PDF…");
      await API.flush().catch(() => {});
      const reps = await Promise.all(S.models.map((m) => API.report(m.code, date).catch(() => null)));
      const tr = await API.exportRows("", date).catch(() => ({ header: [], rows: [] }));
      const H = tr.header || [], col = (n) => H.indexOf(n);
      const scans = (tr.rows || []).filter((r) => API.isPackSt(r[col("Station")])).map((r) => ({ time: r[col("Time")], model: r[col("Model")], result: r[col("Result")],
        qty: Number(r[col("Qty")]) || 1, remark: r[col("Remark")], name: r[col("Name")], serial: r[col("Serial")] }));
      const hourly = {}; let plan = null;
      reps.forEach((r) => { if (!r) return; Object.entries(r.hourly || {}).forEach(([h, v]) => (hourly[h] = (hourly[h] || 0) + v)); if (r.plan && (!plan || (r.plan.end || "") > (plan.end || ""))) plan = r.plan; });
      const sw = shiftWindows({ plan, hourly }, date === API.ymd());
      const d = new Date();
      const D = {
        date, isToday: date === API.ymd(), nowMin: d.getHours() * 60 + d.getMinutes(),
        generated: new Intl.DateTimeFormat(LOC, { day: "numeric", month: "short", year: "numeric" }).format(d) + " " + API.hm() + " น.",
        user: S.user ? S.user.name : "", line: CFG.LINE_NAME || "PIU Line", shiftName: (sw.sh.name || "กะเช้า") + ` ${sw.sh.start}–${sw.sh.end}` + (sw.useOt ? " + OT" : ""),
        target: CFG.OEE_TARGET || 85, win: sw.win, otWin: sw.useOt && sw.sh.ot ? sw.sh.ot.map(toMin) : null,
        models: S.models.map((m, i) => ({ code: m.code, short: m.short, ct: m.ct || (CFG.IDEAL_CT_SEC || {})[m.code] || 0, plan: reps[i] && reps[i].plan, report: reps[i], oee: reps[i] ? oeeCalc(reps[i], m.code, date) : null })),
        scans
      };
      const html = window.PIU_PDF.build(D);
      let f = $("#pdfFrame");
      if (f) f.remove();
      f = document.createElement("iframe"); f.id = "pdfFrame";
      f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
      document.body.appendChild(f);
      const doc = f.contentWindow.document; doc.open(); doc.write(html); doc.close();
      if (window.PIU_I18N) PIU_I18N.apply(doc);
      const oldTitle = document.title; document.title = `PIU-Production-Report_${date}`;
      await new Promise((r) => (doc.readyState === "complete" ? r() : f.addEventListener("load", r, { once: true })));
      try { await Promise.race([doc.fonts.ready, new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* ignore */ }
      f.contentWindow.focus(); f.contentWindow.print();
      setTimeout(() => (document.title = oldTitle), 1500);
      toast("เลือกเครื่องพิมพ์ \"บันทึกเป็น PDF / Save as PDF\" แล้วกดบันทึก", "ok");
    } catch (e) { toast("สร้างรายงาน PDF ไม่ได้: " + e.message, "ng"); }
  }

  // ======================= PACK SCAN (one scanner at the end of the line) =======================
  // Every scan = one packed box at the last station, counted as Qty pieces.
  const PK = { res: "OK" };
  const lastSt = () => API.packSt(); // ST.08 Packing (ST.07 while the Apps Script is still the old version)
  // pieces per scan: Master sheet (Type MODEL, column PackQty) wins, then this tablet's setting, then config.js
  const packQty = () => Math.max(1, Number(modelObj(S.model).packQty || LS.get("piu.packQty." + S.model, (CFG.PACK_QTY || {})[S.model] || 1)) || 1);
  const packLogKey = () => "piu.pack." + S.model + "." + API.ymd();
  const packPassedKey = () => "piu.passed." + S.model + "." + lastSt();
  function packGapLeft() { return Math.max(0, SC.GAP_SEC * 1000 - (Date.now() - Number(LS.get("piu.scanLast.PACK", 0)))); }
  function renderPackGap() {
    const el = $("#pkGap"); if (!el) return;
    const left = packGapLeft();
    el.classList.toggle("busy", left > 0);
    $("#pkGapFill").style.transform = `scaleX(${(left / (SC.GAP_SEC * 1000)).toFixed(3)})`;
    $("#pkGapText").textContent = left > 0 ? `กันเบิ้ล · ยิงกล่องถัดไปได้ใน ${Math.ceil(left / 1000)} วินาที` : "พร้อมสแกน · Ready";
    $("#pkInput").placeholder = left > 0 ? `รอ ${Math.ceil(left / 1000)} วินาที…` : "ยิงบาร์โค้ดกล่องที่แพ็คแล้ว";
    clearTimeout(renderPackGap._t);
    if (left > 0) renderPackGap._t = setTimeout(renderPackGap, 100);
  }
  function renderPack(bump) {
    if (!$("#view-pack")) return;
    $("#pkModels").innerHTML = S.models.map((m) => `<button class="${m.code === S.model ? "active" : ""}" data-model="${esc(m.code)}"><b>${esc(m.short || m.code)}</b><small>${esc(m.code)}</small></button>`).join("");
    if (document.activeElement !== $("#pkQty")) $("#pkQty").value = packQty();
    const fromSheet = !!modelObj(S.model).packQty;
    $("#pkQty").disabled = fromSheet; $("#pkQty").title = fromSheet ? "ตั้งจากชีต Master (คอลัมน์ PackQty) แก้ที่ชีต" : "ตั้งเฉพาะเครื่องนี้ · ตั้งให้ทุกเครื่องได้ที่ชีต Master คอลัมน์ PackQty";
    const c = planCalc();
    const actual = c.actual || 0, target = c.plan ? c.plan.target : 0;
    const pct = target ? Math.min(1, actual / target) : 0;
    const C = 2 * Math.PI * 92;
    $("#pkRing").style.strokeDasharray = `${(C * pct).toFixed(1)} ${C.toFixed(1)}`;
    $("#pkRingWrap").className = "pk-ring " + (!c.plan ? "" : c.actual - c.should >= 0 ? "ok" : "warn");
    const n = $("#pkActual");
    if (Number(n.dataset.v || -1) !== actual) { countUp(n, actual, 0); if (bump) { n.classList.remove("bump"); void n.offsetWidth; n.classList.add("bump"); } }
    $("#pkTarget").textContent = c.plan ? "/ " + target : "ยังไม่ตั้งแผน";
    $("#pkPct").textContent = c.plan ? Math.round(pct * 100) + "% ของแผน" : "กด ตั้งแผน เพื่อใส่เป้า";
    const gap = c.plan ? actual - c.should : null;
    $("#pkShould").textContent = c.plan ? c.should : "–";
    $("#pkGapNum").textContent = gap == null ? "–" : (gap > 0 ? "+" : "") + gap;
    $("#pkGapNum").className = "pk-stat-val " + (gap == null ? "" : gap >= 0 ? "ok" : "ng");
    $("#pkRate").textContent = c.plan ? c.rate.toFixed(1) : "–";
    $("#pkEta").textContent = c.plan ? c.eta : "–";
    renderOee($("#pkOee"), S.status, S.model, API.ymd());
    // hourly
    const hours = []; const from = c.plan ? c.sh : 8, to = c.plan ? (c.em > 0 ? c.eh : c.eh - 1) : 16;
    for (let h = from; h <= to; h++) hours.push(String(h).padStart(2, "0"));
    Object.keys(c.hourly || {}).forEach((h) => { if (!hours.includes(h)) hours.push(h); }); hours.sort();
    const nowH = String(new Date().getHours()).padStart(2, "0");
    const max = Math.max(c.perHour || 0, ...hours.map((h) => (c.hourly || {})[h] || 0), 1) * 1.15;
    $("#pkHourly").innerHTML = hours.map((h) => {
      const v = (c.hourly || {})[h] || 0, future = h > nowH, H = Number(h) * 60;
      const brk = ((CFG.SHIFTS[0] || {}).breaks || []).reduce((t, [b0, b1]) => t + Math.max(0, Math.min(toMin(b1), H + 60) - Math.max(toMin(b0), H)), 0) >= 50;
      const low = c.perHour && !future && !brk && h < nowH && v < c.perHour;
      return `<div class="hbar ${future ? "future" : low ? "low" : ""} ${brk ? "brk" : ""} ${h === nowH ? "now" : ""}">${brk ? `<div class="brk-lbl">พักเที่ยง</div>` : ""}${c.perHour && !brk ? `<div class="tgt" style="bottom:${(100 * c.perHour / max).toFixed(1)}%"></div>` : ""}<div class="v">${future ? "" : v}</div><div class="bar" style="height:${(100 * v / max).toFixed(1)}%"></div><div class="h">${h}:00</div></div>`;
    }).join("");
    // last scans on this tablet
    const log = LS.get(packLogKey(), []);
    const qn = API.queue().filter((j) => j.kind === "trace" && j.data.mode === "PACK").length;
    $("#pkQueued").hidden = !qn; $("#pkQueued").textContent = `เน็ตหลุด · เก็บในเครื่อง ${qn} รายการ รอส่ง`;
    $("#pkCount").textContent = `${log.filter((r) => r.result === "OK").length} กล่อง`;
    $("#pkFeed").innerHTML = log.length ? log.slice().reverse().slice(0, 12).map((r, i) =>
      `<li class="${i === 0 ? "fresh" : ""}"><span class="t">${esc(r.time)}</span><div><div class="s">${esc(r.serial)}</div><div class="sub">${r.model ? esc(r.model) + " · " : ""}${esc(r.name)} · ${r.qty} ชิ้น${r.remark ? " · " + esc(r.remark) : ""}</div></div><span class="badge ${r.queued ? "q" : r.result === "NG" ? "ng" : "ok"}">${r.queued ? "รอส่ง" : esc(r.result)}</span></li>`).join("")
      : `<li class="empty">ยังไม่มีการสแกนวันนี้ · ยิงบาร์โค้ดกล่องแรกได้เลย</li>`;
    $("#pkShiftEnd").hidden = !shiftReportDue();
    renderPackGap();
  }
  async function doPackScan(raw) {
    const serial = String(raw || "").replace(/[\x00-\x1f\x7f]/g, "").trim().toUpperCase();
    $("#pkInput").value = "";
    if (!serial) return;
    if (!requireUser()) return;
    if (serial.length < SC.MIN_LEN) { flash("warn", { title: "โค้ดสั้นเกินไป · ไม่นับ", sub: `${serial} (${serial.length} ตัว)`, extra: "ยิงบาร์โค้ดใหญ่ของกล่อง" }); beep(false); return; }
    const left = packGapLeft();
    if (left > 0) { flash("wait", { big: `รอ ${Math.ceil(left / 1000)} <small>วินาที</small>`, title: "ยิงเร็วเกินไป · ไม่นับ", sub: `กันเบิ้ล ${SC.GAP_SEC} วินาที` }); beep(false); return; }
    const remark = PK.res === "NG" ? ($("#pkDefect").value || "").trim() : "";
    if (PK.res === "NG" && !remark) { toast("เลือกอาการ NG ก่อน", "warn"); return; }
    // one barcode per model: the scan picks the model by itself (Master sheet, column Barcode)
    const known = S.models.filter((m) => (m.barcodes || []).length);
    const hit = known.find((m) => m.barcodes.includes(serial));
    if (known.length && !hit) {
      const admin = API.can(S.user, "model");
      flash("ng", { title: "ไม่รู้จักบาร์โค้ดนี้ · ไม่นับ", sub: serial, extra: admin ? "กดปุ่มใต้ช่องสแกน เพื่อผูกกับรุ่น" : "เรียก ADMIN มาผูกบาร์โค้ดกับรุ่น", sticky: !admin, ms: 2500 });
      beep(false); if (admin) showPackReg(serial); return;
    }
    hidePackReg();
    let switched = "";
    if (hit && hit.code !== S.model) { S.model = hit.code; LS.set("piu.model", S.model); renderModels(); switched = "เปลี่ยนเป็นรุ่น " + (hit.short || hit.code) + " · "; }
    if (SC.BLOCK_REPEAT && PK.res === "OK" && LS.get(packPassedKey(), {})[serial]) { flash("dup", { big: "ซ้ำ!", title: "กล่องนี้สแกนไปแล้ว · ไม่นับยอด", sub: serial }); beep(false); return; }
    const qty = packQty();
    LS.set("piu.scanLast.PACK", Date.now()); renderPackGap();
    const data = { serial, model: S.model, station: lastSt(), result: PK.res, remark, qty, mode: "PACK", empId: S.user.empId, name: S.user.name, shift: S.shift };
    // show the count at once: the scan is in the local queue before any network call; the sheet is synced in the background
    const sending = API.submit("trace", data);
    const mName = modelObj(S.model).short || S.model;
    const logRow = { serial, model: mName, result: PK.res, remark, qty, name: S.user.name, time: API.hm(), queued: true };
    LS.set(packLogKey(), LS.get(packLogKey(), []).concat(logRow).slice(-1000));
    if (S.statusRaw && S.statusRawModel === S.model) S.status = withQueued(S.statusRaw);
    const actual = (S.status && S.status.kpi && S.status.kpi.output) || 0;
    const p = S.status && S.status.plan;
    const extra = `ยอดวันนี้ ${actual}${p ? " / " + p.target : ""} ชิ้น`;
    const wasRes = PK.res;
    const boxNo = LS.get(packLogKey(), []).filter((r) => r.result === "OK").length;
    const hitPlan = !!(p && p.target && actual >= p.target && actual - qty < p.target);
    if (wasRes === "OK") { flash("ok", { big: `กล่องที่ ${boxNo}`, title: `${switched}${mName} · +${qty} ชิ้น`, extra: hitPlan ? `🎉 ครบแผนวันนี้แล้ว ${actual} / ${p.target} ชิ้น` : extra, confetti: hitPlan, ms: hitPlan ? 3000 : 1200 }); beep(true); }
    else { flash("ng", { big: "NG", title: `บันทึกงานเสีย · ${mName}`, sub: remark, extra }); beep(false); PK.res = "OK"; renderPackRes(); }
    renderPack(true);
    $("#pkInput").focus();
    sending.then(async (res) => {
      const log = LS.get(packLogKey(), []); const me = log.find((r) => r.serial === serial && r.time === logRow.time && r.queued);
      if (me && res.sent) { me.queued = false; LS.set(packLogKey(), log); }
      if (SC.BLOCK_REPEAT && wasRes === "OK" && !res.duplicate) { const m = LS.get(packPassedKey(), {}); m[serial] = API.ymd() + " " + API.hm(); const k = Object.keys(m); if (k.length > 5000) delete m[k[0]]; LS.set(packPassedKey(), m); }
      if (res.duplicate) { flash("dup", { big: "ซ้ำ!", title: "ไม่นับยอด", sub: (res.warnings || [])[0] || "สแกนไปแล้ว" }); beep(false); }
      else if (!res.sent) toast("เน็ตหลุด: เก็บยอดไว้ในเครื่องแล้ว จะส่งให้เองเมื่อเน็ตกลับมา", "warn");
      await refreshStatus(); renderPack();
    }).catch(async (e) => {
      // the server refused it (not a network drop): take the count back off and say why
      const log = LS.get(packLogKey(), []).filter((r) => !(r.serial === serial && r.time === logRow.time && r.queued)); LS.set(packLogKey(), log);
      LS.set("piu.scanLast.PACK", 0); renderPackGap();
      flash("ng", { title: "บันทึกไม่สำเร็จ · ยอดไม่นับ", sub: e.message, extra: "ยิงกล่องนี้ใหม่อีกครั้ง", sticky: true }); beep(false);
      await refreshStatus(); renderPack();
    });
    return;
    $("#pkInput").focus();
  }
  function renderPackRes() {
    $$("#pkRes button").forEach((b) => b.classList.toggle("active", b.dataset.res === PK.res));
    $("#pkDefectRow").hidden = PK.res !== "NG";
    if (PK.res === "NG") $("#pkDefect").innerHTML = `<option value="">เลือกอาการ NG…</option>` + defectList().map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
  }
  // ADMIN: an unknown box barcode is bound to a model in one tap (saved to Master, Type MODEL, column Barcode)
  function hidePackReg() { const b = $("#pkReg"); b.hidden = true; b.innerHTML = ""; }
  function showPackReg(code) {
    const b = $("#pkReg");
    b.innerHTML = `<span>บาร์โค้ด <b class="mono">${esc(code)}</b> ยังไม่ผูกกับรุ่นไหน · ผูกกับ:</span><span class="pk-reg-btns">` +
      S.models.map((m) => `<button type="button" class="${m.code === S.model ? "primary" : ""}" data-reg="${esc(m.code)}">${esc(m.short || m.code)} + นับกล่องนี้</button>`).join("") +
      `<button type="button" data-reg="">ยกเลิก</button></span>`;
    b.dataset.code = code; b.hidden = false;
  }
  async function bindBarcode(model, code) {
    const m = modelObj(model);
    $$("#pkReg button").forEach((x) => (x.disabled = true));
    try {
      const res = await API.submit("model", { empId: S.user.empId, name: S.user.name, model, barcode: code, short: m.short || model, desc: m.desc || "",
        ct: m.ct || (CFG.IDEAL_CT_SEC || {})[model] || "", packQty: packQty() });
      if (!res.sent) throw new Error("ยังส่งไม่ได้ (เน็ตหลุด) · จะส่งให้เองเมื่อเน็ตกลับมา แล้วยิงกล่องใหม่อีกครั้ง");
      // use it right away on this tablet; other tablets get it on their next refresh
      const row = S.master.find((r) => r.type === "MODEL" && r.model === model);
      if (row) row.barcode = res.barcode || code;
      else S.master.push({ type: "MODEL", model, item: m.short || model, criteria: m.desc || "", active: "TRUE", ct: m.ct || "", packQty: packQty(), barcode: res.barcode || code });
      applyMaster(); renderModels();
      hidePackReg(); toast(`ผูก ${code} กับ ${m.short || model} แล้ว (บันทึกในชีต Master)`, "ok");
      S.model = model; LS.set("piu.model", model);
      await doPackScan(code);
    } catch (e) {
      toast("ผูกบาร์โค้ดไม่ได้: " + e.message, "ng");
      $$("#pkReg button").forEach((x) => (x.disabled = false));
    }
  }
  function bindPack() {
    $("#pkReg").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-reg]"); if (!btn) return;
      if (!btn.dataset.reg) { hidePackReg(); $("#pkInput").focus(); return; }
      bindBarcode(btn.dataset.reg, $("#pkReg").dataset.code);
    });
    $("#pkForm").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(PK.autoT); doPackScan($("#pkInput").value); });
    // many USB scanners send no Enter at the end: count the scan once the keys stop coming.
    // scanner keys arrive a few ms apart -> short wait; slow hand typing -> longer wait
    const pkIn = $("#pkInput"); let lastKey = 0, fast = 0;
    pkIn.addEventListener("input", () => {
      const now = Date.now(), dt = now - lastKey; lastKey = now;
      fast = dt < 60 ? fast + 1 : 0;
      clearTimeout(PK.autoT);
      const v = pkIn.value.trim();
      if (v.length < (SC.MIN_LEN || 6)) return;
      // exact match with a barcode in Master -> count now, no waiting
      if (S.models.some((m) => (m.barcodes || []).includes(v.toUpperCase()))) { doPackScan(pkIn.value); return; }
      const wait = fast >= 3 ? (SC.AUTO_MS || 300) : (SC.AUTO_SLOW_MS || 1500);
      PK.autoT = setTimeout(() => { if (pkIn.value.trim()) doPackScan(pkIn.value); }, wait);
    });
    pkIn.addEventListener("keydown", (e) => {
      if (e.key === "Tab" && pkIn.value.trim()) { e.preventDefault(); clearTimeout(PK.autoT); doPackScan(pkIn.value); }
    });
    $("#pkModels").addEventListener("click", (e) => {
      const b = e.target.closest("[data-model]"); if (!b) return;
      S.model = b.dataset.model; LS.set("piu.model", S.model); renderModels(); S.status = null; refreshStatus().then(() => renderPack());
      $("#pkInput").focus();
    });
    $("#pkQty").addEventListener("change", () => { const v = Math.max(1, Math.min(999, Math.floor(Number($("#pkQty").value) || 1))); LS.set("piu.packQty." + S.model, v); $("#pkQty").value = v; toast(`${S.model}: 1 สแกน = ${v} ชิ้น`, "ok"); $("#pkInput").focus(); });
    $("#pkRes").addEventListener("click", (e) => { const b = e.target.closest("[data-res]"); if (!b) return; PK.res = b.dataset.res; renderPackRes(); if (PK.res === "OK") $("#pkInput").focus(); });
    $("#pkDefect").addEventListener("change", () => $("#pkInput").focus());
    $("#pkPlan").onclick = openPlan;
    $("#pkReport").onclick = () => exportShiftReport(API.ymd());
    $("#pkPdf").onclick = () => exportPdfReport(API.ymd());
    $("#pkShiftEndBtn").onclick = () => exportShiftReport(API.ymd());
    $("#pkFull").onclick = () => {
      const on = !document.body.classList.contains("kiosk");
      document.body.classList.toggle("kiosk", on);
      try { if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* ignore */ }
      $("#pkFull").textContent = on ? "ออกจากเต็มจอ" : "⛶ เต็มจอ";
      $("#pkInput").focus();
    };
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.body.classList.contains("kiosk")) { document.body.classList.remove("kiosk"); $("#pkFull").textContent = "⛶ เต็มจอ"; } });
    // the scanner types like a keyboard: send keys to the pack box whenever nothing else has focus
    document.addEventListener("keydown", (e) => {
      if (S.view !== "pack" || $("dialog[open]") || e.ctrlKey || e.altKey || e.metaKey) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (e.key.length === 1 || e.key === "Enter") $("#pkInput").focus();
    }, true);
    renderPackRes();
  }

  // ---------- PLAN ----------
  function planCalc() {
    const st = S.status || {}; const plan = st.plan; const hourly = st.hourly || {};
    const actual = (st.kpi && st.kpi.output) || 0;
    if (!plan) return { plan: null, actual, hourly };
    const [sh, sm] = (plan.start || "08:00").split(":").map(Number), [eh, em] = (plan.end || "17:00").split(":").map(Number);
    const spanMin = Math.max(60, (eh * 60 + em) - (sh * 60 + sm));
    const perHour = plan.perHour || Math.ceil(plan.target / (spanMin / 60));
    const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
    const elapsed = Math.min(spanMin, Math.max(0, nowMin - (sh * 60 + sm)));
    const should = Math.min(plan.target, Math.round(plan.target * elapsed / spanMin));
    const rate = elapsed > 0 ? actual / (elapsed / 60) : 0;
    let eta = "–";
    if (actual >= plan.target) eta = "ครบแล้ว ✓";
    else if (rate > 0) { const m = sh * 60 + sm + elapsed + Math.round((plan.target - actual) / rate * 60); eta = String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); }
    return { plan, actual, hourly, perHour, should, rate, eta, sh, eh, em };
  }
  function renderPlan() {
    const c = planCalc();
    $("#planSub").textContent = S.model + (c.plan ? ` · ${c.plan.start}–${c.plan.end} · ตั้งโดย ${c.plan.by || "-"}` : " · ยังไม่ได้ตั้งแผนวันนี้");
    $("#planActual").textContent = c.actual;
    const pct = c.plan ? Math.min(100, Math.round(100 * c.actual / c.plan.target)) : 0;
    $("#planPct").textContent = c.plan ? pct + "%" : "–";
    $("#planRing").style.strokeDashoffset = (326.7 * (1 - pct / 100)).toFixed(1);
    $("#planTarget").textContent = c.plan ? c.plan.target : "–";
    $("#planShould").textContent = c.plan ? c.should : "–";
    const gap = c.plan ? c.actual - c.should : null;
    $("#planGap").textContent = gap == null ? "–" : (gap > 0 ? "+" : "") + gap;
    $("#planGap").className = "kpi-val " + (gap == null ? "" : gap >= 0 ? "ok" : "ng");
    $("#planRing").style.stroke = gap == null || gap >= 0 ? "var(--ok)" : "var(--warn)";
    $("#planRate").textContent = c.plan ? c.rate.toFixed(1) : "–";
    $("#planEta").textContent = c.plan ? c.eta : "–";
    renderOee($("#oeePanel"), S.status, S.model, API.ymd());
    $("#shiftEndBanner").hidden = !shiftReportDue();
    $("#planQueued").hidden = !(S.status && S.status.queuedCount);
    $("#planQueued").textContent = S.status && S.status.queuedCount ? `รวม ${S.status.queuedCount} รายการที่ยังรอส่ง (เน็ตหลุด)` : "";
    // hourly bars
    const hours = [];
    const from = c.plan ? c.sh : 8, to = c.plan ? (c.em > 0 ? c.eh : c.eh - 1) : 17;
    for (let h = from; h <= to; h++) hours.push(String(h).padStart(2, "0"));
    Object.keys(c.hourly).forEach((h) => { if (!hours.includes(h)) hours.push(h); });
    hours.sort();
    const nowH = String(new Date().getHours()).padStart(2, "0");
    const max = Math.max(c.perHour || 0, ...hours.map((h) => c.hourly[h] || 0), 1) * 1.15;
    $("#hourlyChart").innerHTML = hours.map((h) => {
      const v = c.hourly[h] || 0, future = h > nowH;
      const low = c.perHour && !future && h < nowH && v < c.perHour;
      return `<div class="hbar ${future ? "future" : low ? "low" : ""}">
        ${c.perHour ? `<div class="tgt" style="bottom:${(100 * c.perHour / max).toFixed(1)}%"></div>` : ""}
        <div class="v">${future ? "" : v}</div><div class="bar" style="height:${(100 * v / max).toFixed(1)}%"></div><div class="h">${h}:00</div></div>`;
    }).join("");
  }
  function openPlan() {
    if (!requireUser(openPlan, "plan")) return;
    const p = S.status && S.status.plan;
    $("#planModel").textContent = S.model + " · " + API.ymd();
    $("#pTarget").value = p ? p.target : ""; $("#pPerHour").value = p && p.perHour ? p.perHour : "";
    if (p) { $("#pStart").value = p.start || "08:00"; $("#pEnd").value = p.end || "17:00"; }
    $("#planDlg").showModal();
  }
  async function savePlan(e) {
    e.preventDefault();
    const data = { date: API.ymd(), model: S.model, shift: S.shift, target: Number($("#pTarget").value), perHour: Number($("#pPerHour").value) || "", start: $("#pStart").value, end: $("#pEnd").value, empId: S.user.empId, name: S.user.name };
    try { const r = await API.submit("plan", data); $("#planDlg").close(); toast(r.sent ? "บันทึกแผนแล้ว" : "บันทึกในเครื่อง รอส่ง", r.sent ? "ok" : "warn"); refreshStatus(); }
    catch (err) { toast("บันทึกไม่สำเร็จ: " + err.message, "ng"); }
  }

  // ---------- NG / REWORK ----------
  let ngCurrent = null, ngResult = "REPAIRED";
  // who was at that station when the NG was recorded (staff.js)
  const ngWho = (n) => { const w = window.PIU_STAFF.whoAt(n.station, n.time); return w ? `<div class="sub">คนประจำสถานี <span translate="no">${esc(w)}</span></div>` : ""; };
  function renderNg() {
    const all = (S.status && S.status.ngList) || [];
    const list = S.ngFilter === "open" ? all.filter((n) => !n.repair) : all;
    $("#ngCount").textContent = list.length + " รายการ";
    $("#ngList").innerHTML = list.length ? list.map((n, i) => {
      const r = n.repair; const badge = r ? (r.result === "REPAIRED" ? `<span class="badge ok">ซ่อมแล้ว</span>` : r.result === "SCRAP" ? `<span class="badge ng">Scrap</span>` : `<span class="badge q">Hold</span>`) : `<span class="badge ng">รอซ่อม</span>`;
      return `<li class="clickable" data-ng="${all.indexOf(n)}"><span class="t">${esc(n.time)}</span><div><div class="s">${esc(n.serial)}</div><div class="sub">${esc(n.station)} · ${esc(n.remark || "-")}${r ? " → " + esc(r.action || r.defect) : ""}</div>${ngWho(n)}</div>${badge}</li>`;
    }).join("") : `<li class="empty">${S.ngFilter === "open" ? "ไม่มีงานรอซ่อม 👍" : "วันนี้ไม่มีงาน NG"}</li>`;
    pareto($("#pareto"), S.status && S.status.defects);
  }
  function openNgDlg(n) {
    if (!requireUser(() => openNgDlg(n), "ng")) return;
    ngCurrent = n; ngResult = "REPAIRED";
    $("#ngInfo").textContent = `${n.serial} · ${n.station} · ${n.time}`;
    const defs = defectList();
    $("#ngDefects").innerHTML = defs.map((d) => `<button type="button" data-v="${esc(d)}" class="${n.remark === d ? "sel" : ""}">${esc(d)}</button>`).join("");
    $("#ngDefectOther").value = defs.includes(n.remark) ? "" : (n.remark || "");
    $("#ngCause").value = ""; $("#ngAction").value = "";
    $$("#ngForm .res").forEach((b) => b.classList.toggle("active", b.dataset.r === "REPAIRED"));
    $("#ngDlg").showModal();
  }
  async function saveNg(e) {
    e.preventDefault();
    const sel = $("#ngDefects button.sel");
    const defect = $("#ngDefectOther").value.trim() || (sel ? sel.dataset.v || sel.textContent : "");
    if (!defect) { toast("เลือกอาการเสีย", "warn"); return; }
    const data = { serial: ngCurrent.serial, model: S.model, station: ngCurrent.station, defect, cause: $("#ngCause").value.trim(), action: $("#ngAction").value.trim(), result: ngResult, empId: S.user.empId, name: S.user.name };
    try { const r = await API.submit("ng", data); $("#ngDlg").close(); toast(r.sent ? "บันทึกการซ่อมแล้ว" : "บันทึกในเครื่อง รอส่ง", r.sent ? "ok" : "warn"); refreshStatus(); }
    catch (err) { toast("บันทึกไม่สำเร็จ: " + err.message, "ng"); }
  }

  // ---------- ANDON ----------
  let andonStation = null;
  function andonOf(code) { return ((S.status && S.status.andon) || []).find((a) => a.station === code) || null; }
  function renderAndon() {
    $("#andonGrid").innerHTML = S.stations.map((s) => {
      const a = andonOf(s.code); const info = stationInfo(s.code);
      return a ? `<button class="andon-card on${andonLate(a) ? " late" : ""}" data-andon-st="${s.code}" data-late-since="${esc(a.date)}|${esc(a.start)}"><div class="st-code">${s.code}</div><div class="timer" data-since="${esc(a.date)}|${esc(a.start)}">${fmtMin(minutesSince(a.date, a.start))}</div><small>${esc(a.category)}${a.detail ? " · " + esc(a.detail) : ""}</small><small>แตะเพื่อปิด</small></button>`
        : `<button class="andon-card" data-andon-st="${s.code}"><div class="st-code">${s.code}</div><small>${esc(info.name)}</small><small class="muted">แตะเพื่อเรียก</small></button>`;
    }).join("");
    const dt = (S.status && S.status.downtime) || { minutes: 0, list: [] };
    const openMin = ((S.status && S.status.andon) || []).reduce((t, a) => t + minutesSince(a.date, a.start), 0);
    $("#dtTotal").textContent = dt.minutes + openMin;
    $("#dtList").innerHTML = dt.list.length ? dt.list.slice().reverse().map((d) => `<li><span class="t">${esc(d.start)}</span><div><div class="s">${esc(d.station)} · ${esc(d.category)}</div><div class="sub">${esc(d.detail || "")} ${esc(d.by || "")}${d.closedBy ? " → " + esc(d.closedBy) : ""}</div></div><span class="badge ${d.end ? "q" : "ng"}">${d.end ? d.minutes + " น." : "เปิดอยู่"}</span></li>`).join("")
      : `<li class="empty">วันนี้ยังไม่มีการหยุดไลน์</li>`;
    const byCat = {}; dt.list.forEach((d) => (byCat[d.category] = (byCat[d.category] || 0) + (d.end ? d.minutes : minutesSince(d.date, d.start))));
    pareto($("#dtPareto"), byCat, " น.");
  }
  function andonTap(code) {
    if (!requireUser(() => andonTap(code))) return;
    const a = andonOf(code);
    if (a) { closeAndon(code, a); return; }
    andonStation = code;
    $("#andonSt").textContent = code;
    $("#andonCats").innerHTML = andonList().map((c) => `<button type="button" data-v="${esc(c)}">${esc(c)}</button>`).join("");
    $("#andonDetail").value = "";
    $("#andonDlg").showModal();
  }
  async function openAndon(e) {
    e.preventDefault();
    const sel = $("#andonCats button.sel");
    if (!sel) { toast("เลือกสาเหตุ", "warn"); return; }
    const data = { id: API.uid(), model: S.model, station: andonStation, category: sel.dataset.v || sel.textContent, detail: $("#andonDetail").value.trim(), empId: S.user.empId, name: S.user.name };
    try {
      const r = await API.submit("andon_open", data); $("#andonDlg").close(); beep(false);
      toast(r.sent ? `เรียก Andon ${andonStation} แล้ว` : "บันทึกในเครื่อง รอส่ง", "ng");
      if (!r.sent) addLocalAndon(data);
      refreshStatus();
    } catch (err) { toast("เรียกไม่สำเร็จ: " + err.message, "ng"); }
  }
  function addLocalAndon(d) { // show an offline andon right away
    S.status = S.status || {}; S.status.andon = (S.status.andon || []).concat({ id: d.id, station: d.station, category: d.category, detail: d.detail, date: API.ymd(), start: API.hm(), by: d.name });
    renderLine();
  }
  const ANDON_FIX = [
    [/วัสดุ|ชิ้นส่วน/, ["เติมวัสดุแล้ว", "รับชิ้นส่วนจากสโตร์แล้ว", "ใช้ชิ้นส่วนสำรอง"]],
    [/เครื่องมือ|เครื่องจักร/, ["เปลี่ยนเครื่องมือใหม่", "ช่างซ่อมเสร็จแล้ว", "ปรับตั้งค่าใหม่"]],
    [/คุณภาพ/, ["คัดแยกงาน NG แล้ว", "Rework เรียบร้อย", "QC ตรวจผ่านแล้ว"]],
    [/ทดสอบ/, ["รีสตาร์ทตู้ทดสอบ", "ตรวจสาย / หัวต่อทดสอบแล้ว", "ช่างแก้ไขแล้ว"]],
    [/หัวหน้า|ช่าง/, ["หัวหน้ามาแก้ไขแล้ว", "ช่างมาแก้ไขแล้ว"]],
    [/ปลอดภัย/, ["แก้ไขจุดเสี่ยงแล้ว", "จป. ตรวจแล้ว"]]
  ];
  function andonFixes(cat) {
    const hit = ANDON_FIX.find(([re]) => re.test(cat || ""));
    return (hit ? hit[1] : []).concat(["แก้ไขเรียบร้อย กลับมาผลิตปกติ"]);
  }
  async function closeAndon(code, a) {
    const mins = minutesSince(a.date, a.start);
    const note = await PIU_DLG.ask({
      title: `ปิด Andon ${code}`, tone: "ng", icon: "🚨",
      meta: [["สถานี", `${code} · ${stationInfo(code).name || ""}`], ["สาเหตุ", a.category], ["เรียกเมื่อ", `${a.start || "-"} · ${fmtMin(mins)}`], ["รายละเอียด", a.detail || ""], ["ผู้เรียก", a.by || ""]],
      input: { label: "แก้ไขอย่างไร?", placeholder: "พิมพ์วิธีแก้ หรือแตะปุ่มด้านบน", chips: andonFixes(a.category), multiline: true },
      ok: "✓ ยืนยันปิด Andon", okTone: "ok", cancel: "ยกเลิก"
    });
    if (note === null) return;
    try {
      const r = await API.submit("andon_close", { id: a.id, station: code, detail: note, empId: S.user.empId, name: S.user.name });
      toast(r.sent ? `ปิด Andon ${code}${r.minutes != null ? " · หยุด " + r.minutes + " นาที" : ""}` : "บันทึกในเครื่อง รอส่ง", "ok"); beep(true);
      if (!r.sent && S.status) { S.status.andon = (S.status.andon || []).filter((x) => x.station !== code); renderLine(); }
      refreshStatus();
    } catch (err) { toast("ปิดไม่สำเร็จ: " + err.message, "ng"); }
  }

  // ---------- REPORT ----------
  async function loadReport() {
    const date = $("#repDate").value || API.ymd(); $("#repDate").value = date;
    $("#repSub").textContent = S.model + " · " + date + " · กำลังโหลด…";
    try { S.report = await API.report(S.model, date); } catch (e) { $("#repSub").textContent = "โหลดไม่ได้: " + e.message; return; }
    const r = S.report, k = r.kpi || {};
    $("#repSub").textContent = S.model + " · " + date + (r.fromCache ? " · (ข้อมูลในเครื่อง)" : "");
    renderOee($("#repOee"), r, S.model, date);
    const dtMin = (r.downtime && r.downtime.minutes) || 0;
    $("#repKpis").innerHTML = [["แพ็ค (กล่อง)", k.scans != null ? k.scans : (k.output || 0), ""], ["ผลิตเสร็จ (ชิ้น)", k.output || 0, "ok"], ["NG", k.ng || 0, "ng"], ["FPY", k.fpy == null ? "–" : k.fpy + "%", ""], ["หยุดไลน์ (นาที)", dtMin, dtMin ? "ng" : ""], ["OEE", (() => { const o = oeeCalc(r, S.model, date); return o && o.oee != null ? pctTxt(o.oee) + "%" : "–"; })(), oeeCls((oeeCalc(r, S.model, date) || {}).oee)]]
      .map(([l, v, c]) => `<div class="kpi"><div class="kpi-label">${l}</div><div class="kpi-val ${c}">${v}</div></div>`).join("");
    // one scan point (ST.08 Packing): no per-station OK count; pack NG made before ST.08 existed sits at ST.07
    const ngOf = (c) => c === API.PACK_ST ? ((r.stations[c] || {}).ng || 0) + ((r.stations["ST.07"] || {}).ng || 0) : c === "ST.07" ? 0 : ((r.stations[c] || {}).ng || 0);
    $("#repTable").innerHTML = `<tr><th>สถานี</th><th>ชื่อ</th><th>First Piece</th><th>NG</th><th>หยุดไลน์</th></tr>` + S.stations.map((s) => {
      const x = r.stations[s.code] || {}; const dt = ((r.downtime && r.downtime.list) || []).filter((d) => d.station === s.code).reduce((t, d) => t + (d.minutes || 0), 0);
      const pk = s.code === API.PACK_ST ? ` <span class="muted">· แพ็ค ${k.scans || 0} กล่อง / ${k.output || 0} ชิ้น</span>` : "";
      return `<tr><td class="mono">${s.code}</td><td>${esc(stationInfo(s.code).name)}${pk}</td><td>${x.fp ? `<span class="badge ${x.fp.result === "OK" ? "ok" : "ng"}">${x.fp.result}</span> ${esc(x.fp.time)} ${esc(x.fp.name)}` : "<span class='muted'>ยังไม่ตรวจ</span>"}</td><td class="num">${ngOf(s.code)}</td><td class="num">${dt ? dt + " น." : "–"}</td></tr>`;
    }).join("");
    $("#repDaily").innerHTML = CFG.SHIFTS.map((sh) => { const d = r.daily && r.daily[sh.code]; return `<div class="tl-row"><span class="st">${esc(sh.name)}</span><div>${d ? `${esc(d.time)} · ${esc(d.name)}${d.ngItems && d.ngItems.length ? `<ul class="rep-list">${d.ngItems.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` : "<span class='muted'>ยังไม่ได้ตรวจ</span>"}</div><span class="badge ${d ? (d.ng ? "ng" : "ok") : "q"}">${d ? (d.ng ? "NG " + d.ng : "OK") : "–"}</span></div>`; }).join("");
    const fpNg = r.fpNg || {};
    $("#repFp").innerHTML = Object.keys(fpNg).length ? Object.entries(fpNg).map(([st, items]) => `<div class="tl-row"><span class="st">${esc(st)}</span><ul class="rep-list">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><span class="badge ng">NG</span></div>`).join("") : `<div class="empty">ไม่มีหัวข้อที่ไม่ผ่าน</div>`;
    pareto($("#repDefects"), r.defects);
    const dl = (r.downtime && r.downtime.list) || [];
    $("#repDowntime").innerHTML = dl.length ? dl.map((d) => `<div class="tl-row"><span class="st">${esc(d.station)}</span><div>${esc(d.start)}–${esc(d.end || "…")} · ${esc(d.category)}<div class="muted">${esc(d.detail || "")}</div></div><span class="badge q">${d.minutes || 0} น.</span></div>`).join("") : `<div class="empty">ไม่มีการหยุดไลน์</div>`;
  }
  async function exportCsv() {
    const date = $("#repDate").value || API.ymd();
    try {
      const r = await API.exportRows(S.model, date);
      const csv = [r.header].concat(r.rows).map((row) => row.map((v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"').join(",")).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `PIU_Traceability_${S.model}_${date}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(`ส่งออก ${r.rows.length} แถว`, "ok");
    } catch (e) { toast("ส่งออกไม่ได้: " + e.message, "ng"); }
  }

  // ---------- DOCUMENTS ----------
  // ---------- documents (any DocType) ----------
  const DOC_TYPES = {
    OWS: { th: "OWS ขั้นตอนการทำงาน", en: "Operator Work Sheet", c: "ows" },
    DRILL: { th: "OWS เจาะรู (ก่อน ST.01)", en: "Drilling pre-process", c: "ows" },
    WI: { th: "Work Instruction", en: "WI", c: "wi" },
    FP: { th: "First Piece Checklist", en: "First Piece", c: "fp" },
    OK1ST: { th: "OK First Part", en: "OK 1st Part / Reverse FMEA", c: "ok" },
    TESTPARAM: { th: "Testing Parameter", en: "Test parameter check sheet", c: "test" },
    MANUAL: { th: "คู่มือเครื่อง / อุปกรณ์", en: "Manual", c: "man" },
    CPK: { th: "CPK เครื่องมือขันแรงบิด", en: "CPK Torque Tool", c: "cpk" },
    DAILY: { th: "ใบตรวจเช็คประจำวัน", en: "Daily check sheet", c: "daily" },
    SAFETY: { th: "ป้ายเตือน / ความปลอดภัย", en: "Safety", c: "safe" },
    EQUIP: { th: "อุปกรณ์ / เครื่องมือ", en: "Equipment list", c: "eq" },
    WIRING: { th: "Wiring diagram / ผังการเดินสาย", en: "Wiring", c: "flow" },
    FLOW: { th: "Flow chart / ลำดับงาน", en: "Process flow", c: "flow" },
    PFMEA: { th: "PFMEA / Control Plan", en: "PFMEA", c: "fmea" }
  };
  const docTypeOf = (d) => String(d.docType || "OWS").toUpperCase().trim() || "OWS";
  const docLabel = (t) => (DOC_TYPES[t] || { th: t, en: "" });
  const typeOrder = (t) => { const i = Object.keys(DOC_TYPES).indexOf(t); return i < 0 ? 99 : i; };
  // newest Rev per type + model + station + language
  function latestDocs(list) {
    list = list.slice().sort((a, b) => typeOrder(docTypeOf(a)) - typeOrder(docTypeOf(b)) || String(nStation(a.station)).localeCompare(String(nStation(b.station))) || String(a.lang).localeCompare(String(b.lang)) || (revNum(b.rev) - revNum(a.rev)) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const seen = new Set();
    return list.filter((d) => { const k = [docTypeOf(d), nModel(d.model), nStation(d.station), nLang(d.lang)].join("|"); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  function docCard(d) {
    const t = docTypeOf(d), L = docLabel(t), lang = nLang(d.lang);
    const st = !String(d.station || "").trim() || d.station === "*" ? "ทุกสถานี" : nStation(d.station);
    return `<a class="doc-card" href="${esc(d.url)}" target="_blank" rel="noopener">
        <div class="doc-ico t-${esc((DOC_TYPES[t] || {}).c || "x")}">${esc(lang || "PDF")}</div>
        <div><b>${esc(L.th)} · ${esc(st)}</b><span>${esc([d.docNo, d.rev, d.updatedAt && String(d.updatedAt).slice(0, 10)].filter(Boolean).join(" · "))}</span></div></a>`;
  }
  function docSections(list) {
    const groups = {};
    list.forEach((d) => { (groups[docTypeOf(d)] = groups[docTypeOf(d)] || []).push(d); });
    return Object.keys(groups).sort((a, b) => typeOrder(a) - typeOrder(b)).map((t) =>
      `<section class="doc-sec"><h4>${esc(docLabel(t).th)} <span class="en">${esc(docLabel(t).en)}</span><em>${groups[t].length}</em></h4><div class="doc-grid">${groups[t].map(docCard).join("")}</div></section>`).join("");
  }
  const usable = (d) => d.url && isActive(d) && anyOr(d.model, nModel, S.model);
  function renderStationDocs() {
    const list = latestDocs(S.docs.filter((d) => usable(d) && docTypeOf(d) !== "OWS" && anyOr(d.station, nStation, S.station)));
    $("#stDocCount").hidden = !list.length; $("#stDocCount").textContent = list.length;
    $("#stDocGrid").innerHTML = list.length ? docSections(list)
      : `<div class="empty">ยังไม่มีเอกสารอื่นสำหรับ ${esc(S.model)} / ${esc(S.station)}<br>อัปโหลดไฟล์ไป Google Drive แล้วรัน syncDocIndex (ดูคู่มือ)</div>`;
  }
  function renderDocs() {
    const q = ($("#docSearch").value || "").trim().toLowerCase();
    const all = latestDocs(S.docs.filter(usable));
    const types = [...new Set(all.map(docTypeOf))].sort((a, b) => typeOrder(a) - typeOrder(b));
    if (S.docType && !types.includes(S.docType)) S.docType = "";
    $("#docTypes").innerHTML = types.length > 1 ? [`<button data-t="" class="${S.docType ? "" : "active"}">ทั้งหมด <em>${all.length}</em></button>`]
      .concat(types.map((t) => `<button data-t="${esc(t)}" class="${S.docType === t ? "active" : ""}">${esc(docLabel(t).th)} <em>${all.filter((d) => docTypeOf(d) === t).length}</em></button>`)).join("") : "";
    const list = all.filter((d) => (!S.docType || docTypeOf(d) === S.docType) && (!S.docLang || !nLang(d.lang) || nLang(d.lang) === S.docLang))
      .filter((d) => !q || [d.station, d.lang, d.docType, docLabel(docTypeOf(d)).th, docLabel(docTypeOf(d)).en, d.docNo, d.rev].join(" ").toLowerCase().includes(q));
    $("#docGrid").innerHTML = list.length ? docSections(list)
      : `<div class="empty">ยังไม่มีเอกสารในชีต DocIndex สำหรับ ${esc(S.model)}<br>อัปโหลดไฟล์ไป Google Drive แล้วรัน syncDocIndex (ดูคู่มือ)</div>`;
  }

  // ---------- team / skill matrix ----------
  // short summary of what each role may do (from the role permissions, not counting menus)
  function roleSummary(r) {
    if (r === "ADMIN") return "ได้ทุกสิทธิ์เสมอ (ทุกเมนู + ตั้งค่าระบบ + ตั้งค่าสิทธิ์)";
    const list = API.rolePermList(r);
    const menus = list.filter((k) => k.startsWith("m_")).length, acts = list.filter((k) => !k.startsWith("m_"));
    return `เห็น ${menus}/${API.PERM_KEYS.filter((k) => k.startsWith("m_")).length} เมนู · ` + (acts.length ? acts.map((k) => API.PERM_LABEL[k]).join(", ") : "ดูอย่างเดียว");
  }
  const ROLE_SORT = ["ADMIN", "LEADER", "QC", "OP"];
  async function loadTeam(force) {
    $("#roleLegend").innerHTML = ["OP", "LEADER", "QC", "ADMIN"].map((r) => `<div><b><span class="role-tag r-${r}">${r}</span> ${esc(API.ROLE_TH[r])}</b>${esc(roleSummary(r))}</div>`).join("");
    if (!S.team || force) {
      $("#teamTable").innerHTML = `<tr><td class="empty">กำลังโหลด...</td></tr>`;
      try { S.team = (await API.users()).users || []; }
      catch (e) { $("#teamTable").innerHTML = `<tr><td class="empty">โหลดรายชื่อไม่ได้: ${esc(e.message)}<br>ต้องอัปเดต Code.gs ใน Apps Script เป็นเวอร์ชันล่าสุดก่อน</td></tr>`; return; }
    }
    const sts = S.stations.map((x) => x.code);
    const isAdmin = API.can(S.user, "user");
    $("#teamFirst").hidden = S.team.length > 0;
    $("#teamAdd").hidden = !(isAdmin || !S.team.length);
    $("#teamPerm").hidden = !(S.user && API.normRole(S.user.role) === "ADMIN");
    const me = S.user && S.team.find((t) => String(t.empId) === String(S.user.empId));
    if (me && (me.perms || "") !== (S.user.perms || "")) { S.user = API.normUser(Object.assign({}, S.user, { perms: me.perms || "" })); LS.set("piu.user", S.user); renderUser(); }
    const rows = S.team.map(API.normUser).sort((a, b) => ROLE_SORT.indexOf(a.role) - ROLE_SORT.indexOf(b.role) || String(a.empId).localeCompare(String(b.empId)));
    $("#teamTable").innerHTML = `<thead><tr><th>รหัส</th><th>ชื่อ</th><th>Role</th>${sts.map((c) => `<th>${esc(c)}</th>`).join("")}<th>อบรมเมื่อ</th></tr></thead><tbody>` +
      (rows.length ? rows.map((u) => `<tr class="${u.active === false ? "off" : ""} ${isAdmin ? "editable" : ""}" data-emp="${esc(u.empId)}"><td class="mono">${esc(u.empId)}</td><td>${esc(u.name)}${u.hasPin === false && u.active !== false ? `<span class="tag-nopin">ยังไม่ตั้งรหัส</span>` : ""}</td><td><span class="role-tag r-${u.role}">${u.role}</span>${u.role !== "ADMIN" && API.parsePerms(u.perms) ? `<span class="tag-custom" title="กำหนดสิทธิ์เฉพาะคน">กำหนดเอง</span>` : ""}</td>` +
        sts.map((c) => API.canStation(u, c) ? `<td class="yes">✓</td>` : `<td class="no">·</td>`).join("") + `<td class="mono">${esc(u.trainedDate || "")}</td></tr>`).join("")
        : `<tr><td colspan="${sts.length + 4}" class="empty">ยังไม่มีรายชื่อในชีต Users</td></tr>`) + "</tbody>";
  }

  // ---------- add / edit user (ADMIN, or the first ADMIN while the list is empty) ----------
  let userEdit = null;
  function openUserDlg(u) {
    const first = !(S.team || []).length;
    if (!first && !requireUser(() => openUserDlg(u), "user")) return;
    userEdit = u ? API.normUser(u) : { empId: "", name: "", role: first ? "ADMIN" : "OP", stations: ["ALL"], trainedDate: "", active: true, position: "" };
    userEdit.custom = API.parsePerms(userEdit.perms); // null = follow the role
    $("#userDlgTitle").textContent = u ? "แก้ไขพนักงาน" : first ? "สร้างผู้ดูแลระบบคนแรก" : "เพิ่มพนักงาน";
    $("#uId").value = userEdit.empId; $("#uId").readOnly = !!u; $("#uName").value = userEdit.name || "";
    $("#uTrained").value = String(userEdit.trainedDate || "").slice(0, 10);
    $("#userErr").hidden = true;
    $("#uResetBox").hidden = !u; $("#uResetPin").checked = false;
    renderUserDlg();
    $("#userDlg").showModal(); setTimeout(() => (u ? $("#uName") : $("#uId")).focus(), 50);
  }
  function renderUserDlg() {
    const first = !(S.team || []).length;
    $$("#uRole button").forEach((b) => { b.classList.toggle("active", b.dataset.r === userEdit.role); b.disabled = first && b.dataset.r !== "ADMIN"; });
    $$("#uActive button").forEach((b) => b.classList.toggle("active", (b.dataset.a === "Y") === (userEdit.active !== false)));
    const pos = (window.PIU_EXAM && window.PIU_EXAM.positions()) || [];
    const posList = pos.length ? pos.map((p) => ({ key: p.key, name: p.name })) : [{ key: "OP", name: "พนักงานประกอบ" }, { key: "TECH", name: "ช่างเทคนิคไฟฟ้า" }, { key: "QC", name: "QC" }, { key: "LEADER", name: "หัวหน้าไลน์" }];
    if (userEdit.position && !posList.some((p) => p.key === userEdit.position)) posList.push({ key: userEdit.position, name: userEdit.position });
    $("#uPosition").innerHTML = `<button type="button" data-pos="" class="${!userEdit.position ? "on" : ""}">ไม่ระบุ</button>` +
      posList.map((p) => `<button type="button" data-pos="${esc(p.key)}" class="${userEdit.position === p.key ? "on" : ""}">${esc(p.name)}</button>`).join("");
    // permissions: follow the role, or a personal set ("รีเซ็ตตาม Role" goes back)
    const adm = userEdit.role === "ADMIN";
    $("#uPermBox").hidden = first;
    $("#uPermReset").hidden = adm || !userEdit.custom;
    $("#uPermMode").className = "perm-mode" + (userEdit.custom && !adm ? " custom" : "");
    $("#uPermMode").textContent = adm ? "ADMIN ได้ทุกสิทธิ์" : userEdit.custom ? "กำหนดเฉพาะคนนี้" : "ตาม Role " + userEdit.role;
    $("#uPermGrid").innerHTML = permGridHtml(adm ? API.PERM_KEYS : userEdit.custom || API.rolePermList(userEdit.role), adm);
    const all = userEdit.stations.includes("ALL");
    $("#uStations").innerHTML = `<button type="button" data-st="ALL" class="${all ? "on" : ""}">ทุกสถานี</button>` +
      S.stations.map((x) => `<button type="button" data-st="${esc(x.code)}" class="${!all && userEdit.stations.includes(x.code) ? "on" : ""}">${esc(x.code)}</button>`).join("");
  }
  async function saveUser(e) {
    e.preventDefault();
    const x = { empId: $("#uId").value.trim(), name: $("#uName").value.trim(), role: userEdit.role, stations: userEdit.stations.length ? userEdit.stations : ["ALL"],
                trainedDate: $("#uTrained").value, active: userEdit.active !== false, resetPin: !!userEdit.empId && $("#uResetPin").checked, position: userEdit.position || "" };
    // a personal set equal to the role's is stored as "follow the role", so later role changes still reach this person
    const c = userEdit.custom, rp = API.rolePermList(x.role);
    x.perms = x.role === "ADMIN" || !c || (c.length === rp.length && c.every((k) => rp.includes(k))) ? "" : c.join(",") || "-";
    if (!x.empId || !x.name) return;
    if (!userEdit.empId && (S.team || []).some((t) => String(t.empId) === x.empId)) { $("#userErr").textContent = "รหัสนี้มีอยู่แล้ว แตะที่แถวในตารางเพื่อแก้ไข"; $("#userErr").hidden = false; return; }
    $("#userSave").disabled = true;
    try {
      await API.submit("user", { empId: S.user ? S.user.empId : "", name: S.user ? S.user.name : "", user: x });
      $("#userDlg").close(); toast("บันทึก " + x.name + " แล้ว", "ok");
      if (S.user && S.user.empId === x.empId) { S.user = API.normUser(Object.assign({}, S.user, x)); LS.set("piu.user", S.user); renderUser(); }
      await loadTeam(true);
      if (window.PIU_EXAM) window.PIU_EXAM.reload();
      if (x.resetPin) toast("รีเซ็ตรหัสผ่าน " + x.name + " แล้ว ให้ตั้งใหม่ตอนเข้าสู่ระบบ", "ok");
      if (!S.user && x.role === "ADMIN") { $("#gateFirstBox").hidden = true; $("#gateId").value = x.empId; $("#gatePin").focus(); toast("สร้าง ADMIN แล้ว กดเข้าสู่ระบบเพื่อตั้งรหัสผ่าน", "ok"); }
    } catch (err) { $("#userErr").textContent = err.message; $("#userErr").hidden = false; }
    finally { $("#userSave").disabled = false; }
  }

  // ---------- permission grid (user dialog + role dialog) ----------
  const PERM_ICO = {
    work: '<path d="M4 4h16v16H4z"/><path d="M8 12l3 3 5-6"/>',
    exam: '<path d="M7 3h10l3 3v15H4V3h3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    admin: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-3.5 3.8-5.5 7-5.5s6 2 7 5.5"/><path d="M18 3l1 2 2 .5-1.5 1.5.3 2-1.8-1-1.8 1 .3-2L15 5.5l2-.5z"/>'
  };
  function permIcon(g, k) {
    if (g === "menu") { const b = $(`#mainNav [data-view="${k.slice(2)}"] svg`); if (b) return b.outerHTML; }
    return `<svg viewBox="0 0 24 24" class="ico">${PERM_ICO[g] || PERM_ICO.work}</svg>`;
  }
  function permGridHtml(list, locked) {
    const on = new Set(list);
    return API.PERM_GROUPS.map((g) => {
      const n = g.items.filter(([k]) => on.has(k)).length;
      return `<div class="perm-group"><div class="perm-gh"><span>${esc(g.th)}</span><small>${n}/${g.items.length}</small>` +
        (locked ? "" : `<button type="button" class="perm-all" data-pgroup="${g.key}">${n === g.items.length ? "ล้าง" : "เลือกทั้งหมด"}</button>`) + `</div>` +
        `<div class="perm-grid">${g.items.map(([k, th]) => `<label class="perm-item${on.has(k) ? " on" : ""}"><input type="checkbox" data-perm="${k}"${on.has(k) ? " checked" : ""}${locked ? " disabled" : ""}><span class="pi-ico">${permIcon(g.key, k)}</span><span class="pi-lbl">${esc(th)}</span></label>`).join("")}</div></div>`;
    }).join("");
  }
  // reads a grid after a tap; a "เลือกทั้งหมด / ล้าง" button toggles its group
  function permGridPick(grid, e, list) {
    const set = new Set(list);
    const all = e.target.closest("[data-pgroup]");
    if (all) {
      const g = API.PERM_GROUPS.find((x) => x.key === all.dataset.pgroup);
      const full = g.items.every(([k]) => set.has(k));
      g.items.forEach(([k]) => (full ? set.delete(k) : set.add(k)));
    } else {
      const cb = e.target.closest("input[data-perm]"); if (!cb || cb.disabled) return null;
      cb.checked ? set.add(cb.dataset.perm) : set.delete(cb.dataset.perm);
    }
    return API.PERM_KEYS.filter((k) => set.has(k));
  }

  // ---------- role permissions (ADMIN) ----------
  let permEdit = null; // { role, sets: {OP: [...]|null(default)}, dirty: Set }
  function openPermDlg() {
    if (!requireUser(openPermDlg)) return;
    if (API.normRole(S.user.role) !== "ADMIN") { toast("ตั้งค่าสิทธิ์ได้เฉพาะผู้ดูแลระบบ", "warn"); return; }
    const rp = API.getRolePerms(), sets = {};
    ["OP", "LEADER", "QC"].forEach((r) => (sets[r] = API.parsePerms(rp[r])));
    permEdit = { role: (permEdit && permEdit.role) || "LEADER", sets, dirty: new Set() };
    $("#permErr").hidden = true;
    renderPermDlg();
    $("#permDlg").showModal();
  }
  function renderPermDlg() {
    const r = permEdit.role, adm = r === "ADMIN", own = permEdit.sets[r];
    $$("#permRoles button").forEach((b) => b.classList.toggle("active", b.dataset.r === r));
    $("#permRoleName").textContent = r + " · " + API.ROLE_TH[r];
    $("#permMode").className = "perm-mode" + (own && !adm ? " custom" : "");
    $("#permMode").textContent = adm ? "ได้ทุกสิทธิ์เสมอ แก้ไม่ได้" : own ? "ปรับแล้ว" : "ค่าเริ่มต้น";
    $("#permDefault").hidden = adm || !own;
    $("#permGrid").innerHTML = permGridHtml(adm ? API.PERM_KEYS : own || API.defaultPerms(r), adm);
    $("#permSave").textContent = permEdit.dirty.size ? `บันทึก (${permEdit.dirty.size} Role)` : "บันทึก";
  }
  async function savePerms(e) {
    e.preventDefault();
    if (!permEdit.dirty.size) { $("#permDlg").close(); return; }
    $("#permSave").disabled = true; $("#permErr").hidden = true;
    try {
      for (const r of permEdit.dirty) {
        const list = permEdit.sets[r], def = API.defaultPerms(r);
        const same = list && list.length === def.length && list.every((k) => def.includes(k));
        const res = await API.submit("roleperm", { empId: S.user.empId, name: S.user.name, role: r, perms: !list || same ? null : list });
        if (res.queued) throw new Error("ออฟไลน์อยู่ ต่ออินเทอร์เน็ตก่อนแล้วบันทึกใหม่");
        if (res.rolePerms) API.setRolePerms(res.rolePerms);
      }
      $("#permDlg").close(); toast("บันทึกสิทธิ์แล้ว ทุกคนใน Role จะเห็นเมนูใหม่เมื่อเปิดแอพครั้งถัดไป", "ok");
      renderUser(); loadTeam(false);
    } catch (err) { $("#permErr").textContent = err.message; $("#permErr").hidden = false; }
    finally { $("#permSave").disabled = false; }
  }

  // andon timers tick
  setInterval(() => {
    $$("[data-since]").forEach((el) => { const [d, t] = el.dataset.since.split("|"); el.textContent = fmtMin(minutesSince(d, t)); });
    $$("[data-late-since]").forEach((el) => { const [d, t] = el.dataset.lateSince.split("|"); el.classList.toggle("late", minutesSince(d, t) >= LATE_MIN()); });
  }, 15000);

  // banner on every page: offline, or records still waiting in the offline queue
  let queueN = 0;
  function renderNetBanner() {
    const on = navigator.onLine, b = $("#netBanner"); if (!b) return;
    b.hidden = on && !queueN;
    b.classList.toggle("off", !on);
    $("#nbState").textContent = on ? "กำลังส่ง" : "ออฟไลน์";
    $("#nbQ").hidden = !queueN; $("#nbN").textContent = queueN;
    document.body.classList.toggle("has-net-banner", !b.hidden);
  }

  // ======================= login / settings =======================
  let afterLogin = null;
  // perm: a key of API.PERM (fp, ng, plan, report, settings ...). Without the right role, ask someone who has it to log in.
  function requireUser(cb, perm) {
    if (!S.user) { afterLogin = cb || null; openLogin(); return false; }
    if (perm && !API.can(S.user, perm)) {
      const need = API.PERM_LABEL[perm] || perm;
      toast(`${S.user.name} ไม่มีสิทธิ์ "${need}" ให้ผู้มีสิทธิ์เข้าสู่ระบบ`, "warn");
      afterLogin = cb || null; openLogin(`ต้องใช้สิทธิ์ "${need}"`); return false;
    }
    return true;
  }
  function openLogin(why) {
    resetLoginForm("login");
    $("#loginErr").hidden = !why; $("#loginErr").textContent = why || ""; $("#loginId").value = "";
    $("#loginDlg").showModal(); setTimeout(() => $("#loginId").focus(), 50);
  }
  // the gate and the login dialog share one form layout: <p>Id, <p>Pin(+Box), <p>NewBox/<p>New/<p>New2, <p>Err, <p>Ok
  function resetLoginForm(p) {
    $("#" + p + "Pin").value = ""; $("#" + p + "New").value = ""; $("#" + p + "New2").value = "";
    $("#" + p + "PinBox").hidden = false; $("#" + p + "NewBox").hidden = true; $("#" + p + "Err").hidden = true;
    $("#" + p + "Ok").textContent = "เข้าสู่ระบบ";
  }
  async function submitLoginForm(p) {
    const id = $("#" + p + "Id").value.trim(); if (!id) return false;
    const setting = !$("#" + p + "NewBox").hidden;
    const showErr = (m) => { $("#" + p + "Err").textContent = m; $("#" + p + "Err").hidden = false; };
    let newPin = "";
    if (setting) {
      newPin = $("#" + p + "New").value;
      if (!API.PIN_RE.test(newPin)) { showErr("รหัสผ่านต้องเป็นตัวเลขหรือตัวอักษร 4–12 ตัว"); $("#" + p + "New").focus(); return false; }
      if (newPin !== $("#" + p + "New2").value) { showErr("ยืนยันรหัสผ่านไม่ตรงกัน"); $("#" + p + "New2").select(); return false; }
    }
    $("#" + p + "Ok").disabled = true; $("#" + p + "Err").hidden = true;
    const r = await loginWith(id, setting ? "" : $("#" + p + "Pin").value, newPin);
    $("#" + p + "Ok").disabled = false;
    if (r.needPin) {
      $("#" + p + "PinBox").hidden = true; $("#" + p + "NewBox").hidden = false; $("#" + p + "Ok").textContent = "ตั้งรหัสผ่านและเข้าสู่ระบบ";
      setTimeout(() => $("#" + p + "New").focus(), 30); return false;
    }
    if (r.err) { showErr(r.err); $("#" + p + "Pin").value = ""; $("#" + p + (setting ? "New" : "Pin")).focus(); return false; }
    if (newPin) toast("ตั้งรหัสผ่านแล้ว", "ok");
    resetLoginForm(p);
    return true;
  }
  // returns {} on success, {needPin} when the user must set a PIN first, or {err}
  async function loginWith(id, pin, newPin) {
    const known = LS.get("piu.knownUsers", {});
    try {
      const res = await API.login(id, pin, newPin);
      S.user = API.normUser(res.user); LS.set("piu.user", S.user);
      API.setSession({ empId: S.user.empId, session: res.session, exp: res.exp });
      // remember a salted hash so this user can log in on this tablet while the network is down (until the session expires)
      known[S.user.empId] = { user: S.user, h: await API.sha256("piu|" + S.user.empId + "|" + (newPin || pin)), session: res.session, exp: res.exp };
      LS.set("piu.knownUsers", known);
      toast("สวัสดี " + S.user.name, "ok");
    } catch (err) {
      if (err.needPin) return { needPin: true };
      const k = known[id];
      if (err.server || !k || !k.h) return { err: err.message || "เข้าสู่ระบบไม่สำเร็จ" };
      if (!(Date.now() < k.exp)) return { err: "ออฟไลน์อยู่ และการเข้าสู่ระบบครั้งก่อนหมดเวลาแล้ว ต้องต่ออินเทอร์เน็ตก่อน" };
      if ((await API.sha256("piu|" + id + "|" + pin)) !== k.h) return { err: "รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง" };
      S.user = API.normUser(k.user); LS.set("piu.user", S.user);
      API.setSession({ empId: S.user.empId, session: k.session, exp: k.exp });
      toast("เข้าสู่ระบบแบบออฟไลน์: " + S.user.name, "warn");
    }
    renderUser();
    if (S.view === "team") loadTeam();
    // data that needs a login (document links, status, reports) loads now
    loadBootstrap().then(() => refreshStatus()).then(() => renderView()).catch(() => {});
    return {};
  }
  async function doLogin(e) {
    e.preventDefault();
    if (!(await submitLoginForm("login"))) return;
    $("#loginDlg").close();
    if (afterLogin) { const f = afterLogin; afterLogin = null; f(); }
  }
  async function gateLogin(e) {
    e.preventDefault();
    await submitLoginForm("gate");
  }
  function logout(msg, kind) {
    S.user = null; LS.del("piu.user"); API.setSession(null);
    $$("dialog[open]").forEach((d) => d.close());
    if (S.station) closeStation();
    renderUser(); toast(msg || "ออกจากระบบแล้ว", kind);
  }
  // a session lasts one shift (14 h); after that the user has to log in again
  function checkSession() {
    if (!S.user) return;
    const ses = API.getSession();
    if (!ses || ses.empId !== S.user.empId || !(Date.now() < ses.exp)) logout("หมดเวลาใช้งาน กรุณาเข้าสู่ระบบใหม่", "warn");
  }
  function openPin() {
    if (!requireUser(openPin)) return;
    $("#pinWho").textContent = S.user.name + " · " + S.user.empId;
    ["#pinOld", "#pinNew", "#pinNew2"].forEach((k) => ($(k).value = "")); $("#pinErr").hidden = true;
    $("#setDlg").close(); $("#pinDlg").showModal(); setTimeout(() => $("#pinOld").focus(), 50);
  }
  async function savePin(e) {
    e.preventDefault();
    const err = (m) => { $("#pinErr").textContent = m; $("#pinErr").hidden = false; };
    const np = $("#pinNew").value;
    if (!API.PIN_RE.test(np)) return err("รหัสผ่านต้องเป็นตัวเลขหรือตัวอักษร 4–12 ตัว");
    if (np !== $("#pinNew2").value) return err("ยืนยันรหัสผ่านไม่ตรงกัน");
    $("#pinSave").disabled = true;
    try {
      const res = await API.login(S.user.empId, $("#pinOld").value, np);
      API.setSession({ empId: S.user.empId, session: res.session, exp: res.exp });
      const known = LS.get("piu.knownUsers", {});
      known[S.user.empId] = { user: S.user, h: await API.sha256("piu|" + S.user.empId + "|" + np), session: res.session, exp: res.exp };
      LS.set("piu.knownUsers", known);
      $("#pinDlg").close(); toast("เปลี่ยนรหัสผ่านแล้ว", "ok");
    } catch (ex) { err(ex.server ? ex.message : "ต้องต่ออินเทอร์เน็ตเพื่อเปลี่ยนรหัสผ่าน (" + ex.message + ")"); }
    finally { $("#pinSave").disabled = false; }
  }
  // full-screen login until someone is logged in
  async function renderGate() {
    const show = !S.user;
    const was = !$("#gate").hidden;
    $("#gate").hidden = !show; document.body.classList.toggle("gated", show);
    if (!show) return;
    const setup = API.needSetup();
    $("#gateSetup").hidden = !setup; $("#gateForm").hidden = setup;
    $("#gateSettings").hidden = setup || !(API.isDemo() || S.connFailed);
    if (setup) return;
    if (!was) { $("#gateId").value = ""; resetLoginForm("gate"); setTimeout(() => $("#gateId").focus(), 50); }
    $("#gateFirstBox").hidden = true;
    if (!API.isDemo()) {
      try { const r = await API.users(); S.team = r.users || []; $("#gateFirstBox").hidden = S.team.length > 0 || !!S.user; } catch (e) { /* old Code.gs or offline */ }
    }
  }
  function openSettings() {
    // ADMIN only; also allowed from the login screen while the connection is broken, otherwise nobody could fix it
    const canApi = API.isDemo() || API.needSetup() || API.can(S.user, "settings") || (!S.user && S.connFailed);
    $("#shareLink").hidden = !API.apiUrl() || API.isDemo();
    $("#apiBox").hidden = !canApi; $("#apiLocked").hidden = canApi; $("#testBtn").hidden = !canApi; $("#setSave").textContent = canApi ? "บันทึก" : "ปิด";
    $("#setWho").textContent = S.user ? `ผู้ใช้: ${S.user.name} · ${API.ROLE_TH[API.normRole(S.user.role)]}` : "ยังไม่ได้เข้าสู่ระบบ";
    $("#setUrl").value = API.LS.get(API.K.url, "") || CFG.API_URL || "";
    $("#setToken").value = API.token();
    const th = document.documentElement.dataset.theme;
    $$("#themeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.theme === th));
    $("#setQueue").textContent = API.queue().length + " รายการ";
    const errs = API.queue().filter((j) => j.error);
    $("#setMsg").textContent = errs.length ? `มี ${errs.length} รายการที่เซิร์ฟเวอร์ปฏิเสธ: ${errs[0].error}` : "";
    $("#setDlg").showModal();
  }
  function setTheme(t) { document.documentElement.dataset.theme = t; LS.set("piu.theme2", t); $("meta[name=theme-color]").content = t === "light" ? "#ffffff" : "#0b1220"; }

  // ======================= bootstrap =======================
  function applyMaster() {
    const mRows = S.master.filter((m) => m.type === "MODEL" && String(m.active || "Y").toUpperCase() !== "N");
    if (mRows.length) S.models = mRows.map((m) => ({ code: m.model, short: m.item || m.model, desc: m.criteria || "", docNo: m.note || "", ct: Number(m.ct) || 0, packQty: Number(m.packQty) || 0, barcodes: String(m.barcode || "").toUpperCase().split(/[,;\s]+/).filter(Boolean) }));
    if (!S.models.some((m) => m.code === S.model)) S.model = S.models[0].code;
  }
  async function loadBootstrap() {
    if (API.needSetup()) { renderModels(); renderLine(); renderGate(); return; } // waits for the setup link
    try {
      const b = await API.bootstrap();
      S.master = b.master || []; S.docs = b.docs || [];
      API.setRolePerms(b.rolePerms); API.setServerInfo(b);
      if (b.me && S.user && String(b.me.empId) === String(S.user.empId)) { S.user = API.normUser(Object.assign({}, S.user, b.me)); LS.set("piu.user", S.user); }
      S.connFailed = !!b.fromCache;
      applyMaster();
      if (b.fromCache) toast("ต่อ Apps Script ไม่ได้ ใช้ข้อมูลที่บันทึกไว้ในเครื่อง" + (b.error ? " (" + b.error + ")" : ""), "warn");
    } catch (e) {
      S.connFailed = true;
      toast("โหลดข้อมูลไม่ได้: " + e.message, "ng");
    }
    renderModels(); renderLine(); renderUser();
  }

  function bind() {
    $("#modelSwitch").addEventListener("click", (e) => {
      const b = e.target.closest("[data-model]"); if (!b) return;
      S.model = b.dataset.model; LS.set("piu.model", S.model); renderModels(); S.status = null; renderLine(); refreshStatus().then(renderView);
    });
    $("#goPackBtn").addEventListener("click", () => setView("pack"));
    $("#lineFlow").addEventListener("click", (e) => {
      const g = e.target.closest("[data-go]"); if (g) { if (viewOk(g.dataset.go)) setView(g.dataset.go); return; }
      const n = e.target.closest("[data-station]"); if (n) openStation(n.dataset.station);
    });
    $("#backBtn").onclick = closeStation;
    $("#prevSt").onclick = () => stepStation(-1);
    $("#nextSt").onclick = () => stepStation(1);
    $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); });
    $("#langSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (!b) return; S.lang = b.dataset.lang; LS.set("piu.lang", S.lang); renderOws(); });
    $("#owsReload").addEventListener("click", async () => { await loadBootstrap(); renderOws(); toast(`DocIndex ${S.docs.length} แถว`, S.docs.length ? "ok" : "warn"); });
    $("#shiftSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-shift]"); if (!b) return; S.shift = b.dataset.shift; renderDaily(); renderStationDots(); });
    bindList("daily"); bindList("fp");
    $("#dailySubmit").onclick = () => submitList("daily");
    $("#fpSubmit").onclick = () => submitList("fp");
    $("#mainNav").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (!b) return; if (b.dataset.view === "line" && S.view === "line" && S.station) closeStation(); else setView(b.dataset.view); });
    initNav();
    $("#andonBtn").onclick = () => andonTap(S.station);
    $("#andonStrip").addEventListener("click", (e) => { const b = e.target.closest("[data-andon-st]"); if (b) setView("andon"); });
    $("#andonGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-andon-st]"); if (b) andonTap(b.dataset.andonSt); });
    $("#andonCats").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; $$("#andonCats button").forEach((x) => x.classList.toggle("sel", x === b)); });
    $("#andonForm").addEventListener("submit", openAndon);
    $("#andonCancel").onclick = () => $("#andonDlg").close();
    $("#planEditBtn").onclick = openPlan;
    $("#planReportBtn").onclick = () => exportShiftReport(API.ymd());
    $("#shiftEndBtn").onclick = () => exportShiftReport(API.ymd());
    $("#repShift").onclick = () => exportShiftReport($("#repDate").value || API.ymd());
    $("#repPdf").onclick = () => exportPdfReport($("#repDate").value || API.ymd());
    $("#planForm").addEventListener("submit", savePlan);
    $("#planCancel").onclick = () => $("#planDlg").close();
    $("#ngFilter").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (!b) return; S.ngFilter = b.dataset.f; $$("#ngFilter button").forEach((x) => x.classList.toggle("active", x === b)); renderNg(); });
    $("#ngList").addEventListener("click", (e) => { const li = e.target.closest("[data-ng]"); if (li) openNgDlg(S.status.ngList[Number(li.dataset.ng)]); });
    $("#ngDefects").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; $$("#ngDefects button").forEach((x) => x.classList.toggle("sel", x === b)); $("#ngDefectOther").value = ""; });
    $$("#ngForm .res").forEach((b) => (b.onclick = () => { ngResult = b.dataset.r; $$("#ngForm .res").forEach((x) => x.classList.toggle("active", x === b)); }));
    $("#ngForm").addEventListener("submit", saveNg);
    $("#ngCancel").onclick = () => $("#ngDlg").close();
    $("#repDate").addEventListener("change", loadReport);
    $("#repCsv").onclick = exportCsv;
    $("#repPrint").onclick = () => window.print();
    $("#docSearch").addEventListener("input", renderDocs);
    $("#docTypes").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (!b) return; S.docType = b.dataset.t; renderDocs(); });
    $("#docLang").addEventListener("click", (e) => { const b = e.target.closest("[data-l]"); if (!b) return; S.docLang = b.dataset.l; $$("#docLang button").forEach((x) => x.classList.toggle("active", x === b)); renderDocs(); });
    $("#traceForm").addEventListener("submit", (e) => { e.preventDefault(); doTrace($("#traceInput").value); });
    $("#refreshBtn").onclick = refreshStatus;
    $("#userPill").onclick = () => (S.user ? openSettings() : openLogin());
    $("#loginForm").addEventListener("submit", doLogin);
    $("#loginCancel").onclick = () => $("#loginDlg").close();
    $("#settingsBtn").onclick = openSettings;
    $("#queuePill").onclick = openSettings;
    $("#themeSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-theme]"); if (!b) return; setTheme(b.dataset.theme); $$("#themeSeg button").forEach((x) => x.classList.toggle("active", x === b)); });
    $("#adminLogin").onclick = () => { $("#setDlg").close(); afterLogin = openSettings; openLogin("ต้องใช้สิทธิ์ ผู้ดูแลระบบ"); };
    $("#teamReload").onclick = () => loadTeam(true);
    $("#teamAdd").onclick = () => openUserDlg(null);
    $("#teamPerm").onclick = openPermDlg;
    $("#permRoles").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b) return; permEdit.role = b.dataset.r; renderPermDlg(); });
    $("#permGrid").addEventListener("click", (e) => {
      if (!e.target.closest("[data-pgroup], input[data-perm]")) return;
      const r = permEdit.role; if (r === "ADMIN") return;
      const next = permGridPick($("#permGrid"), e, permEdit.sets[r] || API.defaultPerms(r)); if (!next) return;
      permEdit.sets[r] = next; permEdit.dirty.add(r); renderPermDlg();
    });
    $("#permDefault").onclick = () => { permEdit.sets[permEdit.role] = null; permEdit.dirty.add(permEdit.role); renderPermDlg(); };
    $("#permForm").addEventListener("submit", savePerms);
    $("#permCancel").onclick = () => $("#permDlg").close();
    $("#uPermGrid").addEventListener("click", (e) => {
      if (!e.target.closest("[data-pgroup], input[data-perm]") || userEdit.role === "ADMIN") return;
      const next = permGridPick($("#uPermGrid"), e, userEdit.custom || API.rolePermList(userEdit.role)); if (!next) return;
      userEdit.custom = next; renderUserDlg();
    });
    $("#uPermReset").onclick = () => { userEdit.custom = null; renderUserDlg(); };
    $("#teamTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-emp]"); if (!tr || !API.can(S.user, "user")) return; openUserDlg((S.team || []).find((u) => String(u.empId) === tr.dataset.emp)); });
    $("#userForm").addEventListener("submit", saveUser);
    $("#userCancel").onclick = () => $("#userDlg").close();
    $("#uRole").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b || b.disabled) return; userEdit.role = b.dataset.r; renderUserDlg(); });
    $("#uActive").addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (!b) return; userEdit.active = b.dataset.a === "Y"; renderUserDlg(); });
    $("#uPosition").addEventListener("click", (e) => { const b = e.target.closest("[data-pos]"); if (!b) return; userEdit.position = b.dataset.pos; renderUserDlg(); });
    $("#uStations").addEventListener("click", (e) => {
      const b = e.target.closest("[data-st]"); if (!b) return;
      const st = b.dataset.st;
      if (st === "ALL") userEdit.stations = ["ALL"];
      else {
        const cur = userEdit.stations.filter((x) => x !== "ALL");
        userEdit.stations = cur.includes(st) ? cur.filter((x) => x !== st) : cur.concat(st).sort();
        if (!userEdit.stations.length) userEdit.stations = ["ALL"];
      }
      renderUserDlg();
    });
    $("#setSave").onclick = async () => {
      if ($("#apiBox").hidden) { $("#setDlg").close(); return; }
      API.setApi($("#setUrl").value, $("#setToken").value);
      $("#setDlg").close();
      await loadBootstrap(); refreshStatus(); toast("บันทึกการตั้งค่าแล้ว", "ok");
    };
    $("#flushBtn").onclick = async () => { const r = await API.flush(); $("#setQueue").textContent = API.queue().length + " รายการ"; $("#setMsg").textContent = `ส่งแล้ว ${r.sent} รายการ${r.lastError ? " · " + r.lastError : ""}`; refreshStatus(); };
    $("#testBtn").onclick = async () => {
      const prevUrl = API.LS.get(API.K.url, ""), prevTok = API.token();
      API.setApi($("#setUrl").value, $("#setToken").value);
      try { const r = await API.ping(); $("#setMsg").textContent = r.demo ? "โหมด DEMO (ยังไม่ได้ใส่ URL)" : "เชื่อมต่อสำเร็จ ✓ " + (r.sheet || ""); }
      catch (e) { $("#setMsg").textContent = "เชื่อมต่อไม่ได้: " + e.message; API.setApi(prevUrl, prevTok); }
    };
    $("#logoutBtn").onclick = () => logout();
    $("#pinBtn").onclick = openPin;
    $("#pinForm").addEventListener("submit", savePin);
    $("#pinCancel").onclick = () => $("#pinDlg").close();
    bindPackLock();
    // typing another ID goes back to the normal PIN field
    ["gate", "login"].forEach((p) => $("#" + p + "Id").addEventListener("input", () => { if (!$("#" + p + "NewBox").hidden) resetLoginForm(p); }));
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-eye]"); if (!b) return;
      const inp = $("#" + b.dataset.eye); inp.type = inp.type === "password" ? "text" : "password"; inp.focus();
    });
    $("#gateForm").addEventListener("submit", gateLogin);
    $("#gateSettings").onclick = openSettings;
    $("#gateManual").onclick = openSettings;
    $("#shareLink").onclick = async () => {
      const link = API.connectLink();
      try {
        if (navigator.share) { await navigator.share({ title: "เชื่อมต่อ PIU Line", text: "เปิดลิงก์นี้ 1 ครั้งเพื่อเชื่อมต่อเครื่องกับระบบ PIU Line", url: link }); return; }
      } catch (e) { if (e && e.name === "AbortError") return; }
      try { await navigator.clipboard.writeText(link); toast("คัดลอกลิงก์แล้ว ส่งไปที่เครื่องใหม่ได้เลย", "ok"); }
      catch (e) {
        PIU_DLG.ask({ title: "ลิงก์ตั้งค่าเครื่องใหม่", icon: "📲", msg: "คัดลอกลิงก์นี้ไปเปิดที่เครื่องใหม่ 1 ครั้ง", input: { value: link, readonly: true },
          ok: "ปิด", cancel: false, extra: { label: "📋 คัดลอก", onClick: (inp) => { inp.select(); try { document.execCommand("copy"); toast("คัดลอกลิงก์แล้ว", "ok"); } catch (x) { /* user copies by hand */ } } } });
      }
    };
    $("#gateFirst").onclick = () => openUserDlg(null);
    window.addEventListener("online", () => { renderNet(); renderNetBanner(); API.flush().then(refreshStatus); });
    window.addEventListener("offline", () => { renderNet(); renderNetBanner(); });
    API.onQueue((n) => { $("#queueCount").textContent = n; $("#queuePill").classList.toggle("has-queue", n > 0); queueN = n; renderNetBanner(); });
    bindPack();
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.station && S.view === "line" && !$("dialog[open]")) closeStation(); });
  }

  async function init() {
    setTheme(LS.get("piu.theme2", "light"));
    $("#lineName").textContent = CFG.LINE_NAME;
    // a user left over from DEMO on a device that is not connected yet must log in again for real
    if (API.needSetup() && S.user) { S.user = null; LS.del("piu.user"); API.setSession(null); }
    if (LS.get("piu.justConnected", 0)) { LS.del("piu.justConnected"); setTimeout(() => toast("เชื่อมต่อระบบแล้ว ✓ เข้าสู่ระบบด้วยรหัสพนักงานได้เลย", "ok"), 400); }
    tick(); setInterval(tick, 1000);
    checkSession(); setInterval(checkSession, 60000); // also logs out users from before PINs existed (no session)
    renderNet(); renderUser(); bind();
    await loadBootstrap();
    await refreshStatus();
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.includes("/")) { const [m, st] = h.split("/"); if (S.models.some((x) => x.code === m)) { S.model = m; renderModels(); } if (S.stations.some((x) => x.code === st)) openStation(st); }
    if (!h.includes("/") && LS.get("piu.view", "") === "pack") setView("pack");
    setInterval(() => API.flush(), CFG.FLUSH_INTERVAL_SEC * 1000);
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 30000);
    API.flush();
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
    document.dispatchEvent(new Event("piu:ready")); // mobile.js hides the splash screen
  }
  // internals for the history / analytics page (history.js)
  window.PIU_APP = { S, CFG, API, modelObj, shiftWindows, oeeCalc, toMin, toast, exportPdfReport, setView, requireUser,
    refresh: async () => { await refreshStatus(); renderView(); } }; // pull-to-refresh on phones (mobile.js)
  init();
})();
