/* ===== TrackBench bridge: native (Tauri) or browser ===== */
// The UI calls these methods and never touches the file system directly.
// Under Tauri, Rust opens dialogs, reads and parses the CSV and writes exports.
// In a plain browser (for development), file inputs and downloads stand in.
const TBBridge = (() => {
  const T = window.__TAURI__;
  const native = !!(T && T.core && T.core.invoke);
  const basename = p => String(p).split(/[\\/]/).pop();

  function decodeTracks(buf){
    const dv = new DataView(buf);
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'TBK1') throw new Error('Unexpected track data from the parser');
    const hl = dv.getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
    let off = Math.ceil((8 + hl) / 8) * 8; const NP = head.np;
    const Tt = new Float64Array(buf, off, NP); off += NP * 8;
    const X = new Float32Array(buf, off, NP); off += NP * 4;
    const Y = new Float32Array(buf, off, NP); off += NP * 4;
    const V = new Float32Array(buf, off, NP);
    let p = 0;
    const tracks = head.tracks.map(([id, cls, score, n]) => {
      const tr = { id: String(id), cls, score: score == null ? 100 : score, n,
        t: Tt.subarray(p, p + n), x: X.subarray(p, p + n), y: Y.subarray(p, p + n), v: V.subarray(p, p + n), dfsEntry: '', dfsExit: '' };
      p += n; return tr;
    });
    return TB.finalise({ fileName: head.fileName, speedUnit: head.speedUnit, posUnit: head.posUnit, dt: head.dt, width: head.width, height: head.height, tracks });
  }

  // ---------- browser fallbacks ----------
  function pickFile(accept){
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
      i.onchange = () => res(i.files[0] || null); i.click();
    });
  }
  function download(name, blob){
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function toBytes(data){
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
    return new TextEncoder().encode(String(data));
  }

  if (native){
    const invoke = T.core.invoke;
    return {
      native: true, canOpenCsv: true, canPng: true,
      basename,
      /** Ask for a CSV. Resolves {survey, path} or null. */
      async openCsv(){ const path = await invoke('pick_csv'); return path ? this.openPath(path) : null; },
      async openPath(path){ const buf = await invoke('load_tracks', { path }); return { survey: decodeTracks(buf), path, name: basename(path) }; },
      async openImage(){ const buf = await invoke('pick_image'); return buf && buf.byteLength ? new Blob([buf]) : null; },
      async openImagePath(path){ const buf = await invoke('read_file', { path }); return new Blob([buf]); },
      async openProject(){ const f = await invoke('pick_project'); return f ? f.text : null; },
      async openProjectPath(path){ const buf = await invoke('read_file', { path }); return new TextDecoder().decode(buf); },
      /** Save via the native dialog. Resolves the saved path, or null if cancelled. */
      async save(filename, data){ const bytes = await toBytes(data); return invoke('save_file', bytes, { headers: { 'x-filename': encodeURIComponent(filename) } }); },
      async pendingFiles(){ try { return await invoke('take_pending_files'); } catch(e){ return []; } },
      on(event, fn){ return T.event.listen(event, e => fn(e.payload)); },
      onDragDrop(fn){
        const wv = T.webview && T.webview.getCurrentWebview ? T.webview.getCurrentWebview() : null;
        if (wv && wv.onDragDropEvent) return wv.onDragDropEvent(e => fn(e.payload));
        return T.event.listen('tauri://drag-drop', e => fn({ type: 'drop', paths: e.payload.paths }));
      },
      setTitle(title){ try { const w = T.window.getCurrentWindow(); w.setTitle(title); } catch(e){} }
    };
  }
  return {
    native: false, canOpenCsv: true, canPng: true,
    basename,
    async openCsv(){ const f = await pickFile('.csv,.txt,.tlgx'); return f ? this.openFile(f) : null; },
    async openFile(f){
      if (/\.tlgx$/i.test(f.name)) throw new Error('A .tlgx file is encrypted by DataFromSky. In DFS Viewer use Analysis › Export Trajectories to CSV, then open that CSV here.');
      return { survey: TB.parseDFS(await f.text(), f.name), path: null, name: f.name };
    },
    async openImage(){ return pickFile('image/*'); },
    async openProject(){ const f = await pickFile('.json,application/json'); return f ? f.text() : null; },
    async save(filename, data){ download(filename, data instanceof Blob ? data : new Blob([await toBytes(data)])); return filename; },
    async pendingFiles(){ return []; },
    on(){ return Promise.resolve(() => {}); },
    onDragDrop(){ return Promise.resolve(() => {}); },
    setTitle(t){ document.title = t; }
  };
})();
