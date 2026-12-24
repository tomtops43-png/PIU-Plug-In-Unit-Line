/* PIU Line · ST.07 test results ("test" menu)
 * The tester PC writes one CSV per day. A small program on that PC (assets/st07-agent, installed from this page) sends new lines
 * to the sheet TestRuns by itself; a CSV can also be uploaded here by hand. Parsing is done by gas/Code.gs testParse_.
 */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.PIU_APP;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const OLD_GS = "Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ แล้วกด New version";
  const AGENT = ["SETUP.cmd", "UNINSTALL.cmd", "install.ps1", "agent.ps1", "run.vbs", "README.txt"];
  const PAGE = 60, CHUNK = 2000, LATE_MIN = 25; // the agent reports at least every 10 minutes
  const RES = { PASS: ["ok", "ผ่าน"], FAIL: ["ng", "ไม่ผ่าน"], PART: ["warn", "ไม่ครบหัวข้อ"] };
  const P = { days: 7, from: "", to: "", q: "", po: "", res: "ALL", data: null, max: PAGE, open: null };

  const msg = (e) => (/Unknown (action|kind)/.test(e.message) ? OLD_GS : e.message);
  const can = (k) => !!A().S.user && A().API.can(A().S.user, k);
  const isAdmin = () => !!A().S.user && A().API.normRole(A().S.user.role) === "ADMIN";
  const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return A().API.ymd(d); };
  const chip = (r) => `<span class="chip ${RES[r] ? RES[r][0] : ""}">${RES[r] ? RES[r][1] : esc(r)}</span>`;

  // ------------------------------------------------------------ load + frame
  async function show() {
    if (P.days) { P.from = dayAgo(P.days - 1); P.to = dayAgo(0); }
    frame();
    await load();
  }
  async function load() {
    const { API, toast } = A(), seq = (P.seq = (P.seq || 0) + 1);
    try {
      const d = await API.testRuns(P.from, P.to, P.po);
      if (seq !== P.seq) return; // a newer request is on its way
      P.data = d;
      if (d.fromCache) toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
    } catch (e) {
      if (seq !== P.seq) return;
      P.data = { runs: [], error: msg(e) };
    }
    P.max = PAGE;
    draw();
  }
  function frame() {
    const q = [[1, "วันนี้"], [7, "7 วัน"], [30, "30 วัน"]];
    $("#tsBody").innerHTML = `<div class="card ts-top"><div id="tsSeen" class="ts-seen"></div>
        <div class="row gap-s wrap">${can("testlog") ? `<label class="btn btn-ghost"><input type="file" accept=".csv,text/csv" multiple id="tsFile" hidden>⬆ อัปโหลด CSV</label>` : ""}${isAdmin() ? `<button type="button" class="btn btn-ghost" id="tsAgent">💻 ติดตั้งที่ PC เครื่องเทส</button>` : ""}</div></div>
      <div class="card">
        <div class="h-quick" id="tsQuick">${q.map(([n, t]) => `<button type="button" data-n="${n}">${t}</button>`).join("")}</div>
        <div class="prc-grid">
          <div><label class="lbl" for="tsFrom">ตั้งแต่วันที่</label><input type="date" class="input" id="tsFrom"></div>
          <div><label class="lbl" for="tsTo">ถึงวันที่</label><input type="date" class="input" id="tsTo"></div>
          <form id="tsForm"><label class="lbl" for="tsQ">PO No</label><div class="ts-find"><input class="input" id="tsQ" autocomplete="off" enterkeyhint="search" value="${esc(P.q)}"><button type="submit" class="btn btn-ghost">ค้นทุกวัน</button></div></form>
        </div></div>
      <div id="tsOut"></div>`;
    $$("#tsQuick button").forEach((b) => (b.onclick = () => { P.days = Number(b.dataset.n); P.po = P.q = ""; P.data = null; show(); }));
    const range = () => { const a = $("#tsFrom").value, b = $("#tsTo").value; if (!a || !b) return; P.days = 0; P.po = ""; P.from = a < b ? a : b; P.to = a < b ? b : a; P.data = null; draw(); load(); };
    $("#tsFrom").onchange = range; $("#tsTo").onchange = range;
    $("#tsQ").oninput = (e) => { P.q = e.target.value; if (P.po && !P.q.trim()) { P.po = ""; P.data = null; draw(); load(); } else drawRuns(); };
    $("#tsForm").onsubmit = (e) => { e.preventDefault(); P.po = P.q.trim(); P.data = null; draw(); load(); };
    if ($("#tsFile")) $("#tsFile").onchange = (e) => { const f = Array.from(e.target.files); e.target.value = ""; upload(f); };
    if ($("#tsAgent")) $("#tsAgent").onclick = agent;
    draw();
  }

  // ------------------------------------------------------------ results
  const found = () => { const q = P.q.trim().toLowerCase(); return P.data.runs.filter((r) => !q || r.po.toLowerCase().includes(q)); };
  function draw() {
    const d = P.data;
    $$("#tsQuick button").forEach((b) => b.classList.toggle("on", !P.po && Number(b.dataset.n) === P.days));
    $("#tsFrom").value = P.from; $("#tsTo").value = P.to;
    drawSeen();
    $("#tsOut").innerHTML = !d ? `<div class="card"><div class="empty">กำลังโหลด…</div></div>` : d.error ? `<div class="banner warn">${esc(d.error)}</div>` : `<div id="tsKpi" class="skm-kpis prc-kpis ts-kpis"></div>
      <div class="ts-cols"><div class="card"><div class="card-head"><h3>รายการเทส</h3><button type="button" class="btn btn-ghost" id="tsCsv">⬇ CSV</button></div>
        <div class="h-quick" id="tsRes">${[["ALL", "ทั้งหมด"], ["PASS", RES.PASS[1]], ["FAIL", RES.FAIL[1]], ["PART", "ไม่ครบหัวข้อ"]].map(([k, t]) => `<button type="button" data-r="${k}">${t}</button>`).join("")}</div><div id="tsList"></div></div>
      <div class="card"><div class="card-head"><h3>จุดที่ไม่ผ่านบ่อย</h3></div><div id="tsTop"></div></div></div>`;
    if (!d || d.error) return;
    $$("#tsRes button").forEach((b) => (b.onclick = () => { P.res = b.dataset.r; P.max = PAGE; drawRuns(); }));
    $("#tsCsv").onclick = csv;
    drawRuns();
  }
  function drawSeen() {
    const s = P.data && P.data.seen, el = $("#tsSeen");
    if (!P.data || P.data.error) { el.innerHTML = ""; return; }
    if (!s) { el.innerHTML = `<i class="off"></i><div><b>PC เครื่องเทสยังไม่ได้เชื่อมต่อ</b><small>ระหว่างนี้อัปโหลดไฟล์ CSV ได้</small></div>`; return; }
    const late = (new Date(P.data.now) - new Date(s.at)) / 60000 > LATE_MIN;
    el.innerHTML = `<i class="${late ? "off" : "on"}"></i><div><b>${late ? "PC เครื่องเทสไม่ได้ส่งข้อมูล" : "PC เครื่องเทสเชื่อมต่ออยู่"}</b><small>ติดต่อล่าสุด <span class="mono">${esc(s.at.replace("T", " ").slice(0, 16))}</span>${s.newest ? ` · ไฟล์ล่าสุดใน PC <span class="mono" translate="no">${esc(s.newest)}</span>` : ""}</small>${s.error ? `<small class="ts-err" translate="no">${esc(s.error)}</small>` : ""}</div>`;
  }
  function drawRuns() {
    if (!P.data || P.data.error || !$("#tsList")) return;
    const all = found(), n = (r) => all.filter((x) => x.result === r).length, list = all.filter((r) => P.res === "ALL" || r.result === P.res), pass = n("PASS");
    $$("#tsRes button").forEach((b) => b.classList.toggle("on", b.dataset.r === P.res));
    $("#tsKpi").innerHTML = [[all.length, "ครั้งที่เทส", ""], [pass, "ผ่าน", "ok"], [n("FAIL"), "ไม่ผ่าน", "ng"], [n("PART"), "ไม่ครบหัวข้อ", "warn"], [all.length ? Math.round((100 * pass) / all.length) + "%" : "–", "อัตราผ่าน", ""]]
      .map(([v, t, c]) => `<div class="skm-kpi ${c}"><b>${v}</b><span>${t}</span></div>`).join("");
    $("#tsCsv").disabled = !list.length;
    $("#tsList").innerHTML = list.slice(0, P.max).map((r) => `<button type="button" class="ts-run ${RES[r.result] ? RES[r.result][0] : ""}" data-id="${esc(r.id)}">
        <span class="ts-when mono"><b>${esc(r.time)}</b><small>${esc(r.date)}</small></span>
        <span class="ts-main"><b translate="no">${esc(r.model)}</b><small translate="no">PO ${esc(r.po || "–")}${r.ref ? " · Ref " + esc(r.ref) : ""}</small>${r.fails ? `<small class="ts-bad" translate="no">${esc(r.fails)}</small>` : ""}${r.missing ? `<small class="ts-miss">หัวข้อที่ไม่ครบ: <span translate="no">${esc(r.missing)}</span></small>` : ""}</span>
        <span class="ts-side">${r.result === "PART" ? `<span class="chip warn">ไม่ครบหัวข้อ</span>` : chip(r.result)}<small>ครั้งที่ ${r.n}</small></span></button>`).join("") || `<div class="empty">ไม่มีผลเทสในช่วงนี้</div>`;
    if (list.length > P.max) $("#tsList").insertAdjacentHTML("beforeend", `<button type="button" class="btn btn-ghost ts-more" id="tsMore">แสดงเพิ่ม (${list.length - P.max})</button>`);
    if ($("#tsMore")) $("#tsMore").onclick = () => { P.max += PAGE; drawRuns(); };
    $$("#tsList .ts-run").forEach((b) => (b.onclick = () => detail(P.data.runs.find((r) => r.id === b.dataset.id))));
    const top = {};
    all.forEach((r) => r.fails.split(", ").filter(Boolean).forEach((f) => (top[f] = (top[f] || 0) + 1)));
    const rows = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 10);
    $("#tsTop").innerHTML = rows.map(([k, c]) => `<div class="p-row"><span class="lbl2" translate="no" title="${esc(k)}">${esc(k)}</span><div class="p-track"><div class="p-fill" style="width:${((100 * c) / rows[0][1]).toFixed(1)}%"></div></div><span class="n">${c}</span></div>`).join("") || `<div class="empty">ไม่มีข้อมูล</div>`;
  }

  // ------------------------------------------------------------ one run
  const group = (v) => (/^\d{5,}$/.test(v) ? v.replace(/\B(?=(\d{3})+$)/g, ",") : v);
  function tables(det) {
    // a step = [topic, channel, limit, value, result, plug]; a run can test two plugs. PENDING / AREA = no pass and no fail
    const name = (x) => (x[5] ? x[5] + " · " : "") + x[0], topics = [...new Set(det.map(name))];
    return topics.map((t) => { const rows = det.filter((x) => name(x) === t), ok = rows.filter((x) => x[4] === "PASS").length, bad = rows.some((x) => x[4] === "FAIL");
      return `<h4 class="ts-h"><span translate="no">${esc(t)}</span> <span class="chip ${bad ? "ng" : ok < rows.length ? "warn" : "ok"}" translate="no">${ok}/${rows.length}</span></h4>
      <table class="ts-tbl"><thead><tr><th>จุดวัด</th><th>เกณฑ์</th><th>ค่าที่วัดได้</th><th>ผล</th></tr></thead><tbody translate="no">${rows.map((x) => `<tr class="${x[4] === "PASS" ? "" : x[4] === "FAIL" ? "bad" : "open"}"><td>${esc(x[1])}</td><td>${esc(x[2])}</td><td>${esc(group(x[3]))}</td><td>${esc(x[4])}</td></tr>`).join("")}</tbody></table>`; }).join("");
  }
  async function detail(r) {
    const body = $("#tsDlgBody"), pdf = $("#tsDlgPdf");
    const head = `<div class="dy-res ${r.result === "FAIL" ? "ng" : r.result === "PASS" ? "ok" : "part"}"><span class="dy-big">${r.result === "PASS" ? "✓" : r.result === "FAIL" ? "✕" : "!"}</span><div><b>${RES[r.result] ? RES[r.result][1] : esc(r.result)}</b>
      <div class="small"><span translate="no"><b>${esc(r.model)}</b> · PO ${esc(r.po)}${r.ref ? " · Ref " + esc(r.ref) : ""}</span></div><div class="mono small">${esc(r.date)} ${esc(r.time)} · <span>ครั้งที่ ${r.n}</span></div></div></div>
      ${r.missing ? `<div class="banner warn">หัวข้อที่ไม่ครบ: <span translate="no">${esc(r.missing)}</span></div>` : ""}`;
    P.open = r.id; pdf.disabled = true; body.innerHTML = head + `<div class="empty">กำลังโหลด…</div>`;
    if (!$("#tsDlg").open) $("#tsDlg").showModal();
    try {
      const d = r.det || (r.det = await A().API.testRun(r.id));
      if (P.open !== r.id) return;
      body.innerHTML = head + tables(d.detail) + `<p class="muted small">ไฟล์ <span class="mono" translate="no">${esc(d.file)}</span></p>`;
      pdf.disabled = false; pdf.onclick = () => print(r, d);
    } catch (e) { if (P.open === r.id) body.innerHTML = head + `<div class="banner warn">${esc(msg(e))}</div>`; }
  }
  function print(r, d) {
    window.PIU_EXAM.printHtml(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>PIU ST.07 Test</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>@page{size:A4;margin:11mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font:10.5px/1.3 "IBM Plex Sans Thai",sans-serif;color:#0c1830;margin:0}
.top{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #2563eb;padding-bottom:6px;margin-bottom:8px}h1{font-size:17px;margin:0}.r{font-size:16px;font-weight:700;padding:4px 14px;border-radius:8px;color:#fff;background:#b45309}.r.PASS{background:#15803d}.r.FAIL{background:#dc2626}
table{font:inherit;width:100%;border-collapse:collapse}td,th{border:1px solid #c8d3e3;padding:2.5px 6px;text-align:left}th{background:#eef3fa}.i th{width:18%}h4{margin:8px 0 3px;font-size:11.5px;break-after:avoid}h4 .chip{color:#5a6a86;font-weight:400}tr{break-inside:avoid}.open td{color:#b45309}.bad td{background:#fde8ec;color:#b91c1c;font-weight:700}
.ts-tbl{table-layout:fixed}</style></head><body>
<div class="top"><h1>ผลเทสไฟฟ้า ST.07 · Electrical Test Report</h1><span class="r ${esc(r.result)}">${RES[r.result] ? RES[r.result][1] : esc(r.result)}</span></div>
<table class="i"><tr><th>PO No</th><td translate="no"><b>${esc(r.po)}</b></td><th>วันที่ / เวลา</th><td>${esc(r.date)} ${esc(r.time)}</td></tr>
<tr><th>รุ่น</th><td translate="no">${esc(r.model)}${r.ref ? "<br>Ref " + esc(r.ref) : ""}</td><th>ครั้งที่ (ของวัน)</th><td>${r.n}</td></tr>${r.missing ? `<tr><th>หัวข้อที่ไม่ครบ</th><td colspan="3" translate="no">${esc(r.missing)}</td></tr>` : ""}</table>
${tables(d.detail)}<p>ไฟล์ <span translate="no">${esc(d.file)}</span></p></body></html>`, `PIU_ST07_${r.id}`.replace(/[^\w.-]+/g, "_"));
  }
  function save(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  function csv() {
    // a leading = + - @ would run as a formula in Excel
    const cell = (v) => { let s = String(v == null ? "" : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [["Date", "Time", "PO", "Ref", "Model", "Plug", "TestNo", "Result", "Steps", "Fail", "FailItems", "MissingTopics", "RunId"]];
    found().filter((r) => P.res === "ALL" || r.result === P.res).forEach((r) => rows.push([r.date, r.time, r.po, r.ref, r.model, r.plug, r.n, r.result, r.steps, r.fail, r.fails, r.missing, r.id]));
    save(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }), P.po ? `PIU_ST07_${P.po.replace(/[^\w.-]+/g, "_")}.csv` : `PIU_ST07_${P.from}_${P.to}.csv`);
  }

  // ------------------------------------------------------------ upload by hand
  // pieces that never cut a run in two: all lines of a run have the same time in the first column
  function pieces(lines) {
    const out = []; let at = 0, cut = 0;
    let last = "";
    lines.forEach((l, i) => { const t = l.split(",")[0]; if (t.trim() && t !== last) { last = t; if (i - at >= CHUNK) { out.push([at, cut > at ? cut : i]); at = cut > at ? cut : i; } cut = i; } });
    if (at < lines.length) out.push([at, lines.length]);
    return out;
  }
  async function upload(files) {
    const { API, S, toast } = A(); let added = 0, runs = 0, updated = 0, queued = false;
    toast("กำลังส่งไฟล์…");
    for (const f of files) {
      try {
        const lines = (await f.text()).split(/\r?\n/);
        for (const [a, b] of pieces(lines)) {
          const r = await API.submit("testlog", { empId: S.user.empId, name: S.user.name, file: f.name, start: a + 1, lines: lines.slice(a, b) });
          if (r.queued) queued = true; else { added += r.added; runs += r.runs; updated += r.updated; }
        }
      } catch (e) { toast(`${f.name}: ${msg(e)}`, "ng"); return load(); }
    }
    if (queued) toast("ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้", "warn");
    else toast(added || updated ? `เพิ่มผลเทส ${added + updated} ครั้ง` : `มีผลเทสในไฟล์นี้ครบแล้ว ${runs} ครั้ง`, "ok");
    load();
  }

  // ------------------------------------------------------------ installer for the tester PC (ADMIN): one ZIP with the key of this line inside
  async function agent() {
    const { API, toast } = A();
    const v = await window.PIU_DLG.ask({ title: "ติดตั้งที่ PC เครื่องเทส", ok: "ดาวน์โหลดตัวติดตั้ง",
      msg: "ทำที่ PC เครื่องเทส ครั้งเดียว: 1. ดาวน์โหลดไฟล์ ZIP  2. คลิกขวาที่ไฟล์ เลือก Extract All  3. ดับเบิลคลิก SETUP  จากนั้นผลเทสจะส่งเข้าเว็บเองทุก 1 นาที · ไฟล์นี้มีรหัสของไลน์อยู่ข้างใน อย่าส่งต่อให้คนอื่น" });
    if (v == null) return;
    try {
      const { key } = await API.testerKey();
      const files = await Promise.all(AGENT.map(async (n) => { const r = await fetch("assets/st07-agent/" + n); if (!r.ok) throw new Error("HTTP " + r.status); return [n, new Uint8Array(await r.arrayBuffer())]; }));
      // SETUP is the only file at the top: Windows hides extensions, so anything else there gets double-clicked by mistake
      files.push(["config.json", new TextEncoder().encode(JSON.stringify({ url: API.apiUrl(), key, folder: "" }, null, 2))]);
      save(zip(files.map(([n, d]) => ["PIU_ST07/" + (n === "SETUP.cmd" ? "" : "files/") + n, d])), "PIU_ST07_Setup.zip");
    } catch (e) { toast(msg(e), "ng"); }
  }
  // plain ZIP without compression
  function zip(files) {
    const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = (d) => { let c = 0xffffffff; for (const b of d) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const num = (list) => { const out = []; list.forEach(([v, size]) => { for (let i = 0; i < size; i++) out.push((v >>> (8 * i)) & 255); }); return new Uint8Array(out); };
    const t = new Date(), dt = [[(t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1), 2], [((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate(), 2]];
    const parts = [], dir = []; let at = 0, dirLen = 0;
    files.forEach(([name, d]) => {
      const n = new TextEncoder().encode(name), meta = [[20, 2], [0x800, 2], [0, 2], ...dt, [crc(d), 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]];
      const h = num([[0x04034b50, 4], ...meta]), c = num([[0x02014b50, 4], [20, 2], ...meta, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]);
      parts.push(h, n, d); dir.push(c, n); at += h.length + n.length + d.length; dirLen += c.length + n.length;
    });
    return new Blob([...parts, ...dir, num([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [dirLen, 4], [at, 4], [0, 2]])], { type: "application/zip" });
  }

  window.PIU_TEST = { show: () => show().catch((e) => A().toast(e.message, "ng")) };
  document.addEventListener("DOMContentLoaded", () => { $("#tsDlgClose").onclick = () => $("#tsDlg").close(); });
})();
