/* PIU Line · Skill exams + Skill Matrix
 * Skill Matrix page ("skill"): every employee x skill (P1..G01) with the latest exam level, L3+ count and gap vs the
 *   position target. Tap a cell for the exam history, scores and photo evidence.
 * Exam page ("exam"): assessor (LEADER / QC / ADMIN) runs TWO separate exams per person and skill:
 *   W written: A (auto-scored) -> C problem solving;  B practical (at the station, queue + pausable draft): checklist -> photo evidence -> save.
 *   Operators can do the written parts as practice (not saved).
 * Question bank, positions, level rules: sheets ExamConfig / ExamBank / ExamPractical (ADMIN imports the bank file here).
 * Uses app internals from app.js (window.PIU_APP).
 */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.PIU_APP;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n1 = (v) => (v == null || isNaN(v) ? "–" : (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 }));
  const CAT_COLORS = { "Station / Process": "#2563eb", "Machine / Tool": "#7c3aed", Quality: "#059669", Safety: "#f59e0b", General: "#64748b" };
  const catColor = (c) => CAT_COLORS[c] || "#0ea5e9";
  // skill display name: Thai name in Thai UI, the English name (Name column) in English / Chinese UI
  const skName = (s) => (!s ? "" : window.PIU_I18N && PIU_I18N.lang !== "th" ? (s.name || s.nameTH || "") : (s.nameTH || s.name || ""));
  const LV = [
    { c: "#94a3b8", t: "ยังทำไม่ได้ / ยังไม่ผ่าน" },
    { c: "#f59e0b", t: "ทำได้ภายใต้การดูแล" },
    { c: "#3b82f6", t: "ทำได้เองตามมาตรฐาน" },
    { c: "#10b981", t: "ทำได้ดี ตรวจงาน / แก้ปัญหาได้" },
    { c: "#7c3aed", t: "ผู้เชี่ยวชาญ สอนงานผู้อื่นได้" }
  ];
  const DEF = { A_MAX: 30, B_MAX: 50, C_MAX: 20, A_COUNT: 10, C_COUNT: 4, L1_MIN: 50, L2_MIN: 70, L2_B_MIN: 40, L3_MIN: 85, L3_C_MIN: 14, L4_MIN: 95, CC_CAP: 1, CC_WRITTEN: "N", PHOTO_MIN: 1, VALID_MONTHS: "" };
  const THAI = ["ก", "ข", "ค", "ง"], MAXPH = 12;
  const RUN_KEY = "piu.examRun", DRAFT_KEY = "piu.examDrafts";
  const X = { data: null, sm: null, users: null, pos: "ALL", q: "", onlyNeed: false, results: null, run: null, err: "", busy: false };

  // ------------------------------------------------------------ shared rules (same as gas/Code.gs examLevel_)
  function levelOf(sc, set, taught, ccFail) {
    const max = (sc.a == null ? 0 : set.A_MAX) + (sc.b == null ? 0 : set.B_MAX) + (sc.c == null ? 0 : set.C_MAX);
    const total = max ? Math.round(1000 * ((sc.a || 0) + (sc.b || 0) + (sc.c || 0)) / max) / 10 : 0;
    const b = sc.b == null ? null : sc.b * 50 / set.B_MAX, c = sc.c == null ? null : sc.c * 20 / set.C_MAX;
    let L = 0;
    if (total >= set.L1_MIN) L = 1;
    if (L >= 1 && total >= set.L2_MIN && (b == null || b >= set.L2_B_MIN)) L = 2;
    if (L >= 2 && total >= set.L3_MIN && (c == null || c >= set.L3_C_MIN)) L = 3;
    if (L >= 3 && total >= set.L4_MIN && taught) L = 4;
    if (ccFail) L = Math.min(L, Number(set.CC_CAP) || 0);
    return { total, level: L };
  }
  const inList = (list, v) => { const l = String(list || "").toUpperCase().split(/[,;\s]+/).filter(Boolean); return !l.length || l.includes("ALL") || l.includes(String(v || "").toUpperCase()); };
  const settings = (d) => Object.assign({}, DEF, (d && d.settings) || {});
  const skillsOf = (cfg) => (cfg || []).filter((r) => r.type === "SKILL");
  const positionsOf = (cfg) => (cfg || []).filter((r) => r.type === "POSITION");
  const needList = (p) => (p ? String(p.value || "").toUpperCase().split(/[,;\s]+/).filter(Boolean) : []);
  // skills a person must take: set for this person on the web > set for the position on the web > ExamConfig POSITION.Value
  const NOP_DEFAULT = ["P4", "Q2", "S1", "G01"]; // skills with a written test only (no practical part)
  const reqOf = (d) => Object.assign({ pos: {}, emp: {}, nop: NOP_DEFAULT }, (d && d.req) || {});
  const nopOf = (d) => reqOf(d).nop || NOP_DEFAULT;
  function needFor(d, p, empId, posKey) {
    const r = reqOf(d), pk = String(posKey || "").toUpperCase();
    if (empId && r.emp[empId]) return r.emp[empId];
    if (r.pos[pk]) return r.pos[pk];
    return needList(p);
  }
  const needSource = (d, empId, posKey) => { const r = reqOf(d); return empId && r.emp[empId] ? "ตั้งเฉพาะคนนี้" : r.pos[String(posKey || "").toUpperCase()] ? "ตั้งตามตำแหน่ง (จากหน้าเว็บ)" : "ค่าตั้งต้นของตำแหน่ง (ชีต ExamConfig)"; };
  const lvChip = (L, extra) => L == null ? `<span class="lv lv-none">–</span>` : `<span class="lv lv-${L}${extra || ""}">L${L}</span>`;
  const driveId = (u) => { const m = /\/d\/([\w-]{20,})/.exec(u || "") || /[?&]id=([\w-]{20,})/.exec(u || ""); return m ? m[1] : ""; };
  const thumb = (u, w) => /^data:image\//.test(u) ? u : driveId(u) ? "https://drive.google.com/thumbnail?id=" + driveId(u) + "&sz=w" + (w || 480) : u;
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const modelShort = (code) => { const m = (A().S.models || []).find((x) => x.code === code); return code ? (m ? m.short || code : code) : "ทุกรุ่น"; };

  async function loadData(force) {
    const { API } = A();
    if (!X.data || force) {
      const d = await API.exam();
      if (d.config === undefined) throw new Error("Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ กด New version แล้วรัน setupSheets");
      X.data = d;
    }
    return X.data;
  }

  // ============================================================ SKILL MATRIX
  async function showMatrix(force) {
    const { API } = A();
    const root = $("#skm");
    if (!X.sm || force) {
      root.innerHTML = `<div class="empty">กำลังโหลด Skill Matrix…</div>`;
      try {
        const d = await API.skillMatrix();
        if (d.levels === undefined) throw new Error("Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ กด New version แล้วรัน setupSheets");
        X.sm = d;
        if (d.fromCache) A().toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
      } catch (e) { root.innerHTML = `<div class="banner warn">โหลด Skill Matrix ไม่ได้: ${esc(e.message)}</div>`; return; }
    }
    renderMatrix();
  }

  // ADMIN = ผู้สร้าง/ดูแลเว็บ ไม่ใช่พนักงานไลน์ จึงไม่อยู่ใน Skill Matrix และไม่เป็นผู้สอบ
  const isAdmin = (u) => String((u && u.role) || "").toUpperCase() === "ADMIN";
  // levels of the model chosen on the matrix (X.mdl: ALL = combined view of every model)
  // practical only after the written exam of that skill is passed (A + C reaches L1)
  const wPassed = (empId, skill) => {
    const x = ((X.sm && X.sm.levels) || {})[String(empId)]; const l = x && x[skill]; if (!l || !l.wDate) return false;
    const set = settings(X.data || X.sm), mx = (l.a == null ? 0 : set.A_MAX) + (l.c == null ? 0 : set.C_MAX);
    return !!mx && 100 * ((l.a || 0) + (l.c || 0)) / mx >= set.L1_MIN;
  };
  const levelsFor = (d) => (X.mdl && X.mdl !== "ALL" && d.levelsM ? d.levelsM[X.mdl] || {} : d.levels || {});
  function matrixRows() {
    const d = X.sm, skills = skillsOf(d.config), pos = {};
    positionsOf(d.config).forEach((p) => (pos[p.key] = p));
    const q = X.q.trim().toLowerCase();
    return (d.users || []).filter((u) => u.active !== false && !isAdmin(u))
      .filter((u) => X.pos === "ALL" || (u.position || "") === X.pos || (X.pos === "-" && !u.position))
      .filter((u) => !q || (u.empId + " " + u.name).toLowerCase().includes(q))
      .map((u) => {
        const p = pos[u.position], need = needFor(d, p, u.empId, u.position), lv = (levelsFor(d)[u.empId]) || {};
        let l3 = 0, gap = 0, done = 0;
        const cells = skills.map((s) => {
          const x = lv[s.key], L = x && !x.expired && !x.pending ? x.level : null, req = need.includes(s.key);
          if (L != null && L >= 3) l3++;
          const short = req && (L == null || L < ((p && p.target) || 0));
          if (short) gap++; else if (req) done++;
          return { s, x, L, req, short };
        });
        return { u, p, need, cells, l3, gap, done };
      })
      .sort((a, b) => String(a.u.position || "~").localeCompare(String(b.u.position || "~")) || String(a.u.empId).localeCompare(String(b.u.empId)));
  }

  function renderMatrix() {
    const d = X.sm, root = $("#skm"), { API, S } = A();
    const skills = skillsOf(d.config), positions = positionsOf(d.config);
    if (!skills.length) {
      root.innerHTML = `<div class="banner warn">ยังไม่มีรายชื่อทักษะในชีต ExamConfig: ผู้ดูแลระบบเปิดเมนู "ข้อสอบ" แล้วกด "นำเข้าคลังข้อสอบ" ก่อน</div>`; return;
    }
    const rows = matrixRows();
    const cats = []; skills.forEach((s) => { const last = cats[cats.length - 1]; if (last && last.name === s.category) last.n++; else cats.push({ name: s.category, n: 1 }); });
    const reqTotal = rows.reduce((t, r) => t + r.need.length, 0), reqDone = rows.reduce((t, r) => t + r.done, 0);
    const cov = skills.map((s) => rows.filter((r) => r.cells.find((c) => c.s.key === s.key && c.L != null && c.L >= 3)).length);
    const posName = (k) => (positions.find((p) => p.key === k) || {}).name || k || "ไม่ระบุตำแหน่ง";
    const canExam = API.can(S.user, "exam");
    root.innerHTML = `
      <div class="skm-kpis">
        <div class="skm-kpi"><b>${rows.length}</b><span>พนักงาน</span></div>
        <div class="skm-kpi"><b>${reqTotal ? Math.round(100 * reqDone / reqTotal) : 0}%</b><span>ผ่านเป้าตามตำแหน่ง (${reqDone}/${reqTotal})</span></div>
        <div class="skm-kpi"><b>${rows.reduce((t, r) => t + r.gap, 0)}</b><span>Gap ที่ต้องสอบ / อบรมเพิ่ม</span></div>
        <div class="skm-kpi"><b>${rows.reduce((t, r) => t + r.l3, 0)}</b><span>ทักษะระดับ L3 ขึ้นไป</span></div>
      </div>
      <div class="skm-filter">
        <div class="h-quick" id="skmMdl"><button data-mdl="ALL" class="${!X.mdl || X.mdl === "ALL" ? "on" : ""}">รวมทุกรุ่น</button>${S.models.map((m) => `<button data-mdl="${esc(m.code)}" class="${X.mdl === m.code ? "on" : ""}">${esc(m.short || m.code)}</button>`).join("")}</div>
        <div class="h-quick"><button data-pos="ALL" class="${X.pos === "ALL" ? "on" : ""}">ทุกตำแหน่ง</button>${positions.map((p) => `<button data-pos="${esc(p.key)}" class="${X.pos === p.key ? "on" : ""}">${esc(p.name)}</button>`).join("")}<button data-pos="-" class="${X.pos === "-" ? "on" : ""}">ไม่ระบุ</button></div>
        <input class="input" id="skmQ" placeholder="ค้นหารหัส / ชื่อ" value="${esc(X.q)}">
        ${API.can(S.user, "skillreq") ? `<button class="btn btn-ghost" id="skmReq">⚙ ตั้งทักษะที่ต้องสอบ</button>` : ""}
      </div>
      <div class="card skm-card"><div class="table-wrap skm-wrap"><table class="skm">
        <thead>
          <tr class="skm-cat"><th class="sk-l" colspan="3"></th>${cats.map((c) => `<th colspan="${c.n}" style="background:${catColor(c.name)}">${esc(c.name)}</th>`).join("")}<th colspan="2" class="sum">สรุป</th></tr>
          <tr class="skm-sk"><th class="sk-l sk-id">รหัส</th><th class="sk-l sk-nm">ชื่อ</th><th class="sk-l sk-ps">ตำแหน่ง</th>
            ${skills.map((s) => `<th style="--c:${catColor(s.category)}" title="${esc(skName(s))}">${s.cc ? `<i class="cc">CC</i>` : ""}<div class="vt">${esc(s.name)}</div><small>${esc(s.key)}</small></th>`).join("")}
            <th class="sum-h" title="จำนวนทักษะที่ได้ L3 ขึ้นไป"><div class="vt">ทักษะ</div><small>L3+</small></th><th class="sum-h" title="ทักษะที่ตำแหน่งนี้ต้องผ่าน แต่ยังไม่ถึงเป้า"><div class="vt">ต้องสอบเพิ่ม</div><small>Gap</small></th></tr>
        </thead>
        <tbody>${rows.length ? rows.map((r) => `<tr>
            <td class="sk-l sk-id mono">${esc(r.u.empId)}</td><td class="sk-l sk-nm skm-nm-edit" data-req="${esc(r.u.empId)}" title="แตะเพื่อดูประวัติสอบรายข้อ">${esc(r.u.name)}${r.need.length !== needList(r.p).length || r.need.some((k) => !needList(r.p).includes(k)) ? ` <i class="req-mark" title="ตั้งต่างจากค่าตั้งต้น">✎</i>` : ""}</td><td class="sk-l sk-ps"><span class="pos-tag">${esc(r.u.position || "–")}</span>${r.p ? `<small>เป้า L${r.p.target}</small>` : ""}</td>
            ${r.cells.map((c) => `<td class="skc ${c.req ? "req" : ""} ${c.short ? "short" : ""} ${c.x && c.x.expired ? "exp" : ""}" data-emp="${esc(r.u.empId)}" data-sk="${esc(c.s.key)}" title="${esc(c.s.key + " " + (c.s.nameTH || c.s.name))}${c.x ? esc(" · " + c.x.total + " คะแนน · " + c.x.date + (c.x.expired ? " (หมดอายุ)" : "")) : c.req ? " · ต้องสอบ" : ""}">
                ${c.x && c.x.pending ? `<span class="lv lv-wait" title="${c.x.pending === "B" ? "สอบข้อเขียนแล้ว รอสอบปฏิบัติ" : "สอบปฏิบัติแล้ว รอสอบข้อเขียน"}">${c.x.pending === "B" ? "รอปฏิบัติ" : "รอข้อเขียน"}</span>` : c.x ? lvChip(c.x.level, c.x.expired ? " lv-exp" : "") + (c.x.cc ? `<i class="ccx" title="ผิดข้อ CC">!</i>` : "") : c.req ? `<span class="lv lv-need">สอบ</span>` : `<span class="lv lv-none">·</span>`}</td>`).join("")}
            <td class="sum-c"><b>${r.l3}</b></td><td class="sum-c ${r.gap ? "gap" : "nogap"}"><b>${r.gap}</b></td></tr>`).join("")
          : `<tr><td colspan="${skills.length + 5}" class="empty">ไม่มีรายชื่อ${X.pos !== "ALL" ? "ในตำแหน่ง " + esc(posName(X.pos)) : ""} (เพิ่มพนักงานและตำแหน่งที่เมนู "พนักงาน")</td></tr>`}</tbody>
        <tfoot><tr><td class="sk-l" colspan="3">จำนวนคน L3+ ต่อทักษะ</td>${cov.map((n) => `<td class="cov ${n >= 2 ? "ok" : n ? "warn" : "ng"}">${n}</td>`).join("")}<td colspan="2"></td></tr></tfoot>
      </table></div></div>
      <div class="skm-legend">
        ${LV.map((l, i) => `<div>${lvChip(i)} ${esc(l.t)}</div>`).join("")}
        <div><span class="lv lv-need">สอบ</span> ต้องสอบตามตำแหน่ง ยังไม่มีผล</div>
        <div><span class="lv lv-wait">รอปฏิบัติ</span> สอบข้อเขียนแล้ว ยังไม่ได้สอบปฏิบัติ (Level คิดเมื่อสอบครบ)</div>
        <div><span class="lv lv-2 lv-exp">L2</span> ผลสอบหมดอายุ</div>
        <div><i class="ccx">!</i> ผิดข้อ CC (Level ถูกจำกัด)</div>
        <div class="muted">ปุ่ม รวมทุกรุ่น / KSB125 / KSB100 ด้านบน = ดู Level รวมทุกรุ่น หรือแยกตามรุ่นที่สอบ · </div>
        <div class="muted">ช่องพื้นชมพู = ยังไม่ถึงเป้าของตำแหน่ง · แตะช่องเพื่อดูประวัติสอบและรูปหลักฐาน${canExam ? " หรือเริ่มสอบ" : ""}</div>
      </div>`;
    $$("#skmMdl [data-mdl]", root).forEach((b) => (b.onclick = () => { X.mdl = b.dataset.mdl; renderMatrix(); }));
    $$(".skm-filter [data-pos]", root).forEach((b) => (b.onclick = () => { X.pos = b.dataset.pos; renderMatrix(); }));
    const qi = $("#skmQ", root); qi.oninput = () => { X.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { renderMatrix(); const n = $("#skmQ"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
    const rq = $("#skmReq", root); if (rq) rq.onclick = () => openReqDlg("POS", X.pos !== "ALL" && X.pos !== "-" ? X.pos : (positions[0] || {}).key);
    $$("td[data-req]", root).forEach((td) => (td.onclick = () => openPerson(td.dataset.req)));
    $$("td.skc", root).forEach((td) => (td.onclick = () => openHistory(td.dataset.emp, td.dataset.sk)));
  }



  // ------------------------------------------------------------ one person: every exam session item by item, and what is still open
  async function openPerson(empId) {
    const dlg = $("#examDlg"), body = $("#examDlgBody"), { API, S } = A();
    const u = ((X.sm && X.sm.users) || X.users || []).find((x) => String(x.empId) === String(empId)) || { empId, name: "" };
    body.innerHTML = `<h2>ประวัติสอบ · ${esc(u.name || empId)}</h2><div class="muted">${esc(u.empId)} ${u.position ? "· " + esc(u.position) : ""}</div><div class="empty">กำลังโหลด…</div>`;
    if (!dlg.open) dlg.showModal();
    let list = [];
    try { if (!X.data) await loadData(); list = (await API.examResults(empId, "")).results || []; } catch (e) { body.querySelector(".empty").textContent = "โหลดไม่ได้: " + e.message; return; }
    const d = X.data, skills = skillsOf((X.sm || d).config), sk = (k) => skills.find((x) => x.key === k) || { key: k, name: k };
    const pos = positionsOf((X.sm || d).config).find((x) => x.key === u.position);
    const stOf = (pid) => (pById(pid) || {}).station || "";
    // 1) group results into sessions: practical rows of one sitting share an id prefix
    const sess = {};
    list.forEach((r) => {
      const key = r.kind === "B" && /^EXB/.test(r.examId) ? r.examId.replace(/-[^-]+$/, "") : r.examId;
      const e = (sess[key] = sess[key] || { key, kind: r.kind || "F", ts: r.ts, date: r.date, time: r.time, assessor: r.assessor || r.assessorId, model: r.model, rows: [], photos: r.photos || [], detail: null });
      e.rows.push(r);
      let dj = null; try { dj = JSON.parse(r.detail || "null"); } catch (x) { dj = null; }
      if (dj) { e.detail = e.detail || { a: [], c: [], b: [], ph: [] }; e.detail.a = e.detail.a.concat(dj.a || []); e.detail.c = e.detail.c.concat(dj.c || []); e.detail.b = e.detail.b.concat(dj.b || []); if ((dj.ph || []).length) e.detail.ph = dj.ph; }
    });
    X.psSess = sess;
    const sessions = Object.values(sess).sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const chip = (v) => `<span class="rs rs-${v}">${v === "NA" ? "N/A" : v}</span>`;
    const card = (e, i) => {
      if (e.kind === "B") {
        // merge duplicate lines (same station + same wording belong to several skills)
        const lines = {}, order = [];
        ((e.detail && e.detail.b) || []).forEach((x) => { const p = pById(x[0]) || { item: x[0], station: "", skill: "" }; const k = (p.station || "") + "|" + p.item; if (!lines[k]) { lines[k] = { p, res: x[1], note: x[2], skills: [], pids: [] }; order.push(k); } lines[k].skills.push(p.skill); lines[k].pids.push(x[0]); if (x[1] === "NG") lines[k].res = "NG"; });
        const byStation = {}; order.forEach((k) => (byStation[lines[k].p.station || "ALL"] = byStation[lines[k].p.station || "ALL"] || []).push(lines[k]));
        const sts = Object.keys(byStation).sort((a, b) => stKey(a).localeCompare(stKey(b)));
        const phs = e.photos || [], phMap = {}; let off = 0;
        ((e.detail && e.detail.ph) || []).forEach((x) => { phMap[x[0]] = phs.slice(off, off + x[1]); off += x[1]; });
        const extra = phs.slice(off);
        const all = order.map((k) => lines[k]), cnt = (v) => all.filter((x) => x.res === v).length;
        return `<details class="exh ps-card" ${i === 0 ? "open" : ""}><summary><b>🛠 สอบปฏิบัติ ${esc(modelShort(e.model))}</b> <span class="muted small">${esc(e.date)} ${esc(e.time || "")} · ผู้ประเมิน ${esc(e.assessor || "-")}</span>
            <span class="ps-sum">${chip("OK")} ${cnt("OK")} ${chip("NG")} ${cnt("NG")} ${chip("NA")} ${cnt("NA")}</span></summary>
          <div class="ps-sk">${e.rows.slice().sort((a, b) => a.skill.localeCompare(b.skill)).map((r) => `<span class="pill">${esc(r.skill)} · B ${n1(r.b)}${r.ccFail ? " · CC NG" : ""}</span>`).join(" ")}</div>
          ${sts.length ? sts.map((st) => `<div class="ps-st"><h4>${esc(st === "ALL" ? "ทั่วไป" : st)}</h4>
              ${byStation[st].map((x) => `<div class="ps-it r-${x.res}">${chip(x.res)}<div><b translate="no">${esc(x.p.item)}</b> <span class="exb-sk">${esc(Array.from(new Set(x.skills)).join(" · "))}</span>${x.note ? `<div class="muted small">หมายเหตุ: ${esc(x.note)}</div>` : ""}</div></div>`).join("")}
              ${(phMap[st] || []).length ? `<div class="exh-ph">${phMap[st].map((p2) => `<a href="${esc(/^data:/.test(p2) ? "#" : p2)}" target="_blank" rel="noopener"><img src="${esc(thumb(p2))}" alt="รูป ${esc(st)}" loading="lazy"></a>`).join("")}</div>` : st !== "ALL" ? `<div class="muted small">ไม่มีรูปสถานีนี้</div>` : ""}</div>`).join("") : `<div class="muted small">ไม่มีรายละเอียดรายข้อ</div>`}
          ${extra.length ? `<div class="exh-ph">${extra.map((p2) => `<a href="${esc(/^data:/.test(p2) ? "#" : p2)}" target="_blank" rel="noopener"><img src="${esc(thumb(p2))}" alt="รูปเพิ่ม" loading="lazy"></a>`).join("")}</div>` : ""}
          ${e.rows[0].note ? `<div class="muted small">หมายเหตุผู้ประเมิน: ${esc(e.rows[0].note)}</div>` : ""}
          ${API.can(S.user, "examedit") && e.detail ? `<div class="row gap-s end mt"><button class="btn btn-ghost" data-edit="${esc(e.key)}">✎ แก้ไขผลสอบ (ADMIN)</button></div>` : ""}</details>`;
      }
      const r = e.rows[0], dj = e.detail || { a: [], c: [] }, bank = d.bank;
      const wrong = dj.a.concat(dj.c).filter((x) => !x[2]).map((x) => (bank.find((q) => q.qid === x[0]) || { q: x[0] }).q);
      const tot = dj.a.length + dj.c.length;
      return `<details class="exh ps-card" ${i === 0 ? "open" : ""}><summary><b>📝 ${r.kind === "W" ? "สอบข้อเขียน" : "สอบรวม"} ${esc(r.skill)}</b> <span class="muted small">${esc(r.date)} ${esc(r.time || "")} · ผู้ประเมิน ${esc(r.assessor || "-")}</span>
          <span class="ps-sum">A ${n1(r.a)} · C ${n1(r.c)}${r.kind ? "" : " · B " + n1(r.b)} · ${lvChip(r.kind ? null : r.level)}</span></summary>
        ${tot ? `<div class="muted small">ตอบถูก ${tot - wrong.length} / ${tot} ข้อ</div>` : ""}${wrong.length ? `<h4>ข้อที่ตอบผิด</h4><ul class="ex-wrong">${wrong.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : ""}</details>`;
    };
    // 2) what is still open
    const open = [];
    const lv = ((X.sm && X.sm.levels) || {})[empId] || {};
    const pend = Object.keys(lv).filter((k) => lv[k].pending);
    if (pend.filter((k) => lv[k].pending === "B").length) open.push(`ยังไม่ได้สอบปฏิบัติ: ${pend.filter((k) => lv[k].pending === "B").map((k) => `<b>${esc(k)}</b>`).join(" ")}`);
    if (pend.filter((k) => lv[k].pending === "W").length) open.push(`ยังไม่ได้สอบข้อเขียน: ${pend.filter((k) => lv[k].pending === "W").map((k) => `<b>${esc(k)}</b>`).join(" ")}`);
    const never = needFor(X.sm || d, pos, empId, u.position).filter((k) => !lv[k]);
    if (never.length) open.push(`ต้องสอบแต่ยังไม่เคยสอบ: ${never.map((k) => `<b>${esc(k)}</b>`).join(" ")}`);
    const dr = drafts();
    Object.keys(dr).forEach((k) => {
      const r = dr[k]; if (!r || r.saved || !r.cand || String(r.cand.empId) !== String(empId)) return;
      if (r.kind === "B") {
        const left = {}; let n = 0;
        r.prac.forEach((x) => { if (x.res) return; n++; const st = stOf(x.pid) || "ALL"; left[st] = (left[st] || 0) + 1; });
        open.push(`ร่างสอบปฏิบัติ ${esc(modelShort(r.model))} ค้างอยู่ในเครื่องนี้ (${esc(r.started ? r.started.slice(0, 10) : "")}): ประเมินแล้ว ${r.prac.length - n} / ${r.prac.length} ข้อ${n ? " · เหลือ " + Object.keys(left).sort().map((st) => esc(st === "ALL" ? "ทั่วไป" : st) + " " + left[st]).join(", ") : ""}`);
      } else open.push(`ร่างข้อเขียน ${esc(r.skill)} ค้างอยู่ในเครื่องนี้: ตอบแล้ว ${r.qa.concat(r.qc).filter((x) => x.pick).length} / ${r.qa.length + r.qc.length} ข้อ`);
    });
    const canReq = API.can(S.user, "skillreq"), canExam = API.can(S.user, "exam");
    body.innerHTML = `<h2>ประวัติสอบ · ${esc(u.name || empId)}</h2><div class="muted">${esc(u.empId)} ${u.position ? "· " + esc(u.position) : ""} · ต้องสอบ ${needFor(X.sm || d, pos, empId, u.position).length} ทักษะ (${esc(needSource(X.sm || d, empId, u.position))})</div>
      <div class="ps-open ${open.length ? "" : "ok"}"><h4>ยังเหลืออะไร</h4>${open.length ? `<ul>${open.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<div>ไม่มีรายการค้าง</div>`}</div>
      <h4>ประวัติการสอบ (${sessions.length} ครั้ง) <span class="muted small">แตะเพื่อเปิด / ปิดรายข้อ</span></h4>
      ${sessions.length ? sessions.map(card).join("") : `<div class="empty">ยังไม่เคยสอบ</div>`}
      <div class="row gap-s end mt wrap">${canExam ? `<button class="btn btn-primary" id="psExam">ไปหน้าสอบ</button>` : ""}${canReq ? `<button class="btn btn-ghost" id="psReq">⚙ ตั้งทักษะที่ต้องสอบ</button>` : ""}<button class="btn btn-ghost" id="psClose">ปิด</button></div>`;
    $("#psClose", body).onclick = () => dlg.close();
    const pe = $("#psExam", body); if (pe) pe.onclick = () => { dlg.close(); X.form = Object.assign({}, X.form, { empId: u.empId, position: u.position || "", showAll: false, bsig: "" }); X.preset = { empId: u.empId, kind: "B" }; A().setView("exam"); };
    const pr = $("#psReq", body); if (pr) pr.onclick = () => openReqDlg("EMP", empId);
    $$("[data-edit]", body).forEach((b) => (b.onclick = () => openEditB(empId, b.dataset.edit)));
  }

  // ------------------------------------------------------------ ADMIN: correct a past practical session (scores + levels recomputed, no history kept)
  function openEditB(empId, key) {
    const body = $("#examDlgBody"), { API, S } = A(), e = (X.psSess || {})[key];
    if (!e || !e.detail) { A().toast("ไม่พบรายละเอียดการสอบนี้", "ng"); return; }
    const lines = {}, order = [];
    (e.detail.b || []).forEach((x) => { const p = pById(x[0]) || { item: x[0], station: "", skill: "" }; const k = (p.station || "") + "|" + p.item; if (!lines[k]) { lines[k] = { p, res: x[1], note: x[2] || "", skills: [], pids: [] }; order.push(k); } lines[k].skills.push(p.skill); lines[k].pids.push(x[0]); if (x[1] === "NG") lines[k].res = "NG"; });
    const orig = order.map((k) => ({ res: lines[k].res, note: lines[k].note }));
    const cur = order.map((k) => ({ res: lines[k].res, note: lines[k].note }));
    const byStation = {}; order.forEach((k, i) => (byStation[lines[k].p.station || "ALL"] = byStation[lines[k].p.station || "ALL"] || []).push(i));
    const sts = Object.keys(byStation).sort((a, b) => stKey(a).localeCompare(stKey(b)));
    body.innerHTML = `<h2>✎ แก้ไขผลสอบปฏิบัติ</h2><div class="muted">${esc(empId)} · ${esc(modelShort(e.model))} · ${esc(e.date)} · ผู้ประเมินเดิม ${esc(e.assessor || "-")}</div>
      <div class="banner warn mt">แก้ได้เฉพาะผลรายข้อและหมายเหตุ ระบบคำนวณคะแนนและ Level ใหม่ (ไม่เก็บประวัติการแก้)</div>
      ${sts.map((st) => `<div class="ps-st"><h4>${esc(st === "ALL" ? "ทั่วไป" : st)}</h4>${byStation[st].map((i) => { const x = lines[order[i]];
        return `<div class="ed-it" data-i="${i}"><div class="ed-t"><b translate="no">${esc(x.p.item)}</b> <span class="exb-sk">${esc(Array.from(new Set(x.skills)).join(" · "))}</span></div>
          <div class="exb-r seg">${["OK", "NG", "NA"].map((v) => `<button data-v="${v}" class="${x.res === v ? "active" : ""}">${v === "NA" ? "N/A" : v}</button>`).join("")}</div>
          <input class="input ed-n" placeholder="หมายเหตุ" value="${esc(x.note)}"></div>`; }).join("")}</div>`).join("")}
      <div class="row gap-s end mt wrap"><button class="btn btn-ghost" id="edBack">ยกเลิก</button><button class="btn btn-primary" id="edSave" disabled>บันทึกการแก้ไข</button></div>`;
    const changedList = () => cur.map((c, i) => (c.res !== orig[i].res || c.note !== orig[i].note ? i : -1)).filter((i) => i >= 0);
    const upd = () => { $("#edSave", body).disabled = !changedList().length; };
    $$(".ed-it", body).forEach((row) => {
      const i = Number(row.dataset.i);
      $$("button[data-v]", row).forEach((b) => (b.onclick = () => { cur[i].res = b.dataset.v; $$("button", row).forEach((y) => y.classList.toggle("active", y === b)); row.classList.toggle("ed-changed", cur[i].res !== orig[i].res || cur[i].note !== orig[i].note); upd(); }));
      $(".ed-n", row).oninput = (ev) => { cur[i].note = ev.target.value; row.classList.toggle("ed-changed", cur[i].res !== orig[i].res || cur[i].note !== orig[i].note); upd(); };
    });
    $("#edBack", body).onclick = () => openPerson(empId);
    $("#edSave", body).onclick = async () => {
      const btn = $("#edSave", body); btn.disabled = true; btn.textContent = "กำลังบันทึก…";
      const changes = [].concat(...changedList().map((i) => lines[order[i]].pids.map((pid) => ({ pid, res: cur[i].res, note: cur[i].note }))));
      try {
        const r = await API.submit("examedit", { empId: S.user.empId, name: S.user.name, examId: key, changes });
        A().toast(r.queued ? "ออฟไลน์: จะบันทึกการแก้ไขเมื่อต่อเน็ตได้" : "แก้ไขแล้ว คำนวณคะแนนใหม่", r.queued ? "warn" : "ok");
        X.sm = null; X.results = null; X.psSess = null;
        try { X.sm = await API.skillMatrix(); } catch (x) { /* ignore */ }
        openPerson(empId);
      } catch (err) { A().toast("แก้ไขไม่ได้: " + err.message, "ng"); btn.disabled = false; btn.textContent = "บันทึกการแก้ไข"; }
    };
  }

  // ------------------------------------------------------------ choose which skills a position / a person must take (no sheet editing)
  function openReqDlg(scope, key) {
    const dlg = $("#examDlg"), body = $("#examDlgBody"), { API, S } = A(), d = X.sm;
    const skills = skillsOf(d.config), positions = positionsOf(d.config);
    const users = (d.users || []).filter((u) => u.active !== false && !isAdmin(u)).sort((a, b) => String(a.empId).localeCompare(String(b.empId)));
    scope = scope === "EMP" ? "EMP" : "POS";
    if (!key) key = scope === "POS" ? (positions[0] || {}).key : (users[0] || {}).empId;
    const u = scope === "EMP" ? users.find((x) => String(x.empId) === String(key)) : null;
    const posKey = scope === "POS" ? key : u ? u.position : "";
    const p = positions.find((x) => x.key === posKey);
    const cur = new Set(scope === "EMP" ? needFor(d, p, key, posKey) : needFor(d, p, "", posKey));
    const src = scope === "EMP" ? needSource(d, key, posKey) : (reqOf(d).pos[String(posKey).toUpperCase()] ? "ตั้งตามตำแหน่ง (จากหน้าเว็บ)" : "ค่าตั้งต้น (ชีต ExamConfig)");
    body.innerHTML = `<h2>⚙ ทักษะที่ต้องสอบ</h2>
      <div class="seg" id="rqScope"><button data-v="POS" class="${scope === "POS" ? "active" : ""}">ตามตำแหน่ง</button><button data-v="EMP" class="${scope === "EMP" ? "active" : ""}">เฉพาะรายคน</button></div>
      <select class="input mt" id="rqKey">${scope === "POS" ? positions.map((x) => `<option value="${esc(x.key)}" ${x.key === key ? "selected" : ""}>${esc(x.name)}</option>`).join("")
        : users.map((x) => `<option value="${esc(x.empId)}" ${String(x.empId) === String(key) ? "selected" : ""}>${esc(x.empId + " · " + x.name + (x.position ? " (" + x.position + ")" : ""))}</option>`).join("")}</select>
      <div class="muted small mt">ตอนนี้: <b id="rqSrc">${esc(src)}</b> · ${scope === "POS" ? "มีผลกับทุกคนในตำแหน่งนี้ (ยกเว้นคนที่ตั้งเฉพาะรายคน)" : "มีผลกับคนนี้คนเดียว"}</div>
      <div class="ex-skills mt" id="rqSkills">${skills.map((s) => `<button data-v="${esc(s.key)}" class="${cur.has(s.key) ? "on" : ""}" style="--c:${catColor(s.category)}"><b>${esc(s.key)}</b><span>${esc(skName(s))}</span>${s.cc ? `<i class="cc">CC</i>` : ""}</button>`).join("")}</div>
      <div class="muted small mt">แตะเพื่อเลือก / เอาออก · ที่เลือกจะขึ้น "สอบ" ในเมทริกซ์ และมีดาวในหน้าเลือกสอบ · ทักษะที่ไม่เลือกยังสอบได้ถ้าต้องการ</div>
      <details class="mt"><summary class="muted small">ทักษะที่สอบข้อเขียนอย่างเดียว (ไม่มีภาคปฏิบัติ) · ตอนนี้ ${nopOf(d).length ? nopOf(d).map(esc).join(" ") : "ไม่มี"}</summary>
        <div class="ex-skills mt" id="rqNop">${skills.map((s) => `<button data-v="${esc(s.key)}" class="${nopOf(d).includes(s.key) ? "on" : ""}" style="--c:${catColor(s.category)}"><b>${esc(s.key)}</b><span>${esc(skName(s))}</span></button>`).join("")}</div>
        <div class="muted small mt">ทักษะที่เลือก: ไม่ต้องรอสอบปฏิบัติ Level คิดจากข้อเขียนอย่างเดียว (เกณฑ์ L ใช้ % ของส่วนที่มี) และไม่มีในเช็คลิสต์สอบปฏิบัติ</div>
        <div class="row gap-s end mt"><button class="btn btn-ghost" id="rqNopSave">บันทึกรายการนี้</button></div></details>
      <div class="row gap-s end mt wrap"><button class="btn btn-ghost" id="rqReset">ใช้ค่าตั้งต้น${scope === "EMP" ? "ตามตำแหน่ง" : ""}</button><button class="btn btn-ghost" id="rqClose">ปิด</button><button class="btn btn-primary" id="rqSave">บันทึก</button></div>`;
    if (!dlg.open) dlg.showModal();
    $$("#rqScope button", body).forEach((b) => (b.onclick = () => openReqDlg(b.dataset.v, "")));
    $("#rqKey", body).onchange = (e) => openReqDlg(scope, e.target.value);
    $$("#rqSkills button", body).forEach((b) => (b.onclick = () => b.classList.toggle("on")));
    $("#rqClose", body).onclick = () => dlg.close();
    const send = async (reset) => {
      const picked = $$("#rqSkills button.on", body).map((b) => b.dataset.v);
      try {
        const r = await API.submit("skillreq", { empId: S.user.empId, name: S.user.name, scope, key, skills: picked, reset: !!reset });
        A().toast(r.queued ? "ออฟไลน์: จะบันทึกเมื่อต่อเน็ตได้" : reset ? "กลับไปใช้ค่าตั้งต้นแล้ว" : "บันทึกแล้ว", r.queued ? "warn" : "ok");
        dlg.close(); X.sm = null; X.data = null; await showMatrix(true);
      } catch (e) { A().toast("บันทึกไม่ได้: " + e.message, "ng"); }
    };
    $$("#rqNop button", body).forEach((b) => (b.onclick = () => b.classList.toggle("on")));
    $("#rqNopSave", body).onclick = async () => {
      try {
        const r = await API.submit("skillreq", { empId: S.user.empId, name: S.user.name, scope: "NOP", key: "NOP", skills: $$("#rqNop button.on", body).map((b) => b.dataset.v) });
        A().toast(r.queued ? "ออฟไลน์: จะบันทึกเมื่อต่อเน็ตได้" : "บันทึกแล้ว", r.queued ? "warn" : "ok");
        dlg.close(); X.sm = null; X.data = null; await showMatrix(true);
      } catch (e) { A().toast("บันทึกไม่ได้: " + e.message, "ng"); }
    };
    $("#rqSave", body).onclick = () => send(false);
    $("#rqReset", body).onclick = () => send(true);
  }

  // ------------------------------------------------------------ history dialog (cell / result row)
  async function openHistory(empId, skill) {
    const dlg = $("#examDlg"), body = $("#examDlgBody"), { API, S } = A();
    const u = ((X.sm && X.sm.users) || X.users || []).find((x) => String(x.empId) === String(empId)) || { empId, name: "" };
    const cfg = (X.sm && X.sm.config) || (X.data && X.data.config) || [];
    const sk = skillsOf(cfg).find((s) => s.key === skill) || { key: skill, name: skill };
    body.innerHTML = `<h2>${esc(sk.key)} · ${esc(skName(sk))}</h2><div class="muted">${esc(u.empId)} ${esc(u.name)}</div><div class="empty">กำลังโหลดประวัติสอบ…</div>`;
    dlg.showModal();
    let list = [];
    try { list = (await API.examResults(empId, skill)).results || []; } catch (e) { body.querySelector(".empty").textContent = "โหลดไม่ได้: " + e.message; }
    const canExam = API.can(S.user, "exam");
    body.innerHTML = `<h2>${esc(sk.key)} · ${esc(skName(sk))} ${sk.cc ? `<i class="cc">CC</i>` : ""}</h2><div class="muted">${esc(u.empId)} ${esc(u.name)} ${u.position ? "· " + esc(u.position) : ""}</div>
      ${list.length ? list.map((r, i) => `<div class="exh ${i ? "old" : ""}">
          <div class="exh-top">${r.kind ? "" : lvChip(r.level)}<b>${n1(r.total)} คะแนน</b>${r.kind ? `<span class="pill">${r.kind === "W" ? "ข้อเขียน" : "ปฏิบัติ"}</span>` : ""}<span class="muted">${esc(r.date)} ${esc(r.time || "")} · ${esc(modelShort(r.model))} · ผู้ประเมิน ${esc(r.assessor || r.assessorId)}</span>${i ? "" : `<span class="pill">ล่าสุด</span>`}</div>
          <div class="exh-sc"><span>A ข้อเขียน <b>${n1(r.a)}</b></span><span>B ปฏิบัติ <b>${n1(r.b)}</b></span><span>C แก้ปัญหา <b>${n1(r.c)}</b></span>${r.taught ? `<span>สอนงานผู้อื่นแล้ว</span>` : ""}${r.ccFail ? `<span class="ng-t">ผิด CC: ${esc(r.ccFail)}</span>` : ""}</div>
          ${r.note ? `<div class="muted small">หมายเหตุ: ${esc(r.note)}</div>` : ""}
          <div class="exh-ph">${(r.photos || []).map((p) => `<a href="${esc(/^data:/.test(p) ? "#" : p)}" target="_blank" rel="noopener"><img src="${esc(thumb(p))}" alt="รูปหลักฐาน" loading="lazy"></a>`).join("") || `<span class="muted small">ไม่มีรูป</span>`}</div>
          <div class="row gap-s"><button class="btn btn-ghost btn-s" data-print="${i}">🖨 ใบผลสอบ</button><span class="muted small mono">${esc(r.examId)}</span></div>
        </div>`).join("") : `<div class="empty">ยังไม่เคยสอบทักษะนี้</div>`}
      <div class="row gap-s end mt">${canExam ? `<button class="btn btn-primary" id="exDlgStart">สอบข้อเขียน ${esc(sk.key)}</button>${nopOf(X.sm || X.data).includes(skill) || !wPassed(u.empId, skill) ? "" : `<button class="btn btn-primary" id="exDlgStartB">สอบปฏิบัติ ${esc(sk.key)}</button>`}` : ""}<button class="btn btn-ghost" id="exDlgClose">ปิด</button></div>`;
    $("#exDlgClose").onclick = () => dlg.close();
    const st = $("#exDlgStart"); if (st) st.onclick = () => { dlg.close(); startFor(u, skill, "W"); };
    const stb = $("#exDlgStartB"); if (stb) stb.onclick = () => { dlg.close(); startFor(u, skill, "B"); };
    $$("[data-print]", body).forEach((b) => (b.onclick = () => printRecord(list[Number(b.dataset.print)], u, sk)));
  }

  // ============================================================ EXAM PAGE
  // a run is kept as a draft (so a practical exam can be paused and finished later); RUN_KEY only says which draft is open
  const drafts = () => A().API.LS.get(DRAFT_KEY, {}) || {};
  const draftKey = (r) => [r.cand.empId, r.kind === "B" ? r.model : r.skill, r.kind || "F"].join("|");
  function saveRun() {
    const r = X.run; if (!r) return;
    const dr = drafts();
    if (r.saved || !r.official) delete dr[draftKey(r)]; else dr[draftKey(r)] = r;
    A().API.LS.set(DRAFT_KEY, dr); A().API.LS.set(RUN_KEY, r.saved || !r.official ? r : draftKey(r));
  }
  function loadRun() {
    const v = A().API.LS.get(RUN_KEY, null);
    if (v && typeof v === "object") return v;
    return v ? drafts()[v] || null : null;
  }
  function clearRun() {
    if (X.run) { const dr = drafts(); delete dr[draftKey(X.run)]; A().API.LS.set(DRAFT_KEY, dr); }
    X.run = null; A().API.LS.del(RUN_KEY);
  }
  function pauseRun() { X.run = null; A().API.LS.del(RUN_KEY); }

  async function showExam() {
    const root = $("#exm");
    if (X.run === null) X.run = loadRun();
    try { await loadData(); X.err = ""; } catch (e) { X.err = e.message; }
    if (X.err) { root.innerHTML = `<div class="banner warn">โหลดคลังข้อสอบไม่ได้: ${esc(X.err)}</div>${adminCard()}`; bindAdmin(); return; }
    if (!X.run) return renderSetup();
    renderStep();
  }

  function startFor(u, skill, kind) {
    X.preset = { empId: u.empId, skill, kind, model: X.mdl && X.mdl !== "ALL" ? X.mdl : "" };
    A().setView("exam");
  }

  // ---------- practical helpers: one practical session per model = the whole checklist of that model, split per skill afterwards
  const stKey = (st) => (st === "ALL" || !st ? "~" : st); // general items (station ALL) last
  const bAll = (d, position, model) => d.practical.filter((p) => !nopOf(d).includes(p.skill) && inList(p.positions, position || "ALL") && (!p.model || p.model === model));
  const bSkillsAvail = (d, position, model) => Array.from(new Set(bAll(d, position, model).map((p) => p.skill)));
  const bStations = (d, position, model, sks) => Array.from(new Set(bItems(d, position, model, sks).map((p) => p.station).filter((x) => x && x !== "ALL"))).sort();
  function bItems(d, position, model, sks) {
    const order = {}; d.practical.forEach((p, i) => (order[p.pid] = i));
    return bAll(d, position, model).filter((p) => (sks || []).includes(p.skill)).sort((a, b) => stKey(a.station).localeCompare(stKey(b.station)) || order[a.pid] - order[b.pid]);
  }

  // default skills for a practical session: what the position must pass + any pending, limited to skills that have checklist items for the model
  function defBSkills(d, position, model, extra, empId) {
    const avail = bSkillsAvail(d, position, model), pos = positionsOf(d.config).find((x) => x.key === position), need = needFor(d, pos, empId, position);
    let base = need.length ? avail.filter((k) => need.includes(k)) : avail.slice();
    if (empId) base = base.filter((k) => wPassed(empId, k));
    (extra || []).forEach((k) => { if (avail.includes(k) && !base.includes(k) && (!empId || wPassed(empId, k))) base.push(k); });
    return base;
  }
  // practical checklist of one session: same station + same wording from different skills = ONE line (carries every pid)
  function bPrac(d, position, model, sks) {
    const seen = {}, out = [];
    bItems(d, position, model, sks).forEach((p) => {
      const k = (p.station || "") + "|" + p.item;
      if (seen[k]) { seen[k].pids.push(p.pid); return; }
      seen[k] = { pid: p.pid, pids: [p.pid], res: "", note: "", ph: 0 }; out.push(seen[k]);
    });
    return out;
  }
  const pidsOf = (x) => (x.pids && x.pids.length ? x.pids : [x.pid]);
  // per-skill practical score (B) from the checklist: N/A and not-rated lines are left out, a skill with nothing rated gets nothing
  function scoreB(r) {
    const set = settings(X.data), by = {};
    r.prac.forEach((x) => { if (!x.res || x.res === "NA") return; pidsOf(x).forEach((pid) => { const p = pById(pid); if (!p) return; const e = (by[p.skill] = by[p.skill] || { skill: p.skill, got: 0, max: 0, cc: [] }); e.max += p.pts; if (x.res === "OK") e.got += p.pts; else if (p.cc) e.cc.push(pid); }); });
    return Object.keys(by).sort().map((k) => Object.assign(by[k], { b: by[k].max ? Math.round(10 * by[k].got / by[k].max * set.B_MAX) / 10 : null }));
  }

  // ---------- setup
  async function renderSetup() {
    const root = $("#exm"), { API, S } = A(), d = X.data, set = settings(d);
    const skills = skillsOf(d.config), positions = positionsOf(d.config);
    const official = API.can(S.user, "exam");
    if (!X.users) { try { X.users = ((await API.users()).users || []).filter((u) => u.active !== false && !isAdmin(u)); } catch (e) { X.users = []; } }
    const pre = X.preset || {}; X.preset = null;
    const f = X.form = Object.assign({ empId: official ? "" : (S.user ? S.user.empId : ""), skill: "", model: (S.models[0] || {}).code || "", position: "" }, X.form || {}, pre.empId ? { empId: pre.empId } : {}, pre.skill ? { skill: pre.skill } : {}, pre.model ? { model: pre.model } : {});
    if (!official && S.user) f.empId = S.user.empId;
    const cand = X.users.find((u) => String(u.empId) === String(f.empId)) || (S.user && S.user.empId === f.empId ? S.user : null);
    if (cand && !f.position) f.position = cand.position || "";
    if (!f.position && !positions.find((p) => p.key === f.position)) f.position = f.position || "";
    if (pre.kind === "W" && official && cand && f.position && f.skill) { begin({ empId: cand.empId, name: cand.name, position: f.position }, f.skill, f.model, true, "W"); return; }
    if (pre.kind === "B" && official && cand && f.position) { if (!f.model || f.model === "ALL") f.model = (S.models[0] || {}).code || "ALL"; f.bskills = null; }
    const eqs = String(f.empQ || "").trim().toLowerCase();
    const empList = X.users.filter((u) => !eqs || (u.empId + " " + u.name).toLowerCase().includes(eqs) || String(u.empId) === String(f.empId)).slice().sort((x, y) => String(x.empId).localeCompare(String(y.empId)));
    const need = needFor(d, positions.find((p) => p.key === f.position), f.empId, f.position);
    // only the skills this position must pass are listed; the rest stay hidden unless the assessor asks
    const narrow = need.length > 0 && !f.showAll, vis = (k) => !narrow || need.includes(k);
    if (f.skill && !vis(f.skill)) f.skill = "";
    const hiddenN = need.length ? skills.filter((s) => !need.includes(s.key)).length : 0;
    const toggleBtn = need.length ? `<button class="btn btn-ghost btn-s" id="exShowAll">${f.showAll ? "ซ่อนทักษะอื่น" : "แสดงทักษะอื่น (" + hiddenN + ")"}</button>` : "";
    const pool = (part) => d.bank.filter((q) => q.part === part && q.skill === f.skill && inList(q.positions, f.position || "ALL") && (!q.model || f.model === "ALL" || q.model === f.model)).length;
    const nA = pool("A"), nC = pool("C");
    // practical = one session per model (assemble the whole unit): which skills have checklist items for this position + model
    const specificModel = f.model && f.model !== "ALL";
    const avail = specificModel ? bSkillsAvail(d, f.position, f.model).filter((k) => !cand || wPassed(cand.empId, k)) : [];
    if (!Array.isArray(f.bskills) || f.bsig !== f.empId + "|" + f.position + "|" + f.model) { f.bskills = need.length ? avail.filter((k) => need.includes(k)) : avail.slice(); if (pre.skill && avail.includes(pre.skill) && !f.bskills.includes(pre.skill)) f.bskills.push(pre.skill); f.bsig = f.empId + "|" + f.position + "|" + f.model; }
    f.bskills = f.bskills.filter((k) => avail.includes(k));
    const nB = specificModel ? bItems(d, f.position, f.model, f.bskills).length : 0;
    const modelBtns = S.models.map((m) => `<button data-v="${esc(m.code)}" class="${f.model === m.code ? "active" : ""}">${esc(m.short || m.code)}</button>`).join("");
    root.innerHTML = `
      ${official ? "" : `<div class="banner">${S.user ? "โหมดฝึกทำข้อสอบ: ทำข้อเขียน (A + C) และดูเฉลยได้ ผลไม่ถูกบันทึก · การสอบจริงต้องให้ หัวหน้าไลน์ / QC เข้าสู่ระบบ" : "เข้าสู่ระบบก่อน: หัวหน้าไลน์ / QC สอบพนักงานได้ · พนักงานฝึกทำข้อเขียนได้"}</div>`}
      ${official ? `<div id="exQueue"></div>` : ""}
      <div class="card ex-setup">
        <div class="card-head"><h3>${official ? "เริ่มการสอบ" : "ฝึกทำข้อสอบ"}</h3><span class="muted small">A ข้อเขียน ${set.A_MAX} · B ปฏิบัติ ${set.B_MAX} · C แก้ปัญหา ${set.C_MAX} = 100 คะแนน · ข้อเขียนกับปฏิบัติสอบแยกกันคนละครั้ง</span></div>
        <label class="lbl">1. พนักงานที่สอบ</label>
        ${official ? `<div class="row gap-s wrap"><input class="input" id="exEmpQ" placeholder="🔎 พิมพ์ค้นหา รหัส / ชื่อ" value="${esc(f.empQ || "")}" autocomplete="off" style="max-width:220px">
            <select class="input" id="exEmpSel" style="flex:1;min-width:240px"><option value="">— เลือกพนักงาน (${empList.length} คน) —</option>${empList.map((u) => `<option value="${esc(u.empId)}" ${String(u.empId) === String(f.empId) ? "selected" : ""}>${esc(u.empId + " · " + u.name + (u.position ? " (" + u.position + ")" : ""))}</option>`).join("")}</select></div>`
          : `<div class="ex-who">${esc(S.user ? S.user.empId + " · " + S.user.name : "ยังไม่ได้เข้าสู่ระบบ")}</div>`}
        <label class="lbl">2. ตำแหน่ง <span class="muted small">(ข้อสอบต่างกันตามตำแหน่ง)</span></label>
        <div class="h-quick" id="exPos">${positions.map((p) => `<button data-v="${esc(p.key)}" class="${f.position === p.key ? "on" : ""}">${esc(p.name)}</button>`).join("")}</div>
        <label class="lbl">3. รุ่น</label>
        <div class="seg" id="exModel">${modelBtns}<button data-v="ALL" class="${f.model === "ALL" ? "active" : ""}">ทุกรุ่น</button></div>
        <div id="exSetupErr" class="err" hidden></div>
      </div>
      <div class="card ex-setup">
        <div class="card-head"><h3>📝 ${official ? "สอบข้อเขียน (A + C)" : "ฝึกข้อเขียน"}</h3><span class="muted small">ทำที่โต๊ะ เลือกทีละทักษะ จบในครั้งเดียว</span></div>
        <label class="lbl">ทักษะที่สอบ ${need.length ? `<span class="muted small">ตำแหน่งนี้ต้องสอบ <b>${need.length}</b> ทักษะ (★ = ต้องผ่าน)</span>` : ""} ${toggleBtn}</label>
        <div class="ex-skills" id="exSkill">${skills.filter((s) => vis(s.key)).map((s) => {
          const lv = X.sm && X.sm.levels && cand ? ((X.sm.levels[cand.empId] || {})[s.key]) : null;
          return `<button data-v="${esc(s.key)}" class="${f.skill === s.key ? "on" : ""}" style="--c:${catColor(s.category)}"><b>${esc(s.key)}</b><span>${esc(skName(s))}</span>${need.includes(s.key) ? `<i class="star">★</i>` : ""}${s.cc ? `<i class="cc">CC</i>` : ""}${lv ? `<em>${lv.pending ? `<span class="lv lv-wait">รอ ${lv.pending === "B" ? "B" : "A·C"}</span>` : lvChip(lv.level)}</em>` : ""}</button>`;
        }).join("")}</div>
        ${f.skill ? `<div class="ex-pool">คลังข้อสอบสำหรับชุดนี้: ข้อเขียน A <b>${nA}</b> ข้อ (สุ่ม ${Math.min(nA, set.A_COUNT)}) · แก้ปัญหา C <b>${nC}</b> ข้อ (สุ่ม ${Math.min(nC, set.C_COUNT)})
            ${!nA && !nC ? `<div class="err">ไม่มีข้อสอบข้อเขียนสำหรับทักษะ / รุ่นนี้ ลองเลือก "ทุกรุ่น" หรือเพิ่มในชีต ExamBank</div>` : ""}</div>` : ""}
        <div class="row gap-s end mt"><button class="btn btn-primary btn-lg" id="${official ? "exGoW" : "exGo"}" ${!f.skill || (!nA && !nC) ? "disabled" : ""}>${official ? "เริ่มสอบข้อเขียน" : "เริ่มฝึก"} ▶</button></div>
      </div>
      ${official ? `<div class="card ex-setup">
        <div class="card-head"><h3>🛠 สอบปฏิบัติ (B) ประกอบทั้งชิ้น</h3><span class="muted small">สอบ 1 ครั้งต่อรุ่น: ให้พนักงานประกอบให้ดูทั้งชิ้น ผู้ประเมินเช็คตามสถานี คะแนนไปเติมให้แต่ละทักษะเอง</span></div>
        ${specificModel ? `<label class="lbl">ทักษะที่ให้คะแนนในรอบนี้ <span class="muted small">(เริ่มต้น = ทักษะที่ตำแหน่งนี้ต้องผ่าน · แตะเพื่อเพิ่ม / เอาออก)</span></label>
          <div class="ex-skills" id="exBSkills">${avail.filter((k) => vis(k) || f.bskills.includes(k)).map((k) => { const sk = skills.find((x) => x.key === k) || { key: k, name: k };
            return `<button data-v="${esc(k)}" class="${f.bskills.includes(k) ? "on" : ""}" style="--c:${catColor(sk.category)}"><b>${esc(k)}</b><span>${esc(skName(sk))}</span>${need.includes(k) ? `<i class="star">★</i>` : ""}${sk.cc ? `<i class="cc">CC</i>` : ""}</button>`; }).join("") || `<div class="empty">ยังไม่มีทักษะที่สอบข้อเขียนผ่าน (ต้องผ่านข้อเขียนก่อนจึงสอบปฏิบัติได้) หรือไม่มีหัวข้อปฏิบัติสำหรับตำแหน่ง / รุ่นนี้</div>`}</div>
          <div class="ex-pool">เช็คลิสต์รอบนี้ <b>${nB}</b> หัวข้อ จาก ${f.bskills.length} ทักษะ · สถานีที่เกี่ยวข้อง: ${esc(bStations(d, f.position, f.model, f.bskills).join(", ") || "-")}</div>`
          : `<div class="ex-pool">เลือก <b>รุ่น</b> ที่จะประกอบ (KSB100 หรือ KSB125) ด้านบนก่อน</div>`}
        <div class="row gap-s end mt"><button class="btn btn-primary btn-lg" id="exGoB" ${!nB ? "disabled" : ""}>เริ่มสอบปฏิบัติ ▶</button></div>
        <div class="ex-q-add"><label class="lbl">หรือนัดสอบปฏิบัติไว้ก่อน (เข้าคิว)</label><div class="row gap-s wrap"><input type="date" class="input" id="exDue" value="${esc(f.due || "")}"><button class="btn btn-ghost" id="exQAdd" ${!specificModel ? "disabled" : ""}>➕ เพิ่มเข้าคิวสอบปฏิบัติ</button></div></div>
      </div>` : ""}
      <div class="card"><div class="card-head"><h3>ผลสอบล่าสุด</h3><button class="btn btn-ghost btn-s" id="exResReload">โหลดใหม่</button></div><div id="exRes" class="ex-res"><div class="empty">กำลังโหลด…</div></div></div>
      ${adminCard()}`;
    const eq = $("#exEmpQ"), es = $("#exEmpSel");
    if (es) es.onchange = () => {
      const u = X.users.find((x) => String(x.empId) === es.value);
      f.showAll = false; f.empId = u ? u.empId : ""; if (u && u.position) f.position = u.position; renderSetup();
    };
    if (eq) eq.oninput = () => {
      clearTimeout(eq._t); eq._t = setTimeout(() => { f.empQ = eq.value; renderSetup().then(() => { const n = $("#exEmpQ"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 250);
    };
    $$("#exPos button").forEach((b) => (b.onclick = () => { f.position = b.dataset.v; renderSetup(); }));
    const sa = $("#exShowAll"); if (sa) sa.onclick = () => { f.showAll = !f.showAll; renderSetup(); };
    $$("#exSkill button").forEach((b) => (b.onclick = () => { f.skill = b.dataset.v; renderSetup(); }));
    $$("#exModel button").forEach((b) => (b.onclick = () => { f.model = b.dataset.v; renderSetup(); }));
    $$("#exBSkills button").forEach((b) => (b.onclick = () => { const k = b.dataset.v; f.bskills = f.bskills.includes(k) ? f.bskills.filter((x) => x !== k) : f.bskills.concat(k); renderSetup(); }));
    const go = () => {
      const err = (t) => { $("#exSetupErr").textContent = t; $("#exSetupErr").hidden = false; window.scrollTo({ top: 0 }); return null; };
      if (!S.user) { A().requireUser(() => A().setView("exam")); return null; }
      const c = official ? X.users.find((u) => String(u.empId) === String(f.empId)) : S.user;
      if (!c) return err("เลือกพนักงานจากรายชื่อ (ต้องมีในเมนู พนักงาน)");
      if (!f.position) return err("เลือกตำแหน่ง");
      return { empId: c.empId, name: c.name, position: f.position };
    };
    const bw = $("#exGoW"), bb = $("#exGoB"), bp = $("#exGo");
    if (bw) bw.onclick = () => { const c = go(); if (c) begin(c, f.skill, f.model, true, "W"); };
    if (bb) bb.onclick = () => { const c = go(); if (c) begin(c, "ALL", f.model, true, "B", f.bskills); };
    if (bp) bp.onclick = () => { const c = go(); if (c) begin(c, f.skill, f.model, false, "W"); };
    const qa = $("#exQAdd");
    if (qa) qa.onclick = async () => {
      const c = go(); if (!c) return;
      f.due = $("#exDue").value;
      try {
        const r = await API.submit("examq", { empId: S.user.empId, name: S.user.name, action: "add", cand: c, skill: "", model: f.model, due: f.due || "" });
        A().toast(r.queued ? "ออฟไลน์: จะเพิ่มเข้าคิวเมื่อต่อเน็ตได้" : "เพิ่มเข้าคิวสอบปฏิบัติแล้ว", r.queued ? "warn" : "ok");
        X.queue = null; renderQueue();
      } catch (e) { A().toast("เพิ่มคิวไม่ได้: " + e.message, "ng"); }
    };
    $("#exResReload").onclick = () => loadResults(true);
    bindAdmin();
    loadResults();
    renderQueue();
    if (!X.sm) A().API.skillMatrix().then((d) => { if (d.levels) { X.sm = d; if (A().S.view === "exam" && !X.run) renderSetup(); } }).catch(() => {});
  }

  // ---------- practical-exam queue (people waiting for the hands-on exam + paused drafts)
  async function renderQueue() {
    const el = $("#exQueue"); if (!el) return;
    const { API, S } = A();
    if (!X.queue) { try { X.queue = (await API.examQueue()).queue || []; } catch (e) { X.queue = []; } }
    if (!$("#exQueue")) return;
    const users = X.users || [], d = X.data, skills = skillsOf((d || {}).config), byU = (id) => users.find((u) => String(u.empId) === String(id));
    const sk = (k) => skills.find((x) => x.key === k) || { key: k, name: k };
    const by = {}; // one row per employee: skills waiting for the practical + scheduled entries
    const ent = (emp, u) => (by[emp] = by[emp] || { emp, u: u || byU(emp) || { empId: emp, name: emp, position: "" }, skills: [], tags: [], models: [], ids: [] });
    // 1) written part done, practical still missing
    const lv = (X.sm && X.sm.levels) || {};
    Object.keys(lv).forEach((emp) => Object.keys(lv[emp]).forEach((k) => { const x = lv[emp][k], u = byU(emp); if (x.pending === "B" && u && wPassed(emp, k)) { const e = ent(emp, u); e.skills.push(k); } }));
    // 2) scheduled by a leader (employee + model)
    X.queue.forEach((q) => { const e = ent(q.empId, byU(q.empId) || { empId: q.empId, name: q.name, position: q.position }); if (q.skill) e.skills.push(q.skill); if (q.model && !e.models.includes(q.model)) e.models.push(q.model); e.ids.push(q.id); e.tags.push(q.due ? "นัด " + q.due : "เข้าคิว"); });
    const rows = Object.values(by).map((e) => Object.assign(e, { skills: Array.from(new Set(e.skills)), acts: [] }));
    const modelsOf = (e) => (e.models.length ? e.models : S.models.map((m) => m.code));
    rows.forEach((e) => modelsOf(e).forEach((m) => e.acts.push({ t: "ประกอบ " + modelShort(m) + " ▶", run: () => begin({ empId: e.u.empId, name: e.u.name, position: e.u.position || (byU(e.emp) || {}).position || "" }, "ALL", m, true, "B", defBSkills(d, e.u.position || "", m, e.skills, e.u.empId)) })));
    // 3) paused drafts
    const dr = drafts(), draftRows = [];
    Object.keys(dr).forEach((k) => { const r = dr[k]; if (!r || r.saved || !r.cand) return; draftRows.push({ emp: r.cand.empId, u: r.cand, skills: r.kind === "B" ? r.skills || [] : [r.skill], tags: ["ร่างค้างอยู่ (" + (r.kind === "W" ? "ข้อเขียน " + r.skill : "ปฏิบัติ " + modelShort(r.model)) + ")"], draft: r, draftKey: k, acts: [{ t: "ทำต่อ ▶", run: () => { X.run = r; saveRun(); renderStep(); } }] }); });
    const list = rows.concat(draftRows);
    el.innerHTML = `<div class="card ex-queue"><div class="card-head"><h3>คิวสอบปฏิบัติ <span class="muted small">เปิดที่หน้างาน แล้วกดรุ่นที่พนักงานจะประกอบให้ดู</span></h3><b class="ex-qn">${list.length}</b></div>
      ${list.length ? list.map((q, i) => `<div class="ex-qrow" data-i="${i}"><div><b>${esc(q.u.name || q.emp)}</b> <span class="muted small mono">${esc(q.emp)}</span><div class="muted small">${esc(q.u.position || "")} · ${q.skills.length ? "ทักษะ " + q.skills.map((k) => `<b title="${esc(skName(sk(k)))}">${esc(k)}</b>`).join(" ") : "ทุกทักษะของตำแหน่ง"} · <span class="pill ${q.draft ? "pill-warn" : ""}">${esc(q.draft ? q.tags[0] : (q.tags[0] || "รอปฏิบัติ (ข้อเขียนแล้ว)"))}</span></div></div>
        <div class="row gap-s wrap">${q.acts.map((a, j) => `<button class="btn btn-primary" data-go="${i}.${j}">${esc(a.t)}</button>`).join("")}${q.ids && q.ids.length ? `<button class="btn btn-ghost btn-s" data-x="${i}">ยกเลิกคิว</button>` : q.draft ? `<button class="btn btn-ghost btn-s" data-x="${i}">ทิ้งร่าง</button>` : ""}</div></div>`).join("")
        : `<div class="empty">ยังไม่มีคิว · คนที่สอบข้อเขียนแล้วจะเข้าคิวนี้เอง หรือกด "เพิ่มเข้าคิวสอบปฏิบัติ" ด้านล่าง</div>`}</div>`;
    $$("[data-go]", el).forEach((b) => (b.onclick = () => { const [i, j] = b.dataset.go.split(".").map(Number); list[i].acts[j].run(); }));
    $$("[data-x]", el).forEach((b) => (b.onclick = async () => {
      const q = list[Number(b.dataset.x)];
      if (q.draft) { if (!(await PIU_DLG.confirm("งานปฏิบัติที่ทำค้างไว้จะถูกลบ", { title: "ทิ้งร่างที่ทำค้างไว้?", ok: "ทิ้งร่าง", okTone: "danger" }))) return; const d2 = drafts(); delete d2[q.draftKey]; API.LS.set(DRAFT_KEY, d2); renderQueue(); return; }
      if (!(await PIU_DLG.confirm("", { title: "ยกเลิกคิวนี้?", ok: "ยกเลิกคิว", cancel: "ไม่ใช่", okTone: "danger" }))) return;
      try { for (const id of q.ids) await API.submit("examq", { empId: S.user.empId, name: S.user.name, action: "cancel", queueId: id }); X.queue = null; renderQueue(); } catch (e) { A().toast(e.message, "ng"); }
    }));
  }

  async function loadResults(force) {
    const el = $("#exRes"); if (!el) return;
    try {
      if (!X.results || force) X.results = (await A().API.examResults("", "")).results || [];
      const list = X.results.slice(0, 30);
      el.innerHTML = list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>วันที่</th><th>พนักงาน</th><th>ทักษะ</th><th>รุ่น</th><th>A</th><th>B</th><th>C</th><th>รวม</th><th>Level</th><th>ผู้ประเมิน</th><th>รูป</th></tr></thead><tbody>
        ${list.map((r, i) => `<tr class="editable" data-i="${i}"><td class="mono">${esc(r.date)}</td><td>${esc(r.empId)} ${esc(r.name)}</td><td><b>${esc(r.skill)}</b></td><td>${esc(modelShort(r.model))}</td><td>${n1(r.a)}</td><td>${n1(r.b)}</td><td>${n1(r.c)}</td><td><b>${n1(r.total)}</b></td><td>${lvChip(r.level)}${r.ccFail ? `<i class="ccx">!</i>` : ""}</td><td>${esc(r.assessor)}</td><td>${(r.photos || []).length}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">ยังไม่มีผลสอบ</div>`;
      $$("tr[data-i]", el).forEach((tr) => (tr.onclick = () => { const r = list[Number(tr.dataset.i)]; openHistory(r.empId, r.skill); }));
    } catch (e) { el.innerHTML = `<div class="empty">โหลดผลสอบไม่ได้: ${esc(e.message)}</div>`; }
  }

  // ---------- question bank admin
  function adminCard() {
    const { API, S } = A(); if (!API.can(S.user, "exambank")) return "";
    const d = X.data;
    const skills = d ? skillsOf(d.config) : [];
    const cnt = (sk, part) => d.bank.filter((q) => q.skill === sk && q.part === part).length;
    return `<div class="card"><div class="card-head"><h3>คลังข้อสอบ <span class="muted small">(ผู้ดูแลระบบ)</span></h3>
        <label class="btn btn-primary btn-s">นำเข้าคลังข้อสอบ (.json)<input type="file" id="exBankFile" accept=".json,application/json" hidden></label></div>
      <p class="muted small">ไฟล์ PIU_ExamBank_vN.json จะแทนที่ชีต ExamConfig, ExamBank, ExamPractical ทั้งหมด (ผลสอบเดิมไม่หาย) · แก้ข้อสอบเพิ่มเติมได้ในชีตโดยตรง</p>
      ${d && skills.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>ทักษะ</th><th>ชื่อ</th><th>A ข้อเขียน</th><th>C แก้ปัญหา</th><th>B ปฏิบัติ</th></tr></thead><tbody>
        ${skills.map((s) => `<tr><td><b>${esc(s.key)}</b> ${s.cc ? `<i class="cc">CC</i>` : ""}</td><td>${esc(skName(s))}</td><td>${cnt(s.key, "A")}</td><td>${cnt(s.key, "C")}</td><td>${d.practical.filter((p) => p.skill === s.key).length}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">ยังไม่มีคลังข้อสอบ</div>`}
      <div id="exBankMsg" class="muted small"></div></div>`;
  }
  function bindAdmin() {
    const inp = $("#exBankFile"); if (!inp) return;
    inp.onchange = async () => {
      const file = inp.files[0]; inp.value = ""; if (!file) return;
      const { API, S, toast } = A();
      try {
        const j = JSON.parse(await file.text());
        if (!Array.isArray(j.bank) || !Array.isArray(j.config)) throw new Error("ไฟล์ไม่ใช่คลังข้อสอบ PIU");
        if (!(await PIU_DLG.confirm(`ข้อเขียน ${j.bank.length} ข้อ, ปฏิบัติ ${(j.practical || []).length} หัวข้อ\nจะแทนที่คลังข้อสอบเดิมทั้งหมด`, { title: `นำเข้าคลังข้อสอบ ${j.version || ""}`, icon: "📥", ok: "นำเข้า" }))) return;
        $("#exBankMsg").textContent = "กำลังนำเข้า…" + (j.images ? " (มีรูปประกอบ " + Object.keys(j.images).length + " รูป)" : "");
        const r = await API.submit("exambank", { empId: S.user.empId, name: S.user.name, version: j.version || "", config: j.config, bank: j.bank, practical: j.practical || [], images: j.images || {} });
        if (r.queued) { toast("ออฟไลน์: จะนำเข้าเมื่อต่อเน็ตได้", "warn"); return; }
        toast("นำเข้าคลังข้อสอบแล้ว", "ok");
        X.data = null; X.sm = null; await showExam();
      } catch (e) { toast("นำเข้าไม่ได้: " + e.message, "ng"); const m = $("#exBankMsg"); if (m) m.textContent = e.message; }
    };
  }

  // ---------- run an exam
  function begin(cand, skill, model, official, kind, bskills) {
    kind = kind === "B" && official ? "B" : "W"; // W = written (A + C), B = practical (one session per model = whole unit); practice mode is always W
    const d = X.data, set = settings(d);
    if (kind === "B") {
      if (!model || model === "ALL") { A().toast("เลือกรุ่นที่จะประกอบก่อน", "warn"); return renderSetup(); }
      const sks = bskills && bskills.length ? bskills : defBSkills(d, cand.position, model, [], cand.empId);
      const prac = bPrac(d, cand.position, model, sks);
      if (!prac.length) { A().toast("ไม่มีหัวข้อปฏิบัติสำหรับตำแหน่ง / รุ่นนี้", "warn"); return renderSetup(); }
      X.run = { id: A().API.uid(), kind, cand, skill: "ALL", skills: sks, model, official: true, qa: [], qc: [], prac, photos: [], taught: false, trainee: "", note: "", steps: ["B", "P", "S"], step: "B", started: new Date().toISOString(), saved: null };
      saveRun(); renderStep(); return;
    }
    const ok = (x) => x.skill === skill && inList(x.positions, cand.position) && (!x.model || model === "ALL" || x.model === model);
    const pick = (part, n) => shuffle(d.bank.filter((q) => q.part === part && ok(q))).slice(0, n).map((q) => {
      const idx = q.ch.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
      return { qid: q.qid, order: shuffle(idx).map((i) => "ABCD"[i]), pick: "" };
    });
    const prac = [], steps = [];
    const qa = pick("A", set.A_COUNT), qc = pick("C", set.C_COUNT);
    if (qa.length) steps.push("A"); if (qc.length) steps.push("C");
    steps.push("S");
    X.run = { id: A().API.uid(), kind, cand, skill, model, official, qa, qc, prac, photos: [], taught: false, trainee: "", note: "", steps, step: steps[0], started: new Date().toISOString(), saved: null };
    saveRun(); renderStep();
  }
  const qById = (id) => X.data.bank.find((q) => q.qid === id);
  const pById = (id) => X.data.practical.find((p) => p.pid === id);

  function scoreRun(r) {
    const set = settings(X.data); const cc = [];
    const g = (list, part) => {
      let got = 0, max = 0;
      list.forEach((x) => { const q = qById(x.qid); if (!q) return; max += q.pts; const ok = x.pick === q.ans; if (ok) got += q.pts; else if (q.cc && String(set.CC_WRITTEN).toUpperCase() === "Y") cc.push(q.qid); });
      return max ? Math.round(10 * got / max * (part === "A" ? set.A_MAX : set.C_MAX)) / 10 : null;
    };
    const a = r.qa.length ? g(r.qa, "A") : null, c = r.qc.length ? g(r.qc, "C") : null;
    if (r.kind === "B") { const sb = scoreB(r); sb.forEach((e) => e.cc.forEach((x) => cc.push(x))); return { a: null, b: null, c: null, cc, total: 0, level: 0, skills: sb }; }
    const lv = levelOf({ a, b: null, c }, set, r.taught, cc.length > 0);
    return { a, b: null, c, cc, total: lv.total, level: lv.level };
  }

  const STEP_NAME = { A: "A ข้อเขียน", C: "C แก้ปัญหา", B: "B ภาคปฏิบัติ", P: "รูปหลักฐาน", S: "สรุปผล" };
  function stepBar(r) {
    return `<div class="ex-steps">${r.steps.map((s, i) => `<span class="${s === r.step ? "on" : r.steps.indexOf(r.step) > i ? "done" : ""}">${i + 1}. ${STEP_NAME[s]}</span>`).join("")}</div>`;
  }
  function head(r) {
    const d = X.data, sk = skillsOf(d.config).find((s) => s.key === r.skill) || { key: r.skill };
    const pos = positionsOf(d.config).find((p) => p.key === r.cand.position);
    const title = r.kind === "B" ? `<div class="ex-skillname"><b>ประกอบทั้งชิ้น · ${esc(modelShort(r.model))}</b></div><div class="muted small">ให้คะแนนทักษะ: ${esc((r.skills || []).join(", "))}</div>`
      : `<div class="ex-skillname"><b>${esc(sk.key)}</b> ${esc(skName(sk))} ${sk.cc ? `<i class="cc">CC</i>` : ""}</div>`;
    return `<div class="ex-head"><div>${title}
        <div class="muted">${esc(r.cand.empId)} · ${esc(r.cand.name)} · ${esc(pos ? pos.name : r.cand.position)} · ${esc(modelShort(r.model === "ALL" ? "" : r.model))} ${r.official ? `<span class="pill">${r.kind === "B" ? "สอบปฏิบัติ" : "สอบข้อเขียน"}</span>` : `<span class="pill pill-warn">ฝึก</span>`}</div></div>
        <div class="row gap-s">${r.official && !r.saved ? `<button class="btn btn-ghost btn-s" id="exPause">⏸ พักไว้ทำต่อ</button>` : ""}<button class="btn btn-ghost btn-s" id="exCancel">ยกเลิกการสอบ</button></div></div>${stepBar(r)}`;
  }
  function go(delta) {
    const r = X.run, i = r.steps.indexOf(r.step) + delta;
    r.step = r.steps[Math.max(0, Math.min(r.steps.length - 1, i))]; saveRun(); renderStep(); window.scrollTo({ top: 0 });
  }

  function renderStep() {
    const r = X.run, root = $("#exm");
    if (!r) return renderSetup();
    if (r.step === "A" || r.step === "C") root.innerHTML = head(r) + writtenHtml(r, r.step);
    else if (r.step === "B") root.innerHTML = head(r) + practicalHtml(r);
    else if (r.step === "P") root.innerHTML = head(r) + photoHtml(r);
    else root.innerHTML = head(r) + summaryHtml(r);
    const ps = $("#exPause"); if (ps) ps.onclick = () => { saveRun(); pauseRun(); A().toast("พักไว้แล้ว: กลับมาทำต่อได้ที่ \"คิวสอบปฏิบัติ\"", "ok"); renderSetup(); };
    $("#exCancel").onclick = async () => { if (r.saved || await PIU_DLG.confirm("คำตอบที่ทำไว้จะหายทั้งหมด", { title: "ยกเลิกการสอบนี้?", ok: "ยกเลิกการสอบ", cancel: "ทำต่อ", okTone: "danger" })) { clearRun(); renderSetup(); } };
    if (r.step === "A" || r.step === "C") bindWritten(r, r.step);
    else if (r.step === "B") bindPractical(r);
    else if (r.step === "P") bindPhoto(r);
    else bindSummary(r);
  }

  // ---------- written (A / C)
  function writtenHtml(r, part) {
    const list = part === "A" ? r.qa : r.qc, done = list.filter((x) => x.pick).length;
    return `<div class="ex-note">${part === "A" ? "ส่วน A ความรู้ตาม OWS / มาตรฐาน: ให้พนักงานอ่านและเลือกคำตอบเอง" : "ส่วน C แก้ปัญหา: เลือกวิธีที่ถูกต้องที่สุดเมื่อเจอสถานการณ์นี้"}${r.official ? "" : " · โหมดฝึก: กดดูเฉลยได้ที่หน้าสรุป"}</div>
      ${list.map((x, i) => { const q = qById(x.qid); if (!q) return ""; return `<div class="exq ${x.pick ? "answered" : ""}" data-i="${i}">
          <div class="exq-q"><span class="exq-n">${i + 1}</span><div translate="no">${esc(q.q)} ${q.cc ? `<i class="cc">CC</i>` : ""}${q.img ? `<img src="${esc(thumb(q.img, 900))}" alt="รูปประกอบข้อ ${i + 1}" class="exq-img" loading="lazy">` : ""}</div></div>
          <div class="exq-ch" translate="no">${x.order.map((L, k) => `<button data-k="${L}" class="${x.pick === L ? "on" : ""}"><span>${THAI[k]}</span>${esc(q.ch["ABCD".indexOf(L)])}</button>`).join("")}</div></div>`; }).join("")}
      <div class="ex-foot"><span class="muted">ตอบแล้ว <b>${done}</b> / ${list.length}</span>
        <div class="row gap-s">${r.steps.indexOf(r.step) > 0 ? `<button class="btn btn-ghost" id="exBack">◀ ย้อนกลับ</button>` : ""}<button class="btn btn-primary btn-lg" id="exNext" ${done < list.length ? "disabled" : ""}>ถัดไป ▶</button></div></div>`;
  }
  function bindWritten(r, part) {
    const list = part === "A" ? r.qa : r.qc;
    $$(".exq").forEach((card) => $$("button[data-k]", card).forEach((b) => (b.onclick = () => {
      list[Number(card.dataset.i)].pick = b.dataset.k; saveRun();
      $$("button", card).forEach((x) => x.classList.toggle("on", x === b)); card.classList.add("answered");
      const done = list.filter((x) => x.pick).length; $(".ex-foot b").textContent = done; $("#exNext").disabled = done < list.length;
    })));
    $("#exNext").onclick = () => go(1);
    const bk = $("#exBack"); if (bk) bk.onclick = () => go(-1);
  }

  // ---------- practical (B)
  // one evidence photo per station (ST.xx) that has any rated line; general lines (station ALL) need none
  const stPhotos = (r) => (r.stPhotos = r.stPhotos || {});
  const stationRated = (r, st) => r.prac.some((x) => { const p = pById(x.pid); return p && (p.station || "-") === st && (x.res === "OK" || x.res === "NG"); });
  const stationsNeedPhoto = (r) => Array.from(new Set(r.prac.map((x) => (pById(x.pid) || {}).station).filter((st) => st && st !== "ALL"))).filter((st) => stationRated(r, st));
  const stationsMissing = (r) => stationsNeedPhoto(r).filter((st) => !(stPhotos(r)[st] || []).length);
  const allPhotos = (r) => [].concat(...Object.keys(stPhotos(r)).sort().map((k) => stPhotos(r)[k])).concat(r.photos);
  function practicalHtml(r) {
    const groups = {};
    r.prac.forEach((x, i) => { const p = pById(x.pid); if (!p) return; (groups[p.station || "-"] = groups[p.station || "-"] || []).push({ x, p, i }); });
    const done = r.prac.filter((x) => x.res).length;
    return `<div class="ex-note">ส่วน B ภาคปฏิบัติ (ประกอบทั้งชิ้น): ให้พนักงานประกอบให้ดูตั้งแต่ต้นจนจบ ผู้ประเมินยืนดูแล้วกด OK / NG ตามสถานีที่เห็น (N/A = ไม่เกี่ยวกับงานนี้) · ถ่ายรูปหลักฐาน <b>1 รูปต่อสถานี</b> ที่หัวของแต่ละสถานี (ปุ่ม 📷) · กด ⏸ พักไว้ทำต่อ ได้ถ้ายังประเมินไม่ครบ · หัวข้อ <i class="cc">CC</i> ถ้า NG Level จะไม่เกิน L${settings(X.data).CC_CAP}</div>
      ${Object.keys(groups).map((st) => `<div class="card exb-group"><div class="card-head"><h3>${esc(st === "ALL" ? "ทุกสถานี / ทั่วไป" : st)}</h3>${st === "ALL" ? "" : `<div class="row gap-s st-ph" data-st="${esc(st)}">${(stPhotos(r)[st] || []).map((u, k) => `<span class="st-th"><img src="${u}" alt="รูป ${esc(st)}"><button data-delph="${k}" title="ลบรูป">✕</button></span>`).join("")}<label class="exb-cam st-cam ${(stPhotos(r)[st] || []).length ? "has-ph" : "need"}"><input type="file" accept="image/*" capture="environment" hidden><span>📷</span><b>${(stPhotos(r)[st] || []).length ? "เพิ่มรูป" : "ถ่ายรูป " + esc(st)}</b></label></div>`}</div>
        ${groups[st].map(({ x, p, i }) => `<div class="exb ${x.res ? "r-" + x.res : ""}" data-i="${i}">
          <div class="exb-t"><b translate="no">${esc(p.item)}</b> ${p.cc ? `<i class="cc">CC</i>` : ""}<span class="exb-sk">${esc(Array.from(new Set(pidsOf(x).map((id) => (pById(id) || {}).skill).filter(Boolean))).join(" · "))}</span>${p.crit ? `<div class="muted small">เกณฑ์: <span translate="no">${esc(p.crit)}</span></div>` : ""}</div>
          <div class="exb-r seg">${["OK", "NG", "NA"].map((v) => `<button data-v="${v}" class="${x.res === v ? "active" : ""}">${v === "NA" ? "N/A" : v}</button>`).join("")}</div>
          <input class="input exb-n" placeholder="หมายเหตุ (ถ้ามี)" value="${esc(x.note)}" ${x.res === "NG" ? "" : "hidden"}></div>`).join("")}</div>`).join("")}
      <div class="ex-foot"><span class="muted">ประเมินแล้ว <b>${done}</b> / ${r.prac.length} <span id="exMiss" class="ng-t"></span></span>
        <div class="row gap-s"><button class="btn btn-ghost" id="exAllOk">OK ที่เหลือทั้งหมด</button><button class="btn btn-ghost" id="exBack">◀ ย้อนกลับ</button><button class="btn btn-primary btn-lg" id="exNext" disabled>ถัดไป ▶</button></div></div>`;
  }
  function bindPractical(r) {
    const upd = () => {
      const done = r.prac.filter((x) => x.res).length, miss = stationsMissing(r);
      $(".ex-foot b").textContent = done; $("#exNext").disabled = done < r.prac.length || miss.length > 0;
      $("#exMiss").textContent = done >= r.prac.length && miss.length ? "· ยังขาดรูป: " + miss.join(", ") : "";
    };
    $$(".st-ph").forEach((box) => {
      const st = box.dataset.st;
      $(".st-cam input", box).onchange = async (e) => {
        const f = (e.target.files || [])[0]; e.target.value = ""; if (!f) return;
        if (allPhotos(r).length >= MAXPH) { A().toast("รูปครบ " + MAXPH + " รูปแล้ว", "warn"); return; }
        try { (stPhotos(r)[st] = stPhotos(r)[st] || []).push(await shrink(f)); saveRun(); renderStep(); } catch (err) { A().toast(err.message, "ng"); }
      };
      $$("[data-delph]", box).forEach((b) => (b.onclick = () => { stPhotos(r)[st].splice(Number(b.dataset.delph), 1); saveRun(); renderStep(); }));
    });
    $$(".exb").forEach((row) => {
      const x = r.prac[Number(row.dataset.i)];
      $$("button[data-v]", row).forEach((b) => (b.onclick = () => {
        x.res = b.dataset.v; saveRun();
        $$("button", row).forEach((y) => y.classList.toggle("active", y === b));
        row.className = "exb r-" + x.res; $(".exb-n", row).hidden = x.res !== "NG"; upd();
      }));
      $(".exb-n", row).oninput = (e) => { x.note = e.target.value; saveRun(); };
    });
    upd();
    $("#exAllOk").onclick = () => { r.prac.forEach((x) => { if (!x.res) x.res = "OK"; }); saveRun(); renderStep(); };
    $("#exNext").onclick = () => go(1);
    $("#exBack").onclick = () => go(-1);
  }

  // ---------- photo evidence
  function photoHtml(r) {
    const have = r.kind === "B" ? allPhotos(r).length - r.photos.length : 0, min = Math.max(0, (Number(settings(X.data).PHOTO_MIN) || 0) - have);
    return `<div class="ex-note">${have ? `มีรูปประจำสถานี <b>${have}</b> รูปแล้ว · ` : ""}ถ่ายรูปหลักฐานเพิ่มได้ (ชิ้นงานที่ทำ / พนักงานขณะปฏิบัติ) ${min ? `อย่างน้อย <b>${min}</b> รูป` : "(ไม่บังคับ)"}</div>
      <div class="card"><div class="ex-photos">${r.photos.map((p, i) => `<div class="ex-ph"><img src="${p}" alt="รูปที่ ${i + 1}"><button data-del="${i}" title="ลบ">✕</button></div>`).join("")}
        <label class="ex-add"><input type="file" accept="image/*" capture="environment" multiple id="exPhotoIn" hidden><span>📷</span>ถ่าย / เลือกรูป</label></div>
        <label class="chk mt"><input type="checkbox" id="exTaught" ${r.taught ? "checked" : ""}> สอนงานทักษะนี้ให้ผู้อื่นได้แล้วอย่างน้อย 1 คน (ใช้ตัดสิน L4)</label>
        <input class="input" id="exTrainee" placeholder="ชื่อ / รหัส ผู้ที่ได้รับการสอน" value="${esc(r.trainee)}" ${r.taught ? "" : "hidden"}>
        <label class="lbl">หมายเหตุของผู้ประเมิน</label><textarea class="input" id="exNoteIn" rows="2">${esc(r.note)}</textarea></div>
      <div class="ex-foot"><span class="muted">รูปเพิ่มเติม <b>${r.photos.length}</b> / ขั้นต่ำ ${min}</span>
        <div class="row gap-s"><button class="btn btn-ghost" id="exBack">◀ ย้อนกลับ</button><button class="btn btn-primary btn-lg" id="exNext" ${r.photos.length < min ? "disabled" : ""}>ถัดไป ▶</button></div></div>`;
  }
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("เปิดรูปไม่ได้")); };
      img.src = url;
    });
  }
  function bindPhoto(r) {
    $("#exPhotoIn").onchange = async (e) => {
      const files = Array.from(e.target.files || []).slice(0, MAXPH);
      for (const f of files) { try { r.photos.push(await shrink(f)); } catch (err) { A().toast(err.message, "ng"); } }
      r.photos = r.photos.slice(0, MAXPH); saveRun(); renderStep();
    };
    $$("[data-del]").forEach((b) => (b.onclick = () => { r.photos.splice(Number(b.dataset.del), 1); saveRun(); renderStep(); }));
    $("#exTaught").onchange = (e) => { r.taught = e.target.checked; $("#exTrainee").hidden = !r.taught; saveRun(); };
    $("#exTrainee").oninput = (e) => { r.trainee = e.target.value; saveRun(); };
    $("#exNoteIn").oninput = (e) => { r.note = e.target.value; saveRun(); };
    $("#exNext").onclick = () => go(1);
    $("#exBack").onclick = () => go(-1);
  }

  // ---------- summary + save
  function summaryB(r) {
    const set = settings(X.data), sc = scoreRun(r), skills = skillsOf(X.data.config);
    const srv = {}; ((r.saved && r.saved.skills) || []).forEach((e) => (srv[e.skill] = e));
    const rows = sc.skills.map((e) => { const sv = srv[e.skill] || {}, cmb = sv.combined, k = skills.find((x) => x.key === e.skill) || {};
      const lvTxt = !r.saved ? "—" : r.saved.queued ? "รอส่ง" : cmb && !cmb.pending ? lvChip(cmb.level) : `<span class="lv lv-wait">รอข้อเขียน</span>`;
      return `<tr><td><b>${esc(e.skill)}</b> ${esc(skName(k))} ${k.cc ? `<i class="cc">CC</i>` : ""}</td><td>${e.got} / ${e.max}</td><td><b>${n1(e.b)}</b> <span class="muted small">/ ${set.B_MAX}</span></td><td>${e.cc.length ? `<span class="ng">CC NG ${e.cc.length}</span>` : "-"}</td><td>${lvTxt}</td></tr>`; }).join("");
    const none = r.skills.filter((k) => !sc.skills.find((e) => e.skill === k));
    const ngB = r.prac.filter((x) => x.res === "NG").map((x) => ({ x, p: pById(x.pid) })).filter((o) => o.p);
    return `<div class="card ex-sum">
        <div class="ex-big" style="--c:#0ea5e9"><div class="ex-big-l">🛠</div><div><b>ประกอบทั้งชิ้น ${esc(modelShort(r.model))} · ${sc.skills.length} ทักษะได้คะแนน B ${r.saved ? "(บันทึกแล้ว)" : "(รอกดบันทึก)"}</b><div>${r.saved ? "คะแนน B ถูกเติมให้แต่ละทักษะใน Skill Matrix แล้ว · Level ออกเมื่อมีผลข้อเขียน (A + C) ของทักษะนั้นด้วย" : "ตรวจทานแล้วกดบันทึก · ระบบแยกคะแนนเข้าแต่ละทักษะให้เอง"}</div></div></div>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>ทักษะ</th><th>ข้อที่ OK</th><th>คะแนน B</th><th>CC</th><th>Level รวม</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">ยังไม่ได้ประเมินหัวข้อไหนเลย</td></tr>`}</tbody></table></div>
        ${none.length ? `<div class="muted small">ไม่มีหัวข้อที่ประเมิน (N/A ทั้งหมด) จึงไม่ให้คะแนน: ${esc(none.join(", "))}</div>` : ""}
        <div class="muted small">เกณฑ์: L1 ≥${set.L1_MIN} · L2 ≥${set.L2_MIN} และ B ≥${set.L2_B_MIN} · L3 ≥${set.L3_MIN} และ C ≥${set.L3_C_MIN} · L4 ≥${set.L4_MIN} + สอนงานผู้อื่นได้ · ผิด CC = ไม่เกิน L${set.CC_CAP} (เฉพาะทักษะนั้น)</div>
        ${ngB.length ? `<h4>หัวข้อที่ NG</h4><ul class="ex-wrong">${ngB.map((o) => `<li>${o.p.cc ? `<i class="cc">CC</i> ` : ""}${esc(o.p.station && o.p.station !== "ALL" ? o.p.station + " · " : "")}<span translate="no">${esc(o.p.item)}</span>${o.x.note ? ` <span class="muted">(${esc(o.x.note)})</span>` : ""}</li>`).join("")}</ul>` : `<div class="ok-t">ไม่มีหัวข้อ NG</div>`}
        ${r.saved ? `<div class="banner ${r.saved.queued ? "warn" : "ok"}">${r.saved.queued ? "บันทึกไว้ในเครื่องแล้ว จะส่งขึ้นระบบเมื่อต่อเน็ตได้" : "บันทึกผลสอบแล้ว · " + esc(r.saved.examId || "")}</div>` : ""}
      </div>
      <div class="ex-foot">${r.saved ? `<span></span><div class="row gap-s wrap"><button class="btn btn-ghost" id="exToMatrix">ไป Skill Matrix</button><button class="btn btn-primary btn-lg" id="exNew">สอบคนถัดไป</button></div>`
        : `<button class="btn btn-ghost" id="exBack">◀ ย้อนกลับ</button><button class="btn btn-primary btn-lg" id="exSave" ${sc.skills.length ? "" : "disabled"}>บันทึกผลสอบ</button>`}</div>`;
  }
  function summaryHtml(r) {
    if (r.kind === "B") return summaryB(r);
    const set = settings(X.data), s = r.saved || scoreRun(r);
    const L = s.level;
    const wrong = (list) => list.map((x) => ({ x, q: qById(x.qid) })).filter((o) => o.q && o.x.pick !== o.q.ans);
    const showKey = !r.official || r.saved;
    const wr = wrong(r.qa).concat(wrong(r.qc));
    const ngB = r.prac.filter((x) => x.res === "NG").map((x) => ({ x, p: pById(x.pid) })).filter((o) => o.p);
    const nopSkill = r.kind === "W" && nopOf(X.sm || X.data).includes(r.skill), partial = r.official && (r.kind === "W" || r.kind === "B") && !nopSkill, cmb = r.saved && r.saved.combined;
    const big = !partial ? `<div class="ex-big" style="--c:${LV[L].c}"><div class="ex-big-l">L${L}</div><div><b>${n1(s.total)} คะแนน${nopSkill ? " (ข้อเขียนอย่างเดียว ไม่มีภาคปฏิบัติ)" : ""}</b><div>${esc(LV[L].t)}</div></div></div>`
      : cmb && !cmb.pending ? `<div class="ex-big" style="--c:${LV[cmb.level].c}"><div class="ex-big-l">L${cmb.level}</div><div><b>${n1(cmb.total)} คะแนน (รวมข้อเขียน + ปฏิบัติ)</b><div>${esc(LV[cmb.level].t)}</div></div></div>`
      : `<div class="ex-big" style="--c:#0ea5e9"><div class="ex-big-l">${r.kind === "W" ? "📝" : "🛠"}</div><div><b>${r.kind === "W" ? "ส่วนข้อเขียน (A + C)" : "ส่วนปฏิบัติ (B)"} ${r.saved ? "บันทึกแล้ว" : "เสร็จแล้ว รอกดบันทึก"}</b><div>${r.saved ? (r.kind === "W" ? "Level จะขึ้นใน Skill Matrix เมื่อสอบปฏิบัติ (B) แล้ว · คนนี้เข้าคิวสอบปฏิบัติแล้ว" : "Level จะขึ้นใน Skill Matrix เมื่อมีผลสอบข้อเขียน (A + C) ด้วย") : "ตรวจทานแล้วกดบันทึก · Level จะรวมกับผลอีกส่วนให้อัตโนมัติ"}</div></div></div>`;
    return `<div class="card ex-sum">
        ${big}
        <div class="ex-parts">
          ${s.a != null ? `<div><span>A ข้อเขียน</span><b>${n1(s.a)}</b><small>/ ${set.A_MAX}</small></div>` : ""}
          ${r.official && r.kind !== "W" ? `<div><span>B ภาคปฏิบัติ</span><b>${n1(s.b)}</b><small>/ ${set.B_MAX}</small></div>` : ""}
          ${s.c != null ? `<div><span>C แก้ปัญหา</span><b>${n1(s.c)}</b><small>/ ${set.C_MAX}</small></div>` : ""}
        </div>
        ${r.official ? `<div class="muted small">เกณฑ์: L1 ≥${set.L1_MIN} · L2 ≥${set.L2_MIN} และ B ≥${set.L2_B_MIN} · L3 ≥${set.L3_MIN} และ C ≥${set.L3_C_MIN} · L4 ≥${set.L4_MIN} + สอนงานผู้อื่นได้ · ผิด CC = ไม่เกิน L${set.CC_CAP}</div>` : `<div class="muted small">โหมดฝึก: ไม่นับ Level จริง (ไม่มีภาคปฏิบัติ) และไม่บันทึกผล</div>`}
        ${(s.cc || []).length ? `<div class="banner warn">ผิดหัวข้อ CC ${s.cc.length} ข้อ: Level ถูกจำกัดไม่เกิน L${set.CC_CAP}</div>` : ""}
        ${ngB.length ? `<h4>ภาคปฏิบัติที่ NG</h4><ul class="ex-wrong">${ngB.map((o) => `<li>${o.p.cc ? `<i class="cc">CC</i> ` : ""}<span translate="no">${esc(o.p.item)}</span>${o.x.note ? ` <span class="muted">(${esc(o.x.note)})</span>` : ""}</li>`).join("")}</ul>` : ""}
        ${wr.length ? `<h4>ข้อเขียนที่ตอบผิด ${wr.length} ข้อ</h4><ul class="ex-wrong">${wr.map((o) => `<li><span translate="no">${esc(o.q.q)}</span>${showKey ? `<div class="ok-t">เฉลย: <span translate="no">${esc(o.q.ch["ABCD".indexOf(o.q.ans)])}</span></div>` : ""}</li>`).join("")}</ul>` : `<div class="ok-t">ข้อเขียนถูกทุกข้อ</div>`}
        ${r.saved ? `<div class="banner ${r.saved.queued ? "warn" : "ok"}">${r.saved.queued ? "บันทึกไว้ในเครื่องแล้ว จะส่งขึ้นระบบเมื่อต่อเน็ตได้" : "บันทึกผลสอบแล้ว · " + esc(r.saved.examId || "")}</div>` : ""}
      </div>
      <div class="ex-foot">${r.saved || !r.official ? `<span></span><div class="row gap-s wrap">${r.saved ? `<button class="btn btn-ghost" id="exPrint">🖨 ใบผลสอบ</button><button class="btn btn-ghost" id="exToMatrix">ไป Skill Matrix</button>` : ""}<button class="btn btn-primary btn-lg" id="exNew">${r.official ? "สอบคน / ทักษะถัดไป" : "จบการฝึก"}</button></div>`
        : `<button class="btn btn-ghost" id="exBack">◀ ย้อนกลับ</button><button class="btn btn-primary btn-lg" id="exSave">บันทึกผลสอบ</button>`}</div>`;
  }
  function bindSummary(r) {
    const bk = $("#exBack"); if (bk) bk.onclick = () => go(-1);
    const nw = $("#exNew"); if (nw) nw.onclick = () => { X.form = Object.assign({}, X.form, { skill: "" }); clearRun(); X.results = null; renderSetup(); };
    const tm = $("#exToMatrix"); if (tm) tm.onclick = () => { clearRun(); X.sm = null; A().setView("skill"); };
    const pr = $("#exPrint"); if (pr) pr.onclick = () => printRun(r);
    const sv = $("#exSave"); if (sv) sv.onclick = async () => {
      const { API, S, toast } = A();
      if (!API.can(S.user, "exam")) { A().requireUser(() => A().setView("exam"), "exam"); return; }
      sv.disabled = true; sv.textContent = "กำลังบันทึก…";
      try {
        const res = await API.submit("exam", {
          empId: S.user.empId, name: S.user.name, candidate: r.cand, skill: r.skill, model: r.model === "ALL" ? "" : r.model,
          answersA: r.qa.map((x) => ({ qid: x.qid, pick: x.pick })), answersC: r.qc.map((x) => ({ qid: x.qid, pick: x.pick })),
          kind: r.kind || "", stCounts: r.kind === "B" ? Object.keys(stPhotos(r)).sort().map((k) => [k, stPhotos(r)[k].length]) : [], practical: [].concat(...r.prac.map((x) => pidsOf(x).map((pid) => ({ pid, res: x.res, note: x.note })))), photos: r.kind === "B" ? allPhotos(r) : r.photos, taught: r.taught, trainee: r.trainee, note: r.note
        });
        const local = scoreRun(r);
        if (r.kind === "B") r.saved = res.queued ? { queued: true, skills: [] } : { examId: res.examId, skills: res.skills || [], photosUrl: res.photos || [] };
        else r.saved = res.queued ? Object.assign({ queued: true }, local) : { examId: res.examId, a: res.scoreA, b: res.scoreB, c: res.scoreC, total: res.total, level: res.level, cc: res.ccFail || [], photosUrl: res.photos || [], combined: res.combined || null };
        X.queue = null;
        r.assessor = S.user.name; r.savedAt = new Date().toISOString();
        saveRun(); X.sm = null; X.results = null;
        toast(res.queued ? "ออฟไลน์: เก็บผลสอบไว้ในคิวแล้ว" : r.kind === "B" ? "บันทึกผลสอบปฏิบัติแล้ว" : "บันทึกผลสอบแล้ว: L" + r.saved.level, res.queued ? "warn" : "ok");
        renderStep();
      } catch (e) { toast("บันทึกไม่ได้: " + e.message, "ng"); sv.disabled = false; sv.textContent = "บันทึกผลสอบ"; }
    };
  }

  // ============================================================ printable record (A4, print -> Save as PDF)
  function recordHtml(o) {
    const set = settings(X.data || X.sm);
    const L = o.level;
    return `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(o.examId || "Exam")}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:12px "IBM Plex Sans Thai",sans-serif;color:#0c1830;margin:0}
h1{font-size:18px;margin:0}.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #2563eb;padding-bottom:6px;margin-bottom:8px}
.lv{display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:14px;color:#fff;font:700 26px sans-serif;background:${LV[L].c}}
table{width:100%;border-collapse:collapse;margin:6px 0}td,th{border:1px solid #c8d3e3;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef3fa}
.g{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0}.g div{border:1px solid #c8d3e3;border-radius:8px;padding:6px;text-align:center}.g b{display:block;font-size:18px}
.ng{color:#e11d48;font-weight:700}.ok{color:#16a34a;font-weight:700}.ph{display:flex;flex-wrap:wrap;gap:6px}.ph img{height:120px;border-radius:6px;border:1px solid #c8d3e3}
.sig{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:22px}.sig div{border-top:1px solid #0c1830;padding-top:4px;text-align:center}.muted{color:#5a6a86}.cc{background:#e11d48;color:#fff;border-radius:4px;padding:0 4px;font-size:10px}</style></head><body>
<div class="top"><div><h1>บันทึกผลการสอบทักษะ · Skill Evaluation Record</h1><div class="muted">${esc((A().CFG.LINE_NAME || "PIU Line"))} · ${esc(o.examId || "")}</div></div><div class="lv">L${L}</div></div>
<table><tr><th>พนักงาน</th><td>${esc(o.empId)} ${esc(o.name)}</td><th>ตำแหน่ง</th><td>${esc(o.position || "")}</td></tr>
<tr><th>ทักษะ</th><td>${esc(o.skill)} ${esc(o.skillName || "")} ${o.cc ? `<span class="cc">CC</span>` : ""}</td><th>รุ่น</th><td>${esc(modelShort(o.model))}</td></tr>
<tr><th>วันที่สอบ</th><td>${esc(o.date)} ${esc(o.time || "")}</td><th>ผู้ประเมิน</th><td>${esc(o.assessor || "")}</td></tr></table>
<div class="g"><div>A ข้อเขียน<b>${n1(o.a)}</b>/ ${set.A_MAX}</div><div>B ภาคปฏิบัติ<b>${n1(o.b)}</b>/ ${set.B_MAX}</div><div>C แก้ปัญหา<b>${n1(o.c)}</b>/ ${set.C_MAX}</div><div>รวม<b>${n1(o.total)}</b>/ 100</div></div>
<div>ระดับ: <b>L${L}</b> ${esc(LV[L].t)}${o.taught ? " · สอนงานผู้อื่นได้แล้ว" + (o.trainee ? " (" + esc(o.trainee) + ")" : "") : ""}${o.ccFail ? ` · <span class="ng">ผิดหัวข้อ CC: ${esc(o.ccFail)}</span>` : ""}</div>
<div class="muted">เกณฑ์: L1 ≥${set.L1_MIN} · L2 ≥${set.L2_MIN} และ B ≥${set.L2_B_MIN} · L3 ≥${set.L3_MIN} และ C ≥${set.L3_C_MIN} · L4 ≥${set.L4_MIN} + สอนงานผู้อื่นได้ · ผิด CC ไม่เกิน L${set.CC_CAP}</div>
${o.prac && o.prac.length ? `<h3>ภาคปฏิบัติ (B)</h3><table><tr><th>สถานี</th><th>หัวข้อ</th><th>ผล</th><th>หมายเหตุ</th></tr>${o.prac.map((x) => `<tr><td>${esc(x.station)}</td><td>${x.cc ? `<span class="cc">CC</span> ` : ""}<span translate="no">${esc(x.item)}</span></td><td class="${x.res === "NG" ? "ng" : x.res === "OK" ? "ok" : ""}">${esc(x.res === "NA" ? "N/A" : x.res)}</td><td>${esc(x.note || "")}</td></tr>`).join("")}</table>` : ""}
${o.written && o.written.length ? `<h3>ข้อเขียน (A / C)</h3><table><tr><th>#</th><th>คำถาม</th><th>ผล</th></tr>${o.written.map((x, i) => `<tr><td>${x.part}${i + 1}</td><td translate="no">${esc(x.q)}</td><td class="${x.ok ? "ok" : "ng"}">${x.ok ? "ถูก" : "ผิด"}</td></tr>`).join("")}</table>` : ""}
${o.note ? `<div><b>หมายเหตุ:</b> ${esc(o.note)}</div>` : ""}
<h3>รูปหลักฐาน</h3><div class="ph">${(o.photos || []).map((p) => `<img src="${esc(thumb(p))}">`).join("") || '<span class="muted">ไม่มีรูป</span>'}</div>
<div class="sig"><div>ผู้ถูกประเมิน</div><div>ผู้ประเมิน</div><div>หัวหน้างาน / ผู้อนุมัติ</div></div>
</body></html>`;
  }
  async function printHtml(html, title) {
    let f = $("#examPrintFrame"); if (f) f.remove();
    f = document.createElement("iframe"); f.id = "examPrintFrame";
    f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(f);
    const doc = f.contentWindow.document; doc.open(); doc.write(html); doc.close();
    if (window.PIU_I18N) PIU_I18N.apply(doc);
    const old = document.title; document.title = title;
    await new Promise((r) => (doc.readyState === "complete" ? r() : f.addEventListener("load", r, { once: true })));
    await Promise.race([Promise.all(Array.from(doc.images).map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })))), new Promise((r) => setTimeout(r, 4000))]);
    try { await Promise.race([doc.fonts.ready, new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* ignore */ }
    f.contentWindow.focus(); f.contentWindow.print();
    setTimeout(() => (document.title = old), 1500);
    A().toast("เลือกเครื่องพิมพ์ \"บันทึกเป็น PDF / Save as PDF\" แล้วกดบันทึก", "ok");
  }
  function printRun(r) {
    const s = r.saved || scoreRun(r), sk = skillsOf(X.data.config).find((x) => x.key === r.skill) || {};
    const d = new Date(r.savedAt || Date.now());
    const written = r.qa.map((x) => ({ part: "A", q: (qById(x.qid) || {}).q, ok: x.pick === (qById(x.qid) || {}).ans })).concat(r.qc.map((x) => ({ part: "C", q: (qById(x.qid) || {}).q, ok: x.pick === (qById(x.qid) || {}).ans })));
    printHtml(recordHtml({ examId: s.examId || "", empId: r.cand.empId, name: r.cand.name, position: r.cand.position, skill: r.skill, skillName: skName(sk), cc: sk.cc, model: r.model === "ALL" ? "" : r.model,
      date: A().API.ymd(d), time: A().API.hm(d), assessor: r.assessor, a: s.a, b: s.b, c: s.c, total: s.total, level: s.level, ccFail: (s.cc || []).join(", "), taught: r.taught, trainee: r.trainee, note: r.note,
      photos: r.photos, written, prac: r.prac.map((x) => Object.assign({ res: x.res, note: x.note }, pById(x.pid) || {})) }), "Exam_" + r.cand.empId + "_" + r.skill);
  }
  async function printRecord(res, u, sk) {
    let detail = null;
    try { detail = JSON.parse(res.detail || "null"); } catch (e) { detail = null; }
    if (!X.data) { try { await loadData(); } catch (e) { /* print without the question texts */ } }
    const bank = X.data ? X.data.bank : [], prac = X.data ? X.data.practical : [];
    const written = detail ? (detail.a || []).map((x) => ({ part: "A", q: (bank.find((q) => q.qid === x[0]) || { q: x[0] }).q, ok: !!x[2] }))
      .concat((detail.c || []).map((x) => ({ part: "C", q: (bank.find((q) => q.qid === x[0]) || { q: x[0] }).q, ok: !!x[2] }))) : [];
    const pr = detail ? (detail.b || []).map((x) => Object.assign({ res: x[1], note: x[2] }, prac.find((p) => p.pid === x[0]) || { item: x[0], station: "" })) : [];
    printHtml(recordHtml(Object.assign({}, res, { name: res.name || u.name, skillName: skName(sk), cc: sk.cc, written, prac: pr, trainee: detail ? detail.trainee : "" })), "Exam_" + res.empId + "_" + res.skill);
  }

  // ============================================================ DEMO backend (no Apps Script yet)
  // Sample only: the real question bank is imported from PIU_ExamBank_vN.json (kept out of this public repo).
  const DEMO_BANK = {
    version: "demo",
    config: [
      ["P1", "Station / Process", "Component assembly", "ประกอบชิ้นส่วน", "Y"], ["P2", "Station / Process", "Wiring per wiring diagram", "เดินสายตาม Wiring diagram", "Y"],
      ["P3", "Station / Process", "Electrical test (Tester)", "ทดสอบไฟฟ้า (ตู้ Tester)", "Y"], ["P4", "Station / Process", "First piece / Dummy", "First piece / Dummy", ""],
      ["P5", "Station / Process", "Packing", "แพ็คสินค้า", ""], ["M1", "Machine / Tool", "Electric screwdriver / torque check", "ไขควงไฟฟ้า / ตรวจ Torque", "Y"],
      ["M2", "Machine / Tool", "Box drilling", "เจาะกล่อง", ""], ["Q1", "Quality", "Blue torque mark / Visual check", "มาร์คสีน้ำเงิน / ตรวจด้วยสายตา", "Y"],
      ["Q2", "Quality", "OK / NG sorting", "คัดแยก OK / NG", "Y"], ["S1", "Safety", "General PPE", "PPE ทั่วไป", ""],
      ["S2", "Safety", "Electrical PPE & electrical safety", "PPE ไฟฟ้า และความปลอดภัยทางไฟฟ้า", "Y"], ["G01", "General", "5S", "5ส", ""]
    ].map((r, i) => ({ Type: "SKILL", Key: r[0], Category: r[1], Name: r[2], NameTH: r[3], CC: r[4], Order: i + 1, Active: "Y" }))
      .concat([["OP", "พนักงานประกอบ (ทั่วไป)", "P1,P2,P5,M1,M2,Q1,Q2,S1,G01", 2], ["TECH", "ช่างเทคนิคไฟฟ้า", "P2,P3,P4,Q2,S1,S2,G01", 3], ["QC", "QC", "P4,Q1,Q2,S1,S2,G01", 3], ["LEADER", "หัวหน้าไลน์", "P1,P2,P3,P4,P5,M1,M2,Q1,Q2,S1,S2,G01", 3]]
        .map((r, i) => ({ Type: "POSITION", Key: r[0], Name: r[1], NameTH: r[1], Value: r[2], Target: r[3], Order: i + 1, Active: "Y" }))),
    bank: [
      ["G01", "A", "5ส ประกอบด้วยอะไรบ้าง (ตัวอย่าง)", ["สะสาง สะดวก สะอาด สุขลักษณะ สร้างนิสัย", "สวย เสร็จ สด ใส สนุก", "สั่ง ส่ง เสร็จ สะอาด สบาย", "ไม่มีข้อใดถูก"]],
      ["G01", "A", "สะสาง หมายถึง (ตัวอย่าง)", ["แยกของที่ไม่จำเป็นออกจากพื้นที่ทำงาน", "ทำความสะอาด", "จัดวางให้หยิบง่าย", "ทำเป็นนิสัย"]],
      ["G01", "C", "พื้นที่มีของที่ไม่ใช้วางอยู่ ควรทำอย่างไร (ตัวอย่าง)", ["สะสางออก จัดวางให้เป็นที่", "ซ่อนไว้ใต้โต๊ะ", "ทำเฉพาะวันที่ลูกค้ามา", "ไม่ต้องทำอะไร"]],
      ["S1", "A", "PPE ที่ชำรุดต้องทำอย่างไร (ตัวอย่าง)", ["เปลี่ยนใหม่ก่อนทำงานต่อ", "ใช้ต่อไป", "ถอดออกแล้วทำงาน", "พันเทป"]],
      ["S1", "C", "PPE ที่สถานีหมด ควรทำอย่างไร (ตัวอย่าง)", ["แจ้งหัวหน้าเบิกเพิ่ม ห้ามทำงานโดยไม่มี PPE", "ทำงานไปก่อน", "ยืมของที่ใช้แล้ว", "ใช้ถุงพลาสติกแทน"]],
      ["Q2", "A", "งาน NG ต้องเก็บที่ใด (ตัวอย่าง)", ["พื้นที่ NG สีแดง ติดป้าย แยกจากงาน OK", "รวมกับงาน OK", "ใต้โต๊ะ", "ถังขยะ"], "Y"],
      ["Q2", "C", "พบงาน NG ปนในกล่อง OK ควรทำอย่างไร (ตัวอย่าง)", ["แยกออก แจ้งหัวหน้า ตรวจทั้งกล่อง", "เอาออกชิ้นเดียวพอ", "ปล่อยไว้", "ส่งลูกค้าไปก่อน"], "Y"]
    ].map((r, i) => ({ QID: r[0] + "-" + r[1] + "D" + i, Skill: r[0], Part: r[1], Question: r[2], ChoiceA: r[3][0], ChoiceB: r[3][1], ChoiceC: r[3][2], ChoiceD: r[3][3], Answer: "A", Points: 1, CC: r[4] || "", Active: "Y" })),
    practical: [["G01", "ALL", "พื้นที่สะอาด ไม่มีของไม่จำเป็น (ตัวอย่าง)", ""], ["G01", "ALL", "เครื่องมือวางตามตำแหน่ง (ตัวอย่าง)", ""], ["S1", "ALL", "สวม PPE ครบ (ตัวอย่าง)", ""],
      ["Q2", "ALL", "คัดตัวอย่าง OK / NG ได้ถูกทุกชิ้น (ตัวอย่าง)", "Y"], ["Q2", "ALL", "บันทึก NG ในเว็บ (ตัวอย่าง)", ""]]
      .map((r, i) => ({ PID: r[0] + "-BD" + i, Skill: r[0], Station: r[1], Item: r[2], Points: 1, CC: r[3], Active: "Y" }))
  };
  function fromRows(j) {
    const imgs = j.images || {};
    const act = (r) => String(r.Active || "Y").toUpperCase() !== "N";
    const config = (j.config || []).filter(act).map((r) => ({ type: String(r.Type || "").toUpperCase(), key: String(r.Key || ""), name: String(r.Name || ""), nameTH: String(r.NameTH || ""), category: String(r.Category || ""),
      cc: String(r.CC || "").toUpperCase() === "Y", value: r.Value == null ? "" : String(r.Value), target: Number(r.Target) || 0, order: Number(r.Order) || 0 })).sort((a, b) => a.order - b.order);
    const set = Object.assign({}, DEF); config.filter((r) => r.type === "SETTING").forEach((r) => (set[r.key] = r.value === "" || isNaN(Number(r.value)) ? r.value : Number(r.value)));
    return {
      ok: true, config, settings: set,
      bank: (j.bank || []).filter(act).map((r) => ({ qid: String(r.QID), skill: String(r.Skill), part: String(r.Part).toUpperCase(), positions: String(r.Positions || ""), model: String(r.Model || ""), q: String(r.Question || ""),
        ch: [r.ChoiceA, r.ChoiceB, r.ChoiceC, r.ChoiceD].map((x) => String(x || "")), ans: String(r.Answer || "").toUpperCase(), pts: Number(r.Points) || 1, cc: String(r.CC || "").toUpperCase() === "Y", img: imgs[String(r.Image || "")] || String(r.Image || ""), ref: String(r.Ref || "") })),
      practical: (j.practical || []).filter(act).map((r) => ({ pid: String(r.PID), skill: String(r.Skill), positions: String(r.Positions || ""), model: String(r.Model || ""), station: String(r.Station || ""), item: String(r.Item || ""),
        crit: String(r.Criteria || ""), pts: Number(r.Points) || 1, cc: String(r.CC || "").toUpperCase() === "Y" }))
    };
  }
  const DK = { bank: "piu.demoExamBank", res: "piu.demoExamRes", q: "piu.demoExamQ", req: "piu.demoSkillReq" };
  // same rule as gas/Code.gs latestLevels_: latest written + latest practical result -> one level (pending when a part is missing)
  function demoLevels(d, model) {
    const hasB = {}, hasW = {}, set = d.settings, months = Number(set.VALID_MONTHS) || 0, today = A().API.ymd(), latest = {};
    const nopD = nopOf({ req: A().API.LS.get(DK.req, null) }); d.practical.forEach((p) => { if (!nopD.includes(p.skill)) hasB[p.skill] = true; }); d.bank.forEach((q) => (hasW[q.skill] = true));
    A().API.LS.get(DK.res, []).forEach((o) => {
      if (model && o.model && o.model !== model) return;
      const e = (latest[o.empId + "|" + o.skill] = latest[o.empId + "|" + o.skill] || {});
      (o.kind === "W" ? ["W"] : o.kind === "B" ? ["B"] : ["W", "B"]).forEach((x) => { if (!e[x] || o.ts > e[x].ts) e[x] = o; });
    });
    const levels = {};
    Object.keys(latest).forEach((k) => {
      const e = latest[k], w = e.W, b = e.B, any = w || b;
      const pending = !w && hasW[any.skill] ? "W" : !b && hasB[any.skill] ? "B" : "";
      const cc = !!((w && w.ccFail) || (b && b.ccFail)), lv = levelOf({ a: w ? w.a : null, b: b ? b.b : null, c: w ? w.c : null }, set, !!(b && b.taught), cc);
      const date = [w && w.date, b && b.date].filter(Boolean).sort()[0] || any.date; let exp = "";
      if (months) { const x = new Date(date + "T00:00:00"); x.setMonth(x.getMonth() + months); exp = A().API.ymd(x); }
      (levels[any.empId] = levels[any.empId] || {})[any.skill] = { level: lv.level, total: lv.total, date, examId: (b || w).examId, expires: exp, expired: !!exp && exp < today, cc, pending, a: w ? w.a : null, b: b ? b.b : null, c: w ? w.c : null, wDate: w ? w.date : "", bDate: b ? b.date : "" };
    });
    return levels;
  }
  const demoBank = () => fromRows(A().API.LS.get(DK.bank, null) || DEMO_BANK);
  const demoUsers = () => (window.PIU_DEMO.users || []).filter((u) => String(u.role || "").toUpperCase() !== "ADMIN").map((u) => Object.assign({ active: true }, A().API.normUser(u), { position: String(u.position || "").toUpperCase() }));
  window.PIU_EXAM_DEMO = {
    read: {
      exam: () => Object.assign(demoBank(), { req: A().API.LS.get(DK.req, { pos: {}, emp: {} }) }),
      examresults: (p) => {
        const list = A().API.LS.get(DK.res, []).filter((o) => (!p.empId || o.empId === p.empId) && (!p.skill || o.skill === p.skill));
        return { ok: true, results: list.slice().sort((a, b) => b.ts.localeCompare(a.ts)) };
      },
      examqueue: () => ({ ok: true, queue: A().API.LS.get(DK.q, []).filter((q) => q.status === "WAIT") }),
      skillmatrix: () => {
        const d = demoBank();
        return { ok: true, config: d.config, settings: d.settings, users: demoUsers(), levels: demoLevels(d), levelsM: Object.fromEntries(Array.from(new Set(A().API.LS.get(DK.res, []).map((o) => o.model).filter(Boolean))).map((m) => [m, demoLevels(d, m)])), queue: A().API.LS.get(DK.q, []).filter((q) => q.status === "WAIT"), req: A().API.LS.get(DK.req, { pos: {}, emp: {} }) };
      }
    },
    submit(job) {
      const { API } = A(), dd = job.data;
      if (job.kind === "exambank") { API.LS.set(DK.bank, { version: dd.version, config: dd.config, bank: dd.bank, practical: dd.practical, images: dd.images || {} }); return { ok: true, warnings: [], counts: { bank: dd.bank.length } }; }
      if (job.kind === "examedit") {
        const d = demoBank(), set = d.settings, byP = {}; d.practical.forEach((p) => (byP[p.pid] = p));
        const ch = {}; (dd.changes || []).forEach((c) => (ch[c.pid] = c));
        const list = API.LS.get(DK.res, []); let n = 0;
        list.forEach((o) => {
          if (o.kind !== "B" || !(o.examId === dd.examId || o.examId.indexOf(dd.examId + "-") === 0)) return;
          let det; try { det = JSON.parse(o.detail || "{}"); } catch (x) { return; }
          let changed = 0;
          det.b = (det.b || []).map((x) => { const c = ch[x[0]]; if (c && (c.res !== x[1] || (c.note || "") !== (x[2] || ""))) { changed++; return [x[0], c.res, c.note || ""]; } return x; });
          if (!changed) return;
          let got = 0, max = 0; const cc = [];
          det.b.forEach((x) => { const p = byP[x[0]]; if (!p || !x[1] || x[1] === "NA") return; max += p.pts; if (x[1] === "OK") got += p.pts; else if (p.cc) cc.push(p.pid); });
          o.b = max ? Math.round(10 * got / max * set.B_MAX) / 10 : null;
          const lv = levelOf({ a: null, b: o.b, c: null }, set, !!o.taught, cc.length > 0);
          o.total = lv.total; o.level = lv.level; o.ccFail = cc.join(", ");
          o.detail = JSON.stringify(det); n++;
        });
        API.LS.set(DK.res, list);
        return n ? { ok: true, warnings: [], updated: n } : { ok: false, error: "ไม่พบผลสอบที่ตรงกัน หรือไม่มีอะไรเปลี่ยน" };
      }
      if (job.kind === "skillreq") {
        const req = API.LS.get(DK.req, { pos: {}, emp: {} }), m = dd.scope === "EMP" ? req.emp : req.pos, k = dd.scope === "EMP" ? dd.key : String(dd.key).toUpperCase();
        if (dd.scope === "NOP") { if (dd.reset) delete req.nop; else req.nop = dd.skills || []; }
        else if (dd.reset) delete m[k]; else m[k] = dd.skills || [];
        API.LS.set(DK.req, req); return { ok: true, warnings: [], req };
      }
      if (job.kind === "examq") {
        const list = API.LS.get(DK.q, []);
        if (dd.action === "cancel") list.forEach((q) => { if (q.id === dd.queueId) q.status = "CANCEL"; });
        else list.push({ id: "Q" + Date.now(), empId: dd.cand.empId, name: dd.cand.name, position: dd.cand.position, skill: dd.skill, model: dd.model || "", due: dd.due || "", status: "WAIT", by: dd.name });
        API.LS.set(DK.q, list); return { ok: true, warnings: [] };
      }
      if (dd.kind === "B") {
        const d = demoBank(), set = d.settings, byP = {}, per = {}; d.practical.forEach((p) => (byP[p.pid] = p));
        const nopS = nopOf({ req: API.LS.get(DK.req, null) });
        (dd.practical || []).forEach((x) => { const p = byP[x.pid]; if (!p || !x.res || x.res === "NA" || nopS.includes(p.skill)) return; const e = (per[p.skill] = per[p.skill] || { got: 0, max: 0, cc: [] }); e.max += p.pts; if (x.res === "OK") e.got += p.pts; else if (p.cc) e.cc.push(p.pid); });
        const sks = Object.keys(per);
        if (!sks.length) return { ok: false, error: "ยังไม่ได้ประเมินข้อใดเลย" };
        if ((dd.photos || []).length < (Number(set.PHOTO_MIN) || 0)) return { ok: false, error: "ต้องมีรูปหลักฐานอย่างน้อย " + set.PHOTO_MIN + " รูป" };
        const now = new Date(job.createdAt || Date.now()), date = API.ymd(now), baseId = "EXB" + date.replace(/-/g, "") + "-" + dd.candidate.empId + "-" + job.clientId.slice(0, 4).toUpperCase();
        const list = API.LS.get(DK.res, []), out = [];
        sks.forEach((sk) => {
          const e = per[sk], b = Math.round(10 * e.got / e.max * set.B_MAX) / 10, lv = levelOf({ a: null, b, c: null }, set, !!dd.taught, e.cc.length > 0);
          list.push({ ts: now.toISOString(), date, time: API.hm(now), examId: baseId + "-" + sk, kind: "B", empId: dd.candidate.empId, name: dd.candidate.name, position: dd.candidate.position, skill: sk, model: dd.model || "",
            a: null, b, c: null, total: lv.total, level: lv.level, ccFail: e.cc.join(", "), taught: !!dd.taught, assessorId: dd.empId, assessor: dd.name, photos: (dd.photos || []).slice(0, 12), note: dd.note || "",
            detail: JSON.stringify({ b: (dd.practical || []).filter((x) => byP[x.pid] && byP[x.pid].skill === sk).map((x) => [x.pid, x.res, x.note || ""]), trainee: dd.trainee || "", ph: dd.stCounts || [] }) });
          out.push({ skill: sk, b, ccFail: e.cc });
        });
        API.LS.set(DK.res, list.slice(-300));
        const q = API.LS.get(DK.q, []); q.forEach((x) => { if (x.empId === dd.candidate.empId && x.status === "WAIT" && (!x.skill || sks.includes(x.skill)) && (!x.model || x.model === (dd.model || ""))) x.status = "DONE"; }); API.LS.set(DK.q, q);
        const lvAll = demoLevels(d)[dd.candidate.empId] || {}; out.forEach((o) => (o.combined = lvAll[o.skill] || null));
        return { ok: true, warnings: [], kind: "B", examId: baseId, skills: out, photos: [] };
      }
      const d = demoBank(), set = d.settings, cc = [], kind = dd.kind === "W" || dd.kind === "B" ? dd.kind : "";
      const byQ = {}; d.bank.forEach((q) => (byQ[q.qid] = q));
      const g = (list, part) => { let got = 0, max = 0; (list || []).forEach((x) => { const q = byQ[x.qid]; if (!q) return; max += q.pts; x.ok = x.pick === q.ans; if (x.ok) got += q.pts; else if (q.cc && String(set.CC_WRITTEN).toUpperCase() === "Y") cc.push(q.qid); }); return max ? Math.round(10 * got / max * (part === "A" ? set.A_MAX : set.C_MAX)) / 10 : null; };
      const a = kind === "B" ? null : g(dd.answersA, "A"), c = kind === "B" ? null : g(dd.answersC, "C");
      const byP = {}; d.practical.forEach((p) => (byP[p.pid] = p));
      let bg = 0, bm = 0; (kind === "W" ? [] : dd.practical || []).forEach((x) => { const p = byP[x.pid]; if (!p || x.res === "NA") return; bm += p.pts; if (x.res === "OK") bg += p.pts; else if (p.cc) cc.push(p.pid); });
      const b = bm ? Math.round(10 * bg / bm * set.B_MAX) / 10 : null;
      if (kind !== "W" && (dd.photos || []).length < (Number(set.PHOTO_MIN) || 0)) return { ok: false, error: "ต้องมีรูปหลักฐานอย่างน้อย " + set.PHOTO_MIN + " รูป" };
      const lv = levelOf({ a, b, c }, set, !!dd.taught, cc.length > 0);
      const now = new Date(job.createdAt || Date.now()), date = API.ymd(now);
      const examId = "EX" + (kind || "F") + date.replace(/-/g, "") + "-" + dd.candidate.empId + "-" + dd.skill + "-" + job.clientId.slice(0, 4).toUpperCase();
      const rec = { ts: now.toISOString(), date, time: API.hm(now), examId, kind, empId: dd.candidate.empId, name: dd.candidate.name, position: dd.candidate.position, skill: dd.skill, model: dd.model || "",
        a, b, c, total: lv.total, level: lv.level, ccFail: cc.join(", "), taught: !!dd.taught, assessorId: dd.empId, assessor: dd.name, photos: (kind === "W" ? [] : dd.photos || []).slice(0, 2), note: dd.note || "",
        detail: JSON.stringify({ a: (dd.answersA || []).map((x) => [x.qid, x.pick, x.ok ? 1 : 0]), c: (dd.answersC || []).map((x) => [x.qid, x.pick, x.ok ? 1 : 0]), b: (dd.practical || []).map((x) => [x.pid, x.res, x.note || ""]), trainee: dd.trainee || "" }) };
      const list = API.LS.get(DK.res, []); list.push(rec); API.LS.set(DK.res, list.slice(-200));
      if (kind !== "W") { const q = API.LS.get(DK.q, []); q.forEach((x) => { if (x.empId === rec.empId && x.skill === rec.skill && x.status === "WAIT") x.status = "DONE"; }); API.LS.set(DK.q, q); }
      return { ok: true, warnings: [], examId, scoreA: a, scoreB: b, scoreC: c, total: lv.total, level: lv.level, ccFail: cc, photos: [], kind, combined: (demoLevels(d)[rec.empId] || {})[rec.skill] || null };
    }
  };

  window.PIU_EXAM = {
    show(view) { (view === "skill" ? showMatrix() : showExam()).catch((e) => A().toast(e.message, "ng")); },
    reload() { X.sm = null; X.data = null; X.users = null; X.results = null; const v = A().S.view; if (v === "skill" || v === "exam") this.show(v); },
    shrink, thumb, printHtml, // also used by practice.js
    levelOf, positions: () => positionsOf(((X.data || X.sm) || {}).config)
  };
  document.addEventListener("DOMContentLoaded", () => {
    const r = $("#skmReload"); if (r) r.onclick = () => showMatrix(true);
    const s = $("#skmStart"); if (s) s.onclick = () => A().setView("exam");
  });
})();
