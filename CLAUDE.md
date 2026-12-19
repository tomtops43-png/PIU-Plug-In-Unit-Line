# PIU Line Web — rules for every change

- Most operators and line leaders use this app on their **phones** (Android + iPhone). Every change must work and look right at phone width (<= 820 px, test at 390 px and 412 px) as well as on PC/tablet.
  - No element may make the page wider than the screen (iOS zooms the whole app out). Grid/flex children need `min-width: 0`; wide tables go inside `.table-wrap`.
  - Inputs must stay >= 16 px on phones (otherwise iOS zooms in on focus).
  - Touch targets >= 44 px.
  - New main menus: add the button inside the matching `.nav-group` of `#mainNav` in `index.html` (PC = grouped side bar, foldable / mini icons; add a new `.nav-group` with a `.nav-gt` title for a new kind of work). The phone bottom bar / "เมนู" sheet copies the groups automatically (`assets/js/mobile.js`). Add a short label to `SHORT` in `mobile.js` and a permission key `m_<view>` (PERM_GROUPS in `api.js` = PERM_DEFAULT in `Code.gs`).
  - New dialogs: use `<dialog class="dlg">`; on phones it becomes a bottom sheet automatically.
- Phone layer lives in `assets/css/mobile.css` + `assets/js/mobile.js` (splash, loading bar, pull-to-refresh, bottom tab bar, install hint).
- When a JS/CSS file changes, bump `?v=N` in `index.html` and `CACHE` in `sw.js`.
- UI text is Thai first. Light (white) theme is the default.
- Real data (employee list, exam bank, GAS URL/token) never goes into this public repo.
