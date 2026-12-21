/* PIU Line · Dashboard ผู้บริหาร + โหมด TV
 * One live board for today: output vs plan, Eff%, OEE, speed, downtime, quality, hourly chart with forecast,
 * shift timeline, line status (8 stations + Andon), plan per model, stops, NG and the latest boxes.
 * โหมด TV = full screen 16:9 board for the management monitor: big text, auto refresh, screen kept awake,
 * no login prompt. A TV link (#tv=<key>, made by ADMIN) reads today's numbers without an employee login.
 * Numbers come from the same calculation as the history page (PIU_HIST.build) and the PDF report.
 */
(function () {
  "use strict";
  const COLORS = ["#4f46e5", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444"];
  const D = { hist: null, st: null, calc: null, at: 0, loading: false, err: "", cache: false, tv: false, timer: null, shown: {}, wake: null, idleT: null, ready: false };
  const REFRESH_MS = 30000;
  const $ = (s, r) => (r || document).querySelector(s);
  const A = () => window.PIU_APP;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n0 = (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-US"));
  const n1 = (v) => (v == null || isNaN(v) ? "–" : (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const pct = (v) => (v == null || isNaN(v) ? "–" : Math.round(v * 100) + "");
  const hm = (min) => String(Math.floor(min / 60) % 24).padStart(2, "0") + ":" + String(Math.floor(min % 60)).padStart(2, "0");
  const toSec = (t) => { const [h, m, s] = String(t || "0:0:0").split(":").map(Number); return (h || 0) * 3600 + (m || 0) * 60 + (s || 0); };
  const overlap = (iv, a, b) => iv.reduce((t, [x, y]) => t + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };
  const target = () => ((A() && A().CFG.OEE_TARGET) || 85) / 100;
  const cls = (e) => (e == null ? "" : e >= target() ? "ok" : e >= target() - 0.05 ? "warn" : "ng");
  const thDate = () => { try { return new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date()); } catch (e) { return new Date().toDateString(); } };
  const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };

  // ------------------------------------------------------------ data
  async function load() {
    const app = A(); if (!app) return;
    if (D.loading) { D.again = true; return; }
    const { API } = app, today = API.ymd();
    D.loading = true; paintStatus();
    const [h, s] = await Promise.allSettled([API.history(today, today), API.status("")]);
    D.loading = false;
    if (h.status === "fulfilled") {
      D.hist = h.value; D.err = ""; D.cache = !!h.value.fromCache; D.at = Date.now();
      if (s.status === "fulfilled") D.st = s.value;
      try { D.calc = window.PIU_HIST.build(D.hist, null); } catch (e) { D.err = "คำนวณไม่ได้: " + e.message; }
    } else {
      D.err = h.reason && h.reason.message || "โหลดไม่ได้";
    }
    render();
    if (D.again) { D.again = false; load(); }
  }

  // everything the widgets need, from the history calculation + live status
  function snap() {
    const app = A(), { API, S, CFG, shiftWindows } = app;
    const c = D.calc, today = API.ymd(), now = nowMin();
    const day = c ? c.days.find((x) => x.date === today) : null;
    const R = day && !day.empty ? day.R : null;
    const sw = day && !day.empty ? day.sw : shiftWindows({ plan: null, hourly: {} }, true);
    const win = sw.win, start = win[0][0];
    const fc = c ? c.fc : null;
    const color = {}; (c ? c.models : S.models).forEach((m, i) => (color[m.code] = m.color || COLORS[i % COLORS.length]));
    const short = (code) => { const m = (c ? c.models : S.models).find((x) => x.code === code); return (m && m.short) || code || "–"; };
    const ctOf = (code) => { const m = (c ? c.models : S.models).find((x) => x.code === code); return (m && m.ct) || (CFG.IDEAL_CT_SEC || {})[code] || 0; };
    const total = R ? R.total : 0, ng = R ? R.ngPcs : 0;
    const plans = day && day.plans ? day.plans : [];
    const plan = day ? day.planTotal || 0 : 0;
    const planMin = overlap(win, 0, 24 * 60), doneMin = overlap(win, 0, now);
    const planNow = plan && planMin ? plan * Math.min(1, doneMin / planMin) : null;
    // standard (CT) target up to now, the current hour counted by its minutes so far
    const tgtNow = R ? R.hours.reduce((t, h) => t + (h.target || 0), 0) : 0;
    const effLive = tgtNow ? total / tgtNow : null;
    const eff = R && R.eff != null ? R.eff : effLive;
    const list = day && day.list ? day.list : [];
    const okList = list.filter((s) => s.result === "OK");
    const last = list.length ? list[list.length - 1] : null;
    const models = (R ? R.models : []).map((m) => ({ code: m.code, short: m.short || short(m.code), color: color[m.code], pcs: m.pcs, ng: m.ng, ct: m.ct, actCt: m.actCt, eff: m.eff, avg: m.avg,
      plan: (plans.find((p) => p.model === m.code) || {}).target || 0 }));
    plans.forEach((p) => { if (!models.some((m) => m.code === p.model)) models.push({ code: p.model, short: short(p.model), color: color[p.model] || COLORS[models.length % COLORS.length], pcs: 0, ng: 0, ct: ctOf(p.model), plan: p.target }); });
    models.sort((a, b) => (b.pcs - a.pcs) || (b.plan - a.plan));
    const dom = models.find((m) => m.pcs) || models[0] || null;
    const ctDom = dom && dom.ct ? dom.ct : ctOf((S.models[0] || {}).code);
    const mst = c ? c.mstat.find((m) => dom && m.code === dom.code) : null;
    // hourly bars for the whole shift (future hours carry the forecast)
    const lastH = Math.max(Math.ceil(sw.endAll / 60) - 1, ...(R ? R.hours.map((h) => h.h) : [0]));
    const hours = [];
    for (let h = Math.floor(start / 60); h <= lastH; h++) {
      const r = R ? R.hours.find((x) => x.h === h) : null;
      const full = overlap(win, h * 60, h * 60 + 60);
      const isNow = now >= h * 60 && now < h * 60 + 60;
      const tFull = r && r.act && r.done ? r.target : ctDom ? Math.round(full * 60 / ctDom * 10) / 10 : 0;
      const eff = r && r.act ? (r.done ? r.eff : (r.target ? r.act / r.target : null)) : null;
      hours.push({ h, per: r ? r.per : {}, act: r ? r.act : 0, target: tFull, proj: fc && fc.proj ? fc.proj[h] || 0 : 0, eff, done: r ? r.done : h * 60 + 60 <= now, isNow, brk: full === 0 });
    }
    // Andon stops: today's list + open ones (an open stop shows its running minutes)
    const openA = ((D.st && D.st.andon) || []).map((a) => Object.assign({}, a, { open: true, minutes: Math.max(0, Math.round(now - app.toMin(a.start))) }));
    const stops = (day && day.down ? day.down : []).map((x) => { const o = openA.find((a) => a.id && a.id === x.id); return o || Object.assign({ open: false }, x); });
    openA.forEach((a) => { if (!stops.some((x) => x.id && x.id === a.id)) stops.push(a); });
    stops.sort((a, b) => app.toMin(a.start) - app.toMin(b.start));
    const downMin = stops.reduce((t, x) => t + (Number(x.minutes) || 0), 0);
    const byCat = {}; stops.forEach((x) => { const k = x.category || "ไม่ระบุ"; byCat[k] = (byCat[k] || 0) + (Number(x.minutes) || 0); });
    // line state
    const inWin = win.some(([a, b]) => now >= a && now < b);
    const lastOkMin = okList.length ? toSec(okList[okList.length - 1].time) / 60 : null;
    const idleLimit = Math.max(15, (ctDom || 300) * 3 / 60);
    let state;
    if (openA.length) state = { k: "stop", t: "หยุดไลน์", s: openA.map((a) => `${a.station} · ${a.category || "Andon"} ${a.minutes} นาที`).join("  •  ") };
    else if (now < start) state = { k: "off", t: "ยังไม่เริ่มกะ", s: "เริ่มงาน " + hm(start) };
    else if (now >= sw.endAll) state = { k: "off", t: "จบกะแล้ว", s: total ? `ยอดวันนี้ ${n0(total)} ชิ้น` : "ไม่มียอดผลิต" };
    else if (!inWin) state = { k: "brk", t: "พักเบรก", s: "กลับมาผลิต " + hm((win.find(([a]) => a > now) || [now])[0]) };
    else if (lastOkMin != null && now - lastOkMin <= idleLimit) state = { k: "run", t: "กำลังผลิต", s: `${short(okList[okList.length - 1].model)} · กล่องล่าสุด ${okList[okList.length - 1].time.slice(0, 5)}` };
    else state = { k: "idle", t: lastOkMin == null ? "รอชิ้นงานแรก" : "ไม่มีงานออก", s: lastOkMin == null ? "ยังไม่มีการสแกนแพ็ควันนี้" : `ไม่มีกล่องออกมา ${Math.round(now - lastOkMin)} นาที` };
    const sinceStart = Math.max(0, overlap(win, 0, now) / 60);
    return { app, S, CFG, today, now, day, R, sw, win, fc, total, ng, plan, plans, planNow, tgtNow, eff, effLive, models, dom, ctDom, mst, hours, stops, openA, downMin, byCat,
      list, okList, last, state, color, short, sinceStart, fpy: total + ng ? total / (total + ng) : null, O: R ? R.O : null, speed: R ? R.speed : null };
  }

  // ------------------------------------------------------------ pictures (SVG)
  function ring(v, o) {
    o = o || {}; const r = 42, C = 2 * Math.PI * r, f = v == null ? 0 : Math.max(0, Math.min(1, v));
    const col = o.color || (v == null ? "var(--db-mute)" : `var(--db-${cls(v) || "acc"})`);
    return `<svg viewBox="0 0 100 100" class="db-ring ${o.cls || ""}" aria-hidden="true"><circle cx="50" cy="50" r="${r}" class="db-ring-bg"/>
      <circle cx="50" cy="50" r="${r}" class="db-ring-fg" style="stroke:${col};stroke-dasharray:${(C * f).toFixed(1)} ${C.toFixed(1)}"/>
      ${o.tick != null ? (() => { const a = 2 * Math.PI * o.tick - Math.PI / 2; return `<line x1="${(50 + 37 * Math.cos(a)).toFixed(2)}" y1="${(50 + 37 * Math.sin(a)).toFixed(2)}" x2="${(50 + 49 * Math.cos(a)).toFixed(2)}" y2="${(50 + 49 * Math.sin(a)).toFixed(2)}" class="db-ring-tick"/>`; })() : ""}</svg>`;
  }
  function spark(vals, w, h) {
    if (!vals.length || vals.every((v) => !v)) return "";
    w = w || 120; h = h || 34; const max = Math.max(...vals, 1), st = vals.length > 1 ? w / (vals.length - 1) : w;
    const pts = vals.map((v, i) => [i * st, h - 3 - (h - 6) * v / max]);
    const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    return `<svg viewBox="0 0 ${w} ${h}" class="db-spark" preserveAspectRatio="none" aria-hidden="true"><path d="${d} L${w} ${h} L0 ${h}Z" class="db-spark-a"/><path d="${d}" class="db-spark-l"/></svg>`;
  }
  function niceStep(raw) { return [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((v) => raw / v <= 5) || 10000; }
  function hourChart(V, W, Ht, big) {
    const hs = V.hours; if (!hs.length) return `<div class="db-empty">ไม่มีข้อมูล</div>`;
    const fs = big ? Math.max(12, W / 70) : 11, L = fs * 3.4, Rr = 10, Tp = fs * 2.2, B = fs * 3.6;
    const tot = (b) => b.act;
    const raw = Math.max(...hs.map((b) => Math.max(tot(b) + (b.isNow || !b.done ? b.proj : 0), b.target || 0)), 4);
    const st = niceStep(raw * 1.1), max = Math.ceil(raw * 1.15 / st) * st;
    const step = (W - L - Rr) / hs.length, bw = Math.min(big ? 90 : 46, step * 0.62);
    const y = (v) => Tp + (Ht - Tp - B) * (1 - v / max);
    let g = "";
    for (let v = 0; v <= max + 1e-6; v += st) g += `<line x1="${L}" x2="${W - Rr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="db-grid"/><text x="${L - 6}" y="${(y(v) + fs * 0.35).toFixed(1)}" text-anchor="end" class="db-ax" style="font-size:${fs}px">${n0(v)}</text>`;
    let bars = "", tl = "";
    hs.forEach((b, i) => {
      const cx = L + step * i + step / 2, x0 = cx - bw / 2;
      if (b.brk) { bars += `<rect x="${x0}" y="${Tp}" width="${bw}" height="${Ht - Tp - B}" rx="6" class="db-brk"/><text x="${cx}" y="${(Tp + (Ht - Tp - B) / 2).toFixed(1)}" text-anchor="middle" class="db-brk-t" style="font-size:${fs}px">พัก</text>`; }
      let acc = 0;
      V.models.forEach((m) => {
        const v = b.per[m.code] || 0; if (!v) return;
        const y1 = y(acc + v), y0 = y(acc); acc += v;
        bars += `<rect x="${x0.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0 - y1).toFixed(1)}" rx="${acc === tot(b) ? 6 : 0}" fill="${m.color}" class="db-bar${b.isNow ? " now" : ""}"><title>${hm(b.h * 60)} ${esc(m.short)} ${v} ชิ้น</title></rect>`;
      });
      if (b.proj > 0.3 && !b.done) {
        const y1 = y(acc + b.proj), y0 = y(acc);
        bars += `<rect x="${x0.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0 - y1).toFixed(1)}" rx="6" class="db-proj"><title>คาดการณ์ ${n0(b.proj)} ชิ้น</title></rect>`;
        if (!acc) bars += `<text x="${cx}" y="${(y1 - fs * 0.5).toFixed(1)}" text-anchor="middle" class="db-projt" style="font-size:${fs * 0.9}px">~${n0(b.proj)}</text>`;
      }
      if (b.target && !b.brk) tl += `<line x1="${(x0 - bw * 0.14).toFixed(1)}" x2="${(x0 + bw * 1.14).toFixed(1)}" y1="${y(b.target).toFixed(1)}" y2="${y(b.target).toFixed(1)}" class="db-tgt"/>`;
      if (acc) bars += `<text x="${cx}" y="${(y(acc + (b.done ? 0 : b.proj > 0.3 ? b.proj : 0)) - fs * 0.5).toFixed(1)}" text-anchor="middle" class="db-val" style="font-size:${fs * 1.15}px">${n0(acc)}</text>`;
      const lbl = String(b.h).padStart(2, "0") + ":00";
      bars += `<text x="${cx}" y="${(Ht - B + fs * 1.4).toFixed(1)}" text-anchor="middle" class="db-ax${b.isNow ? " db-ax-now" : ""}" style="font-size:${fs}px">${step < fs * 3.6 ? String(b.h).padStart(2, "0") : lbl}</text>`;
      if (b.eff != null) bars += `<text x="${cx}" y="${(Ht - B + fs * 2.85).toFixed(1)}" text-anchor="middle" class="db-effc ${cls(b.eff)}" style="font-size:${fs * 0.95}px">${pct(b.eff)}%</text>`;
    });
    const nowX = (() => { const i = hs.findIndex((b) => b.isNow); return i < 0 ? null : L + step * i + step * ((V.now % 60) / 60); })();
    const nowL = nowX == null ? "" : `<line x1="${nowX.toFixed(1)}" x2="${nowX.toFixed(1)}" y1="${Tp - fs * 0.6}" y2="${Ht - B}" class="db-nowl"/><text x="${nowX.toFixed(1)}" y="${(Tp - fs * 0.9).toFixed(1)}" text-anchor="middle" class="db-nowt" style="font-size:${fs * 0.95}px">ตอนนี้</text>`;
    return `<svg viewBox="0 0 ${W} ${Ht}" class="db-chart" role="img" aria-label="ยอดผลิตรายชั่วโมงเทียบเป้า">${g}${bars}${tl}${nowL}</svg>`;
  }
  // shift timeline: working time, breaks, Andon stops and every packed box
  function timeline(V, W, big) {
    const app = V.app, sh = V.sw.sh, a0 = V.win[0][0];
    const a1 = Math.max(V.sw.endAll, ...V.okList.map((s) => toSec(s.time) / 60 + 5), app.toMin(sh.end || "17:00"));
    const Ht = big ? 64 : 58, fs = big ? Math.max(12, W / 80) : 10.5, top = 6, bh = Ht - fs * 2 - 10;
    const x = (m) => ((m - a0) / (a1 - a0)) * W;
    let s = `<rect x="0" y="${top}" width="${W}" height="${bh}" rx="8" class="db-tl-off"/>`;
    V.win.forEach(([a, b]) => (s += `<rect x="${x(a).toFixed(1)}" y="${top}" width="${(x(Math.min(b, a1)) - x(a)).toFixed(1)}" height="${bh}" class="db-tl-on"/>`));
    V.stops.forEach((p) => { const a = app.toMin(p.start), b = p.end ? app.toMin(p.end) : (p.open ? V.now : a + (Number(p.minutes) || 0)); if (b > a) s += `<rect x="${x(a).toFixed(1)}" y="${top}" width="${Math.max(2, x(b) - x(a)).toFixed(1)}" height="${bh}" class="db-tl-stop${p.open ? " open" : ""}"><title>${esc(p.station)} ${esc(p.category)} ${p.minutes} นาที</title></rect>`; });
    V.list.forEach((r) => { const m = toSec(r.time) / 60; s += `<line x1="${x(m).toFixed(1)}" x2="${x(m).toFixed(1)}" y1="${top + 4}" y2="${top + bh - 4}" stroke="${r.result === "NG" ? "var(--db-ng)" : V.color[r.model] || "var(--db-acc)"}" class="db-tl-box"/>`; });
    if (V.now > a0 && V.now < a1) s += `<line x1="${x(V.now).toFixed(1)}" x2="${x(V.now).toFixed(1)}" y1="1" y2="${top + bh + 3}" class="db-nowl"/>`;
    for (let h = Math.ceil(a0 / 60); h * 60 <= a1; h++) s += `<text x="${x(h * 60).toFixed(1)}" y="${Ht - 3}" text-anchor="${h * 60 - a0 < 20 ? "start" : a1 - h * 60 < 20 ? "end" : "middle"}" class="db-ax" style="font-size:${fs}px">${String(h).padStart(2, "0")}</text>`;
    return `<svg viewBox="0 0 ${W} ${Ht}" class="db-tl" role="img" aria-label="ไทม์ไลน์กะ">${s}</svg>`;
  }

  // ------------------------------------------------------------ widgets (shared by the page and TV)
  function kpiOutput(V) {
    const diff = V.planNow != null ? V.total - V.planNow : V.tgtNow ? V.total - V.tgtNow : null;
    const prog = V.plan ? V.total / V.plan : null;
    return `<div class="db-kpi k-out">
      <div class="db-kh"><span class="db-dot" style="background:var(--db-acc)"></span>ยอดผลิตวันนี้</div>
      <div class="db-big"><b data-count="${V.total}">${n0(V.total)}</b><small>ชิ้น</small></div>
      <div class="db-ks">${V.plan ? `แผน <b>${n0(V.plan)}</b>` : "ยังไม่ตั้งแผน"}${diff != null ? ` · เทียบเป้าถึงตอนนี้ <b class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${n0(diff)}</b>` : ""}</div>
      ${prog != null ? `<div class="db-prog"><i style="width:${Math.min(100, prog * 100).toFixed(1)}%"></i>${V.planNow != null ? `<em style="left:${Math.min(100, V.planNow / V.plan * 100).toFixed(1)}%"></em>` : ""}</div>` : ""}
    </div>`;
  }
  function kpiEff(V) {
    const R = V.R;
    return `<div class="db-kpi k-eff ${cls(V.eff)}">
      <div class="db-kh"><span class="db-dot"></span>ประสิทธิภาพ (Eff%)</div>
      <div class="db-kring">${ring(V.eff, { tick: target() })}<div><div class="db-big"><b>${pct(V.eff)}</b><small>%</small></div>
      <div class="db-ks">${R && R.sumTgt ? `${n0(R.sumAct)} / ${n0(R.sumTgt)} ชิ้น` : V.tgtNow ? `${n0(V.total)} / ${n0(V.tgtNow)} ชิ้น` : "ตาม CT มาตรฐาน"} · เป้า ${Math.round(target() * 100)}%</div></div></div>
    </div>`;
  }
  function kpiOee(V) {
    const O = V.O, bar = (k, v) => `<div class="db-apq"><span>${k}</span><div><i class="${cls(v)}" style="width:${v == null ? 0 : Math.min(100, v * 100).toFixed(1)}%"></i></div><b>${pct(v)}%</b></div>`;
    return `<div class="db-kpi k-oee ${cls(O && O.oee)}">
      <div class="db-kh"><span class="db-dot"></span>OEE</div>
      <div class="db-big"><b>${pct(O && O.oee)}</b><small>%</small></div>
      ${bar("A", O && O.A)}${bar("P", O && O.P)}${bar("Q", O && O.Q)}
    </div>`;
  }
  function kpiSpeed(V) {
    const vals = V.hours.filter((h) => h.done || h.isNow).map((h) => h.act);
    const ct = V.mst && V.mst.ctReal;
    return `<div class="db-kpi k-spd">
      <div class="db-kh"><span class="db-dot" style="background:#8b5cf6"></span>ความเร็วเฉลี่ย</div>
      <div class="db-big"><b>${V.speed == null ? "–" : n0(V.speed)}</b><small>ชิ้น/ชม.</small></div>
      <div class="db-ks">${ct ? `CT จริง <b>${n0(ct)}</b> วิ` : "CT จริง –"}${V.ctDom ? ` · มาตรฐาน ${n0(V.ctDom)} วิ` : ""}</div>
      ${spark(vals)}
    </div>`;
  }
  function kpiDown(V) {
    const top = Object.entries(V.byCat).sort((a, b) => b[1] - a[1])[0];
    return `<div class="db-kpi k-down ${V.openA.length ? "alarm" : V.downMin ? "warn" : "ok"}">
      <div class="db-kh"><span class="db-dot"></span>เวลาสูญเสีย (Andon)</div>
      <div class="db-big"><b>${n0(V.downMin)}</b><small>นาที</small></div>
      <div class="db-ks">${V.stops.length ? `${V.stops.length} ครั้ง${top ? " · มากสุด " + esc(top[0]) : ""}` : "ไม่มีการหยุดไลน์ ✓"}${V.openA.length ? ` · <b class="down">กำลังหยุด ${V.openA.length}</b>` : ""}</div>
    </div>`;
  }
  function kpiQual(V) {
    return `<div class="db-kpi k-q ${V.ng ? (V.fpy >= 0.98 ? "warn" : "ng") : "ok"}">
      <div class="db-kh"><span class="db-dot"></span>คุณภาพ (FPY)</div>
      <div class="db-big"><b>${V.fpy == null ? "–" : n1(V.fpy * 100)}</b><small>%</small></div>
      <div class="db-ks">NG <b class="${V.ng ? "down" : ""}">${n0(V.ng)}</b> ชิ้น${(D.st && D.st.kpi && D.st.kpi.ng) ? ` · NG ในไลน์ ${n0(D.st.kpi.ng)} ครั้ง` : ""}</div>
    </div>`;
  }
  function forecastCard(V, tv) {
    const fc = V.fc;
    const prog = V.plan ? V.total / V.plan : null;
    let eta = "";
    if (fc && fc.eta) eta = fc.eta.done ? `<div class="db-eta ok">🎉 ครบแผนแล้ว</div>` : fc.eta.never ? `<div class="db-eta ng">ไม่ทันแผนวันนี้ · ขาดราว ${n0(fc.eta.short)} ชิ้น</div>` : `<div class="db-eta ${fc.eta.ot ? "warn" : "ok"}">ครบแผนราว <b>${hm(fc.eta.at)}</b> น.${fc.eta.ot ? " (ต้องทำ OT)" : ""}</div>`;
    else if (V.plan && V.total >= V.plan) eta = `<div class="db-eta ok">🎉 ครบแผนแล้ว</div>`;
    return `<div class="db-card db-fc">
      <div class="db-ch"><h3>คาดการณ์ (Forecast)</h3><span class="db-sub">${fc && fc.rate ? `อัตราตอนนี้ ${n0(fc.rate)} ชิ้น/ชม.` : ""}</span></div>
      <div class="db-fc-body">
        <div class="db-fc-ring">${ring(prog, { color: "var(--db-acc)", cls: "big" })}<div class="db-fc-mid"><b>${prog == null ? "–" : Math.round(prog * 100) + "%"}</b><small>${V.plan ? `${n0(V.total)} / ${n0(V.plan)}` : "ยังไม่ตั้งแผน"}</small></div></div>
        <div class="db-fc-list">
          <div><span>จบกะ ${hm(fc ? fc.endN : 1020)}</span><b>${fc && fc.end17 != null ? n0(fc.end17) : "–"}</b><small>ชิ้น</small></div>
          ${fc && fc.otEnd ? `<div><span>ถ้าทำ OT ถึง ${hm(fc.otEnd)}</span><b>${fc.end20 != null ? n0(fc.end20) : "–"}</b><small>ชิ้น</small></div>` : ""}
          ${fc && fc.need != null && V.plan && V.total < V.plan ? `<div><span>ต้องทำให้ได้</span><b class="${fc.rate && fc.rate >= fc.need ? "up" : "down"}">${n0(fc.need)}</b><small>ชิ้น/ชม.</small></div>` : ""}
          ${!fc ? `<div class="db-muted">รอกล่องแรกของวันนี้ แล้วจะคาดการณ์ให้อัตโนมัติ</div>` : ""}
        </div>
      </div>
      ${eta}
    </div>`;
  }
  function stationStrip(V) {
    const app = V.app, stations = V.S.stations;
    const byST = {}; V.openA.forEach((a) => (byST[a.station] = a));
    const pack = app.API.PACK_ST;
    return `<div class="db-line">${stations.map((s, i) => {
      const a = byST[s.code], isPack = s.code === pack || i === stations.length - 1;
      const k = a ? "stop" : V.state.k === "run" ? "run" : V.state.k === "idle" || V.state.k === "stop" ? "idle" : V.state.k === "brk" ? "brk" : "off";
      return `<div class="db-st ${k}${isPack ? " pack" : ""}" title="${esc(s.name_th || s.code)}">
        <span class="db-st-c">${esc(s.code.replace("ST.", ""))}</span>
        <span class="db-st-n">${esc(isPack ? "แพ็ค" : (s.name_th || s.code).replace(/^สถานี\s*\d+\s*·?\s*/, "") || "สถานี")}</span>
        <span class="db-st-s">${a ? esc(a.category || "Andon") + " " + a.minutes + "′" : isPack ? n0(V.total) + " ชิ้น" : k === "run" ? "ผลิต" : k === "idle" ? "รอ" : k === "brk" ? "พัก" : "–"}</span>
      </div>`;
    }).join('<i class="db-st-arrow"></i>')}</div>`;
  }
  function modelsCard(V) {
    const rows = V.models.filter((m) => m.pcs || m.plan);
    return `<div class="db-card db-models"><div class="db-ch"><h3>ผลผลิตรายรุ่น / แผน</h3><span class="db-sub">${rows.length} รุ่น</span></div>
      ${rows.length ? rows.map((m) => {
        const p = m.plan ? m.pcs / m.plan : null;
        return `<div class="db-mrow"><div class="db-mn"><span class="db-sw" style="background:${m.color}"></span><b>${esc(m.short)}</b></div>
          <div class="db-mbar"><i style="width:${p == null ? (m.pcs ? 100 : 0) : Math.min(100, p * 100).toFixed(1)}%;background:${m.color}"></i></div>
          <div class="db-mv"><b>${n0(m.pcs)}</b>${m.plan ? `<small>/ ${n0(m.plan)}</small><em class="${p >= 1 ? "up" : ""}">${Math.round(p * 100)}%</em>` : ""}</div>
          <div class="db-ms">${m.actCt ? `CT เฉลี่ย ${n0(m.actCt)} วิ` : ""}${m.ct ? ` · มาตรฐาน ${n0(m.ct)} วิ` : ""}${m.ng ? ` · NG ${m.ng}` : ""}</div></div>`;
      }).join("") : `<div class="db-empty">ยังไม่มียอดและยังไม่ตั้งแผนวันนี้<br><small>ตั้งแผนได้ที่เมนู “แผน / ผลผลิต”</small></div>`}
    </div>`;
  }
  function stopsCard(V, max) {
    const rows = V.stops.slice().reverse().slice(0, max || 6);
    const cats = Object.entries(V.byCat).sort((a, b) => b[1] - a[1]); const cm = cats.length ? cats[0][1] || 1 : 1;
    return `<div class="db-card db-stops"><div class="db-ch"><h3>การหยุดไลน์ (Andon)</h3><span class="db-sub">${V.stops.length} ครั้ง · ${n0(V.downMin)} นาที</span></div>
      ${cats.length ? `<div class="db-par">${cats.slice(0, 4).map(([k, m]) => `<div class="db-prow"><span>${esc(k)}</span><div><i style="width:${(100 * m / cm).toFixed(1)}%"></i></div><b>${n0(m)}′</b></div>`).join("")}</div>` : ""}
      ${rows.length ? `<div class="db-ev">${rows.map((x) => `<div class="db-evr ${x.open ? "open" : ""}"><span class="db-evt">${esc(x.start)}${x.end ? "–" + esc(x.end) : ""}</span><span class="db-evs">${esc(x.station)}</span><span class="db-evd">${esc(x.category || "")}${x.detail ? " · " + esc(x.detail) : ""}</span><b>${x.open ? "กำลังหยุด " : ""}${n0(x.minutes)}′</b></div>`).join("")}</div>`
        : `<div class="db-empty ok">✓ ไม่มีการหยุดไลน์วันนี้</div>`}
    </div>`;
  }
  function ngCard(V) {
    const def = Object.entries((D.st && D.st.defects) || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const mx = def.length ? def[0][1] : 1;
    return `<div class="db-card db-ng"><div class="db-ch"><h3>ของเสีย (NG)</h3><span class="db-sub">${n0(V.ng)} ชิ้นที่แพ็ค</span></div>
      ${def.length ? `<div class="db-par ng">${def.slice(0, 5).map(([k, n]) => `<div class="db-prow"><span>${esc(k)}</span><div><i style="width:${(100 * n / mx).toFixed(1)}%"></i></div><b>${n}</b></div>`).join("")}</div>`
        : `<div class="db-empty ok">✓ ไม่มีบันทึกของเสียวันนี้</div>`}
    </div>`;
  }
  function feedCard(V, max) {
    const rows = V.list.slice().reverse().slice(0, max || 8);
    return `<div class="db-card db-feed"><div class="db-ch"><h3>กล่องล่าสุด</h3><span class="db-sub">${n0(V.okList.length)} กล่องวันนี้</span></div>
      ${rows.length ? rows.map((r, i) => `<div class="db-fr ${r.result === "NG" ? "ng" : ""}" style="--i:${i}"><span class="db-sw" style="background:${V.color[r.model] || "var(--db-acc)"}"></span><span class="db-frt">${esc(r.time.slice(0, 5))}</span><span class="db-frm">${esc(V.short(r.model))}</span><b>${r.result === "NG" ? "NG" : "+" + r.qty}</b></div>`).join("")
        : `<div class="db-empty">ยังไม่มีกล่องออกวันนี้</div>`}
    </div>`;
  }
  function banner(V) {
    const k = V.state.k, done = V.plan && V.total >= V.plan;
    return `<div class="db-banner ${k}${done && k !== "stop" ? " done" : ""}"><span class="db-pulse"></span><b>${esc(V.state.t)}</b><span class="db-bs">${esc(V.state.s)}</span>${done && k !== "stop" ? `<span class="db-done">🎉 ครบแผน ${n0(V.plan)} ชิ้นแล้ว</span>` : ""}</div>`;
  }
  const legend = (V) => `<div class="db-legend">${V.models.filter((m) => m.pcs).map((m) => `<span><i style="background:${m.color}"></i>${esc(m.short)}</span>`).join("")}<span><i class="tgt"></i>เป้า (CT)</span><span><i class="proj"></i>คาดการณ์</span></div>`;

  // ------------------------------------------------------------ normal page
  function render() {
    if (D.tv) renderTv();
    const root = $("#dash"); if (!root || !A() || A().S.view !== "dash") return;
    if (!D.calc && !D.err) { root.innerHTML = skeleton(); return; }
    if (!D.calc) { root.innerHTML = `<div class="db-wrap">${head()}<div class="db-card db-err">โหลดข้อมูลไม่ได้: ${esc(D.err)}<br><button class="btn btn-ghost" data-d="reload">ลองใหม่</button></div></div>`; return; }
    const V = snap();
    const w = Math.max(300, Math.min(1400, (root.clientWidth || 900) - 32));
    const cw = w > 980 ? Math.round(w * 0.64) - 20 : w - 2;
    root.innerHTML = `<div class="db-wrap">
      ${head(V)}
      ${banner(V)}
      <div class="db-kpis">${kpiOutput(V)}${kpiEff(V)}${kpiOee(V)}${kpiSpeed(V)}${kpiDown(V)}${kpiQual(V)}</div>
      <div class="db-row r2">
        <div class="db-card db-hour"><div class="db-ch"><h3>ยอดผลิตรายชั่วโมง เทียบเป้า</h3>${legend(V)}</div>${hourChart(V, cw, w < 560 ? 250 : 300, false)}
          <div class="db-tlw"><div class="db-tlh">ไทม์ไลน์กะ <span><i class="on"></i>เวลาทำงาน <i class="stop"></i>หยุดไลน์ <i class="box"></i>กล่องที่แพ็ค</span></div>${timeline(V, cw, false)}</div></div>
        ${forecastCard(V)}
      </div>
      <div class="db-card db-linec"><div class="db-ch"><h3>สถานะไลน์ ST.01 → แพ็ค</h3><span class="db-sub">${V.openA.length ? `<b class="down">Andon ${V.openA.length} จุด</b>` : "ทุกสถานีปกติ"}</span></div>${stationStrip(V)}</div>
      <div class="db-row r3">${modelsCard(V)}${stopsCard(V)}${ngCard(V)}${feedCard(V)}</div>
    </div>`;
    countUp(root);
  }
  function head(V) {
    const isAdmin = A() && A().S.user && A().API.normRole(A().S.user.role) === "ADMIN";
    return `<div class="db-head">
      <div class="db-title"><span class="db-logo">PIU</span><div><h2>Production Dashboard</h2><small>${esc((A() && A().CFG.LINE_NAME) || "PIU Line")} · ${esc(thDate())}</small></div>
        <span class="db-live ${D.cache ? "off" : ""}">${D.cache ? "OFFLINE" : "LIVE"}</span></div>
      <div class="db-acts">
        <span class="db-upd" id="dbUpd">${updText()}</span>
        <button class="btn btn-ghost db-b" data-d="reload" title="โหลดใหม่"><svg viewBox="0 0 24 24" class="ico"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>
        ${isAdmin ? `<button class="btn btn-ghost db-b" data-d="link" title="ลิงก์จอ TV"><svg viewBox="0 0 24 24" class="ico"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg><span>ลิงก์จอ TV</span></button>` : ""}
        <button class="btn btn-primary db-b" data-d="tv"><svg viewBox="0 0 24 24" class="ico"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg><span>โหมด TV</span></button>
      </div>
    </div>`;
  }
  function skeleton() {
    return `<div class="db-wrap">${head()}<div class="db-kpis">${"<div class='db-kpi db-skel'></div>".repeat(6)}</div><div class="db-row r2"><div class="db-card db-skel tall"></div><div class="db-card db-skel tall"></div></div></div>`;
  }
  function updText() {
    if (D.loading) return "กำลังอัปเดต…";
    if (!D.at) return "";
    const s = Math.round((Date.now() - D.at) / 1000);
    return "อัปเดต " + (s < 60 ? s + " วิที่แล้ว" : Math.round(s / 60) + " นาทีที่แล้ว");
  }
  function paintStatus() { document.querySelectorAll("#dbUpd, #tvUpd").forEach((e) => (e.textContent = updText())); }

  // numbers roll up to their new value (only when the value changed)
  function countUp(root) {
    root.querySelectorAll("[data-count]").forEach((el) => {
      const to = Number(el.dataset.count) || 0, key = el.closest(".tv") ? "tv" : "pg", from = D.shown[key] == null ? 0 : D.shown[key];
      D.shown[key] = to; if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const t0 = performance.now(), dur = 900;
      const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = n0(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }

  // ------------------------------------------------------------ TV mode
  function tvRoot() {
    let el = $("#tvMode");
    if (!el) {
      el = document.createElement("div"); el.id = "tvMode"; el.className = "tv" + (LSget("piu.tvDark", false) ? " dark" : "");
      el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Dashboard โหมด TV");
      document.body.appendChild(el);
      el.addEventListener("click", onTvClick);
      el.addEventListener("pointermove", wakeUi);
    }
    return el;
  }
  function openTv(fromLink) {
    D.tv = true; document.documentElement.classList.add("tv-on");
    const el = tvRoot(); el.hidden = false;
    renderTv(); wakeUi(); keepAwake();
    if (!fromLink) { const de = document.documentElement; if (de.requestFullscreen && !document.fullscreenElement) de.requestFullscreen().catch(() => {}); }
    startTimer();
    // a TV runs for days: reload every 6 hours to pick up a new web version
    clearTimeout(openTv._r); openTv._r = setTimeout(() => { if (D.tv && navigator.onLine) location.reload(); }, 6 * 3600000);
  }
  function closeTv() {
    D.tv = false; document.documentElement.classList.remove("tv-on");
    const el = $("#tvMode"); if (el) el.hidden = true;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    if (D.wake) { D.wake.release().catch(() => {}); D.wake = null; }
    if (/^#tv/.test(location.hash)) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* ignore */ } }
    clearTimeout(openTv._r);
    if (A()) { if (A().S.view !== "dash") stopTimerIfHidden(); else render(); }
  }
  async function keepAwake() {
    try { if ("wakeLock" in navigator && !D.wake) { D.wake = await navigator.wakeLock.request("screen"); D.wake.addEventListener("release", () => (D.wake = null)); } } catch (e) { /* not allowed: ignore */ }
  }
  function wakeUi() {
    const el = $("#tvMode"); if (!el) return;
    el.classList.remove("idle"); clearTimeout(D.idleT); D.idleT = setTimeout(() => el.classList.add("idle"), 3500);
  }
  function onTvClick(e) {
    const b = e.target.closest("[data-tv]"); wakeUi();
    if (!b) { const de = document.documentElement; if (de.requestFullscreen && !document.fullscreenElement) de.requestFullscreen().catch(() => {}); return; }
    const k = b.dataset.tv;
    if (k === "close") closeTv();
    else if (k === "full") { const de = document.documentElement; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else if (de.requestFullscreen) de.requestFullscreen().catch(() => {}); }
    else if (k === "theme") { const el = $("#tvMode"); el.classList.toggle("dark"); LSset("piu.tvDark", el.classList.contains("dark")); renderTv(); }
    else if (k === "reload") load();
  }
  function tvClock() {
    const d = new Date(), c = $("#tvClock"); if (!c) return;
    c.innerHTML = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}<small>${String(d.getSeconds()).padStart(2, "0")}</small>`;
  }
  function renderTv() {
    const el = tvRoot(); if (!D.tv) return;
    const vw = Math.max(800, window.innerWidth), vh = Math.max(450, window.innerHeight);
    const bar = `<div class="tv-top">
        <div class="tv-brand"><span class="db-logo">PIU</span><div><b>${esc((A() && A().CFG.LINE_NAME) || "PIU Line")} · Production Board</b><small>${esc(thDate())} · กะเช้า 08:00–17:00</small></div><span class="db-live ${D.cache ? "off" : ""}">${D.cache ? "OFFLINE" : "LIVE"}</span></div>
        <div class="tv-right"><span class="tv-upd" id="tvUpd">${updText()}</span><div class="tv-clock" id="tvClock"></div>
          <div class="tv-ctl"><button data-tv="reload" title="โหลดใหม่">⟳</button><button data-tv="theme" title="สลับสีพื้น">◐</button><button data-tv="full" title="เต็มจอ">⛶</button><button data-tv="close" title="ออกจากโหมด TV">✕</button></div></div>
      </div>`;
    if (!D.calc) {
      const auth = /เข้าสู่ระบบ|session/i.test(D.err || "");
      el.innerHTML = `<div class="tv-grid wait">${bar}<div class="tv-msg">${D.err ? (auth ? `<b>จอนี้ยังไม่มีสิทธิ์ดูข้อมูล</b><span>ให้ ADMIN เปิด Dashboard → “ลิงก์จอ TV” แล้วเปิดลิงก์นั้นบนเครื่องนี้ (ครั้งเดียว)<br>หรือเข้าสู่ระบบด้วยรหัสพนักงานก่อนเปิดโหมด TV</span>` : `<b>โหลดข้อมูลไม่ได้</b><span>${esc(D.err)} · จะลองใหม่อัตโนมัติ</span>`) : `<span class="tv-spin"></span><b>กำลังโหลดข้อมูลไลน์…</b>`}</div></div>`;
      tvClock(); return;
    }
    const V = snap();
    const chartW = Math.round(vw * 0.66), chartH = Math.round(vh * 0.3);
    const prog = V.plan ? V.total / V.plan : null;
    const diff = V.planNow != null ? V.total - V.planNow : V.tgtNow ? V.total - V.tgtNow : null;
    el.classList.toggle("alarm", V.state.k === "stop");
    el.innerHTML = `<div class="tv-grid">
      ${bar}
      ${banner(V)}
      <div class="tv-hero">
        <div class="tv-hero-ring">${ring(prog, { color: "var(--db-acc)", cls: "big", tick: V.planNow != null && V.plan ? V.planNow / V.plan : null })}
          <div class="tv-hero-mid"><small>ยอดผลิตวันนี้</small><b data-count="${V.total}">${n0(V.total)}</b><span>${V.plan ? `/ ${n0(V.plan)} ชิ้น` : "ชิ้น · ยังไม่ตั้งแผน"}</span></div></div>
        <div class="tv-hero-sub">${diff != null ? `<span class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "▲ +" : "▼ "}${n0(diff)}</span> เทียบเป้าถึงตอนนี้` : ""}${prog != null ? ` · <b>${Math.round(prog * 100)}%</b> ของแผน` : ""}</div>
      </div>
      <div class="tv-kpis">
        ${tile("ประสิทธิภาพ", pct(V.eff), "%", cls(V.eff), `เป้า ${Math.round(target() * 100)}%`)}
        ${tile("OEE", pct(V.O && V.O.oee), "%", cls(V.O && V.O.oee), V.O ? `A ${pct(V.O.A)} · P ${pct(V.O.P)} · Q ${pct(V.O.Q)}` : "–")}
        ${tile("ความเร็ว", V.speed == null ? "–" : n0(V.speed), "ชิ้น/ชม.", "", V.mst && V.mst.ctReal ? `CT จริง ${n0(V.mst.ctReal)} วิ` : V.ctDom ? `CT มาตรฐาน ${n0(V.ctDom)} วิ` : "")}
        ${tile("คาดการณ์จบกะ", V.fc && V.fc.end17 != null ? n0(V.fc.end17) : "–", "ชิ้น", V.fc && V.plan && V.fc.end17 != null ? (V.fc.end17 >= V.plan ? "ok" : "warn") : "", V.fc && V.fc.eta ? (V.fc.eta.done ? "ครบแผนแล้ว 🎉" : V.fc.eta.never ? `ไม่ทันแผน ขาด ~${n0(V.fc.eta.short)}` : `ครบแผน ~${hm(V.fc.eta.at)} น.`) : V.fc && V.fc.rate ? `อัตรา ${n0(V.fc.rate)} ชิ้น/ชม.` : "")}
        ${tile("หยุดไลน์", n0(V.downMin), "นาที", V.openA.length ? "ng alarm" : V.downMin ? "warn" : "ok", V.stops.length ? `${V.stops.length} ครั้ง` : "ไม่มีการหยุด ✓")}
        ${tile("คุณภาพ FPY", V.fpy == null ? "–" : n1(V.fpy * 100), "%", V.ng ? (V.fpy >= 0.98 ? "warn" : "ng") : "ok", `NG ${n0(V.ng)} ชิ้น`)}
      </div>
      <div class="tv-chart"><div class="db-ch"><h3>ยอดผลิตรายชั่วโมง เทียบเป้า</h3>${legend(V)}</div><div class="tv-chart-svg"></div><div class="tv-tl"></div></div>
      <div class="tv-side">${modelsCard(V)}${V.stops.length ? stopsCard(V, 3) : feedCard(V, 5)}</div>
      <div class="tv-line">${stationStrip(V)}</div>
    </div>`;
    // the chart is drawn at the real size of its box, so its text stays readable from across the room
    const box = $(".tv-chart-svg", el), tl = $(".tv-tl", el);
    const cw = Math.max(320, box.clientWidth || chartW);
    tl.innerHTML = timeline(V, cw, true);
    const ch = Math.max(160, box.clientHeight || chartH);
    box.innerHTML = hourChart(V, cw, ch, true);
    // second side card only when it has room to be read
    const sc = el.querySelectorAll(".tv-side .db-card")[1]; if (sc && sc.clientHeight < 150) sc.hidden = true;
    tvClock(); countUp(el);
  }
  const tile = (k, v, u, c, s) => `<div class="tv-tile ${c || ""}"><small>${k}</small><b>${v}<em>${u}</em></b><span>${s || ""}</span></div>`;

  // ------------------------------------------------------------ TV link (ADMIN)
  async function makeLink(revoke) {
    const { API, toast } = A();
    try {
      const r = await API.tvKey(revoke);
      const url = location.origin + location.pathname + "#tv=" + r.key;
      showLinkDlg(url, r.exp, r.revoked);
    } catch (e) {
      toast(/Unknown action/i.test(e.message) ? "ต้องวาง Code.gs ใหม่ แล้ว Deploy เป็น New version ก่อน จึงจะสร้างลิงก์จอ TV ได้" : "สร้างลิงก์ไม่ได้: " + e.message, "warn");
    }
  }
  function showLinkDlg(url, exp, revoked) {
    let dlg = $("#tvLinkDlg");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "tvLinkDlg"; dlg.className = "dlg"; document.body.appendChild(dlg); }
    let until = ""; try { until = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric" }).format(new Date(exp)); } catch (e) { /* ignore */ }
    dlg.innerHTML = `<div class="dlg-body">
      <h3 style="margin:0">📺 ลิงก์จอ TV</h3>
      <p class="muted" style="margin:0">เปิดลิงก์นี้บนเครื่องที่ต่อจอ TV ครั้งเดียว จอจะแสดง Dashboard เต็มจอ อัปเดตเองทุก 30 วินาที ไม่ต้องเข้าสู่ระบบ (ดูได้เฉพาะยอดของวันนี้ แก้ไขอะไรไม่ได้)${until ? ` · ใช้ได้ถึง ${esc(until)}` : ""}${revoked ? "<br><b>ลิงก์จอ TV เก่าทั้งหมดใช้ไม่ได้แล้ว</b>" : ""}</p>
      <textarea readonly class="db-linkbox" rows="3">${esc(url)}</textarea>
      <div class="db-dlg-acts"><button class="btn btn-primary" data-l="copy">คัดลอกลิงก์</button>${navigator.share ? `<button class="btn btn-ghost" data-l="share">ส่งลิงก์</button>` : ""}<button class="btn btn-ghost" data-l="revoke">ยกเลิกลิงก์เก่าทั้งหมด</button><button class="btn btn-ghost" data-l="close">ปิด</button></div>
    </div>`;
    dlg.onclick = async (e) => {
      const b = e.target.closest("[data-l]"); if (!b) { if (e.target === dlg) dlg.close(); return; }
      if (b.dataset.l === "copy") { try { await navigator.clipboard.writeText(url); A().toast("คัดลอกลิงก์แล้ว ✓", "ok"); } catch (x) { const t = $(".db-linkbox", dlg); t.select(); document.execCommand("copy"); A().toast("คัดลอกลิงก์แล้ว ✓", "ok"); } }
      else if (b.dataset.l === "share") navigator.share({ title: "PIU Dashboard จอ TV", url }).catch(() => {});
      else if (b.dataset.l === "revoke") { dlg.close(); makeLink(true); }
      else dlg.close();
    };
    if (!dlg.open) dlg.showModal();
  }

  // ------------------------------------------------------------ timers + wiring
  function startTimer() {
    clearInterval(D.timer);
    D.timer = setInterval(() => {
      if (!D.tv && (!A() || A().S.view !== "dash")) { clearInterval(D.timer); D.timer = null; return; }
      if (!document.hidden) load();
    }, REFRESH_MS);
  }
  function stopTimerIfHidden() { if (!D.tv && D.timer) { clearInterval(D.timer); D.timer = null; } }
  function show() {
    const root = $("#dash");
    if (root && !root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("click", (e) => {
        const b = e.target.closest("[data-d]"); if (!b) return;
        if (b.dataset.d === "reload") load();
        else if (b.dataset.d === "tv") openTv(false);
        else if (b.dataset.d === "link") makeLink(false);
      });
    }
    render();
    if (!D.at || Date.now() - D.at > 10000) load();
    startTimer();
  }
  // clock + "updated n s ago" + minutes of open stops tick every second without a reload
  setInterval(() => { tvClock(); paintStatus(); }, 1000);
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (D.tv || (A() && A().S.view === "dash")) render(); }, 200); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && D.tv) { keepAwake(); load(); } });
  document.addEventListener("keydown", (e) => { if (D.tv && e.key === "Escape" && !document.fullscreenElement) closeTv(); });

  // TV link: #tv (this device is logged in) or #tv=<key> (read-only key made by ADMIN, kept on this device)
  function fromHash() {
    const m = /^#tv(?:=([A-Za-z0-9._-]+))?$/.exec(location.hash || "");
    if (!m) return false;
    if (m[1]) LSset("piu.tvkey", m[1]);
    return true;
  }
  if (fromHash()) {
    const go = () => { openTv(true); if (window.PIU_APP) load(); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
    document.addEventListener("piu:ready", () => load());
  }
  window.addEventListener("hashchange", () => { if (fromHash() && !D.tv) { openTv(true); load(); } });

  window.PIU_DASH = { show, openTv, closeTv, load, state: D };
})();
