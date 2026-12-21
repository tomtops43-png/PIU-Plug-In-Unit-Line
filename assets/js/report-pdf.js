/* PIU Line · Production report (print to PDF)
 * build(D) returns a full HTML document; app.js prints it through a hidden frame.
 * D = { date, generated, user, line, shiftName, target, nowMin, isToday,
 *       win: [[startMin, endMin]...] (net working windows, breaks removed), otWin: [a, b] | null,
 *       models: [{ code, short, ct, plan, oee, report }], scans: [{ time, model, result, qty, remark, name, serial }] }
 */
(function () {
  "use strict";
  const COLORS = ["#4f46e5", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6", "#ef4444"];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n0 = (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-US"));
  const n1 = (v) => (v == null || isNaN(v) ? "–" : (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const pc = (v) => (v == null || isNaN(v) ? "–" : n1(v * 100) + "%");
  const toMin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const hh = (h) => String(h).padStart(2, "0") + ":00";
  const overlap = (iv, a, b) => iv.reduce((t, [x, y]) => t + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  const thDate = (ymd) => { try { const [y, m, d] = ymd.split("-").map(Number); return new Intl.DateTimeFormat(((window.PIU_I18N && PIU_I18N.locale) || "th-TH"), { day: "numeric", month: "short", year: "numeric" }).format(new Date(y, m - 1, d)); } catch (e) { return ymd; } };

  function calc(D) {
    const T = (D.target || 85) / 100;
    const cls = (e) => (e == null ? "" : e >= T ? "ok" : e >= T - 0.05 ? "near" : "bad");
    const models = D.models.map((m, i) => Object.assign({ color: COLORS[i % COLORS.length], pcs: 0, ng: 0, boxes: 0, hours: {} }, m));
    const byCode = {}; models.forEach((m) => (byCode[m.code] = m));
    const ok = D.scans.filter((s) => s.result === "OK" && byCode[s.model]);
    const hourly = {}; // h -> { code: pcs }
    ok.forEach((s) => {
      const h = Number(String(s.time).slice(0, 2)); const q = Math.max(1, Number(s.qty) || 1); const m = byCode[s.model];
      (hourly[h] = hourly[h] || {})[s.model] = (hourly[h][s.model] || 0) + q;
      m.pcs += q; m.boxes++; m.hours[h] = (m.hours[h] || 0) + q;
    });
    D.scans.filter((s) => s.result === "NG" && byCode[s.model]).forEach((s) => (byCode[s.model].ng += Math.max(1, Number(s.qty) || 1)));
    const total = models.reduce((t, m) => t + m.pcs, 0);
    const dom = models.slice().sort((a, b) => b.pcs - a.pcs)[0];
    const now = D.isToday ? D.nowMin : 24 * 60;
    const avail = (h) => overlap(D.win, h * 60, Math.min(h * 60 + 60, now));
    const fullAvail = (h) => overlap(D.win, h * 60, h * 60 + 60);
    // hours shown: every working hour up to now, plus any hour with scans
    const hs = new Set(Object.keys(hourly).map(Number));
    D.win.forEach(([a, b]) => { for (let h = Math.floor(a / 60); h * 60 < b; h++) if (h * 60 < now) hs.add(h); });
    const hours = [...hs].sort((a, b) => a - b).map((h) => {
      const per = hourly[h] || {}; const act = Object.values(per).reduce((t, v) => t + v, 0);
      const av = avail(h), done = h * 60 + 60 <= now;
      let target = 0;
      // mixed hour: pieces-weighted CT (time needed = sum of pcs x CT)
      if (act) { const ctw = Object.entries(per).reduce((t, [c, v]) => t + v * (byCode[c].ct || 0), 0) / act; if (ctw) target = av * 60 / ctw; }
      else if (dom && dom.ct) target = av * 60 / dom.ct;
      target = Math.round(target * 10) / 10;
      const eff = act && target ? act / target : null;
      return { h, per, act, av, full: fullAvail(h), done, target, eff, lost: eff == null ? null : Math.max(0, (1 - eff) * av), cls: cls(eff) };
    });
    const doneH = hours.filter((x) => x.done && x.act);
    const sumAct = doneH.reduce((t, x) => t + x.act, 0), sumTgt = doneH.reduce((t, x) => t + x.target, 0);
    const prodH = hours.filter((x) => x.act);
    const prodMin = prodH.reduce((t, x) => t + x.av, 0);
    const otMin = D.otWin ? prodH.reduce((t, x) => t + overlap(D.win.filter(([a]) => a >= D.otWin[0]), x.h * 60, Math.min(x.h * 60 + 60, now)), 0) : 0;
    models.forEach((m) => {
      const hrs = hours.filter((x) => x.per[m.code]);
      // share of the hour by standard time (pcs x CT), so a slow model in a mixed hour gets its fair share
      m.prodMin = hrs.reduce((t, x) => { const tot = Object.entries(x.per).reduce((a, [c, v]) => a + v * (byCode[c].ct || 1), 0); return t + x.av * (x.per[m.code] * (m.ct || 1)) / (tot || 1); }, 0);
      m.avg = m.prodMin ? m.pcs / (m.prodMin / 60) : null;
      m.best = hrs.reduce((t, x) => Math.max(t, x.per[m.code]), 0);
      m.cap = m.ct ? 3600 / m.ct : null;
      m.actCt = m.pcs ? m.prodMin * 60 / m.pcs : null;
      m.eff = m.cap && m.avg ? m.avg / m.cap : null;
      m.hourCount = hrs.length;
    });
    // overall OEE from the per-model OEE (same shift windows; stops counted once)
    const os = models.map((m) => m.oee).filter(Boolean);
    let O = null;
    if (os.length && os.some((o) => o.planned)) {
      // one line window: the longest planned time (a model running into OT makes the whole line's window longer)
      const planned = Math.max(...os.map((o) => o.planned || 0)), down = Math.max(...os.map((o) => o.down || 0)), run = Math.max(0, planned - down);
      const ideal = os.reduce((t, o) => t + (o.ideal || 0), 0), idealGood = os.reduce((t, o) => t + (o.idealGood || 0), 0);
      const output = os.reduce((t, o) => t + (o.output || 0), 0), good = os.reduce((t, o) => t + (o.good || 0), 0);
      const A = planned ? run / planned : null, P = run && ideal ? ideal / run : (run ? 0 : null), Q = output ? good / output : null;
      O = { planned, down, run, ideal, idealGood, output, good, A, P, Q, oee: A != null && P != null && Q != null ? A * P * Q : null,
        loss: { down, speed: Math.max(0, run - ideal), quality: Math.max(0, ideal - idealGood), good: Math.min(idealGood, planned) } };
    }
    // downtime: one list for the line (a row may appear in several model reports)
    const seen = {}, stops = [];
    models.forEach((m) => (((m.report || {}).downtime || {}).list || []).forEach((x) => { const k = x.id || x.station + x.start; if (!seen[k]) { seen[k] = 1; stops.push(x); } }));
    stops.sort((a, b) => toMin(a.start) - toMin(b.start));
    const byCat = {};
    stops.forEach((x) => { const c = x.category || "ไม่ระบุ"; const b = byCat[c] = byCat[c] || { n: 0, min: 0 }; b.n++; b.min += Number(x.minutes) || 0; });
    const downMin = Object.values(byCat).reduce((t, b) => t + b.min, 0);
    const defects = {};
    models.forEach((m) => Object.entries((m.report || {}).defects || {}).forEach(([k, v]) => (defects[k] = (defects[k] || 0) + v)));
    const ngPcs = models.reduce((t, m) => t + m.ng, 0);
    return { T, cls, models, total, hours, sumAct, sumTgt, eff: sumTgt ? sumAct / sumTgt : null, prodMin, otMin, normMin: prodMin - otMin,
      speed: prodMin ? total / (prodMin / 60) : null, O, stops, byCat, downMin, defects, ngPcs, boxes: ok.length, active: models.filter((m) => m.pcs) };
  }

  // ---------- pictures (inline SVG so they print sharp) ----------
  function gauge(v, T) {
    const r = 74, C = Math.PI * r, f = v == null ? 0 : Math.max(0, Math.min(1, v));
    const col = v == null ? "#94a3b8" : v >= T ? "#10b981" : v >= T - 0.05 ? "#f59e0b" : "#ef4444";
    const ta = Math.PI * (1 - T), tx = 100 + r * Math.cos(ta), ty = 96 - r * Math.sin(ta);
    return `<svg viewBox="0 0 200 118" class="gauge"><defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="${col}" stop-opacity=".55"/><stop offset="1" stop-color="${col}"/></linearGradient></defs>
      <path d="M26 96 A74 74 0 0 1 174 96" fill="none" stroke="#e8ebf5" stroke-width="16" stroke-linecap="round"/>
      <path d="M26 96 A74 74 0 0 1 174 96" fill="none" stroke="url(#gg)" stroke-width="16" stroke-linecap="round" stroke-dasharray="${(C * f).toFixed(1)} ${C.toFixed(1)}"/>
      <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="5" fill="#fff" stroke="#0f172a" stroke-width="2"/>
      <text x="100" y="86" text-anchor="middle" class="g-val" fill="${col}">${v == null ? "–" : n1(v * 100)}<tspan class="g-pc">%</tspan></text>
      <text x="100" y="110" text-anchor="middle" class="g-sub">OEE · เป้า ${Math.round(T * 100)}%</text></svg>`;
  }
  function ring(v, col, label) {
    const r = 26, C = 2 * Math.PI * r, f = v == null ? 0 : Math.max(0, Math.min(1, v));
    return `<div class="ring"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="#eef0f7" stroke-width="7"/>
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(C * f).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 32 32)"/>
      <text x="32" y="36" text-anchor="middle" class="r-val">${v == null ? "–" : Math.round(v * 100)}</text></svg><b>${label}</b></div>`;
  }
  function hourChart(R) {
    const H = R.hours; if (!H.length) return `<div class="empty">ยังไม่มีข้อมูลการสแกนในวันนี้</div>`;
    const W = 720, Ht = 250, L = 38, Rr = 10, Tp = 26, B = 34;
    const raw = Math.max(...H.map((x) => Math.max(x.act, x.target)), 1);
    const stepV = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((v) => raw / v <= 5) || 1000;
    const max = Math.ceil(raw * 1.12 / stepV) * stepV;
    const step = (W - L - Rr) / H.length, bw = Math.min(46, step * 0.62);
    const y = (v) => Tp + (Ht - Tp - B) * (1 - v / max);
    let g = "";
    for (let v = 0; v <= max + 0.01; v += stepV) { g += `<line x1="${L}" x2="${W - Rr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/><text x="${L - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" class="ax">${Math.round(v)}</text>`; }
    let bars = "", tline = "", lbl = "";
    H.forEach((x, i) => {
      const cx = L + step * i + step / 2; let acc = 0;
      R.models.forEach((m) => {
        const v = x.per[m.code] || 0; if (!v) return;
        const y0 = y(acc), y1 = y(acc + v); acc += v;
        bars += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, y0 - y1).toFixed(1)}" fill="${m.color}" rx="${acc === x.act ? 5 : 0}"/>`;
        if (y0 - y1 > 15) bars += `<text x="${cx.toFixed(1)}" y="${((y0 + y1) / 2 + 4).toFixed(1)}" text-anchor="middle" class="in">${v}</text>`;
      });
      if (x.act) lbl += `<text x="${cx.toFixed(1)}" y="${(y(x.act) - 6).toFixed(1)}" text-anchor="middle" class="top ${x.cls}">${x.act}</text>`;
      if (x.target) tline += `${tline ? "L" : "M"}${(cx - step / 2 + 2).toFixed(1)} ${y(x.target).toFixed(1)} L${(cx + step / 2 - 2).toFixed(1)} ${y(x.target).toFixed(1)} `;
      lbl += `<text x="${cx.toFixed(1)}" y="${Ht - B + 16}" text-anchor="middle" class="ax">${hh(x.h)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${Ht}" class="chart">${g}${bars}<path d="${tline}" class="tline"/>${lbl}</svg>`;
  }
  function donut(R) {
    const tot = R.total; const r = 46, C = 2 * Math.PI * r; let off = 0, s = "";
    if (!tot) s = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#eef0f7" stroke-width="18"/>`;
    R.models.forEach((m) => { if (!m.pcs) return; const f = m.pcs / tot; s += `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${m.color}" stroke-width="18" stroke-dasharray="${(C * f).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-C * off).toFixed(2)}" transform="rotate(-90 60 60)"/>`; off += f; });
    return `<svg viewBox="0 0 120 120" class="donut">${s}<text x="60" y="58" text-anchor="middle" class="d-val">${n0(tot)}</text><text x="60" y="74" text-anchor="middle" class="d-sub">ชิ้น</text></svg>`;
  }
  function lossBar(O) {
    if (!O) return "";
    const tot = Math.max(O.planned, 1), L = O.loss;
    const seg = (cls, v, label) => (v > 0.4 ? `<div class="lb-seg ${cls}" style="flex:${v.toFixed(2)}">${v / tot > 0.12 ? `<span>${label} ${Math.round(v)} น.</span>` : ""}</div>` : "");
    return `<div class="lossbar">${seg("good", L.good, "เวลาผลิตงานดี")}${seg("qual", L.quality, "เสียคุณภาพ")}${seg("speed", L.speed, "ช้ากว่า CT")}${seg("down", L.down, "หยุดไลน์")}</div>
      <div class="lb-legend"><span><i class="good"></i>เวลาผลิตงานดี ${Math.round(L.good)} นาที</span><span><i class="qual"></i>เสียคุณภาพ ${Math.round(L.quality)}</span><span><i class="speed"></i>ช้ากว่า CT / เวลาที่หายไป ${Math.round(L.speed)}</span><span><i class="down"></i>หยุดไลน์ (Andon) ${Math.round(L.down)}</span><span class="muted">จากเวลาทำงานตามแผน ${Math.round(O.planned)} นาที</span></div>`;
  }

  const STATUS = { ok: "ถึงเป้า", near: "ใกล้เป้า", bad: "ต่ำกว่าเป้า" };
  const pill = (c) => (c ? `<span class="pill ${c}">${STATUS[c]}</span>` : `<span class="muted">–</span>`);

  function build(D) {
    const R = calc(D), T = R.T, O = R.O;
    const kpi = (label, val, unit, tone, sub) => `<div class="kpi ${tone || ""}"><div class="k-lbl">${label}</div><div class="k-val">${val}</div><div class="k-unit">${unit}${sub ? ` · ${sub}` : ""}</div></div>`;
    const legend = R.models.map((m) => `<span><i style="background:${m.color}"></i>${esc(m.short || m.code)}</span>`).join("") + `<span><i class="dash"></i>เป้าหมายรายชั่วโมง</span>`;
    const hourRows = R.hours.map((x) => `<tr class="${x.act ? "" : "dim"}"><td class="c mono">${hh(x.h)}</td><td class="r b">${x.act || "–"}</td><td class="r">${x.target ? n1(x.target) : "–"}</td>
      <td class="r ${x.act && x.target ? (x.act - x.target >= 0 ? "pos" : "neg") : ""}">${x.act && x.target ? (x.act - x.target > 0 ? "+" : "") + n1(x.act - x.target) : "–"}</td>
      <td class="r b ${x.cls}">${pc(x.eff)}</td><td class="r">${x.lost == null ? "–" : Math.round(x.lost)}</td><td class="c">${x.act ? pill(x.cls) : `<span class="muted">${x.done ? "ไม่มีสแกน" : "–"}</span>`}${x.done ? "" : x.act ? ' <span class="muted s">(ยังไม่ครบชม.)</span>' : ""}</td>
      <td>${Object.entries(x.per).map(([c, v]) => { const m = R.models.find((q) => q.code === c); return `<span class="chip"><i style="background:${m.color}"></i>${esc(m.short || c)} ${v}</span>`; }).join(" ") || '<span class="muted">–</span>'}</td></tr>`).join("");
    const modelRows = R.models.map((m) => {
      const p = m.plan, diff = p ? m.pcs - p.target : null;
      return `<tr><td><span class="sw" style="background:${m.color}"></span><b>${esc(m.short || m.code)}</b><div class="muted s mono">${esc(m.code)}</div></td>
        <td class="r b">${n0(m.pcs)}</td><td class="r">${R.total ? pc(m.pcs / R.total) : "–"}</td><td class="r">${n0(m.boxes)}</td><td class="r">${p ? n0(p.target) : "–"}</td>
        <td class="r ${diff == null ? "" : diff >= 0 ? "pos" : "neg"}">${diff == null ? "–" : (diff > 0 ? "+" : "") + n0(diff)}</td><td class="r">${p && p.target ? pc(m.pcs / p.target) : "–"}</td>
        <td class="r">${n1(m.avg)}</td><td class="r ${m.ng ? "neg" : ""}">${n0(m.ng)}</td></tr>`;
    }).join("");
    const oeeRows = R.models.map((m) => { const o = m.oee || {}; return `<tr><td><span class="sw" style="background:${m.color}"></span><b>${esc(m.short || m.code)}</b></td>
      <td class="r">${n1(m.ct)}</td><td class="r">${n0(o.output)}</td><td class="r">${n0(o.good)}</td><td class="r">${n1(o.ideal)}</td><td class="r">${O && O.run ? pc((o.ideal || 0) / O.run) : "–"}</td><td class="r ${R.cls(o.Q)}">${pc(o.Q)}</td></tr>`; }).join("");
    const capRows = R.models.map((m) => `<tr><td><span class="sw" style="background:${m.color}"></span><b>${esc(m.short || m.code)}</b></td><td class="r">${n1(m.ct)} วินาที</td><td class="r">${n1(m.cap)}</td>
      <td class="r b">${n1(m.avg)}</td><td class="r">${m.best || "–"}</td><td class="r">${m.actCt ? n1(m.actCt) + " วินาที" : "–"}</td><td class="r b ${R.cls(m.eff)}">${pc(m.eff)}</td>
      <td>${m.cap && ((m.best && m.best > m.cap * 1.02) || (m.eff && m.eff > 1.02)) ? '<span class="pill near">เร็วกว่า CT ในชีต · ควรจับเวลาใหม่</span>' : m.pcs ? '<span class="muted">ตรงกับ CT ในชีต</span>' : '<span class="muted">ไม่ได้ผลิต</span>'}</td></tr>`).join("");
    const catRows = Object.entries(R.byCat).sort((a, b) => b[1].min - a[1].min).map(([c, b]) => `<tr><td>${esc(c)}</td><td class="r">${b.n}</td><td class="r b neg">${Math.round(b.min)}</td>
      <td class="r">${R.downMin ? pc(b.min / R.downMin) : "–"}</td><td class="r">${n1(b.min / b.n)}</td><td class="r">${R.prodMin ? pc(b.min / R.prodMin) : "–"}</td></tr>`).join("");
    const stopRows = R.stops.map((x) => `<tr><td class="c mono">${esc(x.start)}</td><td class="c mono">${esc(x.end || "ยังไม่ปิด")}</td><td class="c">${esc(x.station)}</td><td>${esc(x.category)}</td><td>${esc(x.detail || "")}</td><td class="r b">${Math.round(Number(x.minutes) || 0)}</td><td>${esc(x.by || "")}${x.closedBy ? " → " + esc(x.closedBy) : ""}</td></tr>`).join("");
    const defRows = Object.entries(R.defects).sort((a, b) => b[1] - a[1]);
    const defMax = defRows.length ? defRows[0][1] : 1;
    const scanRows = D.scans.slice().sort((a, b) => String(a.time).localeCompare(String(b.time))).map((s, i) => `<tr class="${s.result === "NG" ? "ngrow" : ""}"><td class="c muted">${i + 1}</td><td class="c mono">${esc(s.time)}</td><td>${esc((R.models.find((m) => m.code === s.model) || {}).short || s.model)}</td><td class="mono">${esc(s.serial)}</td><td class="c"><span class="pill ${s.result === "OK" ? "ok" : "bad"}">${esc(s.result)}</span></td><td class="r">${esc(s.qty)}</td><td>${esc(s.name)}</td><td>${esc(s.remark || "")}</td></tr>`).join("");
    const shareRows = R.models.map((m) => `<div class="share"><span class="sw" style="background:${m.color}"></span><b>${esc(m.short || m.code)}</b><div class="bar"><div style="width:${R.total ? (m.pcs / R.total * 100).toFixed(1) : 0}%;background:${m.color}"></div></div><span class="mono">${n0(m.pcs)} ชิ้น · ${R.total ? pc(m.pcs / R.total) : "–"}</span></div>`).join("");
    const title = `PIU-Production-Report_${D.date}`;
    const insight = [];
    if (R.eff != null) insight.push(`ประสิทธิภาพชั่วโมงที่ครบแล้ว <b class="${R.cls(R.eff)}">${pc(R.eff)}</b> เทียบเป้า ${Math.round(T * 100)}%`);
    const worst = R.hours.filter((x) => x.done && x.eff != null).sort((a, b) => a.eff - b.eff)[0];
    if (worst) insight.push(`ชั่วโมงที่ต่ำสุด <b>${hh(worst.h)}</b> ได้ ${worst.act}/${n1(worst.target)} ชิ้น (${pc(worst.eff)})`);
    const best = R.hours.filter((x) => x.done && x.eff != null).sort((a, b) => b.eff - a.eff)[0];
    if (best && best !== worst) insight.push(`ชั่วโมงที่ดีที่สุด <b>${hh(best.h)}</b> ได้ ${best.act} ชิ้น (${pc(best.eff)})`);
    if (O && O.loss) { const L = O.loss; const big = [["หยุดไลน์", L.down], ["ช้ากว่า CT / เวลาที่หายไป", L.speed], ["งานเสีย", L.quality]].sort((a, b) => b[1] - a[1])[0]; if (big[1] > 0.5) insight.push(`เวลาที่เสียมากที่สุด: <b>${big[0]}</b> ${Math.round(big[1])} นาที`); }
    if (R.ngPcs) insight.push(`งาน NG <b class="bad">${R.ngPcs}</b> ชิ้น`);

    return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<style>
@page { size: A4; margin: 12mm 11mm 14mm;
  @bottom-left { content: "PIU Line · รายงานนี้สร้างอัตโนมัติจากระบบสแกนกล่องแพ็ค"; font: 500 8pt 'IBM Plex Sans Thai', sans-serif; color: #94a3b8; }
  @bottom-right { content: "หน้า " counter(page) " / " counter(pages); font: 600 8pt 'IBM Plex Sans Thai', sans-serif; color: #64748b; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; background: #fff; }
body { font-family: 'IBM Plex Sans Thai', 'Sarabun', 'Tahoma', sans-serif; color: #0f172a; font-size: 9.5pt; line-height: 1.45; }
.mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
.muted { color: #64748b; } .s { font-size: 8pt; } .b { font-weight: 700; }
.ok { color: #059669; } .near { color: #d97706; } .bad, .neg { color: #dc2626; } .pos { color: #059669; }
/* hero */
.hero { position: relative; overflow: hidden; border-radius: 18px; padding: 18px 22px 16px; color: #fff;
  background: radial-gradient(circle at 92% -20%, rgba(56,189,248,.55), transparent 45%), radial-gradient(circle at 10% 130%, rgba(16,185,129,.45), transparent 45%), linear-gradient(120deg, #0b1437 0%, #1e2a78 55%, #3b4fd8 100%); }
.hero::after { content: ""; position: absolute; inset: 0; background-image: linear-gradient(rgba(255,255,255,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.06) 1px, transparent 1px); background-size: 22px 22px; }
.hero > * { position: relative; z-index: 1; }
.h-top { display: flex; align-items: center; gap: 14px; }
.logo { width: 46px; height: 46px; border-radius: 13px; background: linear-gradient(135deg, #38bdf8, #6366f1); display: grid; place-items: center; font: 700 15px 'JetBrains Mono', monospace; letter-spacing: .5px; box-shadow: 0 6px 18px rgba(56,189,248,.45); }
.h-title { font-size: 21pt; font-weight: 700; line-height: 1.05; letter-spacing: -.3px; }
.h-title small { display: block; font-size: 9.5pt; font-weight: 500; opacity: .8; letter-spacing: 0; margin-top: 3px; }
.h-gen { margin-left: auto; text-align: right; font-size: 8.5pt; opacity: .85; } .h-gen b { display: block; font-size: 11pt; opacity: 1; }
.filters { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 14px; }
.filters div { background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); border-radius: 10px; padding: 6px 10px; font-size: 8pt; }
.filters b { display: block; font-size: 10pt; }
.criteria { margin: 10px 0 0; padding: 7px 12px; border-radius: 10px; background: #f1f4ff; border: 1px solid #dfe5ff; font-size: 8.5pt; color: #334155; }
.criteria .ok, .criteria .near, .criteria .bad { font-weight: 700; }
/* sections */
h2 { display: flex; align-items: center; gap: 10px; font-size: 12.5pt; margin: 18px 0 9px; break-after: avoid; }
h2 .no { width: 24px; height: 24px; border-radius: 8px; background: linear-gradient(135deg, #4f46e5, #06b6d4); color: #fff; display: grid; place-items: center; font: 700 10pt 'JetBrains Mono', monospace; }
h2 .en { font-size: 9pt; color: #64748b; font-weight: 500; }
h2::after { content: ""; flex: 1; height: 2px; background: linear-gradient(90deg, #c7d2fe, transparent); }
h3 { font-size: 10pt; margin: 12px 0 6px; color: #334155; break-after: avoid; }
.card, table, .avoid, .top { break-inside: avoid; }
.card { border: 1px solid #e6e9f2; border-radius: 14px; padding: 12px 14px; background: #fff; box-shadow: 0 1px 0 rgba(15,23,42,.02); }
.note { font-size: 7.8pt; color: #64748b; margin: 6px 2px 0; line-height: 1.5; }
/* KPI */
.top { display: grid; grid-template-columns: 220px 1fr; gap: 12px; margin-top: 14px; }
.oeebox { border: 1px solid #e6e9f2; border-radius: 16px; padding: 10px 10px 8px; text-align: center; background: linear-gradient(180deg, #fbfcff, #f4f6ff); }
.gauge { width: 100%; } .g-val { font: 700 30px 'JetBrains Mono', monospace; } .g-pc { font-size: 15px; } .g-sub { font-size: 9px; fill: #64748b; font-weight: 600; }
.rings { display: flex; justify-content: space-around; margin-top: 2px; }
.ring { text-align: center; font-size: 8pt; } .ring svg { width: 50px; height: 50px; display: block; margin: 0 auto; } .ring .r-val { font: 700 15px 'JetBrains Mono', monospace; fill: #0f172a; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.kpi { position: relative; border: 1px solid #e6e9f2; border-radius: 13px; padding: 9px 11px 8px 14px; background: #fff; overflow: hidden; }
.kpi::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #4f46e5; }
.kpi.g::before { background: #10b981; } .kpi.o::before { background: #f59e0b; } .kpi.r::before { background: #ef4444; } .kpi.c::before { background: #06b6d4; } .kpi.v::before { background: #8b5cf6; }
.k-lbl { font-size: 8pt; color: #64748b; font-weight: 600; }
.k-val { font: 700 19pt 'JetBrains Mono', monospace; line-height: 1.15; letter-spacing: -.5px; }
.kpi.g .k-val { color: #059669; } .kpi.o .k-val { color: #d97706; } .kpi.r .k-val { color: #dc2626; } .kpi .k-val { color: #3730a3; } .kpi.c .k-val { color: #0e7490; } .kpi.v .k-val { color: #6d28d9; }
.k-unit { font-size: 7.8pt; color: #64748b; }
.insight { margin-top: 8px; border-radius: 13px; padding: 9px 12px; background: linear-gradient(90deg, #ecfdf5, #eef2ff); border: 1px solid #d1fae5; font-size: 8.8pt; }
.insight b.t { color: #065f46; margin-right: 6px; } .insight span { display: inline-block; margin-right: 14px; } .insight span::before { content: "● "; color: #10b981; }
/* charts */
.chart { width: 100%; height: auto; display: block; }
.chart .grid { stroke: #eef0f6; } .chart .ax { font-size: 9px; fill: #64748b; font-family: 'JetBrains Mono', monospace; }
.chart .in { font-size: 9px; font-weight: 700; fill: #fff; } .chart .top { font: 700 10.5px 'JetBrains Mono', monospace; fill: #0f172a; }
.chart .top.bad { fill: #dc2626; } .chart .top.near { fill: #d97706; } .chart .top.ok { fill: #059669; }
.chart .tline { fill: none; stroke: #ef4444; stroke-width: 2; stroke-dasharray: 5 4; }
.legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 8.5pt; margin: 2px 0 6px; }
.legend i, .chip i, .lb-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.legend i.dash { height: 0; border-top: 2px dashed #ef4444; border-radius: 0; width: 18px; vertical-align: 3px; }
.split { display: grid; grid-template-columns: 150px 1fr; gap: 14px; align-items: center; }
.donut { width: 140px; } .d-val { font: 700 19px 'JetBrains Mono', monospace; fill: #0f172a; } .d-sub { font-size: 9px; fill: #64748b; }
.share { display: grid; grid-template-columns: 14px 90px 1fr 150px; gap: 8px; align-items: center; margin: 7px 0; }
.share .bar { height: 12px; border-radius: 99px; background: #f1f3f9; overflow: hidden; } .share .bar div { height: 100%; border-radius: 99px; }
.share .mono { text-align: right; font-size: 8.5pt; }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: 0; }
.lossbar { display: flex; height: 26px; border-radius: 9px; overflow: hidden; margin-top: 4px; background: #f1f3f9; }
.lb-seg { display: flex; align-items: center; justify-content: center; color: #fff; font-size: 8pt; font-weight: 700; white-space: nowrap; overflow: hidden; }
.lb-seg.good, .lb-legend i.good { background: #10b981; } .lb-seg.qual, .lb-legend i.qual { background: #ec4899; } .lb-seg.speed, .lb-legend i.speed { background: #f59e0b; } .lb-seg.down, .lb-legend i.down { background: #ef4444; }
.lb-legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 8pt; margin-top: 6px; }
/* tables */
table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 8.6pt; border: 1px solid #e6e9f2; border-radius: 12px; overflow: hidden; }
thead { display: table-header-group; }
th { background: linear-gradient(180deg, #eef1ff, #e7ebfd); color: #312e81; font-weight: 700; text-align: left; padding: 6px 8px; font-size: 8.2pt; border-bottom: 1px solid #dfe3f5; }
td { padding: 5px 8px; border-bottom: 1px solid #f0f2f7; vertical-align: middle; }
tbody tr:nth-child(even) td { background: #fafbfe; }
tr.dim td { color: #94a3b8; } tr.ngrow td { background: #fff5f5 !important; }
tfoot td { font-weight: 700; background: #f1f4ff; border-top: 1px solid #dfe3f5; border-bottom: 0; }
.r { text-align: right; white-space: nowrap; } .c { text-align: center; } th.r { text-align: right; } th.c { text-align: center; }
table.long { break-inside: auto; } table.long tr { break-inside: avoid; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: 7.8pt; font-weight: 700; white-space: nowrap; }
.pill.ok { background: #d1fae5; color: #065f46; } .pill.near { background: #fef3c7; color: #92400e; } .pill.bad { background: #fee2e2; color: #991b1b; }
.chip { display: inline-block; font-size: 7.8pt; padding: 0 6px; border-radius: 6px; background: #f4f5fa; margin: 1px 0; white-space: nowrap; }
.pareto .p-row { display: grid; grid-template-columns: 1fr 2fr 40px; gap: 8px; align-items: center; margin: 5px 0; font-size: 8.8pt; }
.pareto .p-bar { height: 11px; border-radius: 99px; background: #fee2e2; overflow: hidden; } .pareto .p-bar div { height: 100%; background: linear-gradient(90deg, #f87171, #dc2626); border-radius: 99px; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.empty { padding: 14px; text-align: center; color: #94a3b8; font-size: 9pt; border: 1px dashed #e2e8f0; border-radius: 12px; }
.sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; margin-top: 26px; break-inside: avoid; }
.sign div { text-align: center; font-size: 8.5pt; color: #475569; } .sign div::before { content: ""; display: block; border-top: 1px solid #94a3b8; margin: 0 14px 5px; }
.pagebreak { break-before: page; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: 12mm 11mm; } }
</style></head><body>
<div class="hero">
  <div class="h-top"><div class="logo">PIU</div><div class="h-title">Production Report<small>รายงานสรุปการผลิตไลน์ PIU · Plug-In Unit Assembly · จากระบบสแกนกล่องแพ็ค</small></div>
    <div class="h-gen">ออกรายงานเมื่อ<b>${esc(D.generated)}</b>โดย ${esc(D.user || "-")}</div></div>
  <div class="filters"><div>วันผลิต<b>${esc(thDate(D.date))}</b></div><div>กะทำงาน<b>${esc(D.shiftName)}</b></div><div>ไลน์ผลิต<b>${esc(D.line)}</b></div><div>รุ่นสินค้า<b>${R.active.length ? R.active.map((m) => esc(m.short || m.code)).join(", ") : "ทุกรุ่น"}</b></div></div>
</div>
<div class="criteria"><b>เกณฑ์ตัดสิน:</b> เป้าหมายประสิทธิภาพ (Eff% และ OEE) = ${Math.round(T * 100)}% · <span class="ok">ถึงเป้า (${Math.round(T * 100)}% ขึ้นไป)</span> · <span class="near">ใกล้เป้า (${Math.round(T * 100) - 5}–${Math.round(T * 100)}%)</span> · <span class="bad">ต่ำกว่าเป้า (ต่ำกว่า ${Math.round(T * 100) - 5}%)</span></div>

<section>
<h2><span class="no">1</span>สรุปตัวชี้วัดหลัก <span class="en">KPI Summary</span></h2>
<div class="top">
  <div class="oeebox">${gauge(O && O.oee, T)}<div class="rings">${ring(O && O.A, "#10b981", "A เดินไลน์")}${ring(O && O.P, "#f59e0b", "P ความเร็ว")}${ring(O && O.Q, "#ec4899", "Q คุณภาพ")}</div></div>
  <div>
    <div class="kpis">
      ${kpi("ยอดผลิตสะสม", n0(R.total), "ชิ้น (PCS)", "", n0(R.boxes) + " กล่อง")}
      ${kpi("ความเร็วเฉลี่ย", n1(R.speed), "ชิ้น / ชั่วโมง", "c")}
      ${kpi("ประสิทธิภาพผลิต", pc(R.eff), "Eff% เป้า " + Math.round(T * 100) + "%", R.eff == null ? "" : R.eff >= T ? "g" : R.eff >= T - 0.05 ? "o" : "r")}
      ${kpi("รุ่นที่ผลิต", R.active.length, "โมเดล", "v")}
      ${kpi("ชั่วโมงผลิตรวม", n1(R.prodMin / 60), "ชั่วโมง (หักพักแล้ว)")}
      ${kpi("ชั่วโมงปกติ", n1(R.normMin / 60), "ชั่วโมง", "g")}
      ${kpi("ชั่วโมง OT", n1(R.otMin / 60), "ชั่วโมง", "o")}
      ${kpi("งาน NG / หยุดไลน์", `${n0(R.ngPcs)}<span style="font-size:11pt;color:#94a3b8"> / </span>${n0(R.downMin)}`, "ชิ้น / นาที", R.ngPcs || R.downMin ? "r" : "g")}
    </div>
    ${insight.length ? `<div class="insight"><b class="t">สรุปสั้น</b>${insight.map((t) => `<span>${t}</span>`).join("")}</div>` : ""}
  </div>
</div>
</section>

<section>
<h2><span class="no">2</span>กราฟภาพรวมการผลิต <span class="en">Production Overview</span></h2>
<div class="card"><h3 style="margin-top:0">ยอดผลิตรายชั่วโมง (PCS/Hour) เทียบเส้นเป้าหมาย</h3><div class="legend">${legend}</div>${hourChart(R)}</div>
<div class="grid2" style="margin-top:12px">
  <div class="card"><h3 style="margin-top:0">สัดส่วนยอดผลิตแยกรุ่น</h3><div class="split">${donut(R)}<div>${shareRows}</div></div></div>
  <div class="card"><h3 style="margin-top:0">เวลาทำงานไปไหนบ้าง <span class="muted s">(OEE time loss)</span></h3>${O ? lossBar(O) : '<div class="empty">ยังไม่เริ่มกะ</div>'}</div>
</div>
</section>

<section>
<h2><span class="no">3</span>ผลผลิตรายชั่วโมงเทียบเป้าหมาย <span class="en">Hourly vs Target</span></h2>
<table class="long"><thead><tr><th class="c">ช่วงเวลา</th><th class="r">ยอดจริง</th><th class="r">เป้าหมาย</th><th class="r">ผลต่าง</th><th class="r">Eff %</th><th class="r">เวลาที่หายไป (นาที)</th><th class="c">สถานะ</th><th>รุ่นที่ผลิตในชั่วโมงนี้ (PCS)</th></tr></thead>
<tbody>${hourRows || '<tr><td colspan="8" class="c muted">ไม่มีข้อมูล</td></tr>'}</tbody>
<tfoot><tr><td class="c">รวมชั่วโมงที่ครบแล้ว</td><td class="r">${n0(R.sumAct)}</td><td class="r">${n1(R.sumTgt)}</td><td class="r ${R.sumAct - R.sumTgt >= 0 ? "pos" : "neg"}">${R.sumTgt ? (R.sumAct - R.sumTgt > 0 ? "+" : "") + n1(R.sumAct - R.sumTgt) : "–"}</td><td class="r ${R.cls(R.eff)}">${pc(R.eff)}</td><td class="r">${n0(R.hours.filter((x) => x.done && x.lost != null).reduce((t, x) => t + x.lost, 0))}</td><td></td><td></td></tr></tfoot></table>
<p class="note">เป้าหมายรายชั่วโมง = นาทีทำงานในชั่วโมงนั้น (หักพัก 10:00–10:10, 12:00–13:00, 15:00–15:10) × 60 ÷ CT ของรุ่นที่ผลิต (ชีต Master คอลัมน์ CT) ถ้าผลิตหลายรุ่นในชั่วโมงเดียวกันจะเฉลี่ยตามสัดส่วนชิ้น · เวลาที่หายไป = (1 − Eff%) × นาทีทำงาน เป็นเวลาที่อนุมานรวมทุกสาเหตุ (หยุดเครื่อง รอของ ช้ากว่า CT ฯลฯ) · แถวรวมนับเฉพาะชั่วโมงที่ผ่านไปครบแล้วและมีการสแกน</p>
</section>

<section>
<h2><span class="no">4</span>สรุปยอดผลิตแยกรุ่น <span class="en">By Model · Plan vs Actual</span></h2>
<table><thead><tr><th>รุ่นสินค้า</th><th class="r">ยอดผลิต (PCS)</th><th class="r">สัดส่วน</th><th class="r">กล่อง</th><th class="r">แผน</th><th class="r">ส่วนต่าง</th><th class="r">% ของแผน</th><th class="r">เฉลี่ย PCS/Hr</th><th class="r">NG</th></tr></thead>
<tbody>${modelRows}</tbody><tfoot><tr><td>รวมทั้งสิ้น (${R.active.length} รุ่น)</td><td class="r">${n0(R.total)}</td><td class="r">${R.total ? "100.0%" : "–"}</td><td class="r">${n0(R.boxes)}</td>
<td class="r">${R.models.some((m) => m.plan) ? n0(R.models.reduce((t, m) => t + (m.plan ? m.plan.target : 0), 0)) : "–"}</td><td></td><td></td><td class="r">${n1(R.speed)}</td><td class="r">${n0(R.ngPcs)}</td></tr></tfoot></table>
</section>

<section>
<h2><span class="no">5</span>OEE ทั้งไลน์ <span class="en">Availability × Performance × Quality</span></h2>
${O ? `<table><thead><tr><th>ทั้งไลน์</th><th class="r">เวลาทำงานตามแผน (นาที)</th><th class="r">หยุดไลน์ (นาที)</th><th class="r">เวลาเดินจริง (นาที)</th><th class="r">A เดินไลน์</th><th class="r">P ความเร็ว</th><th class="r">Q คุณภาพ</th><th class="r">OEE</th></tr></thead>
<tbody><tr><td><b>PIU Line</b></td><td class="r">${Math.round(O.planned)}</td><td class="r neg">${Math.round(O.down)}</td><td class="r">${Math.round(O.run)}</td><td class="r b ${R.cls(O.A)}">${pc(O.A)}</td><td class="r b ${R.cls(O.P)}">${pc(O.P)}</td><td class="r b ${R.cls(O.Q)}">${pc(O.Q)}</td><td class="r b ${R.cls(O.oee)}" style="font-size:10pt">${pc(O.oee)}</td></tr></tbody></table>` : ""}
<h3>แยกตามรุ่น (ส่วนที่แต่ละรุ่นใช้เวลาเดินไลน์)</h3>
<table><thead><tr><th>รุ่น</th><th class="r">CT (วินาที)</th><th class="r">ผลิตรวม</th><th class="r">งานดี</th><th class="r">เวลามาตรฐาน CT × ชิ้น (นาที)</th><th class="r">ส่วนใน P</th><th class="r">Q</th></tr></thead><tbody>${oeeRows}</tbody></table>
<p class="note">A = เวลาเดินจริง ÷ เวลาทำงานตามแผน (หักพัก, หักเวลา Andon หยุดไลน์) · P = CT × ชิ้นที่ผลิต ÷ เวลาเดินจริง · Q = งานดี ÷ ผลิตรวม · OEE = A × P × Q</p>
</section>

<section>
<h2><span class="no">6</span>กำลังผลิตจริงรายรุ่น <span class="en">Actual Capacity Auditor</span></h2>
<table><thead><tr><th>รุ่น</th><th class="r">CT มาตรฐาน</th><th class="r">กำลังผลิต 100% (PCS/Hr)</th><th class="r">เฉลี่ยจริง</th><th class="r">ชม.ที่ดีที่สุด</th><th class="r">CT จริง</th><th class="r">Eff %</th><th>ข้อสังเกต</th></tr></thead><tbody>${capRows}</tbody></table>
<p class="note">CT จริง = เวลาผลิตสุทธิของรุ่นนั้น ÷ จำนวนชิ้น (รวมเวลาที่หายไปแล้ว) · ถ้าชั่วโมงที่ดีที่สุดทำได้เกินกำลังผลิต 100% แปลว่า CT ในชีต Master อาจช้ากว่าจริง ควรจับเวลาใหม่</p>
</section>

<section>
<h2><span class="no">7</span>คุณภาพ · งาน NG <span class="en">Quality</span></h2>
<div class="grid2"><div class="card"><h3 style="margin-top:0">อาการเสีย (Pareto)</h3>${defRows.length ? `<div class="pareto">${defRows.map(([k, v]) => `<div class="p-row"><span>${esc(k)}</span><div class="p-bar"><div style="width:${(v / defMax * 100).toFixed(1)}%"></div></div><b class="r">${v}</b></div>`).join("")}</div>` : '<div class="empty">ไม่มีงาน NG ในวันนี้ 🎉</div>'}</div>
<div class="card"><h3 style="margin-top:0">สรุปคุณภาพ</h3><table><tbody><tr><td>ผลิตรวม (OK + NG)</td><td class="r b">${n0(R.total + R.ngPcs)}</td></tr><tr><td>งานดี</td><td class="r b ok">${n0(R.total)}</td></tr><tr><td>งาน NG</td><td class="r b ${R.ngPcs ? "bad" : ""}">${n0(R.ngPcs)}</td></tr><tr><td>Q คุณภาพ</td><td class="r b ${R.cls(O && O.Q)}">${pc(O && O.Q)}</td></tr></tbody></table></div></div>
</section>

<section>
<h2><span class="no">8</span>หยุดไลน์ · Andon <span class="en">Downtime / Incident Log</span></h2>
${catRows ? `<table><thead><tr><th>สาเหตุ</th><th class="r">จำนวนครั้ง</th><th class="r">Downtime (นาที)</th><th class="r">สัดส่วน</th><th class="r">เฉลี่ย/ครั้ง (นาที)</th><th class="r">% เทียบเวลาผลิต</th></tr></thead><tbody>${catRows}</tbody>
<tfoot><tr><td>รวม</td><td class="r">${R.stops.length}</td><td class="r neg">${Math.round(R.downMin)}</td><td class="r">100%</td><td></td><td class="r">${R.prodMin ? pc(R.downMin / R.prodMin) : "–"}</td></tr></tfoot></table>
<h3>รายการหยุดไลน์</h3><table class="long"><thead><tr><th class="c">เริ่ม</th><th class="c">จบ</th><th class="c">สถานี</th><th>สาเหตุ</th><th>รายละเอียด</th><th class="r">นาที</th><th>ผู้แจ้ง → ผู้ปิด</th></tr></thead><tbody>${stopRows}</tbody></table>` : '<div class="empty">ไม่มีการแจ้งหยุดไลน์ (Andon) ในวันนี้</div>'}
</section>

<section class="pagebreak">
<h2><span class="no">9</span>รายการสแกนทั้งหมด <span class="en">Scan Log</span></h2>
${scanRows ? `<table class="long"><thead><tr><th class="c">#</th><th class="c">เวลา</th><th>รุ่น</th><th>บาร์โค้ด</th><th class="c">ผล</th><th class="r">ชิ้น</th><th>ผู้สแกน</th><th>หมายเหตุ</th></tr></thead><tbody>${scanRows}</tbody></table>` : '<div class="empty">ไม่มีรายการสแกน</div>'}
<div class="sign"><div>ผู้จัดทำ</div><div>หัวหน้าไลน์</div><div>ผู้อนุมัติ</div></div>
</section>
</body></html>`;
  }

  window.PIU_PDF = { build, calc };
})();
