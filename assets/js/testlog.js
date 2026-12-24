/* PIU Line · ST.07 test results ("test" menu)
 * The tester PC writes one CSV per day. A small program on that PC (assets/st07-agent, installed from this page) sends new lines
 * to the sheet TestRuns by itself; a CSV can also be uploaded here by hand. Parsing is done by gas/Code.gs testParse_.
 * Numbers, charts and PDF: test-report.js.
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
  const RES = { PASS: ["ok", "ผ่าน"], FAIL: ["ng", "ไม่ผ่าน"], PART: ["warn", "ไม่ครบหัวข้อ"], AREA: ["warn", "หยุดกลางคัน"] };
  const P = { days: 7, from: "", to: "", q: "", po: "", res: "ALL", tab: "sum", model: "", trial: false, topic: "", data: null, max: PAGE, open: null };

  const R = () => window.PIU_TESTREP;
  const TREND = 60, KEEP = 80, CACHE = "piu.tsdet"; // runs in the trend; details kept on this device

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
      d.runs.forEach(R().mark);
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
    const q = [[1, "วันนี้"], [7, "7 วัน"], [30, "30 วัน"], [90, "90 วัน"]];
    $("#tsBody").innerHTML = `<div class="card ts-top"><div id="tsSeen" class="ts-seen"></div>
        <div class="row gap-s wrap">${can("testlog") ? `<label class="btn btn-ghost"><input type="file" accept=".csv,text/csv" multiple id="tsFile" hidden>⬆ อัปโหลด CSV</label>` : ""}${isAdmin() ? `<button type="button" class="btn btn-ghost" id="tsAgent">💻 ติดตั้งที่ PC เครื่องเทส</button>` : ""}</div></div>
      <div class="card">
        <div class="h-quick" id="tsQuick">${q.map(([n, t]) => `<button type="button" data-n="${n}">${t}</button>`).join("")}</div>
        <div class="prc-grid">
          <div><label class="lbl" for="tsFrom">ตั้งแต่วันที่</label><input type="date" class="input" id="tsFrom"></div>
          <div><label class="lbl" for="tsTo">ถึงวันที่</label><input type="date" class="input" id="tsTo"></div>
          <form id="tsForm"><label class="lbl" for="tsQ">PO No</label><div class="ts-find"><input class="input" id="tsQ" autocomplete="off" enterkeyhint="search" value="${esc(P.q)}"><button type="submit" class="btn btn-ghost">ค้นทุกวัน</button></div></form>
        </div></div>
      <div class="card ts-bar"><div class="seg" id="tsTabs"><button type="button" data-t="sum">สรุป</button><button type="button" data-t="list">รายการเทส</button><button type="button" data-t="trend">แนวโน้มค่า</button></div>
        <select class="input" id="tsModel" aria-label="รุ่น"></select><button type="button" class="btn btn-ghost" id="tsPdf">📄 รายงาน PDF</button><div id="tsTrial"></div></div>
      <div id="tsOut"></div>`;
    $$("#tsQuick button").forEach((b) => (b.onclick = () => { P.days = Number(b.dataset.n); P.po = P.q = ""; P.data = null; show(); }));
    const range = () => { const a = $("#tsFrom").value, b = $("#tsTo").value; if (!a || !b) return; P.days = 0; P.po = ""; P.from = a < b ? a : b; P.to = a < b ? b : a; P.data = null; draw(); load(); };
    $("#tsFrom").onchange = range; $("#tsTo").onchange = range;
    $("#tsQ").oninput = (e) => { P.q = e.target.value; if (P.po && !P.q.trim()) { P.po = ""; P.data = null; draw(); load(); } else draw(); };
    $("#tsForm").onsubmit = (e) => { e.preventDefault(); P.po = P.q.trim(); P.data = null; draw(); load(); };
    $$("#tsTabs button").forEach((b) => (b.onclick = () => { P.tab = b.dataset.t; if (P.auto) { P.model = ""; P.auto = false; } draw(); }));
    $("#tsModel").onchange = (e) => { P.model = e.target.value; P.auto = false; P.max = PAGE; draw(); };
    $("#tsPdf").onclick = report;
    if ($("#tsFile")) $("#tsFile").onchange = (e) => { const f = Array.from(e.target.files); e.target.value = ""; upload(f); };
    if ($("#tsAgent")) $("#tsAgent").onclick = agent;
    draw();
  }

  // ------------------------------------------------------------ results
  // trial programs (TEST-ABC, Standard ...) are left out until asked for; a PO search shows everything
  const inRange = () => { const q = P.q.trim().toLowerCase(); return P.data.runs.filter((r) => !q || r.po.toLowerCase().includes(q)); };
  const noTrial = () => !P.trial && !P.po;
  const pool = () => inRange().filter((r) => !noTrial() || !R().isTrial(r.model));
  const found = () => pool().filter((r) => !P.model || r.model === P.model);
  function draw() {
    const d = P.data;
    $$("#tsQuick button").forEach((b) => b.classList.toggle("on", !P.po && Number(b.dataset.n) === P.days));
    $("#tsFrom").value = P.from; $("#tsTo").value = P.to;
    drawSeen(); drawBar();
    if (!d || d.error) { $("#tsOut").innerHTML = !d ? `<div class="card"><div class="empty">กำลังโหลด…</div></div>` : `<div class="banner warn">${esc(d.error)}</div>`; return; }
    if (P.tab === "sum") drawSum(); else if (P.tab === "trend") drawTrend(); else drawList();
  }
  function drawBar() {
    const ready = P.data && !P.data.error, names = ready ? R().stats(pool()).models.map((x) => x.m) : [];
    if (ready && P.model && !names.includes(P.model)) P.model = "";
    if (P.tab === "trend" && !P.model && names.length) { P.model = names[0]; P.auto = true; } // values of two models cannot share a chart
    $$("#tsTabs button").forEach((b) => b.classList.toggle("active", b.dataset.t === P.tab));
    $("#tsModel").innerHTML = (P.tab === "trend" ? "" : `<option value="">ทุกรุ่น</option>`) + names.map((m) => `<option translate="no" value="${esc(m)}">${esc(m)}</option>`).join("");
    $("#tsModel").value = P.model; $("#tsModel").disabled = !names.length;
    $("#tsPdf").disabled = !ready || !found().length;
    const n = ready && !P.po ? inRange().filter((r) => R().isTrial(r.model)).length : 0;
    $("#tsTrial").innerHTML = n ? `<button type="button" class="ts-trial">${P.trial ? "นับรวมโปรแกรมทดลองอยู่" : "ซ่อนโปรแกรมทดลองอยู่"} ${n} <span>ครั้ง</span> <u>${P.trial ? "ซ่อน" : "แสดง"}</u></button>` : "";
    if (n) $("#tsTrial button").onclick = () => { P.trial = !P.trial; draw(); };
  }
  const heroHtml = (S) => `<div class="ts-hero"><div class="ts-ring">${R().ring(S.rate)}</div><div class="ts-hk" id="tsKpi">${R().kpis(S).map(([v, t, c], i) => `<div class="${c}${i ? "" : " big"}"><b data-n="${v}">${v}</b><span>${t}</span></div>`).join("")}</div>
      <div class="ts-hf">${R().findings(S).map(([k, v]) => `<div><small>${k}</small><p>${v}</p></div>`).join("")}</div></div>`;
  function countUp(el) { // numbers run up once when the summary opens
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const list = $$("b[data-n]", el), t0 = performance.now();
    const tick = (t) => { const k = Math.min(1, (t - t0) / 700), e = 1 - (1 - k) ** 3; list.forEach((b) => (b.textContent = Math.round(Number(b.dataset.n) * e))); if (k < 1 && el.isConnected) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  const topHtml = (top) => top.map(([k, c]) => `<div class="p-row"><span class="lbl2" translate="no" title="${esc(k)}">${esc(k)}</span><div class="p-track"><div class="p-fill" style="width:${((100 * c) / top[0][1]).toFixed(1)}%"></div></div><span class="n">${c}</span></div>`).join("") || `<div class="empty">ไม่มีข้อมูล</div>`;
  const width = (el) => { const c = getComputedStyle(el); return Math.max(240, Math.round(el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))); };

  function drawSum() {
    const S = R().stats(found());
    if (!S.n) { $("#tsOut").innerHTML = `<div class="card"><div class="empty">ไม่มีผลเทสในช่วงนี้</div></div>`; return; }
    $("#tsOut").innerHTML = `${heroHtml(S)}<p class="muted small ts-note">${R().NOTE}</p>
      <div class="card" id="tsDay"><div class="card-head"><h3>${S.unit === "day" ? "ผลเทสรายวัน" : "ผลเทสรายเดือน"}</h3></div>${R().legend}<div id="tsDaySvg"></div><p class="ts-read" id="tsDayRead"></p></div>
      <div class="ts-half"><div class="card"><div class="card-head"><h3>หัวข้อที่ไม่ผ่าน</h3></div><p class="muted small">คิดจากครั้งที่เทสหัวข้อนั้น</p>${R().topicBars(S) || `<div class="empty">ไม่มีข้อมูล</div>`}</div>
      <div class="card"><div class="card-head"><h3>จุดที่ไม่ผ่านบ่อย</h3></div><div id="tsTop">${topHtml(S.top)}</div></div></div>
      <div class="card"><div class="card-head"><h3>สรุปแยกรุ่น</h3></div><div class="table-wrap ts-models">${R().modelTable(S)}</div></div>`;
    countUp($("#tsKpi"));
    $("#tsDaySvg").innerHTML = R().dayChart(S, width($("#tsDay")));
    const read = (i) => { const d = S.days[i]; $$("#tsDaySvg .c-col").forEach((g, k) => g.classList.toggle("on", k === i));
      $("#tsDayRead").innerHTML = `<b>${S.unit === "day" ? R().day(d.d) : R().day(d.d + "-01", { month: "long", year: "numeric" })}</b> <span>ผ่าน</span> ${d.PASS} · <span>ไม่ผ่าน</span> ${d.FAIL} · <span>ไม่ครบ / หยุด</span> ${d.open} · <span>อัตราผ่าน</span> ${R().pc(d.rate)}`; };
    $$("#tsDaySvg .c-col").forEach((g, i) => { g.onclick = g.onmouseenter = () => read(i); });
    read(S.days.length - 1);
  }

  // ------------------------------------------------------------ measured values over the runs
  function kept() { if (!P.det) { try { P.det = JSON.parse(localStorage.getItem(CACHE) || "{}"); } catch (e) { P.det = {}; } } return P.det; }
  function keep() {
    const ids = Object.keys(P.det).sort().slice(-KEEP), o = {}; ids.forEach((k) => (o[k] = P.det[k]));
    try { localStorage.setItem(CACHE, JSON.stringify(o)); } catch (e) { try { localStorage.removeItem(CACHE); } catch (x) { /* private mode */ } }
  }
  const sig = (r) => [r.steps, r.fail, r.result, r.plug].join("/"); // a run can be read again after a fix of the log reader
  async function drawTrend() {
    const runs = found().slice(0, TREND).reverse(), out = $("#tsOut"), seq = (P.tseq = (P.tseq || 0) + 1), have = kept();
    if (!runs.length) { out.innerHTML = `<div class="card"><div class="empty">ไม่มีผลเทสในช่วงนี้</div></div>`; return; }
    const need = runs.filter((r) => !have[r.id] || have[r.id].s !== sig(r)); let done = 0, bad = null;
    if (need.length) {
      out.innerHTML = `<div class="card ts-load"><p>กำลังโหลดค่าที่วัดได้ <b class="mono"></b></p><div class="p-track"><div class="p-fill"></div></div></div>`;
      const step = () => { if (seq === P.tseq && $("#tsOut .ts-load")) { $("#tsOut .ts-load b").textContent = `${done}/${need.length}`; $("#tsOut .ts-load .p-fill").style.width = (100 * done) / need.length + "%"; } };
      step();
      const queue = need.slice(), work = async () => { while (queue.length && !bad && seq === P.tseq) { const r = queue.shift(); try { have[r.id] = { s: sig(r), d: (await A().API.testRun(r.id)).detail }; done++; step(); } catch (e) { bad = e; } } };
      await Promise.all([1, 2, 3, 4].map(work));
      keep();
      if (seq !== P.tseq || P.tab !== "trend" || !out.isConnected) return;
      if (bad) { out.innerHTML = `<div class="banner warn">${esc(msg(bad))}</div>`; return; }
    }
    const all = R().points(runs.map((run) => ({ run, det: have[run.id].d }))), plugs = new Set(all.map((c) => c.plug)).size > 1;
    const key = (c) => (plugs ? c.plug + " · " : "") + c.topic.replace(/ Test$/i, ""), topics = [...new Set(all.map(key))];
    if (!topics.length) { out.innerHTML = `<div class="card"><div class="empty">ไม่มีค่าที่วัดได้ในช่วงนี้</div></div>`; return; }
    if (!topics.includes(P.topic)) P.topic = topics[0];
    const watch = all.filter((c) => c.near || c.last.clash || c.last.res !== "PASS").sort((a, b) => b.last.clash - a.last.clash), list = all.filter((c) => key(c) === P.topic);
    const state = (c) => (c.last.clash ? `<span class="chip warn">⚠ ผลขัดกับเกณฑ์</span>` : c.last.res === "FAIL" ? `<span class="chip ng">ไม่ผ่าน</span>` : c.last.res !== "PASS" ? `<span class="chip warn">${c.last.res === "AREA" ? "หยุดกลางคัน" : esc(c.last.res)}</span>` : c.near ? `<span class="chip warn">ใกล้เกณฑ์</span>` : `<span class="chip ok">ผ่าน</span>`);
    const val = (p) => (p.over ? "เกินช่วงวัด" : `<span translate="no">${R().short(p.v)}</span>`);
    out.innerHTML = `<div class="card"><div class="card-head"><h3>จุดที่ต้องดู</h3><small class="muted"><span>จากการเทสล่าสุด</span> ${runs.length} <span>ครั้ง</span></small></div>
        ${watch.length ? `<p class="muted small">ค่าล่าสุดไม่ผ่าน หรือผ่านแต่ใกล้เกณฑ์</p>${watch.some((c) => c.last.clash) ? `<div class="banner warn">⚠ ผลขัดกับเกณฑ์: ค่าที่วัดได้กับผลที่เครื่องเขียนไม่ตรงกัน ควรตรวจการตั้งค่าเครื่องเทส</div>` : ""}<div class="ts-watch">${watch.map((c, i) => `<button type="button" ${i > 5 ? "hidden" : ""} data-k="${esc(key(c))}"><span translate="no"><b>${esc(key(c))} ${esc(c.channel)}</b><small>${esc(c.last.text)} · ${esc(c.last.lim)}</small></span>${state(c)}</button>`).join("")}</div>${watch.length > 6 ? `<button type="button" class="btn btn-ghost ts-more" id="tsWatchAll">แสดงเพิ่ม (${watch.length - 6})</button>` : ""}` : `<div class="ts-good">✓ <span>ค่าล่าสุดของทุกจุดผ่าน และห่างจากเกณฑ์</span></div>`}</div>
      <div class="card"><div class="h-quick" id="tsTopics" translate="no">${topics.map((t) => `<button type="button" data-k="${esc(t)}" class="${t === P.topic ? "on" : ""}">${esc(t)}</button>`).join("")}</div>
        <div class="c-leg"><span><i class="c-PASS rd"></i>ผ่าน</span><span><i class="c-FAIL dm"></i>ไม่ผ่าน</span><span><i class="ln"></i>เกณฑ์ที่ตั้งในครั้งนั้น</span><span>▲ เกินช่วงวัด</span></div>
        <p class="muted small">แถว = จุดวัด · ช่อง = การเทส 1 ครั้ง ใหม่สุดอยู่ขวา กดช่องเพื่อดูผล</p><div id="tsHeat"></div>
        <div class="ts-multi">${list.map((c, i) => { const v = c.pts.filter((p) => !p.over).map((p) => p.v), lims = [...new Set(c.pts.map((p) => p.lim))];
          return `<div class="ts-tr" data-i="${i}"><div class="ts-trh"><b translate="no">${esc(c.channel)}</b>${state(c)}</div><p class="ts-now"><b>${val(c.last)}</b> <small translate="no">${c.last.over ? "" : esc(c.u)}</small> <small>เกณฑ์ <span translate="no">${esc(c.last.lim)}</span></small></p><div class="ts-svg"></div>
            <p class="ts-read"></p>${v.length ? `<small class="muted">ต่ำสุด ${R().short(Math.min(...v))} · สูงสุด ${R().short(Math.max(...v))}</small>` : ""}${lims.length > 1 ? `<small class="muted ts-lims">เกณฑ์เปลี่ยน: <span translate="no">${esc(lims.join(" → "))}</span></small>` : ""}</div>`; }).join("")}</div></div>`;
    $$("#tsTopics button, .ts-watch button").forEach((b) => (b.onclick = () => { P.topic = b.dataset.k; drawTrend(); if (b.closest(".ts-watch")) setTimeout(() => $("#tsTopics") && $("#tsTopics").scrollIntoView({ block: "center", behavior: "smooth" }), 50); }));
    if ($("#tsWatchAll")) $("#tsWatchAll").onclick = (e) => { $$(".ts-watch button").forEach((b) => (b.hidden = false)); e.target.hidden = true; };
    const hw = $("#tsHeat").clientWidth, col = runs.filter((r) => list.some((c) => c.pts.some((p) => p.run === r))).slice(hw < 600 ? -24 : -TREND);
    $("#tsHeat").innerHTML = R().heat(list, col, hw);
    $("#tsHeat").onclick = (e) => { const i = e.target.dataset.r; if (i != null) detail(col[i]); };
    $$(".ts-tr").forEach((el) => {
      const c = list[el.dataset.i], box = $(".ts-svg", el);
      box.innerHTML = R().trendChart(c, Math.max(220, box.clientWidth));
      const read = (i) => { const p = c.pts[i]; $$(".c-pt", el).forEach((g, k) => g.classList.toggle("on", k === i));
        $(".ts-read", el).innerHTML = `<button type="button" title="ดูผลเทสครั้งนี้">${R().day(p.run.date, { day: "numeric", month: "short" })} ${esc(p.run.time)} · <b translate="no">${esc(p.text)}</b> · <span translate="no">${esc(p.res)}</span> <u>ดูผล</u></button>`; $(".ts-read button", el).onclick = () => detail(p.run); };
      $$(".c-pt", el).forEach((g, i) => { g.onclick = g.onmouseenter = () => read(i); });
      read(c.pts.length - 1);
    });
  }
  function report() {
    const runs = found(), hidden = noTrial() ? inRange().length - pool().length : 0;
    const dates = runs.map((r) => r.date).sort();
    window.PIU_EXAM.printHtml(R().rangeHtml(runs, { from: P.from || dates[0], to: P.to || dates[dates.length - 1], po: P.po, model: P.model, hidden, user: A().S.user ? A().S.user.name : "" }),
      `PIU_ST07_${(P.po || P.from + "_" + P.to).replace(/[^\w.-]+/g, "_")}`);
  }

  function drawList() {
    $("#tsOut").innerHTML = `<div class="card"><div class="card-head"><h3>รายการเทส</h3><button type="button" class="btn btn-ghost" id="tsCsv">⬇ CSV</button></div>
        <div class="h-quick" id="tsRes">${[["ALL", "ทั้งหมด"], ["PASS", RES.PASS[1]], ["FAIL", RES.FAIL[1]], ["PART", RES.PART[1]], ["AREA", RES.AREA[1]]].map(([k, t]) => `<button type="button" data-r="${k}">${t}</button>`).join("")}</div><div id="tsList"></div></div>`;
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
    const list = found().filter((r) => P.res === "ALL" || r.result === P.res);
    $$("#tsRes button").forEach((b) => b.classList.toggle("on", b.dataset.r === P.res));
    $("#tsCsv").disabled = !list.length;
    $("#tsList").innerHTML = list.slice(0, P.max).map((r) => `<button type="button" class="ts-run ${RES[r.result] ? RES[r.result][0] : ""}" data-id="${esc(r.id)}">
        <span class="ts-when mono"><b>${esc(r.time)}</b><small>${esc(r.date)}</small></span>
        <span class="ts-main"><b translate="no">${esc(r.model)}</b><small translate="no">PO ${esc(r.po || "–")}${r.ref ? " · Ref " + esc(r.ref) : ""}</small>${r.fails ? `<small class="ts-bad" translate="no">${esc(r.fails)}</small>` : ""}${r.missing ? `<small class="ts-miss">หัวข้อที่ไม่ครบ: <span translate="no">${esc(r.missing)}</span></small>` : ""}</span>
        <span class="ts-side">${chip(r.result)}<small>ครั้งที่ ${r.n}</small></span></button>`).join("") || `<div class="empty">ไม่มีผลเทสในช่วงนี้</div>`;
    if (list.length > P.max) $("#tsList").insertAdjacentHTML("beforeend", `<button type="button" class="btn btn-ghost ts-more" id="tsMore">แสดงเพิ่ม (${list.length - P.max})</button>`);
    if ($("#tsMore")) $("#tsMore").onclick = () => { P.max += PAGE; drawRuns(); };
    $$("#tsList .ts-run").forEach((b) => (b.onclick = () => detail(P.data.runs.find((r) => r.id === b.dataset.id))));
  }

  // ------------------------------------------------------------ one run
  const group = (v) => (/^\d{5,}$/.test(v) ? v.replace(/\B(?=(\d{3})+$)/g, ",") : v);
  function tables(det) {
    // a step = [topic, channel, limit, value, result, plug]; a run can test two plugs. PENDING / AREA = no pass and no fail
    const name = (x) => (x[5] ? x[5] + " · " : "") + x[0], topics = [...new Set(det.map(name))];
    return topics.map((t) => { const rows = det.filter((x) => name(x) === t), ok = rows.filter((x) => x[4] === "PASS").length, bad = rows.some((x) => x[4] === "FAIL");
      return `<h4 class="ts-h"><span translate="no">${esc(t)}</span> <span class="chip ${bad ? "ng" : ok < rows.length ? "warn" : "ok"}" translate="no">${ok}/${rows.length}</span></h4>
      <table class="ts-tbl"><thead><tr><th>จุดวัด</th><th>เกณฑ์</th><th>ค่าที่วัดได้</th><th>ผล</th></tr></thead><tbody translate="no">${rows.map((x) => `<tr class="${x[4] === "PASS" ? "" : x[4] === "FAIL" ? "bad" : "open"}"><td>${esc(x[1])}</td><td>${esc(x[2])}</td><td>${esc(group(x[3]))}</td><td>${esc(x[4])}${R().clash(x) ? " ⚠" : ""}</td></tr>`).join("")}</tbody></table>`; }).join("");
  }
  async function detail(r) {
    const body = $("#tsDlgBody"), pdf = $("#tsDlgPdf");
    const head = `<div class="dy-res ${r.result === "FAIL" ? "ng" : r.result === "PASS" ? "ok" : "part"}"><span class="dy-big">${r.result === "PASS" ? "✓" : r.result === "FAIL" ? "✕" : "!"}</span><div><b>${RES[r.result] ? RES[r.result][1] : esc(r.result)}</b>
      <div class="small"><span translate="no"><b>${esc(r.model)}</b> · PO ${esc(r.po)}${r.ref ? " · Ref " + esc(r.ref) : ""}</span></div><div class="mono small">${esc(r.date)} ${esc(r.time)} · <span>ครั้งที่ ${r.n}</span></div></div></div>
      ${r.area ? `<div class="banner warn">เครื่องเขียนผลว่า AREA อาจมีคนเข้าพื้นที่ระหว่างเทส ควรเทสใหม่</div>` : ""}${r.missing ? `<div class="banner warn">หัวข้อที่ไม่ครบ: <span translate="no">${esc(r.missing)}</span></div>` : ""}`;
    P.open = r.id; pdf.disabled = true; body.innerHTML = head + `<div class="empty">กำลังโหลด…</div>`;
    if (!$("#tsDlg").open) $("#tsDlg").showModal();
    try {
      const d = r.det || (r.det = await A().API.testRun(r.id));
      if (P.open !== r.id) return;
      body.innerHTML = head + (d.detail.some(R().clash) ? `<div class="banner warn">⚠ ผลขัดกับเกณฑ์ ${d.detail.filter(R().clash).length} จุด: ค่าที่วัดได้กับผลที่เครื่องเขียนไม่ตรงกัน ควรตรวจการตั้งค่าเครื่องเทส</div>` : "") + tables(d.detail) + `<p class="muted small">ไฟล์ <span class="mono" translate="no">${esc(d.file)}</span></p>`;
      pdf.disabled = false; pdf.onclick = () => window.PIU_EXAM.printHtml(R().runHtml(r, d), `PIU_ST07_${r.id}`.replace(/[^\w.-]+/g, "_"));
    } catch (e) { if (P.open === r.id) body.innerHTML = head + `<div class="banner warn">${esc(msg(e))}</div>`; }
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
