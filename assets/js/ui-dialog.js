/* PIU Line · one shared, PIU-styled dialog instead of the browser's alert() / confirm() / prompt().
 * window.PIU_DLG.ask(o)      -> Promise<string|true|null>   (null = ยกเลิก)
 *   o = { title, msg, icon, tone: "info"|"ok"|"warn"|"ng", meta: [[label, value], ...],
 *         input: { label, value, placeholder, chips: [..], required, readonly, select, multiline },
 *         ok: "ยืนยัน", cancel: "ยกเลิก" (false = no cancel button), okTone: "primary"|"danger"|"ok", extra: { label, onClick(inputEl) } }
 * window.PIU_DLG.confirm(msg, o) -> Promise<boolean>
 * window.PIU_DLG.alert(msg, o)   -> Promise<void>
 * window.PIU_DLG.prompt(msg, value, o) -> Promise<string|null>
 * Enter = ยืนยัน, Esc = ยกเลิก, input autofocus. A <dialog class="dlg">, so on phones it is a bottom sheet (mobile.css).
 */
(function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ICON = { info: "ℹ️", ok: "✅", warn: "⚠️", ng: "🚨" };
  let dlg = null, queue = Promise.resolve();

  function el() {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "dlg ux-dlg"; dlg.id = "uxDlg";
    dlg.setAttribute("aria-labelledby", "uxTitle");
    document.body.appendChild(dlg);
    return dlg;
  }

  function open(o) {
    o = o || {};
    return new Promise((resolve) => {
      const d = el(), tone = o.tone || "info", inp = o.input;
      const back = document.activeElement;
      const meta = (o.meta || []).filter((m) => m && m[1] != null && m[1] !== "");
      const field = !inp ? "" : (inp.multiline
        ? `<textarea id="uxIn" class="input ux-in" rows="3" placeholder="${esc(inp.placeholder || "")}"${inp.readonly ? " readonly" : ""}>${esc(inp.value || "")}</textarea>`
        : `<input id="uxIn" class="input ux-in" autocomplete="off" enterkeyhint="done" placeholder="${esc(inp.placeholder || "")}" value="${esc(inp.value || "")}"${inp.readonly ? " readonly" : ""}>`);
      d.className = "dlg ux-dlg tone-" + tone;
      d.innerHTML = `<form class="dlg-body ux-body" method="dialog" novalidate>
        <div class="ux-head"><span class="ux-ico" aria-hidden="true">${o.icon || ICON[tone] || ICON.info}</span><h2 id="uxTitle">${esc(o.title || "")}</h2></div>
        ${meta.length ? `<div class="ux-meta">${meta.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>` : ""}
        ${o.msg ? `<p class="ux-msg">${esc(o.msg).replace(/\n/g, "<br>")}</p>` : ""}
        ${inp && inp.label ? `<label class="lbl" for="uxIn">${esc(inp.label)}</label>` : ""}
        ${inp && inp.chips && inp.chips.length ? `<div class="ux-chips">${inp.chips.map((c) => `<button type="button" data-chip="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}
        ${field}
        <div class="ux-err" id="uxErr" hidden></div>
        <div class="ux-acts">
          ${o.cancel === false ? "" : `<button type="button" class="btn btn-ghost" data-act="no">${esc(o.cancel || "ยกเลิก")}</button>`}
          ${o.extra ? `<button type="button" class="btn btn-ghost" data-act="extra">${esc(o.extra.label)}</button>` : ""}
          <button type="submit" class="btn ${o.okTone === "danger" ? "btn-danger" : o.okTone === "ok" ? "btn-ok" : "btn-primary"}" data-act="yes">${esc(o.ok || "ยืนยัน")}</button>
        </div>
      </form>`;
      const form = d.querySelector("form"), input = d.querySelector("#uxIn"), err = d.querySelector("#uxErr");
      let done = false;
      const finish = (val) => {
        if (done) return; done = true;
        if (d.open) d.close();
        // give focus back (scanner box on the pack page keeps working)
        setTimeout(() => { const pk = document.getElementById("pkInput"); if (pk && pk.offsetParent && !document.querySelector("dialog[open]")) pk.focus(); else if (back && back.focus && document.contains(back)) back.focus(); }, 30);
        resolve(val);
      };
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (!inp) return finish(true);
        const v = input.value.trim();
        if (inp.required && !v) { err.textContent = inp.requiredMsg || "กรุณากรอกข้อมูล"; err.hidden = false; input.focus(); return; }
        finish(v);
      });
      d.querySelector('[data-act="no"]') && (d.querySelector('[data-act="no"]').onclick = () => finish(null));
      if (o.extra) d.querySelector('[data-act="extra"]').onclick = () => o.extra.onClick(input, d);
      d.oncancel = (e) => { e.preventDefault(); if (o.cancel === false) finish(inp ? input.value.trim() : true); else finish(null); }; // Esc
      d.onclick = (e) => { if (e.target === d && o.cancel !== false) finish(null); }; // tap on the dimmed backdrop
      d.querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => {
        const c = b.dataset.chip, cur = input.value.trim();
        if (b.classList.contains("sel")) { input.value = cur.split(/\s*,\s*/).filter((x) => x && x !== c).join(", "); b.classList.remove("sel"); }
        else { input.value = cur ? cur + ", " + c : c; b.classList.add("sel"); }
        err.hidden = true; input.focus();
      }));
      if (input && input.tagName === "TEXTAREA") input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
      if (input) input.addEventListener("input", () => (err.hidden = true));
      d.showModal();
      setTimeout(() => {
        if (input) { input.focus(); if (inp.select || inp.readonly) input.select(); else { const n = input.value.length; try { input.setSelectionRange(n, n); } catch (e) { /* ignore */ } } }
        else d.querySelector('[data-act="yes"]').focus();
      }, 40);
    });
  }

  // one at a time: a second call waits for the first to close
  function ask(o) { const p = queue.then(() => open(o)); queue = p.catch(() => {}); return p; }

  window.PIU_DLG = {
    ask,
    confirm: (msg, o) => ask(Object.assign({ title: "ยืนยัน", msg, tone: "warn" }, o)).then((v) => v === true),
    alert: (msg, o) => ask(Object.assign({ title: "แจ้งเตือน", msg, cancel: false, ok: "ตกลง" }, o)).then(() => undefined),
    prompt: (msg, value, o) => ask(Object.assign({ title: msg, input: { value: value || "" } }, o))
  };
})();
