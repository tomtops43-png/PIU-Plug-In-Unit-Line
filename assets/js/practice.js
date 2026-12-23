/* PIU Line · Assembly practice record ("practice" menu)
 * Evidence that people practised assembling: who, which model / stations, how many units, trainer, photos.
 * It is not an exam: nothing here changes the Skill Matrix. Sheet PracticeLog (gas/Code.gs savePractice_), one row per person.
 * The unfinished form is kept on this device, because opening the camera can make a phone reload the page.
 */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.PIU_APP, E = () => window.PIU_EXAM;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DRAFT = "piu.practiceDraft", MAXPH = 6;
  const P = { f: null, who: null, users: null, list: null, from: "", to: "", q: "", model: "ALL", saving: false };

  const today = () => A().API.ymd();
  const stations = () => A().CFG.STATIONS.map((s) => s.code);
  const modelShort = (code) => { const m = (A().S.models || []).find((x) => x.code === code); return m ? m.short || code : code; };
  const stText = (list) => (stations().every((s) => list.includes(s)) ? "ทั้งชิ้น ทุกสถานี" : list.join(", "));
  const blank = () => ({ by: A().S.user.empId, date: today(), people: [], model: A().S.model || (A().S.models[0] || {}).code || "", stations: [], qty: 1, trainerId: A().S.user.empId, note: "", photos: [] });
  const keep = () => A().API.LS.set(DRAFT, P.f);

  async function show() {
    const { API, S } = A(), who = S.user ? S.user.empId : "", canRec = !!S.user && API.can(S.user, "practice");
    if (!P.to) { P.to = today(); const d = new Date(); d.setDate(d.getDate() - 30); P.from = API.ymd(d); }
    if (!canRec) {
      P.who = null;
      $("#prcForm").innerHTML = `<div class="banner">${S.user ? "ดูประวัติการซ้อมได้ · การบันทึกทำได้เฉพาะ หัวหน้าไลน์ / QC / ผู้ดูแลระบบ" : "เข้าสู่ระบบก่อนจึงบันทึกการซ้อมได้"}</div>`;
    } else if (P.who !== who || !$("#prSave")) {
      const d = API.LS.get(DRAFT, null);
      P.f = d && d.by === who ? Object.assign(blank(), d) : blank();
      P.who = who;
      if (!P.users) {
        $("#prcForm").innerHTML = `<div class="empty">กำลังโหลด…</div>`;
        try { P.users = ((await API.users()).users || []).filter((u) => u.active !== false); }
        catch (e) { P.who = null; $("#prcForm").innerHTML = `<div class="banner warn">โหลดรายชื่อพนักงานไม่ได้: ${esc(e.message)}</div>`; }
      }
      if (P.users) renderForm();
    }
    await loadList();
  }

  // ------------------------------------------------------------ record form
  const nameOf = (id) => (P.users.find((u) => String(u.empId) === String(id)) || {}).name || "";
  function renderForm() {
    const f = P.f, { S, CFG } = A();
    const trainers = P.users.slice(); if (!trainers.some((u) => String(u.empId) === String(S.user.empId))) trainers.unshift(S.user);
    $("#prcForm").innerHTML = `<div class="card prc-form">
      <div class="card-head"><h3>บันทึกการซ้อม</h3><span class="muted small">ซ้อมพร้อมกันหลายคน เลือกได้ในครั้งเดียว</span></div>
      <label class="lbl">1. พนักงานที่ซ้อม <b id="prCount"></b></label>
      <div class="prc-chips" id="prPeople"></div>
      <input class="input" id="prQ" placeholder="ค้นหารหัส / ชื่อ" autocomplete="off">
      <div class="prc-emps" id="prEmps"></div>
      <label class="lbl">2. รุ่น</label>
      <div class="h-quick" id="prModel">${S.models.map((m) => `<button type="button" data-v="${esc(m.code)}">${esc(m.short || m.code)}</button>`).join("")}</div>
      <label class="lbl">3. สถานีที่ซ้อม</label>
      <div class="h-quick" id="prSt"><button type="button" data-v="ALL">ทั้งชิ้น ทุกสถานี</button>${CFG.STATIONS.map((s) => `<button type="button" data-v="${esc(s.code)}">${esc(s.code)}</button>`).join("")}</div>
      <div class="prc-grid">
        <div><label class="lbl" for="prDate">4. วันที่ซ้อม</label><input type="date" class="input" id="prDate" max="${today()}" value="${esc(f.date)}"></div>
        <div><label class="lbl" for="prQty">5. จำนวนชิ้นที่ซ้อม (ต่อคน)</label><input type="number" inputmode="numeric" min="1" max="999" class="input" id="prQty" value="${esc(f.qty)}"></div>
        <div><label class="lbl" for="prTrainer">6. ผู้สอน</label><select class="input" id="prTrainer" translate="no">${trainers.map((u) => `<option value="${esc(u.empId)}" ${String(u.empId) === String(f.trainerId) ? "selected" : ""}>${esc(u.empId + " · " + u.name)}</option>`).join("")}</select></div>
      </div>
      <label class="lbl">7. รูปตอนซ้อม <span class="muted small">อย่างน้อย 1 รูป ไม่เกิน ${MAXPH} รูป</span></label>
      <div class="ex-photos prc-ph" id="prPhotos"></div>
      <label class="lbl" for="prNote">หมายเหตุ</label>
      <textarea class="input" id="prNote" rows="2" maxlength="500">${esc(f.note)}</textarea>
      <div class="err" id="prErr" hidden></div>
      <button class="btn btn-primary btn-lg prc-save" id="prSave">บันทึกการซ้อม</button>
    </div>`;
    drawPeople(); drawPicks(); drawPhotos();
    $("#prQ").oninput = drawPeople;
    $("#prDate").onchange = (e) => { f.date = e.target.value; keep(); };
    $("#prQty").oninput = (e) => { f.qty = e.target.value; keep(); };
    $("#prTrainer").onchange = (e) => { f.trainerId = e.target.value; keep(); };
    $("#prNote").oninput = (e) => { f.note = e.target.value; keep(); };
    $$("#prModel button").forEach((b) => (b.onclick = () => { f.model = b.dataset.v; keep(); drawPicks(); }));
    $$("#prSt button").forEach((b) => (b.onclick = () => {
      const v = b.dataset.v, all = stations();
      if (v === "ALL") f.stations = f.stations.length === all.length ? [] : all;
      else f.stations = f.stations.includes(v) ? f.stations.filter((x) => x !== v) : all.filter((x) => x === v || f.stations.includes(x));
      keep(); drawPicks();
    }));
    $("#prSave").onclick = save;
  }
  function drawPicks() {
    const f = P.f;
    $$("#prModel button").forEach((b) => b.classList.toggle("on", b.dataset.v === f.model));
    $$("#prSt button").forEach((b) => b.classList.toggle("on", b.dataset.v === "ALL" ? f.stations.length === stations().length : f.stations.includes(b.dataset.v)));
  }
  function drawPeople() {
    const f = P.f, q = $("#prQ").value.trim().toLowerCase();
    // ADMIN looks after the web, not a line employee (same rule as the Skill Matrix)
    const list = P.users.filter((u) => String(u.role).toUpperCase() !== "ADMIN" && (!q || (u.empId + " " + u.name).toLowerCase().includes(q)));
    $("#prCount").textContent = f.people.length ? `(${f.people.length})` : "";
    $("#prPeople").innerHTML = f.people.map((id) => `<button type="button" data-id="${esc(id)}" translate="no">${esc(nameOf(id) || id)} ✕</button>`).join("");
    $("#prEmps").innerHTML = list.map((u) => { const on = f.people.includes(String(u.empId)); return `<button type="button" data-id="${esc(u.empId)}" class="${on ? "on" : ""}" aria-pressed="${on}" translate="no"><i>${on ? "✓" : ""}</i><span class="mono">${esc(u.empId)}</span> ${esc(u.name)}</button>`; }).join("") || `<div class="empty">ไม่มีรายชื่อ</div>`;
    $$("#prPeople button, #prEmps button").forEach((b) => (b.onclick = () => {
      const id = b.dataset.id, top = $("#prEmps").scrollTop;
      f.people = f.people.includes(id) ? f.people.filter((x) => x !== id) : f.people.concat(id);
      keep(); drawPeople(); $("#prEmps").scrollTop = top;
    }));
  }
  function drawPhotos() {
    const f = P.f;
    $("#prPhotos").innerHTML = f.photos.map((p, i) => `<div class="ex-ph"><img src="${p}" alt="รูปที่ ${i + 1}"><button type="button" data-del="${i}" title="ลบ" aria-label="ลบ">✕</button></div>`).join("") +
      (f.photos.length < MAXPH ? `<label class="ex-add"><input type="file" accept="image/*" multiple id="prPhotoIn" hidden><span>📷</span>ถ่าย / เลือกรูป</label>` : "");
    $$("#prPhotos [data-del]").forEach((b) => (b.onclick = () => { f.photos.splice(Number(b.dataset.del), 1); keep(); drawPhotos(); }));
    const inp = $("#prPhotoIn");
    if (inp) inp.onchange = async () => {
      for (const file of Array.from(inp.files)) {
        if (f.photos.length >= MAXPH) { A().toast(`รูปครบ ${MAXPH} รูปแล้ว`, "warn"); break; }
        try { f.photos.push(await E().shrink(file)); } catch (e) { A().toast(e.message, "ng"); }
      }
      keep(); if (P.f === f) drawPhotos();
    };
  }
  async function save() {
    if (P.saving) return;
    const f = P.f, { API, S, toast } = A(), qty = Number(f.qty);
    const bad = !f.people.length ? "เลือกพนักงานที่ซ้อมอย่างน้อย 1 คน" : !f.model ? "เลือกรุ่น" : !f.stations.length ? "เลือกสถานีที่ซ้อมอย่างน้อย 1 สถานี"
      : !f.date ? "เลือกวันที่ซ้อม" : f.date > today() ? "วันที่ซ้อมเป็นวันล่วงหน้าไม่ได้" : !(qty >= 1 && qty <= 999 && Number.isInteger(qty)) ? "จำนวนชิ้นที่ซ้อมต้องเป็น 1–999"
      : !f.photos.length ? "ต้องมีรูปหลักฐานอย่างน้อย 1 รูป" : "";
    const err = (t) => { const el = $("#prErr"); if (el) { el.textContent = t; el.hidden = !t; } };
    err(bad); if (bad) return;
    const btn = $("#prSave"); P.saving = true; btn.disabled = true; btn.textContent = "กำลังบันทึก…";
    try {
      const r = await API.submit("practice", { empId: S.user.empId, name: S.user.name, date: f.date, people: f.people, model: f.model, stations: f.stations, qty, trainerId: f.trainerId, note: f.note.trim(), photos: f.photos });
      toast(r.queued ? "ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้" : "บันทึกการซ้อมแล้ว", r.queued ? "warn" : "ok");
      // the next group usually practises the same model and stations with the same trainer
      P.f = Object.assign(blank(), { date: f.date, model: f.model, stations: f.stations, trainerId: f.trainerId });
      API.LS.del(DRAFT); renderForm();
      if (!r.queued) loadList();
    } catch (e) {
      err("บันทึกไม่ได้: " + (/Unknown kind/.test(e.message) ? OLD_GS : e.message));
      btn.disabled = false; btn.textContent = "บันทึกการซ้อม";
    } finally { P.saving = false; }
  }
  const OLD_GS = "Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ แล้วกด New version";

  // ------------------------------------------------------------ log
  async function loadList() {
    const root = $("#prcLog"), { API, toast } = A(), key = (P.seq = (P.seq || 0) + 1);
    if (!P.list) root.innerHTML = `<div class="empty">กำลังโหลด…</div>`;
    try {
      const d = await API.practice(P.from, P.to);
      if (key !== P.seq) return; // a newer request is on its way
      P.list = d.sessions || [];
      if (d.fromCache) toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
    } catch (e) {
      if (key !== P.seq) return;
      P.list = null; root.innerHTML = `<div class="banner warn">โหลดประวัติการซ้อมไม่ได้: ${esc(/Unknown action/.test(e.message) ? OLD_GS : e.message)}</div>`; return;
    }
    renderLog();
  }
  // sessions that match the filters; a name search keeps only the people it found, so the PDF of one person lists only that person
  function shown() {
    const q = P.q.trim().toLowerCase();
    return P.list.filter((s) => s.date >= P.from && s.date <= P.to && (P.model === "ALL" || s.model === P.model))
      .map((s) => (q ? Object.assign({}, s, { people: s.people.filter((p) => (p.empId + " " + p.name).toLowerCase().includes(q)) }) : s))
      .filter((s) => s.people.length);
  }
  function totals(list) {
    const ids = new Set(); let pcs = 0;
    list.forEach((s) => s.people.forEach((p) => { ids.add(p.empId); pcs += s.qty; }));
    return { people: ids.size, times: list.length, pcs };
  }
  function renderLog() {
    const { S } = A();
    $("#prcLog").innerHTML = `<div class="card">
      <div class="card-head"><h3>ประวัติการซ้อม</h3><div class="row gap-s wrap"><button class="btn btn-ghost" id="prPdf">📄 PDF</button><button class="btn btn-ghost" id="prCsv">⬇ CSV</button></div></div>
      <div class="prc-grid">
        <div><label class="lbl" for="prFrom">ตั้งแต่วันที่</label><input type="date" class="input" id="prFrom" value="${esc(P.from)}"></div>
        <div><label class="lbl" for="prTo">ถึงวันที่</label><input type="date" class="input" id="prTo" value="${esc(P.to)}"></div>
        <div><label class="lbl" for="prFind">พนักงาน</label><input class="input" id="prFind" placeholder="ค้นหารหัส / ชื่อ" value="${esc(P.q)}" autocomplete="off"></div>
      </div>
      <div class="h-quick prc-mdl" id="prFm"><button type="button" data-v="ALL">ทุกรุ่น</button>${S.models.map((m) => `<button type="button" data-v="${esc(m.code)}">${esc(m.short || m.code)}</button>`).join("")}</div>
      <div id="prRows"></div></div>`;
    const range = () => { const a = $("#prFrom").value, b = $("#prTo").value; if (!a || !b) return; P.from = a < b ? a : b; P.to = a < b ? b : a; loadList(); };
    $("#prFrom").onchange = range; $("#prTo").onchange = range;
    $("#prFind").oninput = (e) => { P.q = e.target.value; drawRows(); };
    $$("#prFm button").forEach((b) => (b.onclick = () => { P.model = b.dataset.v; drawRows(); }));
    $("#prPdf").onclick = pdf; $("#prCsv").onclick = csv;
    drawRows();
  }
  function drawRows() {
    const list = shown(), t = totals(list), thumb = E().thumb;
    $$("#prFm button").forEach((b) => b.classList.toggle("on", b.dataset.v === P.model));
    $("#prPdf").disabled = $("#prCsv").disabled = !list.length;
    $("#prRows").innerHTML = `<div class="skm-kpis prc-kpis"><div class="skm-kpi"><b>${t.people}</b><span>คนที่ได้ซ้อม</span></div><div class="skm-kpi"><b>${t.times}</b><span>ครั้งที่ซ้อม</span></div><div class="skm-kpi"><b>${t.pcs}</b><span>ชิ้นที่ซ้อมรวม</span></div></div>` +
      (list.map((s) => `<article class="prc-item">
        <div class="prc-top"><b>${esc(s.date)}</b><span class="chip" translate="no">${esc(modelShort(s.model))}</span><span class="chip">${esc(stText(s.stations))}</span><span class="chip ok">${s.qty} ชิ้น ต่อคน</span></div>
        <div class="prc-names" translate="no">${s.people.map((p) => `<span>${esc(p.empId)} ${esc(p.name)}</span>`).join("")}</div>
        <div class="muted small">ผู้สอน <span translate="no">${esc(s.trainer)}</span> · ผู้บันทึก <span translate="no">${esc(s.by)}</span></div>
        ${s.note ? `<div class="small">หมายเหตุ: <span translate="no">${esc(s.note)}</span></div>` : ""}
        <div class="exh-ph">${s.photos.map((p) => `<a href="${esc(p)}" target="_blank" rel="noopener"><img src="${esc(thumb(p))}" alt="รูปหลักฐาน" loading="lazy"></a>`).join("")}</div>
      </article>`).join("") || `<div class="empty">ไม่มีบันทึกการซ้อมในช่วงนี้</div>`);
  }

  // ------------------------------------------------------------ export
  function csv() {
    // a leading = + - @ would run as a formula in Excel
    const cell = (v) => { let s = String(v == null ? "" : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [["Date", "PracticeId", "EmpID", "Name", "Position", "Model", "Stations", "Qty", "Trainer", "Note", "RecordedBy", "RecordedAt", "Photos"]];
    shown().forEach((s) => s.people.forEach((p) => rows.push([s.date, s.id, p.empId, p.name, p.position, s.model, s.stations.join(" "), s.qty, s.trainer, s.note, s.by, s.ts, s.photos.join(" ")])));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `PIU_Practice_${P.from}_${P.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function pdf() {
    const list = shown(), t = totals(list), thumb = E().thumb;
    E().printHtml(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>PIU Practice</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:12px "IBM Plex Sans Thai",sans-serif;color:#0c1830;margin:0}
h1{font-size:18px;margin:0}.top{border-bottom:3px solid #2563eb;padding-bottom:6px;margin-bottom:8px}.muted{color:#5a6a86}
.s{border:1px solid #c8d3e3;border-radius:8px;padding:8px;margin:8px 0;break-inside:avoid}table{width:100%;border-collapse:collapse}td,th{border:1px solid #c8d3e3;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef3fa;white-space:nowrap}
.ph{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.ph img{height:120px;border-radius:6px;border:1px solid #c8d3e3}
.sig{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:40px;break-inside:avoid}.sig div{border-top:1px solid #0c1830;padding-top:4px;text-align:center}</style></head><body>
<div class="top"><h1>บันทึกการซ้อมประกอบ · Assembly Practice Record</h1><div class="muted">${esc(A().CFG.LINE_NAME || "PIU Line")} · ${esc(P.from)} – ${esc(P.to)}</div></div>
<div>คนที่ได้ซ้อม <b>${t.people}</b> · ครั้งที่ซ้อม <b>${t.times}</b> · ชิ้นที่ซ้อมรวม <b>${t.pcs}</b></div>
${list.map((s) => `<div class="s"><table><tr><th>วันที่ซ้อม</th><td>${esc(s.date)}</td><th>รุ่น</th><td translate="no">${esc(s.model)}</td></tr>
<tr><th>สถานี</th><td>${esc(stText(s.stations))}</td><th>จำนวน</th><td>${s.qty} ชิ้น ต่อคน</td></tr>
<tr><th>พนักงาน</th><td colspan="3" translate="no">${s.people.map((p) => esc(p.empId + " " + p.name)).join("<br>")}</td></tr>
<tr><th>ผู้สอน</th><td translate="no">${esc(s.trainer)}</td><th>ผู้บันทึก</th><td translate="no">${esc(s.by)}<br><span class="muted">${esc(s.ts.replace("T", " ").slice(0, 16))}</span></td></tr>
${s.note ? `<tr><th>หมายเหตุ</th><td colspan="3" translate="no">${esc(s.note)}</td></tr>` : ""}</table>
<div class="ph">${s.photos.map((p) => `<img src="${esc(thumb(p))}">`).join("")}</div></div>`).join("")}
<div class="sig"><div>พนักงาน</div><div>ผู้สอน</div><div>หัวหน้างาน / ผู้อนุมัติ</div></div></body></html>`, `PIU_Practice_${P.from}_${P.to}`);
  }

  window.PIU_PRACTICE = { show: () => show().catch((e) => A().toast(e.message, "ng")) };
  document.addEventListener("DOMContentLoaded", () => { const b = $("#skmPractice"); if (b) b.onclick = () => A().setView("practice"); });
})();
