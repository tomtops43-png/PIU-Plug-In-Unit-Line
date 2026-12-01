/**
 * PIU Line Web — Google Apps Script backend
 * ---------------------------------------------------------------
 * Database : the Google Sheet this script is bound to
 * Sheets   : Master, DocIndex, Users, DailyCheck, FirstPiece, Traceability
 * Deploy   : Deploy > New deployment > Web app
 *            Execute as: Me   |   Who has access: Anyone
 * Security : every request must carry the token stored in
 *            Script Properties (key API_TOKEN). Run initToken() once.
 *
 * GET  ?action=ping|bootstrap|login|status|trace&token=...
 * POST {token, action:"submit", kind:"daily"|"fp"|"trace", clientId, createdAt, data}
 */

var TZ = 'Asia/Bangkok';

var SHEETS = {
  Master:       ['Type', 'Model', 'Station', 'Step', 'Item', 'Criteria', 'InputType', 'Min', 'Max', 'Unit', 'Note', 'Active'],
  DocIndex:     ['Model', 'Station', 'Lang', 'DocType', 'DocNo', 'Rev', 'Url', 'UpdatedAt', 'Active'],
  Users:        ['EmpID', 'Name', 'Role', 'Active'],
  DailyCheck:   ['Timestamp', 'Date', 'Time', 'Shift', 'Model', 'EmpID', 'Name', 'Step', 'Item', 'Value', 'Result', 'Remark', 'ClientId'],
  FirstPiece:   ['Timestamp', 'Date', 'Time', 'Shift', 'Model', 'Station', 'Serial', 'EmpID', 'Name', 'Step', 'Item', 'Value', 'Min', 'Max', 'Unit', 'Result', 'Remark', 'Overall', 'ClientId'],
  Traceability: ['Timestamp', 'Date', 'Time', 'Shift', 'Serial', 'Model', 'Station', 'Result', 'EmpID', 'Name', 'Remark', 'Warning', 'ClientId']
};

var STATIONS = ['ST.01', 'ST.02', 'ST.03', 'ST.04', 'ST.05', 'ST.06', 'ST.07'];

// =============================================================
// HTTP entry points
// =============================================================
function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    checkToken_(p.token);
    switch (p.action) {
      case 'ping':      return json_({ ok: true, sheet: SpreadsheetApp.getActive().getName(), time: now_().iso });
      case 'bootstrap': return json_(bootstrap_());
      case 'login':     return json_(login_(p.empId));
      case 'status':    return json_(status_(p.model));
      case 'trace':     return json_(trace_(p.serial));
      default:          return json_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken_(body.token);
    if (body.action !== 'submit') throw new Error('Unknown action');
    if (!body.clientId) throw new Error('Missing clientId');
    lock.waitLock(20000);
    var kind = body.kind;
    var target = kind === 'daily' ? 'DailyCheck' : kind === 'fp' ? 'FirstPiece' : kind === 'trace' ? 'Traceability' : null;
    if (!target) throw new Error('Unknown kind');
    if (alreadySaved_(target, body.clientId)) return json_({ ok: true, duplicate: true, warnings: [] });
    var res = kind === 'daily' ? saveDaily_(body) : kind === 'fp' ? saveFp_(body) : saveTrace_(body);
    return json_(res);
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// =============================================================
// Reads
// =============================================================
function bootstrap_() {
  var master = rows_('Master')
    .filter(function (r) { return String(r.Active || 'Y').toUpperCase() !== 'N'; })
    .map(function (r) {
      return { type: String(r.Type).toUpperCase(), model: str_(r.Model) || '*', station: str_(r.Station) || '*', step: str_(r.Step),
               item: str_(r.Item), criteria: str_(r.Criteria), inputType: (str_(r.InputType) || 'OKNG').toUpperCase(),
               min: r.Min === '' ? '' : Number(r.Min), max: r.Max === '' ? '' : Number(r.Max), unit: str_(r.Unit), note: str_(r.Note), active: str_(r.Active) };
    });
  var docs = rows_('DocIndex').map(function (r) {
    return { model: str_(r.Model) || '*', station: str_(r.Station) || '*', lang: str_(r.Lang).toUpperCase(), docType: str_(r.DocType) || 'OWS',
             docNo: str_(r.DocNo), rev: str_(r.Rev), url: str_(r.Url), updatedAt: fmtDate_(r.UpdatedAt), active: str_(r.Active) };
  });
  return { ok: true, master: master, docs: docs, serverTime: now_().iso };
}

function login_(empId) {
  var u = findUser_(empId);
  if (!u) return { ok: false, error: 'ไม่พบรหัสพนักงาน ' + empId + ' หรือถูกปิดใช้งาน' };
  return { ok: true, user: u };
}

function status_(model) {
  var today = now_().date;
  var stations = {};
  STATIONS.forEach(function (s) { stations[s] = { ok: 0, ng: 0, last: null, fp: null }; });

  var tr = tailRows_('Traceability', 6000).filter(function (r) { return fmtDate_(r.Date) === today && (!model || str_(r.Model) === model); });
  tr.forEach(function (r) {
    var s = stations[str_(r.Station)]; if (!s) return;
    if (str_(r.Result) === 'NG') s.ng++; else s.ok++;
    s.last = { serial: str_(r.Serial), time: fmtTime_(r.Time), result: str_(r.Result), name: str_(r.Name) };
  });

  tailRows_('FirstPiece', 3000).forEach(function (r) {
    if (fmtDate_(r.Date) !== today || str_(r.Model) !== model) return;
    var s = stations[str_(r.Station)]; if (!s) return;
    s.fp = { result: str_(r.Overall), time: fmtTime_(r.Time), name: str_(r.Name), serial: str_(r.Serial) };
  });

  var daily = {};
  tailRows_('DailyCheck', 3000).forEach(function (r) {
    if (fmtDate_(r.Date) !== today) return;
    var sh = str_(r.Shift);
    var d = daily[sh] || (daily[sh] = { time: fmtTime_(r.Time), name: str_(r.Name), ng: 0, ids: {} });
    if (!d.ids[r.ClientId]) { d.ids = {}; d.ids[r.ClientId] = 1; d.ng = 0; d.time = fmtTime_(r.Time); d.name = str_(r.Name); }
    if (str_(r.Result) === 'NG') d.ng++;
  });
  Object.keys(daily).forEach(function (k) { delete daily[k].ids; });

  var first = STATIONS[0], last = STATIONS[STATIONS.length - 1];
  var input = {}, out = {}, ngSerials = {}, ngCount = 0;
  tr.forEach(function (r) {
    var s = str_(r.Serial);
    if (str_(r.Station) === first) input[s] = 1;
    if (str_(r.Station) === last && str_(r.Result) === 'OK') out[s] = 1;
    if (str_(r.Result) === 'NG') { ngSerials[s] = 1; ngCount++; }
  });
  var outKeys = Object.keys(out);
  var good = outKeys.filter(function (s) { return !ngSerials[s]; }).length;
  var feed = tr.slice(-30).reverse().map(function (r) {
    return { time: fmtTime_(r.Time), serial: str_(r.Serial), station: str_(r.Station), result: str_(r.Result), name: str_(r.Name), remark: str_(r.Remark) };
  });
  return {
    ok: true, date: today, stations: stations, daily: daily, feed: feed,
    kpi: { input: Object.keys(input).length, output: outKeys.length, ng: ngCount, fpy: outKeys.length ? Math.round(100 * good / outKeys.length) : null }
  };
}

function trace_(serial) {
  serial = String(serial || '').trim().toUpperCase();
  if (!serial) return { ok: true, rows: [] };
  var rows = rows_('Traceability').filter(function (r) { return str_(r.Serial).toUpperCase() === serial; }).map(function (r) {
    return { date: fmtDate_(r.Date), time: fmtTime_(r.Time), serial: str_(r.Serial), model: str_(r.Model), station: str_(r.Station),
             result: str_(r.Result), empId: str_(r.EmpID), name: str_(r.Name), remark: str_(r.Remark), warning: str_(r.Warning) };
  });
  return { ok: true, rows: rows };
}

// =============================================================
// Writes (server-side validation)
// =============================================================
function saveTrace_(body) {
  var d = body.data || {};
  var serial = String(d.serial || '').trim().toUpperCase();
  if (!serial) throw new Error('ไม่มี Serial');
  if (STATIONS.indexOf(d.station) < 0) throw new Error('สถานีไม่ถูกต้อง: ' + d.station);
  if (['OK', 'NG'].indexOf(d.result) < 0) throw new Error('ผลต้องเป็น OK หรือ NG');
  if (d.result === 'NG' && !String(d.remark || '').trim()) throw new Error('งาน NG ต้องระบุอาการ');
  var user = requireUser_(d.empId);
  checkModel_(d.model);

  var prev = rows_('Traceability').filter(function (r) { return str_(r.Serial).toUpperCase() === serial; });
  var warnings = [];
  if (prev.some(function (r) { return str_(r.Station) === d.station && str_(r.Result) === 'OK'; })) warnings.push('Serial นี้เคยผ่าน ' + d.station + ' แล้ว');
  var idx = STATIONS.indexOf(d.station);
  if (idx > 0) {
    var need = STATIONS[idx - 1];
    if (!prev.some(function (r) { return str_(r.Station) === need && str_(r.Result) === 'OK'; })) warnings.push('ยังไม่พบบันทึกผ่าน ' + need);
  }
  if (prev.length && str_(prev[0].Model) && str_(prev[0].Model) !== d.model) warnings.push('รุ่นไม่ตรงกับที่เคยบันทึก (' + str_(prev[0].Model) + ')');

  var t = when_(body.createdAt);
  append_('Traceability', [[t.iso, t.date, t.time, str_(d.shift), serial, d.model, d.station, d.result, user.empId, user.name, str_(d.remark), warnings.join(' | '), body.clientId]]);
  return { ok: true, warnings: warnings };
}

function saveDaily_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  var master = rows_('Master').filter(function (r) { return String(r.Type).toUpperCase() === 'DAILY' && String(r.Active || 'Y').toUpperCase() !== 'N'; });
  var items = d.items || [];
  if (!items.length) throw new Error('ไม่มีรายการตรวจ');
  var t = when_(body.createdAt);
  var out = items.map(function (x) {
    var m = master.filter(function (r) { return str_(r.Step) === str_(x.step); })[0];
    var result = m ? evaluate_(m, x.value) : (x.value === 'NG' ? 'NG' : x.value === 'OK' ? 'OK' : '');
    if (result === 'NG' && !String(x.remark || '').trim()) throw new Error('ข้อ ' + x.step + ' NG ต้องระบุอาการ');
    return [t.iso, t.date, t.time, str_(d.shift), str_(d.model), user.empId, user.name, str_(x.step), m ? str_(m.Item) : str_(x.item), str_(x.value), result, str_(x.remark), body.clientId];
  });
  append_('DailyCheck', out);
  var ng = out.filter(function (r) { return r[10] === 'NG'; }).length;
  return { ok: true, overall: ng ? 'NG' : 'OK', ng: ng, warnings: [] };
}

function saveFp_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  checkModel_(d.model);
  if (STATIONS.indexOf(d.station) < 0) throw new Error('สถานีไม่ถูกต้อง');
  var serial = String(d.serial || '').trim().toUpperCase();
  if (!serial) throw new Error('ไม่มี Serial ของชิ้นงานแรก');
  var master = rows_('Master').filter(function (r) {
    return String(r.Type).toUpperCase() === 'FP' && String(r.Active || 'Y').toUpperCase() !== 'N' &&
      matches_(r.Model, d.model) && matches_(r.Station, d.station);
  });
  var t = when_(body.createdAt);
  var rows = (d.items || []).map(function (x) {
    // spec comes from the Master sheet, never from the tablet
    var m = master.filter(function (r) { return str_(r.Step) === str_(x.step) && str_(r.Item) === str_(x.item); })[0] ||
            master.filter(function (r) { return str_(r.Step) === str_(x.step); })[0];
    var result = m ? evaluate_(m, x.value) : '';
    if (!m) result = 'NG';
    return { m: m, x: x, result: result };
  });
  if (!rows.length) throw new Error('ไม่มีรายการตรวจ');
  var overall = rows.some(function (r) { return r.result !== 'OK'; }) ? 'NG' : 'OK';
  append_('FirstPiece', rows.map(function (r) {
    var m = r.m || {};
    return [t.iso, t.date, t.time, str_(d.shift), d.model, d.station, serial, user.empId, user.name, str_(r.x.step),
            m.Item ? str_(m.Item) : str_(r.x.item), str_(r.x.value), m.Min === undefined ? '' : m.Min, m.Max === undefined ? '' : m.Max,
            str_(m.Unit), r.result || 'NG', str_(r.x.remark) || (r.m ? '' : 'ไม่พบหัวข้อใน Master'), overall, body.clientId];
  }));
  return { ok: true, overall: overall, warnings: [] };
}

function evaluate_(m, value) {
  var type = (str_(m.InputType) || 'OKNG').toUpperCase();
  if (type === 'NUMBER') {
    if (value === '' || value === null || value === undefined || isNaN(Number(value))) return 'NG';
    var n = Number(value);
    if (m.Min !== '' && m.Min !== null && n < Number(m.Min)) return 'NG';
    if (m.Max !== '' && m.Max !== null && n > Number(m.Max)) return 'NG';
    return 'OK';
  }
  return value === 'OK' ? 'OK' : 'NG';
}

// =============================================================
// Helpers
// =============================================================
function checkToken_(tok) {
  var want = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!want) throw new Error('ยังไม่ได้ตั้ง API_TOKEN (รัน initToken ใน Apps Script)');
  if (String(tok || '') !== want) throw new Error('Token ไม่ถูกต้อง');
}
function findUser_(empId) {
  empId = String(empId || '').trim();
  if (!empId) return null;
  var r = rows_('Users').filter(function (u) { return str_(u.EmpID) === empId && String(u.Active || 'Y').toUpperCase() !== 'N'; })[0];
  return r ? { empId: str_(r.EmpID), name: str_(r.Name), role: str_(r.Role) } : null;
}
function requireUser_(empId) {
  var u = findUser_(empId);
  if (!u) throw new Error('ผู้ใช้ ' + empId + ' ไม่มีสิทธิ์บันทึก');
  return u;
}
function checkModel_(model) {
  var models = rows_('Master').filter(function (r) { return String(r.Type).toUpperCase() === 'MODEL'; }).map(function (r) { return str_(r.Model); });
  if (models.length && models.indexOf(model) < 0) throw new Error('ไม่รู้จักรุ่น ' + model);
}
function matches_(v, want) { v = str_(v); return !v || v === '*' || v === want; }
function str_(v) { return v === null || v === undefined ? '' : (v instanceof Date ? fmtDate_(v) : String(v).trim()); }

function sheet_(name) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('ไม่พบชีต ' + name + ' (รัน setupSheets ก่อน)');
  return sh;
}
function rows_(name) {
  var sh = sheet_(name);
  var v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  var h = v[0].map(String);
  return v.slice(1).filter(function (r) { return r.join('') !== ''; }).map(function (r) {
    var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o;
  });
}
function tailRows_(name, n) {
  var sh = sheet_(name), last = sh.getLastRow();
  if (last < 2) return [];
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var start = Math.max(2, last - n + 1);
  return sh.getRange(start, 1, last - start + 1, h.length).getValues().map(function (r) {
    var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o;
  });
}
function append_(name, rows) {
  var sh = sheet_(name);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}
function alreadySaved_(name, clientId) {
  var sh = sheet_(name);
  var col = SHEETS[name].indexOf('ClientId') + 1;
  if (sh.getLastRow() < 2) return false;
  return !!sh.getRange(2, col, sh.getLastRow() - 1, 1).createTextFinder(clientId).matchEntireCell(true).findNext();
}
function now_() { return when_(null); }
function when_(iso) {
  var d = iso ? new Date(iso) : new Date();
  if (isNaN(d.getTime()) || d.getTime() > Date.now() + 5 * 60000) d = new Date(); // ignore bad/future client clocks
  return { iso: Utilities.formatDate(d, TZ, "yyyy-MM-dd'T'HH:mm:ss"), date: Utilities.formatDate(d, TZ, 'yyyy-MM-dd'), time: Utilities.formatDate(d, TZ, 'HH:mm') };
}
function fmtDate_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
function fmtTime_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'HH:mm') : String(v || '').slice(0, 5); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// =============================================================
// One-time setup (run from the Apps Script editor)
// =============================================================

/** Creates any missing sheets with headers. Safe to run again: existing data is kept. */
function setupSheets() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var h = SHEETS[name];
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, h.length).setValues([h]);
    sh.getRange(1, 1, 1, h.length).setFontWeight('bold').setBackground('#0b1426').setFontColor('#e8eefb');
    sh.setFrozenRows(1);
    // keep dates/times/codes as plain text so Sheets does not convert them
    ['Date', 'Time', 'Step', 'EmpID', 'Serial', 'Rev', 'ClientId', 'Timestamp', 'Station'].forEach(function (col) {
      var i = h.indexOf(col);
      if (i >= 0) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });
  var tmp = ss.getSheetByName('Sheet1') || ss.getSheetByName('แผ่น1');
  if (tmp && tmp.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(tmp);
  SpreadsheetApp.getUi && Logger.log('Sheets ready');
}

/**
 * Fills DocIndex from a Google Drive folder of OWS PDFs.
 * File names must look like:  OWS_<Model>_<ST.0x>_<TH|EN>_<Rev>.pdf
 *   e.g. OWS_KSB100DTR48S332-7978-3_ST.01_TH_Rev0.pdf
 * Put the folder ID (from the folder URL) in Script Properties as OWS_FOLDER_ID,
 * or edit the line below, then run syncDocIndex. Existing rows with the same
 * Model/Station/Lang/Rev are updated, new files are added.
 * SHARE_LINK = true makes each file "anyone with the link can view" so tablets
 * that are not signed in to Google can still open the OWS.
 */
function syncDocIndex() {
  var SHARE_LINK = true;
  var folderId = PropertiesService.getScriptProperties().getProperty('OWS_FOLDER_ID') || '';
  if (!folderId) throw new Error('ใส่ OWS_FOLDER_ID ใน Script Properties ก่อน');
  var docNo = {};
  rows_('Master').forEach(function (r) { if (String(r.Type).toUpperCase() === 'MODEL') docNo[str_(r.Model)] = str_(r.Note); });
  var sh = sheet_('DocIndex');
  var data = sh.getDataRange().getValues();
  var key = function (m, s, l, rev) { return [m, s, l, rev].join('|'); };
  var index = {};
  for (var i = 1; i < data.length; i++) index[key(data[i][0], data[i][1], data[i][2], data[i][5])] = i + 1;
  var files = DriveApp.getFolderById(folderId).getFiles();
  var added = 0, updated = 0;
  while (files.hasNext()) {
    var f = files.next();
    var m = f.getName().match(/^OWS_(.+)_(ST\.\d{2})_(TH|EN)_(Rev[\w.]+)\.pdf$/i);
    if (!m) continue;
    if (SHARE_LINK) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {} }
    var row = [m[1], m[2], m[3].toUpperCase(), 'OWS', docNo[m[1]] || '', m[4], f.getUrl(), Utilities.formatDate(f.getLastUpdated(), TZ, 'yyyy-MM-dd HH:mm'), 'Y'];
    var k = key(row[0], row[1], row[2], row[5]);
    if (index[k]) { sh.getRange(index[k], 1, 1, row.length).setValues([row]); updated++; }
    else { sh.appendRow(row); index[k] = sh.getLastRow(); added++; }
  }
  Logger.log('DocIndex: added ' + added + ', updated ' + updated);
}

/** Creates a random API_TOKEN (once) and prints it to the log. */
function initToken() {
  var props = PropertiesService.getScriptProperties();
  var tok = props.getProperty('API_TOKEN');
  if (!tok) {
    tok = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    props.setProperty('API_TOKEN', tok);
  }
  Logger.log('API_TOKEN = ' + tok);
  return tok;
}
