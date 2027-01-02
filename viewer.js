/* Bill viewer: opens bill PDFs / photos inside the website through your own Apps Script (needs only the tracker key —
   no Google sign-in, no Drive permission, files stay private in your Drive). */
window.BillView = (function () {
  const CACHE = new Map();           // file id → {name, mime, blob}
  let PDFJS = null, cur = null, zoom = 1, pdfDoc = null, token = 0;
  const fid = u => (String(u || "").match(/\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})/) || []).slice(1).find(Boolean) || "";
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const au = u => u + (u.includes("?") ? "&" : "?") + "authuser=rvcelish@gmail.com";
  const loadPdfJs = () => PDFJS || (PDFJS = new Promise((ok, no) => {
    if (window.pdfjsLib) { pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js"; return ok(); }
    const s = document.createElement("script"); s.src = "lib/pdf.min.js";
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js"; ok(); }; s.onerror = () => { PDFJS = null; no(new Error("Couldn't load the PDF viewer")); };
    document.head.appendChild(s);
  }));

  function css() {
    if (document.getElementById("bv-css")) return;
    const s = document.createElement("style"); s.id = "bv-css";
    s.textContent = `.bv{position:fixed;inset:0;z-index:95;background:rgba(12,20,32,.6);display:flex;align-items:center;justify-content:center;padding:16px}
.bv-box{background:#fff;border-radius:14px;width:min(980px,100%);height:min(94vh,1300px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.bv-head{display:flex;align-items:center;gap:6px;padding:9px 10px;border-bottom:1px solid #e3e7ec;flex-wrap:wrap}
.bv-head b{flex:1;min-width:120px;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bv-head button,.bv-head a{border:1px solid #d3d8de;background:#fff;color:#0f1720;border-radius:8px;padding:6px 10px;font:inherit;font-size:13px;cursor:pointer;text-decoration:none;white-space:nowrap}
.bv-head .bv-x{border:0;font-size:18px;padding:4px 8px}.bv-head .bv-pri{background:#1a73e8;color:#fff;border-color:#1a73e8}
.bv-body{flex:1;overflow:auto;background:#eef1f4;padding:12px;display:flex;flex-direction:column;align-items:center;gap:12px;-webkit-overflow-scrolling:touch}
.bv-body canvas,.bv-body img{background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.15);max-width:none;display:block}
.bv-body img{max-width:100%}.bv-msg{margin:auto;color:#5f6b7a;font-size:14px;text-align:center;line-height:1.5;padding:20px}
.bv-spin{width:34px;height:34px;border:3px solid #d3d8de;border-top-color:#1a73e8;border-radius:50%;animation:bvs .8s linear infinite;margin:0 auto 10px}@keyframes bvs{to{transform:rotate(360deg)}}
.bv-pg{font-size:12.5px;color:#5f6b7a}
@media(max-width:640px){.bv{padding:0}.bv-box{height:100%;border-radius:0}.bv-head .bv-hide{display:none}}
@media print{.bv{display:none!important}}`;
    document.head.appendChild(s);
  }

  function shell(name, url) {
    css(); close();
    const w = document.createElement("div"); w.className = "bv";
    w.innerHTML = `<div class="bv-box" role="dialog" aria-label="Bill preview"><div class="bv-head"><b title="${esc(name)}">${esc(name || "Bill")}</b><span class="bv-pg"></span>
<button type="button" class="bv-z bv-hide" data-z="-1" title="Zoom out">−</button><button type="button" class="bv-z bv-hide" data-z="1" title="Zoom in">+</button>
<button type="button" class="bv-share" hidden>Share</button><button type="button" class="bv-dl bv-pri" disabled>⬇ Download</button>
<a class="bv-drive bv-hide" data-drive href="${esc(au(url))}" target="_blank" rel="noopener">Drive ↗</a><button type="button" class="bv-x" aria-label="Close">✕</button></div>
<div class="bv-body"><div class="bv-msg"><div class="bv-spin"></div>Opening bill…</div></div></div>`;
    document.body.appendChild(w); document.body.style.overflow = "hidden";
    w.addEventListener("click", e => { if (e.target === w || e.target.closest(".bv-x")) close(); const z = e.target.closest(".bv-z"); if (z) { zoom = Math.min(3, Math.max(0.5, zoom + (+z.dataset.z) * 0.25)); if (pdfDoc) renderPdf(); } });
    cur = w; return w;
  }
  function close() {
    if (!cur) return; cur.remove(); cur = null; pdfDoc = null; token++; document.body.style.overflow = "";
    if (history.state && history.state.bv) history.back();
  }
  document.addEventListener("keydown", e => { if (e.key === "Escape" && cur) close(); });
  window.addEventListener("popstate", () => { if (cur) { cur.remove(); cur = null; pdfDoc = null; token++; document.body.style.overflow = ""; } });

  async function getFile(id, url) {
    if (CACHE.has(id)) return CACHE.get(id);
    const d = await Tracker.call("getFile", { url: url || id });
    const bin = atob(d.b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    const f = { name: d.name, mime: d.mime || "application/pdf", bytes: a, blob: new Blob([a], { type: d.mime || "application/pdf" }) };
    CACHE.set(id, f); if (CACHE.size > 25) CACHE.delete(CACHE.keys().next().value);
    return f;
  }

  async function renderPdf() {
    const my = ++token, body = cur.querySelector(".bv-body");
    const avail = Math.max(260, body.clientWidth - 24 - (body.scrollHeight > body.clientHeight ? 0 : 18)), dpr = Math.min(2.5, window.devicePixelRatio || 1);
    body.innerHTML = "";
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const page = await pdfDoc.getPage(i); if (my !== token) return;
      const v1 = page.getViewport({ scale: 1 }), scale = avail / v1.width * zoom, vp = page.getViewport({ scale: scale * dpr });
      const c = document.createElement("canvas"); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.style.width = Math.floor(vp.width / dpr) + "px"; c.style.height = Math.floor(vp.height / dpr) + "px"; body.appendChild(c);
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; if (my !== token) return;
    }
  }

  async function open(url, name) {
    const id = fid(url);
    if (!id || !window.Tracker || !Tracker.ready()) { window.open(url, "_blank", "noopener"); return; }
    const w = shell(name, url), body = w.querySelector(".bv-body");
    try { history.pushState({ bv: 1 }, ""); } catch (e) {}
    zoom = 1;
    try {
      const f = await getFile(id, url); if (cur !== w) return;
      const fname = (name || f.name || "bill").replace(/[\\/:*?"<>|]+/g, "-").trim() + (/\.[a-z0-9]{2,5}$/i.test(name || "") ? "" : (f.name.match(/\.[a-z0-9]{2,5}$/i) || [".pdf"])[0]);
      const dl = w.querySelector(".bv-dl"); dl.disabled = false;
      dl.onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(f.blob); a.download = fname; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); };
      try { const file = new File([f.blob], fname, { type: f.mime });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { const sb = w.querySelector(".bv-share"); sb.hidden = false; sb.onclick = () => navigator.share({ files: [file], title: fname }).catch(() => {}); } } catch (e) {}
      if (/pdf/.test(f.mime)) {
        await loadPdfJs(); if (cur !== w) return;
        pdfDoc = await pdfjsLib.getDocument({ data: f.bytes.slice(0) }).promise; if (cur !== w) return;
        w.querySelector(".bv-pg").textContent = pdfDoc.numPages > 1 ? pdfDoc.numPages + " pages" : "";
        await renderPdf();
      } else if (/^image\//.test(f.mime)) {
        w.querySelectorAll(".bv-z").forEach(b => b.hidden = true);
        body.innerHTML = ""; const img = new Image(); img.alt = name || "Bill"; img.src = URL.createObjectURL(f.blob); body.appendChild(img);
      } else {
        body.innerHTML = `<div class="bv-msg">This file type can't be shown here.<br>Tap <b>Download</b> to open it.</div>`;
      }
    } catch (e) {
      if (cur !== w) return;
      body.innerHTML = `<div class="bv-msg">Couldn't open this bill: ${esc(e.message)}<br><br><a href="${esc(au(url))}" data-drive target="_blank" rel="noopener">Open in Google Drive instead</a></div>`;
    }
  }

  /* any Drive file link on the site opens here instead of asking for Drive access */
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a[href*='drive.google.com/file/d/'], a[href*='drive.google.com/open?id=']");
    if (!a || a.hasAttribute("data-drive") || e.ctrlKey || e.metaKey || e.shiftKey || !window.Tracker || !Tracker.ready()) return;
    e.preventDefault(); open(a.href, a.dataset.name || a.title || "Bill");
  }, true);

  return { open, close, fid };
})();
