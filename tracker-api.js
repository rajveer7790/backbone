/* Connection to the Google Sheet tracker (via the Apps Script web app). Settings live only in this browser. */
window.Tracker = (function () {
  const K = "ti-tracker", SK = "ti-pin", HK = "ti-pinh", TTL = 15 * 60000;
  const cfg = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } };
  const setCfg = c => { try { localStorage.setItem(K, JSON.stringify(c)); } catch (e) {} };
  const ready = () => { const c = cfg(); return !!(c.url && c.key); };

  /* ---------- PIN: asked before the change, kept unlocked 15 min in this tab (never saved to disk) ---------- */
  const PROT = { setBill: "change bill status", delete: "delete rows", deleteSale: "delete this bill", deletePurchase: "delete this bill", setAi: "change the AI key" };
  const sGet = () => { try { const o = JSON.parse(sessionStorage.getItem(SK)); return o && Date.now() - o.at < TTL ? o : null; } catch (e) { return null; } };
  const sSet = o => { try { o ? sessionStorage.setItem(SK, JSON.stringify(o)) : sessionStorage.removeItem(SK); } catch (e) {} chip(); };
  const hGet = () => { try { return localStorage.getItem(HK) || ""; } catch (e) { return ""; } };
  const hSet = v => { try { v ? localStorage.setItem(HK, v) : localStorage.removeItem(HK); } catch (e) {} };
  async function hash(pin) {   // lets this device reject a wrong PIN instantly; the server still checks every change
    try { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode((cfg().key || "") + "|" + pin));
      return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); } catch (e) { return ""; }
  }
  const cached = () => { const o = sGet(); if (o) sSet({ pin: o.pin, at: Date.now() }); return o ? o.pin : ""; };
  async function remember(pin) { sSet({ pin, at: Date.now() }); const h = await hash(pin); if (h) hSet(h); }
  function forget(all) { sSet(null); if (all) hSet(""); }

  function css() {
    if (document.getElementById("pin-css")) return;
    const s = document.createElement("style"); s.id = "pin-css";
    s.textContent = `.pinw{position:fixed;inset:0;background:rgba(12,20,32,.55);backdrop-filter:blur(3px);z-index:9999;display:flex;align-items:center;justify-content:center;animation:pinf .15s}
.pinc{background:#fff;border-radius:18px;padding:22px 20px 18px;width:min(330px,92vw);text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.3);font-family:inherit}
.pini{width:46px;height:46px;border-radius:50%;background:#e8f0fe;color:#1a73e8;display:flex;align-items:center;justify-content:center;margin:0 auto 10px;font-size:22px}
.pinc h3{margin:0;font-size:17px;color:#0f1720}.pinc p{margin:4px 0 14px;color:#5f6b7a;font-size:13px}
.pinb{position:relative;display:flex;gap:8px;justify-content:center}
.pinb span{width:38px;height:46px;border:1.5px solid #d3d8de;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:22px;color:#0f1720;transition:border-color .12s}
.pinb span.f{border-color:#1a73e8}.pinb span.cur{border-color:#1a73e8;box-shadow:0 0 0 3px #e8f0fe}
.pinb input{position:absolute;inset:0;opacity:0;font-size:16px;width:100%;caret-color:transparent}
.pinm{min-height:18px;margin:10px 0 4px;font-size:13px;color:#c5221f}.pinm.ok{color:#1e8e3e}
.pina{display:flex;gap:8px;margin-top:8px}.pina button{flex:1;padding:11px;border-radius:10px;font:inherit;font-size:14px;cursor:pointer}
.pina .x{border:1px solid #d3d8de;background:#fff;color:#0f1720}.pina .y{border:0;background:#1a73e8;color:#fff;font-weight:600}
.pinn{font-size:11.5px;color:#8a94a2;margin-top:10px}
.pinc.bad .pinb{animation:pins .35s}.pinc.bad .pinb span{border-color:#c5221f}
@keyframes pins{20%,60%{transform:translateX(-7px)}40%,80%{transform:translateX(7px)}}@keyframes pinf{from{opacity:0}}
.pinchip{position:fixed;left:12px;bottom:12px;z-index:9998;background:#0f1720;color:#fff;border-radius:999px;padding:7px 12px;font-size:12.5px;display:flex;gap:8px;align-items:center;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.pinchip button{background:#ffffff22;color:#fff;border:0;border-radius:999px;padding:3px 9px;font:inherit;font-size:12px;cursor:pointer}`;
    document.head.appendChild(s);
  }
  function chip() {
    if (!document.body) return;
    let c = document.querySelector(".pinchip"); const o = sGet();
    if (!o) { if (c) c.remove(); return; }
    css();
    if (!c) { c = document.createElement("div"); c.className = "pinchip"; document.body.appendChild(c);
      c.addEventListener("click", e => { if (e.target.tagName === "BUTTON") forget(false); }); }
    c.innerHTML = `🔓 Unlocked · ${Math.max(1, Math.ceil((TTL - (Date.now() - o.at)) / 60000))} min <button type="button">Lock</button>`;
  }
  setInterval(chip, 30000); document.addEventListener("DOMContentLoaded", chip);

  /* Returns the PIN (asks only when locked), or "" if cancelled. */
  function unlock(reason, msg) {
    const c = !msg && cached(); if (c) return Promise.resolve(c);
    css();
    return new Promise(done => {
      const w = document.createElement("div"); w.className = "pinw";
      w.innerHTML = `<form class="pinc" autocomplete="off"><div class="pini">🔒</div><h3>Enter PIN</h3><p>To ${reason || "save this change"}</p>
<div class="pinb">${"<span></span>".repeat(6)}<input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" aria-label="PIN"></div>
<div class="pinm">${msg || ""}</div><div class="pina"><button type="button" class="x">Cancel</button><button type="submit" class="y">Unlock</button></div>
<div class="pinn">Stays unlocked for 15 minutes in this tab</div></form>`;
      document.body.appendChild(w);
      const f = w.querySelector("form"), i = w.querySelector("input"), boxes = [...w.querySelectorAll(".pinb span")], m = w.querySelector(".pinm");
      const paint = () => boxes.forEach((b, k) => { b.textContent = k < i.value.length ? "●" : ""; b.className = k < i.value.length ? "f" : k === i.value.length ? "cur" : ""; });
      const end = v => { w.remove(); document.removeEventListener("keydown", esc); done(v); };
      const esc = e => { if (e.key === "Escape") end(""); };
      const bad = t => { f.classList.remove("bad"); void f.offsetWidth; f.classList.add("bad"); m.className = "pinm"; m.textContent = t; i.value = ""; paint(); i.focus(); };
      let busy = false;
      const go = async () => {
        const v = i.value.trim(); if (busy || !v) return;
        if (v.length < 4) return bad("PIN is too short");
        busy = true; const h = hGet();
        if (h && h !== await hash(v)) { busy = false; return bad("Wrong PIN — try again"); }
        busy = false; await remember(v); end(v);
      };
      i.addEventListener("input", () => { i.value = i.value.replace(/\D/g, "").slice(0, 6); f.classList.remove("bad"); m.textContent = ""; paint(); if (i.value.length === 6) go(); });
      f.onsubmit = e => { e.preventDefault(); go(); };
      w.querySelector(".x").onclick = () => end("");
      w.addEventListener("click", e => { if (e.target === w) end(""); });
      document.addEventListener("keydown", esc);
      paint(); if (msg) f.classList.add("bad"); setTimeout(() => i.focus(), 30);
    });
  }
  const cancelled = () => { const e = new Error("Cancelled — nothing was changed"); e.cancelled = true; return e; };

  async function call(action, payload) {
    const c = cfg();
    if (!c.url || !c.key) throw new Error("Tracker not set up — open the Tracker tab → Settings");
    payload = Object.assign({}, payload || {});
    const need = PROT[action] || payload._pin; delete payload._pin;
    if (need && !payload.pin) { const pin = await unlock(typeof need === "string" ? need : "save this change"); if (!pin) throw cancelled(); payload.pin = pin; }
    if (!payload.pin) { const p = sGet(); if (p) payload.pin = p.pin; }
    let res;
    try {
      // text/plain keeps it a "simple" request, so the browser doesn't block it (no CORS preflight)
      res = await fetch(c.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ action, key: c.key }, payload)) });
    } catch (e) { throw new Error("Can't reach the Google Sheet right now — check your internet, then tap Refresh"); }
    let data;
    try { data = await res.json(); } catch (e) { throw new Error("Unexpected reply — is the web app deployed with access “Anyone”?"); }
    if (!data.ok && data.pinRequired) {            // PIN changed or typed wrong on a new device: ask again, retry once per try
      forget(true);
      const pin = await unlock(PROT[action] || "save this change", data.error === "Wrong PIN" ? "Wrong PIN — try again" : "PIN needed");
      if (!pin) throw cancelled();
      return call(action, Object.assign({}, payload, { pin }));
    }
    if (!data.ok) throw new Error(data.error || "Tracker error");
    if (payload.pin && PROT[action]) remember(payload.pin);
    if (data.sheetId && data.sheetId !== c.sheetId) setCfg(Object.assign(cfg(), { sheetId: data.sheetId, sheetUrl: data.sheetUrl }));
    keep(data);
    return data;
  }
  /* last answer kept on this device, so pages show at once and refresh in the background */
  function keep(d) {
    try {
      if (d.rows) localStorage.setItem("ti-c:list", JSON.stringify({ at: Date.now(), d: { ok: true, rows: d.rows, sheetUrl: d.sheetUrl, sheetId: d.sheetId } }));
      if (d.sales && d.purchases) localStorage.setItem("ti-c:listAll", JSON.stringify({ at: Date.now(), d: Object.assign({}, d, { tree: undefined, note: undefined }) }));
    } catch (e) {}
  }
  function peek(action) { try { const o = JSON.parse(localStorage.getItem("ti-c:" + action)); return o && o.d && Date.now() - o.at < 7 * 864e5 ? o.d : null; } catch (e) { return null; } }
  return { cfg, setCfg, ready, call, unlock, peek, lock: () => forget(false) };
})();
