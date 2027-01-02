/* Connection to the Google Sheet tracker (via the Apps Script web app). Settings live only in this browser. */
window.Tracker = (function () {
  const K = "ti-tracker";
  const cfg = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } };
  const setCfg = c => { try { localStorage.setItem(K, JSON.stringify(c)); } catch (e) {} };
  const ready = () => { const c = cfg(); return !!(c.url && c.key); };
  /* PIN for protected changes: remembered for 10 minutes in this tab only (never saved) */
  let PIN = "", PIN_AT = 0;
  function askPin(msg) {
    if (!msg && PIN && Date.now() - PIN_AT < 600000) return Promise.resolve(PIN);
    return new Promise(done => {
      const w = document.createElement("div");
      w.style.cssText = "position:fixed;inset:0;background:rgba(15,23,32,.5);z-index:999;display:flex;align-items:center;justify-content:center";
      w.innerHTML = '<form style="background:#fff;border-radius:12px;padding:20px;width:min(320px,90vw);font:inherit;box-shadow:0 10px 30px rgba(0,0,0,.25)">' +
        '<b style="font-size:16px">Enter PIN</b><p style="margin:6px 0 12px;color:#667;font-size:13px">Needed to change payment, bill submitted, GST or to delete.</p>' +
        '<input type="password" inputmode="numeric" autocomplete="off" style="width:100%;padding:11px;font-size:18px;letter-spacing:4px;border:1px solid #cfd3d8;border-radius:9px;box-sizing:border-box">' +
        '<div style="color:#c5221f;font-size:13px;min-height:18px;margin-top:6px">' + (msg || "") + '</div>' +
        '<div style="display:flex;gap:8px;margin-top:6px"><button type="button" style="flex:1;padding:10px;border:1px solid #cfd3d8;border-radius:9px;background:#fff;font:inherit">Cancel</button>' +
        '<button type="submit" style="flex:1;padding:10px;border:0;border-radius:9px;background:#1a73e8;color:#fff;font:inherit;font-weight:600">OK</button></div></form>';
      document.body.appendChild(w);
      const f = w.querySelector("form"), i = w.querySelector("input"), end = v => { w.remove(); done(v); };
      f.onsubmit = e => { e.preventDefault(); end(i.value.trim()); };
      w.querySelector("button[type=button]").onclick = () => end("");
      setTimeout(() => i.focus(), 30);
    });
  }
  async function call(action, payload) {
    const c = cfg();
    if (!c.url || !c.key) throw new Error("Tracker not set up — open the Tracker tab → Settings");
    let res;
    try {
      // text/plain keeps it a "simple" request, so the browser doesn't block it (no CORS preflight)
      res = await fetch(c.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(Object.assign({ action, key: c.key }, (PIN && Date.now() - PIN_AT < 600000) ? { pin: PIN } : {}, payload || {})) });
    } catch (e) { throw new Error("Can't reach the Google Sheet right now — check your internet, then tap Refresh"); }
    let data;
    try { data = await res.json(); } catch (e) { throw new Error("Unexpected reply — is the web app deployed with access “Anyone”?"); }
    if (!data.ok && data.pinRequired) {            // ask for the PIN once, then retry
      const wrong = data.error === "Wrong PIN"; PIN = "";
      const pin = await askPin(wrong ? "Wrong PIN — try again" : "");
      if (!pin) throw new Error("Cancelled — PIN needed for this change");
      return call(action, Object.assign({}, payload, { pin }));
    }
    if (!data.ok) throw new Error(data.error || "Tracker error");
    if (payload && payload.pin) { PIN = payload.pin; PIN_AT = Date.now(); }
    if (data.sheetId) setCfg(Object.assign(cfg(), { sheetId: data.sheetId, sheetUrl: data.sheetUrl }));
    return data;
  }
  return { cfg, setCfg, ready, call };
})();
