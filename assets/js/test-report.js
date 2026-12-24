/* PIU Line · ST.07 test results: numbers, charts and PDF reports for testlog.js (no DOM, no network here)
 * run    = one row of the API testruns: { id, date, time, po, model, ref, plug, result, steps, fail, fails, missing, n }
 * detail = steps of one run: [topic, channel, limit, value, result, plug]
 */
(function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const TOPICS = ["Grounding", "Short Circuit", "Insulation", "Continuity", "Load"];
  const LABEL = { PASS: "ผ่าน", FAIL: "ไม่ผ่าน", PART: "ไม่ครบหัวข้อ", AREA: "หยุดกลางคัน" };
  const locale = () => (window.PIU_I18N && PIU_I18N.locale) || "th-TH";
  const day = (s, o) => { const [y, m, d] = String(s).split("-").map(Number); return new Intl.DateTimeFormat(locale(), o || { day: "numeric", month: "short", year: "numeric" }).format(new Date(y, m - 1, d)); };
  const pc = (v) => (v == null ? "–" : Math.round(v * 100) + "%");
  const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

  /** Programs made to try the tester (TEST-ABC, TEST2, Standard STL ...), not a model of the line. */
  const isTrial = (model) => /^\s*(test|standard)/i.test(model);

  /** The tester writes AREA when someone went into the test area (the line's reading of it, not confirmed by the maker of the tester):
   *  the test stopped, so the run is neither a pass nor a FAIL of the unit. A real FAIL in the same run stays a FAIL. */
  function mark(r) { r.area = / AREA(,|$)/.test(r.missing); if (r.area && r.result === "PART") r.result = "AREA"; return r; }

  // ------------------------------------------------------------ numbers of a list of runs
  // pass rate = PASS / (PASS + FAIL): a run that did not test every topic says nothing about the unit
  const rate = (o) => (o.PASS + o.FAIL ? o.PASS / (o.PASS + o.FAIL) : null);
  const count = (list) => { const o = { PASS: 0, FAIL: 0, PART: 0, AREA: 0, n: list.length }; list.forEach((r) => o[r.result]++); o.open = o.PART + o.AREA; o.rate = rate(o); return o; };
  const by = (list, key) => { const m = new Map(); list.forEach((r) => { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
  function stats(runs) {
    const items = (s) => String(s || "").split(", ").filter(Boolean);
    let groups = [...by(runs, (r) => r.date)], unit = "day";
    if (groups.length > 45) { groups = [...by(runs, (r) => r.date.slice(0, 7))]; unit = "month"; }
    const top = {}; runs.forEach((r) => items(r.fails).forEach((f) => (top[f] = (top[f] || 0) + 1)));
    const topics = TOPICS.map((t) => {
      const tested = runs.filter((r) => { const only = r.plug.includes("+") ? "" : ` (${r.plug})`; return !items(r.missing).some((m) => { const x = m.replace(/ PENDING$/, ""); return x === t + " Test" || (only && x === t + " Test" + only); }); });
      return { t, n: tested.length, fail: tested.filter((r) => items(r.fails).some((f) => f.startsWith(t + " "))).length };
    }).filter((x) => x.n);
    const order = runs.slice().sort((a, b) => (a.id < b.id ? 1 : -1)); let streak = 0;
    while (order[streak] && order[streak].result === "FAIL") streak++;
    return Object.assign(count(runs), { unit, streak, last: order[0] || null, topics,
      days: groups.map(([d, l]) => Object.assign({ d }, count(l))).sort((a, b) => (a.d < b.d ? -1 : 1)),
      top: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 10),
      models: [...by(runs, (r) => r.model)].map(([m, l]) => Object.assign({ m }, count(l))).sort((a, b) => b.n - a.n) });
  }
  /** What the numbers say, one line each: [label, html]. */
  function findings(S) {
    const out = [], worst = S.topics.filter((x) => x.fail).sort((a, b) => b.fail / b.n - a.fail / a.n || b.fail - a.fail)[0];
    if (worst) out.push(["หัวข้อที่ไม่ผ่านบ่อยสุด", `<b translate="no">${esc(worst.t)}</b> <span>ไม่ผ่าน</span> ${worst.fail} / ${worst.n} <span>ครั้ง</span> (${pc(worst.fail / worst.n)})`]);
    if (S.top[0]) out.push(["จุดที่ไม่ผ่านบ่อยสุด", `<b translate="no">${esc(S.top[0][0])}</b> ${S.top[0][1]} <span>ครั้ง</span>`]);
    if (S.streak > 1) out.push(["ไม่ผ่านติดต่อกันล่าสุด", `<b>${S.streak}</b> <span>ครั้ง</span>`]);
    if (S.AREA) out.push(["หยุดกลางคัน อาจมีคนเข้าพื้นที่เทส", `<b>${S.AREA}</b> <span>ครั้ง</span> · <span>ควรเทสใหม่</span>`]);
    if (S.last) out.push(["ผลครั้งล่าสุด", `<b class="${S.last.result}">${LABEL[S.last.result] || esc(S.last.result)}</b> · <span translate="no">${esc(S.last.model)}</span> · ${day(S.last.date)} ${esc(S.last.time)}`]);
    return out;
  }

  // ------------------------------------------------------------ values and limits
  const OVER = 1e12; // the meter writes 9E+15 when the value is beyond its range
  const num = (v) => { const m = /^\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(String(v)); return m ? Number(m[1]) : null; };
  const unit = (s) => (/([^\d\s.<>=\-+]\S*)\s*$/.exec(String(s)) || [])[1] || "";
  /** "< 99 mΩ", "> 100 MΩ", "210-240 V"; logs before 17 Dec 2026 have no < or >, there the topic tells the side. */
  function limit(topic, channel, text) {
    const range = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(text), u = unit(text);
    if (range) return { lo: Number(range[1]), hi: Number(range[2]), u };
    const v = num(String(text).replace(/^[\s<>=]+/, "")); if (v == null) return { u };
    const max = /^\s*</.test(text) || (!/^\s*>/.test(text) && (/^ground/i.test(topic) || /^on/i.test(channel)));
    return max ? { hi: v, u } : { lo: v, u };
  }
  /** A value that passed but uses more than 80 % of its limit, or sits in the outer 10 % of a range. */
  function near(v, L) {
    if (v == null || v >= OVER) return false;
    if (L.lo != null && L.hi != null) { const edge = (L.hi - L.lo) * 0.1; return L.lo > 0 && (v < L.lo + edge || v > L.hi - edge); }
    return L.hi != null ? v > L.hi * 0.8 : L.lo != null ? v < L.lo * 1.25 : false;
  }
  /** The result in the log says the opposite of its value and limit (0.76 Ω, limit "> 10000 Ω", PASS). Only when the limit itself shows its side. */
  function clash([topic, channel, lim, value, res]) {
    const v = num(value), L = limit(topic, channel, lim); if (v == null || (res !== "PASS" && res !== "FAIL") || !(/[<>]/.test(lim) || (L.lo != null && L.hi != null))) return false;
    const ok = (L.lo == null || v >= L.lo || (L.lo === 0 && L.hi != null)) && (L.hi == null || v <= L.hi);
    return ok !== (res === "PASS");
  }
  /** Every measuring point of the runs (oldest first): { key, topic, plug, channel, u, pts: [{ run, v, over, res, L, text }], last, near } */
  function points(list) {
    const m = new Map();
    list.forEach(({ run, det }) => det.forEach(([topic, channel, lim, value, res, plug]) => {
      const p = plug || run.plug, key = [p, topic, channel].join("|"), v = num(value); if (v == null) return; // "-" = not measured
      if (!m.has(key)) m.set(key, { key, topic, plug: p, channel, pts: [] });
      m.get(key).pts.push({ run, v, over: v >= OVER, res, L: limit(topic, channel, lim), lim, text: value, clash: clash([topic, channel, lim, value, res]) });
    }));
    return [...m.values()].map((c) => { const last = c.pts[c.pts.length - 1]; return Object.assign(c, { last, u: last.L.u, near: last.res === "PASS" && !last.clash && near(last.v, last.L) }); });
  }
  const short = (v) => { const a = Math.abs(v); return a >= OVER ? "∞" : a >= 1e6 ? +(v / 1e6).toPrecision(3) + "M" : a >= 1e4 ? +(v / 1e3).toPrecision(3) + "K" : String(+v.toPrecision(a >= 1000 ? 4 : 3)); };

  // ------------------------------------------------------------ charts (SVG drawn at real width, so text keeps its size on a phone)
  function dayChart(S, W, o) {
    const H = 210, L = 30, B = 24, T = 18, D = S.days; if (!D.length) return "";
    const max = Math.max(...D.map((d) => d.n)), step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((v) => max / v <= 5) || 2000, top = Math.ceil(max / step) * step;
    const band = (W - L - 4) / D.length, bw = Math.min(24, band * 0.66), y = (v) => T + (H - T - B) * (1 - v / top), every = Math.ceil(D.length / Math.max(1, Math.floor((W - L) / 52)));
    let g = "", bars = "";
    for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${W}" y1="${f1(y(v))}" y2="${f1(y(v))}" class="c-grid"/><text x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end" class="c-ax">${v}</text>`;
    D.forEach((d, i) => {
      const x = L + band * i + (band - bw) / 2; let at = 0;
      const segs = [["PASS", d.PASS], ["FAIL", d.FAIL], ["PART", d.open]].filter((k) => k[1]);
      bars += `<g class="c-col" data-i="${i}"><rect x="${f1(L + band * i)}" y="${T - 14}" width="${f1(band)}" height="${H - T - B + 14}" class="c-hit"/>`;
      segs.forEach(([k, n], j) => {
        const y0 = y(at) - (j ? 2 : 0), y1 = y((at += n)), h = Math.max(1, y0 - y1), r = j === segs.length - 1 ? Math.min(4, h) : 0;
        bars += `<path class="c-${k} c-bar" d="M${f1(x)} ${f1(y1 + h)}V${f1(y1 + r)}q0 ${-r} ${r} ${-r}H${f1(x + bw - r)}q${r} 0 ${r} ${r}V${f1(y1 + h)}z"/>`;
      });
      if (band > 17) bars += `<text x="${f1(x + bw / 2)}" y="${f1(y(d.n) - 5)}" text-anchor="middle" class="c-top">${d.n}</text>`;
      if (i % every === 0) bars += `<text x="${f1(x + bw / 2)}" y="${H - 7}" text-anchor="middle" class="c-ax">${S.unit === "day" ? day(d.d, { day: "numeric", month: "short" }) : day(d.d + "-01", { month: "short", year: "2-digit" })}</text>`;
      bars += "</g>";
    });
    return `<svg viewBox="0 0 ${W} ${H}" ${o || ""} class="c-svg" role="img">${g}${bars}</svg>`;
  }
  /** One measuring point over the runs. Dashed line = the limit logged with each run. */
  function trendChart(c, W) {
    const H = 150, L = 44, B = 20, T = 12, R = 10, P = c.pts, real = P.filter((p) => !p.over).map((p) => p.v), lims = P.flatMap((p) => [p.L.lo, p.L.hi]).filter((v) => v != null), all = real.concat(lims);
    if (!all.length) return `<div class="c-none">${"เกินช่วงที่เครื่องวัดได้ทุกครั้ง"}</div>`;
    const pos = all.filter((v) => v > 0), log = pos.length && Math.max(...pos) / Math.min(...pos) > 30;
    let lo = log ? Math.min(...pos) : Math.min(...all), hi = Math.max(...all);
    if (log) { lo = 10 ** Math.floor(Math.log10(lo)); hi = 10 ** Math.ceil(Math.log10(hi * 1.01)); } else { const pad = (hi - lo || Math.abs(hi) || 1) * 0.12; hi += pad; lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; }
    const f = (v) => (log ? Math.log10(Math.max(v, lo)) : v), y = (v) => T + (H - T - B) * (1 - (f(v) - f(lo)) / (f(hi) - f(lo))), band = (W - L - R) / P.length, x = (i) => L + band * (i + 0.5);
    let ticks;
    if (log) { const a = Math.log10(lo), n = Math.log10(hi) - a, st = Math.ceil(n / 4); ticks = []; for (let e = a; e <= a + n + 0.01; e += st) ticks.push(10 ** e); }
    else { const raw = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].map((k) => k * p).find((v) => v >= raw); ticks = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) ticks.push(+v.toPrecision(6)); }
    let s = ticks.map((v) => `<line x1="${L}" x2="${W}" y1="${f1(y(v))}" y2="${f1(y(v))}" class="c-grid"/><text x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end" class="c-ax">${short(v)}</text>`).join("");
    ["lo", "hi"].forEach((k) => { let d = "", was = null; P.forEach((p, i) => { const v = p.L[k]; if (v == null) { was = null; return; } d += `${was == null ? "M" : "L"}${f1(L + band * i)} ${f1(y(v))}L${f1(L + band * (i + 1))} ${f1(y(v))}`; was = v; }); if (d) s += `<path d="${d}" class="c-lim"/>`; });
    let line = "", pen = false; P.forEach((p, i) => { if (p.over) { pen = false; return; } line += `${pen ? "L" : "M"}${f1(x(i))} ${f1(y(p.v))}`; pen = true; });
    s += `<path d="${line}" class="c-line"/>`;
    P.forEach((p, i) => {
      const a = x(i), b = p.over ? T : y(p.v), k = p.res === "PASS" ? "PASS" : p.res === "FAIL" ? "FAIL" : "PART";
      s += `<g class="c-pt" data-i="${i}"><rect x="${f1(L + band * i)}" y="0" width="${f1(band)}" height="${H - B}" class="c-hit"/>${p.over ? `<path d="M${f1(a)} ${b - 5}l5 9h-10z" class="c-dot c-${k}"/>` : k === "FAIL" ? `<path d="M${f1(a)} ${f1(b - 6)}l6 6-6 6-6-6z" class="c-dot c-FAIL"/>` : `<circle cx="${f1(a)}" cy="${f1(b)}" r="4.5" class="c-dot c-${k}"/>`}</g>`;
    });
    const ends = P.length > 1 ? [[0, "start", L], [P.length - 1, "end", W - 2]] : [[0, "middle", x(0)]];
    s += ends.map(([i, a, at]) => `<text x="${f1(at)}" y="${H - 4}" text-anchor="${a}" class="c-ax">${day(P[i].run.date, { day: "numeric", month: "short" })}</text>`).join("");
    return `<svg viewBox="0 0 ${W} ${H}" class="c-svg" role="img">${s}</svg>`;
  }
  const legend = `<div class="c-leg"><span><i class="c-PASS"></i>ผ่าน</span><span><i class="c-FAIL"></i>ไม่ผ่าน</span><span><i class="c-PART"></i>ไม่ครบหัวข้อ / หยุดกลางคัน</span></div>`;
  /** Pass rate as a ring, drawn for a dark background. */
  function ring(v) {
    const r = 52, C = 2 * Math.PI * r, f = v == null ? 0 : v;
    return `<svg viewBox="0 0 128 128" class="rate-ring"><circle cx="64" cy="64" r="${r}" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="12"/>${f ? `<circle cx="64" cy="64" r="${r}" fill="none" stroke="#4ade80" stroke-width="12" stroke-linecap="round" stroke-dasharray="${f1(C * f)} ${f1(C)}" style="--c:${f1(C)}" class="ring-v" transform="rotate(-90 64 64)"/>` : ""}<text x="64" y="70" text-anchor="middle" fill="#fff" font-size="30" font-weight="700">${pc(v)}</text><text x="64" y="88" text-anchor="middle" fill="rgba(255,255,255,.8)" font-size="11">อัตราผ่าน</text></svg>`;
  }
  /** Every measuring point (row) over the runs (column), newest on the right. */
  function heat(list, runs, W) {
    const L = 74, cw = Math.min(26, (W - L) / runs.length), rh = 20, T = 2, H = T + list.length * rh + 18, at = new Map(runs.map((r, i) => [r.id, i]));
    const cells = list.map((c, k) => { const seen = new Map(c.pts.map((p) => [p.run.id, p]));
      return `<text x="0" y="${T + k * rh + 14}" class="c-ax" translate="no">${esc(c.channel)}</text>` + runs.map((r, i) => { const p = seen.get(r.id), cl = !p ? "none" : p.res === "PASS" ? "PASS" : p.res === "FAIL" ? "FAIL" : "PART"; return `<rect x="${f1(L + i * cw)}" y="${T + k * rh}" width="${f1(Math.max(2, cw - 2))}" height="${rh - 2}" rx="${cw > 10 ? 3 : 1}" class="h-${cl}" data-r="${at.get(r.id)}"/>${cl === "FAIL" && cw > 11 ? `<path d="M${f1(L + i * cw + cw / 2 - 4)} ${T + k * rh + 6}l6 6m0-6l-6 6" class="h-x"/>` : ""}`; }).join(""); }).join("");
    return `<svg viewBox="0 0 ${W} ${H}" class="c-svg heat" role="img">${cells}<text x="${L}" y="${H - 4}" class="c-ax">${day(runs[0].date, { day: "numeric", month: "short" })}</text>${runs.length > 3 ? `<text x="${f1(L + runs.length * cw)}" y="${H - 4}" text-anchor="end" class="c-ax">${day(runs[runs.length - 1].date, { day: "numeric", month: "short" })}</text>` : ""}</svg>`;
  }
  const topicBars = (S) => S.topics.map((x) => `<div class="t-row"><span translate="no">${esc(x.t)}</span><div class="t-track"><i class="c-FAIL" style="width:${((100 * x.fail) / x.n).toFixed(1)}%"></i></div><b>${pc(x.fail / x.n)}</b><small>${x.fail} / ${x.n}</small></div>`).join("");

  // ------------------------------------------------------------ PDF
  const CSS = `@page{size:A4;margin:10mm 10mm 13mm;@bottom-right{content:counter(page) " / " counter(pages);font:600 8pt "IBM Plex Sans Thai",sans-serif;color:#64748b}@bottom-left{content:"PIU Line · ST.07 Electrical Test";font:500 8pt "IBM Plex Sans Thai",sans-serif;color:#94a3b8}}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font:9pt/1.4 "IBM Plex Sans Thai",Sarabun,Tahoma,sans-serif;color:#0f172a;margin:0;background:#fff}
.hero{border-radius:14px;padding:14px 18px;color:#fff;background:radial-gradient(circle at 92% -20%,rgba(56,189,248,.55),transparent 45%),linear-gradient(120deg,#0b1437,#1e2a78 55%,#3b4fd8)}.ht{display:flex;align-items:center;gap:12px}.logo{width:42px;height:42px;border-radius:12px;background:linear-gradient(135deg,#38bdf8,#6366f1);display:grid;place-items:center;font-weight:700;flex:none}
.hero h1{font-size:17pt;line-height:1.15;margin:0}.hero h1 small{display:block;font-size:9pt;font-weight:500;opacity:.8}.ht .end{margin-left:auto;text-align:right;font-size:8pt}.res{display:inline-block;font-size:15pt;font-weight:700;padding:3px 16px;border-radius:10px;background:#b45309}.res.PASS{background:#15803d}.res.FAIL{background:#dc2626}.hero .meta.m2{grid-template-columns:1fr 1fr}
.rate-ring{width:112px;flex:none}.top{display:grid;grid-template-columns:auto 1fr;gap:14px;align-items:center}.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-top:11px}.meta div{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.2);border-radius:9px;padding:5px 9px;font-size:7.5pt;overflow-wrap:anywhere}.meta b{display:block;font-size:9.5pt}
h2{font-size:11.5pt;margin:14px 0 7px;display:flex;align-items:center;gap:10px;break-after:avoid}h2::after{content:"";flex:1;height:2px;background:linear-gradient(90deg,#c7d2fe,transparent)}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:10px}.kpi{border:1px solid #e2e7f1;border-left:4px solid #4f46e5;border-radius:10px;padding:7px 11px}.kpi b{display:block;font-size:19pt;line-height:1.15}.kpi span{font-size:8pt;color:#475569}.kpi.ok{border-left-color:#16a34a}.kpi.ng{border-left-color:#e11d48}.kpi.warn{border-left-color:#d97706}
.card{border:1px solid #e2e7f1;border-radius:12px;padding:9px 12px;break-inside:avoid}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start}.find{display:grid;grid-template-columns:auto 1fr;gap:3px 14px;margin-top:10px;background:#f1f4ff;border-color:#dfe5ff}.find>span:nth-child(odd){color:#475569}.note{color:#64748b;font-size:7.6pt;margin:5px 2px 0}
table{font:inherit;width:100%;border-collapse:collapse}th{background:#eef2fb;color:#334155;text-align:left;font-size:8pt}th,td{padding:3.5px 7px;border-bottom:1px solid #e2e7f1;vertical-align:top;overflow-wrap:anywhere}tr{break-inside:avoid}.r{text-align:right}.tag{display:inline-block;border-radius:6px;padding:0 7px;font-weight:700;white-space:nowrap;background:#fef3e2;color:#92400e}.tag.PASS{background:#e3f6e9;color:#166534}.tag.FAIL{background:#fde8ec;color:#b91c1c}b.PASS{color:#166534}b.FAIL{color:#b91c1c}b.PART{color:#92400e}
.c-svg{display:block;width:100%}.c-hit{fill:none}.c-grid{stroke:#e2e7f1}.c-ax{font-size:10px;fill:#64748b}.c-top{font-size:11px;font-weight:700;fill:#0f172a}path.c-PASS{fill:#16a34a}path.c-FAIL{fill:#e11d48}path.c-PART{fill:#d97706}
.c-leg{display:flex;gap:14px;font-size:8pt;margin-bottom:4px}.c-leg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px}i.c-PASS{background:#16a34a}i.c-FAIL{background:#e11d48}i.c-PART{background:#d97706}
.t-row{display:grid;grid-template-columns:78px 1fr 34px 44px;gap:8px;align-items:center;padding:3px 0}.t-track{height:10px;border-radius:5px;background:#fbe3e8;overflow:hidden}.t-track i{display:block;height:100%}.t-row b{text-align:right}.t-row small{color:#64748b;text-align:right}
.cols{columns:2;column-gap:10px;margin-top:10px}.cols .card{padding:0;margin:0 0 8px;overflow:hidden}.cols h3{display:flex;justify-content:space-between;font-size:9pt;margin:0;padding:4px 9px;background:#eef2fb}.cols td,.cols th{padding:1.9px 9px;font-size:8pt;line-height:1.35}.cols th{background:none;color:#64748b;font-weight:600;font-size:7.4pt}.cols tr:last-child td{border:0}.cols .num{font-weight:600;white-space:nowrap}.FAIL td{background:#fde8ec;color:#b91c1c;font-weight:700}.OPEN td{color:#92400e;background:#fef6ea}
.warnbox{margin:8px 0 0;padding:6px 12px;border-radius:10px;background:#fef3e2;color:#92400e}.tight td{padding-top:1px;padding-bottom:1px;font-size:7.5pt;line-height:1.28}.tight th{display:none}.tight .card{margin-bottom:6px}.tight h3{padding:2.5px 9px}.tight .trk{margin:0 0 1px}
.trk{display:block;position:relative;height:3px;border-radius:2px;background:#d9e0ee;margin:1px 0 2px}.trk i{position:absolute;top:-1.5px;width:3px;height:6px;border-radius:1px;background:#1e2a78}`;
  const page = (title, body) => `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;500;600;700&display=swap" rel="stylesheet"><style>${CSS}</style></head><body>${body}</body></html>`;
  const hero = (title, en, end, meta, side) => `<div class="hero"><div class="ht"><div class="logo">PIU</div><h1>${title}<small translate="no">${en}</small></h1><div class="end">${end}</div></div><div class="${side ? "top" : ""}">${side || ""}<div class="meta ${side ? "m2" : ""}">${meta.map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join("")}</div></div></div>`;
  const kpis = (S) => [[S.n, "ครั้งที่เทส", ""], [S.PASS, "ผ่าน", "ok"], [S.FAIL, "ไม่ผ่าน", "ng"], [S.PART, "ไม่ครบหัวข้อ", "warn"], [S.AREA, "หยุดกลางคัน", "warn"]];
  const NOTE = "อัตราผ่าน = ผ่าน ÷ (ผ่าน + ไม่ผ่าน) ไม่นับครั้งที่ไม่ครบหัวข้อหรือหยุดกลางคัน · นับเป็นครั้ง ไม่ใช่จำนวนเครื่อง เพราะ Log ไม่มีเลขประจำเครื่อง";
  const modelTable = (S) => `<table><thead><tr><th>รุ่น</th><th class="r">ครั้งที่เทส</th><th class="r">ผ่าน</th><th class="r">ไม่ผ่าน</th><th class="r">ไม่ครบ / หยุด</th><th class="r">อัตราผ่าน</th></tr></thead><tbody>${S.models.map((x) => `<tr><td translate="no">${esc(x.m)}</td><td class="r">${x.n}</td><td class="r">${x.PASS}</td><td class="r">${x.FAIL}</td><td class="r">${x.open}</td><td class="r"><b>${pc(x.rate)}</b></td></tr>`).join("")}</tbody></table>`;

  /** o = { from, to, po, model, hidden (number of trial runs left out), user } */
  function rangeHtml(runs, o) {
    const S = stats(runs), MAX = 300, now = new Date();
    return page("PIU ST.07 Test Report", `${hero("รายงานผลเทสไฟฟ้า ST.07", "Electrical Test Report", `<span>ออกรายงาน</span><br><b>${new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(now)}</b>`,
      [[o.po ? "PO No" : "ช่วงวันที่", o.po ? `<span translate="no">${esc(o.po)}</span>` : o.from === o.to ? day(o.from) : `${day(o.from)} – ${day(o.to)}`], ["รุ่น", o.model ? `<span translate="no">${esc(o.model)}</span>` : "ทุกรุ่น"], ["โปรแกรมทดลอง", o.hidden ? `<span>ไม่นับ</span> ${o.hidden} <span>ครั้ง</span>` : "นับรวม"], ["ผู้ออกรายงาน", `<span translate="no">${esc(o.user)}</span>`]], ring(S.rate))}
      <div class="kpis">${kpis(S).map(([v, t, c]) => `<div class="kpi ${c}"><b>${v}</b><span>${t}</span></div>`).join("")}</div><p class="note">${NOTE}</p>
      <div class="card find">${findings(S).map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join("")}</div>
      <h2>${S.unit === "day" ? "ผลเทสรายวัน" : "ผลเทสรายเดือน"}</h2><div class="card">${legend}${dayChart(S, 690)}</div>
      <div class="two"><div><h2>หัวข้อที่ไม่ผ่าน</h2><div class="card">${topicBars(S) || "–"}</div></div>
      <div><h2>จุดที่ไม่ผ่านบ่อย</h2><div class="card"><table><tbody>${S.top.slice(0, 7).map(([k, c]) => `<tr><td translate="no">${esc(k)}</td><td class="r"><b>${c}</b></td></tr>`).join("") || "<tr><td>ไม่มีข้อมูล</td></tr>"}</tbody></table></div></div></div>
      <h2>สรุปแยกรุ่น</h2>${modelTable(S)}
      <h2>รายการเทส</h2><table><thead><tr><th style="width:16%">วันที่ / เวลา</th><th style="width:19%">รุ่น</th><th style="width:14%">PO No</th><th style="width:14%">ผล</th><th>จุดที่ไม่ผ่าน / หัวข้อที่ไม่ครบ</th></tr></thead><tbody>${runs.slice(0, MAX).map((r) => { const f = r.fails.split(", ").filter(Boolean);
        return `<tr><td style="white-space:nowrap">${esc(r.date)} ${esc(r.time)}</td><td translate="no">${esc(r.model)}</td><td translate="no">${esc(r.po)}</td><td><span class="tag ${esc(r.result)}">${LABEL[r.result] || esc(r.result)}</span></td><td translate="no">${esc(f.length ? f.slice(0, 6).join(", ") + (f.length > 6 ? ` +${f.length - 6}` : "") : r.missing.replace(/ Test\b/g, ""))}</td></tr>`; }).join("")}</tbody></table>${runs.length > MAX ? `<p class="note">แสดงเพิ่ม: +${runs.length - MAX} (CSV)</p>` : ""}`);
  }
  function runHtml(r, d) {
    const name = (x) => (x[5] ? x[5] + " · " : "") + x[0], topics = [...new Set(d.detail.map(name))], ok = d.detail.filter((x) => x[4] === "PASS").length;
    const track = (x) => { const L = limit(x[0], x[1], x[2]), v = num(x[3]); if (v == null || L.lo == null || L.hi == null) return ""; return `<span class="trk"><i style="left:${Math.max(0, Math.min(98, (100 * (v - L.lo)) / (L.hi - L.lo))).toFixed(0)}%"></i></span>`; };
    return page("PIU ST.07 Test", `${hero("ผลเทสไฟฟ้า ST.07", "Electrical Test Result", `<span class="res ${esc(r.result)}">${LABEL[r.result] || esc(r.result)}</span>`,
      [["วันที่ / เวลา", `${day(r.date)} ${esc(r.time)}`], ["รุ่น", `<span translate="no">${esc(r.model)}</span>`], ["PO No", `<span translate="no">${esc(r.po || "–")}</span>`], [r.ref ? "Ref" : "ครั้งที่ (ของวัน)", r.ref ? `<span translate="no">${esc(r.ref)}</span>` : r.n]])}
      <div class="card find"><span>ข้อที่ผ่าน</span><span><b>${ok} / ${d.detail.length}</b></span>${r.fails ? `<span>จุดที่ไม่ผ่าน</span><b class="FAIL" translate="no">${esc(r.fails)}</b>` : ""}${r.missing ? `<span>หัวข้อที่ไม่ครบ</span><b class="PART" translate="no">${esc(r.missing)}</b>` : ""}</div>
      ${d.detail.some(clash) ? `<p class="warnbox">⚠ <b>ผลขัดกับเกณฑ์ ${d.detail.filter(clash).length} จุด</b> · ค่าที่วัดได้กับผลที่เครื่องเขียนไม่ตรงกัน ควรตรวจการตั้งค่าเครื่องเทส</p>` : ""}<div class="cols ${d.detail.length > 50 ? "tight" : ""}">${topics.map((t) => { const rows = d.detail.filter((x) => name(x) === t); return `<div class="card"><h3><span translate="no">${esc(t)}</span><span>${rows.filter((x) => x[4] === "PASS").length} / ${rows.length}</span></h3><table><tr><th style="width:29%">จุดวัด</th><th style="width:28%">เกณฑ์</th><th>ค่าที่วัดได้</th><th style="width:19%">ผล</th></tr>${rows.map((x) => `<tr class="${x[4] === "PASS" ? "" : x[4] === "FAIL" ? "FAIL" : "OPEN"}" translate="no"><td>${esc(x[1])}</td><td>${esc(x[2])}</td><td class="num">${esc(String(x[3]).replace(/^\d{5,}$/, (v) => Number(v).toLocaleString("en-US")))}${track(x)}</td><td>${esc(x[4])}${clash(x) ? " ⚠" : ""}</td></tr>`).join("")}</table></div>`; }).join("")}</div>
      <p class="note">ไฟล์ <span translate="no">${esc(d.file)}</span> · <span translate="no">${esc(r.id)}</span></p>`);
  }

  window.PIU_TESTREP = { isTrial, mark, clash, ring, heat, stats, findings, kpis, points, short, day, pc, dayChart, trendChart, legend, topicBars, modelTable, rangeHtml, runHtml, LABEL, NOTE };
})();
