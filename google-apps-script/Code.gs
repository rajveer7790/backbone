/**
 * Backbone First LLP — Vendor Tracker backend (Google Apps Script).
 *
 * Paste this into the Apps Script editor of your tracker Google Sheet
 * (Extensions → Apps Script), set KEY below, then Deploy → New deployment → Web app.
 * The website talks to this script; the script edits only the "Vendor Tracker" sheet.
 */

const KEY = 'CHANGE-THIS-KEY';      // your secret — type the same key in the website's Tracker settings
const PIN = 'CHANGE-THIS-PIN';      // asked before payment / submitted / GST switches, paid edits and deletes
const SHEET_NAME = 'Vendor Tracker';
const FIRST = 6;                     // first data row (row 5 = column headers)
const NCOL = 15;                     // A..L tracker, M = hidden row ID, N..O bill flags

// A Bill No | B Date | C Product | D Qty | E Platform | F Buy (incl GST) | G Eligible input GST
// H Selling (incl GST) | I Output GST | J Profit (formula) | K Payment received | L Status (formula)
// M ID (hidden) | N Bill submitted (Yes/No) | O GST applied (Yes/No)

function doGet() {
  return json({ ok: true, msg: 'Backbone tracker is running. Use it from the website.' });
}

const READ_ONLY = ['list', 'listAll', 'driveTree', 'ask', 'getFile'];
function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.key !== KEY) return json({ ok: false, error: 'Wrong key' });
    console.log('action: ' + req.action + (req.file ? ' (file ' + Math.round(String(req.file.b64 || '').length * 0.75 / 1024) + ' KB)' : ''));
    // payment, bill-submitted, GST switches and deletes need the PIN
    const needPin = ['setBill', 'delete', 'deleteSale', 'deletePurchase', 'setAi'].indexOf(req.action) >= 0 || (req.action === 'update' && paidChanges(req));
    if (needPin && String(req.pin || '') !== PIN) return json({ ok: false, pinRequired: true, error: req.pin ? 'Wrong PIN' : 'PIN required' });
    // reads never wait; saves take turns (and say so instead of failing silently)
    if (READ_ONLY.indexOf(req.action) < 0) {
      if (!lock.tryLock(25000)) return json({ ok: false, busy: true, error: 'Another save is still running — wait a few seconds and try again' });
      locked = true;
    }
    // reads come from a short cache; any save (or a hand edit in the sheet) clears it
    const cacheKey = (req.action === 'list' || req.action === 'listAll') && !req.fresh ? 'r:' + req.action + ':' + ver() : '';
    if (cacheKey) { const hitC = cacheGet(cacheKey); if (hitC) return ContentService.createTextOutput(hitC).setMimeType(ContentService.MimeType.JSON); }
    const sh = getSheet();
    ensureSetup(sh);
    switch (req.action) {
      case 'list': break;
      case 'add': (req.rows || []).forEach(r => addRow(sh, r, placeFor(sh, r.bill))); break;
      case 'update': updateRow(sh, req.id, req.row || {}); break;
      case 'delete': deleteRows(sh, req.ids || []); break;
      case 'syncBill': syncBill(sh, String(req.bill || ''), req.rows || []); break;
      case 'setBill': setBill(sh, String(req.bill || ''), req.set || {}); break;
      case 'listAll': break;
      case 'driveTree': break;
      case 'saveSale': saveSale(req.sale || {}, req.file); break;
      case 'deleteSale': deleteSale(String(req.no || '')); break;
      case 'savePurchase': savePurchase(req.p || {}, req.file, !!req.force); break;
      case 'deletePurchase': deletePurchase(String(req.id || '')); break;
      case 'ask': return json({ ok: true, answer: askAi(String(req.q || '').slice(0, 800), req.hist || [], sh) });
      case 'setAi': { const pr = PropertiesService.getScriptProperties(); if (req.aiKey) pr.setProperty('AI_KEY', String(req.aiKey).trim()); else pr.deleteProperty('AI_KEY'); bump(); return json({ ok: true, ai: !!req.aiKey }); }
      case 'getFile': return json(Object.assign({ ok: true }, getFile(String(req.url || req.id || ''))));
      case 'caZip': return json(Object.assign({ ok: true }, caZip(String(req.from || ''), String(req.to || ''), req.xlsx)));
      default: return json({ ok: false, error: 'Unknown action' });
    }
    SpreadsheetApp.flush();
    const ss = SpreadsheetApp.getActive();
    const out = { ok: true, rows: listRows(sh), sheetUrl: ss.getUrl(), sheetId: ss.getId() };
    if (NOTE) out.note = NOTE;
    if (BILL_ACTIONS.indexOf(req.action) >= 0) {
      out.sales = listSales(); out.purchases = listPurchases(); out.driveUrl = rootUrl(); out.ai = !!PropertiesService.getScriptProperties().getProperty('AI_KEY');
      if (req.action === 'driveTree' || req.tree) out.tree = driveTree();
    }
    if (READ_ONLY.indexOf(req.action) < 0) bump();
    const text = JSON.stringify(out);
    if (READ_ONLY.indexOf(req.action) < 0) { cachePut('r:list:' + ver(), JSON.stringify({ ok: true, rows: out.rows, sheetUrl: out.sheetUrl, sheetId: out.sheetId })); if (out.sales) cachePut('r:listAll:' + ver(), JSON.stringify(Object.assign({}, out, { note: undefined, tree: undefined }))); }
    else if (cacheKey) cachePut(cacheKey, text);
    return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (locked) lock.releaseLock();
  }
}

/* ---------- helpers ---------- */
/* ---------- read cache (CacheService, 10 min) ---------- */
let VER = '';
function ver() { if (!VER) VER = PropertiesService.getScriptProperties().getProperty('VER') || '1'; return VER; }
function bump() { VER = String(Date.now()); PropertiesService.getScriptProperties().setProperty('VER', VER); }
function cacheGet(k) { try { return CacheService.getScriptCache().get(k); } catch (e) { return null; } }
function cachePut(k, v) { try { if (v.length < 95000) CacheService.getScriptCache().put(k, v, 600); } catch (e) {} }
/* a hand edit in the Google Sheet also clears the website's cache */
function onEdit() { try { bump(); } catch (e) {} }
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
  const hv = sh.getRange(5, 13, 1, 2).getValues()[0];
  if (String(hv[0]).trim() === 'ID' && String(hv[1]).trim() === 'Bill Submitted') return;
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

function paidChanges(req) {
  const sh = getSheet(), r = findRow(sh, req.id); if (!r || !req.row) return false;
  return String(num(sh.getRange(r, 11).getValue())) !== String(num(req.row.paid));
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


/* =====================================================================
   BILLS: Google Drive files + Sales Register + Purchase Register + Monthly Summary
   ===================================================================== */
const BILL_ACTIONS = ['listAll', 'saveSale', 'deleteSale', 'savePurchase', 'deletePurchase', 'driveTree'];
const ROOT_NAME = 'Backbone IISc Bills';
const KIND_NAME = { sale: 'Sales Bills', purchase: 'Purchase Bills' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const S_TAB = 'Sales Register', P_TAB = 'Purchase Register', M_TAB = 'Monthly Summary';
const S_HEAD = ['Invoice No', 'Invoice Date', 'Customer', 'Customer GSTIN', 'Place of Supply', 'Taxable Value', 'CGST', 'SGST', 'IGST',
  'Invoice Total', 'Round Off', 'HSN', 'Bill File', 'Items', 'ID', 'File Hash'];
const P_HEAD = ['Bill Date', 'Vendor', 'Vendor GSTIN', 'Vendor Invoice No', 'Category', 'Description', 'Taxable Value', 'GST %', 'CGST', 'SGST',
  'IGST', 'Bill Total', 'ITC Claimable', 'Paid Via', 'For Sales Bill', 'Bill File', 'ID', 'File Hash'];
const CATS = ['Stock for resale', 'Expense', 'Asset'];

function tz() { return Session.getScriptTimeZone(); }
function iso(d) { return d instanceof Date ? Utilities.formatDate(d, tz(), 'yyyy-MM-dd') : String(d || ''); }
function fyOfIso(s) { const m = String(s).match(/^(\d{4})-(\d{2})/); if (!m) return ''; const y = +m[1], mo = +m[2]; const a = mo >= 4 ? y : y - 1; return a + '-' + String((a + 1) % 100).padStart(2, '0'); }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---- Drive ---- */
/* Drive layout (simple):  Backbone IISc Bills / Sales Bills | Purchase Bills / 2026-12 December / files */
function rootFolder() {
  const props = PropertiesService.getScriptProperties();
  let f = null;
  const id = props.getProperty('ROOT_ID');
  if (id) { try { const x = DriveApp.getFolderById(id); if (!x.isTrashed()) f = x; } catch (e) {} }
  if (!f) { const it = DriveApp.getFoldersByName(ROOT_NAME); f = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME); props.setProperty('ROOT_ID', f.getId()); }
  if (f.getName() !== ROOT_NAME) f.setName(ROOT_NAME);
  if (props.getProperty('LAYOUT') !== 'v2') { migrateLayout(f); props.setProperty('LAYOUT', 'v2'); }
  return f;
}
function rootUrl() { const p = PropertiesService.getScriptProperties(), id = p.getProperty('ROOT_ID'); return id && p.getProperty('LAYOUT') === 'v2' ? 'https://drive.google.com/drive/folders/' + id : rootFolder().getUrl(); }
/* ---------- AI answers (optional): Gemini key (AIza…) or Claude key (sk-ant-…) saved from the website ---------- */
function aiData(sh) {
  const r2 = v => Math.round(Number(v || 0) * 100) / 100, bills = {};
  listRows(sh).forEach(r => { const k = r.bill || '(no bill no.)', b = bills[k] = bills[k] || { bill: k, date: r.date, sell: 0, buy: 0, profit: 0, paid: 0, submitted: 'No', gst: r.gst, items: [] };
    b.sell += num(r.sell) || 0; b.buy += num(r.buy) || 0; b.profit += num(r.profit) || 0; b.paid += num(r.paid) || 0; if (r.submitted === 'Yes') b.submitted = 'Yes';
    b.items.push([r.product, r.qty, num(r.buy), num(r.sell), r.platform]); });
  const B = Object.keys(bills).map(k => { const b = bills[k]; b.sell = r2(b.sell); b.buy = r2(b.buy); b.profit = r2(b.profit); b.paid = r2(b.paid); b.pending = r2(Math.max(0, b.sell - b.paid)); return b; });
  const S = listSales().map(x => ({ no: x.no, date: x.date, customer: x.customer, gstin: x.gstin ? 'yes' : 'MISSING', taxable: r2(x.taxable), gst: r2(num(x.cgst) + num(x.sgst) + num(x.igst)), total: r2(x.total), pdf: x.file ? 'yes' : 'MISSING' }));
  const P = listPurchases().map(x => ({ date: x.date, vendor: x.vendor, invNo: x.invNo, type: x.category, what: String(x.desc).slice(0, 80), taxable: r2(x.taxable),
    gst: r2(num(x.cgst) + num(x.sgst) + num(x.igst)), total: r2(x.total), itc: x.itc, forBill: x.forBill, paidVia: x.paidVia, file: x.file ? 'yes' : 'MISSING' }));
  const sum = (a, k) => r2(a.reduce((t, x) => t + (Number(x[k]) || 0), 0));
  return { totals: { trackerSell: sum(B, 'sell'), trackerBuy: sum(B, 'buy'), profit: sum(B, 'profit'), received: sum(B, 'paid'), pending: sum(B, 'pending'),
    outputGst: sum(S, 'gst'), inputGstClaimable: r2(P.filter(p => p.itc !== 'No').reduce((t, p) => t + p.gst, 0)) }, trackerBills: B, salesRegister: S, purchaseRegister: P };
}
function askAi(q, hist, sh) {
  const key = PropertiesService.getScriptProperties().getProperty('AI_KEY');
  if (!key) throw new Error('AI is off — add an AI key in the Ask box settings (⚙)');
  const today = Utilities.formatDate(new Date(), tz(), 'yyyy-MM-dd');
  const sys = 'You are the bookkeeping assistant inside the billing website of Backbone First LLP (Jaipur, GSTIN 08AAYFB3810D1ZH), which resells electronics to IISc Bengaluru. ' +
    'Today is ' + today + '. Indian financial year runs April to March. Amounts in the data include GST unless the field says taxable. ' +
    'Tracker bills = what was sold on each sales bill, with buy price, sell price, profit, payment received and whether the bill was submitted. salesRegister = invoices issued. purchaseRegister = vendor bills received (forBill links a purchase to a sales bill). ' +
    'Answer ONLY from the DATA below; never invent numbers. If the data does not have it, say so and say where to add it. Prefer the precomputed totals. ' +
    'Reply in the same language the user writes in (English or Hinglish), short and direct: one or two lines, then a short "- " list if needed. Use ₹ with Indian number format. Bold key numbers with **. ' +
    'You cannot change data; tell the user which page/button to use (Tracker, Bills, Tax Invoice, CA pack). Give tax guidance as general info and suggest confirming with their CA.\n\nDATA:\n' + JSON.stringify(aiData(sh));
  const turns = (Array.isArray(hist) ? hist : []).slice(-6).filter(h => h && h.q && h.a).map(h => [{ role: 'user', text: String(h.q).slice(0, 500) }, { role: 'assistant', text: String(h.a).slice(0, 1500) }]).reduce((a, b) => a.concat(b), []);
  turns.push({ role: 'user', text: q });
  let res, body;
  if (/^sk-ant-/.test(key)) {
    res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 900, system: sys, messages: turns.map(t => ({ role: t.role, content: t.text })) }) });
    body = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200) throw new Error('AI error: ' + ((body.error && body.error.message) || res.getResponseCode()));
    return (body.content || []).map(c => c.text || '').join('').trim();
  }
  res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-goog-api-key': key },
    payload: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: turns.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })) }) });
  body = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200) throw new Error('AI error: ' + ((body.error && body.error.message) || res.getResponseCode()));
  const c = body.candidates && body.candidates[0];
  return ((c && c.content && c.content.parts) || []).map(x => x.text || '').join('').trim() || 'No answer — try asking another way.';
}
/* run once from the editor to allow the AI connection */
function authorize() { UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true }); }
/* Bill file for the website viewer: only files inside the Backbone IISc Bills folder or saved on a bill row */
function getFile(u) {
  const m = u.match(/\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})|^([\w-]{20,})$/); if (!m) throw new Error('Bad file link');
  const id = m[1] || m[2] || m[3], f = DriveApp.getFileById(id);
  const root = PropertiesService.getScriptProperties().getProperty('ROOT_ID');
  let ok = false, lvl = [f.getParents()];
  for (let d = 0; d < 4 && !ok && root; d++) {
    const next = [];
    lvl.forEach(it => { while (it.hasNext()) { const p = it.next(); if (p.getId() === root) ok = true; else next.push(p.getParents()); } });
    lvl = next;
  }
  if (!ok) ok = listSales().some(s => String(s.file).indexOf(id) >= 0) || listPurchases().some(p => String(p.file).indexOf(id) >= 0);
  if (!ok) throw new Error('This file is not one of your bills');
  if (f.getSize() > 25e6) throw new Error('File is too big to show here — use Open in Drive');
  const b = f.getBlob();
  return { name: f.getName(), mime: b.getContentType(), size: f.getSize(), b64: Utilities.base64Encode(b.getBytes()) };
}
/* CA pack: the Excel file + every bill file of the period in one ZIP, saved in Drive / CA packs */
function caZip(from, to, xlsx) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('Pick a valid period');
  const inR = d => d && d >= from && d <= to, seen = {}, names = {}, blobs = [], missing = [];
  const add = (url, path, label) => {
    const m = String(url || '').match(/\/d\/([\w-]{20,})/); if (!m) { missing.push(label); return; }
    if (seen[m[1]]) return; seen[m[1]] = 1;
    try {
      const f = DriveApp.getFileById(m[1]), b = f.getBlob(), ext = (f.getName().match(/\.[a-z0-9]{2,5}$/i) || ['.pdf'])[0];
      let nm = path + safeName(label) + ext; while (names[nm]) nm = nm.replace(/(\.[a-z0-9]+)$/i, ' (2)$1'); names[nm] = 1;
      blobs.push(b.setName(nm));
    } catch (e) { missing.push(label + ' (file not found)'); }
  };
  listSales().filter(s => inR(s.date)).forEach(s => add(s.file, 'Sales bills/', s.no.replace(/\//g, '-') + (s.customer ? ' - ' + s.customer : '')));
  listPurchases().filter(p => inR(p.date)).forEach(p => add(p.file, 'Purchase bills/', p.date + ' ' + p.vendor + ' ' + p.invNo));
  if (xlsx && xlsx.b64) blobs.unshift(Utilities.newBlob(Utilities.base64Decode(xlsx.b64), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', safeName(xlsx.name || 'CA pack.xlsx')));
  if (!blobs.length) throw new Error('No bill files in this period');
  const name = 'Backbone CA pack ' + from + ' to ' + to + '.zip', folder = sub(rootFolder(), 'CA packs');
  const old = folder.getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);
  const f = folder.createFile(Utilities.zip(blobs, name));
  return { zipUrl: f.getUrl(), zipId: f.getId(), files: blobs.length - (xlsx && xlsx.b64 ? 1 : 0), missing: missing, folderUrl: folder.getUrl() };
}
function sub(parent, name) { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function monthName(dateIso) { const m = String(dateIso || '').match(/^(\d{4})-(\d{2})/); return m ? m[1] + '-' + m[2] + ' ' + MONTHS[+m[2] - 1] : 'No date'; }
function billFolder(kind, dateIso) { return sub(sub(rootFolder(), KIND_NAME[kind]), monthName(dateIso)); }
/* one-time: old "FY 2026-27 / Sales / 2026-12 Dec" folders → new layout (file links stay the same) */
function migrateLayout(root) {
  sub(root, KIND_NAME.sale); sub(root, KIND_NAME.purchase);
  const fys = root.getFolders();
  while (fys.hasNext()) {
    const fy = fys.next(); if (fy.getName().indexOf('FY ') !== 0) continue;
    [['Sales', 'sale'], ['Purchases', 'purchase']].forEach(([old, kind]) => {
      const it = fy.getFoldersByName(old);
      while (it.hasNext()) {
        const months = it.next().getFolders();
        while (months.hasNext()) {
          const mf = months.next(), m = mf.getName().match(/^(\d{4})-(\d{2})/);
          const dest = sub(sub(root, KIND_NAME[kind]), m ? monthName(m[1] + '-' + m[2]) : 'No date');
          const files = mf.getFiles(); while (files.hasNext()) files.next().moveTo(dest);
        }
      }
    });
    fy.setTrashed(true);
  }
}
/* folder tree for the website's Drive view */
function driveTree() {
  const root = rootFolder(), out = { root: root.getUrl(), kinds: [] };
  [['sale', 'Sales Bills'], ['purchase', 'Purchase Bills']].forEach(([k, label]) => {
    const kf = sub(root, KIND_NAME[k]), months = [], it = kf.getFolders();
    while (it.hasNext()) {
      const mf = it.next(), files = [], fi = mf.getFiles();
      while (fi.hasNext()) { const x = fi.next(); files.push({ id: x.getId(), name: x.getName(), url: x.getUrl(), mime: x.getMimeType(), size: x.getSize(), date: iso(x.getDateCreated()) }); }
      files.sort((a, b) => a.name < b.name ? -1 : 1);
      months.push({ name: mf.getName(), url: mf.getUrl(), files: files });
    }
    months.sort((a, b) => a.name < b.name ? 1 : -1);
    out.kinds.push({ kind: k, label: label, url: kf.getUrl(), months: months });
  });
  return out;
}
function safeName(s) { return String(s || 'bill').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120); }
/* file = {name, mime, b64}. A file of the same name in that folder is moved to Drive's trash first. */
function saveFile(kind, dateIso, base, file) {
  if (!file || !file.b64) return '';
  const ext = (String(file.name || '').match(/\.[a-z0-9]{2,5}$/i) || [file.mime === 'application/pdf' ? '.pdf' : '.jpg'])[0].toLowerCase();
  const name = safeName(base) + ext, folder = billFolder(kind, dateIso);
  const old = folder.getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);
  const blob = Utilities.newBlob(Utilities.base64Decode(file.b64), file.mime || 'application/octet-stream', name);
  return folder.createFile(blob).getUrl();
}
function trashByUrl(url) { const m = String(url || '').match(/\/d\/([\w-]{20,})/); if (!m) return; try { DriveApp.getFileById(m[1]).setTrashed(true); } catch (e) {} }

/* ---- sheets ---- */
function tab(name, head, widths, hideFrom) {
  const ss = SpreadsheetApp.getActive();
  let t = ss.getSheetByName(name);
  if (!t) {
    t = ss.insertSheet(name);
    t.getRange(1, 1).setValue(name === S_TAB ? 'Sales Register — invoices you issued (from the website: Upload to Drive)' : 'Purchase Register — bills you received (stock, expenses, assets)').setFontWeight('bold').setFontSize(12);
    t.getRange(2, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#1d6fb8').setFontColor('#ffffff').setWrap(true).setVerticalAlignment('middle');
    t.setFrozenRows(2); t.setRowHeight(2, 36);
    widths.forEach((w, i) => t.setColumnWidth(i + 1, w));
    if (hideFrom) t.hideColumns(hideFrom, head.length - hideFrom + 1);
  }
  return t;
}
function salesTab() {
  const t = tab(S_TAB, S_HEAD, [120, 95, 220, 140, 120, 105, 85, 85, 85, 105, 75, 110, 90, 60, 60, 60], 14);
  return addHead(t, S_HEAD);
}
function purTab() {
  const t = addHead(tab(P_TAB, P_HEAD, [95, 200, 140, 130, 120, 220, 105, 60, 85, 85, 85, 105, 80, 100, 120, 90, 60, 60], 17), P_HEAD);
  if (!t.getRange(3, 5).getDataValidation()) {
    t.getRange(3, 5, 2000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CATS, true).build());
    t.getRange(3, 13, 2000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).build());
  }
  return t;
}
/* sheets made before the File Hash column: add its header once and hide it */
function addHead(t, head) {
  const n = head.length;
  if (t.getMaxColumns() < n) t.insertColumnsAfter(t.getMaxColumns(), n - t.getMaxColumns());
  const c = t.getRange(2, n);
  if (c.getValue() !== head[n - 1]) { c.setValue(head[n - 1]).setFontWeight('bold').setBackground('#1d6fb8').setFontColor('#ffffff'); t.hideColumns(n); }
  return t;
}
function md5(b64) { return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, Utilities.base64Decode(b64)).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''); }
function normNo(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }
function normVendor(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(PVTLTD|PRIVATELIMITED|LIMITED|LTD|LLP|INC|INDIA)+$/, ''); }
/* same vendor bill: same invoice number, and same GSTIN (if both have one) or same vendor name */
function sameVendorBill(a, b) {
  if (!normNo(a.invNo) || normNo(a.invNo) !== normNo(b.invNo)) return false;
  const ga = String(a.gstin || '').trim().toUpperCase(), gb = String(b.gstin || '').trim().toUpperCase();
  if (ga && gb) return ga === gb;
  const va = normVendor(a.vendor), vb = normVendor(b.vendor);
  return !!va && !!vb && (va === vb || va.indexOf(vb) === 0 || vb.indexOf(va) === 0);
}
let NOTE = '';
function rowsOf(t, n) {
  const last = t.getLastRow(); if (last < 3) return [];
  return t.getRange(3, 1, last - 2, n).getValues().map((v, i) => ({ v: v, r: i + 3 })).filter(x => String(x.v[0]).trim() || String(x.v[1] === undefined ? '' : x.v[1]).trim());
}
function money(t, r, c, n) { t.getRange(r, c, 1, n).setNumberFormat('₹#,##0.00'); }

function listSales() {
  const t = salesTab(), last = t.getLastRow(); if (last < 3) return [];
  const rng = t.getRange(3, 1, last - 2, S_HEAD.length), v = rng.getValues(), rt = t.getRange(3, 13, last - 2, 1).getRichTextValues();
  return v.map((x, i) => ({ x, i })).filter(o => String(o.x[0]).trim()).map(o => {
    const x = o.x, link = (rt[o.i][0] && rt[o.i][0].getLinkUrl()) || (String(x[12]).indexOf('http') === 0 ? x[12] : '');
    let items = []; try { items = JSON.parse(x[13] || '[]'); } catch (e) {}
    return { no: String(x[0]), date: iso(x[1]), customer: String(x[2]), gstin: String(x[3]), pos: String(x[4]), taxable: x[5], cgst: x[6], sgst: x[7], igst: x[8],
      total: x[9], round: x[10], hsn: String(x[11]), file: link, items: items, id: String(x[14]), hash: String(x[15] || '') };
  });
}
function listPurchases() {
  const t = purTab(), last = t.getLastRow(); if (last < 3) return [];
  const v = t.getRange(3, 1, last - 2, P_HEAD.length).getValues(), rt = t.getRange(3, 16, last - 2, 1).getRichTextValues();
  return v.map((x, i) => ({ x, i })).filter(o => String(o.x[1]).trim() || String(o.x[16]).trim()).map(o => {
    const x = o.x, link = (rt[o.i][0] && rt[o.i][0].getLinkUrl()) || (String(x[15]).indexOf('http') === 0 ? x[15] : '');
    return { date: iso(x[0]), vendor: String(x[1]), gstin: String(x[2]), invNo: String(x[3]), category: String(x[4] || 'Stock for resale'), desc: String(x[5]),
      taxable: x[6], rate: x[7], cgst: x[8], sgst: x[9], igst: x[10], total: x[11], itc: String(x[12] || 'Yes'), paidVia: String(x[13]), forBill: String(x[14]),
      file: link, id: String(x[16]), hash: String(x[17] || '') };
  });
}
function setLink(t, r, c, url) {
  const cell = t.getRange(r, c);
  if (!url) { cell.setValue(''); return; }
  cell.setRichTextValue(SpreadsheetApp.newRichTextValue().setText('Open bill').setLinkUrl(url).build());
}

/* Sales: one row per invoice number (saving again updates it; file kept unless a new one is sent). */
function saveSale(s, file) {
  const no = String(s.no || '').trim(); if (!no) throw new Error('Invoice number missing');
  const t = salesTab(), all = listSales(), hit = all.find(x => normNo(x.no) === normNo(no));
  const h = file && file.b64 ? md5(file.b64) : '';
  if (h) { const other = all.find(x => x.hash === h && x !== hit); if (other) throw new Error('This exact file is already saved as bill ' + other.no + ' — pick the right PDF'); }
  let url = hit ? hit.file : '';
  if (h && hit && hit.hash === h && url) { NOTE = no + ' was already saved with this same file — details updated'; }
  else if (h) {
    const cust = s.customer || (hit && hit.customer) || '';
    const nu = saveFile('sale', s.date || (hit && hit.date), no + (cust ? ' - ' + cust : ''), file);
    if (nu && url && url !== nu) trashByUrl(url);
    url = nu || url;
    if (hit) NOTE = no + ' already existed — updated with the new file (old file moved to trash)';
  } else if (hit) NOTE = no + ' updated';
  const r = hit ? rowsOf(t, 1).find(o => String(o.v[0]) === hit.no).r : Math.max(t.getLastRow() + 1, 3);
  const d = s.date || (hit && hit.date) || '', dm = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const pick = (k, def) => s[k] !== undefined && s[k] !== null && s[k] !== '' ? s[k] : (hit ? hit[k] : def);
  t.getRange(r, 1, 1, 12).setValues([[hit ? hit.no : no, dm ? new Date(+dm[1], +dm[2] - 1, +dm[3]) : '', pick('customer', ''), pick('gstin', ''), pick('pos', ''),
    num(pick('taxable', '')), num(pick('cgst', 0)), num(pick('sgst', 0)), num(pick('igst', 0)), num(pick('total', '')), num(pick('round', 0)), pick('hsn', '')]]);
  t.getRange(r, 14).setValue(JSON.stringify(s.items && s.items.length ? s.items : (hit ? hit.items : [])));
  if (!hit) t.getRange(r, 15).setValue(newId());
  t.getRange(r, 16).setValue(h || (hit ? hit.hash : ''));
  setLink(t, r, 13, url);
  t.getRange(r, 2).setNumberFormat('dd mmm yyyy'); money(t, r, 6, 6);
  sortBy(t, S_HEAD.length, 1, true);
  ensureSummary(d);
}
function deleteSale(no) {
  const t = salesTab(), hit = rowsOf(t, 1).find(o => String(o.v[0]) === no);
  if (!hit) throw new Error('Bill not found — refresh and try again');
  const s = listSales().find(x => x.no === no); if (s && s.file) trashByUrl(s.file);
  t.deleteRow(hit.r);
}

/* Purchases: by ID. The same vendor bill uploaded again (same invoice no. + GSTIN/vendor, or the exact same file)
   updates the saved one instead of adding a copy. force = keep as a separate entry. */
function savePurchase(p, file, force) {
  const t = purTab(), all = listPurchases();
  let hit = p.id ? all.find(x => x.id === p.id) : null;
  if (p.id && !hit) throw new Error('Purchase not found — refresh and try again');
  const h = file && file.b64 ? md5(file.b64) : '';
  if (!hit && !force) {
    const same = all.find(x => sameVendorBill(x, p)) || (h ? all.find(x => x.hash === h && (!normNo(p.invNo) || !normNo(x.invNo))) : null);
    if (same) {   // fill only what the new upload has; keep the rest
      const keep = {}; Object.keys(p).forEach(k => { if (p[k] !== '' && p[k] !== null && p[k] !== undefined) keep[k] = p[k]; });
      p = Object.assign({}, same, keep, { id: same.id }); hit = same;
      NOTE = 'Already saved (' + (same.vendor || 'vendor') + ' ' + (same.invNo || '') + ') — updated it instead of adding a copy';
    }
  }
  let url = hit ? hit.file : '', fh = hit ? hit.hash : '';
  if (!h && /^https:\/\/drive\.google\.com\//.test(String(p.fileUrl || ''))) { url = p.fileUrl; const o = all.find(x => x.file === url); fh = o ? o.hash : ''; }   // same PDF as another bill (e.g. Amazon fee invoice)
  if (h) {
    const twin = all.find(x => x.hash === h && x.file);
    if (hit && hit.hash === h && url) { /* same file again: nothing to upload */ }
    else if (twin && twin !== hit) { if (url && url !== twin.file && !all.some(x => x.id !== (hit && hit.id) && x !== twin && x.file === url)) trashByUrl(url); url = twin.file; }   // one copy in Drive, shared
    else {
      const nu = saveFile('purchase', p.date, (p.date || '') + ' ' + (p.vendor || 'vendor') + ' ' + (p.invNo || ''), file);
      if (nu && url && url !== nu && !all.some(x => x.id !== p.id && x.file === url)) trashByUrl(url);
      url = nu || url;
      if (hit && NOTE) NOTE += ' (new file, old one moved to trash)';
    }
    fh = h;
  }
  let r;
  if (hit) r = rowsOf(purTab(), 17).find(o => String(o.v[16]) === hit.id).r;
  else r = Math.max(t.getLastRow() + 1, 3);
  const dm = String(p.date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  t.getRange(r, 1, 1, 15).setValues([[dm ? new Date(+dm[1], +dm[2] - 1, +dm[3]) : '', p.vendor || '', String(p.gstin || '').trim().toUpperCase(), String(p.invNo || '').trim(),
    CATS.indexOf(p.category) >= 0 ? p.category : 'Stock for resale', p.desc || '', num(p.taxable), num(p.rate), num(p.cgst), num(p.sgst), num(p.igst),
    num(p.total), p.itc === 'No' ? 'No' : 'Yes', p.paidVia || '', p.forBill || '']]);
  setLink(t, r, 16, url);
  if (!hit) t.getRange(r, 17).setValue(newId());
  t.getRange(r, 18).setValue(fh || '');
  t.getRange(r, 1).setNumberFormat('dd mmm yyyy'); money(t, r, 7, 1); money(t, r, 9, 4);
  sortBy(t, P_HEAD.length, 1, true);
  ensureSummary(p.date);
}
function deletePurchase(id) {
  const t = purTab(), hit = rowsOf(t, 17).find(o => String(o.v[16]) === id);
  if (!hit) throw new Error('Purchase not found — refresh and try again');
  const all = listPurchases(), p = all.find(x => x.id === id);
  if (p && p.file && !all.some(x => x.id !== id && x.file === p.file) && !listSales().some(x => x.file === p.file)) trashByUrl(p.file);   // keep a PDF another bill still uses
  t.deleteRow(hit.r);
}
function sortBy(t, ncol, col, asc) { const last = t.getLastRow(); if (last > 3) t.getRange(3, 1, last - 2, ncol).sort({ column: col, ascending: asc }); }

/* Monthly Summary: one row per month of every FY that has a bill; all live formulas. */
function ensureSummary(dateIso) {
  const fy = fyOfIso(dateIso || iso(new Date())); if (!fy) return;
  const ss = SpreadsheetApp.getActive();
  let t = ss.getSheetByName(M_TAB);
  const head = ['Month', 'Sales (taxable)', 'Output CGST', 'Output SGST', 'Output IGST', 'Output GST total', 'Stock bought (taxable)', 'Expenses (taxable)',
    'Assets (taxable)', 'Input GST claimable', 'Net GST payable', 'Profit before tax', 'Sales bills', 'Purchase bills', 'Bills missing a file'];
  if (!t) {
    t = ss.insertSheet(M_TAB);
    t.getRange(1, 1).setValue('Monthly Summary — for GST returns and income tax (all formulas, updates by itself)').setFontWeight('bold').setFontSize(12);
    t.getRange(2, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#1d6fb8').setFontColor('#ffffff').setWrap(true);
    t.setFrozenRows(2); t.setColumnWidth(1, 110); for (let c = 2; c <= head.length; c++) t.setColumnWidth(c, 110);
  }
  const have = t.getLastRow() >= 3 ? t.getRange(3, 1, t.getLastRow() - 2, 1).getDisplayValues().map(x => x[0]) : [];
  if (have.some(x => x.indexOf('FY ' + fy) === 0)) return;
  const a = +fy.slice(0, 4), rows = [], start = t.getLastRow() < 3 ? 3 : t.getLastRow() + 2;
  const S = "'" + S_TAB + "'!", P = "'" + P_TAB + "'!";
  for (let i = 0; i < 12; i++) {
    const y = i < 9 ? a : a + 1, m = (i + 3) % 12 + 1, key = y + '-' + String(m).padStart(2, '0'), r = start + 1 + i;
    const sm = '(TEXT(' + S + '$B$3:$B,"yyyy-mm")="' + key + '")', pm = '(TEXT(' + P + '$A$3:$A,"yyyy-mm")="' + key + '")';
    const pc = c => '(' + P + '$E$3:$E="' + c + '")';
    rows.push([MON[m - 1] + ' ' + y,
      '=SUMPRODUCT(' + sm + '*' + S + '$F$3:$F)', '=SUMPRODUCT(' + sm + '*' + S + '$G$3:$G)', '=SUMPRODUCT(' + sm + '*' + S + '$H$3:$H)',
      '=SUMPRODUCT(' + sm + '*' + S + '$I$3:$I)', '=SUM(C' + r + ':E' + r + ')',
      '=SUMPRODUCT(' + pm + '*' + pc('Stock for resale') + '*' + P + '$G$3:$G)', '=SUMPRODUCT(' + pm + '*' + pc('Expense') + '*' + P + '$G$3:$G)',
      '=SUMPRODUCT(' + pm + '*' + pc('Asset') + '*' + P + '$G$3:$G)',
      '=SUMPRODUCT(' + pm + '*(' + P + '$M$3:$M="Yes")*(' + P + '$I$3:$I+' + P + '$J$3:$J+' + P + '$K$3:$K))',
      '=F' + r + '-J' + r, '=B' + r + '-G' + r + '-H' + r,
      '=SUMPRODUCT(' + sm + '*(' + S + '$A$3:$A<>""))', '=SUMPRODUCT(' + pm + '*(' + P + '$B$3:$B<>""))',
      '=SUMPRODUCT(' + sm + '*(' + S + '$M$3:$M=""))+SUMPRODUCT(' + pm + '*(' + P + '$B$3:$B<>"")*(' + P + '$P$3:$P=""))']);
  }
  t.getRange(start, 1).setValue('FY ' + fy).setFontWeight('bold').setBackground('#e8f0fe');
  t.getRange(start + 1, 1, 12, head.length).setValues(rows);
  const tot = start + 13; const tr = ['FY ' + fy + ' total'];
  for (let c = 2; c <= head.length; c++) { const L = String.fromCharCode(64 + c); tr.push('=SUM(' + L + (start + 1) + ':' + L + (start + 12) + ')'); }
  t.getRange(tot, 1, 1, head.length).setValues([tr]).setFontWeight('bold').setBackground('#f1f5f9');
  t.getRange(start + 1, 2, 13, 11).setNumberFormat('₹#,##0.00');
}
