/* PIU Line · Who works at each station (page ไลน์ผลิต + station page)
 * Every save adds a snapshot "from this time on, these people work at this station" (sheet StationStaff, gas/Code.gs saveStaff_).
 * Nothing is overwritten, so the history shows who was at a station at any date and time, and who recorded it.
 * An entry = { id, date, time "HH:mm", station, people: [{ empId, name }], by, ts, model }. No people = nobody there from then on.
 */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.PIU_APP, API = window.PIU_API, CFG = window.PIU_CONFIG;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const OLD_GS = "Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ แล้วกด New version";
  const stations = () => CFG.STATIONS.map((s) => s.code);
  const ids = (list) => list.map((p) => String(p.empId)).sort().join(",");
  const names = (list) => list.map((p) => p.name || p.empId).join(", ");

  // ------------------------------------------------------------ data
  // records still waiting in the offline queue count too
  function queued(from, to) {
    const out = [];
    API.queue().filter((j) => j.kind === "staff").forEach((j) => {
      const at = new Date(j.createdAt), date = API.ymd(at);
      if (date < from || date > to) return;
      j.data.items.forEach((x) => out.push({ id: j.clientId, date, time: j.data.time, station: x.station, people: x.people, by: j.data.name, ts: date + "T" + at.toTimeString().slice(0, 8), model: j.data.model }));
    });
    return out;
  }
  function withQueue(log, from, to) {
    const have = new Set(log.map((e) => e.id));
    return log.concat(queued(from, to).filter((e) => !have.has(e.id)));
  }
  // entries of one station and day -> periods [{ from, to, people, by, ts }]; saved later wins when two start at the same time
  function periods(log, date, station) {
    const list = log.filter((e) => e.date === date && e.station === station)
      .sort((a, b) => a.time.localeCompare(b.time) || a.ts.localeCompare(b.ts));
    return list.filter((e, i) => !list[i + 1] || list[i + 1].time !== e.time)
      .map((e, i, all) => Object.assign({ from: e.time, to: all[i + 1] ? all[i + 1].time : "" }, e));
  }
  const at = (ps, time) => ps.find((p) => p.from <= time && (!p.to || time < p.to)) || null;
  function todayLog() {
    const st = A() && A().S.status, d = API.ymd();
    return withQueue(st && st.date === d && Array.isArray(st.staffLog) ? st.staffLog : [], d, d);
  }
  const last = (log, date, station) => periods(log, date, station).pop() || null;
  const current = (station) => { const e = last(todayLog(), API.ymd(), station); return e && e.people.length ? e : null; };
  // people at a station today at HH:mm ("" = nobody recorded)
  function whoAt(station, time) { const p = at(periods(todayLog(), API.ymd(), station), time); return p ? names(p.people) : ""; }

  // ------------------------------------------------------------ line overview + station page
  function nodeHtml(station) {
    const e = current(station);
    return e ? `<div class="st-staff" translate="no" title="${esc(names(e.people))}">👤 ${esc(names(e.people))}</div>` : `<div class="st-staff none">ยังไม่ระบุคน</div>`;
  }
  function renderBar() {
    const n = stations().filter((s) => current(s)).length;
    $("#staffCount").textContent = n + "/" + stations().length;
    $("#staffCount").className = "chip " + (n === stations().length ? "ok" : "warn");
    $("#staffHistBtn").hidden = !canHist();
  }
  function renderStation(station) {
    const ps = periods(todayLog(), API.ymd(), station), e = ps[ps.length - 1];
    const on = e && e.people.length, old = ps.slice(0, -1).filter((p) => p.people.length);
    $("#stStaff").innerHTML = `<div class="stf-now">
        <div class="stf-who"><span class="lbl">คนประจำสถานีวันนี้</span>
          ${on ? `<div class="stf-names" translate="no">${e.people.map((p) => `<b>👤 ${esc(p.name)} <i class="mono">${esc(p.empId)}</i></b>`).join("")}</div>
            <div class="muted small">ตั้งแต่ ${esc(e.from)} · ผู้บันทึก <span translate="no">${esc(e.by)}</span></div>` : `<div class="stf-none">ยังไม่ระบุคน</div>`}
          ${old.length ? `<div class="muted small">ก่อนหน้านี้: ${old.map((p) => `<span class="nowrap">${esc(p.from)}–${esc(p.to)} <span translate="no">${esc(names(p.people))}</span></span>`).join(" · ")}</div>` : ""}
        </div>
        <button type="button" class="btn ${on ? "btn-ghost" : "btn-primary"}" id="stStaffBtn">${on ? "เปลี่ยนคน" : "เลือกคน"}</button></div>`;
    $("#stStaffBtn").onclick = () => open(station);
    drawPast(station);
  }
  // the last 14 days of this station; one request serves all stations, so prev / next does not load again
  const PAST = { log: null, at: 0, busy: false, failed: "" };
  const canHist = () => { const u = A().S.user; return !!u && (API.can(u, "staff") || API.can(u, "m_history")); };
  async function drawPast(station) {
    $("#stHist").hidden = !canHist();
    if (!canHist()) return;
    $("#stHistAll").onclick = () => openHist(station);
    const today = API.ymd(), d = new Date(); d.setDate(d.getDate() - 14);
    const box = $("#stHistRows");
    if (Date.now() - PAST.at > 10 * 60000 && !PAST.busy) {
      PAST.busy = true;
      if (!PAST.log) box.innerHTML = `<div class="empty">กำลังโหลด…</div>`;
      try { PAST.log = (await API.staff(API.ymd(d), today)).log || []; PAST.failed = ""; PAST.at = Date.now(); }
      catch (e) { PAST.failed = /Unknown action/.test(e.message) ? OLD_GS : e.message; }
      PAST.busy = false;
      station = A().S.station; if (!station) return; // the person may have moved on while it loaded
    }
    if (PAST.busy) return;
    // today comes from the live status (and the offline queue), older days from the request
    const log = (PAST.log || []).filter((e) => e.date < today).concat(todayLog());
    const rows = [...new Set(log.map((e) => e.date))].sort().reverse().flatMap((date) => periods(log, date, station).filter((p) => p.people.length));
    box.innerHTML = (PAST.failed ? `<div class="banner warn">โหลดประวัติไม่ได้: ${esc(PAST.failed)}</div>` : "") +
      (rows.map((p) => rowHtml(p, p.date)).join("") || (PAST.failed ? "" : `<div class="empty">ยังไม่มีประวัติใน 14 วันที่ผ่านมา</div>`));
  }

  // ------------------------------------------------------------ choose people
  const F = { st: "", pick: {}, base: {}, users: [], prev: null, saving: false, seq: 0 };
  async function open(station) {
    if (!A().requireUser(() => open(station), "staff")) return;
    const seq = ++F.seq, today = API.ymd(), log = todayLog(), now = API.hm();
    F.st = station || stations().find((s) => !current(s)) || stations()[0];
    F.pick = {}; F.base = {}; F.prev = null; F.saving = false;
    stations().forEach((s) => { const e = last(log, today, s); F.base[s] = e; F.pick[s] = e ? e.people.slice() : []; });
    // the first record of the day counts from the start of the shift, later ones from now
    const sh = CFG.SHIFTS[0].start;
    $("#stfTime").value = !log.length && now > sh ? sh : now;
    $("#stfDate").textContent = new Date().toLocaleDateString((window.PIU_I18N && window.PIU_I18N.locale) || "th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    $("#stfQ").value = ""; err(""); $("#stfPrev").hidden = true;
    $("#stfSave").disabled = false; $("#stfSave").textContent = "บันทึก";
    $("#stfEmps").innerHTML = `<div class="empty">กำลังโหลด…</div>`;
    drawStations();
    if (!$("#staffDlg").open) $("#staffDlg").showModal();
    try {
      // ADMIN looks after the web, not a line employee (same rule as the Skill Matrix)
      const list = ((await API.users()).users || []).map(API.normUser).filter((u) => u.active !== false && u.role !== "ADMIN");
      if (seq !== F.seq) return;
      F.users = list; drawEmps();
    } catch (e) { if (seq === F.seq) { $("#stfEmps").innerHTML = ""; err("โหลดรายชื่อพนักงานไม่ได้: " + e.message); } return; }
    if (stations().some((s) => F.base[s])) return;
    try { // nothing recorded today yet: offer the crew of the last working day
      const d = new Date(); d.setDate(d.getDate() - 14);
      const old = ((await API.staff(API.ymd(d), today)).log || []).filter((e) => e.date < today && e.people.length);
      if (seq !== F.seq || !old.length) return;
      const day = old.map((e) => e.date).sort().pop();
      F.prev = {}; stations().forEach((s) => {
        const e = periods(old, day, s).pop();
        F.prev[s] = (e ? e.people : []).filter((p) => F.users.some((u) => String(u.empId) === String(p.empId)));
      });
      $("#stfPrev").textContent = `ใช้ชุดเดียวกับวันที่ ${day}`; $("#stfPrev").hidden = false;
    } catch (e) { /* only a shortcut */ }
  }
  const err = (t) => { $("#stfErr").textContent = t; $("#stfErr").hidden = !t; };
  function drawStations() {
    $("#stfSt").innerHTML = stations().map((s) => `<button type="button" data-v="${esc(s)}" class="${s === F.st ? "on" : ""}" aria-pressed="${s === F.st}"><b>${esc(s)}</b><span translate="no">${F.pick[s].length ? esc(names(F.pick[s])) : "–"}</span></button>`).join("");
    $("#stfNow").textContent = F.st;
    $("#stfChips").innerHTML = F.pick[F.st].map((p) => `<button type="button" data-id="${esc(p.empId)}" translate="no">${esc(p.name || p.empId)} ✕</button>`).join("");
  }
  function drawEmps() {
    const q = $("#stfQ").value.trim().toLowerCase(), on = F.pick[F.st].map((p) => String(p.empId));
    $("#stfEmps").innerHTML = F.users.filter((u) => !q || (u.empId + " " + u.name).toLowerCase().includes(q)).map((u) => {
      const sel = on.includes(String(u.empId)), other = stations().filter((s) => s !== F.st && F.pick[s].some((p) => String(p.empId) === String(u.empId)));
      return `<button type="button" data-id="${esc(u.empId)}" class="${sel ? "on" : ""}" aria-pressed="${sel}"><i>${sel ? "✓" : ""}</i><span translate="no"><span class="mono">${esc(u.empId)}</span> ${esc(u.name)}</span>${other.length ? `<small class="chip">${esc(other.join(", "))}</small>` : ""}${API.canStation(u, F.st) ? "" : `<small class="chip warn">ยังไม่ผ่านอบรม</small>`}</button>`;
    }).join("") || `<div class="empty">ไม่มีรายชื่อ</div>`;
  }
  function toggle(id) {
    const list = F.pick[F.st], u = F.users.find((x) => String(x.empId) === id);
    F.pick[F.st] = list.some((p) => String(p.empId) === id) ? list.filter((p) => String(p.empId) !== id) : u ? list.concat({ empId: u.empId, name: u.name }) : list;
    const top = $("#stfEmps").scrollTop; err(""); drawStations(); drawEmps(); $("#stfEmps").scrollTop = top;
  }
  async function save(ev) {
    ev.preventDefault(); if (F.saving) return;
    const { S, toast, refresh } = A(), time = $("#stfTime").value;
    const changed = stations().filter((s) => ids(F.pick[s]) !== ids(F.base[s] ? F.base[s].people : []));
    if (!changed.length) return err("ยังไม่มีการเปลี่ยนแปลง");
    if (!time) return err("ใส่เวลาเริ่ม");
    if (time > API.hm()) return err("เวลาเริ่มเป็นเวลาล่วงหน้าไม่ได้");
    const late = changed.find((s) => F.base[s] && F.base[s].time > time);
    if (late) return err(`${late} มีบันทึกตั้งแต่ ${F.base[late].time} แล้ว ใส่เวลาเริ่มตั้งแต่ ${F.base[late].time} ขึ้นไป`);
    err(""); F.saving = true; $("#stfSave").disabled = true; $("#stfSave").textContent = "กำลังบันทึก…";
    try {
      const r = await API.submit("staff", { empId: S.user.empId, name: S.user.name, model: S.model, time, items: changed.map((s) => ({ station: s, people: F.pick[s] })) });
      $("#staffDlg").close();
      toast(r.queued ? "ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้" : "บันทึกคนประจำสถานีแล้ว", r.queued ? "warn" : "ok");
      await refresh();
    } catch (e) { err("บันทึกไม่ได้: " + (/Unknown kind/.test(e.message) ? OLD_GS : e.message)); }
    finally { F.saving = false; $("#stfSave").disabled = false; $("#stfSave").textContent = "บันทึก"; }
  }

  // ------------------------------------------------------------ history: who was where, when
  const H = { from: "", to: "", time: "", st: "ALL", q: "", log: null, seq: 0 };
  function openHist(station) {
    const d = new Date(); H.to = API.ymd(d); d.setDate(d.getDate() - 7); H.from = API.ymd(d);
    H.time = ""; H.q = ""; H.st = station || "ALL"; H.log = null;
    $("#sthFrom").value = H.from; $("#sthTo").value = H.to; $("#sthTime").value = ""; $("#sthQ").value = "";
    $("#sthSt").innerHTML = `<button type="button" data-v="ALL">ทุกสถานี</button>` + stations().map((s) => `<button type="button" data-v="${esc(s)}">${esc(s)}</button>`).join("");
    $("#staffHistDlg").showModal(); loadHist();
  }
  async function loadHist() {
    const seq = ++H.seq; $("#sthCsv").disabled = true;
    $("#sthRows").innerHTML = `<div class="empty">กำลังโหลด…</div>`;
    try {
      const d = await API.staff(H.from, H.to); if (seq !== H.seq) return;
      H.log = withQueue(d.log || [], H.from, H.to);
      if (d.fromCache) A().toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
      drawHist();
    } catch (e) {
      if (seq !== H.seq) return;
      H.log = null; $("#sthRows").innerHTML = `<div class="banner warn">โหลดประวัติไม่ได้: ${esc(/Unknown action/.test(e.message) ? OLD_GS : e.message)}</div>`;
    }
  }
  function histRows() {
    const q = H.q.trim().toLowerCase(), out = [];
    const days = [...new Set(H.log.map((e) => e.date))].filter((d) => d >= H.from && d <= H.to).sort().reverse();
    days.forEach((date) => stations().filter((s) => H.st === "ALL" || s === H.st).forEach((station) => {
      let ps = periods(H.log, date, station);
      if (H.time) ps = [at(ps, H.time)].filter(Boolean);
      ps.filter((p) => p.people.length && (!q || p.people.some((x) => (x.empId + " " + x.name).toLowerCase().includes(q)))).forEach((p) => out.push(p));
    }));
    return out;
  }
  const until = (p) => p.to || (p.date === API.ymd() ? "ปัจจุบัน" : "จบวัน");
  const rowHtml = (p, label) => `<div class="sth-row"><b class="mono">${esc(label)}</b><div><div class="sth-who" translate="no">${p.people.map((x) => `<span>${esc(x.name)} <i class="mono">${esc(x.empId)}</i></span>`).join("")}</div>
        <div class="muted small">ผู้บันทึก <span translate="no">${esc(p.by)}</span> · บันทึกเมื่อ ${esc(p.ts.slice(11, 16))}</div></div><span class="sth-time">${esc(p.from)}–${esc(until(p))}</span></div>`;
  function drawHist() {
    $$("#sthSt button").forEach((b) => b.classList.toggle("on", b.dataset.v === H.st));
    if (!H.log) return;
    const rows = histRows(); let day = "";
    $("#sthCsv").disabled = !rows.length;
    $("#sthRows").innerHTML = rows.map((p) => {
      const head = p.date !== day ? `<h3 class="sth-day mono">${esc(day = p.date)}</h3>` : "";
      return head + rowHtml(p, p.station);
    }).join("") || `<div class="empty">ไม่พบบันทึกคนประจำสถานีตามเงื่อนไขนี้</div>`;
  }
  function csv() {
    // a leading = + - @ would run as a formula in Excel
    const cell = (v) => { let s = String(v == null ? "" : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [["Date", "Station", "From", "To", "EmpID", "Name", "Model", "RecordedBy", "RecordedAt"]];
    histRows().forEach((p) => p.people.forEach((x) => rows.push([p.date, p.station, p.from, p.to, x.empId, x.name, p.model, p.by, p.ts])));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `PIU_StationStaff_${H.from}_${H.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("#staffBtn").onclick = () => open();
    $("#staffHistBtn").onclick = () => openHist();
    $("#stfCancel").onclick = () => $("#staffDlg").close();
    $("#staffForm").addEventListener("submit", save);
    $("#stfQ").oninput = drawEmps;
    $("#stfQ").onkeydown = (e) => { if (e.key === "Enter") e.preventDefault(); }; // Enter while searching must not save
    $("#stfSt").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; F.st = b.dataset.v; $("#stfQ").value = ""; drawStations(); drawEmps(); });
    $("#stfChips").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) toggle(b.dataset.id); });
    $("#stfEmps").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) toggle(b.dataset.id); });
    $("#stfPrev").onclick = () => { stations().forEach((s) => { if (!F.pick[s].length) F.pick[s] = F.prev[s].slice(); }); $("#stfPrev").hidden = true; drawStations(); drawEmps(); };
    $("#sthClose").onclick = () => $("#staffHistDlg").close();
    $("#sthCsv").onclick = csv;
    const range = () => { const a = $("#sthFrom").value, b = $("#sthTo").value; if (!a || !b) return; H.from = a < b ? a : b; H.to = a < b ? b : a; loadHist(); };
    $("#sthFrom").onchange = range; $("#sthTo").onchange = range;
    $("#sthTime").onchange = (e) => { H.time = e.target.value; drawHist(); };
    $("#sthQ").oninput = (e) => { H.q = e.target.value; drawHist(); };
    $("#sthSt").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { H.st = b.dataset.v; drawHist(); } });
  });
  window.PIU_STAFF = { nodeHtml, renderBar, renderStation, whoAt, open, openHist };
})();
