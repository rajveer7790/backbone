/* Connection to the Google Sheet tracker (via the Apps Script web app). Settings live only in this browser. */
window.Tracker = (function () {
  const K = "ti-tracker";
  const cfg = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } };
  const setCfg = c => { try { localStorage.setItem(K, JSON.stringify(c)); } catch (e) {} };
  const ready = () => { const c = cfg(); return !!(c.url && c.key); };
  async function call(action, payload) {
    const c = cfg();
    if (!c.url || !c.key) throw new Error("Tracker not set up — open the Tracker tab → Settings");
    let res;
    try {
      // text/plain keeps it a "simple" request, so the browser doesn't block it (no CORS preflight)
      res = await fetch(c.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(Object.assign({ action, key: c.key }, payload || {})) });
    } catch (e) { throw new Error("Can't reach the Google Sheet right now — check your internet, then tap Refresh"); }
    let data;
    try { data = await res.json(); } catch (e) { throw new Error("Unexpected reply — is the web app deployed with access “Anyone”?"); }
    if (!data.ok) throw new Error(data.error || "Tracker error");
    if (data.sheetId) setCfg(Object.assign(cfg(), { sheetId: data.sheetId, sheetUrl: data.sheetUrl }));
    return data;
  }
  return { cfg, setCfg, ready, call };
})();
