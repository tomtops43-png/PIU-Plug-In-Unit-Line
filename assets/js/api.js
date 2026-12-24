/*
 * PIU Line Web — data layer
 *  - Talks to the Google Apps Script Web App (GET = read, POST = write)
 *  - Offline queue: every write is saved on the tablet first (IndexedDB, with a
 *    localStorage copy), then sent; anything that fails stays queued and is
 *    resent when the tablet is online. Each record has its own clientId, so the
 *    server never saves the same record twice, however often it is resent.
 *  - DEMO mode (no API URL): a small local backend with the same API, so the
 *    line can be tried out before the Apps Script is deployed.
 */
(function () {
  const CFG = window.PIU_CONFIG;
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };
  const K = { url: "piu.apiUrl", token: "piu.token", queue: "piu.queue", cache: "piu.cache", demo: "piu.demoDb", session: "piu.session", demoPins: "piu.demoPins", tv: "piu.tvkey" }; // tv = read-only key of a TV screen link (Dashboard โหมด TV)
  // signed session from the server login: { empId, session, exp }; every write carries it
  const getSession = () => LS.get(K.session, null);
  const setSession = (x) => (x ? LS.set(K.session, x) : LS.del(K.session));
  async function sha256(text) {
    if (!(window.crypto && crypto.subtle)) return "";
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const PIN_RE = /^[0-9A-Za-z]{4,12}$/;
  const SESSION_HOURS = 14;

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const apiUrl = () => (LS.get(K.url, "") || CFG.API_URL || "").trim();
  const token = () => LS.get(K.token, "");
  // DEMO only when asked for (?demo=1 or Settings); a device that is not connected yet shows the setup screen instead
  // DEMO mode is switched off for good (2026-12-18): the site only works with the real Apps Script.
  // Clean up anything an old DEMO visit left on this device, and drop ?demo=1 from old links.
  ["piu.demo", K.demo, K.demoPins].forEach((k) => LS.del(k));
  if (/[?&]demo=1\b/.test(location.search)) { try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) { /* ignore */ } }
  const demoOn = () => false;
  // ST.08 = Packing (2026-12-21). Pack scans made before were saved at ST.07, so both count as output.
  // Pack scans go to ST.08 only once the Apps Script knows it (bootstrap.packStation), else ST.07 like before.
  const PACK_ST = "ST.08";
  const isPackSt = (st) => st === PACK_ST || st === "ST.07";
  let serverPackSt = LS.get("piu.packSt", "ST.07");
  const packSt = () => (isDemo() ? PACK_ST : serverPackSt);
  function setServerInfo(b) {
    if (!b || b.fromCache) return;
    serverPackSt = b.packStation && Array.isArray(b.stations) && b.stations.includes(b.packStation) ? b.packStation : "ST.07";
    LS.set("piu.packSt", serverPackSt);
  }
  const isDemo = () => !apiUrl() && demoOn();
  const needSetup = () => !apiUrl() && !demoOn();
  // one-tap setup link made on a connected device: <site>#connect=<base64 {u, t}>. The part after # never reaches any server.
  const b64e = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const b64d = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
  function connectLink() { return location.origin + location.pathname + "#connect=" + b64e(JSON.stringify({ u: apiUrl(), t: token() })); }
  function readConnectLink() {
    const m = /[#&]connect=([A-Za-z0-9_-]+)/.exec(location.hash || ""); if (!m) return false;
    try {
      const x = JSON.parse(b64d(m[1]));
      if (/^https:\/\/script\.google(usercontent)?\.com\//.test(String(x.u || ""))) {
        LS.set(K.url, String(x.u).trim()); LS.set(K.token, String(x.t || "").trim()); LS.del("piu.demo");
        LS.set("piu.justConnected", 1);
      }
    } catch (e) { /* bad link: ignore */ }
    history.replaceState(null, "", location.pathname + location.search);
    return true;
  }
  readConnectLink();
  // link opened while the page is already open (only the # part changed): apply it and start fresh
  window.addEventListener("hashchange", () => { if (readConnectLink()) location.reload(); });

  // ---------------- helpers shared with demo backend ----------------
  const pad = (n) => String(n).padStart(2, "0");
  function ymd(d) { d = d || new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function hm(d) { d = d || new Date(); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function stationIndex(code) { return Number(String(code).replace(/\D/g, "")) || 0; }

  function evalItem(it, v) {
    if (it.inputType === "NUMBER") {
      if (v === "" || v == null || isNaN(Number(v))) return "";
      const n = Number(v);
      const min = it.min === "" || it.min == null ? null : Number(it.min);
      const max = it.max === "" || it.max == null ? null : Number(it.max);
      if (min != null && n < min) return "NG";
      if (max != null && n > max) return "NG";
      return "OK";
    }
    return v === "OK" || v === "NG" ? v : "";
  }

  // ---------------- network ----------------
  async function httpGet(params) {
    const u = new URL(apiUrl());
    const ses = getSession();
    // reads carry the employee session too: a phone with no device token works right after login
    Object.entries(Object.assign({ token: token(), session: ses && Date.now() < ses.exp ? ses.session : "", tv: LS.get(K.tv, "") }, params)).forEach(([k, v]) => u.searchParams.set(k, v == null ? "" : v));
    const r = await fetch(u.toString(), { method: "GET", redirect: "follow" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (!j.ok) throw Object.assign(new Error(j.error || "Server error"), { server: true });
    return j;
  }
  async function httpPost(body) {
    // text/plain avoids a CORS preflight, which Apps Script cannot answer
    const r = await fetch(apiUrl(), {
      method: "POST", redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ token: token() }, body))
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (!j.ok) throw Object.assign(new Error(j.error || "Server error"), { server: true, needPin: !!j.needPin });
    return j;
  }

  // ---------------- roles + skill matrix (same rules as gas/Code.gs) ----------------
  const ROLE_TH = { OP: "พนักงาน", LEADER: "หัวหน้าไลน์", QC: "QC", ADMIN: "ผู้ดูแลระบบ" };
  // Every permission an ADMIN can switch on/off per role (page "พนักงาน" > ตั้งค่าสิทธิ์) or per person (user dialog).
  // m_* = menus, the rest = actions checked again by gas/Code.gs. ADMIN always has everything (cannot lock itself out).
  // Defaults below are used until the RolePerm sheet has a row for that role. Keep in step with PERM_DEFAULT in Code.gs.
  const ALL4 = ["OP", "LEADER", "QC", "ADMIN"];
  const PERM_GROUPS = [
    { key: "menu", th: "เมนูที่เห็น", items: [
      ["m_dash", "Dashboard / TV", ALL4], ["m_pack", "สแกนแพ็ค", ALL4], ["m_line", "ไลน์ผลิต", ALL4], ["m_daily", "Daily Check", ALL4], ["m_plan", "แผน / ผลผลิต", ALL4], ["m_ng", "NG / ซ่อม", ALL4],
      ["m_andon", "Andon / หยุดไลน์", ALL4], ["m_history", "วิเคราะห์ / ย้อนหลัง", ALL4], ["m_report", "รายงาน", ["LEADER", "QC", "ADMIN"]],
      ["m_test", "ผลเทส ST.07", ALL4], ["m_docs", "เอกสาร", ALL4], ["m_skill", "Skill Matrix", ALL4], ["m_exam", "ข้อสอบ", ALL4], ["m_practice", "ซ้อมประกอบ", ALL4], ["m_team", "พนักงาน", ALL4]] },
    { key: "work", th: "บันทึกงานในไลน์", items: [
      ["trace", "สแกนแพ็ค / สแกน Serial", ALL4], ["daily", "Daily Check", ALL4], ["andon_open", "เรียก Andon", ALL4], ["andon_close", "ปิด Andon", ALL4],
      ["fp", "บันทึก First Piece", ["QC", "LEADER", "ADMIN"]], ["ng", "บันทึก NG / ซ่อม", ["LEADER", "QC", "ADMIN"]], ["plan", "ตั้งแผนผลิต", ["LEADER", "ADMIN"]], ["staff", "ระบุคนประจำสถานี", ["LEADER", "QC", "ADMIN"]],
      ["dailyconf", "ยืนยัน Daily Check", ["LEADER", "QC", "ADMIN"]], ["dailyimg", "ใส่รูปตัวอย่าง Daily Check", ["LEADER", "ADMIN"]], ["testlog", "อัปโหลดผลเทส ST.07", ["LEADER", "QC", "ADMIN"]]] },
    { key: "exam", th: "ข้อสอบ / ทักษะ", items: [
      ["exam", "คุมสอบ / บันทึกผลสอบ", ["LEADER", "QC", "ADMIN"]], ["examq", "จัดคิวสอบปฏิบัติ", ["LEADER", "QC", "ADMIN"]],
      ["skillreq", "ตั้งทักษะที่ต้องสอบ", ["LEADER", "ADMIN"]], ["examedit", "แก้ไขผลสอบย้อนหลัง", ["ADMIN"]], ["exambank", "นำเข้าคลังข้อสอบ", ["ADMIN"]],
      ["practice", "บันทึกการซ้อมประกอบ", ["LEADER", "QC", "ADMIN"]]] },
    { key: "admin", th: "ผู้ดูแลระบบ", items: [
      ["user", "เพิ่ม / แก้ไขพนักงาน", ["ADMIN"]], ["model", "ผูกบาร์โค้ดรุ่น", ["ADMIN"]], ["settings", "ตั้งค่าระบบ (URL / Token)", ["ADMIN"]]] }
  ];
  const PERM_KEYS = [], PERM_LABEL = {}, PERM = {};
  PERM_GROUPS.forEach((g) => g.items.forEach(([k, th, roles]) => { PERM_KEYS.push(k); PERM_LABEL[k] = th; PERM[k] = roles; }));
  PERM.report = PERM.m_report; PERM_LABEL.report = PERM_LABEL.m_report; // old name
  const defaultPerms = (role) => PERM_KEYS.filter((k) => PERM[k].includes(role));
  // role -> list of keys, from the RolePerm sheet (bootstrap). Missing role = defaults.
  let rolePerms = {};
  function setRolePerms(map) { rolePerms = map && typeof map === "object" ? map : {}; }
  const getRolePerms = () => rolePerms;
  function parsePerms(v) { // "" / undefined = follow the role, "-" or [] = nothing
    if (v === undefined || v === null || v === "") return null;
    const list = Array.isArray(v) ? v : String(v).split(/[,;\s]+/);
    return list.map((x) => String(x).trim()).filter((x) => PERM_KEYS.includes(x));
  }
  const rolePermList = (role) => (role === "ADMIN" ? PERM_KEYS.slice() : parsePerms(rolePerms[role]) || defaultPerms(role));
  function effPerms(u) {
    if (!u) return [];
    const role = normRole(u.role);
    if (role === "ADMIN") return PERM_KEYS.slice();
    return parsePerms(u.perms) || rolePermList(role);
  }
  function normRole(v) {
    const s = String(v || "").toUpperCase();
    if (/ADMIN|ผู้ดูแล/.test(s)) return "ADMIN";
    if (/QC|QA|QUALITY/.test(s)) return "QC";
    if (/LEAD|SUP|หัวหน้า/.test(s)) return "LEADER";
    return "OP";
  }
  function normStations(v) {
    if (Array.isArray(v)) return v.length ? v : ["ALL"];
    const s = String(v || "").trim();
    if (!s || /^(ALL|\*|ทั้งหมด)$/i.test(s)) return ["ALL"];
    return s.split(/[,;\s/]+/).filter(Boolean).map((x) => { const m = x.toUpperCase().match(/^(?:ST\.?)?0*(\d{1,2})$/); return m ? "ST." + m[1].padStart(2, "0") : x.toUpperCase(); });
  }
  const normUser = (u) => u && Object.assign({}, u, { role: normRole(u.role), stations: normStations(u.stations) });
  const can = (u, what) => { if (!u) return false; if (what === "report") what = "m_report"; return normRole(u.role) === "ADMIN" || effPerms(u).includes(what); };
  const canStation = (u, st) => !!u && (normRole(u.role) !== "OP" || normStations(u.stations).includes("ALL") || normStations(u.stations).includes(st));
  function permError(u, kind, d) {
    if (!u) return "ผู้ใช้ " + (d.empId || "") + " ไม่มีสิทธิ์บันทึก";
    if (!can(u, kind)) return `${u.name} (${ROLE_TH[normRole(u.role)]}) ไม่มีสิทธิ์ "${PERM_LABEL[kind] || kind}" ให้ผู้ดูแลระบบเปิดสิทธิ์ที่หน้า พนักงาน`;
    if (kind === "trace" && d.mode !== "PACK" && !canStation(u, d.station)) return `${u.name} ยังไม่ผ่านการอบรมสถานี ${d.station} (ดูคอลัมน์ Stations ในชีต Users)`;
    return "";
  }

  // ---------------- demo backend ----------------
  const DEMO_SEED = new Set(((window.PIU_DEMO || {}).users || []).map((u) => u.empId));
  const Demo = {
    db() { return Object.assign({ daily: [], fp: [], trace: [], ng: [], plan: [], downtime: [] }, LS.get(K.demo, {})); },
    save(db) { LS.set(K.demo, db); },
    bootstrap() { return { ok: true, master: window.PIU_DEMO.master, docs: window.PIU_DEMO.docs, rolePerms: LS.get(K.demo + ".perm", {}), demo: true }; },
    // DEMO pins: sample users start with 1234, users added in DEMO set their own on first login
    login(empId, pin, newPin) {
      const id = String(empId).trim();
      const u = window.PIU_DEMO.users.find((x) => x.empId === id);
      if (!u) return { ok: false, error: "รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง (DEMO: 1001, 1002 พนักงาน · 5001 QC · 9001 หัวหน้า · 9999 Admin)" };
      const pins = LS.get(K.demoPins, {});
      const stored = id in pins ? pins[id] : DEMO_SEED.has(id) ? "1234" : "";
      if (!stored) { if (!newPin) return { ok: false, needPin: true, error: "ตั้งรหัสผ่านใหม่ก่อนเข้าใช้งานครั้งแรก" }; }
      else if (String(pin || "") !== stored) return { ok: false, error: "รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง" };
      if (newPin) {
        if (!PIN_RE.test(newPin)) return { ok: false, error: "รหัสผ่านต้องเป็นตัวเลขหรือตัวอักษร 4–12 ตัว" };
        pins[id] = String(newPin); LS.set(K.demoPins, pins);
      }
      const exp = Date.now() + SESSION_HOURS * 3600000;
      return { ok: true, user: normUser(u), session: "demo." + id + "." + exp, exp };
    },
    status(model, date, full) { return Object.assign({ ok: true }, computeStatus(this.db(), model, date || ymd(), full)); },
    trace(serial) {
      const s = String(serial).trim().toUpperCase();
      return { ok: true, rows: this.db().trace.filter((r) => r.serial === s) };
    },
    history(from, to) {
      const db = this.db();
      if (to < from) [from, to] = [to, from];
      const inR = (d) => d >= from && d <= to;
      const sec = (r) => { const d = r.ts ? new Date(r.ts) : null; const t = d && !isNaN(d) ? String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + ":" + String(d.getSeconds()).padStart(2, "0") : ""; return t && t.slice(0, 5) === r.time ? t : r.time + ":00"; };
      const scans = db.trace.filter((r) => inR(r.date) && isPackSt(r.station)).map((r) => [r.date, sec(r), r.model, r.result, Math.max(1, Number(r.qty) || 1), r.remark || "", r.name || "", r.serial]);
      const downtime = db.downtime.filter((r) => inR(r.date)).map((r) => ({ id: r.id, date: r.date, start: r.start, end: r.end || "", minutes: r.minutes || 0, model: r.model || "", station: r.station, category: r.category, detail: r.detail, by: r.by, closedBy: r.closedBy || "" }));
      const pm = {}; db.plan.filter((r) => inR(r.date)).forEach((r) => (pm[r.date + "|" + r.model] = { date: r.date, model: r.model, target: Number(r.target) || 0, perHour: Number(r.perHour) || 0, start: r.start, end: r.end }));
      return { ok: true, from, to, today: ymd(), scans, downtime, plans: Object.values(pm) };
    },
    exportRows(date, model) {
      const rows = this.db().trace.filter((r) => r.date === date && (!model || r.model === model))
        .map((r) => [r.date, r.time, r.shift || "", r.serial, r.model, r.station, r.result, r.empId, r.name, r.remark || "", "", r.qty || 1]);
      return { ok: true, header: ["Date", "Time", "Shift", "Serial", "Model", "Station", "Result", "EmpID", "Name", "Remark", "Warning", "Qty"], rows };
    },
    users() { return { ok: true, users: window.PIU_DEMO.users.map((u) => Object.assign({ active: true }, normUser(u))) }; },
    submit(job) {
      if (job.kind === "roleperm") { // DEMO: role permissions in localStorage
        const actor = normUser(window.PIU_DEMO.users.find((x) => x.empId === String(job.data.empId)));
        if (!actor || actor.role !== "ADMIN") return { ok: false, error: "ตั้งค่าสิทธิ์ได้เฉพาะผู้ดูแลระบบ" };
        const m = LS.get(K.demo + ".perm", {}), role = normRole(job.data.role);
        if (job.data.perms === null) delete m[role]; else m[role] = (parsePerms(job.data.perms) || []).join(",") || "-";
        LS.set(K.demo + ".perm", m); setRolePerms(m);
        return { ok: true, warnings: [], rolePerms: m };
      }
      if (job.kind === "user") { // DEMO: edit the sample list in memory
        const actor = normUser(window.PIU_DEMO.users.find((x) => x.empId === String(job.data.empId)));
        if (!can(actor, "user")) return { ok: false, error: "เพิ่ม / แก้ไขพนักงานได้เฉพาะผู้ดูแลระบบ (DEMO: เข้าสู่ระบบด้วย 9999)" };
        const x = Object.assign({}, job.data.user, { role: normRole(job.data.user.role) });
        const i = window.PIU_DEMO.users.findIndex((u) => u.empId === x.empId);
        if (i >= 0) window.PIU_DEMO.users[i] = x; else window.PIU_DEMO.users.push(x);
        if (x.resetPin) { const pins = LS.get(K.demoPins, {}); pins[x.empId] = ""; LS.set(K.demoPins, pins); }
        delete x.resetPin;
        return { ok: true, warnings: [], user: normUser(x) };
      }
      if ((job.kind === "exam" || job.kind === "examq" || job.kind === "exambank" || job.kind === "skillreq" || job.kind === "examedit") && window.PIU_EXAM_DEMO) { // DEMO exam backend lives in exam.js
        const actor = normUser(window.PIU_DEMO.users.find((x) => x.empId === String(job.data.empId)));
        if (!can(actor, job.kind)) return { ok: false, error: job.kind === "exam" ? "บันทึกผลสอบได้เฉพาะ หัวหน้าไลน์ / QC / ผู้ดูแลระบบ" : job.kind === "examedit" ? "แก้ไขผลสอบได้เฉพาะผู้ดูแลระบบ" : job.kind === "skillreq" ? "ตั้งทักษะที่ต้องสอบได้เฉพาะ หัวหน้าไลน์ / ผู้ดูแลระบบ" : "นำเข้าคลังข้อสอบได้เฉพาะผู้ดูแลระบบ" };
        return window.PIU_EXAM_DEMO.submit(job);
      }
      if (job.kind === "model") { // DEMO: bind a barcode to a model in the sample Master
        const actor = normUser(window.PIU_DEMO.users.find((x) => x.empId === String(job.data.empId)));
        if (!can(actor, "model")) return { ok: false, error: "ผูกบาร์โค้ดได้เฉพาะผู้ดูแลระบบ" };
        const d = job.data, code = String(d.barcode || "").trim().toUpperCase();
        const M = window.PIU_DEMO.master;
        const other = M.find((r) => r.type === "MODEL" && r.model !== d.model && String(r.barcode || "").toUpperCase().split(/[,;\s]+/).includes(code));
        if (other) return { ok: false, error: "บาร์โค้ดนี้ผูกกับ " + other.model + " อยู่แล้ว" };
        let r = M.find((x) => x.type === "MODEL" && x.model === d.model);
        if (!r) { r = { type: "MODEL", model: d.model, item: d.short || d.model, criteria: d.desc || "", active: "TRUE", ct: d.ct || "", packQty: d.packQty || 1, barcode: "" }; M.push(r); }
        const list = String(r.barcode || "").split(/[,;\s]+/).filter(Boolean);
        if (!list.map((x) => x.toUpperCase()).includes(code)) list.push(code);
        r.barcode = list.join(", ");
        return { ok: true, warnings: [], model: d.model, barcode: r.barcode };
      }
      const perr = permError(normUser(window.PIU_DEMO.users.find((x) => x.empId === String(job.data.empId))), job.kind, job.data);
      if (perr) return { ok: false, error: perr };
      const db = this.db();
      const d = job.data; const now = new Date(job.createdAt || Date.now());
      const base = { clientId: job.clientId, ts: now.toISOString(), date: ymd(now), time: hm(now) };
      const res = { ok: true, warnings: [] };
      if (job.kind === "trace") {
        const serial = String(d.serial).trim().toUpperCase();
        const prev = db.trace.filter((r) => r.serial === serial);
        const blockRepeat = !CFG.SCAN || CFG.SCAN.BLOCK_REPEAT !== false;
        const passed = prev.find((r) => r.station === d.station && r.result === "OK");
        if (blockRepeat && d.result === "OK" && passed && d.mode !== "PACK") return { ok: true, duplicate: true, warnings: ["Serial นี้ผ่าน " + d.station + " แล้วเมื่อ " + passed.date + " " + passed.time + " ไม่นับซ้ำ"] };
        res.warnings = d.mode === "PACK" ? [] : sequenceWarnings(prev, d.station, d.model);
        db.trace.push(Object.assign({}, base, d, { serial }));
      } else if (job.kind === "daily") {
        db.daily.push(Object.assign({}, base, d));
      } else if (job.kind === "fp") {
        const results = (d.items || []).map((x) => Object.assign({}, x, { result: evalItem(x, x.value) }));
        const overall = results.some((r) => r.result !== "OK") ? "NG" : "OK";
        db.fp.push(Object.assign({}, base, d, { items: results, overall }));
        res.overall = overall;
      } else if (job.kind === "ng") {
        db.ng.push(Object.assign({}, base, d));
      } else if (job.kind === "plan") {
        db.plan.push(Object.assign({}, base, d, { date: d.date || base.date }));
      } else if (job.kind === "andon_open") {
        const open = db.downtime.find((r) => r.station === d.station && r.status !== "CLOSED");
        if (open) res.warnings.push("สถานีนี้มี Andon เปิดอยู่แล้ว");
        else db.downtime.push(Object.assign({}, base, d, { id: d.id || job.clientId, start: base.time, status: "OPEN", by: d.name }));
      } else if (job.kind === "andon_close") {
        const r = db.downtime.find((x) => (d.id ? x.id === d.id : x.station === d.station) && x.status !== "CLOSED");
        if (r) { r.status = "CLOSED"; r.end = base.time; r.minutes = Math.max(0, Math.round((now - new Date(r.ts)) / 60000)); r.closedBy = d.name; res.minutes = r.minutes; }
      }
      this.save(db);
      return res;
    }
  };

  function sequenceWarnings(prevRows, station, model) {
    const w = [];
    const idx = stationIndex(station);
    if (prevRows.some((r) => r.station === station && r.result === "OK")) w.push("Serial นี้เคยผ่าน " + station + " แล้ว");
    if (idx > 1) {
      const need = "ST." + pad(idx - 1);
      if (!prevRows.some((r) => r.station === need && r.result === "OK")) w.push("ยังไม่พบบันทึกผ่าน " + need);
    }
    if (prevRows.length && model && prevRows[0].model && prevRows[0].model !== model) w.push("รุ่นไม่ตรงกับที่เคยบันทึก (" + prevRows[0].model + ")");
    return w;
  }

  function computeStatus(db, model, date, full) {
    const stations = {};
    CFG.STATIONS.forEach((s) => (stations[s.code] = { ok: 0, ng: 0, last: null, fp: null, andon: null }));
    const tr = db.trace.filter((r) => r.date === date && (!model || r.model === model));
    tr.forEach((r) => {
      const s = stations[r.station]; if (!s) return;
      if (r.result === "NG") s.ng++; else s.ok++;
      s.last = { serial: r.serial, time: r.time, result: r.result, name: r.name };
    });
    const fpNg = {};
    db.fp.filter((r) => r.date === date && r.model === model).forEach((r) => {
      const s = stations[r.station]; if (s) s.fp = { result: r.overall, time: r.time, name: r.name, serial: r.serial };
      if (full) (r.items || []).filter((x) => x.result !== "OK").forEach((x) => (fpNg[r.station] = fpNg[r.station] || []).push(x.step + " " + x.item + " = " + x.value));
    });
    const daily = {};
    db.daily.filter((r) => r.date === date).forEach((r) => {
      const ngItems = (r.items || []).filter((x) => x.result === "NG");
      daily[r.shift] = { time: r.time, name: r.name, ng: ngItems.length };
      if (full) daily[r.shift].ngItems = ngItems.map((x) => x.step + ". " + x.item + (x.remark ? " (" + x.remark + ")" : ""));
    });
    const andon = [], dlist = []; let dmin = 0;
    db.downtime.filter((r) => !model || !r.model || r.model === model).forEach((r) => {
      const it = { id: r.id, station: r.station, category: r.category, detail: r.detail, date: r.date, start: r.start, end: r.end || "", minutes: r.minutes || 0, by: r.by, closedBy: r.closedBy || "" };
      if (r.status !== "CLOSED") { andon.push(it); if (stations[r.station]) stations[r.station].andon = it; }
      if (r.date === date) { dmin += it.minutes; dlist.push(it); }
    });
    const first = CFG.STATIONS[0].code;
    let outPcs = 0, ngPcs = 0, scans = 0;
    const input = new Set(), ngSerials = new Set(), hourly = {}, ngList = [];
    tr.forEach((r) => {
      if (r.station === first) input.add(r.serial);
      const q = Math.max(1, Number(r.qty) || 1);
      if (isPackSt(r.station) && r.result === "OK") { outPcs += q; scans++; const h = r.time.slice(0, 2); hourly[h] = (hourly[h] || 0) + q; }
      if (isPackSt(r.station) && r.result === "NG") ngPcs += q;
      if (r.result === "NG") { ngSerials.add(r.serial); ngList.push({ time: r.time, serial: r.serial, station: r.station, remark: r.remark, name: r.name }); }
    });
    const repairs = {}, defects = {};
    db.ng.filter((r) => r.date === date && (!model || r.model === model)).forEach((r) => {
      repairs[r.serial + "|" + r.station] = { result: r.result, defect: r.defect, action: r.action, time: r.time, name: r.name };
      defects[r.defect] = (defects[r.defect] || 0) + 1;
    });
    ngList.forEach((n) => { n.repair = repairs[n.serial + "|" + n.station] || null; if (!n.repair) { const k = n.remark || "ยังไม่ระบุ"; defects[k] = (defects[k] || 0) + 1; } });
    let plan = null;
    db.plan.filter((r) => r.date === date && r.model === model).forEach((r) => (plan = { shift: r.shift, target: Number(r.target), perHour: Number(r.perHour) || 0, start: r.start, end: r.end, by: r.name }));
    const feed = tr.slice(-40).reverse().map((r) => ({ time: r.time, serial: r.serial, station: r.station, result: r.result, name: r.name, remark: r.remark }));
    const res = {
      date, stations, daily, feed, andon, hourly, plan, ngList: ngList.reverse(), defects, downtime: { minutes: dmin, list: dlist },
      kpi: { input: input.size, output: outPcs, scans, good: outPcs, ngPcs, ng: ngList.length, fpy: outPcs + ngPcs ? Math.round(100 * outPcs / (outPcs + ngPcs)) : null }
    };
    if (full) res.fpNg = fpNg;
    return res;
  }

  // ---------------- queue (IndexedDB + localStorage copy) ----------------
  // queue() stays synchronous: it reads an in-memory copy that is written
  // through to both stores on every change. On start, both stores are merged
  // by clientId, so a record survives even if one store was cleared.
  let flushing = false;
  const listeners = new Set();
  let MEM = LS.get(K.queue, []);
  const IDB = {
    db: null,
    open() {
      if (this.p) return this.p;
      this.p = new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        try {
          const rq = indexedDB.open("piu-line", 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
          rq.onsuccess = () => { this.db = rq.result; resolve(this.db); };
          rq.onerror = () => resolve(null);
          rq.onblocked = () => resolve(null);
        } catch (e) { resolve(null); }
      });
      return this.p;
    },
    async get(key) {
      const db = await this.open(); if (!db) return undefined;
      return new Promise((resolve) => {
        try { const rq = db.transaction("kv").objectStore("kv").get(key); rq.onsuccess = () => resolve(rq.result); rq.onerror = () => resolve(undefined); }
        catch (e) { resolve(undefined); }
      });
    },
    async set(key, val) {
      const db = await this.open(); if (!db) return false;
      return new Promise((resolve) => {
        try { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(val, key); tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false); }
        catch (e) { resolve(false); }
      });
    }
  };
  let idbWrite = Promise.resolve();
  const queue = () => MEM.slice();
  function setQueue(q) {
    MEM = q.slice();
    LS.set(K.queue, MEM);
    const snap = MEM.slice();
    idbWrite = idbWrite.then(() => IDB.set("queue", snap));
    listeners.forEach((fn) => fn(MEM.length));
  }
  const ready = (async () => {
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* not supported */ }
    const saved = await IDB.get("queue");
    if (Array.isArray(saved) && saved.length) {
      const have = new Set(MEM.map((j) => j.clientId));
      const extra = saved.filter((j) => j && j.clientId && !have.has(j.clientId));
      if (extra.length) MEM = MEM.concat(extra).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }
    setQueue(MEM);
  })();

  async function sendJob(job) {
    if (isDemo()) { const r = Demo.submit(job); if (!r.ok) throw Object.assign(new Error(r.error), { server: true }); return r; }
    return httpPost({ action: "submit", kind: job.kind, clientId: job.clientId, createdAt: job.createdAt, session: job.session || "", data: job.data });
  }

  async function flush() {
    if (flushing) return { sent: 0 };
    if (needSetup() || (!isDemo() && !navigator.onLine)) return { sent: 0 };
    flushing = true; let sent = 0, lastError = null;
    try {
      await ready;
      let q = queue();
      for (const job of q.slice()) {
        try {
          await sendJob(job);
          q = queue().filter((x) => x.clientId !== job.clientId); setQueue(q); sent++;
        } catch (e) {
          lastError = e.message;
          if (e.server) { // server rejected the record: keep it but mark it so it is visible
            q = queue().map((x) => x.clientId === job.clientId ? Object.assign({}, x, { error: e.message, tries: (x.tries || 0) + 1 }) : x);
            setQueue(q);
          } else break; // network problem: stop and retry later
        }
      }
    } finally { flushing = false; }
    return { sent, lastError };
  }

  /** Save a record: queue first, then try to send immediately. */
  async function submit(kind, data) {
    const ses = getSession();
    const job = { kind, data, clientId: uid(), createdAt: new Date().toISOString(), session: ses && ses.empId === String(data.empId || "") ? ses.session : "" };
    setQueue(queue().concat(job));
    if (isDemo() || navigator.onLine) {
      try {
        const res = await sendJob(job);
        setQueue(queue().filter((x) => x.clientId !== job.clientId));
        return Object.assign({ sent: true }, res);
      } catch (e) {
        if (e.server) { setQueue(queue().filter((x) => x.clientId !== job.clientId)); throw e; }
      }
    }
    return { sent: false, queued: true, warnings: [] };
  }

  // ---------------- reads with cache ----------------
  async function read(action, params, cacheKey) {
    const ck = K.cache + "." + (isDemo() ? "demo" : apiUrl().slice(-24)) + "." + (cacheKey || action); // never mix DEMO cache with real data
    try {
      let res;
      if (isDemo()) {
        res = action === "bootstrap" ? Demo.bootstrap()
          : action === "status" ? Demo.status(params.model)
          : action === "report" ? Demo.status(params.model, params.date, true)
          : action === "export" ? Demo.exportRows(params.date, params.model)
          : action === "trace" ? Demo.trace(params.serial)
          : action === "users" ? Demo.users()
          : action === "history" ? Demo.history(params.from, params.to)
          : window.PIU_EXAM_DEMO && window.PIU_EXAM_DEMO.read[action] ? window.PIU_EXAM_DEMO.read[action](params) : { ok: false, error: "unknown" };
        if (!res.ok) throw Object.assign(new Error(res.error), { server: true });
      } else {
        res = await httpGet(Object.assign({ action }, params));
      }
      if (cacheKey !== false) LS.set(ck, res);
      return Object.assign({ fromCache: false }, res);
    } catch (e) {
      if (e.server) throw e;
      const c = LS.get(ck, null);
      if (c) return Object.assign({}, c, { fromCache: true, error: e.message });
      throw e;
    }
  }

  window.PIU_API = {
    LS, K, uid, isDemo, needSetup, PACK_ST, isPackSt, packSt, setServerInfo, connectLink, apiUrl, token, evalItem, ymd, hm, stationIndex,
    ROLE_TH, PERM, PERM_GROUPS, PERM_KEYS, PERM_LABEL, defaultPerms, setRolePerms, getRolePerms, rolePermList, parsePerms, effPerms, normRole, normStations, normUser, can, canStation,
    users: () => read("users", {}, "users"),
    setApi(url, tok) { LS.set(K.url, (url || "").trim()); LS.set(K.token, (tok || "").trim()); },
    bootstrap: () => read("bootstrap", {}, "bootstrap"),
    // POST so the PIN never appears in a URL; never queued or cached
    async login(empId, pin, newPin) {
      const b = { empId: String(empId).trim(), pin: pin || "", newPin: newPin || "" };
      if (isDemo()) {
        const r = Demo.login(b.empId, b.pin, b.newPin);
        if (!r.ok) throw Object.assign(new Error(r.error), { server: true, needPin: !!r.needPin });
        return r;
      }
      return httpPost(Object.assign({ action: "login" }, b));
    },
    getSession, setSession, sha256, PIN_RE,
    status: (model) => read("status", { model }, "status." + model),
    trace: (serial) => read("trace", { serial }, false),
    report: (model, date) => read("report", { model, date }, "report." + model + "." + date),
    exportRows: (model, date) => read("export", { model, date }, false),
    history: (from, to) => read("history", { from, to }, "history." + from + "." + to),
    exam: () => read("exam", {}, "exam"),
    skillMatrix: () => read("skillmatrix", {}, "skillmatrix"),
    examResults: (empId, skill) => read("examresults", { empId: empId || "", skill: skill || "" }, "examresults." + (empId || "") + "." + (skill || "")),
    examQueue: () => read("examqueue", {}, "examqueue"),
    practice: (from, to) => read("practice", { from, to }, "practice"),
    // only the current month is kept for offline use
    dailyMonth: (month) => read("dailymonth", { month }, month === ymd().slice(0, 7) ? "dailymonth" : false),
    staff: (from, to) => read("staff", { from, to }, "staff"),
    // ST.07 test runs; po = every run of one PO
    testRuns: (from, to, po) => read("testruns", { from, to, po: po || "" }, po ? false : "testruns"),
    testRun: (id) => read("testrun", { id }, false),
    testerKey: (revoke) => httpGet({ action: "testerkey", revoke: revoke ? "1" : "" }),
    // ADMIN: key for a TV screen link (read-only, today only); revoke = every older TV link stops
    tvKey: (revoke) => httpGet({ action: "tvkey", revoke: revoke ? "1" : "" }),
    ping: () => isDemo() ? Promise.resolve({ ok: true, demo: true }) : httpGet({ action: "ping" }),
    submit, flush, queue, ready,
    onQueue(fn) { listeners.add(fn); fn(queue().length); }
  };
})();
