/* PIU Line Web — UI language switch: ไทย / English / 简体中文
   - Thai is the source language: every page is written in Thai, nothing else changes when TH is chosen.
   - EN / ZH: every Thai phrase on screen (text, placeholder, title, aria-label) is swapped using
     PIU_I18N_DICT (assets/js/i18n-dict.js) as soon as it appears (MutationObserver), so pages,
     dialogs, toasts, scan popups, Dashboard / TV and reports all follow without per-page code.
   - Data is never changed: a Thai phrase is only swapped when every word of it is in the dictionary,
     so employee names, defect notes, model names and codes stay as typed.
     Exam questions / answer choices are marked translate="no" and are skipped.
   - Choice is kept per device (localStorage piu.uiLang). ?lang=en|zh|th in the URL also sets it. */
(function () {
  "use strict";
  const KEY = "piu.uiLang";
  const LANGS = ["th", "en", "zh"];
  const NAMES = { th: "ไทย", en: "English", zh: "中文" };
  const SHORT = { th: "TH", en: "EN", zh: "中文" };
  const LOCALES = { th: "th-TH", en: "en-GB", zh: "zh-CN" };

  let lang = "th";
  try {
    const q = new URLSearchParams(location.search).get("lang") || (location.hash.match(/[#&]lang=(\w+)/) || [])[1];
    if (q && LANGS.includes(q.toLowerCase())) localStorage.setItem(KEY, q.toLowerCase());
    const s = (localStorage.getItem(KEY) || "th").toLowerCase();
    if (LANGS.includes(s)) lang = s;
  } catch (e) { /* private mode: stay Thai */ }

  const root = document.documentElement;
  root.lang = lang === "zh" ? "zh-CN" : lang;
  root.dataset.lang = lang;

  const TH = /[\u0E00-\u0E7F]/;
  // a "run" = Thai words, may contain single spaces between Thai words (same rule as the dictionary builder)
  const RUN = /[\u0E00-\u0E7F](?:[\u0E00-\u0E7F]|[ \u00a0](?=[\u0E00-\u0E7F]))*/g;
  const idx = lang === "en" ? 0 : 1;
  const DICT = window.PIU_I18N_DICT || {};

  // English-only labels that should also become Chinese (exact text, trimmed)
  const ZH_EXACT = {
    "Production": "生产", "Quality": "质量", "Reports": "报表", "People": "人员",
    "Dashboard / TV": "看板 / 电视", "Skill Matrix": "技能矩阵", "Skill matrix": "技能矩阵",
    "Daily Check": "日常点检", "First Piece": "首件", "First piece": "首件", "Export CSV": "导出 CSV",
    "Traceability": "追溯", "Live feed": "实时动态", "Downtime": "停线", "Ready": "就绪",
    "Plan vs actual": "计划对比实际", "Plan vs Actual": "计划对比实际", "Forecast": "预测",
    "Output": "产量", "Target": "目标", "Actual": "实际", "Hourly": "每小时", "Rework": "返工",
    "Availability": "可用率", "Performance": "性能", "Quality rate": "良率",
    "LIVE": "实时", "Live": "实时"
  };

  // patterns handled before word lookup (Thai units glued to numbers)
  const RULES = {
    en: [[/ทางเดิน · (?=Walkway)/g, ""], [/โหมด (TV|DEMO)/g, "$1 mode"], [/(\d+)\s?สถานี(?! ?\d|[\u0E00-\u0E7F])/g, "$1 stations"], [/(\d+)\s?รุ่น(?! ?\d|[\u0E00-\u0E7F])/g, "$1 models"], [/(\d{1,2}[:.]\d{2})\s?น\./g, "$1"], [/(\d)\s?น\./g, "$1 min"], [/ชม\./g, "hr"], [/(\d)\s?วิ(?![\u0E00-\u0E7F])/g, "$1 s"]],
    zh: [[/ทางเดิน · Walkway/g, "通道 · Walkway"], [/โหมด (TV|DEMO)/g, "$1 模式"], [/(\d+)\s?สถานี(?! ?\d|[\u0E00-\u0E7F])/g, "$1 个工位"], [/(\d+)\s?รุ่น(?! ?\d|[\u0E00-\u0E7F])/g, "$1 个型号"], [/(\d{1,2}[:.]\d{2})\s?น\./g, "$1"], [/(\d)\s?น\./g, "$1 分钟"], [/ชม\./g, "小时"], [/(\d)\s?วิ(?![\u0E00-\u0E7F])/g, "$1 秒"]]
  };

  // whole phrases that read better as one piece (checked before word lookup)
  const PHRASES = {
    en: [["ออกจากโหมด TV", "Exit TV mode"], ["สายการประกอบ PIU", "PIU assembly line"], ["รายงาน PDF", "PDF report"], ["ลิงก์จอ TV", "TV screen link"], ["ตั้งค่าสิทธิ์ Role", "Role permissions"],
      ["รายการ NG วันนี้", "Today's NG list"], ["OEE สด", "Live OEE"], ["OEE ของวัน", "Day OEE"], ["ค้นประวัติ Serial", "Serial history"]],
    zh: [["ออกจากโหมด TV", "退出电视模式"], ["สายการประกอบ PIU", "PIU 装配线"], ["รายงาน PDF", "PDF 报表"], ["ลิงก์จอ TV", "电视屏幕链接"], ["ตั้งค่าสิทธิ์ Role", "角色权限设置"],
      ["รายการ NG วันนี้", "今日不良列表"], ["OEE สด", "实时 OEE"], ["OEE ของวัน", "当日 OEE"], ["ค้นประวัติ Serial", "Serial 记录查询"]]
  };
  const cache = new Map();
  function lookupRun(run) {
    const k = run.replace(/\u00a0/g, " ");
    const hit = DICT[k];
    if (hit && hit[idx] != null) return hit[idx];
    // try to cover the run with known phrases (longest first); all words must be known
    const w = k.split(" ");
    if (w.length < 2) return null;
    const out = [];
    let i = 0;
    while (i < w.length) {
      let j = w.length, found = null;
      for (; j > i; j--) { const h = DICT[w.slice(i, j).join(" ")]; if (h && h[idx] != null) { found = h[idx]; break; } }
      if (found == null) return null;
      out.push(found); i = j;
    }
    return out.filter(Boolean).join(lang === "zh" ? "" : " ");
  }

  function t(s) {
    if (lang === "th" || s == null) return s;
    s = String(s);
    if (!s) return s;
    if (cache.has(s)) return cache.get(s);
    let r = s;
    if (lang === "zh" && !TH.test(s)) {
      const k = s.trim();
      if (ZH_EXACT[k]) r = s.replace(k, ZH_EXACT[k]);
    } else if (TH.test(s)) {
      PHRASES[lang].forEach(([a, b]) => { if (r.indexOf(a) >= 0) r = r.split(a).join(b); });
      RULES[lang].forEach(([re, to]) => { r = r.replace(re, to); });
      r = r.replace(RUN, (run, off, all) => {
        const tr = lookupRun(run);
        if (tr == null) return run;
        if (lang === "en" && tr) {
          const before = all[off - 1], after = all[off + run.length];
          return (before && /[A-Za-z0-9)%]/.test(before) ? " " : "") + tr + (after && /[A-Za-z0-9(]/.test(after) ? " " : "");
        }
        return tr;
      });
      if (lang === "en") {
        r = r.replace(/ {2,}/g, " ");
        // a label that starts with a translated word starts with a capital letter
        if (/^\s*[\u0E00-\u0E7F]/.test(s)) r = r.replace(/^(\s*)([a-z])/, (m, a, c) => a + c.toUpperCase());
      }
    }
    if (cache.size > 5000) cache.clear();
    cache.set(s, r);
    return r;
  }

  /* ---------- DOM ---------- */
  const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1 };
  const ATTRS = ["placeholder", "title", "aria-label", "alt"];
  function skipEl(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (SKIP_TAGS[e.tagName]) return true;
      if (e.getAttribute("translate") === "no" || e.isContentEditable) return true;
    }
    return false;
  }
  function doText(n) {
    const v = n.data;
    if (!v || (lang !== "zh" && !TH.test(v))) return;
    if (!n.parentElement || skipEl(n.parentElement)) return;
    const r = t(v);
    if (r !== v) n.data = r;
  }
  function doAttrs(el) {
    if (skipEl(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && TH.test(v)) { const r = t(v); if (r !== v) el.setAttribute(a, r); }
    }
  }
  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) { doText(node); return; }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    if (node.nodeType === 1) { if (skipEl(node)) return; doAttrs(node); }
    const doc = node.ownerDocument || node;
    const tw = doc.createTreeWalker(node, 5 /* elements + text */, {
      acceptNode: (x) => (x.nodeType === 1 && (SKIP_TAGS[x.tagName] || x.getAttribute("translate") === "no") ? 2 /* reject subtree */ : 1)
    });
    let x;
    while ((x = tw.nextNode())) {
      if (x.nodeType === 3) { const v = x.data; if (v && (lang === "zh" || TH.test(v))) { const r = t(v); if (r !== v) x.data = r; } }
      else if (x.hasAttribute("placeholder") || x.hasAttribute("title") || x.hasAttribute("aria-label") || x.hasAttribute("alt")) doAttrs(x);
    }
  }

  function observe(doc) {
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") { const v = m.target.getAttribute(m.attributeName); if (v && TH.test(v) && !skipEl(m.target)) { const r = t(v); if (r !== v) m.target.setAttribute(m.attributeName, r); } }
        else m.addedNodes.forEach((n) => { if (n.nodeType === 3) doText(n); else if (n.nodeType === 1 && !skipEl(n)) walk(n); });
      }
    });
    mo.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    return mo;
  }

  // extra CSS for EN / ZH: hide the small English sub-titles that repeat the (now translated) heading
  const HIDE_CSS = "span.en,.nav-gt>small,.gh-chips span.th-only{display:none!important}";
  function addCss(doc) {
    if (lang === "th") return;
    const st = doc.createElement("style"); st.id = "i18nCss";
    st.textContent = HIDE_CSS + (lang === "zh" ? 'body,button,input,select,textarea{font-family:"IBM Plex Sans Thai","PingFang SC","Hiragino Sans GB","Noto Sans SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif}' : "");
    (doc.head || doc.documentElement).appendChild(st);
  }

  /** translate a whole other document (print / PDF iframes) */
  function apply(doc) {
    if (lang === "th" || !doc) return;
    try {
      doc.documentElement.lang = root.lang;
      addCss(doc);
      walk(doc.documentElement);
      if (doc.title) doc.title = t(doc.title);
    } catch (e) { /* ignore */ }
  }

  function markUi() {
    document.querySelectorAll("[data-ui-lang]").forEach((b) => { if (!b.closest(".lang-menu") && !b.hasAttribute("data-ui-next")) b.classList.toggle("active", b.dataset.uiLang === lang); });
    const lt = document.getElementById("langText"); if (lt) lt.textContent = SHORT[lang];
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", markUi); else markUi();

  if (lang !== "th") {
    addCss(document);
    observe(document);
    const first = () => walk(document.documentElement);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", first); else first();
  }

  /* ---------- switch ---------- */
  function set(l) {
    l = String(l || "").toLowerCase();
    if (!LANGS.includes(l) || l === lang) { closeMenu(); return; }
    try { localStorage.setItem(KEY, l); } catch (e) { /* ignore */ }
    // remove ?lang= so the stored choice wins next time
    let url = location.href.replace(/([?&])lang=\w+&?/, "$1").replace(/[?&]$/, "");
    url = url.replace(/&lang=\w+/, "");
    if (url === location.href) location.reload(); else location.replace(url);
  }

  let menuEl = null;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
  function openMenu(anchor) {
    closeMenu();
    const m = document.createElement("div");
    m.className = "lang-menu"; m.setAttribute("translate", "no"); m.setAttribute("role", "menu");
    m.innerHTML = LANGS.map((l) => `<button type="button" role="menuitem" data-ui-lang="${l}" class="${l === lang ? "on" : ""}"><b>${SHORT[l]}</b><span>${NAMES[l]}</span>${l === lang ? "<i>✓</i>" : ""}</button>`).join("");
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    const w = m.offsetWidth || 180;
    m.style.top = Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6) + "px";
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + "px";
    menuEl = m;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-ui-lang]");
    if (b) { e.preventDefault(); set(b.dataset.uiLang); return; }
    const o = e.target.closest && e.target.closest("[data-lang-menu]");
    if (o) { e.preventDefault(); e.stopPropagation(); if (menuEl) closeMenu(); else openMenu(o); return; }
    if (menuEl && !menuEl.contains(e.target)) closeMenu();
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
  window.addEventListener("resize", closeMenu);

  /** segmented control markup: <div class="seg lang-seg">TH EN 中文</div> */
  function segHtml(cls) {
    return `<div class="seg lang-seg ${cls || ""}" translate="no" role="group" aria-label="Language">${LANGS.map((l) => `<button type="button" data-ui-lang="${l}" class="${l === lang ? "active" : ""}">${SHORT[l]}</button>`).join("")}</div>`;
  }
  function next() { return LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]; }

  const DOW = {
    th: ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"],
    en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    zh: ["日", "一", "二", "三", "四", "五", "六"]
  };

  window.PIU_I18N = {
    lang, langs: LANGS, names: NAMES, short: SHORT,
    locale: LOCALES[lang],
    t, apply, set, next, segHtml, openMenu, closeMenu,
    dow: (i) => DOW[lang][i],
    /** OWS / document language to prefer: TH for Thai, EN for English and Chinese */
    docLang: lang === "th" ? "TH" : "EN"
  };
})();
