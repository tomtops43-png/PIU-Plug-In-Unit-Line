/* PIU Line Web — UI */
(function () {
  const CFG = window.PIU_CONFIG, API = window.PIU_API, LS = API.LS;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const S = {
    master: [], docs: [],
    models: CFG.MODELS.slice(), stations: CFG.STATIONS.slice(),
    user: LS.get("piu.user", null),
    model: LS.get("piu.model", CFG.MODELS[0].code),
    station: null, tab: "ows", lang: LS.get("piu.lang", "TH"),
    shift: null, status: null,
    daily: {}, fp: {}, scanRes: "OK"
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
  function itemsFor(type) {
    return S.master.filter((m) => m.type === type && match(m.model, S.model) && (type === "DAILY" || match(m.station, S.station)));
  }

  // ======================= header =======================
  function tick() {
    const d = new Date();
    $("#clock").textContent = d.toLocaleTimeString("th-TH", { hour12: false });
    $("#dateText").textContent = d.toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const sh = autoShift(d);
    $("#shiftText").textContent = shiftName(sh);
    if (!S.shift) S.shift = sh;
  }
  function renderNet() {
    const on = navigator.onLine;
    $("#netPill").classList.toggle("offline", !on);
    $("#netText").textContent = on ? "ออนไลน์" : "ออฟไลน์";
    $(".line-board").classList.toggle("paused", !on);
  }
  function renderUser() {
    $("#userText").textContent = S.user ? S.user.name : "เข้าสู่ระบบ";
    $("#userPill").classList.toggle("logged", !!S.user);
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
    if (st.ng > 0 || (fp && fp.result === "NG")) cls = "s-ng";
    else if (dailyDone && fp && fp.result === "OK") cls = "s-ok";
    else if (dailyDone || fp || st.ok) cls = "s-warn";
    return { st, dailyDone, fp, cls, ready: dailyDone && fp && fp.result === "OK" };
  }

  function renderLine() {
    let ready = 0;
    $("#lineFlow").innerHTML = S.stations.map((s) => {
      const info = stationInfo(s.code), x = stationState(s.code);
      if (x.ready) ready++;
      const fpChip = x.fp ? `<span class="chip ${x.fp.result === "OK" ? "ok" : "ng"}">FP ${x.fp.result}</span>` : `<span class="chip">FP –</span>`;
      const dChip = `<span class="chip ${x.dailyDone ? "ok" : ""}">Daily ${x.dailyDone ? "✓" : "–"}</span>`;
      const last = x.st.last ? `${esc(x.st.last.time)} · ${esc(x.st.last.serial)}` : "ยังไม่มีงานผ่าน";
      return `<button class="st-node ${x.cls}" data-station="${s.code}">
          <div class="st-code">${s.code}</div>
          <div class="st-name">${esc(info.name)}</div>
          <div class="st-chips">${dChip}${fpChip}</div>
          <div class="st-counts"><span class="c-ok">✓ ${x.st.ok || 0}</span><span class="c-ng">✕ ${x.st.ng || 0}</span></div>
          <div class="st-last">${last}</div>
        </button>`;
    }).join("");
    const k = (S.status && S.status.kpi) || {};
    $("#kpiIn").textContent = k.input || 0;
    $("#kpiOut").textContent = k.output || 0;
    $("#kpiNg").textContent = k.ng || 0;
    $("#kpiFpy").textContent = k.fpy == null ? "–" : k.fpy + "%";
    $("#kpiFpyBar").style.width = (k.fpy || 0) + "%";
    $("#kpiReady").textContent = ready + "/" + S.stations.length;
    renderFeed();
  }

  function renderFeed() {
    const q = API.queue().filter((j) => j.kind === "trace" && j.data.model === S.model).reverse()
      .map((j) => ({ time: API.hm(new Date(j.createdAt)), serial: j.data.serial, station: j.data.station, result: j.data.result, name: j.data.name, queued: true }));
    const rows = q.concat((S.status && S.status.feed) || []).slice(0, 40);
    $("#feed").innerHTML = rows.length ? rows.map((r) =>
      `<li><span class="t">${esc(r.time)}</span>
        <div><div class="s">${esc(r.serial)}</div><div class="sub">${esc(r.station)} · ${esc(r.name || "")}${r.remark ? " · " + esc(r.remark) : ""}</div></div>
        <span class="badge ${r.queued ? "q" : r.result === "NG" ? "ng" : "ok"}">${r.queued ? "รอส่ง" : esc(r.result)}</span></li>`).join("")
      : `<li class="empty">วันนี้ยังไม่มีงานผ่านไลน์</li>`;
  }

  async function refreshStatus() {
    try {
      S.status = await API.status(S.model);
      if (S.status.fromCache) $("#feed").dataset.cache = "1";
    } catch (e) { /* keep last */ }
    renderLine();
    if (S.station) renderStationDots();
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
    $("#view-line").classList.remove("active");
    $("#view-station").classList.add("active");
    const info = stationInfo(code);
    $("#stCode").textContent = code;
    $("#stName").textContent = info.name;
    $("#stModel").textContent = S.model + (info.desc ? " · " + info.desc : "");
    S.daily = {}; S.fp = {};
    renderOws(); renderDaily(); renderFp(); renderScanFeed(); renderStationDots();
    setTab(S.tab);
    window.scrollTo({ top: 0, behavior: "smooth" });
    history.replaceState(null, "", "#" + encodeURIComponent(S.model) + "/" + code);
  }
  function closeStation() {
    S.station = null; stopCam();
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
    if (tab === "scan") setTimeout(() => $("#scanInput").focus(), 50); else stopCam();
  }
  function renderStationDots() {
    const x = stationState(S.station);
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
  function findDoc(lang) {
    const list = S.docs.filter((d) => (d.docType || "OWS").toUpperCase() === "OWS" && match(d.model, S.model) && match(d.station, S.station) && String(d.lang).toUpperCase() === lang && d.url && String(d.active).toUpperCase() !== "N");
    list.sort((a, b) => (revNum(b.rev) - revNum(a.rev)) || String(b.updatedAt).localeCompare(String(a.updatedAt)) || ((b.station === S.station) - (a.station === S.station)));
    return list[0] || null;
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
    if (!requireUser()) return;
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

  // ---------- scan ----------
  const scanKey = () => "piu.scans." + S.model + "." + S.station + "." + API.ymd();
  function renderScanFeed() {
    const list = LS.get(scanKey(), []);
    $("#scanCount").textContent = list.length + " ชิ้น";
    $("#scanFeed").innerHTML = list.length ? list.slice().reverse().slice(0, 50).map((r) =>
      `<li><span class="t">${esc(r.time)}</span><div><div class="s">${esc(r.serial)}</div><div class="sub">${esc(r.name)}${r.warn ? " · ⚠ " + esc(r.warn) : ""}${r.remark ? " · " + esc(r.remark) : ""}</div></div>
       <span class="badge ${r.queued ? "q" : r.result === "NG" ? "ng" : "ok"}">${r.queued ? "รอส่ง" : esc(r.result)}</span></li>`).join("")
      : `<li class="empty">ยังไม่มีการสแกนที่สถานีนี้วันนี้</li>`;
  }
  function flash(kind, title, sub) {
    const f = $("#scanFlash"); f.className = "scan-flash " + kind; f.innerHTML = esc(title) + (sub ? `<small>${esc(sub)}</small>` : "");
    f.hidden = false; clearTimeout(flash._t); flash._t = setTimeout(() => (f.hidden = true), 1300);
  }
  async function doScan(serial) {
    serial = String(serial || "").trim().toUpperCase();
    if (!serial) return;
    if (!requireUser()) return;
    const data = { serial, model: S.model, station: S.station, result: S.scanRes, remark: $("#scanRemark").value.trim(), empId: S.user.empId, name: S.user.name, shift: S.shift };
    if (data.result === "NG" && !data.remark) { toast("งาน NG ต้องระบุอาการในหมายเหตุ", "warn"); $("#scanRemark").focus(); return; }
    $("#scanInput").value = "";
    try {
      const res = await API.submit("trace", data);
      const warn = (res.warnings || []).join(" · ");
      const rec = { serial, result: data.result, remark: data.remark, name: data.name, time: API.hm(), queued: !res.sent, warn };
      LS.set(scanKey(), LS.get(scanKey(), []).concat(rec).slice(-300));
      renderScanFeed();
      if (warn) { flash("warn", serial, warn); beep(false); }
      else { flash(data.result === "OK" ? "ok" : "ng", (data.result === "OK" ? "✓ " : "✕ ") + serial, res.sent ? S.station + " · " + data.result : "บันทึกในเครื่อง รอส่ง"); beep(data.result === "OK"); }
      if (data.result === "NG") { S.scanRes = "OK"; $$(".res").forEach((b) => b.classList.toggle("active", b.dataset.res === "OK")); }
      $("#scanRemark").value = "";
      refreshStatus();
    } catch (e) {
      flash("ng", "บันทึกไม่สำเร็จ", e.message); beep(false);
    }
    $("#scanInput").focus();
  }

  // camera scanning via BarcodeDetector (Chrome on Android tablets)
  let camStream = null, camTimer = null;
  async function startCam() {
    if (!("BarcodeDetector" in window)) { toast("อุปกรณ์นี้ไม่รองรับการสแกนด้วยกล้อง ใช้เครื่องยิงบาร์โค้ดแทน", "warn"); return; }
    try {
      const det = new window.BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "data_matrix", "ean_13"] });
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const v = $("#camVideo"); v.srcObject = camStream; v.hidden = false; await v.play();
      let lastVal = "", lastAt = 0;
      camTimer = setInterval(async () => {
        try {
          const codes = await det.detect(v);
          if (codes.length) {
            const val = codes[0].rawValue; const now = Date.now();
            if (val !== lastVal || now - lastAt > 3000) { lastVal = val; lastAt = now; doScan(val); }
          }
        } catch (e) { /* frame not ready */ }
      }, 350);
    } catch (e) { toast("เปิดกล้องไม่ได้: " + e.message, "ng"); stopCam(); }
  }
  function stopCam() {
    clearInterval(camTimer); camTimer = null;
    if (camStream) camStream.getTracks().forEach((t) => t.stop());
    camStream = null; const v = $("#camVideo"); if (v) v.hidden = true;
  }

  // ======================= login / settings =======================
  let afterLogin = null;
  function requireUser(cb) {
    if (S.user) return true;
    afterLogin = cb || null; openLogin(); return false;
  }
  function openLogin() {
    $("#loginErr").hidden = true; $("#loginId").value = "";
    $("#loginDlg").showModal(); setTimeout(() => $("#loginId").focus(), 50);
  }
  async function doLogin(e) {
    e.preventDefault();
    const id = $("#loginId").value.trim(); if (!id) return;
    $("#loginOk").disabled = true;
    try {
      const res = await API.login(id);
      S.user = res.user; LS.set("piu.user", S.user);
      const known = LS.get("piu.knownUsers", {}); known[S.user.empId] = S.user; LS.set("piu.knownUsers", known);
      $("#loginDlg").close(); renderUser(); toast("สวัสดี " + S.user.name, "ok");
      if (afterLogin) { const f = afterLogin; afterLogin = null; f(); }
    } catch (err) {
      const known = LS.get("piu.knownUsers", {})[id];
      if (!err.server && known) { // offline: allow users who logged in on this tablet before
        S.user = known; LS.set("piu.user", S.user); $("#loginDlg").close(); renderUser(); toast("เข้าสู่ระบบแบบออฟไลน์: " + known.name, "warn");
      } else { $("#loginErr").textContent = err.message || "เข้าสู่ระบบไม่สำเร็จ"; $("#loginErr").hidden = false; }
    } finally { $("#loginOk").disabled = false; }
  }
  function openSettings() {
    $("#setUrl").value = API.LS.get(API.K.url, "") || CFG.API_URL || "";
    $("#setToken").value = API.token();
    const th = document.documentElement.dataset.theme;
    $$("#themeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.theme === th));
    $("#setQueue").textContent = API.queue().length + " รายการ";
    const errs = API.queue().filter((j) => j.error);
    $("#setMsg").textContent = errs.length ? `มี ${errs.length} รายการที่เซิร์ฟเวอร์ปฏิเสธ: ${errs[0].error}` : "";
    $("#setDlg").showModal();
  }
  function setTheme(t) { document.documentElement.dataset.theme = t; LS.set("piu.theme", t); $("meta[name=theme-color]").content = t === "light" ? "#eef2f8" : "#0b1220"; }

  // ======================= bootstrap =======================
  function applyMaster() {
    const mRows = S.master.filter((m) => m.type === "MODEL" && String(m.active || "Y").toUpperCase() !== "N");
    if (mRows.length) S.models = mRows.map((m) => ({ code: m.model, short: m.item || m.model, desc: m.criteria || "", docNo: m.note || "" }));
    if (!S.models.some((m) => m.code === S.model)) S.model = S.models[0].code;
  }
  async function loadBootstrap() {
    try {
      const b = await API.bootstrap();
      S.master = b.master || []; S.docs = b.docs || [];
      applyMaster();
      if (b.fromCache) toast("ใช้ข้อมูลที่บันทึกไว้ในเครื่อง (ออฟไลน์)", "warn");
    } catch (e) {
      toast("โหลดข้อมูลไม่ได้: " + e.message, "ng");
    }
    renderModels(); renderLine();
  }

  function bind() {
    $("#modelSwitch").addEventListener("click", (e) => {
      const b = e.target.closest("[data-model]"); if (!b) return;
      S.model = b.dataset.model; LS.set("piu.model", S.model); renderModels(); S.status = null; renderLine(); refreshStatus();
    });
    $("#lineFlow").addEventListener("click", (e) => { const n = e.target.closest("[data-station]"); if (n) openStation(n.dataset.station); });
    $("#backBtn").onclick = closeStation;
    $("#prevSt").onclick = () => stepStation(-1);
    $("#nextSt").onclick = () => stepStation(1);
    $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); });
    $("#langSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (!b) return; S.lang = b.dataset.lang; LS.set("piu.lang", S.lang); renderOws(); });
    $("#shiftSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-shift]"); if (!b) return; S.shift = b.dataset.shift; renderDaily(); renderStationDots(); });
    bindList("daily"); bindList("fp");
    $("#dailySubmit").onclick = () => submitList("daily");
    $("#fpSubmit").onclick = () => submitList("fp");
    $("#scanForm").addEventListener("submit", (e) => { e.preventDefault(); doScan($("#scanInput").value); });
    $$(".res").forEach((b) => (b.onclick = () => { S.scanRes = b.dataset.res; $$(".res").forEach((x) => x.classList.toggle("active", x === b)); if (S.scanRes === "NG") $("#scanRemark").focus(); else $("#scanInput").focus(); }));
    $("#camBtn").onclick = () => (camStream ? stopCam() : startCam());
    $("#traceForm").addEventListener("submit", (e) => { e.preventDefault(); doTrace($("#traceInput").value); });
    $("#refreshBtn").onclick = refreshStatus;
    $("#userPill").onclick = () => (S.user ? openSettings() : openLogin());
    $("#loginForm").addEventListener("submit", doLogin);
    $("#loginCancel").onclick = () => $("#loginDlg").close();
    $("#settingsBtn").onclick = openSettings;
    $("#queuePill").onclick = openSettings;
    $("#themeSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-theme]"); if (!b) return; setTheme(b.dataset.theme); $$("#themeSeg button").forEach((x) => x.classList.toggle("active", x === b)); });
    $("#setSave").onclick = async () => {
      API.setApi($("#setUrl").value, $("#setToken").value);
      $("#setDlg").close(); $("#demoBadge").hidden = !API.isDemo();
      await loadBootstrap(); refreshStatus(); toast("บันทึกการตั้งค่าแล้ว", "ok");
    };
    $("#flushBtn").onclick = async () => { const r = await API.flush(); $("#setQueue").textContent = API.queue().length + " รายการ"; $("#setMsg").textContent = `ส่งแล้ว ${r.sent} รายการ${r.lastError ? " · " + r.lastError : ""}`; refreshStatus(); };
    $("#testBtn").onclick = async () => {
      const prevUrl = API.LS.get(API.K.url, ""), prevTok = API.token();
      API.setApi($("#setUrl").value, $("#setToken").value);
      try { const r = await API.ping(); $("#setMsg").textContent = r.demo ? "โหมด DEMO (ยังไม่ได้ใส่ URL)" : "เชื่อมต่อสำเร็จ ✓ " + (r.sheet || ""); }
      catch (e) { $("#setMsg").textContent = "เชื่อมต่อไม่ได้: " + e.message; API.setApi(prevUrl, prevTok); }
    };
    $("#logoutBtn").onclick = () => { S.user = null; LS.del("piu.user"); renderUser(); $("#setDlg").close(); toast("ออกจากระบบแล้ว"); };
    window.addEventListener("online", () => { renderNet(); API.flush().then(refreshStatus); });
    window.addEventListener("offline", renderNet);
    API.onQueue((n) => { $("#queueCount").textContent = n; $("#queuePill").classList.toggle("has-queue", n > 0); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.station && !$("dialog[open]")) closeStation(); });
  }

  async function init() {
    setTheme(LS.get("piu.theme", "dark"));
    $("#lineName").textContent = CFG.LINE_NAME;
    $("#demoBadge").hidden = !API.isDemo();
    tick(); setInterval(tick, 1000);
    renderNet(); renderUser(); bind();
    await loadBootstrap();
    await refreshStatus();
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.includes("/")) { const [m, st] = h.split("/"); if (S.models.some((x) => x.code === m)) { S.model = m; renderModels(); } if (S.stations.some((x) => x.code === st)) openStation(st); }
    setInterval(() => API.flush(), CFG.FLUSH_INTERVAL_SEC * 1000);
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 30000);
    API.flush();
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  init();
})();
