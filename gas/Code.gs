/**
 * PIU Line Web — Google Apps Script backend
 * ---------------------------------------------------------------
 * Database : the Google Sheet this script is bound to
 * Sheets   : Master, DocIndex, Users, DailyCheck, FirstPiece, Traceability,
 *            NGLog, Downtime, Plan, ExamConfig, ExamBank, ExamPractical, ExamResult, SkillMatrix
 * Deploy   : Deploy > New deployment > Web app
 *            Execute as: Me   |   Who has access: Anyone
 * Security : no setup on new phones (2026-12-18). ping / bootstrap / login are open;
 *            every other read needs a signed employee session (from login with PIN)
 *            OR the device token (Script Properties API_TOKEN, old setup links still work).
 *            Every write still needs the employee session (checkPermission_).
 *
 * GET  ?action=ping|bootstrap|login|status|report|export|trace&token=...
 *      TV screen: ?action=status|history&tv=<key from ?action=tvkey (ADMIN session)>
 * POST {token, action:"submit", kind, clientId, createdAt, data}
 *      kind = daily | fp | trace | ng | plan | andon_open | andon_close | user | model | exam | examq | exambank
 * Skill exams: GET ?action=exam (config + question bank), skillmatrix, examresults&empId=&skill=, examqueue
 *              photos of each practical exam are saved in the Drive folder EXAM_FOLDER_ID (created if missing)
 * Assembly practice: GET ?action=practice&from=&to= ; POST kind practice -> sheet PracticeLog (created on first save),
 *              photos in the Drive folder PRACTICE_FOLDER_ID (created if missing)
 * Daily check   : GET ?action=dailymonth&month=yyyy-MM (checks, confirmers, guide pictures); POST kind daily -> DailyCheck,
 *              dailyconf (second person confirms) -> DailyConfirm, dailyimg (guide picture of an item) -> DailyImage.
 *              Both sheets are created on first save; photos in the Drive folder DAILY_FOLDER_ID (created if missing)
 * ST.07 test results: the PC of the tester sends new lines of its daily CSV log (assets/st07-agent) with POST {action:"testlog", key, file, start, lines};
 *              the web page can upload a CSV too (kind testlog). One row per test run in the sheet TestRuns (created on first save).
 *              GET ?action=testruns&from&to&po | testrun&id | testerkey (ADMIN: key of the tester PC, may only add test logs)
 * Who works at each station: GET ?action=staff&from=&to= ; POST kind staff -> sheet StationStaff (created on first save); status has today's staffLog
 */

var TZ = 'Asia/Bangkok';

var SHEETS = {
  Master:       ['Type', 'Model', 'Station', 'Step', 'Item', 'Criteria', 'InputType', 'Min', 'Max', 'Unit', 'Note', 'Active', 'CT', 'PackQty', 'Barcode'],
  DocIndex:     ['Model', 'Station', 'Lang', 'DocType', 'DocNo', 'Rev', 'Url', 'UpdatedAt', 'Active'],
  Users:        ['EmpID', 'Name', 'Role', 'Active', 'Stations', 'TrainedDate', 'PinHash', 'Position', 'Dept', 'Perms'],
  // permissions per role, set by ADMIN on the web (page พนักงาน > ตั้งค่าสิทธิ์). Perms = comma list of keys, '-' = none. No row = defaults (PERM_DEFAULT).
  RolePerm:     ['Role', 'Perms', 'By', 'UpdatedAt'],
  DailyCheck:   ['Timestamp', 'Date', 'Time', 'Shift', 'Model', 'EmpID', 'Name', 'Step', 'Item', 'Value', 'Result', 'Remark', 'ClientId', 'Photo'],
  // the second person who confirms a daily check (ผู้ตรวจยืนยัน). CheckId = ClientId of the check in DailyCheck
  DailyConfirm: ['Timestamp', 'Date', 'Shift', 'CheckId', 'EmpID', 'Name', 'Note', 'ClientId'],
  // guide picture of a daily check item; latest row per Step wins, Url blank = removed
  DailyImage:   ['Timestamp', 'Step', 'Url', 'EmpID', 'Name', 'ClientId'],
  FirstPiece:   ['Timestamp', 'Date', 'Time', 'Shift', 'Model', 'Station', 'Serial', 'EmpID', 'Name', 'Step', 'Item', 'Value', 'Min', 'Max', 'Unit', 'Result', 'Remark', 'Overall', 'ClientId'],
  Traceability: ['Timestamp', 'Date', 'Time', 'Shift', 'Serial', 'Model', 'Station', 'Result', 'EmpID', 'Name', 'Remark', 'Warning', 'ClientId', 'Qty'],
  NGLog:        ['Timestamp', 'Date', 'Time', 'Serial', 'Model', 'Station', 'Defect', 'Cause', 'Action', 'Result', 'EmpID', 'Name', 'ClientId'],
  Downtime:     ['Id', 'Date', 'Start', 'End', 'Minutes', 'Model', 'Station', 'Category', 'Detail', 'OpenedBy', 'ClosedBy', 'Status', 'ClientId'],
  Plan:         ['Timestamp', 'Date', 'Shift', 'Model', 'Target', 'PerHour', 'Start', 'End', 'EmpID', 'Name', 'ClientId'],
  ExamConfig:   ['Type', 'Key', 'Name', 'NameTH', 'Category', 'CC', 'Value', 'Target', 'Order', 'Active', 'Note'],
  ExamBank:     ['QID', 'Skill', 'Part', 'Positions', 'Model', 'Question', 'ChoiceA', 'ChoiceB', 'ChoiceC', 'ChoiceD', 'Answer', 'Points', 'CC', 'Image', 'Ref', 'Active'],
  ExamPractical:['PID', 'Skill', 'Positions', 'Model', 'Station', 'Item', 'Criteria', 'Points', 'CC', 'Active'],
  ExamResult:   ['Timestamp', 'Date', 'Time', 'ExamId', 'EmpID', 'Name', 'Position', 'Skill', 'Model', 'ScoreA', 'ScoreB', 'ScoreC', 'Total', 'Level',
                 'CCFail', 'Taught', 'AssessorID', 'AssessorName', 'Photos', 'Detail', 'Note', 'ClientId', 'Kind'],
  // practical-exam queue: people scheduled / waiting for the hands-on exam (Status WAIT | DONE | CANCEL)
  ExamQueue:    ['Timestamp', 'QueueId', 'EmpID', 'Name', 'Position', 'Skill', 'Model', 'DueDate', 'Status', 'By', 'Note', 'ClientId'],
  // which skills a position (Scope POS) or one person (Scope EMP) must take; latest row per Scope+Key wins; Skills '-' = none, 'RESET' = back to the default
  SkillReq:     ['Timestamp', 'Scope', 'Key', 'Skills', 'By', 'ClientId'],
  // assembly practice (training evidence, not an exam): one row per employee; people who practised together share PracticeId + photos.
  // Date = day of the practice, Timestamp = when it was recorded
  PracticeLog:  ['Timestamp', 'PracticeId', 'Date', 'EmpID', 'Name', 'Position', 'Model', 'Stations', 'Qty', 'TrainerID', 'TrainerName', 'Note', 'Photos', 'ById', 'ByName', 'ClientId'],
  // who works at each station: every save adds rows "from Date + Time on, these people are at Station" (one row per person, EmpID '-' = nobody).
  // Rows are never changed, so the sheet also shows corrections. Timestamp = when it was recorded
  StationStaff: ['Timestamp', 'Date', 'Time', 'Station', 'EmpID', 'Name', 'Model', 'ById', 'ByName', 'ClientId'],
  // one row per test run of the ST.07 tester. RunId = date-time-line in the CSV, so sending a file again never doubles a run.
  // Detail = JSON [[topic, channel, limit, value, result], ...] (lists are read without it). Ref = extra columns the tester writes since 2026-12-14 (RefNum ...)
  TestRuns:     ['RunId', 'Date', 'Time', 'PO', 'Model', 'Plug', 'Result', 'Steps', 'Fail', 'Missing', 'FailItems', 'File', 'Source', 'ReceivedAt', 'Detail', 'Ref'],
  // last report of the program on the tester PC, one row per PC: to see from here why results do not arrive
  TestAgent:    ['PC', 'At', 'Version', 'StartedBy', 'Folder', 'Newest', 'Error', 'Files', 'Log']
};

var STATIONS = ['ST.01', 'ST.02', 'ST.03', 'ST.04', 'ST.05', 'ST.06', 'ST.07', 'ST.08'];
// ST.08 = Packing (2026-12-21, as in Schneider INDA0026: ST8 Packing). Pack scans are saved at ST.08.
// Pack scans made before that were saved at ST.07 (no per-station scan since 15-Dec), so both still count as output.
var PACK_ST = 'ST.08';
function isPackSt_(st) { st = str_(st); return st === PACK_ST || st === 'ST.07'; }

// =============================================================
// HTTP entry points
// =============================================================
function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    // TV screen link (Dashboard โหมด TV): read-only, only today's numbers, no employee login on the TV
    var viaTv = OPEN_GET[p.action] !== true && TV_GET[p.action] === true && !tokenOk_(p.token) && !sessionOk_(p.session) && tvOk_(p.tv);
    if (OPEN_GET[p.action] !== true && !viaTv) checkAccess_(p.token, p.session);
    if (viaTv) p.from = p.to = p.date = now_().date; // a TV link sees today only
    switch (p.action) {
      case 'ping':      return json_({ ok: true, sheet: SpreadsheetApp.getActive().getName(), time: now_().iso });
      case 'bootstrap': return json_(bootstrap_(tokenOk_(p.token) || sessionOk_(p.session), p.session));
      case 'login':     return json_({ ok: false, error: 'อัปเดตหน้าเว็บเป็นเวอร์ชันล่าสุด (เข้าสู่ระบบต้องใช้รหัสผ่าน)' });
      case 'status':    return json_(status_(p.model));
      case 'report':    return json_(status_(p.model, p.date, true));
      case 'export':    return json_(exportRows_(p.date || now_().date, p.model));
      case 'trace':     return json_(trace_(p.serial));
      case 'users':     return json_(users_());
      case 'history':   return json_(history_(p.from, p.to));
      case 'tvkey':     return json_(tvKey_(p.session, p.revoke === '1'));
      case 'exam':      return json_(examData_());
      case 'skillmatrix': return json_(skillMatrix_());
      case 'examresults': return json_(examResults_(p.empId, p.skill));
      case 'examqueue': return json_(examQueue_());
      case 'practice':  return json_(practiceList_(p.from, p.to));
      case 'dailymonth': return json_(dailyMonth_(p.month));
      case 'testruns':  return json_(testRuns_(p.from, p.to, p.po));
      case 'testrun':   return json_(testRun_(p.id));
      case 'testerkey': return json_(testerKey_(p.session, p.revoke === '1'));
      case 'staff':     return json_({ ok: true, log: staffLog_(p.from, p.to) });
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
    if (body.action === 'login') return json_(login_(body)); // open: the employee PIN is the check
    if (body.action === 'testlog') { // the tester PC has its own key, no employee session
      if (!testerOk_(body.key)) throw new Error('Tester key ไม่ถูกต้องหรือถูกยกเลิกแล้ว');
      var got = testParse_(body.file, body.start, body.lines);
      var rep = body.report && typeof body.report === 'object' ? body.report : null;
      if (got.runs.length || rep) lock.waitLock(20000);
      if (rep) testAgent_(body.pc, rep);
      if (got.runs.length) { got = testStore_(got, body.file, 'PC ' + str_(body.pc).slice(0, 40)); }
      var pr = PropertiesService.getScriptProperties(), seen = { at: now_().iso, pc: str_(body.pc).slice(0, 40) }, was = {};
      try { was = JSON.parse(pr.getProperty('TESTER_SEEN') || '{}'); } catch (x2) { /* start again */ }
      seen.newest = rep ? str_(rep.newest).slice(0, 80) : was.newest || ''; seen.error = rep ? str_(rep.error).slice(0, 200) : was.error || '';
      pr.setProperty('TESTER_SEEN', JSON.stringify(seen));
      return json_({ ok: true, added: got.added || 0, updated: got.updated || 0, runs: got.runs.length, skipped: got.skipped, sample: got.sample, parser: TEST_PARSER });
    }
    // writes: checkPermission_ below checks the signed employee session for every kind
    // (the first ADMIN on an empty Users sheet needs the device token instead)
    if (body.action !== 'submit') throw new Error('Unknown action');
    if (!body.clientId) throw new Error('Missing clientId');
    lock.waitLock(20000);
    var kind = body.kind;
    var TARGET = { daily: 'DailyCheck', fp: 'FirstPiece', trace: 'Traceability', ng: 'NGLog', plan: 'Plan', andon_open: 'Downtime', andon_close: 'Downtime', user: 'Users', model: 'Master',
                   exam: 'ExamResult', exambank: 'ExamBank', examq: 'ExamQueue', skillreq: 'SkillReq', examedit: 'ExamResult', roleperm: 'RolePerm', practice: 'PracticeLog', staff: 'StationStaff',
                   dailyconf: 'DailyConfirm', dailyimg: 'DailyImage', testlog: 'TestRuns' };
    var target = TARGET[kind];
    if (!target) throw new Error('Unknown kind');
    if (kind === 'practice' || kind === 'staff' || kind === 'dailyconf' || kind === 'dailyimg') logSheet_(target);
    if (kind !== 'andon_close' && kind !== 'user' && kind !== 'model' && kind !== 'exambank' && kind !== 'examedit' && kind !== 'roleperm' && kind !== 'testlog' && alreadySaved_(target, body.clientId)) return json_({ ok: true, duplicate: true, warnings: [] });
    var SAVE = { daily: saveDaily_, fp: saveFp_, trace: saveTrace_, ng: saveNg_, plan: savePlan_, andon_open: andonOpen_, andon_close: andonClose_, user: saveUser_, model: saveModelBarcode_,
                 exam: saveExam_, exambank: saveExamBank_, examq: saveExamQueue_, skillreq: saveSkillReq_, examedit: saveExamEdit_, roleperm: saveRolePerm_, practice: savePractice_, staff: saveStaff_,
                 dailyconf: saveDailyConfirm_, dailyimg: saveDailyImage_, testlog: saveTestLog_ };
    checkPermission_(kind, body.data || {}, body);
    var res = SAVE[kind](body);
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
/** Models + check items are open (the login screen needs them); document links only after login. */
function bootstrap_(authed, session) {
  var master = rows_('Master')
    .filter(function (r) { return String(r.Active || 'Y').toUpperCase() !== 'N'; })
    .map(function (r) {
      return { type: String(r.Type).toUpperCase(), model: str_(r.Model) || '*', station: str_(r.Station) || '*', step: str_(r.Step),
               item: str_(r.Item), criteria: str_(r.Criteria), inputType: (str_(r.InputType) || 'OKNG').toUpperCase(),
               min: r.Min === '' ? '' : Number(r.Min), max: r.Max === '' ? '' : Number(r.Max), unit: str_(r.Unit), note: str_(r.Note), active: str_(r.Active),
               ct: Number(r.CT) > 0 ? Number(r.CT) : '', packQty: Number(r.PackQty) >= 1 ? Math.floor(Number(r.PackQty)) : '', barcode: str_(r.Barcode).toUpperCase() };
    });
  var docs = !authed ? [] : rows_('DocIndex').map(function (r) {
    return { model: str_(r.Model) || '*', station: str_(r.Station) || '*', lang: str_(r.Lang).toUpperCase(), docType: str_(r.DocType) || 'OWS',
             docNo: str_(r.DocNo), rev: str_(r.Rev), url: str_(r.Url), updatedAt: fmtDate_(r.UpdatedAt), active: str_(r.Active) };
  });
  // role permissions are not secret (they only decide which menus show); the server checks every write again
  var me = null;
  if (authed && session && sessionOk_(session)) me = findUser_(String(session).split('.')[0]);
  return { ok: true, master: master, docs: docs, rolePerms: rolePermMap_(), me: me, authed: !!authed, serverTime: now_().iso,
           stations: STATIONS, packStation: PACK_ST };
}

// ---------- login with PIN + signed session ----------
var SESSION_HOURS = 14; // one shift + overtime; queued offline records made before expiry are still accepted
var PIN_RE = /^[0-9A-Za-z]{4,12}$/;
function pinHash_(empId, pin) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'piu|' + String(empId).trim() + '|' + String(pin), Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function sessionSecret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('SESSION_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('SESSION_SECRET', s); }
  return s;
}
function sign_(text) {
  var raw = Utilities.computeHmacSha256Signature(text, sessionSecret_());
  return raw.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function makeSession_(empId) {
  var exp = Date.now() + SESSION_HOURS * 3600000;
  var base = String(empId) + '.' + exp;
  return { session: base + '.' + sign_(base), exp: exp };
}
/** Throws unless `session` was issued by login_ to `empId` and was valid when the record was made. */
function checkSession_(session, empId, createdAt) {
  var parts = String(session || '').split('.');
  if (parts.length !== 3) throw new Error('กรุณาเข้าสู่ระบบใหม่ (ไม่มี session)');
  if (sign_(parts[0] + '.' + parts[1]) !== parts[2]) throw new Error('กรุณาเข้าสู่ระบบใหม่ (session ไม่ถูกต้อง)');
  if (parts[0] !== String(empId)) throw new Error('session ไม่ใช่ของผู้ใช้ ' + empId);
  var when = createdAt ? new Date(createdAt).getTime() : Date.now();
  // records queued offline may arrive later, but never more than 3 days after the session expired
  if (!(when <= Number(parts[1])) || Date.now() > Number(parts[1]) + 72 * 3600000) throw new Error('หมดเวลาใช้งาน กรุณาเข้าสู่ระบบใหม่');
}
function failGuard_(empId, add) {
  try {
    var c = CacheService.getScriptCache(), k = 'loginfail_' + empId, n = Number(c.get(k) || 0);
    if (add) { c.put(k, String(n + 1), 300); return n + 1; }
    if (add === false) { c.remove(k); return 0; }
    return n;
  } catch (e) { return 0; }
}
function login_(b) {
  var empId = String(b.empId || '').trim(), pin = String(b.pin || ''), newPin = String(b.newPin || '');
  if (failGuard_(empId) >= 5) throw new Error('ใส่รหัสผิดหลายครั้ง รอ 5 นาทีแล้วลองใหม่');
  var sh = sheet_('Users');
  var data = sh.getDataRange().getValues(), h = data[0].map(String);
  var cId = h.indexOf('EmpID'), cPin = h.indexOf('PinHash'), cAct = h.indexOf('Active');
  if (cPin < 0) throw new Error('ชีต Users ยังไม่มีคอลัมน์ PinHash (รัน setupSheets ก่อน)');
  var at = -1;
  for (var i = 1; i < data.length; i++) if (String(data[i][cId]).trim() === empId && String(data[i][cAct] || 'Y').toUpperCase() !== 'N') { at = i; break; }
  if (at < 0) { failGuard_(empId, true); throw new Error('รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง'); }
  var stored = String(data[at][cPin] || '');
  if (!stored) { // first login (or after an ADMIN reset): the user sets a PIN now
    if (!newPin) return { ok: false, needPin: true, error: 'ตั้งรหัสผ่านใหม่ก่อนเข้าใช้งานครั้งแรก' };
  } else if (pinHash_(empId, pin) !== stored) {
    var n = failGuard_(empId, true);
    throw new Error('รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง' + (n >= 3 ? ' (ผิด ' + n + '/5 ครั้ง)' : ''));
  }
  if (newPin) {
    if (!PIN_RE.test(newPin)) throw new Error('รหัสผ่านต้องเป็นตัวเลขหรือตัวอักษร 4–12 ตัว');
    data[at][cPin] = pinHash_(empId, newPin);
    sh.getRange(at + 1, cPin + 1, 1, 1).setNumberFormat('@').setValues([[data[at][cPin]]]);
  }
  failGuard_(empId, false);
  var o = {}; h.forEach(function (k, j) { o[k] = data[at][j]; });
  var s = makeSession_(empId);
  return { ok: true, user: userObj_(o), session: s.session, exp: s.exp };
}

function status_(model, date, full) {
  var today = date || now_().date;
  var stations = {};
  STATIONS.forEach(function (s) { stations[s] = { ok: 0, ng: 0, last: null, fp: null, andon: null }; });

  var tr = tailRows_('Traceability', 8000).filter(function (r) { return fmtDate_(r.Date) === today && (!model || str_(r.Model) === model); });
  tr.forEach(function (r) {
    var s = stations[str_(r.Station)]; if (!s) return;
    if (str_(r.Result) === 'NG') s.ng++; else s.ok++;
    s.last = { serial: str_(r.Serial), time: fmtTime_(r.Time), result: str_(r.Result), name: str_(r.Name) };
  });

  var fpRows = {};
  tailRows_('FirstPiece', 4000).forEach(function (r) {
    if (fmtDate_(r.Date) !== today || str_(r.Model) !== model) return;
    var s = stations[str_(r.Station)]; if (!s) return;
    s.fp = { result: str_(r.Overall), time: fmtTime_(r.Time), name: str_(r.Name), serial: str_(r.Serial) };
    if (full && str_(r.Result) !== 'OK') (fpRows[str_(r.Station)] = fpRows[str_(r.Station)] || []).push(str_(r.Step) + ' ' + str_(r.Item) + ' = ' + str_(r.Value));
  });

  var daily = {};
  tailRows_('DailyCheck', 4000).forEach(function (r) {
    if (fmtDate_(r.Date) !== today) return;
    var sh = str_(r.Shift);
    var d = daily[sh];
    if (!d || d.id !== str_(r.ClientId)) d = daily[sh] = { id: str_(r.ClientId), time: fmtTime_(r.Time), name: str_(r.Name), ng: 0, ngItems: [] };
    if (str_(r.Result) === 'NG') { d.ng++; d.ngItems.push(str_(r.Step) + '. ' + str_(r.Item) + (str_(r.Remark) ? ' (' + str_(r.Remark) + ')' : '')); }
  });
  Object.keys(daily).forEach(function (k) { delete daily[k].id; if (!full) delete daily[k].ngItems; });

  // Andon / downtime
  var andon = [], downtimeMin = 0, downtimeList = [];
  rows_('Downtime').forEach(function (r) {
    var open = str_(r.Status) !== 'CLOSED';
    if (model && str_(r.Model) && str_(r.Model) !== model) return;
    var item = { id: str_(r.Id), station: str_(r.Station), category: str_(r.Category), detail: str_(r.Detail), date: fmtDate_(r.Date),
                 start: fmtTime_(r.Start), end: fmtTime_(r.End), minutes: Number(r.Minutes) || 0, by: str_(r.OpenedBy), closedBy: str_(r.ClosedBy) };
    if (open) { andon.push(item); if (stations[item.station]) stations[item.station].andon = item; }
    if (item.date === today) { downtimeMin += item.minutes; downtimeList.push(item); }
  });

  // hourly output from pack scans (ST.08, older ones at ST.07) + plan
  var first = STATIONS[0];
  var hourly = {};
  var input = {}, ngSerials = {}, ngCount = 0, ngList = [], outPcs = 0, ngPcs = 0, scans = 0;
  tr.forEach(function (r) {
    var s = str_(r.Serial);
    if (str_(r.Station) === first) input[s] = 1;
    // every pack scan is one box of Qty pieces (the barcode is the same for every box of a model)
    if (isPackSt_(r.Station) && str_(r.Result) === 'OK') { var q = qtyOf_(r.Qty); outPcs += q; scans++; var h = fmtTime_(r.Time).slice(0, 2); hourly[h] = (hourly[h] || 0) + q; }
    if (isPackSt_(r.Station) && str_(r.Result) === 'NG') ngPcs += qtyOf_(r.Qty);
    if (str_(r.Result) === 'NG') { ngSerials[s] = 1; ngCount++; ngList.push({ time: fmtTime_(r.Time), serial: s, station: str_(r.Station), remark: str_(r.Remark), name: str_(r.Name) }); }
  });
  var repairs = {};
  rows_('NGLog').forEach(function (r) {
    if (fmtDate_(r.Date) !== today) return;
    repairs[str_(r.Serial) + '|' + str_(r.Station)] = { result: str_(r.Result), defect: str_(r.Defect), action: str_(r.Action), time: fmtTime_(r.Time), name: str_(r.Name) };
  });
  ngList.forEach(function (n) { n.repair = repairs[n.serial + '|' + n.station] || null; });
  var defects = {};
  rows_('NGLog').forEach(function (r) { if (fmtDate_(r.Date) === today && (!model || str_(r.Model) === model)) defects[str_(r.Defect)] = (defects[str_(r.Defect)] || 0) + 1; });
  ngList.forEach(function (n) { if (!n.repair) { var k = n.remark || 'ยังไม่ระบุ'; defects[k] = (defects[k] || 0) + 1; } });

  var plan = null;
  rows_('Plan').forEach(function (r) { if (fmtDate_(r.Date) === today && str_(r.Model) === model) plan = { shift: str_(r.Shift), target: Number(r.Target) || 0, perHour: Number(r.PerHour) || 0, start: fmtTime_(r.Start), end: fmtTime_(r.End), by: str_(r.Name) }; });

  var feed = tr.slice(-40).reverse().map(function (r) {
    return { time: fmtTime_(r.Time), serial: str_(r.Serial), station: str_(r.Station), result: str_(r.Result), name: str_(r.Name), remark: str_(r.Remark) };
  });
  var res = {
    ok: true, date: today, stations: stations, daily: daily, feed: feed, andon: andon, hourly: hourly, plan: plan, staffLog: staffLog_(today, today),
    ngList: ngList.reverse(), defects: defects, downtime: { minutes: downtimeMin, list: downtimeList },
    kpi: { input: Object.keys(input).length, output: outPcs, scans: scans, good: outPcs, ngPcs: ngPcs, ng: ngCount, fpy: outPcs + ngPcs ? Math.round(100 * outPcs / (outPcs + ngPcs)) : null }
  };
  if (full) res.fpNg = fpRows;
  return res;
}

// Pack scans, Andon stops and plans for a date range (for the history / analytics page)
// scans: [date, time HH:mm:ss, model, result, qty, remark, name, serial]
function history_(from, to) {
  var today = now_().date;
  from = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? String(from) : today;
  to = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? String(to) : from;
  if (to < from) { var t = from; from = to; to = t; }
  var inRange = function (d) { return d >= from && d <= to; };
  var secs = function (r) {
    var ts = r.Timestamp;
    if (ts instanceof Date) return Utilities.formatDate(ts, TZ, 'HH:mm:ss');
    if (ts) { var d = new Date(ts); if (!isNaN(d)) return Utilities.formatDate(d, TZ, 'HH:mm:ss'); }
    return fmtTime_(r.Time) + ':00';
  };
  var scans = [];
  rows_('Traceability').forEach(function (r) {
    var d = fmtDate_(r.Date);
    if (!inRange(d) || !isPackSt_(r.Station)) return;
    var tm = secs(r);
    if (tm.slice(0, 5) !== fmtTime_(r.Time)) tm = fmtTime_(r.Time) + ':00'; // Timestamp from another day/zone: trust Time
    scans.push([d, tm, str_(r.Model), str_(r.Result), qtyOf_(r.Qty), str_(r.Remark), str_(r.Name), str_(r.Serial)]);
  });
  var downtime = [];
  rows_('Downtime').forEach(function (r) {
    var d = fmtDate_(r.Date); if (!inRange(d)) return;
    downtime.push({ id: str_(r.Id), date: d, start: fmtTime_(r.Start), end: fmtTime_(r.End), minutes: Number(r.Minutes) || 0, model: str_(r.Model),
                    station: str_(r.Station), category: str_(r.Category), detail: str_(r.Detail), by: str_(r.OpenedBy), closedBy: str_(r.ClosedBy) });
  });
  var plans = {};
  rows_('Plan').forEach(function (r) {
    var d = fmtDate_(r.Date); if (!inRange(d)) return;
    plans[d + '|' + str_(r.Model)] = { date: d, model: str_(r.Model), target: Number(r.Target) || 0, perHour: Number(r.PerHour) || 0, start: fmtTime_(r.Start), end: fmtTime_(r.End) };
  });
  return { ok: true, from: from, to: to, today: today, scans: scans, downtime: downtime, plans: Object.keys(plans).map(function (k) { return plans[k]; }) };
}

function exportRows_(date, model) {
  var rows = rows_('Traceability').filter(function (r) { return fmtDate_(r.Date) === date && (!model || str_(r.Model) === model); }).map(function (r) {
    return [fmtDate_(r.Date), fmtTime_(r.Time), str_(r.Shift), str_(r.Serial), str_(r.Model), str_(r.Station), str_(r.Result), str_(r.EmpID), str_(r.Name), str_(r.Remark), str_(r.Warning), qtyOf_(r.Qty)];
  });
  return { ok: true, header: ['Date', 'Time', 'Shift', 'Serial', 'Model', 'Station', 'Result', 'EmpID', 'Name', 'Remark', 'Warning', 'Qty'], rows: rows };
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
  var passed = prev.filter(function (r) { return str_(r.Station) === d.station && str_(r.Result) === 'OK'; })[0];
  // the same serial is never counted twice at one station (re-test after an NG is still allowed)
  if (passed && d.result === 'OK' && d.mode !== 'PACK') return { ok: true, duplicate: true, warnings: ['Serial นี้ผ่าน ' + d.station + ' แล้วเมื่อ ' + fmtDate_(passed.Date) + ' ' + fmtTime_(passed.Time) + ' ไม่นับซ้ำ'] };
  if (passed) warnings.push('Serial นี้เคยผ่าน ' + d.station + ' แล้ว');
  var idx = STATIONS.indexOf(d.station);
  if (idx > 0 && d.mode !== 'PACK') { // pack scan: only one scanner at the end of the line
    var need = STATIONS[idx - 1];
    if (!prev.some(function (r) { return str_(r.Station) === need && str_(r.Result) === 'OK'; })) warnings.push('ยังไม่พบบันทึกผ่าน ' + need);
  }
  if (prev.length && str_(prev[0].Model) && str_(prev[0].Model) !== d.model) warnings.push('รุ่นไม่ตรงกับที่เคยบันทึก (' + str_(prev[0].Model) + ')');

  var t = when_(body.createdAt);
  append_('Traceability', [[t.iso, t.date, t.time, str_(d.shift), serial, d.model, d.station, d.result, user.empId, user.name, str_(d.remark), warnings.join(' | '), body.clientId, d.mode === 'PACK' ? (modelPackQty_(d.model) || qtyOf_(d.qty)) : qtyOf_(d.qty)]]);
  return { ok: true, warnings: warnings };
}

// ADMIN taps "bind" on the pack page: add the box barcode to the model's MODEL row (creates the row if missing)
function saveModelBarcode_(body) {
  var d = body.data || {};
  var model = str_(d.model), code = str_(d.barcode).toUpperCase();
  if (!model || code.length < 3) throw new Error('ต้องมีรุ่นและบาร์โค้ด');
  var sh = sheet_('Master');
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var c = function (name) { var i = h.indexOf(name); if (i < 0) throw new Error('ชีต Master ไม่มีคอลัมน์ ' + name + ' (รัน setupSheets)'); return i; };
  var cType = c('Type'), cModel = c('Model'), cBar = c('Barcode');
  var n = sh.getLastRow() - 1;
  var data = n > 0 ? sh.getRange(2, 1, n, h.length).getValues() : [];
  var split = function (v) { return String(v || '').toUpperCase().split(/[,;\s]+/).filter(function (x) { return x; }); };
  var rowIdx = -1, orphans = [];
  data.forEach(function (r, i) {
    var t = String(r[cType]).toUpperCase().trim(), m = str_(r[cModel]);
    if (t === 'MODEL' && m !== model && split(r[cBar]).indexOf(code) >= 0) throw new Error('บาร์โค้ดนี้ผูกกับ ' + m + ' อยู่แล้ว');
    if (t === 'MODEL' && m === model && rowIdx < 0) rowIdx = i;
    // a row someone started by hand with only this barcode in it (no Type / Model): tidy it up
    if (!t && !m && split(r[cBar]).indexOf(code) >= 0 && r.join('').trim().toUpperCase() === str_(r[cBar]).toUpperCase()) orphans.push(i + 2);
  });
  var list;
  if (rowIdx >= 0) {
    list = split(data[rowIdx][cBar]);
    if (list.indexOf(code) < 0) list.push(code);
    sh.getRange(rowIdx + 2, cBar + 1).setNumberFormat('@').setValue(list.join(', '));
  } else {
    list = [code];
    var rec = { Type: 'MODEL', Model: model, Item: str_(d.short) || model, Criteria: str_(d.desc), Active: 'TRUE', CT: Number(d.ct) || '', PackQty: qtyOf_(d.packQty), Barcode: code };
    var row = h.map(function (k) { return rec[k] === undefined ? '' : rec[k]; });
    var at = orphans.length ? orphans.shift() : sh.getLastRow() + 1;
    sh.getRange(at, cBar + 1).setNumberFormat('@');
    sh.getRange(at, 1, 1, h.length).setValues([row]);
  }
  orphans.reverse().forEach(function (r) { sh.deleteRow(r); });
  return { ok: true, warnings: [], model: model, barcode: list.join(', ') };
}

// pieces per pack scan set in Master (Type MODEL, column PackQty); wins over what the tablet sent
function modelPackQty_(model) {
  var r = rows_('Master').filter(function (x) { return String(x.Type).toUpperCase() === 'MODEL' && str_(x.Model) === model; })[0];
  var n = r ? Math.floor(Number(r.PackQty)) : 0;
  return n >= 1 && n <= 999 ? n : 0;
}
function qtyOf_(v) { var n = Math.floor(Number(v)); return n >= 1 && n <= 999 ? n : 1; }

// a night check made after midnight belongs to the day the shift started, like the paper form
function dailyDate_(t, shift) {
  if (shift !== 'N' || t.time >= '08:00') return t.date;
  return when_(new Date(new Date(t.date + 'T12:00:00+07:00').getTime() - 86400000).toISOString()).date;
}
function saveDaily_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  var shift = str_(d.shift);
  if (shift !== 'D' && shift !== 'N') throw new Error('กะไม่ถูกต้อง');
  var master = rows_('Master').filter(function (r) { return String(r.Type).toUpperCase() === 'DAILY' && String(r.Active || 'Y').toUpperCase() !== 'N'; });
  var items = d.items || [];
  if (!items.length) throw new Error('ไม่มีรายการตรวจ');
  var t = when_(body.createdAt), date = dailyDate_(t, shift);
  var out = items.map(function (x) {
    var m = master.filter(function (r) { return str_(r.Step) === str_(x.step); })[0];
    var result = m ? evaluate_(m, x.value) : (x.value === 'NG' ? 'NG' : x.value === 'OK' ? 'OK' : '');
    if (result === 'NG' && !String(x.remark || '').trim()) throw new Error('ข้อ ' + x.step + ' ผิดปกติ ต้องระบุอาการ');
    return [t.iso, date, t.time, shift, str_(d.model), user.empId, user.name, str_(x.step), m ? str_(m.Item) : str_(x.item), str_(x.value), result, str_(x.remark).slice(0, 500), body.clientId, ''];
  });
  // photos go to Drive only after every item has been accepted
  items.forEach(function (x, i) {
    if (/^data:image\//.test(String(x.photo || ''))) out[i][13] = saveExamPhoto_(x.photo, 'DAILY_' + date + '_' + shift + '_' + str_(x.step) + '.jpg', dailyFolder_());
  });
  ensureCol_(sheet_('DailyCheck'), 'Photo');
  append_('DailyCheck', out);
  var ng = out.filter(function (r) { return r[10] === 'NG'; }).length;
  return { ok: true, overall: ng ? 'NG' : 'OK', ng: ng, date: date, warnings: [] };
}
function dailyFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('DAILY_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder deleted: make a new one */ } }
  var f = DriveApp.createFolder('PIU Daily Check (รูป Daily Check)');
  props.setProperty('DAILY_FOLDER_ID', f.getId());
  return f;
}
function saveDailyConfirm_(body) {
  var d = body.data || {}, by = requireUser_(d.empId), t = when_(body.createdAt), id = str_(d.checkId);
  var c = id && rows_('DailyCheck').filter(function (r) { return str_(r.ClientId) === id; })[0];
  if (!c) throw new Error('ไม่พบใบตรวจนี้');
  if (str_(c.EmpID) === by.empId) throw new Error('ผู้ตรวจยืนยันต้องเป็นคนละคนกับผู้ตรวจสอบ');
  if (rows_('DailyConfirm').some(function (r) { return str_(r.CheckId) === id; })) return { ok: true, duplicate: true, warnings: [] };
  var sh = sheet_('DailyConfirm'), row = [t.iso, fmtDate_(c.Date), str_(c.Shift), id, by.empId, by.name, str_(d.note).slice(0, 500), body.clientId];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  return { ok: true, warnings: [] };
}
function saveDailyImage_(body) {
  var d = body.data || {}, by = requireUser_(d.empId), t = when_(body.createdAt), step = str_(d.step), url = '';
  if (!step) throw new Error('ไม่มีข้อที่จะใส่รูป');
  if (d.photo) {
    url = saveExamPhoto_(d.photo, 'GUIDE_' + step + '_' + t.iso.replace(/\D/g, '') + '.jpg', dailyFolder_());
    if (!url) throw new Error('เปิดรูปไม่ได้');
  }
  var sh = sheet_('DailyImage'), row = [t.iso, step, url, by.empId, by.name, body.clientId];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  return { ok: true, warnings: [], url: url };
}
/** One month of daily checks: the latest check of each date + shift, who confirmed it, and the guide pictures. */
function dailyMonth_(month) {
  month = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : now_().date.slice(0, 7);
  var ss = SpreadsheetApp.getActive(), by = {}, conf = {}, images = {};
  rows_('DailyCheck').forEach(function (r) {
    var date = fmtDate_(r.Date); if (date.slice(0, 7) !== month) return;
    var k = date + '|' + str_(r.Shift), id = str_(r.ClientId), c = by[k];
    if (!c || c.id !== id) c = by[k] = { id: id, date: date, shift: str_(r.Shift), time: fmtTime_(r.Time), empId: str_(r.EmpID), name: str_(r.Name), items: [] };
    c.items.push({ step: str_(r.Step), item: str_(r.Item), value: str_(r.Value), result: str_(r.Result), remark: str_(r.Remark), photo: str_(r.Photo) });
  });
  if (ss.getSheetByName('DailyConfirm')) rows_('DailyConfirm').forEach(function (r) {
    conf[str_(r.CheckId)] = { empId: str_(r.EmpID), name: str_(r.Name), ts: str_(r.Timestamp), note: str_(r.Note) };
  });
  if (ss.getSheetByName('DailyImage')) rows_('DailyImage').forEach(function (r) { images[str_(r.Step)] = str_(r.Url); });
  return { ok: true, month: month, images: images, checks: Object.keys(by).sort().map(function (k) { by[k].confirm = conf[by[k].id] || null; return by[k]; }) };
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

function saveNg_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  var serial = String(d.serial || '').trim().toUpperCase();
  if (!serial) throw new Error('ไม่มี Serial');
  if (!str_(d.defect)) throw new Error('เลือกอาการเสีย');
  if (['REPAIRED', 'SCRAP', 'HOLD'].indexOf(d.result) < 0) throw new Error('ผลการซ่อมไม่ถูกต้อง');
  var t = when_(body.createdAt);
  append_('NGLog', [[t.iso, t.date, t.time, serial, str_(d.model), str_(d.station), str_(d.defect), str_(d.cause), str_(d.action), d.result, user.empId, user.name, body.clientId]]);
  return { ok: true, warnings: [] };
}

function savePlan_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  checkModel_(d.model);
  var target = Number(d.target);
  if (!(target > 0)) throw new Error('เป้าผลิตต้องมากกว่า 0');
  var t = when_(body.createdAt);
  append_('Plan', [[t.iso, str_(d.date) || t.date, str_(d.shift), d.model, target, Number(d.perHour) || '', str_(d.start), str_(d.end), user.empId, user.name, body.clientId]]);
  return { ok: true, warnings: [] };
}

function andonOpen_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  if (STATIONS.indexOf(d.station) < 0) throw new Error('สถานีไม่ถูกต้อง');
  if (!str_(d.category)) throw new Error('เลือกสาเหตุ');
  var open = rows_('Downtime').filter(function (r) { return str_(r.Station) === d.station && str_(r.Status) !== 'CLOSED'; });
  if (open.length) return { ok: true, warnings: ['สถานีนี้มี Andon เปิดอยู่แล้ว'], id: str_(open[0].Id) };
  var t = when_(body.createdAt);
  append_('Downtime', [[str_(d.id) || body.clientId, t.date, t.time, '', '', str_(d.model), d.station, str_(d.category), str_(d.detail), user.name, '', 'OPEN', body.clientId]]);
  return { ok: true, warnings: [], id: str_(d.id) || body.clientId };
}

function andonClose_(body) {
  var d = body.data || {};
  var user = requireUser_(d.empId);
  var sh = sheet_('Downtime'), v = sh.getDataRange().getValues(), h = SHEETS.Downtime;
  var t = when_(body.createdAt);
  for (var i = v.length - 1; i >= 1; i--) {
    var idMatch = d.id && str_(v[i][0]) === str_(d.id);
    var stMatch = !d.id && str_(v[i][6]) === d.station && str_(v[i][11]) !== 'CLOSED';
    if (!idMatch && !stMatch) continue;
    if (str_(v[i][11]) === 'CLOSED') return { ok: true, warnings: [], duplicate: true };
    var startDate = fmtDate_(v[i][1]), startTime = fmtTime_(v[i][2]);
    var start = new Date(startDate + 'T' + startTime + ':00+07:00');
    var end = new Date(body.createdAt || Date.now());
    var minutes = Math.max(0, Math.round((end - start) / 60000));
    sh.getRange(i + 1, h.indexOf('End') + 1, 1, 2).setValues([[t.time, minutes]]);
    sh.getRange(i + 1, h.indexOf('ClosedBy') + 1, 1, 2).setValues([[user.name + (str_(d.detail) ? ' · ' + str_(d.detail) : ''), 'CLOSED']]);
    return { ok: true, warnings: [], minutes: minutes };
  }
  return { ok: true, warnings: ['ไม่พบ Andon ที่เปิดอยู่'] };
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
var OPEN_GET = { ping: true, bootstrap: true, login: true };
// reads a TV link may do (Dashboard / โหมด TV): today's status + pack scans, nothing personal is changed
var TV_GET = { status: true, history: true };
var TV_DAYS = 365;
/** TV link key: tv.<generation>.<expiry>.<signature>. ADMIN makes one in Dashboard > ลิงก์จอ TV; revoke = new generation. */
function tvGen_() { return Number(PropertiesService.getScriptProperties().getProperty('TV_GEN') || 1); }
function tvOk_(key) {
  var parts = String(key || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'tv') return false;
  return Number(parts[1]) === tvGen_() && Date.now() <= Number(parts[2]) && sign_(parts.slice(0, 3).join('.')) === parts[3];
}
function tvKey_(session, revoke) {
  var u = sessionOk_(session) ? findUser_(String(session).split('.')[0]) : null;
  if (!u || u.role !== 'ADMIN') throw new Error('สร้างลิงก์จอ TV ได้เฉพาะ ADMIN');
  var props = PropertiesService.getScriptProperties();
  if (revoke) props.setProperty('TV_GEN', String(tvGen_() + 1)); // every older TV link stops working
  var exp = Date.now() + TV_DAYS * 86400000;
  var base = 'tv.' + tvGen_() + '.' + exp;
  return { ok: true, key: base + '.' + sign_(base), exp: exp, revoked: !!revoke };
}
function tokenOk_(tok) {
  var want = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  return !!want && String(tok || '') === want;
}
/** A session made by login_ (signed with SESSION_SECRET) that has not expired. */
function sessionOk_(session) {
  var parts = String(session || '').split('.');
  return parts.length === 3 && sign_(parts[0] + '.' + parts[1]) === parts[2] && Date.now() <= Number(parts[1]) && !!findUser_(parts[0]);
}
function checkAccess_(tok, session) {
  if (!tokenOk_(tok) && !sessionOk_(session)) throw new Error('กรุณาเข้าสู่ระบบใหม่ (session หมดอายุหรือไม่ถูกต้อง)');
}
function checkToken_(tok) {
  var want = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!want) throw new Error('ยังไม่ได้ตั้ง API_TOKEN (รัน initToken ใน Apps Script)');
  if (String(tok || '') !== want) throw new Error('Token ไม่ถูกต้อง');
}
// ---------- roles + skill matrix ----------
// Role (Users.Role): OP = operator, LEADER = line leader, QC = quality, ADMIN = all. Blank = OP.
// Stations (Users.Stations): stations an OP is trained for, e.g. "ST.01, ST.03" or "ALL". Blank = all stations.
var ROLES = ['OP', 'LEADER', 'QC', 'ADMIN'];
// Every permission key -> roles that have it by default. Same list as PERM_GROUPS in assets/js/api.js.
// m_* = menus (web only). ADMIN always has every key. RolePerm sheet overrides a role; Users.Perms overrides one person.
var ALL4 = ['OP', 'LEADER', 'QC', 'ADMIN'];
var PERM_DEFAULT = {
  m_dash: ALL4, m_pack: ALL4, m_line: ALL4, m_plan: ALL4, m_ng: ALL4, m_andon: ALL4, m_history: ALL4, m_report: ['LEADER', 'QC', 'ADMIN'],
  m_daily: ALL4, m_test: ALL4, m_docs: ALL4, m_skill: ALL4, m_exam: ALL4, m_practice: ALL4, m_team: ALL4,
  trace: ALL4, daily: ALL4, andon_open: ALL4, andon_close: ALL4,
  fp: ['QC', 'LEADER', 'ADMIN'], ng: ['LEADER', 'QC', 'ADMIN'], plan: ['LEADER', 'ADMIN'], staff: ['LEADER', 'QC', 'ADMIN'],
  dailyconf: ['LEADER', 'QC', 'ADMIN'], dailyimg: ['LEADER', 'ADMIN'], testlog: ['LEADER', 'QC', 'ADMIN'],
  exam: ['LEADER', 'QC', 'ADMIN'], examq: ['LEADER', 'QC', 'ADMIN'], skillreq: ['LEADER', 'ADMIN'], examedit: ['ADMIN'], exambank: ['ADMIN'], practice: ['LEADER', 'QC', 'ADMIN'],
  user: ['ADMIN'], model: ['ADMIN'], settings: ['ADMIN']
};
var PERM_KEYS = Object.keys(PERM_DEFAULT);
// keys added after ADMIN had already saved a role: a RolePerm row older than this does not know them yet, so they follow PERM_DEFAULT
// until the role is saved again
var PERM_SINCE = { m_daily: '2026-12-23T11:00:00', dailyconf: '2026-12-23T11:00:00', dailyimg: '2026-12-23T11:00:00', m_test: '2026-12-24T13:00:00', testlog: '2026-12-24T13:00:00' };
var PERM_TH = { trace: 'สแกนแพ็ค / สแกน Serial', daily: 'Daily Check', andon_open: 'เรียก Andon', andon_close: 'ปิด Andon', fp: 'บันทึก First Piece',
  ng: 'บันทึก NG / ซ่อม', plan: 'ตั้งแผนผลิต', staff: 'ระบุคนประจำสถานี', dailyconf: 'ยืนยัน Daily Check', dailyimg: 'ใส่รูปตัวอย่าง Daily Check', testlog: 'อัปโหลดผลเทส ST.07', exam: 'คุมสอบ / บันทึกผลสอบ', examq: 'จัดคิวสอบปฏิบัติ', skillreq: 'ตั้งทักษะที่ต้องสอบ',
  examedit: 'แก้ไขผลสอบย้อนหลัง', exambank: 'นำเข้าคลังข้อสอบ', practice: 'บันทึกการซ้อมประกอบ', user: 'เพิ่ม / แก้ไขพนักงาน', model: 'ผูกบาร์โค้ดรุ่น', settings: 'ตั้งค่าระบบ', roleperm: 'ตั้งค่าสิทธิ์ Role' };
/** '' -> null (follow the role); '-' -> []; else the known keys in the list. */
function parsePerms_(v) {
  var s = Array.isArray(v) ? v.join(',') : String(v === null || v === undefined ? '' : v).trim();
  if (!s) return null;
  return s.split(/[,;\s]+/).filter(function (k) { return PERM_KEYS.indexOf(k) >= 0; });
}
function permStr_(list) { return list && list.length ? list.join(',') : '-'; }
function rolePermMap_() {
  var m = {};
  var sh = SpreadsheetApp.getActive().getSheetByName('RolePerm');
  if (!sh) return m;
  rows_('RolePerm').forEach(function (r) { var role = normRole_(r.Role); 
    if (!str_(r.Role) || role === 'ADMIN') return;
    var list = parsePerms_(str_(r.Perms) || '-') || [], at = r.UpdatedAt instanceof Date ? when_(r.UpdatedAt).iso : str_(r.UpdatedAt);
    Object.keys(PERM_SINCE).forEach(function (k) { if (at < PERM_SINCE[k] && PERM_DEFAULT[k].indexOf(role) >= 0 && list.indexOf(k) < 0) list.push(k); });
    m[role] = permStr_(list);
  });
  return m;
}
function rolePerms_(role, map) {
  if (role === 'ADMIN') return PERM_KEYS.slice();
  var p = parsePerms_((map || rolePermMap_())[role]);
  return p || PERM_KEYS.filter(function (k) { return PERM_DEFAULT[k].indexOf(role) >= 0; });
}
function effPerms_(u, map) {
  if (u.role === 'ADMIN') return PERM_KEYS.slice();
  return parsePerms_(u.perms) || rolePerms_(u.role, map);
}
/** ADMIN only: sets (perms = list) or resets to defaults (perms = null) the permissions of one role. */
function saveRolePerm_(body) {
  var d = body.data || {};
  var role = normRole_(d.role);
  if (role === 'ADMIN') throw new Error('ADMIN ได้ทุกสิทธิ์เสมอ แก้ไม่ได้');
  var sh = sheet_('RolePerm');
  var data = sh.getDataRange().getValues(), h = data[0].map(String), c = h.indexOf('Role');
  var at = -1;
  for (var i = 1; i < data.length; i++) if (normRole_(data[i][c]) === role && str_(data[i][c])) { at = i + 1; break; }
  if (d.perms === null || d.perms === undefined) { if (at > 0) sh.deleteRow(at); }
  else {
    var rec = { Role: role, Perms: permStr_(parsePerms_(d.perms) || []), By: str_(d.name) + ' (' + str_(d.empId) + ')', UpdatedAt: now_().iso };
    var row = h.map(function (k) { return rec[k] === undefined ? '' : rec[k]; });
    if (at < 0) at = sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  }
  return { ok: true, warnings: [], rolePerms: rolePermMap_() };
}
var ROLE_TH = { OP: 'พนักงาน', LEADER: 'หัวหน้าไลน์', QC: 'QC', ADMIN: 'ผู้ดูแลระบบ' };
function normRole_(v) {
  var s = String(v || '').toUpperCase();
  if (/ADMIN|ผู้ดูแล/.test(s)) return 'ADMIN';
  if (/QC|QA|QUALITY/.test(s)) return 'QC';
  if (/LEAD|SUP|หัวหน้า/.test(s)) return 'LEADER';
  return 'OP';
}
function normStations_(v) {
  var s = String(v || '').trim();
  if (!s || /^(ALL|\*|ทั้งหมด)$/i.test(s)) return ['ALL'];
  return s.split(/[,;\s\/]+/).filter(String).map(function (x) {
    var m = x.toUpperCase().match(/^(?:ST\.?)?0*(\d{1,2})$/);
    return m ? 'ST.' + ('0' + m[1]).slice(-2) : x.toUpperCase();
  });
}
function userObj_(r) {
  return { empId: str_(r.EmpID), name: str_(r.Name), role: normRole_(r.Role), stations: normStations_(r.Stations),
           trainedDate: fmtDate_(r.TrainedDate), active: String(r.Active || 'Y').toUpperCase() !== 'N', hasPin: !!str_(r.PinHash),
           position: str_(r.Position).toUpperCase(), dept: str_(r.Dept), perms: str_(r.Perms) };
}
function findUser_(empId) {
  empId = String(empId || '').trim();
  if (!empId) return null;
  var r = rows_('Users').filter(function (u) { return str_(u.EmpID) === empId && String(u.Active || 'Y').toUpperCase() !== 'N'; })[0];
  return r ? userObj_(r) : null;
}
function requireUser_(empId) {
  var u = findUser_(empId);
  if (!u) throw new Error(empId ? 'ผู้ใช้ ' + empId + ' ไม่มีสิทธิ์บันทึก (ไม่พบในชีต Users หรือ Active = N)' : 'ต้องเข้าสู่ระบบก่อน');
  return u;
}
function canStation_(u, station) {
  return u.role !== 'OP' || u.stations.indexOf('ALL') >= 0 || u.stations.indexOf(station) >= 0;
}
function checkPermission_(kind, data, body) {
  // first run: while the Users sheet is empty, anyone with the token may create the first ADMIN
  if (kind === 'user' && !rows_('Users').filter(function (r) { return str_(r.EmpID); }).length) {
    if (!tokenOk_(body && body.token)) throw new Error('สร้างผู้ดูแลระบบคนแรกต้องใช้ Token (หน้า ตั้งค่า)');
    if (normRole_(data.user && data.user.role) !== 'ADMIN') throw new Error('ผู้ใช้คนแรกต้องเป็น ADMIN');
    return null;
  }
  checkSession_(body && body.session, data && data.empId, body && body.createdAt);
  var u = requireUser_(data && data.empId);
  var ok = kind === 'roleperm' ? u.role === 'ADMIN' : effPerms_(u).indexOf(kind) >= 0;
  if (!ok) throw new Error(u.name + ' (' + ROLE_TH[u.role] + ') ไม่มีสิทธิ์ "' + (PERM_TH[kind] || kind) + '" ให้ผู้ดูแลระบบเปิดสิทธิ์ที่หน้า พนักงาน');
  // someone given "user" without being ADMIN may not create or edit an ADMIN
  if (kind === 'user' && u.role !== 'ADMIN') {
    var tgt = findUser_(data.user && data.user.empId);
    if (normRole_(data.user && data.user.role) === 'ADMIN' || (tgt && tgt.role === 'ADMIN')) throw new Error('เพิ่ม / แก้ไข ADMIN ได้เฉพาะ ADMIN');
  }
  if (kind === 'trace' && data.mode !== 'PACK' && !canStation_(u, String(data.station || '')))
    throw new Error(u.name + ' ยังไม่ผ่านการอบรมสถานี ' + data.station + ' (ดูคอลัมน์ Stations ในชีต Users)');
  return u;
}
// =============================================================
// ST.07 test results (sheet TestRuns)
// CSV of the tester: Date/Time, PO No, Model, Plug, List, Step Description, Channel, Criteria Limit, Measured Value, Result
// Since 2026-12-14 there are more columns between Model and Plug (RefNum and a number), so the step columns are found by their content: Plug, List number, "... Test".
// The log has no run number: List starts at 1 again for every run.
// =============================================================
var TEST_TOPICS = ['Grounding Test', 'Short Circuit Test', 'Insulation Test', 'Continuity Test', 'Load Test'];
/** Topics a full test must have, for each plug that was tested (the KSB100DT program loads Plug 2 too). */
function testTopics_() { return TEST_TOPICS; }

function testerGen_() { return Number(PropertiesService.getScriptProperties().getProperty('TESTER_GEN') || 1); }
function testerOk_(key) {
  var parts = String(key || '').split('.');
  return parts.length === 3 && parts[0] === 'tester' && Number(parts[1]) === testerGen_() && sign_(parts[0] + '.' + parts[1]) === parts[2];
}
/** Key for the program on the tester PC: it can only add test logs. revoke = the key given out before stops working. */
function testerKey_(session, revoke) {
  var u = sessionOk_(session) ? findUser_(String(session).split('.')[0]) : null;
  if (!u || u.role !== 'ADMIN') throw new Error('สร้างตัวติดตั้ง PC เครื่องเทสได้เฉพาะ ADMIN');
  if (revoke) PropertiesService.getScriptProperties().setProperty('TESTER_GEN', String(testerGen_() + 1));
  var base = 'tester.' + testerGen_();
  return { ok: true, key: base + '.' + sign_(base) };
}

function csvCells_(line) {
  var out = [], cur = '', q = false;
  line = String(line).replace(/^\ufeff/, '').replace(/\r$/, '');
  for (var i = 0; i < line.length; i++) {
    var c = line.charAt(i);
    if (q) { if (c === '"' && line.charAt(i + 1) === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}
/** "12/10/2026 11:31" -> {date, time}. The order of day and month follows the PC, so the file name (yyyyMMdd) decides; month first when it does not help. */
function testWhen_(text, fileDate) {
  var t = /(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i.exec(text), d = /(\d{1,4})[\/\-.](\d{1,2})[\/\-.](\d{1,4})/.exec(text);
  if (!t) return null;
  var h = Number(t[1]) % 24, two = function (n) { return ('0' + n).slice(-2); };
  if (t[3]) h = h % 12 + (/p/i.test(t[3]) ? 12 : 0);
  var time = two(h) + ':' + t[2], date = fileDate;
  if (d) {
    var iso = d[1].length === 4, y = Number(iso ? d[1] : d[3]), a = Number(iso ? d[2] : d[1]), b = Number(iso ? d[3] : d[2]);
    if (y < 100) y += 2000;
    if (y > 2400) y -= 543; // Buddhist year
    var md = y + '-' + two(a) + '-' + two(b), dm = y + '-' + two(b) + '-' + two(a);
    date = iso || md === fileDate ? md : dm === fileDate || a > 12 ? dm : md;
  }
  return date ? { date: date, time: time } : null;
}
/** lines = raw CSV lines, start = line number of lines[0] in the file (1 = header). Must begin at the first step of a run. */
var TEST_PARSER = '3'; // raise it when testParse_ learns something new: the PC of the tester then sends all its files again by itself
function testParse_(file, start, lines) {
  var f = /(\d{4})(\d{2})(\d{2})/.exec(String(file || '')), fileDate = f ? (Number(f[1]) > 2400 ? Number(f[1]) - 543 : f[1]) + '-' + f[2] + '-' + f[3] : ''; // the PC sometimes names files with the Buddhist year (25691215.csv)
  if (!Array.isArray(lines)) throw new Error('ไม่มีข้อมูลผลเทส');
  if (lines.length > 6000) throw new Error('ส่งข้อมูลผลเทสมากเกินไปในครั้งเดียว');
  start = Math.max(1, Math.floor(Number(start) || 1));
  var name = String(file || ''), tail = /^\d{8}\.csv$/i.test(name) ? '' : '-' + name.replace(/\.csv$/i, '').replace(/[^0-9A-Za-z]+/g, '_').slice(-40); // several files of one day
  var runs = [], cur = null, skipped = 0, sample = '';
  lines.forEach(function (line, i) {
    if (!String(line).trim()) return;
    var c = csvCells_(line), e = 0, t = 5;
    while (t < c.length && !(/test$/i.test(c[t]) && Number(c[t - 1]) >= 1 && /^plug/i.test(c[t - 2]))) t++;
    if (/^[A-Z]+$/i.test(c[t + 4] || '')) e = t + 4; // Step, Channel, Limit, Value, Result
    else { e = c.length - 1; while (e > 0 && !/^(PASS|FAIL|OK|NG)$/i.test(c[e])) e--; } // else count back from the last result
    var no = Number(c[e - 5]), w = e >= 9 && no >= 1 ? testWhen_(c[0], fileDate) : null, plug = c[e - 6], res = String(c[e]).toUpperCase();
    if (!w) { if (!/^date/i.test(c[0]) && !skipped++) sample = String(line).slice(0, 300); return; }
    // The tester writes a run in one go: every line has the same time. One run can test Plug1 and Plug2, and its lines are not always in order.
    if (!cur || c[0] !== cur.at || c[1] !== cur.po || c[2] !== cur.model || cur.seen[plug + no]) {
      cur = { id: w.date.replace(/-/g, '') + '-' + w.time.replace(':', '') + '-L' + ('0000' + (start + i)).slice(-5) + tail, date: w.date, time: w.time, at: c[0], seen: {}, po: c[1], model: c[2], ref: c.slice(3, e - 6).filter(String).join(' · '), steps: [] };
      runs.push(cur);
    }
    cur.seen[plug + no] = true;
    cur.steps.push([c[e - 4], c[e - 3], c[e - 2], c[e - 1], res === 'OK' ? 'PASS' : res === 'NG' ? 'FAIL' : res, plug, no]);
  });
  runs.forEach(function (r) {
    r.steps = r.steps.sort(function (a, b) { return a[6] - b[6]; }).map(function (x) { return x.slice(0, 6); });
    var bad = r.steps.filter(function (x) { return x[4] === 'FAIL'; }), plugs = [], miss = [], name = function (text, plug) { return text + (/^plug\s*1$/i.test(plug) ? '' : ' (' + plug + ')'); };
    r.steps.forEach(function (x) { if (plugs.indexOf(x[5]) < 0) plugs.push(x[5]); });
    r.plug = plugs.join('+');
    r.fail = bad.length;
    r.fails = bad.map(function (x) { return name(x[0].replace(/ Test$/i, '') + ' ' + x[1], x[5]); });
    var topics = testTopics_().slice();
    r.steps.forEach(function (x) { if (topics.indexOf(x[0]) < 0) topics.push(x[0]); });
    topics.forEach(function (t) {
      var gaps = plugs.map(function (p) { // null = every step passed or failed, '' = topic not tested, PENDING = not measured; other words of the tester (AREA) are not a pass either
        var rows = r.steps.filter(function (x) { return x[5] === p && x[0] === t; }), open = rows.filter(function (x) { return x[4] !== 'PASS' && x[4] !== 'FAIL'; });
        return open.length ? ' ' + open[0][4] : rows.length || TEST_TOPICS.indexOf(t) < 0 ? null : '';
      });
      if (gaps.every(function (v) { return v === gaps[0]; })) { if (gaps[0] !== null) miss.push((plugs.length > 1 ? t : name(t, plugs[0])) + gaps[0]); }
      else gaps.forEach(function (v, k) { if (v !== null) miss.push(name(t, plugs[k]) + v); });
    });
    r.missing = miss;
    r.result = bad.length ? 'FAIL' : miss.length ? 'PART' : 'PASS'; // PART = nothing failed, but not every topic has a result
  });
  return { runs: runs, skipped: skipped, sample: sample, start: start, end: start + lines.length - 1 };
}
/**
 * Adds new runs. A run that is in the sheet but reads differently now (it was not finished, or an older version read it wrong) is replaced:
 * the new row is added first, then the old row goes. Only rows of the same file, the same lines and the same minute can go.
 */
function testStore_(got, file, source) {
  var isNew = !SpreadsheetApp.getActive().getSheetByName('TestRuns'), sh = logSheet_('TestRuns'), h = SHEETS.TestRuns, last, now = {}, when = {}, kept = {}, drop = [], updated = {};
  if (!str_(sh.getRange(1, h.length, 1, 1).getValues()[0][0])) sh.getRange(1, h.length, 1, 1).setValues([['Ref']]); // sheet made before this column
  last = sh.getLastRow();
  if (isNew) sh.getRange(2, 1, sh.getMaxRows() - 1, h.length).setNumberFormat('@'); // text: Sheets must not change times, PO numbers or 9.00E+15
  var iso = now_().iso, safe = function (v) { return String(v).replace(/^[=+@]+/, ''); };
  got.runs.forEach(function (r) {
    now[r.id] = [r.id, r.date, r.time, safe(r.po), safe(r.model), safe(r.plug), r.result, r.steps.length, r.fail, r.missing.join(', '), safe(r.fails.join(', ')), safe(file), source, iso, JSON.stringify(r.steps), safe(r.ref)];
    when[r.id.slice(0, 13)] = true;
  });
  if (last > 1) sh.getRange(2, 1, last - 1, 12).getValues().forEach(function (r, i) {
    var id = str_(r[0]), row = now[id], line = Number((/-L(\d+)/.exec(id) || [])[1]);
    if (row) {
      var same = !kept[id] && [5, 6, 7, 8, 9, 10].every(function (k) { return str_(r[k]) === str_(row[k]); });
      if (same) kept[id] = true;
      else { drop.push(i + 2); updated[id] = true; }
    } else if (when[id.slice(0, 13)] && str_(r[11]) === String(safe(file)) && line >= got.start && line <= got.end) drop.push(i + 2);
  });
  var add = got.runs.filter(function (r) { return !kept[r.id]; }).map(function (r) { return now[r.id]; });
  if (add.length) sh.getRange(last + 1, 1, add.length, h.length).setNumberFormat('@').setValues(add);
  for (var i = drop.length - 1; i >= 0; i--) { // whole blocks, from the bottom up
    var end = i; while (i > 0 && drop[i - 1] === drop[i] - 1) i--;
    sh.deleteRows(drop[i], end - i + 1);
  }
  got.updated = add.filter(function (r) { return updated[r[0]]; }).length; got.added = add.length - got.updated;
  return got;
}
function testAgent_(pc, rep) {
  var sh = logSheet_('TestAgent'), h = SHEETS.TestAgent, last = sh.getLastRow(), row = last + 1, cut = function (v, n) { return String(v === null || v === undefined ? '' : v).replace(/^[=+@]+/, '').slice(0, n); };
  pc = cut(pc, 40);
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r, i) { if (str_(r[0]) === pc) row = i + 2; });
  sh.getRange(row, 1, 1, h.length).setNumberFormat('@').setValues([[pc, now_().iso, cut(rep.version, 20), cut(rep.startedBy, 20), cut(rep.folder, 300), cut(rep.newest, 200), cut(rep.error, 500), cut(rep.files, 6000), cut(rep.log, 6000)]]);
}
function saveTestLog_(body) {
  var d = body.data || {}, got = testParse_(d.file, d.start, d.lines);
  if (!got.runs.length) throw new Error('ไม่พบผลเทสในไฟล์นี้ ต้องเป็นไฟล์ CSV จากเครื่องเทส ST.07');
  got = testStore_(got, d.file, requireUser_(d.empId).name);
  return { ok: true, warnings: [], added: got.added, updated: got.updated, runs: got.runs.length, skipped: got.skipped };
}
/** All runs from..to, or every run of one PO. n = number of the run on that day. */
function testRuns_(from, to, po) {
  var seen = null;
  try { seen = JSON.parse(PropertiesService.getScriptProperties().getProperty('TESTER_SEEN') || 'null'); } catch (e) { /* no contact yet */ }
  var sh = SpreadsheetApp.getActive().getSheetByName('TestRuns'), last = sh ? sh.getLastRow() : 0, out = [], count = {};
  po = str_(po).toUpperCase();
  if (last > 1) {
    var refAt = SHEETS.TestRuns.length, refs = sh.getRange(2, refAt, last - 1, 1).getValues();
    sh.getRange(2, 1, last - 1, 14).getValues()
      .map(function (r, i) { return r.concat(refs[i]); })
      .filter(function (r) { return str_(r[0]); })
      .sort(function (a, b) { return str_(a[0]) < str_(b[0]) ? -1 : 1; })
      .forEach(function (r) {
        var date = fmtDate_(r[1]), n = count[date] = (count[date] || 0) + 1;
        if (po ? str_(r[3]).toUpperCase() !== po : (from && date < from) || (to && date > to)) return;
        out.push({ id: str_(r[0]), date: date, time: fmtTime_(r[2]), po: str_(r[3]), model: str_(r[4]), plug: str_(r[5]), result: str_(r[6]), steps: Number(r[7]) || 0,
                   fail: Number(r[8]) || 0, missing: str_(r[9]), fails: str_(r[10]), ref: str_(r[14]), n: n });
      });
  }
  return { ok: true, runs: out.reverse(), seen: seen, now: now_().iso };
}
function testRun_(id) {
  var sh = SpreadsheetApp.getActive().getSheetByName('TestRuns'), last = sh ? sh.getLastRow() : 0, w = SHEETS.TestRuns.length;
  var ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  for (var i = 0; i < ids.length; i++) if (str_(ids[i][0]) === String(id)) {
    var r = sh.getRange(i + 2, 1, 1, w).getValues()[0];
    return { ok: true, id: str_(r[0]), file: str_(r[11]), source: str_(r[12]), receivedAt: str_(r[13]), detail: JSON.parse(r[14] || '[]') };
  }
  throw new Error('ไม่พบผลเทสนี้');
}

// ---------- assembly practice (evidence that people trained; never changes the Skill Matrix)
/** A log sheet (PracticeLog, StationStaff); made on first use, so setupSheets does not have to be run again. */
function logSheet_(name) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(name);
  if (sh && sh.getLastRow() > 0) return sh;
  if (!sh) sh = ss.insertSheet(name);
  var h = SHEETS[name];
  sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#0b1426').setFontColor('#e8eefb');
  sh.setFrozenRows(1);
  return sh;
}
function practiceFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('PRACTICE_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder deleted: make a new one */ } }
  var f = DriveApp.createFolder('PIU Practice Evidence (หลักฐานการซ้อมประกอบ)');
  props.setProperty('PRACTICE_FOLDER_ID', f.getId());
  return f;
}
function savePractice_(body) {
  var d = body.data || {}, t = when_(body.createdAt), by = requireUser_(d.empId);
  var date = String(d.date || t.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('วันที่ไม่ถูกต้อง');
  if (date > now_().date) throw new Error('วันที่ซ้อมเป็นวันล่วงหน้าไม่ได้');
  checkModel_(d.model);
  var picked = Array.isArray(d.stations) ? d.stations : [];
  var stations = STATIONS.filter(function (s) { return picked.indexOf(s) >= 0; });
  if (!stations.length) throw new Error('เลือกสถานีที่ซ้อมอย่างน้อย 1 สถานี');
  var qty = Number(d.qty);
  if (!(qty >= 1 && qty <= 999 && Math.floor(qty) === qty)) throw new Error('จำนวนชิ้นที่ซ้อมต้องเป็น 1–999');
  var seen = {}, people = (d.people || []).map(String).filter(function (id) { if (seen[id]) return false; seen[id] = true; return true; }).map(requireUser_);
  if (!people.length) throw new Error('เลือกพนักงานที่ซ้อมอย่างน้อย 1 คน');
  var trainer = requireUser_(d.trainerId);
  var photos = (d.photos || []).filter(function (x) { return /^data:image\//.test(String(x)); }).slice(0, 6);
  if (!photos.length) throw new Error('ต้องมีรูปหลักฐานอย่างน้อย 1 รูป');
  var id = 'PR' + date.replace(/-/g, '') + '-' + String(body.clientId).slice(0, 6).toUpperCase();
  var folder = practiceFolder_();
  var urls = photos.map(function (src, i) { return saveExamPhoto_(src, id + '_' + (i + 1) + '.jpg', folder); });
  var rows = people.map(function (u) {
    return [t.iso, id, date, u.empId, u.name, str_(u.position), d.model, stations.join(', '), String(qty), trainer.empId, trainer.name, str_(d.note).slice(0, 500), urls.join(' '), by.empId, by.name, body.clientId];
  });
  var sh = logSheet_('PracticeLog'), at = sh.getLastRow() + 1;
  sh.getRange(at, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
  sh.getRange(at, SHEETS.PracticeLog.indexOf('Qty') + 1, rows.length, 1).setNumberFormat('0').setValues(rows.map(function () { return [qty]; }));
  return { ok: true, warnings: [], practiceId: id, saved: rows.length };
}
/** Practice sessions in a date range, newest first; people of one session are grouped. */
function practiceList_(from, to) {
  if (!SpreadsheetApp.getActive().getSheetByName('PracticeLog')) return { ok: true, sessions: [] };
  var by = {}, list = [];
  rows_('PracticeLog').forEach(function (r) {
    var date = fmtDate_(r.Date);
    if ((from && date < from) || (to && date > to)) return;
    var id = str_(r.PracticeId), s = by[id];
    if (!s) {
      s = by[id] = { id: id, ts: str_(r.Timestamp), date: date, model: str_(r.Model), stations: str_(r.Stations).split(/[,\s]+/).filter(String), qty: Number(r.Qty) || 0,
                     trainerId: str_(r.TrainerID), trainer: str_(r.TrainerName), note: str_(r.Note), photos: str_(r.Photos).split(/\s+/).filter(String), by: str_(r.ByName), people: [] };
      list.push(s);
    }
    s.people.push({ empId: str_(r.EmpID), name: str_(r.Name), position: str_(r.Position) });
  });
  list.sort(function (a, b) { return b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts); });
  return { ok: true, sessions: list };
}
// ---------- who works at each station
function saveStaff_(body) {
  var d = body.data || {}, t = when_(body.createdAt), by = requireUser_(d.empId);
  var time = String(d.time || t.time);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('เวลาไม่ถูกต้อง');
  if (time > t.time) time = t.time;
  var users = {};
  users_().users.forEach(function (u) { if (u.active) users[u.empId] = u; });
  var seen = {}, rows = [];
  (d.items || []).forEach(function (x) {
    var st = String(x.station || '');
    if (STATIONS.indexOf(st) < 0) throw new Error('สถานีไม่ถูกต้อง: ' + st);
    if (seen[st]) return;
    seen[st] = {};
    var people = (x.people || []).map(function (p) { return String(p.empId || '').trim(); }).filter(function (id) { if (seen[st][id]) return false; seen[st][id] = true; return true; })
      .map(function (id) { if (!users[id]) throw new Error('ไม่พบพนักงาน ' + id + ' หรือปิดใช้งานแล้ว'); return users[id]; });
    if (!people.length) people = [{ empId: '-', name: '' }];
    people.forEach(function (u) { rows.push([t.iso, t.date, time, st, u.empId, u.name, str_(d.model), by.empId, by.name, body.clientId]); });
  });
  if (!rows.length) throw new Error('ยังไม่ได้เลือกสถานี');
  var sh = logSheet_('StationStaff');
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
  return { ok: true, warnings: [], saved: rows.length };
}
/** Entries in a date range, in the order they were saved: [{ id, date, time, station, people, by, ts, model }] */
function staffLog_(from, to) {
  if (!SpreadsheetApp.getActive().getSheetByName('StationStaff')) return [];
  var by = {}, list = [];
  rows_('StationStaff').forEach(function (r) {
    var date = fmtDate_(r.Date);
    if ((from && date < from) || (to && date > to)) return;
    var k = str_(r.ClientId) + '|' + str_(r.Station), e = by[k];
    if (!e) {
      e = by[k] = { id: str_(r.ClientId), date: date, time: fmtTime_(r.Time), station: str_(r.Station), people: [], by: str_(r.ByName), ts: str_(r.Timestamp), model: str_(r.Model) };
      list.push(e);
    }
    if (str_(r.EmpID) !== '-') e.people.push({ empId: str_(r.EmpID), name: str_(r.Name) });
  });
  return list;
}
/** Adds or updates one row of the Users sheet (ADMIN only, checked in doPost). */
function saveUser_(body) {
  var d = body.data || {}, x = d.user || {};
  var id = String(x.empId || '').trim();
  if (!/^[\w.-]{1,30}$/.test(id)) throw new Error('รหัสพนักงานไม่ถูกต้อง');
  var name = String(x.name || '').trim();
  if (!name) throw new Error('ต้องใส่ชื่อ');
  var role = normRole_(x.role);
  var stations = normStations_(x.stations);
  var sh = sheet_('Users');
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  ['Stations', 'TrainedDate', 'PinHash'].forEach(function (c) { if (h.indexOf(c) < 0) throw new Error('ชีต Users ยังไม่มีคอลัมน์ ' + c + ' (รัน setupSheets ก่อน)'); });
  var rec = { EmpID: id, Name: name, Role: role, Active: x.active === false || String(x.active).toUpperCase() === 'N' ? 'N' : 'Y',
              Stations: stations.indexOf('ALL') >= 0 ? 'ALL' : stations.join(', '), TrainedDate: String(x.trainedDate || '').slice(0, 10) };
  if (x.position !== undefined) rec.Position = String(x.position || '').trim().toUpperCase();
  if (x.perms !== undefined) { if (h.indexOf('Perms') < 0) throw new Error('ชีต Users ยังไม่มีคอลัมน์ Perms (รัน setupSheets ก่อน)'); var pp = parsePerms_(x.perms); rec.Perms = pp === null ? '' : permStr_(pp); }
  if (x.resetPin) rec.PinHash = '';
  var data = sh.getDataRange().getValues();
  var col = h.indexOf('EmpID'), at = -1;
  for (var i = 1; i < data.length; i++) if (String(data[i][col]).trim() === id) { at = i + 1; break; }
  var row = at > 0 ? data[at - 1].slice() : h.map(function () { return ''; });
  Object.keys(rec).forEach(function (k) { var j = h.indexOf(k); if (j >= 0) row[j] = rec[k]; });
  if (at < 0) at = sh.getLastRow() + 1;
  sh.getRange(at, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  return { ok: true, warnings: [], user: userObj_(rec) };
}
function users_() {
  return { ok: true, users: rows_('Users').filter(function (r) { return str_(r.EmpID); }).map(userObj_) };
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
// Skill exams + Skill Matrix
// ExamConfig : Type SKILL (Key = P1..G01, CC = Y), POSITION (Value = skills to pass, Target = level), SETTING (Key/Value)
// ExamBank   : written questions, Part A = knowledge, Part C = problem solving. Positions/Model blank = all
// ExamPractical: Part B checklist for the assessor (per skill / model / station)
// ExamResult : one row per exam. SkillMatrix sheet is rebuilt after every exam (latest result per person and skill)
// =============================================================
var EXAM_DEFAULTS = { A_MAX: 30, B_MAX: 50, C_MAX: 20, A_COUNT: 10, C_COUNT: 4, L1_MIN: 50, L2_MIN: 70, L2_B_MIN: 40, L3_MIN: 85, L3_C_MIN: 14,
                      L4_MIN: 95, CC_CAP: 1, CC_WRITTEN: 'N', PHOTO_MIN: 1, VALID_MONTHS: '' };
function examSettings_(cfg) {
  var s = {}; Object.keys(EXAM_DEFAULTS).forEach(function (k) { s[k] = EXAM_DEFAULTS[k]; });
  cfg.filter(function (r) { return r.type === 'SETTING'; }).forEach(function (r) {
    var v = r.value; s[r.key] = v === '' || isNaN(Number(v)) ? v : Number(v);
  });
  return s;
}
function activeRow_(r) { return String(r.Active || 'Y').toUpperCase() !== 'N'; }
function examConfig_() {
  return rows_('ExamConfig').filter(activeRow_).map(function (r) {
    return { type: str_(r.Type).toUpperCase(), key: str_(r.Key), name: str_(r.Name), nameTH: str_(r.NameTH), category: str_(r.Category),
             cc: str_(r.CC).toUpperCase() === 'Y', value: str_(r.Value), target: Number(r.Target) || 0, order: Number(r.Order) || 0 };
  }).sort(function (a, b) { return a.order - b.order; });
}
function examData_() {
  var cfg = examConfig_();
  var bank = rows_('ExamBank').filter(activeRow_).map(function (r) {
    return { qid: str_(r.QID), skill: str_(r.Skill), part: str_(r.Part).toUpperCase(), positions: str_(r.Positions), model: str_(r.Model), q: str_(r.Question),
             ch: [str_(r.ChoiceA), str_(r.ChoiceB), str_(r.ChoiceC), str_(r.ChoiceD)], ans: str_(r.Answer).toUpperCase(), pts: Number(r.Points) || 1,
             cc: str_(r.CC).toUpperCase() === 'Y', img: str_(r.Image), ref: str_(r.Ref) };
  });
  var prac = rows_('ExamPractical').filter(activeRow_).map(function (r) {
    return { pid: str_(r.PID), skill: str_(r.Skill), positions: str_(r.Positions), model: str_(r.Model), station: str_(r.Station), item: str_(r.Item),
             crit: str_(r.Criteria), pts: Number(r.Points) || 1, cc: str_(r.CC).toUpperCase() === 'Y' };
  });
  return { ok: true, config: cfg, settings: examSettings_(cfg), bank: bank, practical: prac, req: skillReq_() };
}
/** Level from the three part scores (same rule as assets/js/exam.js). parts missing from the bank are left out. */
function examLevel_(sc, set, taught, ccFail) {
  var max = (sc.a == null ? 0 : set.A_MAX) + (sc.b == null ? 0 : set.B_MAX) + (sc.c == null ? 0 : set.C_MAX);
  var total = max ? Math.round(1000 * ((sc.a || 0) + (sc.b || 0) + (sc.c || 0)) / max) / 10 : 0;
  var b = sc.b == null ? null : sc.b * 50 / set.B_MAX, c = sc.c == null ? null : sc.c * 20 / set.C_MAX; // thresholds are written on the 50 / 20 scale
  var L = 0;
  if (total >= set.L1_MIN) L = 1;
  if (L >= 1 && total >= set.L2_MIN && (b == null || b >= set.L2_B_MIN)) L = 2;
  if (L >= 2 && total >= set.L3_MIN && (c == null || c >= set.L3_C_MIN)) L = 3;
  if (L >= 3 && total >= set.L4_MIN && taught) L = 4;
  if (ccFail) L = Math.min(L, Number(set.CC_CAP) || 0);
  return { total: total, level: L };
}
function inList_(list, v) { list = String(list || '').toUpperCase().split(/[,;\s]+/).filter(String); return !list.length || list.indexOf('ALL') >= 0 || list.indexOf(String(v || '').toUpperCase()) >= 0; }

function saveExam_(body) {
  var d = body.data || {}, t = when_(body.createdAt);
  var cand = d.candidate || {};
  var empId = String(cand.empId || '').trim();
  if (!empId) throw new Error('ต้องเลือกพนักงานที่สอบ');
  var data = examData_(), set = data.settings;
  if (String(d.kind || '').toUpperCase() === 'B') return saveExamB_(body, d, cand, empId, data, set, t);
  var skill = String(d.skill || '');
  if (!data.config.some(function (r) { return r.type === 'SKILL' && r.key === skill; })) throw new Error('ไม่รู้จักทักษะ ' + skill + ' (ดูชีต ExamConfig)');
  // re-grade the written parts from the bank so the score cannot be changed on the tablet
  var byQ = {}; data.bank.forEach(function (q) { byQ[q.qid] = q; });
  var ccFail = [];
  var grade = function (list, part) {
    if (!list || !list.length) return null;
    var got = 0, max = 0;
    list.forEach(function (x) {
      var q = byQ[x.qid]; if (!q || q.part !== part) return;
      max += q.pts; var ok = String(x.pick || '').toUpperCase() === q.ans; if (ok) got += q.pts;
      if (!ok && q.cc && String(set.CC_WRITTEN).toUpperCase() === 'Y') ccFail.push(q.qid);
      x.ok = ok;
    });
    return max ? Math.round(10 * got / max * (part === 'A' ? set.A_MAX : set.C_MAX)) / 10 : null;
  };
  // kind: W = written exam (A + C, at a desk) | B = practical exam (hands-on at the station, assessor) | '' = old combined exam
  var kind = String(d.kind || '').toUpperCase(); if (kind !== 'W' && kind !== 'B') kind = '';
  var a = kind === 'B' ? null : grade(d.answersA, 'A'), c = kind === 'B' ? null : grade(d.answersC, 'C');
  var byP = {}; data.practical.forEach(function (p) { byP[p.pid] = p; });
  var bGot = 0, bMax = 0;
  (kind === 'W' ? [] : (d.practical || [])).forEach(function (x) {
    var p = byP[x.pid]; if (!p || x.res === 'NA') return;
    bMax += p.pts; if (x.res === 'OK') bGot += p.pts; else if (p.cc) ccFail.push(p.pid);
  });
  var b = bMax ? Math.round(10 * bGot / bMax * set.B_MAX) / 10 : null;
  var photos = (kind === 'W' ? [] : (d.photos || [])).filter(function (x) { return /^data:image\//.test(String(x)); });
  if (kind !== 'W' && photos.length < (Number(set.PHOTO_MIN) || 0)) throw new Error('ต้องมีรูปหลักฐานอย่างน้อย ' + set.PHOTO_MIN + ' รูป');
  var lv = examLevel_({ a: a, b: b, c: c }, set, !!d.taught, ccFail.length > 0);
  var examId = 'EX' + (kind || 'F') + t.date.replace(/-/g, '') + '-' + empId + '-' + skill + '-' + String(body.clientId).slice(0, 4).toUpperCase();
  var urls = photos.map(function (src, i) { return saveExamPhoto_(src, examId + '_' + (i + 1) + '.jpg'); });
  var detail = JSON.stringify({ a: (d.answersA || []).map(function (x) { return [x.qid, x.pick, x.ok ? 1 : 0]; }), c: (d.answersC || []).map(function (x) { return [x.qid, x.pick, x.ok ? 1 : 0]; }),
                                b: (d.practical || []).map(function (x) { return [x.pid, x.res, x.note || '']; }), trainee: d.trainee || '' }).slice(0, 45000);
  var row = [t.iso, t.date, t.time, examId, empId, str_(cand.name), str_(cand.position).toUpperCase(), skill, str_(d.model), a == null ? '' : a, b == null ? '' : b, c == null ? '' : c,
             lv.total, lv.level, ccFail.join(', '), d.taught ? 'Y' : '', str_(d.empId), str_(d.name), urls.join(' '), detail, str_(d.note), body.clientId, kind];
  var sh = sheet_('ExamResult');
  ensureCol_(sh, 'Kind');
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
  if (kind !== 'W') closeQueue_(empId, [skill], '');
  var combined = null;
  try { combined = (latestLevels_(set, data)[empId] || {})[skill] || null; } catch (e) { /* ignore */ }
  try { rebuildSkillMatrix_(); } catch (e) { /* the result is saved; the matrix sheet is rebuilt next time */ }
  return { ok: true, warnings: [], examId: examId, scoreA: a, scoreB: b, scoreC: c, total: lv.total, level: lv.level, ccFail: ccFail, photos: urls, kind: kind, combined: combined };
}
/**
 * Practical exam = ONE session per model: the person assembles the whole unit while the assessor ticks the checklist
 * (items of every skill, grouped by station). The result is split per skill: one ExamResult row (Kind B, ScoreB) per skill
 * that had items rated OK/NG, so each skill's practical score in the Skill Matrix is updated by the same session.
 */
function saveExamB_(body, d, cand, empId, data, set, t) {
  var byP = {}; data.practical.forEach(function (p) { byP[p.pid] = p; });
  var per = {}, nop = skillReq_().nop;
  (d.practical || []).forEach(function (x) {
    var p = byP[x.pid]; if (!p || !x.res || x.res === 'NA' || nop.indexOf(p.skill) >= 0) return;
    var e = per[p.skill] = per[p.skill] || { got: 0, max: 0, cc: [] };
    e.max += p.pts; if (x.res === 'OK') e.got += p.pts; else if (p.cc) e.cc.push(p.pid);
  });
  var skills = Object.keys(per);
  if (!skills.length) throw new Error('ยังไม่ได้ประเมินข้อใดเลย');
  var photos = (d.photos || []).filter(function (x) { return /^data:image\//.test(String(x)); });
  if (photos.length < (Number(set.PHOTO_MIN) || 0)) throw new Error('ต้องมีรูปหลักฐานอย่างน้อย ' + set.PHOTO_MIN + ' รูป');
  var baseId = 'EXB' + t.date.replace(/-/g, '') + '-' + empId + '-' + String(body.clientId).slice(0, 4).toUpperCase();
  var urls = photos.map(function (src, i) { return saveExamPhoto_(src, baseId + '_' + (i + 1) + '.jpg'); });
  var sh = sheet_('ExamResult'); ensureCol_(sh, 'Kind');
  var out = [];
  skills.forEach(function (sk) {
    var e = per[sk], b = Math.round(10 * e.got / e.max * set.B_MAX) / 10;
    var lv = examLevel_({ a: null, b: b, c: null }, set, !!d.taught, e.cc.length > 0);
    var items = (d.practical || []).filter(function (x) { return byP[x.pid] && byP[x.pid].skill === sk; });
    var detail = JSON.stringify({ b: items.map(function (x) { return [x.pid, x.res, x.note || '']; }), trainee: d.trainee || '', ph: Array.isArray(d.stCounts) ? d.stCounts : [] }).slice(0, 45000);
    var row = [t.iso, t.date, t.time, baseId + '-' + sk, empId, str_(cand.name), str_(cand.position).toUpperCase(), sk, str_(d.model), '', b, '', lv.total, lv.level,
               e.cc.join(', '), d.taught ? 'Y' : '', str_(d.empId), str_(d.name), urls.join(' '), detail, str_(d.note), body.clientId, 'B'];
    sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
    out.push({ skill: sk, b: b, ccFail: e.cc });
  });
  closeQueue_(empId, skills, str_(d.model));
  var lvAll = {};
  try { lvAll = latestLevels_(set, data)[empId] || {}; } catch (e) { /* ignore */ }
  out.forEach(function (o) { o.combined = lvAll[o.skill] || null; });
  try { rebuildSkillMatrix_(); } catch (e) { /* the result is saved; the matrix sheet is rebuilt next time */ }
  return { ok: true, warnings: [], kind: 'B', examId: baseId, skills: out, photos: urls };
}
function examFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('EXAM_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder deleted: make a new one */ } }
  var f = DriveApp.createFolder('PIU Exam Evidence (หลักฐานการสอบ)');
  props.setProperty('EXAM_FOLDER_ID', f.getId());
  return f;
}
function examImgFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('EXAM_IMG_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder deleted: make a new one */ } }
  var f = DriveApp.createFolder('PIU Exam Question Images (รูปประกอบข้อสอบ)');
  props.setProperty('EXAM_IMG_FOLDER_ID', f.getId());
  return f;
}
function saveExamImage_(dataUrl, name) {
  var m = String(dataUrl).match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
  if (!m) return '';
  var folder = examImgFolder_(), old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true); // re-import replaces the picture of the same name
  var f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name));
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* domain policy */ }
  return f.getUrl();
}
function saveExamPhoto_(dataUrl, name, folder) {
  var m = String(dataUrl).match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
  if (!m) return '';
  var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name);
  var f = (folder || examFolder_()).createFile(blob);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* domain policy: keep private */ }
  return f.getUrl();
}
function examResultObj_(r) {
  return { ts: str_(r.Timestamp), date: fmtDate_(r.Date), time: fmtTime_(r.Time), examId: str_(r.ExamId), empId: str_(r.EmpID), name: str_(r.Name), position: str_(r.Position),
           skill: str_(r.Skill), model: str_(r.Model), a: r.ScoreA === '' ? null : Number(r.ScoreA), b: r.ScoreB === '' ? null : Number(r.ScoreB), c: r.ScoreC === '' ? null : Number(r.ScoreC),
           total: Number(r.Total) || 0, level: Number(r.Level) || 0, ccFail: str_(r.CCFail), taught: str_(r.Taught) === 'Y', assessorId: str_(r.AssessorID), assessor: str_(r.AssessorName),
           photos: str_(r.Photos).split(/\s+/).filter(String), note: str_(r.Note), kind: str_(r.Kind).toUpperCase() };
}
function examResults_(empId, skill) {
  empId = String(empId || '').trim(); skill = String(skill || '').trim();
  var list = rows_('ExamResult').map(function (r) { var o = examResultObj_(r); if (empId) o.detail = str_(r.Detail); return o; })
    .filter(function (o) { return (!empId || o.empId === empId) && (!skill || o.skill === skill); });
  list.sort(function (a, b) { return b.ts.localeCompare(a.ts); });
  return { ok: true, results: list.slice(0, 500) };
}
/**
 * Level per person and skill from the latest WRITTEN result (A + C) and the latest PRACTICAL result (B).
 * An old combined exam (no Kind) counts as both. When the skill has a practical checklist (or written questions)
 * but that part has not been taken yet, pending = 'B' (or 'W') and no level is given yet.
 */
function latestLevels_(set, data, model) {
  data = data || examData_();
  var hasB = {}, hasW = {}, nop = skillReq_().nop;
  data.practical.forEach(function (p) { if (nop.indexOf(p.skill) < 0) hasB[p.skill] = true; });
  data.bank.forEach(function (q) { hasW[q.skill] = true; });
  var months = Number(set.VALID_MONTHS) || 0, today = now_().date, latest = {};
  rows_('ExamResult').forEach(function (r) {
    var o = examResultObj_(r);
    if (model && o.model && o.model !== model) return; // per-model view: results of other models are left out (a result with no model counts for every model)
    var k = o.empId + '|' + o.skill, e = latest[k] = latest[k] || {};
    var parts = o.kind === 'W' ? ['W'] : o.kind === 'B' ? ['B'] : ['W', 'B'];
    parts.forEach(function (x) { if (!e[x] || o.ts > e[x].ts) e[x] = o; });
  });
  var out = {};
  Object.keys(latest).forEach(function (k) {
    var e = latest[k], w = e.W, b = e.B, any = w || b, sk = any.skill, pending = '';
    if (!w && hasW[sk]) pending = 'W'; else if (!b && hasB[sk]) pending = 'B';
    var a = w ? w.a : null, c = w ? w.c : null, bs = b ? b.b : null;
    var cc = !!((w && w.ccFail) || (b && b.ccFail)), taught = !!(b && b.taught);
    var lv = examLevel_({ a: a, b: bs, c: c }, set, taught, cc);
    var date = [w && w.date, b && b.date].filter(String).sort()[0] || any.date, exp = '';
    if (months && date) { var d = new Date(date + 'T00:00:00'); d.setMonth(d.getMonth() + months); exp = Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
    (out[any.empId] = out[any.empId] || {})[sk] = { level: lv.level, total: lv.total, date: date, examId: (b || w).examId, expires: exp, expired: !!exp && exp < today, cc: cc, pending: pending,
      a: a, b: bs, c: c, wDate: w ? w.date : '', bDate: b ? b.date : '' };
  });
  return out;
}
/** Levels per model code (KSB100 / KSB125 ...) next to the combined view: { model: {empId: {skill: level}} } */
function levelsByModel_(set) {
  var seen = {}, out = {};
  rows_('ExamResult').forEach(function (r) { var m = str_(r.Model); if (m) seen[m] = true; });
  Object.keys(seen).forEach(function (m) { out[m] = latestLevels_(set, null, m); });
  return out;
}
/** Practical-exam queue: manual entries (WAIT) + who has passed the written part but not the practical part yet. */
function examQueue_() {
  var list = rows_('ExamQueue').filter(function (r) { return str_(r.Status).toUpperCase() === 'WAIT'; }).map(function (r) {
    return { id: str_(r.QueueId), empId: str_(r.EmpID), name: str_(r.Name), position: str_(r.Position), skill: str_(r.Skill), model: str_(r.Model), due: fmtDate_(r.DueDate), by: str_(r.By), note: str_(r.Note) };
  });
  return { ok: true, queue: list };
}
function saveExamQueue_(body) {
  var d = body.data || {}, t = when_(body.createdAt), sh = sheet_('ExamQueue');
  if (d.action === 'cancel') {
    var v = sh.getDataRange().getValues(), h = v[0].map(String), ci = h.indexOf('QueueId'), si = h.indexOf('Status');
    for (var i = 1; i < v.length; i++) if (String(v[i][ci]) === String(d.queueId)) sh.getRange(i + 1, si + 1).setValue('CANCEL');
    return { ok: true, warnings: [] };
  }
  var cand = d.cand || {}, empId = String(cand.empId || '').trim(), skill = String(d.skill || '').trim();
  if (!empId || (!skill && !d.model)) throw new Error('ต้องเลือกพนักงานและรุ่น (หรือทักษะ)');
  var id = 'Q' + t.date.replace(/-/g, '') + '-' + empId + '-' + (skill || String(d.model).slice(0, 6)) + '-' + String(body.clientId).slice(0, 3);
  var row = [t.iso, id, empId, str_(cand.name), str_(cand.position).toUpperCase(), skill, str_(d.model), str_(d.due), 'WAIT', str_(d.name), str_(d.note), body.clientId];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
  return { ok: true, warnings: [], queueId: id };
}
function closeQueue_(empId, skills, model) {
  var sh = sheet_('ExamQueue'), v = sh.getDataRange().getValues();
  if (v.length < 2) return;
  var h = v[0].map(String), ei = h.indexOf('EmpID'), ki = h.indexOf('Skill'), si = h.indexOf('Status'), mi = h.indexOf('Model');
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][ei]) !== empId || String(v[i][si]).toUpperCase() !== 'WAIT') continue;
    var sk = String(v[i][ki] || ''), mo = String(v[i][mi] || '');
    if ((!sk || skills.indexOf(sk) >= 0) && (!mo || !model || mo === model)) sh.getRange(i + 1, si + 1).setValue('DONE');
  }
}
/** Skill requirements set from the web: { pos: {OP: ['P1',..]}, emp: {'DBB023': [..]} } (latest row wins; '-' = none required). */
var NOPRAC_DEFAULT = ['P4', 'Q2', 'S1', 'G01']; // skills examined by the written test only (no practical part)
function skillReq_() {
  var out = { pos: {}, emp: {}, nop: NOPRAC_DEFAULT.slice() };
  rows_('SkillReq').forEach(function (r) {
    var scope = str_(r.Scope).toUpperCase(), key = str_(r.Key), sk = str_(r.Skills).toUpperCase(), m = scope === 'POS' ? out.pos : scope === 'EMP' ? out.emp : null;
    if (scope === 'NOP') { out.nop = sk === 'RESET' ? NOPRAC_DEFAULT.slice() : sk === '-' || sk === '' ? [] : sk.split(/[,;\s]+/).filter(String); return; }
    if (!m || !key) return;
    key = scope === 'POS' ? key.toUpperCase() : key;
    if (sk === 'RESET' || sk === '') delete m[key]; else m[key] = sk === '-' ? [] : sk.split(/[,;\s]+/).filter(String);
  });
  return out;
}
/** Skills one person must take: personal setting > position setting from the web > ExamConfig POSITION.Value */
function needFor_(req, posRow, empId, posKey) {
  req = req || { pos: {}, emp: {} };
  if (req.emp[empId]) return req.emp[empId];
  if (req.pos[String(posKey || '').toUpperCase()]) return req.pos[String(posKey).toUpperCase()];
  return posRow ? String(posRow.value || '').toUpperCase().split(/[,;\s]+/).filter(String) : [];
}
function saveSkillReq_(body) {
  var d = body.data || {}, t = when_(body.createdAt), scope = String(d.scope || '').toUpperCase(), key = String(d.key || '').trim();
  if (scope === 'NOP') key = 'NOP';
  if ((scope !== 'POS' && scope !== 'EMP' && scope !== 'NOP') || !key) throw new Error('เลือกตำแหน่งหรือพนักงานก่อน');
  var skills = d.reset ? 'RESET' : (Array.isArray(d.skills) && d.skills.length ? d.skills.map(String).join(',') : '-');
  var sh = sheet_('SkillReq'), row = [t.iso, scope, key, skills, str_(d.name), body.clientId];
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
  try { rebuildSkillMatrix_(); } catch (e) { /* ignore */ }
  return { ok: true, warnings: [], req: skillReq_() };
}
/** ADMIN edits a past practical session (all skill rows of one sitting): changes = [{pid, res, note}], Scores and levels are recomputed; no edit history is kept. */
function saveExamEdit_(body) {
  var d = body.data || {}, base = String(d.examId || '').trim();
  if (!base) throw new Error('ไม่พบรหัสการสอบ');
  var ch = {}; (d.changes || []).forEach(function (c) { if (c && c.pid && /^(OK|NG|NA)$/.test(String(c.res))) ch[String(c.pid)] = { res: String(c.res), note: str_(c.note) }; });
  if (!Object.keys(ch).length) throw new Error('ไม่มีรายการที่แก้');
  var data = examData_(), set = data.settings, byP = {}; data.practical.forEach(function (p) { byP[p.pid] = p; });
  var sh = sheet_('ExamResult'), v = sh.getDataRange().getValues(), h = v[0].map(String);
  var ix = function (n) { var i = h.indexOf(n); if (i < 0) throw new Error('ชีต ExamResult ไม่มีคอลัมน์ ' + n); return i; };
  var cId = ix('ExamId'), cDet = ix('Detail'), cB = ix('ScoreB'), cTot = ix('Total'), cLv = ix('Level'), cCc = ix('CCFail'), cTa = ix('Taught'), cSk = ix('Skill'), cEmp = ix('EmpID'), cKind = h.indexOf('Kind');
  var n = 0;
  for (var i = 1; i < v.length; i++) {
    var id = String(v[i][cId]);
    if (id !== base && id.indexOf(base + '-') !== 0) continue;
    if (cKind >= 0 && String(v[i][cKind]).toUpperCase() !== 'B') continue;
    var det; try { det = JSON.parse(String(v[i][cDet]) || '{}'); } catch (e) { continue; }
    var changed = 0;
    var items = (det.b || []).map(function (x) {
      var c = ch[String(x[0])];
      if (c && (c.res !== x[1] || c.note !== String(x[2] || ''))) { changed++; return [x[0], c.res, c.note]; }
      return x;
    });
    if (!changed) continue;
    var got = 0, max = 0, cc = [];
    items.forEach(function (x) { var p = byP[x[0]]; if (!p || !x[1] || x[1] === 'NA') return; max += p.pts; if (x[1] === 'OK') got += p.pts; else if (p.cc) cc.push(p.pid); });
    var b = max ? Math.round(10 * got / max * set.B_MAX) / 10 : null;
    var lv = examLevel_({ a: null, b: b, c: null }, set, String(v[i][cTa]) === 'Y', cc.length > 0);
    det.b = items;
    sh.getRange(i + 1, cDet + 1).setValue(JSON.stringify(det).slice(0, 45000));
    sh.getRange(i + 1, cB + 1).setValue(b == null ? '' : String(b));
    sh.getRange(i + 1, cTot + 1).setValue(String(lv.total));
    sh.getRange(i + 1, cLv + 1).setValue(String(lv.level));
    sh.getRange(i + 1, cCc + 1).setValue(cc.join(', '));
    n++;
  }
  if (!n) throw new Error('ไม่พบผลสอบที่ตรงกัน หรือไม่มีอะไรเปลี่ยน');
  try { rebuildSkillMatrix_(); } catch (e) { /* ignore */ }
  return { ok: true, warnings: [], updated: n };
}
function ensureCol_(sh, name) {
  var n = Math.max(1, sh.getLastColumn()), have = sh.getRange(1, 1, 1, n).getValues()[0].map(String);
  if (have.indexOf(name) < 0) sh.getRange(1, n + 1).setValue(name);
}
function skillMatrix_() {
  var cfg = examConfig_(), set = examSettings_(cfg);
  return { ok: true, config: cfg, settings: set, users: users_().users, levels: latestLevels_(set), levelsM: levelsByModel_(set), queue: examQueue_().queue, req: skillReq_() };
}
/** Writes the SkillMatrix sheet: one row per active user, latest level per skill, L3+ count and gap vs the position target. */
function rebuildSkillMatrix_() {
  var m = skillMatrix_();
  var skills = m.config.filter(function (r) { return r.type === 'SKILL'; });
  var pos = {}; m.config.filter(function (r) { return r.type === 'POSITION'; }).forEach(function (p) { pos[p.key] = p; });
  var head = ['EmpID', 'Name', 'Position'].concat(skills.map(function (s) { return s.key; })).concat(['L3+', 'Gap', 'Updated']);
  var stamp = now_().iso;
  var rows = m.users.filter(function (u) { return u.active !== false && String(u.role || '').toUpperCase() !== 'ADMIN'; }).map(function (u) {
    var lv = m.levels[u.empId] || {}, p = pos[u.position], need = needFor_(m.req, p, u.empId, u.position), gap = 0, l3 = 0;
    var cells = skills.map(function (s) {
      var x = lv[s.key], L = x && !x.expired && !x.pending ? x.level : null;
      if (L != null && L >= 3) l3++;
      if (need.indexOf(s.key) >= 0 && (L == null || L < ((p && p.target) || 0))) gap++;
      return x ? (x.pending ? (x.pending === 'B' ? 'รอปฏิบัติ' : 'รอข้อเขียน') : 'L' + x.level + (x.expired ? ' (หมดอายุ)' : '')) : '';
    });
    return [u.empId, u.name, u.position].concat(cells).concat([l3, gap, stamp]);
  });
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('SkillMatrix') || ss.insertSheet('SkillMatrix');
  sh.clearContents();
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#0b1426').setFontColor('#e8eefb');
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setNumberFormat('@').setValues(rows.map(function (r) { return r.map(String); }));
  sh.setFrozenRows(1);
}
/** ADMIN import of the question bank file (PIU_ExamBank_vN.json): replaces ExamConfig, ExamBank and ExamPractical. */
function saveExamBank_(body) {
  var d = body.data || {};
  var put = function (name, rows) {
    if (!Array.isArray(rows)) return 0;
    var sh = sheet_(name), h = SHEETS[name];
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), h.length)).clearContent();
    sh.getRange(1, 1, 1, h.length).setValues([h]);
    if (rows.length) sh.getRange(2, 1, rows.length, h.length).setNumberFormat('@').setValues(rows.map(function (r) { return h.map(function (k) { return r[k] == null ? '' : String(r[k]); }); }));
    return rows.length;
  };
  // question pictures: d.images = { "name.jpg": "data:image/jpeg;base64,..." }; bank rows name the picture in Image. Saved to Drive, never to the public repo.
  var imgs = d.images || {}, imgDone = {}, nImg = 0;
  (d.bank || []).forEach(function (q) {
    var key = str_(q.Image);
    if (!key || /^https?:/.test(key) || !imgs[key]) return;
    if (!imgDone[key]) { imgDone[key] = saveExamImage_(imgs[key], key); nImg++; }
    q.Image = imgDone[key];
  });
  var n = { images: nImg, config: put('ExamConfig', d.config), bank: put('ExamBank', d.bank), practical: put('ExamPractical', d.practical) };
  try { rebuildSkillMatrix_(); } catch (e) { /* ignore */ }
  return { ok: true, warnings: [], counts: n, version: str_(d.version) };
}

// =============================================================
// One-time setup (run from the Apps Script editor)
// =============================================================

// starting MODEL rows (edit them in the sheet afterwards). Barcode is left blank: bind it from the pack page.
var DEFAULT_MODELS = [
  { Model: 'KSB100DTR48S332-7978-3', Item: 'KSB100', Criteria: '63A · Metal box', Note: 'JRTL-AL-056', CT: 415.2, PackQty: 1 },
  { Model: 'KSB125HD402-8515-2', Item: 'KSB125', Criteria: '125A', Note: 'JRTL-AL-055', CT: 236.7, PackQty: 1 }
];
function seedModels_() {
  var sh = sheet_('Master');
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var have = rows_('Master').filter(function (r) { return String(r.Type).toUpperCase().trim() === 'MODEL'; }).map(function (r) { return str_(r.Model); });
  DEFAULT_MODELS.forEach(function (m) {
    if (have.indexOf(m.Model) >= 0) return;
    var rec = Object.assign({ Type: 'MODEL', Active: 'TRUE', Barcode: '' }, m);
    sh.appendRow(h.map(function (k) { return rec[k] === undefined ? '' : rec[k]; }));
  });
}

/** Creates any missing sheets with headers. Safe to run again: existing data is kept. */
function setupSheets() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var h = SHEETS[name];
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, h.length).setValues([h]);
    else { // add columns introduced by newer versions (e.g. Users.Stations) without touching data
      var have = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
      while (have.length && !have[have.length - 1]) have.pop();
      h.forEach(function (col) { if (have.indexOf(col) < 0) { have.push(col); sh.getRange(1, have.length, 1, 1).setValues([[col]]); } });
      h = have;
    }
    sh.getRange(1, 1, 1, h.length).setFontWeight('bold').setBackground('#0b1426').setFontColor('#e8eefb');
    sh.setFrozenRows(1);
    // keep dates/times/codes as plain text so Sheets does not convert them
    ['Date', 'Time', 'Step', 'EmpID', 'Serial', 'Rev', 'ClientId', 'Timestamp', 'Station', 'Start', 'End', 'Id', 'ExamId', 'AssessorID', 'QID', 'PID', 'Key', 'Value', 'QueueId', 'DueDate'].forEach(function (col) {
      var i = h.indexOf(col);
      if (i >= 0) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });
  seedModels_();
  var tmp = ss.getSheetByName('Sheet1') || ss.getSheetByName('แผ่น1');
  if (tmp && tmp.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(tmp);
  SpreadsheetApp.getUi && Logger.log('Sheets ready');
}

/**
 * Fills DocIndex from the Drive folder(s) in Script Properties OWS_FOLDER_ID (and optional DOCS_FOLDER_ID).
 * File name: <DocType>_<Model|ALL>_<ST.0x|ALL>_<TH|EN|ALL>_<Rev>.pdf
 *   OWS_KSB100DTR48S332-7978-3_ST.03_TH_Rev0.pdf
 *   FP_KSB125HD402-8515-2_ALL_TH_v5.pdf      DAILY_ALL_ALL_TH_v2.pdf
 * DocType: OWS, DRILL, WI, FP, OK1ST, TESTPARAM, MANUAL, CPK, DAILY, SAFETY, EQUIP, WIRING, FLOW, PFMEA (any other word works too)
 * Sub-folders (2 levels) are read too. Rows with the same Model/Station/Lang/DocType/Rev are updated.
 * SHARE_LINK = true makes each file "anyone with the link can view" so tablets not signed in can open it.
 */
function syncDocIndex() {
  var SHARE_LINK = true;
  var props = PropertiesService.getScriptProperties();
  var folderIds = [props.getProperty('OWS_FOLDER_ID'), props.getProperty('DOCS_FOLDER_ID')].filter(function (x) { return x; });
  if (!folderIds.length) throw new Error('ใส่ OWS_FOLDER_ID ใน Script Properties ก่อน');
  var docNo = {};
  rows_('Master').forEach(function (r) { if (String(r.Type).toUpperCase() === 'MODEL') docNo[str_(r.Model)] = str_(r.Note); });
  var sh = sheet_('DocIndex');
  var data = sh.getDataRange().getValues();
  var key = function (m, s, l, t, rev) { return [m, s, l, String(t || 'OWS').toUpperCase(), rev].join('|'); };
  var index = {};
  for (var i = 1; i < data.length; i++) index[key(data[i][0], data[i][1], data[i][2], data[i][3], data[i][5])] = i + 1;
  var added = 0, updated = 0, skipped = [], seenFolder = {};
  var walk = function (folder, depth) {
    if (seenFolder[folder.getId()]) return; seenFolder[folder.getId()] = true;
    var files = folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      // tolerant: spaces or "-" as separators, ST1 / ST.1 / ST.01, a " (1)" copy suffix, .pdf optional
      var name = f.getName().trim().replace(/\.pdf$/i, '').replace(/\s*\(\d+\)$/, '');
      var m = name.match(/^([A-Za-z0-9]+)[_\s]+(.+?)[_\s]+(ST\.?\s*0*\d{1,2}|ALL)[_\s]+(TH|EN|ALL)[_\s]+((?:Rev|v)[\w.]*)$/i);
      if (!m) { skipped.push(f.getName()); continue; }
      var type = m[1].toUpperCase();
      var model = /^ALL$/i.test(m[2].trim()) ? '*' : m[2].trim();
      var station = /^ALL$/i.test(m[3]) ? '*' : 'ST.' + ('0' + m[3].replace(/\D/g, '')).slice(-2);
      var lang = /^ALL$/i.test(m[4]) ? '' : m[4].toUpperCase();
      var rev = m[5].replace(/^rev/i, 'Rev').replace(/^V/, 'v');
      if (SHARE_LINK) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {} }
      var row = [model, station, lang, type, docNo[model] || '', rev, f.getUrl(), Utilities.formatDate(f.getLastUpdated(), TZ, 'yyyy-MM-dd HH:mm'), 'Y'];
      var k = key(row[0], row[1], row[2], row[3], row[5]);
      if (index[k]) { sh.getRange(index[k], 1, 1, row.length).setValues([row]); updated++; }
      else { sh.appendRow(row); index[k] = sh.getLastRow(); added++; }
    }
    if (depth < 2) { var subs = folder.getFolders(); while (subs.hasNext()) walk(subs.next(), depth + 1); }
  };
  folderIds.forEach(function (id) { walk(DriveApp.getFolderById(id), 0); });
  Logger.log('DocIndex: added ' + added + ', updated ' + updated + ', skipped ' + skipped.length);
  if (skipped.length) Logger.log('ชื่อไฟล์ไม่ตรงรูปแบบ <ชนิด>_<รุ่น|ALL>_<ST.0x|ALL>_<TH|EN|ALL>_<Rev>.pdf:\n' + skipped.join('\n'));
  var models = Object.keys(docNo);
  if (models.length) Logger.log('รหัสรุ่นในชีต Master (ต้องตรงกับชื่อไฟล์): ' + models.join(', '));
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
