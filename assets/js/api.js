/*
 * PIU Line Web — data layer
 *  - Talks to the Google Apps Script Web App (GET = read, POST = write)
 *  - Offline queue: every write goes to localStorage first, then is sent;
 *    anything that fails stays queued and is resent when the tablet is online.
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
  const K = { url: "piu.apiUrl", token: "piu.token", queue: "piu.queue", cache: "piu.cache", demo: "piu.demoDb" };

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const apiUrl = () => (LS.get(K.url, "") || CFG.API_URL || "").trim();
  const token = () => LS.get(K.token, "");
  const isDemo = () => !apiUrl();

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
    Object.entries(Object.assign({ token: token() }, params)).forEach(([k, v]) => u.searchParams.set(k, v == null ? "" : v));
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
    if (!j.ok) throw Object.assign(new Error(j.error || "Server error"), { server: true });
    return j;
  }

  // ---------------- demo backend ----------------
  const Demo = {
    db() { return LS.get(K.demo, { daily: [], fp: [], trace: [] }); },
    save(db) { LS.set(K.demo, db); },
    bootstrap() { return { ok: true, master: window.PIU_DEMO.master, docs: window.PIU_DEMO.docs, demo: true }; },
    login(empId) {
      const u = window.PIU_DEMO.users.find((x) => x.empId === String(empId).trim());
      return u ? { ok: true, user: u } : { ok: false, error: "ไม่พบรหัสพนักงาน (DEMO ใช้ 1001 หรือ 9001)" };
    },
    status(model) { return Object.assign({ ok: true }, computeStatus(this.db(), model, ymd())); },
    trace(serial) {
      const s = String(serial).trim().toUpperCase();
      return { ok: true, rows: this.db().trace.filter((r) => r.serial === s) };
    },
    submit(job) {
      const db = this.db();
      const d = job.data; const now = new Date(job.createdAt || Date.now());
      const base = { clientId: job.clientId, ts: now.toISOString(), date: ymd(now), time: hm(now) };
      let res = { ok: true, warnings: [] };
      if (job.kind === "trace") {
        const serial = String(d.serial).trim().toUpperCase();
        const prev = db.trace.filter((r) => r.serial === serial);
        res.warnings = sequenceWarnings(prev, d.station, d.model);
        db.trace.push(Object.assign({}, base, d, { serial }));
      } else if (job.kind === "daily") {
        db.daily.push(Object.assign({}, base, d));
      } else if (job.kind === "fp") {
        const results = (d.items || []).map((x) => Object.assign({}, x, { result: evalItem(x, x.value) }));
        const overall = results.some((r) => r.result === "NG") ? "NG" : "OK";
        db.fp.push(Object.assign({}, base, d, { items: results, overall }));
        res.overall = overall;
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
      const passedPrev = prevRows.some((r) => r.station === need && r.result === "OK");
      if (!passedPrev) w.push("ยังไม่พบบันทึกผ่าน " + need);
    }
    if (prevRows.length && model && prevRows[0].model && prevRows[0].model !== model) w.push("รุ่นไม่ตรงกับที่เคยบันทึก (" + prevRows[0].model + ")");
    return w;
  }

  function computeStatus(db, model, date) {
    const stations = {};
    CFG.STATIONS.forEach((s) => (stations[s.code] = { ok: 0, ng: 0, last: null, fp: null }));
    const tr = db.trace.filter((r) => r.date === date && (!model || r.model === model));
    tr.forEach((r) => {
      const s = stations[r.station]; if (!s) return;
      if (r.result === "NG") s.ng++; else s.ok++;
      s.last = { serial: r.serial, time: r.time, result: r.result, name: r.name };
    });
    db.fp.filter((r) => r.date === date && r.model === model).forEach((r) => {
      const s = stations[r.station]; if (s) s.fp = { result: r.overall, time: r.time, name: r.name, serial: r.serial };
    });
    const daily = {};
    db.daily.filter((r) => r.date === date).forEach((r) => {
      const ng = (r.items || []).filter((x) => x.result === "NG").length;
      daily[r.shift] = { time: r.time, name: r.name, ng };
    });
    const first = CFG.STATIONS[0].code, last = CFG.STATIONS[CFG.STATIONS.length - 1].code;
    const inSet = new Set(tr.filter((r) => r.station === first).map((r) => r.serial));
    const outOk = new Set(tr.filter((r) => r.station === last && r.result === "OK").map((r) => r.serial));
    const ngSerials = new Set(tr.filter((r) => r.result === "NG").map((r) => r.serial));
    const feed = tr.slice(-30).reverse().map((r) => ({ time: r.time, serial: r.serial, station: r.station, result: r.result, name: r.name, remark: r.remark }));
    return {
      date, stations, daily, feed,
      kpi: { input: inSet.size, output: outOk.size, ng: tr.filter((r) => r.result === "NG").length,
             fpy: outOk.size ? Math.round(100 * [...outOk].filter((s) => !ngSerials.has(s)).length / outOk.size) : null }
    };
  }

  // ---------------- queue ----------------
  let flushing = false;
  const listeners = new Set();
  const queue = () => LS.get(K.queue, []);
  function setQueue(q) { LS.set(K.queue, q); listeners.forEach((fn) => fn(q.length)); }

  async function sendJob(job) {
    if (isDemo()) return Demo.submit(job);
    return httpPost({ action: "submit", kind: job.kind, clientId: job.clientId, createdAt: job.createdAt, data: job.data });
  }

  async function flush() {
    if (flushing) return { sent: 0 };
    if (!isDemo() && !navigator.onLine) return { sent: 0 };
    flushing = true; let sent = 0, lastError = null;
    try {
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
    const job = { kind, data, clientId: uid(), createdAt: new Date().toISOString() };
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
    const ck = K.cache + "." + (cacheKey || action);
    try {
      let res;
      if (isDemo()) {
        res = action === "bootstrap" ? Demo.bootstrap()
          : action === "login" ? Demo.login(params.empId)
          : action === "status" ? Demo.status(params.model)
          : action === "trace" ? Demo.trace(params.serial) : { ok: false, error: "unknown" };
        if (!res.ok) throw Object.assign(new Error(res.error), { server: true });
      } else {
        res = await httpGet(Object.assign({ action }, params));
      }
      if (cacheKey !== false) LS.set(ck, res);
      return Object.assign({ fromCache: false }, res);
    } catch (e) {
      if (e.server) throw e;
      const c = LS.get(ck, null);
      if (c) return Object.assign({}, c, { fromCache: true });
      throw e;
    }
  }

  window.PIU_API = {
    LS, K, isDemo, apiUrl, token, evalItem, ymd, hm, stationIndex,
    setApi(url, tok) { LS.set(K.url, (url || "").trim()); LS.set(K.token, (tok || "").trim()); },
    bootstrap: () => read("bootstrap", {}, "bootstrap"),
    login: (empId) => read("login", { empId }, false),
    status: (model) => read("status", { model }, "status." + model),
    trace: (serial) => read("trace", { serial }, false),
    ping: () => isDemo() ? Promise.resolve({ ok: true, demo: true }) : httpGet({ action: "ping" }),
    submit, flush, queue,
    onQueue(fn) { listeners.add(fn); fn(queue().length); }
  };
})();
