/* Quick help: a small chat box that answers from your own tracker, sales and purchase data. No AI service — works offline of any extra server. */
(function () {
  if (!window.Tracker) return;
  const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const MONF = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const CHIPS = ["Pending payments", "Not submitted", "GST this month", "Profit", "Missing bills", "This month summary"];
  let DATA = null, AT = 0;
  const n = v => (v === "" || v == null || isNaN(Number(v))) ? 0 : Number(v);
  const r2 = v => Math.round(v * 100) / 100;
  const inr = v => "₹" + r2(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const au = u => u ? u + (u.includes("?") ? "&" : "?") + "authuser=rvcelish@gmail.com" : "";
  const link = (u, t) => u ? ` <a href="${esc(au(u))}" target="_blank" rel="noopener">${t || "PDF"}</a>` : "";
  const short = b => String(b).replace(/^BF\/\d\d-\d\d\//, "");

  async function data(force) {
    if (DATA && !force && Date.now() - AT < 60000) return DATA;
    if (!DATA && !force) { const c = Tracker.peek && Tracker.peek("listAll"); if (c) { DATA = { rows: c.rows || [], sales: c.sales || [], pur: c.purchases || [], ai: !!c.ai }; AT = Date.now() - 50000; data(true).catch(() => {}); return DATA; } }
    const d = await Tracker.call("listAll"); DATA = { rows: d.rows || [], sales: d.sales || [], pur: d.purchases || [], ai: !!d.ai }; AT = Date.now(); return DATA;
  }
  /* reuse what the page already loaded, and forget old answers after any change */
  const orig = Tracker.call;
  Tracker.call = async function (a, p) {
    const d = await orig(a, p);
    if (d && d.sales && d.purchases) { DATA = { rows: d.rows || [], sales: d.sales, pur: d.purchases, ai: !!d.ai }; AT = Date.now(); }
    else if (["list", "listAll", "driveTree"].indexOf(a) < 0) AT = 0;
    return d;
  };
  function bills(rows) {
    const m = new Map();
    rows.forEach(r => { const k = r.bill || "(no bill no.)"; if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    return [...m].map(([bill, rs]) => ({ bill, rs, date: rs[0].date, sell: rs.reduce((a, r) => a + n(r.sell), 0), buy: rs.reduce((a, r) => a + n(r.buy), 0),
      paid: rs.reduce((a, r) => a + n(r.paid), 0), profit: rs.reduce((a, r) => a + n(r.profit), 0), sub: rs.some(r => r.submitted === "Yes"), gst: rs[0].gst !== "No" }));
  }
  const gstOf = s => n(s.cgst) + n(s.sgst) + n(s.igst);
  function monthFrom(q) {
    const now = new Date();
    if (/this month|is mahine|current month/.test(q)) return { y: now.getFullYear(), m: now.getMonth() };
    if (/last month|pichle mahine|previous month/.test(q)) { const d = new Date(now.getFullYear(), now.getMonth() - 1, 1); return { y: d.getFullYear(), m: d.getMonth() }; }
    const i = MON.findIndex(x => new RegExp("\\b" + x).test(q)); if (i < 0) return null;
    const ym = q.match(/\b(20\d\d)\b/); let y = ym ? +ym[1] : now.getFullYear();
    if (!ym && i > now.getMonth()) y--;   // "december" in January = last December
    return { y, m: i };
  }
  const inMonth = (iso, mo) => !mo || String(iso || "").startsWith(mo.y + "-" + String(mo.m + 1).padStart(2, "0"));
  const moName = mo => mo ? MONF[mo.m] + " " + mo.y : "this financial year";
  function fyStart() { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return y + "-04-01"; }
  const inFY = iso => String(iso || "") >= fyStart();

  /* typo-tolerant: "sells"→sales, "purchse"→purchase, "mising"→missing */
  const VOC = ["sales", "sale", "purchase", "purchases", "missing", "pending", "payment", "payments", "submitted", "submit", "profit", "summary", "invoice", "invoices",
    "bills", "received", "vendor", "vendors", "expense", "expenses", "present", "uploaded", "upload", "gstin", "total", "section", "register", "linked", "number", "numbers"];
  const ALIAS = { sells: "sales", sell: "sales", selling: "sales", bikri: "sales", becha: "sales", kharid: "purchase", kharida: "purchase", bought: "purchase", buying: "purchase",
    gayab: "missing", absent: "missing", chhuta: "missing", bakaya: "pending", baaki: "pending", baki: "pending" };
  function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
  function norm(q) {
    return q.toLowerCase().replace(/[^a-z0-9\/\-#.₹ ]+/g, " ").split(/\s+/).map(w => {
      if (ALIAS[w]) return ALIAS[w]; if (w.length < 4 || VOC.includes(w) || MON.some(m => w.startsWith(m))) return w;
      let best = w, bd = w.length >= 7 ? 3 : 2; VOC.forEach(v => { const d = lev(w, v); if (d < bd) { bd = d; best = v; } }); return best;
    }).join(" ");
  }
  const STOP = new Set("with for and the pack set pcs piece pieces of in to an new black white inch usb type port pro mini".split(" "));
  const toks = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(w => w.length >= 3 && !STOP.has(w));
  const billNum = b => (String(b).match(/(\d{1,4})\s*$/) || [])[1];
  const forBills = p => String(p.forBill || "").split(/[,;&]+|\s+and\s+/).map(x => x.trim()).filter(Boolean);
  const linkOne = (f, bill) => { if (f.toUpperCase() === bill.toUpperCase()) return true; const a = billNum(f), c = billNum(bill);
    return !!a && !!c && +a === +c && (!/\//.test(f) || f.slice(0, -a.length).toUpperCase() === bill.slice(0, -c.length).toUpperCase()); };
  const linkedTo = (p, bill) => forBills(p).some(f => linkOne(f, bill));
  const matches = (r, p) => { const t = toks(r.product), ps = new Set(toks(p.desc + " " + p.vendor)), c = t.filter(w => ps.has(w)); return c.length >= 2 || c.some(w => w.length >= 6); };
  /* one purchase bill for two sales bills: split it by what each sales bill still needs after its own bills (equal split if unclear) */
  function share(p, bill, B, D) {
    const fb = forBills(p); if (fb.length < 2) return n(p.total);
    const need = fb.map(f => { const b = B.find(x => linkOne(f, x.bill)); if (!b) return 0;
      const own = D.pur.filter(q => forBills(q).length === 1 && linkedTo(q, b.bill)).reduce((a, q) => a + n(q.total), 0); return Math.max(0, b.buy - own); });
    const all = need.reduce((a, v) => a + v, 0), i = fb.findIndex(f => linkOne(f, bill));
    return all > 0 && i >= 0 ? n(p.total) * need[i] / all : n(p.total) / fb.length;
  }
  /* tracker bills whose bought items have no purchase bill saved */
  function purchaseGaps(D, B) {
    return B.filter(b => b.buy > 0).map(b => {
      const linked = D.pur.filter(p => linkedTo(p, b.bill)), have = linked.reduce((a, p) => a + share(p, b.bill, B, D), 0), pt = linked.map(p => new Set(toks(p.desc + " " + p.vendor)));
      const noBill = b.rs.filter(r => n(r.buy) > 0).filter(r => { const t = toks(r.product); return !pt.some(ps => { const c = t.filter(w => ps.has(w)); return c.length >= 2 || c.some(w => w.length >= 6); }); });
      return { b, linked, have, gap: r2(b.buy - have), noBill };
    }).filter(x => x.gap > 1 && (x.noBill.length || x.have < x.b.buy * 0.9));
  }
  /* sales: skipped invoice numbers, tracker bills not in the register, bills without PDF / GSTIN / date */
  function salesGaps(D, B) {
    const fy = {}, reg = new Set(D.sales.map(s => s.no.toUpperCase()));
    D.sales.map(s => s.no).concat(B.map(b => b.bill)).forEach(no => { const m = String(no).toUpperCase().match(/^([A-Z]+\/\d\d-\d\d\/)(\d{1,5})$/); if (m) (fy[m[1]] = fy[m[1]] || new Set()).add(+m[2]); });
    const skipped = []; Object.entries(fy).forEach(([pre, set]) => { const mx = Math.max(...set); for (let i = 1; i < mx; i++) if (!set.has(i)) skipped.push(pre + String(i).padStart(4, "0")); });
    return { skipped, notInReg: B.filter(b => /^[A-Z]+\//i.test(b.bill) && !reg.has(b.bill.toUpperCase())).map(b => b.bill),
      noPdf: D.sales.filter(s => !s.file).map(s => s.no), noGstin: D.sales.filter(s => !String(s.gstin || "").trim()).map(s => s.no), noDate: D.sales.filter(s => !s.date).map(s => s.no) };
  }
  function missingAnswer(D, B, scope) {
    const list = (arr, f, max = 10) => "<ul>" + arr.slice(0, max).map(f).join("") + "</ul>" + (arr.length > max ? `<div class="hm">…and ${arr.length - max} more</div>` : "");
    let h = "", ok = [];
    if (scope !== "purchase") {
      const g = salesGaps(D, B), any = g.skipped.length + g.notInReg.length + g.noPdf.length + g.noGstin.length + g.noDate.length;
      if (!any) ok.push(`Sales: all ${D.sales.length} bills are in the register with PDF, date and GSTIN, and no invoice number is skipped.`);
      else {
        h += `<b>Sales bills</b>`;
        if (g.skipped.length) h += `<div class="hm">Invoice numbers skipped (${g.skipped.length}) — ignore if you cancelled them</div>` + list(g.skipped, x => `<li>${esc(x)}</li>`);
        if (g.notInReg.length) h += `<div class="hm">In the Tracker but not in Sales bills (${g.notInReg.length})</div>` + list(g.notInReg, x => `<li>${esc(x)}</li>`);
        if (g.noPdf.length) h += `<div class="hm">No PDF in Drive (${g.noPdf.length})</div>` + list(g.noPdf, x => `<li>${esc(x)}</li>`);
        if (g.noGstin.length) h += `<div class="hm">No customer GSTIN (${g.noGstin.length})</div>` + list(g.noGstin, x => `<li>${esc(x)}</li>`);
        if (g.noDate.length) h += `<div class="hm">No invoice date (${g.noDate.length})</div>` + list(g.noDate, x => `<li>${esc(x)}</li>`);
      }
    }
    if (scope !== "sales") {
      const g = purchaseGaps(D, B), unl = D.pur.filter(p => p.category === "Stock for resale" && !String(p.forBill || "").trim()), nf = D.pur.filter(p => !p.file);
      if (!g.length && !unl.length && !nf.length) ok.push(`Purchases: every bought item in the Tracker has its purchase bill, and all ${D.pur.length} purchase bills have a file.`);
      else {
        h += `<b>Purchase bills</b>`;
        if (g.length) h += `<div class="hm">Bought items with no purchase bill — ${inr(g.reduce((a, x) => a + x.gap, 0))} not covered</div>` + list(g, x =>
          `<li><b>${esc(short(x.b.bill))}</b>: bought ${inr(x.b.buy)}, bills saved ${inr(x.have)}${x.noBill.length ? "<br><span class='hm'>" + x.noBill.slice(0, 4).map(r => esc(r.product.slice(0, 40)) + " (" + inr(n(r.buy)) + ")").join(" · ") + (x.noBill.length > 4 ? " …" : "") + "</span>" : ""}</li>`, 8);
        if (nf.length) h += `<div class="hm">Saved without a file (${nf.length})</div>` + list(nf, p => `<li>${esc(p.vendor)} ${esc(p.invNo)}</li>`);
        if (unl.length) h += `<div class="hm">Stock bills not linked to a sales bill (${unl.length}) — set “For which sales bill”</div>` + list(unl, p => `<li>${esc(p.vendor)} ${esc(p.invNo)} · ${inr(n(p.total))}</li>`, 6);
      }
    }
    return (ok.length ? ok.map(x => "✅ " + x).join("<br>") + (h ? "<br><br>" : "") : "") + h + (h ? `<div class="hm">Add or fix them on the <a href="bills.html">Bills</a> page.</div>` : "");
  }

  function answer(qRaw, D) {
    const q = norm(qRaw.trim()), B = bills(D.rows), mo = monthFrom(q);
    const scope = /purchase|vendor|expense/.test(q) && !/sales|invoice/.test(q) ? "purchase" : /sales|invoice/.test(q) && !/purchase|vendor/.test(q) ? "sales" : "both";
    if (/^(hi+|hello|hey|namaste)\b/.test(q) && q.split(" ").length <= 3) return `Hi Rajveer 👋 Ask about payments, GST, profit, missing bills or any bill number.` + HELP().replace("I can answer things like:", "");
    if (/missing|present|not uploaded|no file|without|upload|attach|linked|skipped|gap|complete/.test(q) || (/pending|baaki/.test(q) && scope === "purchase" && /bills?/.test(q))) return missingAnswer(D, B, scope);
    /* vendors: "top vendors", "how much from amazon" */
    if (/vendor|supplier|seller/.test(q) && /most|top|highest|sabse|zyada|list|all|kaun|which/.test(q)) {
      const V = {}; D.pur.filter(p => inMonth(p.date, mo)).forEach(p => { const v = V[p.vendor] = V[p.vendor] || { t: 0, c: 0, g: 0 }; v.t += n(p.total); v.c++; v.g += p.itc !== "No" ? gstOf(p) : 0; });
      const L2 = Object.entries(V).sort((a, b) => b[1].t - a[1].t);
      return `Vendors${mo ? " in " + moName(mo) : ""} by amount (${L2.length})<ul>${L2.slice(0, 10).map(([k, v]) => `<li>${esc(k)} — <b>${inr(v.t)}</b> · ${v.c} bill${v.c > 1 ? "s" : ""} · GST claim ${inr(v.g)}</li>`).join("")}</ul>`;
    }
    const vq = q.replace(/\b(how|much|did|total|from|kitna|kitne|liya|buy|purchase|purchases|bought|bills?|ka|ke|ki|se|me|mein|all|show|what)\b/g, " ");
    const GEN = /^(private|limited|india|trades|solutions|technologies|enterprises|ventures|services|seller|retail|consulting|industries|electronics)$/;
    const vend = [...new Set(D.pur.map(p => p.vendor))].filter(v => toks(v).some(w => w.length >= 4 && !GEN.test(w) && new RegExp("\\b" + w.replace(/[^a-z0-9]/g, "")).test(vq)));
    const plats = [...new Set(D.rows.map(r => String(r.platform || "").trim()).filter(Boolean))].filter(pl => toks(pl).some(w => vq.split(/\s+/).some(x => x.length >= 4 && (x === w || lev(x, w) <= (w.length >= 6 ? 2 : 1)))));
    if ((vend.length || plats.length) && /buy|purchase|bought|from|vendor|kitna|total|bills?|kharid|spent|paid|order/.test(q)) {
      const ps = D.pur.filter(p => vend.includes(p.vendor) && inMonth(p.date, mo)), t = ps.reduce((a, p) => a + n(p.total), 0);
      const rs = D.rows.filter(r => plats.includes(String(r.platform || "").trim()) && inMonth(r.date, mo)), rt = rs.reduce((a, r) => a + n(r.buy), 0);
      const pl = plats.length ? `Ordered on <b>${esc(plats.join(", "))}</b>${mo ? " in " + moName(mo) : ""}: <b>${inr(rt)}</b> for ${rs.length} item${rs.length === 1 ? "" : "s"} (Tracker buy price)` +
        "<ul>" + rs.slice(0, 8).map(r => `<li>${esc(short(r.bill))} · ${esc(String(r.product).slice(0, 45))} — ${inr(n(r.buy))}</li>`).join("") + "</ul>" + (rs.length > 8 ? `<div class="hm">…and ${rs.length - 8} more</div>` : "") : "";
      if (!vend.length) return pl;
      return pl + `Bought from <b>${esc(vend.join(", "))}</b>${mo ? " in " + moName(mo) : ""}: <b>${inr(t)}</b> on ${ps.length} bill${ps.length === 1 ? "" : "s"} (GST you can claim ${inr(ps.filter(p => p.itc !== "No").reduce((a, p) => a + gstOf(p), 0))})` +
        "<ul>" + ps.slice(0, 12).map(p => `<li>${esc(p.date)} · ${esc(p.invNo)} — ${inr(n(p.total))}${p.forBill ? " · for " + esc(short(p.forBill)) : ""}${link(p.file)}</li>`).join("") + "</ul>";
    }
    const list = (arr, f, max = 12) => "<ul>" + arr.slice(0, max).map(f).join("") + "</ul>" + (arr.length > max ? `<div class="hm">…and ${arr.length - max} more</div>` : "");

    const bm = q.match(/(?:bf\/\d\d-\d\d\/)?\b(?:bill|invoice|inv|no\.?|#)?\s*0*(\d{1,4})\b/);
    if (bm && /bill|invoice|inv|bf\/|#|^\s*0*\d{1,4}\s*$/.test(q) && !/\b20\d\d\b/.test(q.replace(/bf\/\d\d-\d\d\//, ""))) {
      const num = bm[1].padStart(4, "0"), b = B.find(x => short(x.bill).padStart(4, "0") === num || x.bill.endsWith("/" + num));
      const s = D.sales.find(x => String(x.no).endsWith("/" + num) || short(x.no).padStart(4, "0") === num);
      if (b || s) {
        let h = `<b>${esc(b ? b.bill : s.no)}</b>${s && s.customer ? " · " + esc(s.customer) : ""}${b && b.date ? " · " + esc(b.date) : s && s.date ? " · " + esc(s.date) : ""}${s ? link(s.file, "Open bill") : ""}`;
        if (b) h += list(b.rs, r => `<li>${esc(r.product)} × ${esc(r.qty || 1)} — sell ${inr(n(r.sell))}, buy ${inr(n(r.buy))}</li>`) +
          `<div>Sell <b>${inr(b.sell)}</b> · Buy ${inr(b.buy)} · Profit <b>${inr(b.profit)}</b></div><div>Submitted: ${b.sub ? "✅ Yes" : "❌ No"} · Payment: ${b.paid >= b.sell - 0.5 && b.sell ? "✅ Received" : b.paid ? "🟡 " + inr(b.paid) + " of " + inr(b.sell) : "❌ Not received"} · GST: ${b.gst ? "Applied" : "Not applied"}</div>`;
        if (s && !s.file) h += `<div class="hm">No PDF in Drive for this bill yet.</div>`;
        const p = D.pur.filter(x => x.forBill && (x.forBill.endsWith(num) || x.forBill === (b && b.bill)));
        if (p.length) h += `<div class="hm">Bought for it:</div>` + list(p, x => `<li>${esc(x.vendor)} ${esc(x.invNo)} — ${inr(n(x.total))}${link(x.file)}</li>`);
        return h;
      }
      if (/bill|invoice|bf\//.test(q)) return `I couldn't find bill ${esc(num)}.`;
    }
    if (/pending|unpaid|baaki|baki|due|outstanding|not received|nahi aaya|payment|paisa|money|received/.test(q) && !/gst/.test(q)) {
      const p = B.filter(b => b.sell > 0 && b.paid < b.sell - 0.5 && inMonth(b.date, mo));
      if (/received|aaya|got/.test(q) && !/not|nahi|pending|baaki|baki|due|un/.test(q)) {
        const g = B.filter(b => b.paid > 0 && inMonth(b.date, mo)); const t = g.reduce((a, b) => a + b.paid, 0);
        return `Payment received${mo ? " (" + moName(mo) + ")" : ""}: <b>${inr(t)}</b> from ${g.length} bill${g.length === 1 ? "" : "s"}` + list(g, b => `<li>${esc(short(b.bill))} — ${inr(b.paid)}</li>`);
      }
      if (!p.length) return "🎉 No pending payments" + (mo ? " for " + moName(mo) : "") + ".";
      const t = p.reduce((a, b) => a + b.sell - b.paid, 0);
      return `Pending payment: <b>${inr(t)}</b> on ${p.length} bill${p.length === 1 ? "" : "s"}` +
        list(p, b => `<li><b>${esc(short(b.bill))}</b> — ${inr(b.sell - b.paid)}${b.sub ? "" : " · <span class='hw'>not submitted</span>"}${b.date ? " · " + esc(b.date) : ""}</li>`);
    }
    if (/submit|jama|diya nahi/.test(q)) {
      const p = B.filter(b => !b.sub && b.sell > 0 && inMonth(b.date, mo));
      if (!p.length) return "✅ All bills are marked submitted.";
      return `Not submitted yet: ${p.length} bill${p.length === 1 ? "" : "s"}, worth <b>${inr(p.reduce((a, b) => a + b.sell, 0))}</b>` + list(p, b => `<li><b>${esc(short(b.bill))}</b> — ${inr(b.sell)}${b.date ? " · " + esc(b.date) : ""}</li>`);
    }
    if (/gst|tax|itc|input/.test(q)) {
      const M = mo || (/month|mahine/.test(q) ? monthFrom("this month") : null), f = x => M ? inMonth(x.date, M) : inFY(x.date);
      const out = D.sales.filter(f).reduce((a, s) => a + gstOf(s), 0), itc = D.pur.filter(f).filter(p => p.itc !== "No").reduce((a, p) => a + gstOf(p), 0);
      return `GST for <b>${moName(M)}</b><ul><li>Output GST on sales: ${inr(out)}</li><li>Input GST you can claim: ${inr(itc)}</li><li>${out - itc >= 0 ? "GST to pay" : "Extra credit carried forward"}: <b>${inr(Math.abs(out - itc))}</b></li></ul>${M ? (() => { const o2 = D.sales.filter(x => inFY(x.date)).reduce((a, s) => a + gstOf(s), 0), i2 = D.pur.filter(x => inFY(x.date) && x.itc !== "No").reduce((a, p) => a + gstOf(p), 0); return `<div class="hm">Whole financial year so far: output ${inr(o2)} − input ${inr(i2)} = <b>${inr(o2 - i2)}</b></div>`; })() : ""}<div class="hm">Based on bills in the Sales and Purchase registers. Check with your CA before filing.</div>`;
    }
    if (/profit|kamai|margin|earn|munafa/.test(q)) {
      const g = B.filter(b => inMonth(b.date, mo)), t = g.reduce((a, b) => a + b.profit, 0), top = g.slice().sort((a, b) => b.profit - a.profit);
      return `Profit${mo ? " in " + moName(mo) : " (all bills)"}: <b>${inr(t)}</b> on ${g.length} bill${g.length === 1 ? "" : "s"}` + (top.length ? `<div class="hm">Best bills:</div>` + list(top, b => `<li>${esc(short(b.bill))} — ${inr(b.profit)} (${b.sell ? Math.round(b.profit / b.sell * 100) : 0}% of sale)</li>`, 5) : "");
    }
    if (mo || /summary|total|overview|kitna|hisab|report|month/.test(q)) {
      const M = mo || (/month|mahine/.test(q) ? monthFrom("this month") : null), f = x => M ? inMonth(x.date, M) : true;
      const g = B.filter(f), s = D.sales.filter(f), p = D.pur.filter(f);
      const out = s.reduce((a, x) => a + gstOf(x), 0), itc = p.filter(x => x.itc !== "No").reduce((a, x) => a + gstOf(x), 0);
      return `<b>${M ? moName(M) : "All time"}</b><ul><li>Bills: ${g.length} · Sales ${inr(g.reduce((a, b) => a + b.sell, 0))}</li><li>Bought: ${inr(g.reduce((a, b) => a + b.buy, 0))} (purchase bills ${inr(p.reduce((a, x) => a + n(x.total), 0))})</li><li>Profit: <b>${inr(g.reduce((a, b) => a + b.profit, 0))}</b></li><li>Received: ${inr(g.reduce((a, b) => a + b.paid, 0))} · Pending ${inr(g.reduce((a, b) => a + Math.max(0, b.sell - b.paid), 0))}</li><li>GST to pay: ${inr(Math.max(0, out - itc))}</li></ul>`;
    }
    const words = q.replace(/\b(from|kaha|kahan|se|bought|buy|liya|show|find|search|where|what|which|the|me|mujhe|bata|batao|do)\b/g, " ").split(/\s+/).filter(w => w.length > 2);
    if (words.length) {
      const hit = t => words.every(w => String(t).toLowerCase().includes(w));
      const rs = D.rows.filter(r => hit(r.product + " " + r.platform + " " + r.bill)), ps = D.pur.filter(p => hit(p.vendor + " " + p.desc + " " + p.invNo));
      if (rs.length || ps.length) {
        let h = "";
        if (rs.length) h += `Found in tracker (${rs.length}):` + list(rs, r => `<li><b>${esc(short(r.bill))}</b> ${esc(r.product)} — sell ${inr(n(r.sell))}, buy ${inr(n(r.buy))}${r.platform ? " · " + esc(r.platform) : ""}</li>`, 8);
        if (ps.length) h += `Purchase bills (${ps.length}):` + list(ps, p => `<li>${esc(p.vendor)} ${esc(p.invNo)} · ${esc(p.date)} — ${inr(n(p.total))}${link(p.file)}</li>`, 8);
        return h;
      }
    }
    return null;
  }
  const HELP = () => `I can answer things like:<ul><li>“pending payments” / “baaki payment”</li><li>“bill 7” — full details of a bill</li><li>“GST December” · “profit this month”</li><li>“missing files” · “November summary”</li><li>a product or vendor name, e.g. “robu” or “sd card”</li><li>“missing purchase bills” · “all sales bills present?”</li></ul>`;

  function ui() {
    const s = document.createElement("style");
    s.textContent = `.hb{position:fixed;right:14px;bottom:62px;z-index:55;width:50px;height:50px;border-radius:50%;border:0;background:#1a73e8;color:#fff;font-size:22px;box-shadow:0 6px 18px rgba(26,115,232,.45);cursor:pointer}
.hp{position:fixed;right:14px;bottom:120px;z-index:56;width:min(370px,calc(100vw - 28px));height:min(520px,calc(100vh - 150px));background:#fff;border-radius:16px;box-shadow:0 16px 44px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;font-size:14px}
.hp.open{display:flex}.hh{padding:12px 14px;background:#0f1720;color:#fff;display:flex;justify-content:space-between;align-items:center}.hh b{font-size:15px}.hh button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer}
.hl{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f8fa}
.hmsg{max-width:88%;padding:9px 11px;border-radius:12px;line-height:1.4;word-wrap:break-word}.hmsg.u{align-self:flex-end;background:#1a73e8;color:#fff;border-bottom-right-radius:4px}.hmsg.b{align-self:flex-start;background:#fff;border:1px solid #e3e7ec;border-bottom-left-radius:4px}
.hmsg ul{margin:6px 0;padding-left:18px}.hmsg li{margin:2px 0}.hm{color:#667;font-size:12.5px;margin-top:6px}.hw{color:#b06000}.hmsg a{color:#1a73e8}
.hc{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px 0;background:#fff;border-top:1px solid #eef0f3}.hc button{border:1px solid #d3d8de;background:#fff;border-radius:999px;padding:5px 10px;font:inherit;font-size:12.5px;cursor:pointer}
.hk{display:flex;gap:6px;margin-top:8px}.hk input{flex:1;min-width:0;padding:8px;border:1px solid #d3d8de;border-radius:8px;font:inherit}.hk button{border:0;background:#1a73e8;color:#fff;border-radius:8px;padding:0 10px;font:inherit}.hk [data-off]{background:#eef0f3;color:#333}
.hf{display:flex;gap:8px;padding:10px;background:#fff}.hf input{flex:1;padding:10px 12px;border:1px solid #d3d8de;border-radius:10px;font:inherit;font-size:15px}.hf button{border:0;background:#1a73e8;color:#fff;border-radius:10px;padding:0 14px;font:inherit;font-weight:600;cursor:pointer}
.hdots{display:inline-flex;gap:3px}.hdots i{width:6px;height:6px;border-radius:50%;background:#99a;animation:hd 1s infinite}.hdots i:nth-child(2){animation-delay:.15s}.hdots i:nth-child(3){animation-delay:.3s}@keyframes hd{50%{opacity:.2}}
@media print{.hb,.hp{display:none!important}}`;
    document.head.appendChild(s);
    const b = document.createElement("button"); b.className = "hb"; b.title = "Ask about your bills"; b.textContent = "💬";
    const p = document.createElement("div"); p.className = "hp";
    p.innerHTML = `<div class="hh"><b>Ask about your bills</b><span><button type="button" class="hg" title="AI settings">⚙</button><button type="button" class="hx" aria-label="Close">✕</button></span></div><div class="hl"></div><div class="hc">${CHIPS.map(c => `<button type="button">${c}</button>`).join("")}</div><form class="hf"><input placeholder="Ask anything… e.g. missing purchase bills" autocomplete="off"><button>Ask</button></form>`;
    document.body.append(b, p);
    const L = p.querySelector(".hl"), I = p.querySelector("input");
    const add = (cls, html) => { const m = document.createElement("div"); m.className = "hmsg " + cls; m.innerHTML = html; L.appendChild(m); L.scrollTop = L.scrollHeight; return m; };
    const HIST = [];
    const md = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|\n)\s*[-*•] (.+)/g, "$1<li>$2</li>").replace(/(<li>[\s\S]*?<\/li>)(?!\s*<li>)/g, "<ul>$1</ul>").replace(/<\/li>\n/g, "</li>").replace(/\n/g, "<br>");
    async function viaAi(q, m) {
      m.innerHTML = '<span class="hdots"><i></i><i></i><i></i></span> <span class="hm">thinking…</span>';
      const d = await Tracker.call("ask", { q, hist: HIST.slice(-6) });
      HIST.push({ q, a: d.answer }); m.innerHTML = md(d.answer) + '<div class="hm">✨ AI answer — check key numbers</div>';
    }
    async function ask(q, forceAi) {
      if (!q.trim()) return; add("u", esc(q)); I.value = "";
      if (!Tracker.ready()) return add("b", "Set up the tracker first: open the Tracker tab → Settings.");
      const m = add("b", '<span class="hdots"><i></i><i></i><i></i></span>');
      try {
        const D = await data(/refresh|latest|abhi/.test(q.toLowerCase()));
        const wantAi = forceAi || /^(ai|✨)\b/i.test(q) || /\b(why|kyu|kyon|how to|kaise|should|suggest|advice|explain|samjha|compare|predict|plan)\b/i.test(q);
        const r = wantAi ? null : answer(q, D);
        if (r) { m.innerHTML = r + (D.ai ? `<div class="hm"><a href="#" data-ai="${esc(q)}">✨ Ask AI instead</a></div>` : ""); HIST.push({ q, a: m.innerText.slice(0, 1200) }); }
        else if (D.ai) await viaAi(q.replace(/^(ai|✨)\s*/i, ""), m);
        else m.innerHTML = HELP() + `<div class="hm">For any other question, turn on AI answers with ⚙ above.</div>`;
      } catch (e) { m.textContent = e.message; }
      L.scrollTop = L.scrollHeight;
    }
    L.addEventListener("click", e => { const a = e.target.closest("[data-ai]"); if (a) { e.preventDefault(); ask(a.dataset.ai, true); } });
    p.querySelector(".hg").onclick = async () => {
      const D = await data().catch(() => ({}));
      const m = add("b", `<b>AI answers</b> — ${D.ai ? "on ✅" : "off"}<div class="hm">Paste a free Gemini key (starts with AIza…, from aistudio.google.com → Get API key) or a Claude key (sk-ant-…). It is saved only in your Google Apps Script, never on this website. Note: Google's free tier may use what you send to improve its products.</div>
<form class="hk"><input type="password" placeholder="Paste AI key" autocomplete="off"><button>Save</button>${D.ai ? '<button type="button" data-off>Turn off</button>' : ""}</form>`);
      const f = m.querySelector("form"), save = async k => { try { await Tracker.call("setAi", { aiKey: k }); if (DATA) DATA.ai = !!k; m.querySelector(".hm").textContent = k ? "Saved ✅ — ask anything now." : "AI answers turned off."; f.remove(); } catch (er) { m.querySelector(".hm").textContent = er.message; } };
      f.onsubmit = e => { e.preventDefault(); const k = f.querySelector("input").value.trim(); if (k.length < 20) return; save(k); };
      const off = f.querySelector("[data-off]"); if (off) off.onclick = () => save("");
    };
    b.onclick = () => { p.classList.toggle("open"); if (p.classList.contains("open")) { if (!L.children.length) add("b", "Hi Rajveer 👋 Ask me about payments, GST, profit or any bill. Tap a button below to start."); I.focus(); data().catch(() => {}); } };
    p.querySelector(".hx").onclick = () => p.classList.remove("open");
    p.querySelector(".hc").onclick = e => { if (e.target.tagName === "BUTTON") ask(e.target.textContent); };
    p.querySelector("form").onsubmit = e => { e.preventDefault(); ask(I.value); };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ui); else ui();
  window.BillHelp = { answer, bills, purchaseGaps, salesGaps };
})();
