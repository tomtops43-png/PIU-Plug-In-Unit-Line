/* PIU Line · Daily Check ("daily" menu): the paper daily check sheet as a tap-to-tick page.
 * One check per shift for the whole line. Items = Master rows of Type DAILY. Answers: ปกติ / ผิดปกติ (needs a remark) /
 * เปลี่ยนแล้ว (part replaced, saved as OK with the remark "เปลี่ยนแล้ว", like the paper form). A second person confirms.
 * Sheets DailyCheck, DailyConfirm, DailyImage (gas/Code.gs saveDaily_, dailyMonth_).
 * The unfinished form is kept on this device, because opening the camera can make a phone reload the page.
 */
(function () {
  "use strict";
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const A = () => window.PIU_APP, E = () => window.PIU_EXAM;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DRAFT = "piu.dailyDraft", CHANGED = "เปลี่ยนแล้ว";
  const OLD_GS = "Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่ แล้วกด New version";
  // data = the shown month; cur = the month that holds today's check; redo = the finished check is being done again
  const P = { tab: "check", shift: null, month: "", data: null, cur: null, old: false, f: null, redo: false, busy: false };

  const shifts = () => A().CFG.DAILY_SHIFTS;
  const shiftName = (c) => (shifts().find((s) => s.code === c) || { name: c }).name;
  const items = () => A().S.master.filter((m) => m.type === "DAILY" && (!m.model || m.model === "*" || m.model === A().S.model));
  const hour = () => new Date().getHours();
  // the night shift started yesterday when it is checked after midnight (same rule as dailyDate_ in Code.gs)
  function workDate(shift) {
    const d = new Date();
    if (shift === "N" && d.getHours() < 8) d.setDate(d.getDate() - 1);
    return A().API.ymd(d);
  }
  const first = (n) => String(n || "").trim().split(/\s+/)[0];
  const changed = (x) => x.result === "OK" && x.remark.startsWith(CHANGED);
  const checkOf = (data, date, shift) => ((data && data.checks) || []).find((c) => c.date === date && c.shift === shift) || null;
  const can = (k) => !!A().S.user && A().API.can(A().S.user, k);
  const link = (u) => (/^https:\/\//.test(u) ? u : "#");
  const msg = (e) => (/Unknown (action|kind)/.test(e.message) ? OLD_GS : e.message);

  // ------------------------------------------------------------ load + show
  async function show(force) {
    if (!P.shift) P.shift = hour() >= 20 || hour() < 6 ? "N" : "D";
    if (!P.month) P.month = A().API.ymd().slice(0, 7);
    render();
    await load(force);
  }
  async function load(force) {
    const { API, toast } = A(), seq = (P.seq = (P.seq || 0) + 1), m = P.tab === "month" ? P.month : workDate(P.shift).slice(0, 7);
    try {
      const d = await API.dailyMonth(m);
      if (seq !== P.seq) return; // a newer request is on its way
      P.old = false;
      // the offline copy may be last month's
      const fits = d.month === m ? d : { month: m, checks: [], images: d.images || {} };
      if (P.tab === "month") P.data = fits; else P.cur = fits;
      if (d.fromCache) toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
    } catch (e) {
      if (seq !== P.seq) return;
      P.old = /Unknown action/.test(e.message);
      const none = { month: m, checks: [], images: {}, error: msg(e) };
      if (P.tab === "month") P.data = none; else P.cur = none;
    }
    render(force);
  }
  function render(force) {
    $$("#dyTabs button").forEach((b) => b.classList.toggle("active", b.dataset.t === P.tab));
    if (P.tab === "month") return renderMonth();
    renderCheck(force);
  }

  // ------------------------------------------------------------ today's check
  const shiftBar = (status) => `<div class="dy-shift">${shifts().map((s) => `<button type="button" data-shift="${s.code}" class="${s.code === P.shift ? "on" : ""}" aria-pressed="${s.code === P.shift}">
    <b>${s.code === "N" ? "🌙" : "☀️"} ${esc(s.name)}</b>${status ? `<small>${status(s.code)}</small>` : ""}</button>`).join("")}</div>`;
  const bindShift = (cb) => $$("#dyBody [data-shift]").forEach((b) => (b.onclick = () => { P.shift = b.dataset.shift; P.redo = false; cb(); }));
  const queued = (date, shift) => A().API.queue().filter((j) => j.kind === "daily" && j.data.workDate === date && j.data.shift === shift).pop();
  function doneOf(date, shift) {
    const c = checkOf(P.cur, date, shift); if (c || !P.old) return c;
    const st = (A().S.status && A().S.status.daily) || {}; // old Code.gs: only who / when is known
    return date === A().API.ymd() && st[shift] ? { id: "", date, shift, time: st[shift].time, name: st[shift].name, ng: st[shift].ng, items: [], confirm: null } : null;
  }

  function renderCheck(force) {
    const date = workDate(P.shift), box = $("#dyBody"), list = items(), done = doneOf(date, P.shift), wait = queued(date, P.shift);
    const mode = !list.length ? "empty" : wait ? "wait" : done && !P.redo ? "done" : !can("daily") ? "view" : "form";
    const key = [mode, date, P.shift, list.length, A().S.user && A().S.user.empId].join("|");
    // a background reload must not disturb someone who is typing in the form
    if (!force && mode === "form" && box.dataset.key === key && $("#dyItems")) { drawStatus(); return; }
    box.dataset.key = key;
    const head = `<div class="card dy-head"><div class="dy-date"><span>${esc(A().CFG.LINE_NAME || "PIU Line")}</span> · <span>วันที่</span> <b class="mono">${date}</b></div>${shiftBar(() => "")}</div>
      ${P.cur && P.cur.error ? `<div class="banner warn">${esc(P.cur.error)}</div>` : ""}`;
    let body = "";
    if (mode === "empty") body = `<div class="card"><div class="empty">${A().S.master.length ? "ยังไม่มีหัวข้อตรวจในชีต Master (Type = DAILY)" : "กำลังโหลด…"}</div></div>`;
    else if (mode === "wait") body = `<div class="banner warn"><span>${wait.error ? `ส่งใบตรวจเช็คไม่ได้: ${esc(wait.error)}` : "บันทึกไว้ในเครื่องแล้ว รอส่งเมื่อต่อเน็ตได้"}</span></div>`;
    else if (mode === "view") body = `<div class="banner warn"><span>กะนี้ยังไม่ได้ตรวจ และคุณไม่มีสิทธิ์บันทึก Daily Check</span></div>`;
    else if (mode === "done") body = `<div class="card">${checkHtml(done)}${can("daily") ? `<button type="button" class="btn btn-ghost dy-redo" id="dyRedo">ตรวจซ้ำ เช่น เปลี่ยนรุ่นระหว่างกะ</button>` : ""}</div>`;
    else body = `<div class="card dy-form">
        <div class="card-head"><h3>รายการตรวจสอบ</h3><button type="button" class="btn btn-ghost" id="dyAll">✓✓ ปกติทุกข้อที่เหลือ</button></div>
        <div class="dy-items" id="dyItems"></div>
        <div class="err" id="dyErr" hidden></div>
        <div class="form-foot"><div class="dy-count mono" id="dyCount" translate="no"></div><div class="progress"><span id="dyProg"></span></div><button type="button" class="btn btn-primary btn-lg" id="dySave">บันทึกใบตรวจเช็ค</button></div>
      </div>`;
    box.innerHTML = head + body;
    bindShift(() => show(true));
    drawStatus();
    if (mode === "done") {
      bindConfirm(box, done);
      if ($("#dyRedo")) $("#dyRedo").onclick = () => { P.redo = true; P.f = null; A().API.LS.del(DRAFT); renderCheck(true); };
    }
    if (mode !== "form") return;
    const by = A().S.user.empId, d = A().API.LS.get(DRAFT, null);
    if (!(P.f && P.f.by === by && P.f.date === date && P.f.shift === P.shift)) P.f = d && d.by === by && d.date === date && d.shift === P.shift ? d : { by, date, shift: P.shift, ans: {} };
    $("#dyItems").innerHTML = list.map((it) => `<article class="dy-it" data-step="${esc(it.step)}"></article>`).join("");
    list.forEach(drawItem); progress();
    $("#dyAll").onclick = () => {
      list.forEach((it) => { if (it.inputType !== "NUMBER" && !(P.f.ans[it.step] || {}).v) { P.f.ans[it.step] = { v: "OK" }; drawItem(it); } });
      keep(); progress();
    };
    $("#dySave").onclick = save;
  }
  // ✓ / not yet under each shift button
  function drawStatus() {
    $$("#dyBody [data-shift]").forEach((b) => {
      const c = doneOf(workDate(b.dataset.shift), b.dataset.shift), q = queued(workDate(b.dataset.shift), b.dataset.shift);
      $("small", b).textContent = q ? "รอส่ง" : c ? `ตรวจแล้ว ${c.time}` : P.cur && !P.cur.error ? "ยังไม่ได้ตรวจ" : "";
    });
  }
  const keep = () => A().API.LS.set(DRAFT, P.f);
  const resOf = (it, a) => (it.inputType === "NUMBER" ? A().API.evalItem(it, a.num) : a.v === "CHG" ? "OK" : a.v || "");
  const missing = (it) => { const a = P.f.ans[it.step] || {}, r = resOf(it, a); return !r ? "answer" : r === "NG" && !String(a.remark || "").trim() ? "remark" : ""; };

  function drawItem(it) {
    const el = $$("#dyItems .dy-it").find((x) => x.dataset.step === String(it.step)); if (!el) return;
    const a = P.f.ans[it.step] || {}, res = resOf(it, a), pic = P.cur && P.cur.images && P.cur.images[it.step], num = it.inputType === "NUMBER";
    el.className = "dy-it " + (a.v === "CHG" ? "chg" : res.toLowerCase());
    const opt = (v, ico, txt) => `<button type="button" role="radio" aria-checked="${a.v === v}" data-v="${v}" class="${v.toLowerCase()}${a.v === v ? " on" : ""}"><i>${ico}</i><span>${txt}</span></button>`;
    const rng = [it.min !== "" && it.min != null ? "≥ " + it.min : "", it.max !== "" && it.max != null ? "≤ " + it.max : ""].filter(Boolean).join("  ");
    el.innerHTML = `<div class="dy-q"><span class="ck-no">${esc(it.step)}</span><div translate="no"><b>${esc(it.item)}</b>${it.criteria ? `<div class="ck-crit">${esc(it.criteria)}</div>` : ""}</div></div>
      ${pic ? `<a class="dy-pic" href="${esc(link(pic))}" target="_blank" rel="noopener"><img src="${esc(E().thumb(pic, 900))}" alt="รูปตัวอย่างข้อ ${esc(it.step)}" loading="lazy"></a>` : ""}
      ${can("dailyimg") && !P.old ? `<div class="dy-tools"><label><input type="file" accept="image/*" data-guide hidden>🖼 ${pic ? "เปลี่ยนรูปตัวอย่าง" : "ใส่รูปตัวอย่าง"}</label>${pic ? `<button type="button" data-guide-del>ลบรูป</button>` : ""}</div>` : ""}
      ${num ? `<div class="num-wrap"><input class="input" inputmode="decimal" data-num value="${esc(a.num || "")}" placeholder="ค่าจริง" aria-label="ค่าจริง"><span class="unit" translate="no">${esc(it.unit || "")} ${esc(rng)}</span></div>`
        : `<div class="dy-opt" role="radiogroup">${opt("OK", "✓", "ปกติ")}${opt("NG", "✕", "ผิดปกติ")}${opt("CHG", "↻", CHANGED)}</div>`}
      ${res === "NG" || a.v === "CHG" ? `<div class="dy-more"><input class="input" data-remark maxlength="300" value="${esc(a.remark || "")}" placeholder="${res === "NG" ? "ระบุอาการ / การแก้ไข" : "เปลี่ยนอะไรไป (ไม่บังคับ)"}">
        ${P.old ? "" : a.photo ? `<div class="ex-ph"><img src="${a.photo}" alt="รูปที่แนบ"><button type="button" data-ph-del aria-label="ลบรูป">✕</button></div>` : `<label class="btn btn-ghost dy-cam"><input type="file" accept="image/*" data-photo hidden>📷 แนบรูป</label>`}</div>` : ""}`;
    const put = (x) => { P.f.ans[it.step] = Object.assign({}, P.f.ans[it.step], x); keep(); progress(); };
    $$("[data-v]", el).forEach((b) => (b.onclick = () => {
      put({ v: b.dataset.v }); drawItem(it);
      const on = $(`[data-v="${b.dataset.v}"]`, el), r = $("[data-remark]", el);
      if (b.dataset.v === "NG" && r) r.focus(); else on.focus({ preventScroll: true });
    }));
    const n = $("[data-num]", el);
    if (n) { n.oninput = () => put({ num: n.value.replace(",", ".").trim() }); n.onchange = () => drawItem(it); }
    const r = $("[data-remark]", el); if (r) r.oninput = () => put({ remark: r.value });
    const ph = $("[data-photo]", el), f = P.f;
    if (ph) ph.onchange = async () => {
      if (!ph.files[0]) return;
      try { const src = await E().shrink(ph.files[0]); if (P.f !== f) return; put({ photo: src }); drawItem(it); } catch (e) { A().toast(e.message, "ng"); }
    };
    if ($("[data-ph-del]", el)) $("[data-ph-del]", el).onclick = () => { put({ photo: "" }); drawItem(it); };
    const g = $("[data-guide]", el);
    if (g) g.onchange = async () => { if (g.files[0]) { try { await saveGuide(it, await E().shrink(g.files[0])); } catch (e) { A().toast(msg(e), "ng"); } } };
    if ($("[data-guide-del]", el)) $("[data-guide-del]", el).onclick = async () => {
      if (await window.PIU_DLG.confirm(`ลบรูปตัวอย่างข้อ ${it.step}`, { title: "ลบรูป", tone: "warn", ok: "ลบ", okTone: "danger" })) { try { await saveGuide(it, ""); } catch (e) { A().toast(msg(e), "ng"); } }
    };
  }
  async function saveGuide(it, photo) {
    const { API, S, toast } = A();
    const r = await API.submit("dailyimg", { empId: S.user.empId, name: S.user.name, step: it.step, photo });
    if (r.queued) return toast("ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้", "warn");
    P.cur.images = Object.assign({}, P.cur.images, { [it.step]: r.url || "" });
    toast(photo ? "ใส่รูปตัวอย่างแล้ว" : "ลบรูปแล้ว", "ok"); drawItem(it);
  }
  function progress() {
    const list = items(), n = list.filter((it) => !missing(it)).length;
    $("#dyCount").textContent = `${n}/${list.length}`;
    $("#dyProg").style.width = (100 * n) / list.length + "%";
    $("#dyErr").hidden = true;
    $$("#dyItems .dy-it.miss").forEach((x) => { const it = list.find((i) => String(i.step) === x.dataset.step); if (it && !missing(it)) x.classList.remove("miss"); });
  }

  async function save() {
    if (P.busy) return;
    const { API, S, toast } = A(), list = items(), bad = list.filter(missing), f = P.f;
    if (f.date !== workDate(f.shift)) { toast("ขึ้นวันใหม่แล้ว กรุณาตรวจใหม่", "warn"); return show(true); }
    if (bad.length) {
      const err = $("#dyErr"); err.hidden = false;
      err.textContent = missing(bad[0]) === "remark" ? `ข้อ ${bad[0].step} ผิดปกติ ต้องระบุอาการ` : `ยังตรวจไม่ครบ เหลือ ${bad.length} ข้อ`;
      const cards = $$("#dyItems .dy-it"), at = (it) => cards.find((x) => x.dataset.step === String(it.step));
      bad.forEach((it) => at(it).classList.add("miss"));
      at(bad[0]).scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const rows = list.map((it) => {
      const a = f.ans[it.step], res = resOf(it, a), rem = String(a.remark || "").trim(), chg = a.v === "CHG" && it.inputType !== "NUMBER", extra = chg || res === "NG";
      return { step: it.step, item: it.item, inputType: it.inputType, min: it.min, max: it.max, unit: it.unit || "", value: it.inputType === "NUMBER" ? a.num : res, result: res,
        remark: chg ? CHANGED + (rem ? ": " + rem : "") : extra ? rem : "", photo: (extra && a.photo) || "" };
    });
    const btn = $("#dySave"); P.busy = true; btn.disabled = true; btn.textContent = "กำลังบันทึก…";
    try {
      const r = await API.submit("daily", { model: S.model, station: "LINE", shift: f.shift, workDate: f.date, empId: S.user.empId, name: S.user.name, items: rows });
      const ng = rows.filter((x) => x.result === "NG").length;
      if (r.queued) toast("ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้", "warn");
      else toast(ng ? `บันทึกแล้ว · ผิดปกติ ${ng} ข้อ แจ้งหัวหน้างานทันที` : "บันทึกใบตรวจเช็คแล้ว", ng ? "ng" : "ok");
      P.f = null; P.redo = false; API.LS.del(DRAFT);
      await A().refresh(); // the line overview shows the new state too
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast("บันทึกไม่สำเร็จ: " + msg(e), "ng");
    } finally { P.busy = false; const b = $("#dySave"); if (b) { b.disabled = false; b.textContent = "บันทึกใบตรวจเช็ค"; } }
  }

  // ------------------------------------------------------------ one finished check (check page + month pop-up)
  function checkHtml(c) {
    const ng = c.items.length ? c.items.filter((x) => x.result === "NG") : [], chg = c.items.filter(changed), nNg = c.items.length ? ng.length : c.ng || 0, me = A().S.user && A().S.user.empId;
    const row = (x, k) => `<li class="${k}"><b class="mono">${esc(x.step)}</b><div translate="no">${esc(x.item)}<div class="dy-rem">${esc(x.remark)}</div>${x.photo ? `<a href="${esc(link(x.photo))}" target="_blank" rel="noopener"><img src="${esc(E().thumb(x.photo))}" alt="" loading="lazy"></a>` : ""}</div></li>`;
    const conf = c.confirm ? `<b translate="no">${esc(c.confirm.name)}</b> <span class="muted small mono">${esc(c.confirm.ts.replace("T", " ").slice(0, 16))}</span>`
      : !c.id || P.old ? `<span class="muted">–</span>`
      : !can("dailyconf") ? `<span class="muted">รอหัวหน้าไลน์ / QC ยืนยัน</span>`
      : String(me) === String(c.empId) ? `<span class="muted">รอคนอื่นยืนยัน (ต้องเป็นคนละคนกับผู้ตรวจสอบ)</span>`
      : `<button type="button" class="btn btn-ok" data-conf>✓ ยืนยันผลตรวจ</button>`;
    return `<div class="dy-res ${nNg ? "ng" : "ok"}"><span class="dy-big">${nNg ? "!" : "✓"}</span><div><b>${nNg ? `ผิดปกติ ${nNg} ข้อ` : "ปกติทุกข้อ"}</b><div class="mono small">${esc(c.date)} · <span>${esc(shiftName(c.shift))}</span> · ${esc(c.time)}</div></div></div>
      ${ng.length || chg.length ? `<ul class="dy-list">${ng.map((x) => row(x, "ng")).join("")}${chg.map((x) => row(x, "chg")).join("")}</ul>` : ""}
      <div class="dy-sign"><div><span>ผู้ตรวจสอบ</span><div><b translate="no">${esc(c.name)}</b></div></div><div><span>ผู้ตรวจยืนยัน</span><div>${conf}</div></div></div>`;
  }
  function bindConfirm(root, c) {
    const b = $("[data-conf]", root); if (!b) return;
    b.onclick = async () => {
      const { API, S, toast } = A(); b.disabled = true;
      try {
        const r = await API.submit("dailyconf", { empId: S.user.empId, name: S.user.name, checkId: c.id });
        if (r.queued) toast("ออฟไลน์: เก็บไว้ในเครื่อง จะส่งเมื่อต่อเน็ตได้", "warn");
        else toast("ยืนยันผลตรวจแล้ว", "ok");
        if ($("#dyDlg").open) $("#dyDlg").close();
        if (!r.queued) await load(true);
      } catch (e) { toast(msg(e), "ng"); b.disabled = false; }
    };
  }

  // ------------------------------------------------------------ month sheet
  const daysIn = (m) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  // rows = Master items now + items of old checks that are no longer in Master
  function monthRows(d) {
    const rows = items().map((it) => ({ step: String(it.step), item: it.item }));
    d.checks.forEach((c) => c.items.forEach((x) => { if (!rows.some((r) => r.step === x.step)) rows.push({ step: x.step, item: x.item }); }));
    return rows;
  }
  function mark(c, step) {
    const x = c && c.items.find((i) => i.step === step);
    return !x ? ["", ""] : x.result === "NG" ? ["ng", "✕"] : changed(x) ? ["chg", "↻"] : ["ok", "✓"];
  }
  function renderMonth() {
    const d = P.data && P.data.month === P.month ? P.data : null, box = $("#dyBody"), days = Array.from({ length: daysIn(P.month) }, (_, i) => i + 1);
    box.dataset.key = "month";
    const dayOf = (n) => checkOf(d, `${P.month}-${String(n).padStart(2, "0")}`, P.shift), today = A().API.ymd();
    const list = d ? d.checks.filter((c) => c.shift === P.shift) : [];
    const issues = list.flatMap((c) => c.items.filter((x) => x.result === "NG" || changed(x)).map((x) => ({ c, x })));
    const cells = (fn) => days.map((n) => { const c = dayOf(n), [k, t] = fn(c); return `<td class="${k}"${c ? ` data-day="${n}"` : ""}>${t}</td>`; }).join("");
    box.innerHTML = `<div class="card dy-head"><div class="dy-mbar"><input type="month" class="input" id="dyMonth" aria-label="เดือน" max="${today.slice(0, 7)}" value="${P.month}"><button type="button" class="btn btn-ghost" id="dyPdf" ${d && d.checks.length ? "" : "disabled"}>📄 PDF</button></div>${shiftBar()}</div>` +
      (!d ? `<div class="card"><div class="empty">กำลังโหลด…</div></div>` : d.error ? `<div class="banner warn">${esc(d.error)}</div>` : `
      <div class="skm-kpis prc-kpis"><div class="skm-kpi"><b>${list.length}</b><span>วันที่ตรวจแล้ว</span></div><div class="skm-kpi"><b>${issues.filter((i) => i.x.result === "NG").length}</b><span>ข้อที่ผิดปกติ</span></div><div class="skm-kpi"><b>${list.filter((c) => !c.confirm).length}</b><span>รอยืนยัน</span></div></div>
      <div class="card"><div class="table-wrap"><table class="dy-tbl"><thead><tr><th>รายการตรวจสอบ</th>${days.map((n) => { const c = dayOf(n), t = today === `${P.month}-${String(n).padStart(2, "0")}`; return `<th class="${t ? "today" : ""}"${c ? ` data-day="${n}"` : ""}>${n}</th>`; }).join("")}</tr></thead><tbody>
        ${monthRows(d).map((r) => `<tr><th translate="no">${esc(r.step)}. ${esc(r.item)}</th>${cells((c) => mark(c, r.step))}</tr>`).join("")}
        <tr class="who"><th>ผู้ตรวจสอบ</th>${cells((c) => ["", c ? `<span translate="no">${esc(first(c.name))}</span>` : ""])}</tr>
        <tr class="who"><th>ผู้ตรวจยืนยัน</th>${cells((c) => ["", c && c.confirm ? `<span translate="no">${esc(first(c.confirm.name))}</span>` : ""])}</tr>
      </tbody></table></div><p class="muted small">✓ ปกติ · ✕ ผิดปกติ · ↻ เปลี่ยนแล้ว · แตะช่องของวันเพื่อดูรายละเอียดหรือยืนยัน</p></div>
      <div class="card"><div class="card-head"><h3>หมายเหตุ / ความผิดปกติ</h3></div>${issues.map(({ c, x }) => `<button type="button" class="dy-iss" data-day="${Number(c.date.slice(8))}"><b class="mono">${esc(c.date.slice(8))}</b><span translate="no"><span>${esc(x.step)}. ${esc(x.item)}</span><em class="${x.result === "NG" ? "ng" : "chg"}">${esc(x.remark)}</em></span></button>`).join("") || `<div class="empty">ไม่มีข้อผิดปกติในเดือนนี้</div>`}</div>`);
    bindShift(renderMonth);
    $("#dyMonth").onchange = (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { P.month = e.target.value; show(); } else e.target.value = P.month; };
    $("#dyPdf").onclick = pdf;
    $$("#dyBody [data-day]").forEach((el) => (el.onclick = () => {
      const c = dayOf(Number(el.dataset.day)); $("#dyDlgBody").innerHTML = checkHtml(c); bindConfirm($("#dyDlgBody"), c); $("#dyDlg").showModal();
    }));
    // start at today, not at day 1
    const w = $("#dyBody .table-wrap"), t = w && $("th.today", w);
    if (t) w.scrollLeft = Math.max(0, t.offsetLeft - w.clientWidth + 90);
  }

  // same layout as the paper form: both shifts on one A4 landscape page
  function pdf() {
    const d = P.data, m = P.month, days = Array.from({ length: 31 }, (_, i) => i + 1), rows = monthRows(d);
    const block = (s) => {
      const day = (n) => checkOf(d, `${m}-${String(n).padStart(2, "0")}`, s.code), td = (fn) => days.map((n) => { const [k, t] = fn(day(n)); return `<td class="${k}">${t}</td>`; }).join("");
      return `<tr class="h"><th>รายการตรวจสอบ</th><th>กะ</th>${days.map((n) => `<th>${n}</th>`).join("")}</tr>` +
        rows.map((r, i) => `<tr><td class="l" translate="no">${esc(r.step)}. ${esc(r.item)}</td>${i ? "" : `<th rowspan="${rows.length + 2}">${esc(s.name)}</th>`}${td((c) => mark(c, r.step))}</tr>`).join("") +
        `<tr class="w"><th>ผู้ตรวจสอบ</th>${td((c) => ["", c ? `<span translate="no">${esc(first(c.name))}</span>` : ""])}</tr><tr class="w"><th>ผู้ตรวจยืนยัน</th>${td((c) => ["", c && c.confirm ? `<span translate="no">${esc(first(c.confirm.name))}</span>` : ""])}</tr>`;
    };
    const notes = (s) => d.checks.filter((c) => c.shift === s.code).flatMap((c) => c.items.filter((x) => x.result === "NG" || changed(x)).map((x) => `<span translate="no">${Number(c.date.slice(8))}/${Number(m.slice(5))} #${esc(x.step)} ${esc(x.remark)}</span>`)).join(" · ") || "–";
    E().printHtml(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>PIU Daily Check</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>@page{size:A4 landscape;margin:7mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font:7px/1.15 "IBM Plex Sans Thai",sans-serif;color:#0c1830;margin:0}
.top{display:flex;justify-content:space-between;align-items:end;border-bottom:2px solid #2563eb;padding-bottom:3px;margin-bottom:4px;font-size:10px}h1{font-size:14px;margin:0}
table{font:inherit;width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:.5px solid #8fa0b8;height:3.55mm;padding:0;text-align:center;overflow:hidden}
.h th{background:#eef3fa}.h th:first-child{width:86mm}.h th:nth-child(2){width:10mm}.l{text-align:left;padding:0 3px;white-space:nowrap}
td.ok{color:#15803d;font-weight:700}td.ng{color:#fff;background:#dc2626;font-weight:700}td.chg{color:#1d4ed8;font-weight:700}
.w td,.w th{height:9.5mm}.w td span{writing-mode:vertical-rl;transform:rotate(180deg);max-height:9mm;font-size:6px;white-space:nowrap}
.n{margin-top:4px;border:.5px solid #8fa0b8;padding:3px 5px;font-size:7.5px;line-height:1.4}</style></head><body>
<div class="top"><h1>ใบตรวจเช็คประจำวัน สายการผลิต PIU</h1><div>เดือน <b>${m.slice(5)}/${m.slice(0, 4)}</b></div></div>
<table>${shifts().map(block).join("")}</table>
<div class="n"><b>หมายเหตุ / ความผิดปกติ</b> (✓ ปกติ · ✕ ผิดปกติ · ↻ เปลี่ยนแล้ว)<br>${shifts().map((s) => `<b>${esc(s.name)}</b>: ${notes(s)}`).join("<br>")}</div></body></html>`, `PIU_DailyCheck_${m}`);
  }

  window.PIU_DAILY = { show: () => show().catch((e) => A().toast(e.message, "ng")) };
  document.addEventListener("DOMContentLoaded", () => {
    $("#dyTabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b && b.dataset.t !== P.tab) { P.tab = b.dataset.t; window.PIU_DAILY.show(); } };
    $("#dyDlgClose").onclick = () => $("#dyDlg").close();
  });
})();
