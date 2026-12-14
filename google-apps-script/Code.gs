/**
 * Backbone First LLP — Vendor Tracker backend (Google Apps Script).
 *
 * Paste this into the Apps Script editor of your tracker Google Sheet
 * (Extensions → Apps Script), set KEY below, then Deploy → New deployment → Web app.
 * The website talks to this script; the script edits only the "Vendor Tracker" sheet.
 */

const KEY = 'CHANGE-THIS-KEY';      // your secret — type the same key in the website's Tracker settings
const SHEET_NAME = 'Vendor Tracker';
const FIRST = 6;                     // first data row (row 5 = column headers)
const NCOL = 15;                     // A..L tracker, M = hidden row ID, N..O bill flags

// A Bill No | B Date | C Product | D Qty | E Platform | F Buy (incl GST) | G Eligible input GST
// H Selling (incl GST) | I Output GST | J Profit (formula) | K Payment received | L Status (formula)
// M ID (hidden) | N Bill submitted (Yes/No) | O GST applied (Yes/No)

function doGet() {
  return json({ ok: true, msg: 'Backbone tracker is running. Use it from the website.' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.key !== KEY) return json({ ok: false, error: 'Wrong key' });
    const sh = getSheet();
    ensureSetup(sh);
    switch (req.action) {
      case 'list': break;
      case 'add': (req.rows || []).forEach(r => addRow(sh, r, placeFor(sh, r.bill))); break;
      case 'update': updateRow(sh, req.id, req.row || {}); break;
      case 'delete': deleteRows(sh, req.ids || []); break;
      case 'syncBill': syncBill(sh, String(req.bill || ''), req.rows || []); break;
      case 'setBill': setBill(sh, String(req.bill || ''), req.set || {}); break;
      default: return json({ ok: false, error: 'Unknown action' });
    }
    SpreadsheetApp.flush();
    const ss = SpreadsheetApp.getActive();
    return json({ ok: true, rows: listRows(sh), sheetUrl: ss.getUrl(), sheetId: ss.getId() });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- helpers ---------- */
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function getSheet() {
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(SHEET_NAME) || ss.getSheets()[0];
}
function lastDataRow(sh) {
  const max = sh.getLastRow();
  if (max < FIRST) return FIRST - 1;
  const v = sh.getRange(FIRST, 1, max - FIRST + 1, 3).getValues();   // A..C
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim() || String(v[i][2]).trim()) return FIRST + i;
  return FIRST - 1;
}
// Same as the website calculator: profit = selling − buy − output GST + input credit
// (blank input GST = 18% GST included in the buy amount, i.e. buy × 18/118; type 0 if no credit)
function profitF(r) { return '=IF(OR(A' + r + '="",COUNT(F' + r + ',H' + r + ',I' + r + ')<3),"",ROUND(H' + r + '-F' + r + '-I' + r + '+IF(G' + r + '="",F' + r + '*18/118,G' + r + '),2))'; }
// Received (paid in full) → Part received → Submitted (bill handed in, unpaid) → Not submitted
function statusF(r) {
  const A = 'A' + r, S = c => 'SUMIF($A$6:$A,' + A + ',$' + c + '$6:$' + c + ')';
  return '=IF(' + A + '="","",IF(AND(' + S('H') + '>0,ROUND(' + S('K') + ',2)>=ROUND(' + S('H') + ',2)),"Received",' +
    'IF(' + S('K') + '>0,"Part received",IF(COUNTIFS($A$6:$A,' + A + ',$N$6:$N,"Yes")>0,"Submitted","Not submitted"))))';
}
function newId() { return Utilities.getUuid().slice(0, 8); }
function num(v) { return (v === '' || v === null || v === undefined || isNaN(Number(v))) ? '' : Number(v); }
function yn(v, def) { const s = String(v === undefined || v === null ? '' : v).trim().toLowerCase(); return s === 'yes' ? 'Yes' : s === 'no' ? 'No' : def; }
function toDate(s) {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : '';
}

/* Upgrades of the sheet layout — each step runs once. */
function ensureSetup(sh) {
  if (String(sh.getRange(5, 13).getValue()).trim() !== 'ID') {
    sh.getRange(5, 13).setValue('ID');
    const last = lastDataRow(sh);
    for (let r = FIRST; r <= last; r++) {
      const a = sh.getRange(r, 1, 1, 3).getValues()[0];
      if (!String(a[0]).trim() && !String(a[2]).trim()) continue;
      sh.getRange(r, 10).setFormula(profitF(r));
      if (!String(sh.getRange(r, 13).getValue()).trim()) sh.getRange(r, 13).setValue(newId());
    }
    sh.getRange('C3').setFormula('=SUM(H6:H)');
    sh.getRange('G3').setFormula('=SUM(K6:K)');
    sh.getRange('K3').setFormula('=SUM(J6:J)');
    sh.hideColumns(13);
  }
  if (String(sh.getRange(5, 14).getValue()).trim() !== 'Bill Submitted') {
    sh.getRange(5, 14, 1, 2).setValues([['Bill Submitted', 'GST Applied']]);
    const last = lastDataRow(sh);
    for (let r = FIRST; r <= last; r++) {
      const v = sh.getRange(r, 14, 1, 2).getValues()[0], paid = Number(sh.getRange(r, 11).getValue()) > 0;
      sh.getRange(r, 14, 1, 2).setValues([[yn(v[0], paid ? 'Yes' : 'No'), yn(v[1], 'Yes')]]);
      sh.getRange(r, 12).setFormula(statusF(r));
    }
    const rule = SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).build();
    sh.getRange(FIRST, 14, Math.max(sh.getMaxRows() - FIRST + 1, 1), 2).setDataValidation(rule);
  }
}

function listRows(sh) {
  const last = lastDataRow(sh);
  if (last < FIRST) return [];
  const tz = Session.getScriptTimeZone();
  return sh.getRange(FIRST, 1, last - FIRST + 1, NCOL).getValues()
    .filter(v => String(v[0]).trim() || String(v[2]).trim())
    .map(v => ({
      bill: String(v[0]), date: v[1] instanceof Date ? Utilities.formatDate(v[1], tz, 'yyyy-MM-dd') : String(v[1] || ''),
      product: String(v[2]), qty: v[3], platform: String(v[4] || ''), buy: v[5], itc: v[6], sell: v[7], outGst: v[8],
      profit: v[9], paid: v[10], status: String(v[11] || ''), id: String(v[12]),
      submitted: yn(v[13], 'No'), gst: yn(v[14], 'Yes')
    }));
}

function writeRow(sh, r, d) {
  sh.getRange(r, 1, 1, 9).setValues([[d.bill || '', toDate(d.date), d.product || '', num(d.qty), d.platform || '',
    num(d.buy), num(d.itc), num(d.sell), num(d.outGst)]]);
  sh.getRange(r, 11).setValue(num(d.paid));
  const cur = sh.getRange(r, 14, 1, 2).getValues()[0];               // keep flags unless given
  sh.getRange(r, 14, 1, 2).setValues([[yn(d.submitted, yn(cur[0], 'No')), yn(d.gst, yn(cur[1], 'Yes'))]]);
}

/* Row number where a brand-new bill goes, so bills stay in bill-number order. */
function placeFor(sh, bill) {
  const b = String(bill || '').trim();
  const rows = listRows(sh);
  if (!b || rows.some(x => x.bill === b)) {                       // existing bill: after its last row
    const own = rows.filter(x => x.bill === b);
    if (!own.length) return 0;
    const ship = own.find(x => x.product.trim().toLowerCase() === SHIP);
    return ship ? findRow(sh, ship.id) : findRow(sh, own[own.length - 1].id) + 1;
  }
  const next = rows.find(x => x.bill && x.bill.localeCompare(b, 'en', { numeric: true }) > 0);
  return next ? findRow(sh, next.id) : 0;
}

function addRow(sh, d, at) {
  let r = lastDataRow(sh) + 1;
  if (at && at < r) { sh.insertRowBefore(at); r = at; }        // keep rows in place
  if (r > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 1);
  const src = r === FIRST ? FIRST + 1 : FIRST;
  if (sh.getLastRow() >= src && src !== r) sh.getRange(src, 1, 1, NCOL).copyTo(sh.getRange(r, 1, 1, NCOL), { formatOnly: true });
  sh.getRange(r, 14, 1, 2).setValues([['', '']]);
  writeRow(sh, r, d);
  sh.getRange(r, 10).setFormula(profitF(r));
  sh.getRange(r, 12).setFormula(statusF(r));
  sh.getRange(r, 13).setValue(newId());
}

function findRow(sh, id) {
  const last = lastDataRow(sh);
  if (!id || last < FIRST) return 0;
  const ids = sh.getRange(FIRST, 13, last - FIRST + 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return FIRST + i;
  return 0;
}

function updateRow(sh, id, d) {
  const r = findRow(sh, id);
  if (!r) throw new Error('Row not found — refresh and try again');
  writeRow(sh, r, d);
}

function deleteRows(sh, ids) {
  ids.map(id => findRow(sh, id)).filter(Boolean).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
}

/* Bill-level switches from the website: submitted / gst (Yes|No) and paid (true = full bill paid, false = clear). */
function setBill(sh, bill, set) {
  const rows = listRows(sh).filter(x => x.bill === bill);
  if (!rows.length) throw new Error('Bill not found — refresh and try again');
  const total = Math.round(rows.reduce((a, x) => a + (Number(x.sell) || 0), 0) * 100) / 100;
  rows.forEach((x, i) => {
    const r = findRow(sh, x.id);
    if (set.submitted !== undefined) sh.getRange(r, 14).setValue(yn(set.submitted, x.submitted));
    if (set.gst !== undefined) sh.getRange(r, 15).setValue(yn(set.gst, x.gst));
    if (set.paid !== undefined) sh.getRange(r, 11).setValue(set.paid && i === 0 ? total : '');
  });
}

/* From the invoice page: update this bill's rows (matched by product name) or add new ones.
   - Buy amount / input GST from the calculator replace the old values; without the calculator,
     what you typed in the sheet is kept. Platform, payment and the bill's Yes/No switches are kept.
   - A new bill is placed in bill-number order; new products go inside the bill's block,
     above its "Shipping & Packaging" row.
   - Old "Invoice round-off adjustment" rows of this bill are removed. */
const SHIP = 'shipping & packaging';
function syncBill(sh, bill, rows) {
  if (!bill) throw new Error('Bill number missing');
  const key = s => String(s || '').trim().toLowerCase();
  deleteRows(sh, listRows(sh).filter(x => x.bill === bill && /round-off/i.test(x.product)).map(x => x.id));
  rows.forEach(d => {
    const cur = listRows(sh).filter(x => x.bill === bill);
    const hit = cur.find(x => key(x.product) === key(d.product));
    const pick = k => (d[k] !== undefined && d[k] !== '') ? d[k]
      : (hit && hit[k] !== '' && hit[k] !== null) ? hit[k]
      : (d[k + 'Default'] !== undefined ? d[k + 'Default'] : '');
    const row = { bill: bill, date: d.date || (hit && hit.date) || '', product: hit ? hit.product : d.product, qty: d.qty,
      platform: hit ? hit.platform : (d.platform || ''), buy: pick('buy'), itc: pick('itc'),
      sell: d.sell, outGst: d.outGst, paid: hit ? hit.paid : '',
      submitted: cur.length ? cur[0].submitted : 'No', gst: cur.length ? cur[0].gst : 'Yes' };
    if (hit) { updateRow(sh, hit.id, row); return; }
    let at;
    if (cur.length) {
      const ship = key(d.product) !== SHIP && cur.find(x => key(x.product) === SHIP);
      at = ship ? findRow(sh, ship.id) : findRow(sh, cur[cur.length - 1].id) + 1;
    } else at = placeFor(sh, bill);
    addRow(sh, row, at);
  });
}
