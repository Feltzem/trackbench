"use strict";

// TrackBench Power BI visual.
//
// The interface and analysis are the shared TrackBench UI (../ui), copied in by
// scripts/sync-ui.mjs. This file is the host adapter: it turns the Power BI table
// (one row per tracked point) into tracks, saves gates and settings in the report,
// applies report filters, and routes exports through Power BI's download service.

import powerbi from "powerbi-visuals-api";
import "./../style/visual.less";
import { MARKUP } from "./gen/markup";
import { TB } from "./gen/engine";
import { bootApp } from "./gen/app";

import VisualConstructorOptions = powerbi.extensibility.visual.VisualConstructorOptions;
import VisualUpdateOptions = powerbi.extensibility.visual.VisualUpdateOptions;
import IVisual = powerbi.extensibility.visual.IVisual;
import IVisualHost = powerbi.extensibility.visual.IVisualHost;
import ISelectionManager = powerbi.extensibility.ISelectionManager;
import DataView = powerbi.DataView;

type Obj = { [key: string]: any };

interface Settings {
    name: string;
    date: string;
    startTime: string;
    speedUnit: string;
    frameWidth: number;
    frameHeight: number;
    showPanel: boolean;
    showHeader: boolean;
    dark: boolean;
}

const DEFAULTS: Settings = {
    name: "", date: "", startTime: "", speedUnit: "kpx/h",
    frameWidth: 0, frameHeight: 0,
    showPanel: true, showHeader: true, dark: false
};

function pad2(n: number): string { return String(n).padStart(2, "0"); }

function toBase64(bytes: Uint8Array): string {
    let s = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any);
    }
    return btoa(s);
}

function pickFile(accept: string): Promise<File | null> {
    return new Promise(resolve => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = accept;
        input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
        input.click();
    });
}

function downscaleImage(file: Blob, maxWidth: number, quality: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            const k = Math.min(1, maxWidth / img.naturalWidth);
            const c = document.createElement("canvas");
            c.width = Math.round(img.naturalWidth * k);
            c.height = Math.round(img.naturalHeight * k);
            const g = c.getContext("2d") as CanvasRenderingContext2D;
            g.drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(url);
            resolve(c.toDataURL("image/jpeg", quality));
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That image could not be read")); };
        img.src = url;
    });
}

function parseQueryName(q: string): { table: string; column: string } | null {
    if (!q) return null;
    const i = q.indexOf(".");
    if (i <= 0) return null;
    return { table: q.slice(0, i), column: q.slice(i + 1) };
}

const LANDING = `<div class="welcome-card">
  <h1>Add DataFromSky track points</h1>
  <p>TrackBench needs one row per tracked point. Load the DFS trajectory CSV with the <b>Track Points</b> Power Query script from the TrackBench repo, then add these fields to the visual.</p>
  <div style="display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;font-size:14px">
    <b>Track ID</b><span>TrackID</span>
    <b>Time</b><span>ClockSec (seconds since midnight), or Timestamp</span>
    <b>Image X / Image Y</b><span>X and Y in pixels</span>
    <b>Mode</b><span>Mode (recommended)</span>
    <b>Speed / Score</b><span>Speed and Score (optional)</span>
  </div>
  <p>For Time, pick the column itself, not its date hierarchy.</p>
</div>`;

const WELCOME_PANEL = `<div class="sec"><h3>Set up in Power BI</h3><ol class="steps">
  <li><b>Export from DFS Viewer.</b> Analysis › Export Trajectories to CSV, all object types, whole video, image coordinates in pixels.</li>
  <li><b>Load it with Power Query.</b> Paste <i>Track Points.pq</i> into a blank query and set the DfsCsvPath parameter.</li>
  <li><b>Add the fields.</b> Track ID, Time, Image X, Image Y and Mode.</li>
  <li><b>Draw gates and regions here.</b> They are saved inside this visual in the report.</li>
  <li><b>Optional model table.</b> Copy the gates from Setup into <i>Gate Crossings.pq</i> for ordinary matrices and cards.</li>
</ol></div>
<div class="note">Report slicers on date, time or mode filter what TrackBench analyses. Use <b>Filter report</b> on a highlighted set of tracks to filter the other visuals.</div>`;

export class Visual implements IVisual {
    private host: IVisualHost;
    private root: HTMLElement;
    private selectionManager: ISelectionManager;
    private api: any = null;
    private settings: Settings = { ...DEFAULTS };
    private dataSig = "";
    private hostState: any = null;
    private appState: any = null;
    private lastSaved = "";
    private lastFrame = "";
    private dateMode = false;
    private filterTarget: { table: string; column: string } | null = null;
    private rawIds = new Map<string, any>();
    private banner: HTMLElement;
    private events: any = null;

    constructor(options: VisualConstructorOptions) {
        this.host = options.host;
        this.root = options.element;
        this.selectionManager = this.host.createSelectionManager();
        this.events = (this.host as any).eventService || null;
        this.root.classList.add("tbv");
        this.root.innerHTML = MARKUP;

        this.banner = document.createElement("div");
        this.banner.className = "toast";
        this.banner.style.bottom = "auto";
        this.banner.style.top = "10px";
        this.banner.hidden = true;
        document.body.appendChild(this.banner);

        (window as any).TBBridge = this.makeBridge();
        bootApp();
        this.api = (window as any).__tbApi;

        this.root.addEventListener("contextmenu", (e: MouseEvent) => {
            const tag = ((e.target as HTMLElement) && (e.target as HTMLElement).tagName || "").toLowerCase();
            if (tag === "input" || tag === "textarea") return;
            this.selectionManager.showContextMenu({} as any, { x: e.clientX, y: e.clientY });
            e.preventDefault();
        });
    }

    // ---------- bridge used by the shared UI ----------
    private makeBridge(): Obj {
        return {
            native: false,
            pbi: true,
            canOpenCsv: false,
            canPng: false,
            canGpkg: false,
            basename: (p: string) => String(p).split(/[\\/]/).pop(),
            landingHtml: () => LANDING,
            welcomePanelHtml: () => WELCOME_PANEL,
            openCsv: async () => null,
            openFile: async () => { throw new Error("In Power BI, load the CSV with the Track Points Power Query script."); },
            openImage: async () => {
                const f = await pickFile("image/*");
                if (!f) return null;
                try {
                    const dataUrl = await downscaleImage(f, 1600, 0.75);
                    this.lastFrame = dataUrl;
                    this.host.persistProperties({ merge: [{ objectName: "project", selector: null, properties: { frame: dataUrl } }] });
                } catch (e) { /* show the image even if it cannot be saved */ }
                return f;
            },
            openProject: async () => { const f = await pickFile(".json,application/json"); return f ? f.text() : null; },
            pickText: async (_label: string, exts: string[]) => { const f = await pickFile(exts.map(e => "." + e).join(",")); return f ? { name: f.name, text: await f.text() } : null; },
            // The orthophoto is not stored in the report; its placement is, with the project.
            openOrtho: async () => {
                const img = await pickFile("image/*");
                if (!img) return null;
                const wf = await pickFile(".jgw,.pgw,.tfw,.wld");
                return { name: img.name, blob: img, world: wf ? await wf.text() : null };
            },
            save: (filename: string, data: any) => this.save(filename, data),
            pendingFiles: async () => [],
            on: () => Promise.resolve(() => undefined),
            onDragDrop: () => Promise.resolve(() => undefined),
            setTitle: () => undefined,
            loadState: () => this.stateForLoad(),
            saveState: (state: any) => this.saveState(state),
            filterTracks: (ids: string[]) => this.filterTracks(ids),
            clearFilter: () => this.clearFilter()
        };
    }

    private stateForLoad(): any {
        const base = this.appState || this.hostState || {};
        const s = this.settings;
        const survey: Obj = { ...(base.survey || {}) };
        if (s.name) survey.name = s.name;
        if (this.dateMode) { survey.start = "00:00:00"; delete survey.date; }
        else {
            if (s.startTime) survey.start = s.startTime;
            if (s.date) survey.date = s.date;
        }
        return { ...base, survey };
    }

    private saveState(state: any): void {
        this.appState = state;
        const json = JSON.stringify(state);
        if (json === this.lastSaved) return;
        this.lastSaved = json;
        this.host.persistProperties({ merge: [{ objectName: "project", selector: null, properties: { state: json } }] });
    }

    private filterTracks(ids: string[]): void {
        if (!this.filterTarget) return;
        const values = ids.map(id => this.rawIds.has(id) ? this.rawIds.get(id) : id);
        const filter: Obj = {
            $schema: "http://powerbi.com/product/schema#basic",
            target: this.filterTarget,
            filterType: 1,
            operator: "In",
            values,
            requireSingleSelection: false
        };
        this.host.applyJsonFilter(filter as any, "general", "filter", 0 as any /* FilterAction.merge */);
    }

    private clearFilter(): void {
        this.host.applyJsonFilter(null, "general", "filter", 1 as any /* FilterAction.remove */);
    }

    private async save(filename: string, data: any): Promise<string | null> {
        const ds: any = (this.host as any).downloadService;
        if (!ds || !ds.exportVisualsContent) throw new Error("This Power BI host does not support downloads from visuals.");
        const ext = (filename.split(".").pop() || "txt").toLowerCase();
        let content: string;
        let fileType: string;
        if (ext === "xlsx") {
            const bytes = data instanceof Uint8Array ? data : new Uint8Array(await (data as Blob).arrayBuffer());
            content = toBase64(bytes);
            fileType = "base64";
        } else {
            content = typeof data === "string" ? data : await (data as Blob).text();
            // The download service accepts a fixed list of types; GeoJSON goes out as .json.
            fileType = ext === "geojson" ? "json" : ext;
            if (ext === "geojson") filename = filename.replace(/\.geojson$/i, ".json");
        }
        try {
            const ok = await ds.exportVisualsContent(content, filename, fileType, "TrackBench export");
            return ok ? filename : null;
        } catch (e) {
            throw new Error("Power BI blocked the download. Your admin may need to allow file downloads from custom visuals.");
        }
    }

    // ---------- update ----------
    public update(options: VisualUpdateOptions): void {
        if (this.events) this.events.renderingStarted(options);
        const failed = (e: any) => { if (this.events) this.events.renderingFailed(options, String(e)); };
        try {
            // Loading new rows resolves once the shared UI has finished its analysis.
            Promise.resolve(this.render(options)).then(
                () => { if (this.events) this.events.renderingFinished(options); },
                failed);
        } catch (e) {
            failed(e);
            throw e;
        }
    }

    private render(options: VisualUpdateOptions): Promise<void> | void {
        const vp = options.viewport;
        this.root.style.width = vp.width + "px";
        this.root.style.height = vp.height + "px";

        const dv: DataView | undefined = options.dataViews && options.dataViews[0];
        const objects: Obj = (dv && dv.metadata && (dv.metadata as any).objects) || {};
        this.readSettings(objects);
        this.applyLayout();

        const table: any = dv && dv.table;
        const cols: any[] = (table && table.columns) || [];
        const idx = (role: string) => cols.findIndex(c => c.roles && c.roles[role]);
        if (!table || idx("trackId") < 0 || idx("time") < 0 || idx("x") < 0 || idx("y") < 0) {
            this.dataSig = "";
            this.hideBanner();
            this.api.landing();
            return;
        }

        if ((dv.metadata as any).segment) {
            this.showBanner(`Loading track points… ${table.rows.length.toLocaleString()} rows`);
            if (this.host.fetchMoreData(true)) return;
            this.showBanner(`Power BI's 100 MB limit was reached at ${table.rows.length.toLocaleString()} points. Filter by date or time to see the rest.`, 8000);
        } else {
            this.hideBanner();
        }

        if (this.hostState === null) {
            const st = objects.project && objects.project.state;
            try { this.hostState = st ? JSON.parse(st) : {}; } catch (e) { this.hostState = {}; }
            this.lastSaved = st || "";
        }

        this.filterTarget = parseQueryName(cols[idx("trackId")].queryName);

        const sig = this.signature(table.rows, cols);
        let loading: Promise<void> | undefined;
        if (sig !== this.dataSig) {
            this.dataSig = sig;
            const built = this.buildSurvey(table, idx);
            if (!built) { this.api.landing(); return; }
            loading = this.api.load(built.S, built.survey, { keep: true });
        }

        const frame = objects.project && objects.project.frame;
        if (frame && frame !== this.lastFrame) { this.lastFrame = frame; this.api.frameUrl(frame); }

        const jf: any[] = (options as any).jsonFilters || [];
        const active = jf.find(f => f && f.values && f.target && this.filterTarget && f.target.column === this.filterTarget.column);
        this.api.reportFilter(active ? active.values.length : 0);
        this.applyTheme();
        return loading;
    }

    private signature(rows: any[], cols: any[]): string {
        const n = rows.length;
        const pick = (i: number) => (n ? JSON.stringify(rows[Math.min(n - 1, Math.max(0, i))]) : "");
        const s = this.settings;
        return [n, cols.map(c => c.queryName).join("|"), pick(0), pick(n >> 1), pick(n - 1),
            s.date, s.startTime, s.speedUnit, s.frameWidth, s.frameHeight].join("#");
    }

    private buildSurvey(table: any, idx: (r: string) => number): { S: any; survey: Obj } | null {
        const iId = idx("trackId"), iM = idx("mode"), iT = idx("time"), iX = idx("x"), iY = idx("y");
        const iV = idx("speed"), iS = idx("score");
        const rows: any[] = table.rows;
        const toMs = (v: any) => (v instanceof Date ? v.getTime() : new Date(v).getTime());

        this.dateMode = false;
        for (const r of rows) {
            const v = r[iT];
            if (v === null || v === undefined) continue;
            this.dateMode = v instanceof Date || (typeof v === "string" && isNaN(Number(v)));
            break;
        }
        let base = 0;
        let surveyDate = this.settings.date || "";
        if (this.dateMode) {
            let min = Infinity;
            for (const r of rows) { const v = r[iT]; if (v !== null && v !== undefined) { const ms = toMs(v); if (ms < min) min = ms; } }
            const d0 = new Date(min);
            base = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime();
            surveyDate = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-${pad2(d0.getDate())}`;
        }

        this.rawIds.clear();
        const groups = new Map<string, { id: string; cls: string; score: number; p: number[][] }>();
        for (const r of rows) {
            const idv = r[iId], tv = r[iT];
            if (idv === null || idv === undefined || tv === null || tv === undefined) continue;
            const t = this.dateMode ? (toMs(tv) - base) / 1000 : Number(tv);
            const x = Number(r[iX]), y = Number(r[iY]);
            if (!isFinite(t) || !isFinite(x) || !isFinite(y)) continue;
            const key = String(idv);
            let g = groups.get(key);
            if (!g) {
                g = {
                    id: key,
                    cls: TB.normClass(iM >= 0 && r[iM] !== null && r[iM] !== undefined ? String(r[iM]) : ""),
                    score: iS >= 0 && r[iS] !== null && r[iS] !== undefined ? Number(r[iS]) : 100,
                    p: []
                };
                groups.set(key, g);
                this.rawIds.set(key, idv);
            }
            g.p.push([t, x, y, iV >= 0 && r[iV] !== null && r[iV] !== undefined ? Number(r[iV]) : NaN]);
        }

        const tracks: any[] = [];
        const dts: number[] = [];
        let maxX = 0, maxY = 0;
        groups.forEach(g => {
            g.p.sort((a, b) => a[0] - b[0]);
            const p = g.p.filter((q, i, arr) => i === 0 || q[0] > arr[i - 1][0]);
            const n = p.length;
            if (n < 2) return;
            const t = new Float64Array(n), x = new Float32Array(n), y = new Float32Array(n), v = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                t[i] = p[i][0]; x[i] = p[i][1]; y[i] = p[i][2];
                if (x[i] > maxX) maxX = x[i];
                if (y[i] > maxY) maxY = y[i];
            }
            for (let i = 0; i < n; i++) {
                let s = p[i][3];
                if (!isFinite(s)) {
                    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
                    const dt = t[b] - t[a];
                    s = dt > 0 ? Math.hypot(x[b] - x[a], y[b] - y[a]) / dt * 3.6 : 0; // kpx/h
                }
                v[i] = s;
            }
            if (dts.length < 400) dts.push(t[1] - t[0]);
            tracks.push({ id: g.id, cls: g.cls, score: g.score, n, t, x, y, v });
        });
        if (!tracks.length) return null;
        dts.sort((a, b) => a - b);
        const dt = dts[dts.length >> 1] || 1 / 12;
        const big = maxX > 1920 || maxY > 1080;
        const width = this.settings.frameWidth > 0 ? this.settings.frameWidth : (big ? Math.ceil(maxX / 16) * 16 : 1920);
        const height = this.settings.frameHeight > 0 ? this.settings.frameHeight : (big ? Math.ceil(maxY / 16) * 16 : 1080);
        const speedUnit = iV >= 0 ? (this.settings.speedUnit || "kpx/h") : "kpx/h";
        const S = TB.finalise({ fileName: "powerbi", speedUnit, posUnit: "px", tracks, dt, width, height });
        const survey: Obj = {
            name: this.settings.name || "Power BI survey",
            location: "",
            date: surveyDate,
            start: this.dateMode ? "00:00:00" : (this.settings.startTime || "00:00:00"),
            fileName: "powerbi"
        };
        return { S, survey };
    }

    // ---------- settings & layout ----------
    private readSettings(objects: Obj): void {
        const sv = objects.survey || {}, d = objects.display || {};
        const str = (v: any, def: string) => (typeof v === "string" ? v.trim() : def);
        const num = (v: any, def: number) => (typeof v === "number" && isFinite(v) ? v : def);
        const bool = (v: any, def: boolean) => (typeof v === "boolean" ? v : def);
        this.settings = {
            name: str(sv.name, DEFAULTS.name),
            date: str(sv.date, DEFAULTS.date),
            startTime: str(sv.startTime, DEFAULTS.startTime),
            speedUnit: str(sv.speedUnit, DEFAULTS.speedUnit) || DEFAULTS.speedUnit,
            frameWidth: num(sv.frameWidth, DEFAULTS.frameWidth),
            frameHeight: num(sv.frameHeight, DEFAULTS.frameHeight),
            showPanel: bool(d.showPanel, DEFAULTS.showPanel),
            showHeader: bool(d.showHeader, DEFAULTS.showHeader),
            dark: bool(d.dark, DEFAULTS.dark)
        };
    }

    private applyLayout(): void {
        this.root.classList.toggle("tbv-nopanel", !this.settings.showPanel);
        this.root.classList.toggle("tbv-noheader", !this.settings.showHeader);
    }

    private applyTheme(): void {
        document.documentElement.dataset.theme = this.settings.dark ? "dark" : "light";
    }

    private showBanner(text: string, ms = 0): void {
        this.banner.textContent = text;
        this.banner.hidden = false;
        if (ms) setTimeout(() => { this.banner.hidden = true; }, ms);
    }

    private hideBanner(): void { this.banner.hidden = true; }

    // ---------- format pane ----------
    public getFormattingModel(): powerbi.visuals.FormattingModel {
        const s = this.settings;
        const slice = (obj: string, prop: string, name: string, type: string, value: any, extra: Obj = {}) => ({
            uid: `${obj}_${prop}`,
            displayName: name,
            control: { type: type as any, properties: { descriptor: { objectName: obj, propertyName: prop }, value, ...extra } }
        });
        const model: Obj = {
            cards: [
                {
                    uid: "survey_card",
                    displayName: "Survey",
                    groups: [{
                        uid: "survey_group",
                        displayName: "Survey",
                        slices: [
                            slice("survey", "name", "Survey name", "TextInput", s.name, { placeholder: "Ward St / Tainui St" }),
                            slice("survey", "date", "Survey date (YYYY-MM-DD)", "TextInput", s.date, { placeholder: "From a Timestamp field" }),
                            slice("survey", "startTime", "Time zero (HH:MM:SS)", "TextInput", s.startTime, { placeholder: "00:00:00 for ClockSec" }),
                            slice("survey", "speedUnit", "Speed unit", "TextInput", s.speedUnit, { placeholder: "kpx/h" }),
                            slice("survey", "frameWidth", "Frame width (px, 0 = auto)", "NumUpDown", s.frameWidth),
                            slice("survey", "frameHeight", "Frame height (px, 0 = auto)", "NumUpDown", s.frameHeight)
                        ]
                    }]
                },
                {
                    uid: "display_card",
                    displayName: "Layout",
                    groups: [{
                        uid: "display_group",
                        displayName: "Layout",
                        slices: [
                            slice("display", "showPanel", "Analysis panel", "ToggleSwitch", s.showPanel),
                            slice("display", "showHeader", "Header bar", "ToggleSwitch", s.showHeader),
                            slice("display", "dark", "Dark theme", "ToggleSwitch", s.dark)
                        ]
                    }]
                }
            ]
        };
        return model as powerbi.visuals.FormattingModel;
    }
}

