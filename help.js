/* Quick help: a small chat box that answers from your own tracker, sales and purchase data. No AI service — works offline of any extra server. */
(function () {
  if (!window.Tracker) return;
  const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const MONF = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const CHIPS = ["Pending payments", "Not submitted", "GST this month", "Profit", "Missing files", "This month summary"];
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
    const d = await Tracker.call("listAll"); DATA = { rows: d.rows || [], sales: d.sales || [], pur: d.purchases || [] }; AT = Date.now(); return DATA;
  }
  /* reuse what the page already loaded, and forget old answers after any change */
  const orig = Tracker.call;
  Tracker.call = async function (a, p) {
    const d = await orig(a, p);
    if (d && d.sales && d.purchases) { DATA = { rows: d.rows || [], sales: d.sales, pur: d.purchases }; AT = Date.now(); }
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

  function answer(qRaw, D) {
    const q = qRaw.toLowerCase().trim(), B = bills(D.rows), mo = monthFrom(q);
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
    if (/missing|file|pdf|upload|gstin|attach/.test(q)) {
      const sN = D.sales.filter(s => !s.file), pN = D.pur.filter(p => !p.file), gN = D.sales.filter(s => !String(s.gstin).trim()), dN = D.sales.filter(s => !s.date);
      const tr = B.filter(b => b.bill.startsWith("BF/") && !D.sales.some(s => s.no === b.bill));
      if (!sN.length && !pN.length && !gN.length && !dN.length && !tr.length) return "✅ Nothing missing — every bill has its file, date and GSTIN.";
      let h = "What's missing:";
      if (sN.length) h += `<div class="hm">Sales bills without PDF (${sN.length})</div>` + list(sN, s => `<li>${esc(s.no)}</li>`, 8);
      if (pN.length) h += `<div class="hm">Purchase bills without file (${pN.length})</div>` + list(pN, p => `<li>${esc(p.vendor)} ${esc(p.invNo)}</li>`, 8);
      if (gN.length) h += `<div class="hm">Sales bills without customer GSTIN (${gN.length})</div>` + list(gN, s => `<li>${esc(s.no)}</li>`, 8);
      if (dN.length) h += `<div class="hm">Sales bills without date (${dN.length})</div>` + list(dN, s => `<li>${esc(s.no)}</li>`, 8);
      if (tr.length) h += `<div class="hm">In the tracker but not in the Sales Register (${tr.length})</div>` + list(tr, b => `<li>${esc(b.bill)}</li>`, 8);
      return h + `<div class="hm">Fix these on the <a href="bills.html">Bills</a> page.</div>`;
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
    return `I can answer things like:<ul><li>“pending payments” / “baaki payment”</li><li>“bill 7” — full details of a bill</li><li>“GST December” · “profit this month”</li><li>“missing files” · “November summary”</li><li>a product or vendor name, e.g. “robu” or “sd card”</li></ul>`;
  }

  function ui() {
    const s = document.createElement("style");
    s.textContent = `.hb{position:fixed;right:14px;bottom:62px;z-index:9990;width:50px;height:50px;border-radius:50%;border:0;background:#1a73e8;color:#fff;font-size:22px;box-shadow:0 6px 18px rgba(26,115,232,.45);cursor:pointer}
.hp{position:fixed;right:14px;bottom:120px;z-index:9991;width:min(370px,calc(100vw - 28px));height:min(520px,calc(100vh - 150px));background:#fff;border-radius:16px;box-shadow:0 16px 44px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;font-size:14px}
.hp.open{display:flex}.hh{padding:12px 14px;background:#0f1720;color:#fff;display:flex;justify-content:space-between;align-items:center}.hh b{font-size:15px}.hh button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer}
.hl{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f8fa}
.hmsg{max-width:88%;padding:9px 11px;border-radius:12px;line-height:1.4;word-wrap:break-word}.hmsg.u{align-self:flex-end;background:#1a73e8;color:#fff;border-bottom-right-radius:4px}.hmsg.b{align-self:flex-start;background:#fff;border:1px solid #e3e7ec;border-bottom-left-radius:4px}
.hmsg ul{margin:6px 0;padding-left:18px}.hmsg li{margin:2px 0}.hm{color:#667;font-size:12.5px;margin-top:6px}.hw{color:#b06000}.hmsg a{color:#1a73e8}
.hc{display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px 0;background:#fff;border-top:1px solid #eef0f3}.hc button{border:1px solid #d3d8de;background:#fff;border-radius:999px;padding:5px 10px;font:inherit;font-size:12.5px;cursor:pointer}
.hf{display:flex;gap:8px;padding:10px;background:#fff}.hf input{flex:1;padding:10px 12px;border:1px solid #d3d8de;border-radius:10px;font:inherit;font-size:15px}.hf button{border:0;background:#1a73e8;color:#fff;border-radius:10px;padding:0 14px;font:inherit;font-weight:600;cursor:pointer}
.hdots{display:inline-flex;gap:3px}.hdots i{width:6px;height:6px;border-radius:50%;background:#99a;animation:hd 1s infinite}.hdots i:nth-child(2){animation-delay:.15s}.hdots i:nth-child(3){animation-delay:.3s}@keyframes hd{50%{opacity:.2}}
@media print{.hb,.hp{display:none!important}}`;
    document.head.appendChild(s);
    const b = document.createElement("button"); b.className = "hb"; b.title = "Ask about your bills"; b.textContent = "💬";
    const p = document.createElement("div"); p.className = "hp";
    p.innerHTML = `<div class="hh"><b>Ask about your bills</b><button type="button" aria-label="Close">✕</button></div><div class="hl"></div><div class="hc">${CHIPS.map(c => `<button type="button">${c}</button>`).join("")}</div><form class="hf"><input placeholder="e.g. pending payments, bill 7, GST Dec" autocomplete="off"><button>Ask</button></form>`;
    document.body.append(b, p);
    const L = p.querySelector(".hl"), I = p.querySelector("input");
    const add = (cls, html) => { const m = document.createElement("div"); m.className = "hmsg " + cls; m.innerHTML = html; L.appendChild(m); L.scrollTop = L.scrollHeight; return m; };
    async function ask(q) {
      if (!q.trim()) return; add("u", esc(q)); I.value = "";
      if (!Tracker.ready()) return add("b", "Set up the tracker first: open the Tracker tab → Settings.");
      const m = add("b", '<span class="hdots"><i></i><i></i><i></i></span>');
      try { const D = await data(/refresh|latest|abhi/.test(q.toLowerCase())); m.innerHTML = answer(q, D); } catch (e) { m.textContent = e.message; }
      L.scrollTop = L.scrollHeight;
    }
    b.onclick = () => { p.classList.toggle("open"); if (p.classList.contains("open")) { if (!L.children.length) add("b", "Hi Rajveer 👋 Ask me about payments, GST, profit or any bill. Tap a button below to start."); I.focus(); data().catch(() => {}); } };
    p.querySelector(".hh button").onclick = () => p.classList.remove("open");
    p.querySelector(".hc").onclick = e => { if (e.target.tagName === "BUTTON") ask(e.target.textContent); };
    p.querySelector("form").onsubmit = e => { e.preventDefault(); ask(I.value); };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ui); else ui();
  window.BillHelp = { answer, bills };
})();
