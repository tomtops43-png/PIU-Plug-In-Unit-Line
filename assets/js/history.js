/* PIU Line · History & analytics page ("วิเคราะห์ / ย้อนหลัง")
 * Any date range: KPI, Eff% with its sources, hourly chart + forecast to shift end, daily / weekly / monthly trend,
 * capacity per model (real CT from scan seconds), changeovers, downtime, plan vs actual, searchable scan log, CSV.
 * Uses app internals exposed by app.js as window.PIU_APP and the day calculator in report-pdf.js (PIU_PDF.calc).
 */
(function () {
  "use strict";
  const COLORS = ["#4f46e5", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444"];
  const H = { from: "", to: "", model: "ALL", group: "day", q: "", res: "ALL", page: 0, data: null, calc: null, loading: false, err: "", timer: null, showEff: false };
  const PAGE = 50;
  const $ = (s) => document.querySelector(s);
  const A = () => window.PIU_APP;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n0 = (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-US"));
  const n1 = (v) => (v == null || isNaN(v) ? "–" : (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const pc = (v) => (v == null || isNaN(v) ? "–" : n1(v * 100) + "%");
  const toSec = (t) => { const [h, m, s] = String(t || "0:0:0").split(":").map(Number); return (h || 0) * 3600 + (m || 0) * 60 + (s || 0); };
  const hm = (min) => String(Math.floor(min / 60) % 24).padStart(2, "0") + ":" + String(Math.round(min % 60)).padStart(2, "0");
  const overlap = (iv, a, b) => iv.reduce((t, [x, y]) => t + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  const thDate = (s, o) => { try { return new Intl.DateTimeFormat(((window.PIU_I18N && PIU_I18N.locale) || "th-TH"), o || { day: "numeric", month: "short", year: "2-digit" }).format(parse(s)); } catch (e) { return s; } };
  const dow = (s) => (window.PIU_I18N ? PIU_I18N.dow(parse(s).getDay()) : ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"][parse(s).getDay()]);
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const cls = (e) => { const T = (A().CFG.OEE_TARGET || 85) / 100; return e == null ? "" : e >= T ? "ok" : e >= T - 0.05 ? "warn" : "ng"; };

  // ------------------------------------------------------------ data
  async function load(force) {
    const { API, toast } = A();
    if (!H.from) { H.from = H.to = API.ymd(); }
    H.loading = true; H.err = ""; render();
    try {
      const d = await API.history(H.from, H.to);
      if (!d.ok) throw new Error(d.error || "โหลดไม่ได้");
      if (d.scans === undefined) throw new Error("Code.gs ยังเป็นรุ่นเก่า: วาง Code.gs ใหม่แล้วกด New version");
      H.data = d; H.page = force ? H.page : 0;
      if (d.fromCache) toast("ต่อเน็ตไม่ได้ แสดงข้อมูลที่เคยโหลดไว้", "warn");
      compute();
    } catch (e) { H.err = e.message; }
    H.loading = false; render();
  }

  function compute() { H.calc = H.data ? build(H.data, H.model === "ALL" ? null : H.model) : null; }
  // the whole range calculation; also used by the Dashboard / TV page (dashboard.js) through PIU_HIST.build
  function build(d, pick) {
    const { S, CFG, API, shiftWindows, oeeCalc, modelObj } = A();
    const today = API.ymd(), now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const models = S.models.map((m, i) => ({ code: m.code, short: m.short || m.code, color: COLORS[i % COLORS.length], ct: m.ct || (CFG.IDEAL_CT_SEC || {})[m.code] || 0 }));
    const known = {}; models.forEach((m) => (known[m.code] = m));
    // a model scanned that is no longer in Master still counts
    d.scans.forEach((r) => { if (!known[r[2]]) { const m = { code: r[2], short: r[2], color: COLORS[models.length % COLORS.length], ct: (CFG.IDEAL_CT_SEC || {})[r[2]] || 0 }; models.push(m); known[r[2]] = m; } });
    const scans = d.scans.map((r) => ({ date: r[0], time: r[1], model: r[2], result: r[3], qty: Math.max(1, Number(r[4]) || 1), remark: r[5], name: r[6], serial: r[7] }))
      .filter((s) => !pick || s.model === pick).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const byDay = {}; scans.forEach((s) => (byDay[s.date] = byDay[s.date] || []).push(s));
    const downAll = (d.downtime || []).filter((x) => !pick || !x.model || x.model === pick);
    const plans = (d.plans || []).filter((p) => !pick || p.model === pick);
    const days = [];
    for (let day = d.from; day <= d.to; day = addDays(day, 1)) {
      const list = byDay[day] || [];
      const dPlans = plans.filter((p) => p.date === day);
      const dDown = downAll.filter((x) => x.date === day);
      if (!list.length && !dPlans.length && !dDown.length) { days.push({ date: day, empty: true, total: 0, perModel: {} }); continue; }
      const isToday = day === today;
      const hourly = {}; list.forEach((s) => { if (s.result === "OK") { const h = s.time.slice(0, 2); hourly[h] = (hourly[h] || 0) + s.qty; } });
      let plan = null; dPlans.forEach((p) => { if (!plan || (p.end || "") > (plan.end || "")) plan = p; });
      const sw = shiftWindows({ plan, hourly }, isToday);
      const ms = models.filter((m) => !pick || m.code === pick).map((m) => {
        const mine = list.filter((s) => s.model === m.code);
        const ok = mine.filter((s) => s.result === "OK").reduce((t, s) => t + s.qty, 0), ng = mine.filter((s) => s.result === "NG").reduce((t, s) => t + s.qty, 0);
        const mh = {}; mine.forEach((s) => { if (s.result === "OK") { const h = s.time.slice(0, 2); mh[h] = (mh[h] || 0) + s.qty; } });
        const mp = dPlans.find((p) => p.model === m.code) || null;
        const st = { kpi: { output: ok, ngPcs: ng, good: ok }, downtime: { list: dDown.filter((x) => !x.model || x.model === m.code) }, plan: mp || plan, hourly: mh };
        return { code: m.code, short: m.short, ct: m.ct, plan: mp, oee: (ok || ng) ? oeeCalc(st, m.code, day) : null, report: { downtime: { list: dDown } } };
      });
      const R = window.PIU_PDF.calc({ date: day, isToday, nowMin, target: CFG.OEE_TARGET || 85, win: sw.win, otWin: sw.useOt && sw.sh.ot ? sw.sh.ot.map(A().toMin) : null, models: ms, scans: list });
      const perModel = {}; R.models.forEach((m) => { if (m.pcs) perModel[m.code] = m.pcs; });
      days.push({ date: day, isToday, R, sw, list, plans: dPlans, down: dDown, total: R.total, perModel, planTotal: dPlans.reduce((t, p) => t + p.target, 0) });
    }
    const work = days.filter((x) => !x.empty && x.total > 0);
    const agg = { total: 0, boxes: 0, ng: 0, prodMin: 0, otMin: 0, sumAct: 0, sumTgt: 0, planned: 0, down: 0, run: 0, ideal: 0, good: 0, output: 0 };
    days.forEach((x) => {
      if (x.empty) return; const R = x.R;
      agg.total += R.total; agg.boxes += R.boxes; agg.ng += R.ngPcs; agg.prodMin += R.prodMin; agg.otMin += R.otMin; agg.sumAct += R.sumAct; agg.sumTgt += R.sumTgt;
      if (R.O && (R.O.output || R.O.down)) { agg.planned += R.O.planned; agg.down += R.O.down; agg.run += R.O.run; agg.ideal += R.O.ideal; agg.good += R.O.good; agg.output += R.O.output; }
    });
    agg.eff = agg.sumTgt ? agg.sumAct / agg.sumTgt : null;
    agg.speed = agg.prodMin ? agg.total / (agg.prodMin / 60) : null;
    agg.A = agg.planned ? agg.run / agg.planned : null; agg.P = agg.run ? agg.ideal / agg.run : null; agg.Q = agg.output ? agg.good / agg.output : null;
    agg.oee = agg.A != null && agg.P != null && agg.Q != null ? agg.A * agg.P * agg.Q : null;
    // models across the range + real cycle time from scan seconds
    const mstat = models.filter((m) => !pick || m.code === pick).map((m) => {
      const o = { code: m.code, short: m.short, color: m.color, ct: m.ct, pcs: 0, boxes: 0, ng: 0, prodMin: 0, best: 0, days: 0, gaps: [] };
      days.forEach((x) => {
        if (x.empty) return; const rm = x.R.models.find((q) => q.code === m.code); if (!rm) return;
        o.pcs += rm.pcs; o.boxes += rm.boxes; o.ng += rm.ng; o.prodMin += rm.prodMin || 0; o.best = Math.max(o.best, rm.best || 0); if (rm.pcs) o.days++;
        const ok = x.list.filter((s) => s.result === "OK");
        for (let i = 1; i < ok.length; i++) {
          if (ok[i].model !== m.code || ok[i - 1].model !== m.code) continue;
          const g = toSec(ok[i].time) - toSec(ok[i - 1].time);
          if (g > 1 && g <= Math.max(300, (m.ct || 0) * ok[i].qty * 3)) o.gaps.push(g / ok[i].qty);
        }
      });
      o.cap = o.ct ? 3600 / o.ct : null;
      o.avg = o.prodMin ? o.pcs / (o.prodMin / 60) : null;
      o.ctReal = median(o.gaps); o.ctAvg = o.gaps.length ? o.gaps.reduce((t, v) => t + v, 0) / o.gaps.length : null;
      o.eff = o.cap && o.avg ? o.avg / o.cap : null;
      return o;
    });
    // changeovers: the model changes between two OK scans of the same day
    const changes = [];
    days.forEach((x) => {
      if (x.empty) return; const ok = x.list.filter((s) => s.result === "OK");
      for (let i = 1; i < ok.length; i++) if (ok[i].model !== ok[i - 1].model) {
        const gap = (toSec(ok[i].time) - toSec(ok[i - 1].time)) / 60, ct = (known[ok[i].model] || {}).ct || 0;
        const brk = overlap(x.sw.win.length ? invert(x.sw.win) : [], toSec(ok[i - 1].time) / 60, toSec(ok[i].time) / 60);
        changes.push({ date: x.date, time: ok[i].time.slice(0, 5), from: ok[i - 1].model, to: ok[i].model, min: Math.max(0, gap - brk - ct / 60) });
      }
    });
    // downtime
    const byCat = {}; downAll.forEach((x) => { const c = x.category || "ไม่ระบุ"; const b = byCat[c] = byCat[c] || { n: 0, min: 0 }; b.n++; b.min += Number(x.minutes) || 0; });
    const downMin = Object.values(byCat).reduce((t, b) => t + b.min, 0);
    // average hourly profile (which hour of the day is weak)
    const prof = {};
    days.forEach((x) => { if (x.empty) return; x.R.hours.forEach((h) => { if (!h.done || !h.act) return; const p = prof[h.h] = prof[h.h] || { act: 0, tgt: 0, n: 0, per: {} }; p.act += h.act; p.tgt += h.target; p.n++; Object.entries(h.per).forEach(([c, v]) => (p.per[c] = (p.per[c] || 0) + v)); }); });
    // forecast (today in range)
    const td = days.find((x) => x.isToday && !x.empty);
    const fc = td ? forecast(td, nowMin, models, pick) : null;
    // longer projection from the average working day
    const perDay = work.length ? agg.total / work.length : null;
    const best = work.slice().sort((a, b) => b.total - a.total)[0] || null;
    return { models, mstat, days, work, agg, changes, byCat, downMin, down: downAll, prof, fc, perDay, best, scans, plans, single: d.from === d.to };
  }
  function invert(win) { // gaps between working windows (breaks), used to take breaks out of changeover time
    const out = []; for (let i = 1; i < win.length; i++) out.push([win[i - 1][1], win[i][0]]); return out;
  }

  function forecast(td, nowMin, models, pick) {
    const { shiftWindows, CFG, toMin } = A();
    const R = td.R, sh = td.sw.sh;
    const normal = shiftWindows({ plan: null, hourly: {} }, true).win; // shift without OT
    const otWin = sh.ot ? [[toMin(sh.ot[0]), toMin(sh.ot[1])]] : [];
    const okToday = td.list.filter((s) => s.result === "OK");
    const pcsNow = R.total;
    const firstMin = okToday.length ? toSec(okToday[0].time) / 60 : null;
    const allWin = normal.concat(otWin);
    const workedSoFar = firstMin == null ? 0 : overlap(allWin, firstMin, nowMin);
    const recentAvail = overlap(allWin, nowMin - 60, nowMin);
    const recentPcs = okToday.filter((s) => toSec(s.time) / 60 > nowMin - 60).reduce((t, s) => t + s.qty, 0);
    const rateDay = workedSoFar > 5 ? pcsNow / workedSoFar * 60 : null;
    const rateRecent = recentAvail >= 20 ? recentPcs / recentAvail * 60 : null;
    const rate = rateRecent != null && rateDay != null ? 0.6 * rateRecent + 0.4 * rateDay : (rateRecent != null ? rateRecent : rateDay);
    const remN = overlap(normal, nowMin, 24 * 60), remOT = overlap(otWin, nowMin, 24 * 60);
    const end17 = rate != null ? pcsNow + rate * remN / 60 : null;
    const end20 = end17 != null ? end17 + rate * remOT / 60 : null;
    const ms = R.models.filter((m) => m.pcs); const dom = ms.sort((a, b) => b.pcs - a.pcs)[0] || models.find((m) => !pick || m.code === pick);
    const ctDom = dom && dom.ct ? dom.ct : 0;
    const capEnd = ctDom ? pcsNow + remN * 60 / ctDom : null;
    const plan = td.planTotal || null;
    let eta = null, need = null;
    if (plan && rate) {
      const left = plan - pcsNow;
      if (left <= 0) eta = { done: true };
      else {
        let mins = left / rate * 60, t = nowMin;
        const segs = allWin.map(([a, b]) => [Math.max(a, nowMin), b]).filter(([a, b]) => b > a);
        for (const [a, b] of segs) { if (mins <= b - a) { t = a + mins; mins = 0; break; } mins -= b - a; t = b; }
        eta = mins > 0 ? { never: true, short: Math.round(mins / 60 * rate) } : { at: t, ot: t > toMin(sh.end || "17:00") };
      }
      need = remN > 0 ? Math.max(0, plan - pcsNow) / (remN / 60) : null;
    }
    // per hour projection for the chart
    const proj = {};
    if (rate) td.sw.win.forEach(([a, b]) => { for (let h = Math.floor(a / 60); h * 60 < b; h++) { const av = overlap([[a, b]], Math.max(h * 60, nowMin), h * 60 + 60); if (av > 0 && (h * 60 + 60 > nowMin)) proj[h] = (proj[h] || 0) + rate * av / 60; } });
    const otActive = R.hours.some((h) => h.h * 60 >= toMin(sh.ot ? sh.ot[0] : "17:30") && h.act);
    return { pcsNow, rate, rateDay, rateRecent, remN, remOT, end17, end20, capEnd, plan, eta, need, proj, nowMin, ctDom, dom, otActive, endN: toMin(sh.end || "17:00"), otEnd: sh.ot ? toMin(sh.ot[1]) : null };
  }

  // ------------------------------------------------------------ charts
  function niceStep(raw) { return [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((v) => raw / v <= 5) || 20000; }
  // bars: [{ label, sub, per: {code: v}, target, proj, eff, hl }], models for colors
  function barChart(bars, models, o) {
    o = o || {};
    if (!bars.length) return `<div class="empty">ไม่มีข้อมูล</div>`;
    const W = 960, Ht = o.h || 300, L = 44, Rr = o.eff ? 44 : 12, Tp = 26, B = o.sub ? 44 : 30;
    const tot = (b) => Object.values(b.per).reduce((t, v) => t + v, 0);
    const raw = Math.max(...bars.map((b) => Math.max(tot(b) + (b.proj || 0), b.target || 0)), 1);
    const st = niceStep(raw * 1.1), max = Math.ceil(raw * 1.12 / st) * st;
    const step = (W - L - Rr) / bars.length, bw = Math.min(54, step * 0.64);
    const y = (v) => Tp + (Ht - Tp - B) * (1 - v / max);
    const ye = (v) => Tp + (Ht - Tp - B) * (1 - Math.min(v, 1.5) / 1.5);
    let g = "";
    for (let v = 0; v <= max + 1e-6; v += st) g += `<line x1="${L}" x2="${W - Rr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="hc-grid"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="hc-ax">${n0(v)}</text>`;
    if (o.eff) [0, 0.5, 0.85, 1, 1.5].forEach((v) => (g += `<text x="${W - Rr + 6}" y="${(ye(v) + 4).toFixed(1)}" class="hc-ax ${v === 0.85 ? "hc-t" : ""}">${Math.round(v * 100)}%</text>`));
    if (o.eff) g += `<line x1="${L}" x2="${W - Rr}" y1="${ye((A().CFG.OEE_TARGET || 85) / 100).toFixed(1)}" y2="${ye((A().CFG.OEE_TARGET || 85) / 100).toFixed(1)}" class="hc-eff85"/>`;
    let bs = "", lbl = "", tl = "", el = "", ed = "";
    const every = Math.max(1, Math.ceil(62 / step)), showTop = step >= 30; // long ranges: thin out the labels
    bars.forEach((b, i) => {
      const cx = L + step * i + step / 2; let acc = 0; const t = tot(b);
      models.forEach((m) => {
        const v = b.per[m.code] || 0; if (!v) return;
        const y0 = y(acc), y1 = y(acc + v); acc += v;
        bs += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.6, y0 - y1).toFixed(1)}" fill="${m.color}" rx="${acc === t && !b.proj ? 6 : 0}"><title>${esc(b.label)} · ${esc(m.short)} ${n0(v)}</title></rect>`;
        if (y0 - y1 > 16 && bw > 18) bs += `<text x="${cx.toFixed(1)}" y="${((y0 + y1) / 2 + 4).toFixed(1)}" text-anchor="middle" class="hc-in">${n0(v)}</text>`;
      });
      if (b.proj) { const y0 = y(acc), y1 = y(acc + b.proj); bs += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.6, y0 - y1).toFixed(1)}" class="hc-proj" rx="6"><title>คาดการณ์ ${n1(b.proj)}</title></rect>`; }
      if ((t || b.proj) && (showTop || b.hl)) lbl += `<text x="${cx.toFixed(1)}" y="${(y(t + (b.proj || 0)) - 7).toFixed(1)}" text-anchor="middle" class="hc-top ${b.cls || ""} ${b.proj && !t ? "hc-ptxt" : ""}">${t ? n0(t) : "~" + n0(b.proj)}</text>`;
      if (b.target) tl += `${tl ? "L" : "M"}${(cx - step / 2 + 2).toFixed(1)} ${y(b.target).toFixed(1)} L${(cx + step / 2 - 2).toFixed(1)} ${y(b.target).toFixed(1)} `;
      if (o.eff && b.eff != null) { el += `${el ? "L" : "M"}${cx.toFixed(1)} ${ye(b.eff).toFixed(1)} `; ed += `<circle cx="${cx.toFixed(1)}" cy="${ye(b.eff).toFixed(1)}" r="4.5" class="hc-dot ${cls(b.eff)}"><title>Eff ${pc(b.eff)}</title></circle>`; }
      if (i % every && !b.hl) return;
      lbl += `<text x="${cx.toFixed(1)}" y="${Ht - B + 16}" text-anchor="middle" class="hc-ax ${b.hl ? "hc-hl" : ""}">${esc(b.label)}</text>`;
      if (o.sub && b.sub) lbl += `<text x="${cx.toFixed(1)}" y="${Ht - B + 30}" text-anchor="middle" class="hc-sub">${esc(b.sub)}</text>`;
    });
    const nowX = o.nowIdx != null ? `<line x1="${(L + step * o.nowIdx).toFixed(1)}" x2="${(L + step * o.nowIdx).toFixed(1)}" y1="${Tp - 8}" y2="${Ht - B}" class="hc-now"/><text x="${(L + step * o.nowIdx + 4).toFixed(1)}" y="${Tp - 10}" class="hc-nowt">ตอนนี้</text>` : "";
    return `<svg viewBox="0 0 ${W} ${Ht}" class="hc">${g}${nowX}${bs}<path d="${tl}" class="hc-tline"/>${el ? `<path d="${el}" class="hc-eline"/>` : ""}${ed}${lbl}</svg>`;
  }

  // ------------------------------------------------------------ render
  function render() {
    const root = $("#hist"); if (!root) return;
    const { S, CFG, API } = A();
    if (!H.from) H.from = H.to = API.ymd();
    const C = H.calc;
    const modelOpts = `<option value="ALL">ทุกรุ่น</option>` + S.models.map((m) => `<option value="${esc(m.code)}" ${H.model === m.code ? "selected" : ""}>${esc(m.short || m.code)}</option>`).join("");
    const quick = [["today", "วันนี้"], ["yday", "เมื่อวาน"], ["7", "7 วัน"], ["30", "30 วัน"], ["month", "เดือนนี้"], ["lmonth", "เดือนก่อน"], ["year", "ปีนี้"]];
    let html = `
    <div class="line-head"><div><h1>วิเคราะห์ / ย้อนหลัง <span class="en">History · Analytics · Forecast</span></h1>
      <p class="muted">${C ? `${thDate(H.data.from, { day: "numeric", month: "short", year: "numeric" })}${C.single ? "" : " – " + thDate(H.data.to, { day: "numeric", month: "short", year: "numeric" })} · ${C.work.length} วันที่มีผลผลิต${H.data.fromCache ? " · ข้อมูลในเครื่อง (ออฟไลน์)" : ""}` : "เลือกช่วงวันที่แล้วกด ดูข้อมูล"}</p></div>
      <div class="row gap-s wrap no-print"><button class="btn btn-ghost" data-h="csv">⬇ CSV ช่วงนี้</button>${C && C.single ? `<button class="btn btn-ghost" data-h="pdf">📄 PDF วันนี้</button>` : ""}<button class="btn btn-primary" data-h="reload">↻ รีเฟรช</button></div></div>
    <div class="card h-filter no-print">
      <label>ตั้งแต่ <input type="date" class="input" id="hFrom" value="${esc(H.from)}"></label>
      <label>ถึง <input type="date" class="input" id="hTo" value="${esc(H.to)}"></label>
      <label>รุ่น <select class="input" id="hModel">${modelOpts}</select></label>
      <div class="h-quick">${quick.map(([k, t]) => `<button data-q="${k}">${t}</button>`).join("")}</div>
      <button class="btn btn-primary" data-h="go">ดูข้อมูล</button>
    </div>`;
    if (H.loading) html += `<div class="card h-loading"><span class="spin"></span> กำลังโหลด…</div>`;
    if (H.err) html += `<div class="card h-err">โหลดไม่ได้: ${esc(H.err)}</div>`;
    if (C && !H.loading) html += body(C);
    root.innerHTML = html;
  }

  function body(C) {
    const { CFG } = A();
    const T = (CFG.OEE_TARGET || 85) / 100, ag = C.agg;
    const kpi = (lbl, val, sub, tone, extra) => `<div class="h-kpi ${tone || ""}"><span>${lbl}</span><b class="mono">${val}</b><small>${sub || ""}</small>${extra || ""}</div>`;
    let h = `<div class="h-kpis">
      ${kpi("ยอดผลิตรวม", n0(ag.total), `ชิ้น · ${n0(ag.boxes)} กล่อง`, "a")}
      ${kpi("ความเร็วเฉลี่ย", n1(ag.speed), "ชิ้น / ชั่วโมงผลิต", "c")}
      ${kpi("ประสิทธิภาพ Eff%", pc(ag.eff), `เทียบเป้าตาม CT · เป้า ${Math.round(T * 100)}%`, cls(ag.eff), `<button class="h-link" data-h="eff">ดูที่มา ▾</button>`)}
      ${kpi("OEE", pc(ag.oee), `A ${pc(ag.A)} · P ${pc(ag.P)} · Q ${pc(ag.Q)}`, cls(ag.oee))}
      ${kpi(C.single ? "ชั่วโมงผลิต" : "เฉลี่ยต่อวัน", C.single ? n1(ag.prodMin / 60) : n0(C.perDay), C.single ? `ชม. (OT ${n1(ag.otMin / 60)})` : `ชิ้น/วัน · ${C.work.length} วัน`, "v")}
      ${kpi("เปลี่ยนรุ่น", C.changes.length, `ครั้ง · เฉลี่ย ${C.changes.length ? n0(C.changes.reduce((t, c) => t + c.min, 0) / C.changes.length) : "–"} นาที`, "o")}
      ${kpi("งาน NG", n0(ag.ng), `ชิ้น · Q ${pc(ag.Q)}`, ag.ng ? "ng" : "ok")}
      ${kpi("หยุดไลน์ (Andon)", n0(C.downMin), `นาที · ${C.down.length} ครั้ง`, C.downMin ? "ng" : "ok")}
    </div>`;
    if (H.showEff) h += effPanel(C);
    if (C.fc) h += forecastCard(C);
    // hourly
    const legend = `<div class="h-legend">${C.mstat.map((m) => `<span><i style="background:${m.color}"></i>${esc(m.short)}</span>`).join("")}<span><i class="dash"></i>เป้าตาม CT</span>${C.fc ? `<span><i class="proj"></i>คาดการณ์</span>` : ""}${!C.single ? `<span><i class="eff"></i>Eff%</span>` : ""}</div>`;
    if (C.single && C.work.length) {
      const day = C.days.find((x) => !x.empty);
      const bars = day.R.hours.map((x) => ({ label: String(x.h).padStart(2, "0") + ":00", per: x.per, target: x.target, cls: x.act ? x.cls.replace("bad", "ng").replace("near", "warn") : "", proj: C.fc && !x.done ? Math.max(0, (C.fc.proj[x.h] || 0)) : 0 }));
      if (C.fc) Object.keys(C.fc.proj).map(Number).forEach((hh) => { if (!day.R.hours.some((x) => x.h === hh)) bars.push({ label: String(hh).padStart(2, "0") + ":00", per: {}, target: 0, proj: C.fc.proj[hh] }); });
      bars.sort((a, b) => a.label.localeCompare(b.label));
      const nowIdx = C.fc ? bars.findIndex((b) => Number(b.label.slice(0, 2)) * 60 + 60 > C.fc.nowMin) : null;
      h += `<div class="card mt"><div class="card-head"><h3>ยอดผลิตรายชั่วโมง เทียบเป้า${C.fc ? " + คาดการณ์ถึงสิ้นกะ" : ""}</h3>${legend}</div>${barChart(bars, C.mstat, { nowIdx: nowIdx >= 0 ? nowIdx : null })}</div>`;
    } else if (C.work.length) {
      const hrs = Object.keys(C.prof).map(Number).sort((a, b) => a - b);
      const bars = hrs.map((hh) => { const p = C.prof[hh]; const per = {}; Object.entries(p.per).forEach(([c, v]) => (per[c] = Math.round(v / p.n * 10) / 10)); const e = p.tgt ? p.act / p.tgt : null; return { label: String(hh).padStart(2, "0") + ":00", sub: pc(e), per, target: p.tgt / p.n, cls: cls(e) }; });
      h += `<div class="card mt"><div class="card-head"><h3>ชั่วโมงไหนตก? เฉลี่ยยอดต่อชั่วโมงของวัน <span class="muted s">(${C.work.length} วัน · ตัวเลขล่าง = Eff%)</span></h3>${legend}</div>${barChart(bars, C.mstat, { sub: true })}</div>`;
    }
    // trend
    if (!C.single) h += trendCard(C, legend);
    // model / capacity
    h += `<div class="grid-2 mt">
      <div class="card"><div class="card-head"><h3>สัดส่วนยอดผลิตแยกรุ่น</h3></div>${shareBlock(C)}</div>
      <div class="card"><div class="card-head"><h3>เวลาทำงานไปไหนบ้าง <span class="muted s">(OEE time loss)</span></h3></div>${lossBlock(ag)}</div></div>`;
    h += `<div class="card mt"><div class="card-head"><h3>กำลังผลิตจริงรายรุ่น <span class="en">Actual Capacity Auditor</span></h3></div><div class="table-wrap"><table class="tbl h-tbl">
      <thead><tr><th>รุ่น</th><th class="r">ยอด (PCS)</th><th class="r">กล่อง</th><th class="r">วัน</th><th class="r">CT มาตรฐาน</th><th class="r">CT จริง (มัธยฐาน)</th><th class="r">กำลังผลิต 100%</th><th class="r">เฉลี่ยจริง</th><th class="r">ชม.ที่ดีที่สุด</th><th class="r">Eff%</th><th>ข้อสังเกต</th></tr></thead><tbody>
      ${C.mstat.map((m) => `<tr><td><i class="sw" style="background:${m.color}"></i><b>${esc(m.short)}</b></td><td class="r b">${n0(m.pcs)}</td><td class="r">${n0(m.boxes)}</td><td class="r">${m.days}</td><td class="r">${m.ct ? n1(m.ct) + " วิ" : "–"}</td>
        <td class="r b">${m.ctReal ? n1(m.ctReal) + " วิ" : "–"}<small class="muted"> ${m.gaps.length ? "(" + m.gaps.length + " รอบ)" : ""}</small></td><td class="r">${n1(m.cap)}</td><td class="r b">${n1(m.avg)}</td><td class="r">${m.best || "–"}</td><td class="r b ${cls(m.eff)}">${pc(m.eff)}</td>
        <td>${!m.pcs ? '<span class="muted">ไม่ได้ผลิต</span>' : m.ctReal && m.ct && m.ctReal < m.ct * 0.9 ? '<span class="chip warn">ทำได้เร็วกว่า CT ในชีต · ควรจับเวลาใหม่</span>' : m.ctReal && m.ct && m.ctReal > m.ct * 1.25 ? '<span class="chip ng">รอบจริงช้ากว่า CT มาก</span>' : '<span class="muted">ใกล้เคียง CT</span>'}</td></tr>`).join("")}
      </tbody></table></div><p class="h-note">CT จริง = มัธยฐานของเวลาระหว่างการยิง 2 ครั้งติดกันของรุ่นเดียวกัน ÷ ชิ้นต่อกล่อง (ตัดช่วงที่ห่างเกิน 5 นาที หรือเกิน 3 เท่าของ CT ออก เช่นพัก/หยุด) · เฉลี่ยจริง = ยอด ÷ ชั่วโมงผลิตสุทธิ (รวมเวลาที่หายไปแล้ว)</p></div>`;
    // plan vs actual
    h += planCard(C);
    // changeovers + downtime
    h += `<div class="grid-2 mt"><div class="card"><div class="card-head"><h3>เปลี่ยนรุ่น <span class="en">Changeover</span></h3><span class="muted s">${C.changes.length} ครั้ง</span></div>${C.changes.length ? `<div class="table-wrap h-scroll"><table class="tbl h-tbl"><thead><tr><th>วัน</th><th>เวลา</th><th>จาก → เป็น</th><th class="r">ใช้เวลา (นาที)</th></tr></thead><tbody>${C.changes.slice().reverse().map((c) => `<tr><td>${thDate(c.date)}</td><td class="mono">${c.time}</td><td>${esc(short(C, c.from))} → <b>${esc(short(C, c.to))}</b></td><td class="r b ${c.min > 30 ? "ng" : c.min > 15 ? "warn" : ""}">${n0(c.min)}</td></tr>`).join("")}</tbody></table></div><p class="h-note">เวลาเปลี่ยนรุ่น = ช่วงห่างระหว่างกล่องสุดท้ายของรุ่นเดิมกับกล่องแรกของรุ่นใหม่ หักเวลาพักและ CT ปกติ 1 รอบ</p>` : `<div class="empty">ไม่มีการเปลี่ยนรุ่นในช่วงนี้</div>`}</div>
      <div class="card"><div class="card-head"><h3>หยุดไลน์ตามสาเหตุ <span class="en">Downtime</span></h3><span class="muted s">${n0(C.downMin)} นาที</span></div>${downBlock(C)}</div></div>`;
    // scan log
    h += logCard(C);
    return h;
  }
  const short = (C, code) => (C.models.find((m) => m.code === code) || {}).short || code;

  function effPanel(C) {
    const rows = C.single
      ? (C.days.find((x) => !x.empty) || { R: { hours: [] } }).R.hours.filter((x) => x.act).map((x) => `<tr class="${x.done ? "" : "dim"}"><td class="mono">${String(x.h).padStart(2, "0")}:00</td><td class="r b">${x.act}</td><td class="r">${n1(x.av)}</td><td class="r">${n1(x.target)}</td><td class="r b ${cls(x.eff)}">${pc(x.eff)}</td><td>${Object.entries(x.per).map(([c, v]) => `${esc(short(C, c))} ${v}`).join(", ")}${x.done ? "" : ' <span class="muted">(ยังไม่ครบชั่วโมง ไม่นับ)</span>'}</td></tr>`).join("")
      : C.work.map((x) => `<tr><td>${thDate(x.date)} <span class="muted">${dow(x.date)}</span></td><td class="r b">${n0(x.R.sumAct)}</td><td class="r">${n1(x.R.prodMin / 60)} ชม.</td><td class="r">${n1(x.R.sumTgt)}</td><td class="r b ${cls(x.R.eff)}">${pc(x.R.eff)}</td><td>${Object.entries(x.perModel).map(([c, v]) => `${esc(short(C, c))} ${n0(v)}`).join(", ")}</td></tr>`).join("");
    return `<div class="card mt h-eff"><div class="card-head"><h3>ที่มาของ Eff%</h3><button class="h-link" data-h="eff">ปิด ▴</button></div>
      <p class="h-note" style="margin-top:0">เป้ารายชั่วโมง = นาทีทำงานในชั่วโมงนั้น (หักพัก) × 60 ÷ CT ของรุ่นที่ผลิต · ถ้าชั่วโมงเดียวมีหลายรุ่นใช้ CT เฉลี่ยถ่วงตามจำนวนชิ้น · Eff% = ยอดจริง ÷ เป้า นับเฉพาะชั่วโมงที่ผ่านไปครบแล้วและมีการสแกน · CT มาจากชีต Master คอลัมน์ CT</p>
      <div class="table-wrap h-scroll"><table class="tbl h-tbl"><thead><tr><th>${C.single ? "ชั่วโมง" : "วัน"}</th><th class="r">ยอดจริง</th><th class="r">${C.single ? "นาทีทำงาน" : "ชม.ผลิต"}</th><th class="r">เป้าตาม CT</th><th class="r">Eff%</th><th>รุ่น</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">ไม่มีข้อมูล</td></tr>`}</tbody>
      <tfoot><tr><td>รวม</td><td class="r">${n0(C.agg.sumAct)}</td><td></td><td class="r">${n1(C.agg.sumTgt)}</td><td class="r ${cls(C.agg.eff)}">${pc(C.agg.eff)}</td><td></td></tr></tfoot></table></div></div>`;
  }

  function forecastCard(C) {
    const f = C.fc;
    const etaTxt = !f.plan ? `<span class="muted">ยังไม่ได้ตั้งแผนวันนี้ (หน้า แผน / ผลผลิต)</span>`
      : !f.eta ? "–" : f.eta.done ? `<b class="ok">ครบแผนแล้ว 🎉</b>` : f.eta.never ? `<b class="ng">ไม่ทันแม้ทำ OT ถึง ${hm(f.otEnd || f.endN)}</b> ขาดประมาณ ${n0(f.eta.short)} ชิ้น` : `<b class="${f.eta.ot ? "warn" : "ok"}">${hm(f.eta.at)} น.</b> ${f.eta.ot ? "(ต้องทำ OT)" : "(ทันในเวลาปกติ)"}`;
    const pct = f.plan ? Math.min(1, f.pcsNow / f.plan) : null;
    const pct17 = f.plan && f.end17 != null ? Math.min(1, f.end17 / f.plan) : null;
    return `<div class="card mt h-fc"><div class="card-head"><h3>🔮 ประมาณการวันนี้ <span class="en">Forecast</span></h3><span class="muted s">คิดจากความเร็ว 60 นาทีล่าสุด ${n1(f.rateRecent)} กับเฉลี่ยทั้งวัน ${n1(f.rateDay)} ชิ้น/ชม.</span></div>
      <div class="h-fc-grid">
        <div class="h-fc-big"><span>คาดว่าจบกะ ${hm(f.endN)}</span><b class="mono">${n0(f.end17)}</b><small>ชิ้น · ตอนนี้ ${n0(f.pcsNow)} · เหลือเวลา ${n0(f.remN)} นาที</small></div>
        <div class="h-fc-big o"><span>ถ้าทำ OT ถึง ${f.otEnd ? hm(f.otEnd) : "–"}</span><b class="mono">${n0(f.end20)}</b><small>ชิ้น · OT ${n0(f.remOT)} นาที</small></div>
        <div class="h-fc-big c"><span>ถ้าเดินเต็ม CT ถึง ${hm(f.endN)}</span><b class="mono">${n0(f.capEnd)}</b><small>ชิ้น · CT ${n1(f.ctDom)} วิ (${esc(f.dom ? f.dom.short || f.dom.code : "")})</small></div>
        <div class="h-fc-plan"><span>แผนวันนี้</span><b class="mono">${f.plan ? n0(f.plan) : "–"}</b>
          ${f.plan ? `<div class="h-prog"><div class="now" style="width:${(pct * 100).toFixed(1)}%"></div><div class="fc" style="width:${(Math.max(0, (pct17 || 0) - pct) * 100).toFixed(1)}%"></div></div>` : ""}
          <small>จะครบแผนประมาณ: ${etaTxt}</small>${f.need != null && f.plan && f.pcsNow < f.plan ? `<small>ต้องเร่งเป็น <b>${n1(f.need)}</b> ชิ้น/ชม. ถึงจะครบใน ${hm(f.endN)}</small>` : ""}</div>
      </div></div>`;
  }

  function weekKey(s) { const d = parse(s); const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); return ymd(d); }
  function trendCard(C, legend) {
    const g = H.group, groups = {};
    C.days.forEach((x) => {
      const k = g === "day" ? x.date : g === "week" ? weekKey(x.date) : g === "month" ? x.date.slice(0, 7) : g === "quarter" ? x.date.slice(0, 4) + "-Q" + (Math.floor((Number(x.date.slice(5, 7)) - 1) / 3) + 1) : x.date.slice(0, 4);
      const o = groups[k] = groups[k] || { k, per: {}, act: 0, tgt: 0, plan: 0, days: 0, first: x.date };
      Object.entries(x.perModel || {}).forEach(([c, v]) => (o.per[c] = (o.per[c] || 0) + v));
      if (!x.empty) { o.act += x.R.sumAct; o.tgt += x.R.sumTgt; o.plan += x.planTotal || 0; if (x.total) o.days++; }
    });
    const today = A().API.ymd();
    const lab = (o) => g === "day" ? [thDate(o.k, { day: "numeric", month: "short" }), dow(o.k)] : g === "week" ? ["สัปดาห์ " + thDate(o.k, { day: "numeric", month: "short" }), o.days + " วัน"] : g === "month" ? [thDate(o.k + "-01", { month: "short", year: "2-digit" }), o.days + " วัน"] : [o.k.replace("-", " "), o.days + " วัน"];
    let list = Object.values(groups).sort((a, b) => a.k.localeCompare(b.k));
    // trim empty days at both ends; very long ranges also skip empty days in between
    const has = (o) => Object.keys(o.per).length || o.plan;
    while (list.length && !has(list[0])) list.shift();
    while (list.length && !has(list[list.length - 1])) list.pop();
    if (g === "day" && list.length > 62) list = list.filter(has);
    const bars = list.map((o) => { const [l, s] = lab(o); const e = o.tgt ? o.act / o.tgt : null; return { label: l, sub: s, per: o.per, eff: e, cls: cls(e), target: g === "day" && o.plan ? o.plan : 0, hl: o.k === today }; });
    const seg = [["day", "วัน"], ["week", "สัปดาห์"], ["month", "เดือน"], ["quarter", "ไตรมาส"], ["year", "ปี"]].map(([k, t]) => `<button class="${g === k ? "active" : ""}" data-g="${k}">${t}</button>`).join("");
    const T = C.agg, tot = Object.values(groups).reduce((t, o) => t + Object.values(o.per).reduce((a, v) => a + v, 0), 0);
    const proj = C.perDay ? `<div class="h-proj"><span>📈 ถ้าเดินแบบเฉลี่ยช่วงนี้ (${n0(C.perDay)} ชิ้น/วันทำงาน)</span><b>1 สัปดาห์ (${A().CFG.WORKDAYS_WEEK || 6} วัน) ≈ ${n0(C.perDay * (A().CFG.WORKDAYS_WEEK || 6))}</b><b>1 เดือน (${A().CFG.WORKDAYS_MONTH || 26} วัน) ≈ ${n0(C.perDay * (A().CFG.WORKDAYS_MONTH || 26))}</b>${C.best ? `<span>วันที่ดีที่สุด ${thDate(C.best.date)} · ${n0(C.best.total)} ชิ้น</span>` : ""}</div>` : "";
    return `<div class="card mt"><div class="card-head"><h3>แนวโน้มยอดผลิต <span class="en">Output trend</span> <span class="muted s">รวม ${n0(tot)} ชิ้น · Eff ${pc(T.eff)}</span></h3><div class="seg h-seg">${seg}</div></div>${legend}
      ${barChart(bars, C.mstat, { eff: true, sub: true, h: 320 })}${proj}
      <p class="h-note">แท่ง = ยอดผลิตแยกรุ่น · เส้นจุด = Eff% (แกนขวา, เส้นประเขียว = เป้า ${A().CFG.OEE_TARGET || 85}%) · ${g === "day" ? "เส้นประแดง = แผนของวันนั้น" : "รวมยอดตามช่วงที่เลือก"}</p></div>`;
  }

  function shareBlock(C) {
    const tot = C.agg.total, r = 52, Cc = 2 * Math.PI * r; let off = 0, s = "";
    if (!tot) s = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--panel-2)" stroke-width="20"/>`;
    C.mstat.forEach((m) => { if (!m.pcs) return; const f = m.pcs / tot; s += `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${m.color}" stroke-width="20" stroke-dasharray="${(Cc * f).toFixed(2)} ${Cc.toFixed(2)}" stroke-dashoffset="${(-Cc * off).toFixed(2)}" transform="rotate(-90 70 70)"/>`; off += f; });
    return `<div class="h-share"><svg viewBox="0 0 140 140">${s}<text x="70" y="68" text-anchor="middle" class="h-dv">${n0(tot)}</text><text x="70" y="86" text-anchor="middle" class="h-ds">ชิ้น</text></svg><div>${C.mstat.map((m) => `<div class="h-sh-row"><i class="sw" style="background:${m.color}"></i><b>${esc(m.short)}</b><div class="h-bar"><div style="width:${tot ? (m.pcs / tot * 100).toFixed(1) : 0}%;background:${m.color}"></div></div><span class="mono">${n0(m.pcs)} · ${tot ? pc(m.pcs / tot) : "–"}</span></div>`).join("")}</div></div>`;
  }
  function lossBlock(ag) {
    if (!ag.planned) return `<div class="empty">ยังไม่มีเวลาทำงานในช่วงนี้</div>`;
    const good = Math.min(ag.good ? ag.ideal * (ag.good / Math.max(ag.output, 1)) : 0, ag.planned), qual = Math.max(0, ag.ideal - good), speed = Math.max(0, ag.run - ag.ideal), down = ag.down;
    const tot = Math.max(ag.planned, 1);
    const seg = (c, v, t) => (v > 0.4 ? `<div class="h-lb ${c}" style="flex:${v.toFixed(2)}" title="${t} ${Math.round(v)} นาที">${v / tot > 0.14 ? `<span>${t} ${n0(v)}</span>` : ""}</div>` : "");
    return `<div class="h-lbar">${seg("good", good, "งานดี")}${seg("qual", qual, "เสีย")}${seg("speed", speed, "ช้า/หาย")}${seg("down", down, "หยุด")}</div>
      <div class="h-lleg"><span><i class="good"></i>เวลาผลิตงานดี <b>${n0(good)}</b> นาที</span><span><i class="speed"></i>ช้ากว่า CT / เวลาที่หายไป <b>${n0(speed)}</b></span><span><i class="down"></i>หยุดไลน์ Andon <b>${n0(down)}</b></span><span><i class="qual"></i>เสียเพราะงาน NG <b>${n0(qual)}</b></span></div>
      <p class="h-note">จากเวลาทำงานตามแผนรวม ${n0(ag.planned)} นาที (หักพักแล้ว) · ส่วนสีส้มคือเวลาที่ไลน์เดินแต่ได้ของน้อยกว่า CT ยังไม่มีใครระบุสาเหตุ ควรตามหาก่อน</p>`;
  }
  function downBlock(C) {
    const rows = Object.entries(C.byCat).sort((a, b) => b[1].min - a[1].min); if (!rows.length) return `<div class="empty">ไม่มีการแจ้งหยุดไลน์ในช่วงนี้</div>`;
    const max = rows[0][1].min || 1;
    return `<div class="h-par">${rows.map(([c, b]) => `<div class="h-par-row"><span>${esc(c)}</span><div class="h-bar"><div style="width:${(b.min / max * 100).toFixed(1)}%"></div></div><b class="mono">${n0(b.min)} น.</b><small class="muted">${b.n} ครั้ง</small></div>`).join("")}</div>
      <div class="table-wrap h-scroll mt-s"><table class="tbl h-tbl"><thead><tr><th>วัน</th><th>เวลา</th><th>สถานี</th><th>สาเหตุ</th><th>รายละเอียด</th><th class="r">นาที</th></tr></thead><tbody>${C.down.slice().reverse().map((x) => `<tr><td>${thDate(x.date)}</td><td class="mono">${esc(x.start)}–${esc(x.end || "…")}</td><td>${esc(x.station)}</td><td>${esc(x.category)}</td><td>${esc(x.detail || "")}</td><td class="r b">${n0(x.minutes)}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function planCard(C) {
    const rows = [];
    C.days.forEach((x) => { if (x.empty) return; const codes = new Set([...Object.keys(x.perModel), ...x.plans.map((p) => p.model)]); codes.forEach((c) => { const p = x.plans.find((q) => q.model === c); rows.push({ date: x.date, code: c, plan: p ? p.target : null, act: x.perModel[c] || 0 }); }); });
    if (!rows.length) return "";
    const tp = rows.reduce((t, r) => t + (r.plan || 0), 0), ta = rows.filter((r) => r.plan != null).reduce((t, r) => t + r.act, 0);
    return `<div class="card mt"><div class="card-head"><h3>แผนเทียบผลผลิตจริง <span class="en">Plan vs Actual</span></h3><span class="muted s">${tp ? `รวมแผน ${n0(tp)} · ทำได้ ${n0(ta)} (${pc(ta / tp)})` : "ยังไม่มีแผนในช่วงนี้"}</span></div>
      <div class="table-wrap h-scroll"><table class="tbl h-tbl"><thead><tr><th>วัน</th><th>รุ่น</th><th class="r">แผน</th><th class="r">ทำได้</th><th class="r">ส่วนต่าง</th><th style="width:30%">ความคืบหน้า</th></tr></thead><tbody>
      ${rows.reverse().map((r) => { const p = r.plan ? r.act / r.plan : null; return `<tr><td>${thDate(r.date)} <span class="muted">${dow(r.date)}</span></td><td><b>${esc(short(C, r.code))}</b></td><td class="r">${r.plan != null ? n0(r.plan) : '<span class="muted">ไม่มีแผน</span>'}</td><td class="r b">${n0(r.act)}</td><td class="r ${p == null ? "" : r.act >= r.plan ? "ok" : "ng"}">${p == null ? "–" : (r.act - r.plan > 0 ? "+" : "") + n0(r.act - r.plan)}</td><td>${p == null ? "" : `<div class="h-prog sm"><div class="now ${p >= 1 ? "full" : ""}" style="width:${Math.min(100, p * 100).toFixed(1)}%"></div></div><small class="mono">${pc(p)}</small>`}</td></tr>`; }).join("")}
      </tbody></table></div></div>`;
  }
  function filtered(C) {
    const q = H.q.trim().toLowerCase();
    return C.scans.filter((s) => (H.res === "ALL" || s.result === H.res) && (!q || [s.serial, s.name, s.remark, s.model, short(C, s.model), s.time, s.result].join(" ").toLowerCase().includes(q))).slice().reverse();
  }
  function logCard(C) {
    const all = filtered(C), pages = Math.max(1, Math.ceil(all.length / PAGE)); H.page = Math.min(H.page, pages - 1);
    const rows = all.slice(H.page * PAGE, H.page * PAGE + PAGE);
    return `<div class="card mt" id="hLog"><div class="card-head"><h3>รายการสแกนทั้งหมด <span class="en">Scan log</span></h3><span class="muted s">${n0(all.length)} รายการ</span></div>
      <div class="h-logbar no-print"><input class="input" id="hQ" placeholder="ค้นหา บาร์โค้ด / ชื่อ / หมายเหตุ / เวลา" value="${esc(H.q)}"><div class="seg">${["ALL", "OK", "NG"].map((r) => `<button class="${H.res === r ? "active" : ""}" data-r="${r}">${r === "ALL" ? "ทั้งหมด" : r}</button>`).join("")}</div></div>
      <div class="table-wrap"><table class="tbl h-tbl"><thead><tr><th>วัน</th><th>เวลา</th><th>รุ่น</th><th>บาร์โค้ด</th><th>ผล</th><th class="r">ชิ้น</th><th>ผู้สแกน</th><th>หมายเหตุ</th></tr></thead><tbody>
      ${rows.map((s) => `<tr><td>${thDate(s.date)}</td><td class="mono">${esc(s.time)}</td><td><i class="sw" style="background:${(C.models.find((m) => m.code === s.model) || {}).color || "#999"}"></i>${esc(short(C, s.model))}</td><td class="mono">${esc(s.serial)}</td><td><span class="chip ${s.result === "OK" ? "ok" : "ng"}">${esc(s.result)}</span></td><td class="r">${s.qty}</td><td>${esc(s.name)}</td><td>${esc(s.remark || "")}</td></tr>`).join("") || `<tr><td colspan="8" class="muted">ไม่พบรายการ</td></tr>`}
      </tbody></table></div>
      ${pages > 1 ? `<div class="h-pager no-print"><button class="btn btn-ghost" data-p="-1" ${H.page ? "" : "disabled"}>‹ ก่อนหน้า</button><span>หน้า ${H.page + 1} / ${pages}</span><button class="btn btn-ghost" data-p="1" ${H.page < pages - 1 ? "" : "disabled"}>ถัดไป ›</button></div>` : ""}</div>`;
  }

  // ------------------------------------------------------------ actions
  function setQuick(k) {
    const t = A().API.ymd(), d = parse(t);
    if (k === "today") H.from = H.to = t;
    else if (k === "yday") H.from = H.to = addDays(t, -1);
    else if (k === "7") { H.from = addDays(t, -6); H.to = t; }
    else if (k === "30") { H.from = addDays(t, -29); H.to = t; }
    else if (k === "month") { H.from = t.slice(0, 8) + "01"; H.to = t; }
    else if (k === "lmonth") { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1), b = new Date(d.getFullYear(), d.getMonth(), 0); H.from = ymd(a); H.to = ymd(b); }
    else if (k === "year") { H.from = t.slice(0, 4) + "-01-01"; H.to = t; }
    load();
  }
  function csv() {
    const C = H.calc; if (!C) return;
    const L = [["Date", "Time", "Model", "Result", "Qty", "Serial", "Name", "Remark"]].concat(C.scans.map((s) => [s.date, s.time, s.model, s.result, s.qty, s.serial, s.name, s.remark || ""]));
    L.push([], ["Daily summary"], ["Date", "PCS", "Target (CT)", "Eff%", "Plan", "Prod hours"]);
    C.work.forEach((x) => L.push([x.date, x.total, Math.round(x.R.sumTgt * 10) / 10, x.R.eff == null ? "" : Math.round(x.R.eff * 1000) / 10, x.planTotal || "", Math.round(x.R.prodMin / 6) / 10]));
    const text = L.map((r) => r.map((v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
    a.download = `PIU_History_${H.data.from}_${H.data.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function bind() {
    const root = $("#hist"); if (!root || root.dataset.bound) return; root.dataset.bound = "1";
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.q) setQuick(b.dataset.q);
      else if (b.dataset.g) { H.group = b.dataset.g; render(); }
      else if (b.dataset.r) { H.res = b.dataset.r; H.page = 0; render(); }
      else if (b.dataset.p) { H.page += Number(b.dataset.p); render(); $("#hLog") && $("#hLog").scrollIntoView({ block: "start" }); }
      else if (b.dataset.h === "go") { H.from = $("#hFrom").value || H.from; H.to = $("#hTo").value || H.from; H.model = $("#hModel").value; load(); }
      else if (b.dataset.h === "reload") load(true);
      else if (b.dataset.h === "csv") csv();
      else if (b.dataset.h === "pdf") A().exportPdfReport(H.data.from);
      else if (b.dataset.h === "eff") { H.showEff = !H.showEff; render(); }
    });
    root.addEventListener("change", (e) => { if (e.target.id === "hModel") { H.model = e.target.value; compute(); render(); } });
    root.addEventListener("input", (e) => {
      if (e.target.id !== "hQ") return; H.q = e.target.value; H.page = 0;
      clearTimeout(bind._t); bind._t = setTimeout(() => { const pos = e.target.selectionStart; const log = $("#hLog"); if (!log) return; const tmp = document.createElement("div"); tmp.innerHTML = logCard(H.calc); log.replaceWith(tmp.firstElementChild); const q = $("#hQ"); q.focus(); q.setSelectionRange(pos, pos); }, 200);
    });
  }
  function show() {
    bind();
    if (!H.data) load(); else { compute(); render(); }
    // live: refresh every minute while the page is open and the range includes today
    clearInterval(H.timer);
    H.timer = setInterval(() => { const { S, API } = A(); if (S.view !== "history") { clearInterval(H.timer); return; } if (H.data && H.data.to >= API.ymd() && H.data.from <= API.ymd() && !H.loading && document.activeElement && document.activeElement.id !== "hQ") load(true); }, 60000);
  }
  window.PIU_HIST = { show, state: H, build };
})();
