/* ===== TrackBench bridge: native (Tauri) or browser ===== */
// The UI calls these methods and never touches the file system directly.
// Under Tauri, Rust opens dialogs, reads and parses the CSV and writes exports.
// In a plain browser (for development), file inputs and downloads stand in.
const TBBridge = (() => {
  const T = window.__TAURI__;
  const native = !!(T && T.core && T.core.invoke);
  const basename = p => String(p).split(/[\\/]/).pop();

  // ---------- browser fallbacks ----------
  function pickFile(accept){
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
      i.onchange = () => res(i.files[0] || null); i.click();
    });
  }
  function pickFiles(accept){
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = true;
      i.onchange = () => res([...i.files]); i.click();
    });
  }
  const WORLD_EXTS = ['jgw','pgw','tfw','wld','jpgw','pngw','tifw'];
  const isWorld = n => new RegExp('\\.(' + WORLD_EXTS.join('|') + ')$', 'i').test(n);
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
      native: true, canOpenCsv: true, canPng: true, canGpkg: true,
      basename,
      /** Ask for a CSV. Resolves {survey, path} or null. */
      async openCsv(){ const path = await invoke('pick_csv'); return path ? this.openPath(path) : null; },
      /** Ask for one or several CSVs. Resolves [{name, load()}]; each load() resolves {survey, path, name}. */
      async pickCsvs(){ let paths; try { paths = await invoke('pick_csvs'); } catch(e){ const p = await invoke('pick_csv'); paths = p ? [p] : []; } return (paths||[]).map(p => ({ name: basename(p), load: () => this.openPath(p) })); },
      async openPath(path){ const buf = await invoke('load_tracks', { path }); return { survey: TB.decodeTracks(buf), path, name: basename(path) }; },
      async openImage(){ const buf = await invoke('pick_image'); return buf && buf.byteLength ? new Blob([buf]) : null; },
      async openImagePath(path){ const buf = await invoke('read_file', { path }); return new Blob([buf]); },
      async openProject(){ const f = await invoke('pick_project'); return f ? f.text : null; },
      async openProjectPath(path){ const buf = await invoke('read_file', { path }); return new TextDecoder().decode(buf); },
      /** Save via the native dialog. Resolves the saved path, or null if cancelled. */
      async save(filename, data){ const bytes = await toBytes(data); return invoke('save_file', bytes, { headers: { 'x-filename': encodeURIComponent(filename) } }); },
      async pendingFiles(){ try { return await invoke('take_pending_files'); } catch(e){ return []; } },
      /** Text file with one of exts. Resolves {name, text} or null. */
      async pickText(label, exts){ return invoke('pick_text', { label, exts }); },
      /** Orthophoto and its world file. Resolves {name, blob, world} (world may be null) or null. */
      async openOrtho(){
        const r = await invoke('pick_georef_image'); if (!r) return null;
        const buf = await invoke('read_file', { path: r.path });
        let world = r.world;
        if (!world){ const w = await this.pickText('World file for ' + r.name, WORLD_EXTS); world = w ? w.text : null; }
        return { name: r.name, blob: new Blob([buf]), world };
      },
      /** GIS layers (JSON text) → GeoPackage via the native save dialog. Resolves the saved path or null. */
      async saveGpkg(filename, json){ return invoke('save_gpkg', new TextEncoder().encode(json), { headers: { 'x-filename': encodeURIComponent(filename) } }); },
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
    native: false, canOpenCsv: true, canPng: true, canGpkg: false,
    basename,
    async openCsv(){ const f = await pickFile('.csv,.txt,.tlgx'); return f ? this.openFile(f) : null; },
    async pickCsvs(){ const files = await pickFiles('.csv,.txt,.tlgx'); return files.map(f => ({ name: f.name, load: () => this.openFile(f) })); },
    async openFile(f){
      if (/\.tlgx$/i.test(f.name)) throw new Error('A .tlgx file is encrypted by DataFromSky. In DFS Viewer use Analysis › Export Trajectories to CSV, then open that CSV here.');
      return { survey: TB.parseDFS(await f.text(), f.name), path: null, name: f.name };
    },
    async openImage(){ return pickFile('image/*'); },
    async openProject(){ const f = await pickFile('.json,application/json'); return f ? f.text() : null; },
    async save(filename, data){ download(filename, data instanceof Blob ? data : new Blob([await toBytes(data)])); return filename; },
    async pendingFiles(){ return []; },
    async pickText(label, exts){ const f = await pickFile(exts.map(e => '.' + e).join(',')); return f ? { name: f.name, text: await f.text() } : null; },
    // Choose the image and its world file together; asks again for the world file if it was left out.
    async openOrtho(){
      const files = await pickFiles(['image/*', ...WORLD_EXTS.map(e => '.' + e)].join(','));
      const img = files.find(f => !isWorld(f.name)); if (!img) return null;
      let wf = files.find(f => isWorld(f.name));
      if (!wf) wf = await pickFile(WORLD_EXTS.map(e => '.' + e).join(','));
      return { name: img.name, blob: img, world: wf ? await wf.text() : null };
    },
    on(){ return Promise.resolve(() => {}); },
    onDragDrop(){ return Promise.resolve(() => {}); },
    setTitle(t){ document.title = t; }
  };
})();
