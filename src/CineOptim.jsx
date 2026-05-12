/**
 * CinéOptim — Méthode du But à Atteindre sur dataset de films
 * Fichier JSX unique · Web Worker inline · Recharts · Tailwind
 *
 * Pour utiliser avec un vrai JSON de 90k films :
 *   import MOVIES from './movies.json';
 *   Remplacer MOVIES_SAMPLE par MOVIES en bas du fichier.
 */

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  Cell, ReferenceLine, CartesianGrid,
} from "recharts";

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 1 — DONNÉES DE DÉMONSTRATION
   Remplacer par : import MOVIES from './movies.json';
───────────────────────────────────────────────────────────────────────────── */
const GENRES_POOL = [
  "Action,Adventure","Comedy","Drama","Horror,Thriller","Romance,Drama",
  "Animation,Family","Documentary","Crime,Drama","Sci-Fi,Action",
  "Biography,Drama","Mystery,Thriller","Comedy,Romance","Western",
  "Music,Drama","Sport,Drama","War,Drama","Fantasy,Adventure",
  "Horror","Thriller","Action,Sci-Fi,Adventure","Drama,History",
];
const REGIONS_POOL = ["US","FR","ES","DE","IT","GB","JP","KR","IN","BR","MX","CA","AU","CN","RU","SE","PL","AR","TR","NL"];
const LANGS_POOL   = ["en","fr","es","de","it","ja","ko","hi","pt","zh","ru","ar","sv","pl","tr","nl"];
const TITLE_PARTS  = [
  "The","Last","Dark","Silent","Broken","Lost","Blue","Iron","Wild",
  "Cold","Red","Black","White","Golden","Silver","Hidden","Hollow",
  "Burning","Fallen","Rising","Shadow","Ghost","Storm","Glass","Stone",
];
const TITLE_NOUNS  = [
  "Signal","Meridian","Coast","Protocol","House","Road","Gate","Hour",
  "Dream","River","Light","Night","Fire","Rain","Sun","Moon","Star",
  "Tower","Bridge","Valley","Forest","Desert","Ocean","Mountain","City",
  "Letter","Mirror","Window","Door","Key","Clock","Map","Voice",
];

function makeSampleMovies(n = 2000) {
  const movies = [];
  for (let i = 0; i < n; i++) {
    const rng = (a, b) => a + Math.random() * (b - a);
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const year = Math.floor(rng(1950, 2024));
    movies.push({
      TitleId:       `tt${String(1000000 + i).padStart(7, "0")}`,
      title:         `${pick(TITLE_PARTS)} ${pick(TITLE_NOUNS)}${Math.random() > .7 ? " " + year : ""}`,
      region:        pick(REGIONS_POOL),
      language:      pick(LANGS_POOL),
      types:         pick(GENRES_POOL),
      durée:         String(Math.floor(rng(65, 210))),
      titre_original:"",
      noteIMDb:      Math.round(rng(2.5, 9.5) * 10) / 10,
      year,
    });
  }
  return movies;
}
const MOVIES_SAMPLE = makeSampleMovies(2000);
// ← Remplacer MOVIES_SAMPLE par votre import JSON

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 2 — CODE DU WEB WORKER (stringifié, monté en Blob)
───────────────────────────────────────────────────────────────────────────── */
const WORKER_SRC = /* js */`
self.onmessage = function(e) {
  const { movies, criteria } = e.data;
  const active = criteria.filter(c => c.active);
  if (!active.length) {
    self.postMessage({ type:"done", results:[], histogram:[], perfectCount:0, total:0 });
    return;
  }

  const scored = [];
  const CHUNK  = 500;

  for (let i = 0; i < movies.length; i++) {
    const m   = movies[i];
    let   lam = -Infinity;
    const bk  = {};

    for (const c of active) {
      let fi = 0, bi = 0;
      if      (c.id==="note")   { fi = parseFloat(m.noteIMDb)||0;      bi = c.target; }
      else if (c.id==="duree")  { fi = parseInt(m.durée)||90;           bi = c.target; }
      else if (c.id==="year")   { fi = parseInt(m.year)||2000;          bi = c.target; }
      else if (c.id==="genre") {
        const mg = (m.types||"").toLowerCase().split(",").map(s=>s.trim());
        const tg = c.target.toLowerCase().split(",").map(s=>s.trim()).filter(Boolean);
        fi = tg.length ? tg.filter(g=>mg.some(mg2=>mg2.includes(g)||g.includes(mg2))).length/tg.length : 0;
        bi = 1;
      }
      else if (c.id==="langue") { fi = m.language===c.target?1:0; bi=1; }
      else if (c.id==="region") { fi = m.region===c.target?1:0;   bi=1; }

      /* Normalisation de la déviation selon l'opérateur */
      let dev;
      if (c.op===">=") dev = (bi - fi) / (c.range||1);
      else             dev = (fi - bi) / (c.range||1);

      const wdev = dev * (c.weight / 3);
      bk[c.id] = { fi, bi, dev, wdev, op: c.op, label: c.label, unit: c.unit||"" };
      if (wdev > lam) lam = wdev;
    }

    scored.push({ ...m, _lambda: lam, _bk: bk });

    if (i % CHUNK === 0) {
      const pf = scored.filter(s=>s._lambda<=0).length;
      self.postMessage({ type:"progress", pct: i/movies.length, perfectCount: pf });
    }
  }

  scored.sort((a,b) => a._lambda - b._lambda);

  /* Histogramme — 40 buckets entre min et max */
  const lambdas = scored.map(s=>s._lambda);
  const lmin = lambdas[0], lmax = lambdas[lambdas.length-1];
  const bw   = (lmax-lmin)/40 || 0.05;
  const hist = {};
  for (const v of lambdas) {
    const k = Math.round((v-lmin)/bw)*bw + lmin;
    const kk= Math.round(k*1000)/1000;
    hist[kk] = (hist[kk]||0)+1;
  }
  const histogram = Object.entries(hist)
    .sort((a,b)=>parseFloat(a)-parseFloat(b))
    .map(([k,count])=>({ lambda: parseFloat(k), count }));

  const top = scored.slice(0,15).map(s=>({
    TitleId:s.TitleId, title:s.title, region:s.region, language:s.language,
    types:s.types, durée:s.durée, noteIMDb:s.noteIMDb, year:s.year,
    lambda:s._lambda, breakdown:s._bk,
  }));

  self.postMessage({
    type:"done",
    results: top,
    histogram,
    perfectCount: scored.filter(s=>s._lambda<=0).length,
    total: scored.length,
  });
};
`;

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 3 — CONSTANTES UI
───────────────────────────────────────────────────────────────────────────── */
const ALL_GENRES  = ["Action","Adventure","Animation","Biography","Comedy","Crime",
                     "Documentary","Drama","Family","Fantasy","History","Horror",
                     "Music","Mystery","Romance","Sci-Fi","Sport","Thriller","War","Western"];
const ALL_LANGS   = LANGS_POOL;
const ALL_REGIONS = REGIONS_POOL;

const CRITERIA_INIT = [
  { id:"note",   label:"Note IMDb", icon:"★", active:false, op:">=", target:7.0,  weight:3, min:1,    max:10,   step:0.1, unit:"/10",  range:9   },
  { id:"duree",  label:"Durée",     icon:"◷", active:false, op:"<=", target:120,  weight:2, min:60,   max:240,  step:5,   unit:" min", range:180  },
  { id:"year",   label:"Année",     icon:"◈", active:false, op:">=", target:2000, weight:2, min:1950, max:2024, step:1,   unit:"",     range:74   },
  { id:"genre",  label:"Genre",     icon:"◉", active:false, op:"=",  target:"Drama", weight:3, kind:"genre" },
  { id:"langue", label:"Langue",    icon:"◎", active:false, op:"=",  target:"en", weight:2, kind:"lang"  },
  { id:"region", label:"Région",    icon:"◐", active:false, op:"=",  target:"US", weight:2, kind:"region"},
];

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 4 — STYLES GLOBAUX (injectés une seule fois)
───────────────────────────────────────────────────────────────────────────── */
const GLOBAL_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:ital,wght@0,400;0,500;1,400&family=Lora:wght@400;600&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --ink:      #0e0b07;
    --paper:    #13100a;
    --warm:     #1c1710;
    --amber:    #e8a245;
    --amber-lt: #f5c97a;
    --amber-dk: #9e6a1f;
    --cream:    #f0e4c8;
    --muted:    #7a6a4f;
    --dim:      #3d3020;
    --red:      #c0392b;
    --green:    #27ae60;
    --scan-h:   2px;
  }

  body { background: var(--paper); color: var(--cream); font-family: 'Lora', serif; }

  /* Grain cinématographique */
  body::before {
    content:""; position:fixed; inset:0; pointer-events:none; z-index:9999;
    background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E");
    opacity:0.35; mix-blend-mode: overlay;
  }

  /* Ligne de scan */
  @keyframes scan {
    from { transform: translateY(-100vh); }
    to   { transform: translateY(100vh);  }
  }
  body::after {
    content:""; position:fixed; left:0; width:100%; height:var(--scan-h);
    background: linear-gradient(transparent, rgba(232,162,69,.06), transparent);
    animation: scan 8s linear infinite; pointer-events:none; z-index:9998;
  }

  /* Scrollbar */
  ::-webkit-scrollbar { width:4px; }
  ::-webkit-scrollbar-track { background: var(--ink); }
  ::-webkit-scrollbar-thumb { background: var(--amber-dk); border-radius:2px; }

  /* Range inputs */
  input[type=range] {
    -webkit-appearance:none; height:3px; border-radius:2px;
    background: var(--dim); outline:none; cursor:pointer;
  }
  input[type=range]::-webkit-slider-thumb {
    -webkit-appearance:none; width:14px; height:14px; border-radius:50%;
    background: var(--amber); cursor:pointer;
    box-shadow: 0 0 10px rgba(232,162,69,.5);
  }

  /* Checkbox */
  input[type=checkbox] {
    -webkit-appearance:none; width:16px; height:16px; border-radius:3px;
    border:1.5px solid var(--dim); background:transparent; cursor:pointer;
    position:relative; flex-shrink:0; transition:.15s;
  }
  input[type=checkbox]:checked {
    background: var(--amber); border-color: var(--amber);
  }
  input[type=checkbox]:checked::after {
    content:"✓"; position:absolute; top:-1px; left:2px;
    font-size:11px; color:var(--ink); font-weight:900;
  }

  /* Select */
  select {
    background:var(--warm); color:var(--cream); border:1px solid var(--dim);
    border-radius:6px; padding:6px 10px; font-size:13px;
    font-family:'DM Mono',monospace; cursor:pointer; outline:none;
  }
  select:focus { border-color:var(--amber); }

  /* Button reset */
  button { cursor:pointer; font-family:inherit; }

  /* Animations */
  @keyframes fadeUp {
    from { opacity:0; transform:translateY(14px); }
    to   { opacity:1; transform:translateY(0);    }
  }
  @keyframes pulse {
    0%,100% { opacity:1; }
    50%      { opacity:.4; }
  }
  @keyframes ticker {
    from { opacity:0; transform:scale(.85); }
    to   { opacity:1; transform:scale(1);   }
  }
  @keyframes progressFill {
    from { width:0%; }
  }
  @keyframes shimmer {
    0%   { background-position:-400px 0; }
    100% { background-position: 400px 0; }
  }

  .fade-up   { animation: fadeUp .5s ease both; }
  .fade-up-2 { animation: fadeUp .5s ease .1s both; }
  .fade-up-3 { animation: fadeUp .5s ease .2s both; }

  /* Winner glow */
  @keyframes winnerPulse {
    0%,100% { box-shadow: 0 0 0 1px var(--amber-dk), 0 0 20px rgba(232,162,69,.1); }
    50%      { box-shadow: 0 0 0 1px var(--amber),    0 0 40px rgba(232,162,69,.25); }
  }
  .winner-glow { animation: winnerPulse 3s ease infinite; }
`;

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 5 — SOUS-COMPOSANTS
───────────────────────────────────────────────────────────────────────────── */

/* ── Badge λ ── */
function LambdaBadge({ value, size = "md" }) {
  const perfect = value <= 0;
  const good    = value <= 0.15;
  const ok      = value <= 0.4;
  const color   = perfect ? "#27ae60" : good ? "#52c77d" : ok ? "#e8a245" : "#c0392b";
  const fs      = size === "lg" ? 28 : size === "sm" ? 13 : 18;
  return (
    <span style={{
      fontFamily: "'DM Mono', monospace",
      fontSize: fs, fontWeight: 500,
      color,
      textShadow: `0 0 12px ${color}60`,
      whiteSpace: "nowrap",
    }}>
      λ = {value.toFixed(4)}
    </span>
  );
}

/* ── Barre de déviation par critère ── */
function BreakdownRow({ cid, bd }) {
  if (!bd) return null;
  const perfect = bd.wdev <= 0;
  const pct     = Math.min(Math.abs(bd.dev) * 100, 100);
  const color   = perfect ? "#27ae60" : "#c0392b";
  return (
    <div style={{ display:"flex", alignItems:"center", gap:10, fontSize:12 }}>
      <span style={{ color:"#7a6a4f", width:62, flexShrink:0, fontFamily:"'DM Mono',monospace", fontSize:11 }}>
        {bd.label}
      </span>
      <div style={{ flex:1, height:4, background:"rgba(255,255,255,.06)", borderRadius:2, overflow:"hidden" }}>
        <div style={{
          height:"100%", borderRadius:2,
          width: perfect ? "100%" : `${100 - pct}%`,
          background: color,
          transition: "width .6s ease",
        }}/>
      </div>
      <span style={{ fontFamily:"'DM Mono',monospace", fontSize:11, color, minWidth:72, textAlign:"right" }}>
        {perfect
          ? `✓ ${typeof bd.fi === "number" ? bd.fi.toFixed(2) : bd.fi}${bd.unit}`
          : `Δ ${bd.dev > 0 ? "+" : ""}${bd.dev.toFixed(3)}`}
      </span>
    </div>
  );
}

/* ── Carte film ── */
function FilmCard({ film, rank, criteria, compareMode, isSelected, onSelect, expanded = false }) {
  const [open, setOpen] = useState(expanded);
  const perfect  = film.lambda <= 0;
  const isWinner = rank === 0;
  const activeCrit = criteria.filter(c => c.active);

  /* Critère le plus pénalisant */
  const worstCrit = useMemo(() => {
    if (perfect || !film.breakdown) return null;
    let worst = null, wMax = -Infinity;
    for (const [k, bd] of Object.entries(film.breakdown)) {
      if (bd.wdev > wMax) { wMax = bd.wdev; worst = { k, bd }; }
    }
    return worst;
  }, [film, perfect]);

  return (
    <div
      className={isWinner ? "winner-glow" : ""}
      onClick={() => compareMode && onSelect && onSelect(film)}
      style={{
        background: isWinner
          ? "linear-gradient(135deg, #1e1708 0%, #160f05 100%)"
          : "rgba(255,255,255,.02)",
        border: `1px solid ${isSelected ? "#e8a245" : isWinner ? "#5a3d0d" : "rgba(255,255,255,.05)"}`,
        borderRadius: 12,
        padding: "18px 22px",
        cursor: compareMode ? "pointer" : "default",
        transition: "border-color .2s, box-shadow .2s",
        position: "relative",
        ...(compareMode && !isSelected && { ":hover": { borderColor:"#e8a245" } }),
      }}
    >
      {/* Étiquette de rang */}
      {isWinner && (
        <div style={{
          position:"absolute", top:-11, left:18,
          background: perfect
            ? "linear-gradient(90deg,#1a6b3a,#27ae60)"
            : "linear-gradient(90deg,#7a4f0d,#e8a245)",
          padding:"2px 14px", borderRadius:20,
          fontSize:10, fontWeight:700, letterSpacing:2,
          color: perfect ? "#d4f5e2" : "#0e0b07",
          fontFamily:"'DM Mono',monospace",
          textTransform:"uppercase",
        }}>
          {perfect ? "✦ FILM PARFAIT" : "✦ MEILLEURE SOLUTION"}
        </div>
      )}
      {!isWinner && (
        <div style={{
          position:"absolute", top:-9, left:18,
          background:"#1c1710", border:"1px solid #3d3020",
          padding:"1px 10px", borderRadius:20,
          fontSize:10, color:"#7a6a4f", fontFamily:"'DM Mono',monospace",
        }}>
          #{rank + 1}
        </div>
      )}

      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginTop: isWinner ? 8 : 4 }}>
        {/* Infos film */}
        <div style={{ flex:1, minWidth:0, marginRight:16 }}>
          <div style={{
            fontFamily:"'Bebas Neue',sans-serif",
            fontSize: isWinner ? 22 : 17,
            letterSpacing:1.5,
            color: isWinner ? "#f5c97a" : "#f0e4c8",
            lineHeight:1.1, marginBottom:6,
            overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
          }}>
            {film.title}
          </div>
          <div style={{ display:"flex", gap:14, flexWrap:"wrap", fontSize:12, color:"#7a6a4f", fontFamily:"'DM Mono',monospace" }}>
            <span>★ {film.noteIMDb}</span>
            <span>◷ {film.durée}min</span>
            {film.year && <span>◈ {film.year}</span>}
            <span>◎ {film.language}</span>
            <span>◐ {film.region}</span>
          </div>
          <div style={{ marginTop:6, display:"flex", gap:6, flexWrap:"wrap" }}>
            {(film.types||"").split(",").slice(0,3).map(g => (
              <span key={g} style={{
                fontSize:10, padding:"2px 8px", borderRadius:20,
                background:"rgba(232,162,69,.08)", border:"1px solid rgba(232,162,69,.15)",
                color:"#9e6a1f", fontFamily:"'DM Mono',monospace", letterSpacing:.5,
              }}>{g.trim()}</span>
            ))}
          </div>
        </div>

        {/* λ + bouton détail */}
        <div style={{ textAlign:"right", flexShrink:0 }}>
          <LambdaBadge value={film.lambda} size={isWinner ? "lg" : "md"} />
          <div style={{ fontSize:10, color:"#7a6a4f", marginTop:3 }}>
            {perfect ? "tous buts atteints" : worstCrit ? `freiné par ${worstCrit.bd.label}` : "écart relatif"}
          </div>
          {activeCrit.length > 0 && (
            <button
              onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
              style={{
                marginTop:8, padding:"3px 10px",
                background:"transparent", border:"1px solid #3d3020",
                borderRadius:6, fontSize:11, color:"#7a6a4f",
                fontFamily:"'DM Mono',monospace", transition:".15s",
              }}
            >
              {open ? "▲ masquer" : "▼ détail λ"}
            </button>
          )}
        </div>
      </div>

      {/* Breakdown détaillé */}
      {open && film.breakdown && (
        <div style={{
          marginTop:16, paddingTop:14,
          borderTop:"1px solid rgba(255,255,255,.05)",
          display:"flex", flexDirection:"column", gap:8,
        }}>
          <div style={{ fontSize:11, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginBottom:4, letterSpacing:1 }}>
            DÉCOMPOSITION DU λ PAR CRITÈRE
          </div>
          {activeCrit.map(c => (
            <BreakdownRow key={c.id} cid={c.id} bd={film.breakdown[c.id]} />
          ))}
          {!perfect && worstCrit && (
            <div style={{
              marginTop:8, padding:"8px 12px",
              background:"rgba(192,57,43,.08)", border:"1px solid rgba(192,57,43,.2)",
              borderRadius:6, fontSize:12, color:"#c97060",
            }}>
              ⚠ Contrainte active : <strong>{worstCrit.bd.label}</strong> — déviation de{" "}
              <code style={{ fontFamily:"'DM Mono',monospace" }}>+{worstCrit.bd.dev.toFixed(3)}</code>
              {" "}par rapport au but{" "}
              <code style={{ fontFamily:"'DM Mono',monospace" }}>
                {worstCrit.bd.op} {worstCrit.bd.bi}{worstCrit.bd.unit}
              </code>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Tooltip personnalisé Recharts ── */
function CustomTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div style={{
      background:"#1c1710", border:"1px solid #3d3020",
      borderRadius:8, padding:"8px 14px",
      fontFamily:"'DM Mono',monospace", fontSize:12, color:"#f0e4c8",
    }}>
      <div>λ = <strong>{d.lambda.toFixed(3)}</strong></div>
      <div style={{ color:"#7a6a4f" }}>{d.count} films</div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 6 — ÉCRAN 1 : SETUP
───────────────────────────────────────────────────────────────────────────── */
function ScreenSetup({ criteria, setCriteria, onLaunch, history, relaxed }) {
  const active = criteria.filter(c => c.active);
  const update = (id, patch) =>
    setCriteria(prev => prev.map(c => c.id === id ? { ...c, ...patch } : c));

  return (
    <div style={{ maxWidth:720, margin:"0 auto", padding:"40px 20px 100px" }}>

      {/* En-tête */}
      <div className="fade-up" style={{ marginBottom:44, textAlign:"center" }}>
        <div style={{
          fontFamily:"'Bebas Neue',sans-serif",
          fontSize:52, letterSpacing:8, color:"#e8a245",
          textShadow:"0 0 30px rgba(232,162,69,.3)",
          lineHeight:1,
        }}>CINÉOPTIM</div>
        <div style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color:"#5a4a30", letterSpacing:3, marginTop:6 }}>
          MÉTHODE DU BUT À ATTEINDRE · {MOVIES_SAMPLE.length.toLocaleString()} FILMS
        </div>
        <div style={{
          marginTop:16, fontSize:13, color:"#7a6a4f",
          fontStyle:"italic", lineHeight:1.7,
        }}>
          Activez des critères, définissez vos buts et poids.<br/>
          L'algorithme minimise{" "}
          <code style={{ fontFamily:"'DM Mono',monospace", background:"rgba(232,162,69,.1)", padding:"1px 7px", borderRadius:4, color:"#e8a245" }}>
            λ = max( wᵢ · (Bᵢ − fᵢ(x)) )
          </code>
        </div>
      </div>

      {/* Alerte relaxation */}
      {relaxed && (
        <div className="fade-up" style={{
          background:"rgba(232,162,69,.07)", border:"1px solid rgba(232,162,69,.25)",
          borderRadius:10, padding:"12px 18px", marginBottom:28,
          fontSize:13, color:"#e8a245",
        }}>
          ↺ Buts assouplis automatiquement. Relancez pour de meilleurs résultats.
        </div>
      )}

      {/* Historique */}
      {history.length > 0 && (
        <div className="fade-up" style={{ marginBottom:32 }}>
          <div style={{ fontSize:11, color:"#5a4a30", letterSpacing:2, fontFamily:"'DM Mono',monospace", marginBottom:10 }}>
            HISTORIQUE
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
            {history.slice(0,3).map(h => (
              <div key={h.id} style={{
                display:"flex", gap:12, alignItems:"center",
                background:"rgba(255,255,255,.02)", border:"1px solid rgba(255,255,255,.04)",
                borderRadius:8, padding:"8px 14px", fontSize:12,
              }}>
                <span style={{ fontFamily:"'DM Mono',monospace", color:"#5a4a30", flexShrink:0 }}>{h.time}</span>
                <span style={{ color:"#7a6a4f", flex:1, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{h.criteria}</span>
                <span style={{ fontFamily:"'DM Mono',monospace", color: h.perfectCount>0 ? "#27ae60":"#e8a245", flexShrink:0 }}>
                  {h.perfectCount} parfait{h.perfectCount!==1?"s":""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Critères */}
      <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
        {criteria.map((c, idx) => (
          <div
            key={c.id}
            className="fade-up"
            style={{
              background: c.active ? "rgba(232,162,69,.04)" : "rgba(255,255,255,.015)",
              border: `1px solid ${c.active ? "rgba(232,162,69,.2)" : "rgba(255,255,255,.05)"}`,
              borderRadius:12, padding:"18px 22px",
              transition:"all .25s", animationDelay:`${idx*.05}s`,
            }}
          >
            {/* Header critère */}
            <div style={{ display:"flex", alignItems:"center", gap:14 }}>
              <input
                type="checkbox"
                checked={c.active}
                onChange={e => update(c.id, { active: e.target.checked })}
              />
              <span style={{ fontFamily:"'DM Mono',monospace", fontSize:18, color: c.active ? "#e8a245":"#5a4a30" }}>
                {c.icon}
              </span>
              <span style={{
                fontFamily:"'Bebas Neue',sans-serif", fontSize:18, letterSpacing:2,
                color: c.active ? "#f0e4c8":"#5a4a30",
              }}>
                {c.label}
              </span>
              {c.active && c.min !== undefined && (
                <span style={{ marginLeft:"auto", fontFamily:"'DM Mono',monospace", fontSize:13, color:"#e8a245" }}>
                  {c.op} {c.target}{c.unit}
                </span>
              )}
              {c.active && c.kind && (
                <span style={{ marginLeft:"auto", fontFamily:"'DM Mono',monospace", fontSize:13, color:"#e8a245" }}>
                  = {c.target}
                </span>
              )}
            </div>

            {/* Corps critère (si actif) */}
            {c.active && (
              <div style={{ marginTop:16, paddingLeft:30, display:"flex", flexDirection:"column", gap:14 }}>

                {/* Opérateur (critères numériques) */}
                {c.min !== undefined && (
                  <div style={{ display:"flex", gap:8 }}>
                    {[">=","<="].map(op => (
                      <button
                        key={op}
                        onClick={() => update(c.id, { op })}
                        style={{
                          padding:"4px 16px", borderRadius:8,
                          border:`1px solid ${c.op===op ? "#e8a245":"rgba(255,255,255,.08)"}`,
                          background: c.op===op ? "rgba(232,162,69,.15)" : "transparent",
                          color: c.op===op ? "#e8a245":"#5a4a30",
                          fontFamily:"'DM Mono',monospace", fontSize:14, fontWeight:600,
                        }}
                      >{op}</button>
                    ))}
                  </div>
                )}

                {/* Slider numérique */}
                {c.min !== undefined && (
                  <div>
                    <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginBottom:8 }}>
                      <span>{c.min}{c.unit}</span>
                      <span style={{ color:"#e8a245", fontSize:14 }}>{c.target}{c.unit}</span>
                      <span>{c.max}{c.unit}</span>
                    </div>
                    <input
                      type="range" min={c.min} max={c.max} step={c.step} value={c.target}
                      onChange={e => update(c.id, { target: parseFloat(e.target.value) })}
                      style={{ width:"100%" }}
                    />
                  </div>
                )}

                {/* Sélecteur genre */}
                {c.kind === "genre" && (
                  <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
                    {ALL_GENRES.map(g => (
                      <button
                        key={g}
                        onClick={() => update(c.id, { target: g })}
                        style={{
                          padding:"3px 12px", borderRadius:20, fontSize:11,
                          fontFamily:"'DM Mono',monospace",
                          border:`1px solid ${c.target===g ? "#e8a245":"rgba(255,255,255,.07)"}`,
                          background: c.target===g ? "rgba(232,162,69,.15)" : "transparent",
                          color: c.target===g ? "#e8a245":"#7a6a4f",
                        }}
                      >{g}</button>
                    ))}
                  </div>
                )}

                {/* Sélecteur langue / région */}
                {(c.kind === "lang" || c.kind === "region") && (
                  <select value={c.target} onChange={e => update(c.id, { target: e.target.value })}>
                    {(c.kind==="lang" ? ALL_LANGS : ALL_REGIONS).map(v => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                )}

                {/* Poids */}
                <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                  <span style={{ fontSize:12, color:"#5a4a30", fontFamily:"'DM Mono',monospace", minWidth:64 }}>
                    Poids ×{c.weight}
                  </span>
                  <div style={{ display:"flex", gap:6 }}>
                    {[1,2,3,4,5].map(w => (
                      <button
                        key={w}
                        onClick={() => update(c.id, { weight: w })}
                        style={{
                          width:28, height:28, borderRadius:"50%",
                          border:`1px solid ${c.weight >= w ? "#e8a245":"rgba(255,255,255,.08)"}`,
                          background: c.weight >= w ? "rgba(232,162,69,.2)" : "transparent",
                          color: c.weight >= w ? "#e8a245":"#5a4a30",
                          fontFamily:"'DM Mono',monospace", fontSize:11, fontWeight:700,
                        }}
                      >{w}</button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Récapitulatif + bouton lancement */}
      {active.length === 0 ? (
        <div style={{ textAlign:"center", color:"#5a4a30", fontSize:13, marginTop:32, fontStyle:"italic" }}>
          ↑ Activez au moins un critère pour lancer la recherche
        </div>
      ) : (
        <div style={{ marginTop:32 }} className="fade-up">
          {/* Chips résumé */}
          <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginBottom:20 }}>
            {active.map(c => (
              <div key={c.id} style={{
                background:"rgba(232,162,69,.08)", border:"1px solid rgba(232,162,69,.2)",
                borderRadius:20, padding:"4px 14px",
                fontSize:12, fontFamily:"'DM Mono',monospace", color:"#e8a245",
              }}>
                {c.icon} {c.label}{" "}
                <span style={{ color:"#9e6a1f" }}>{c.kind ? "=" : c.op}</span>{" "}
                {c.target}{c.unit||""}{" "}
                <span style={{ color:"#5a4a30" }}>×{c.weight}</span>
              </div>
            ))}
          </div>

          <button
            onClick={onLaunch}
            style={{
              width:"100%", padding:"18px 0",
              background:"linear-gradient(135deg, #7a4f0d 0%, #c47e1a 50%, #7a4f0d 100%)",
              backgroundSize:"300% 100%",
              border:"1px solid #9e6a1f",
              borderRadius:12,
              color:"#0e0b07", fontFamily:"'Bebas Neue',sans-serif",
              fontSize:22, letterSpacing:4,
              boxShadow:"0 4px 30px rgba(232,162,69,.2)",
              transition:"all .3s",
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundPosition = "100% 0"}
            onMouseLeave={e => e.currentTarget.style.backgroundPosition = "0% 0"}
          >
            ⚡ LANCER L'OPTIMISATION
          </button>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 7 — ÉCRAN 2 : COMPUTING
───────────────────────────────────────────────────────────────────────────── */
function ScreenComputing({ progress, perfectCount, criteria }) {
  const active = criteria.filter(c => c.active);
  const pct    = Math.round(progress * 100);

  return (
    <div style={{
      minHeight:"100vh", display:"flex", flexDirection:"column",
      alignItems:"center", justifyContent:"center", gap:40, padding:40,
    }}>
      {/* Pellicule animée */}
      <div style={{
        fontFamily:"'Bebas Neue',sans-serif", fontSize:64,
        color:"#e8a245", letterSpacing:10,
        textShadow:"0 0 40px rgba(232,162,69,.4)",
        animation:"pulse 2s ease infinite",
      }}>🎬</div>

      <div style={{ textAlign:"center" }}>
        <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:32, letterSpacing:6, color:"#f5c97a" }}>
          CALCUL EN COURS
        </div>
        <div style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color:"#5a4a30", marginTop:6, letterSpacing:2 }}>
          OPTIMISATION SUR {MOVIES_SAMPLE.length.toLocaleString()} FILMS
        </div>
      </div>

      {/* Barre de progression */}
      <div style={{ width:"min(480px,90vw)" }}>
        <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, fontFamily:"'DM Mono',monospace", color:"#5a4a30", marginBottom:10 }}>
          <span>PROGRESSION</span>
          <span style={{ color:"#e8a245" }}>{pct}%</span>
        </div>
        <div style={{ height:6, background:"rgba(255,255,255,.05)", borderRadius:3, overflow:"hidden" }}>
          <div style={{
            height:"100%", borderRadius:3,
            width:`${pct}%`,
            background:"linear-gradient(90deg,#7a4f0d,#e8a245,#f5c97a)",
            backgroundSize:"300% 100%",
            boxShadow:"0 0 14px rgba(232,162,69,.5)",
            transition:"width .2s ease",
            animation:"shimmer 2s linear infinite",
          }}/>
        </div>
      </div>

      {/* Compteur films parfaits */}
      <div style={{
        background:"rgba(39,174,96,.06)", border:"1px solid rgba(39,174,96,.2)",
        borderRadius:16, padding:"24px 48px", textAlign:"center",
      }}>
        <div style={{
          fontFamily:"'DM Mono',monospace", fontSize:48, fontWeight:500,
          color:"#27ae60", textShadow:"0 0 20px rgba(39,174,96,.4)",
          animation:"ticker .3s ease",
          key: perfectCount,
        }}>
          {perfectCount}
        </div>
        <div style={{ fontSize:12, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginTop:6, letterSpacing:1 }}>
          FILMS PARFAITS DÉTECTÉS (λ ≤ 0)
        </div>
      </div>

      {/* Critères actifs */}
      <div style={{ display:"flex", gap:20, flexWrap:"wrap", justifyContent:"center" }}>
        {active.map(c => (
          <div key={c.id} style={{ textAlign:"center" }}>
            <div style={{ fontSize:24, color:"#e8a245" }}>{c.icon}</div>
            <div style={{ fontSize:10, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginTop:4, letterSpacing:1 }}>
              {c.label.toUpperCase()}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 8 — ÉCRAN 3 : RÉSULTATS
───────────────────────────────────────────────────────────────────────────── */
function ScreenResults({ results, histogram, perfectCount, criteria, onNewSearch, onRelax }) {
  const [compareMode, setCompareMode]   = useState(false);
  const [selected, setSelected]         = useState([]);
  const [showAllFilms, setShowAllFilms] = useState(false);

  const winner  = results?.[0];
  const runners = results?.slice(1, 3) || [];
  const others  = results?.slice(3, 12) || [];
  const perfect = winner?.lambda <= 0;

  const handleSelect = (film) => {
    setSelected(prev => {
      if (prev.find(f => f.TitleId === film.TitleId))
        return prev.filter(f => f.TitleId !== film.TitleId);
      if (prev.length >= 2) return [prev[1], film];
      return [...prev, film];
    });
  };

  const isSelected = (film) => !!selected.find(f => f.TitleId === film.TitleId);

  return (
    <div style={{ maxWidth:860, margin:"0 auto", padding:"32px 20px 80px" }}>

      {/* ─── Top bar ─── */}
      <div className="fade-up" style={{
        display:"flex", alignItems:"center", justifyContent:"space-between",
        flexWrap:"wrap", gap:12, marginBottom:36,
      }}>
        <button
          onClick={onNewSearch}
          style={{
            background:"transparent", border:"1px solid #3d3020",
            borderRadius:8, padding:"7px 16px",
            color:"#7a6a4f", fontFamily:"'DM Mono',monospace", fontSize:12,
            transition:".15s",
          }}
          onMouseEnter={e => e.currentTarget.style.color="#e8a245"}
          onMouseLeave={e => e.currentTarget.style.color="#7a6a4f"}
        >← NOUVELLE RECHERCHE</button>

        <div style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color:"#5a4a30" }}>
          {criteria.filter(c=>c.active).map(c=>`${c.icon} ${c.label} ${c.kind?"=":c.op} ${c.target}${c.unit||""}`).join("  ·  ")}
        </div>

        <div style={{ display:"flex", gap:10, alignItems:"center" }}>
          <span style={{
            fontFamily:"'DM Mono',monospace", fontSize:12,
            color: perfectCount>0 ? "#27ae60":"#7a6a4f",
          }}>
            ✦ {perfectCount} parfait{perfectCount!==1?"s":""}
          </span>
          <button
            onClick={() => { setCompareMode(m => !m); setSelected([]); }}
            style={{
              padding:"6px 16px", borderRadius:8,
              border:`1px solid ${compareMode ? "#e8a245":"#3d3020"}`,
              background: compareMode ? "rgba(232,162,69,.1)" : "transparent",
              color: compareMode ? "#e8a245":"#7a6a4f",
              fontFamily:"'DM Mono',monospace", fontSize:12,
              transition:".15s",
            }}
          >⚖ {compareMode ? "COMPARER ▸" : "MODE COMPARAISON"}</button>
        </div>
      </div>

      {/* ─── Panneau comparaison ─── */}
      {compareMode && selected.length === 2 && (
        <div className="fade-up" style={{
          background:"rgba(232,162,69,.04)", border:"1px solid rgba(232,162,69,.15)",
          borderRadius:14, padding:"22px 26px", marginBottom:28,
        }}>
          <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:18, letterSpacing:2, color:"#e8a245", marginBottom:18 }}>
            COMPARAISON CÔTE À CÔTE
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:20 }}>
            {selected.map((film) => (
              <div key={film.TitleId} style={{
                background:"rgba(0,0,0,.3)", borderRadius:10, padding:16,
              }}>
                <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:16, color:"#f0e4c8", marginBottom:10 }}>
                  {film.title}
                </div>
                <LambdaBadge value={film.lambda} size="md" />
                <div style={{ marginTop:12, display:"flex", flexDirection:"column", gap:6 }}>
                  {criteria.filter(c=>c.active).map(c => (
                    <BreakdownRow key={c.id} cid={c.id} bd={film.breakdown?.[c.id]} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop:16, textAlign:"center", fontFamily:"'DM Mono',monospace", fontSize:13 }}>
            {selected[0].lambda < selected[1].lambda
              ? <span style={{ color:"#27ae60" }}>✓ <strong>{selected[0].title}</strong> préférable (λ plus bas)</span>
              : selected[1].lambda < selected[0].lambda
              ? <span style={{ color:"#27ae60" }}>✓ <strong>{selected[1].title}</strong> préférable (λ plus bas)</span>
              : <span style={{ color:"#e8a245" }}>= Résultats identiques</span>}
          </div>
        </div>
      )}
      {compareMode && selected.length < 2 && (
        <div style={{
          fontSize:12, color:"#5a4a30", textAlign:"center",
          fontFamily:"'DM Mono',monospace", marginBottom:16, fontStyle:"italic",
        }}>
          Cliquez sur {2-selected.length} film{2-selected.length>1?"s":""} ci-dessous pour les comparer
        </div>
      )}

      {/* ─── Alerte : aucun film parfait ─── */}
      {!perfect && winner && (
        <div className="fade-up" style={{
          background:"rgba(232,162,69,.05)", border:"1px solid rgba(232,162,69,.2)",
          borderRadius:12, padding:"16px 22px", marginBottom:28,
          display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:12,
        }}>
          <div>
            <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:16, letterSpacing:2, color:"#e8a245", marginBottom:4 }}>
              AUCUN FILM PARFAIT (λ &gt; 0)
            </div>
            <div style={{ fontSize:12, color:"#7a6a4f" }}>
              Le meilleur résultat s'écarte de vos buts. Voulez-vous les assouplir automatiquement ?
            </div>
          </div>
          <button
            onClick={onRelax}
            style={{
              padding:"8px 20px", borderRadius:8,
              background:"rgba(232,162,69,.12)", border:"1px solid rgba(232,162,69,.35)",
              color:"#e8a245", fontFamily:"'DM Mono',monospace", fontSize:12,
              transition:".15s",
            }}
          >↺ RELAXE MES BUTS</button>
        </div>
      )}

      {/* ─── Film gagnant ─── */}
      {winner && (
        <div className="fade-up" style={{ marginBottom:20 }}>
          <FilmCard
            film={winner} rank={0} criteria={criteria}
            compareMode={compareMode} isSelected={isSelected(winner)}
            onSelect={handleSelect} expanded
          />
        </div>
      )}

      {/* ─── Finalistes ─── */}
      {runners.length > 0 && (
        <div className="fade-up-2">
          <div style={{ fontSize:11, color:"#5a4a30", letterSpacing:2, fontFamily:"'DM Mono',monospace", marginBottom:12, marginTop:8 }}>
            FINALISTES
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:24 }}>
            {runners.map((m, i) => (
              <FilmCard key={m.TitleId} film={m} rank={i+1} criteria={criteria}
                compareMode={compareMode} isSelected={isSelected(m)}
                onSelect={handleSelect} />
            ))}
          </div>
        </div>
      )}

      {/* ─── Autres résultats ─── */}
      {others.length > 0 && (
        <div className="fade-up-3">
          <button
            onClick={() => setShowAllFilms(s => !s)}
            style={{
              width:"100%", padding:"10px",
              background:"transparent", border:"1px solid #3d3020",
              borderRadius:8, color:"#5a4a30",
              fontFamily:"'DM Mono',monospace", fontSize:12, letterSpacing:1,
              marginBottom:12, transition:".15s",
            }}
          >
            {showAllFilms ? "▲ MASQUER" : `▼ VOIR ${others.length} AUTRES RÉSULTATS`}
          </button>
          {showAllFilms && (
            <div style={{ display:"flex", flexDirection:"column", gap:8, marginBottom:24 }}>
              {others.map((m, i) => (
                <div
                  key={m.TitleId}
                  onClick={() => compareMode && handleSelect(m)}
                  style={{
                    display:"flex", alignItems:"center", justifyContent:"space-between",
                    background:"rgba(255,255,255,.015)",
                    border:`1px solid ${isSelected(m) ? "#e8a245":"rgba(255,255,255,.04)"}`,
                    borderRadius:8, padding:"10px 16px",
                    cursor: compareMode ? "pointer":"default", transition:".15s",
                  }}
                >
                  <div>
                    <span style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:14, letterSpacing:1, color:"#f0e4c8" }}>
                      {m.title}
                    </span>
                    <span style={{ fontSize:11, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginLeft:12 }}>
                      ★{m.noteIMDb} · {m.durée}min · {m.region} · {m.language}
                    </span>
                  </div>
                  <LambdaBadge value={m.lambda} size="sm" />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── Histogramme ─── */}
      {histogram.length > 0 && (
        <div className="fade-up-3" style={{
          background:"rgba(255,255,255,.018)", border:"1px solid rgba(255,255,255,.05)",
          borderRadius:14, padding:"24px 26px", marginBottom:28,
        }}>
          <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:18, letterSpacing:2, color:"#e8a245", marginBottom:4 }}>
            DISTRIBUTION DES λ
          </div>
          <div style={{ fontSize:12, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginBottom:20 }}>
            Répartition de l'écart au but · {MOVIES_SAMPLE.length.toLocaleString()} films
          </div>

          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={histogram} margin={{ top:4, right:8, bottom:4, left:0 }} barCategoryGap="2%">
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.04)" vertical={false}/>
              <XAxis
                dataKey="lambda"
                tick={{ fill:"#5a4a30", fontSize:10, fontFamily:"'DM Mono',monospace" }}
                tickFormatter={v => v.toFixed(2)}
                tickLine={false} axisLine={{ stroke:"rgba(255,255,255,.06)" }}
              />
              <YAxis hide />
              <Tooltip content={<CustomTooltip/>} cursor={{ fill:"rgba(232,162,69,.05)" }}/>
              <ReferenceLine x={0} stroke="rgba(39,174,96,.4)" strokeDasharray="4 2" />
              <Bar dataKey="count" radius={[2,2,0,0]}>
                {histogram.map((entry, i) => (
                  <Cell key={i}
                    fill={
                      entry.lambda <= 0   ? "#27ae60" :
                      entry.lambda <= .15 ? "#52c77d" :
                      entry.lambda <= .4  ? "#e8a245" : "#c0392b"
                    }
                    fillOpacity={.85}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>

          {/* Légende */}
          <div style={{ display:"flex", gap:20, marginTop:12, flexWrap:"wrap" }}>
            {[
              { label:"Parfait (λ≤0)",    color:"#27ae60" },
              { label:"Bon (λ≤.15)",      color:"#52c77d" },
              { label:"Moyen (λ≤.4)",     color:"#e8a245" },
              { label:"Éloigné (λ>.4)",   color:"#c0392b" },
            ].map(item => (
              <div key={item.label} style={{ display:"flex", alignItems:"center", gap:6, fontSize:11, color:"#7a6a4f", fontFamily:"'DM Mono',monospace" }}>
                <div style={{ width:10, height:10, background:item.color, borderRadius:2 }}/>
                {item.label}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── Explication algorithmique ─── */}
      <div style={{
        background:"rgba(232,162,69,.03)", border:"1px solid rgba(232,162,69,.1)",
        borderRadius:12, padding:"20px 24px",
      }}>
        <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:16, letterSpacing:2, color:"#9e6a1f", marginBottom:12 }}>
          COMMENT FONCTIONNE λ ?
        </div>
        <div style={{ fontSize:13, color:"#7a6a4f", lineHeight:1.85 }}>
          Pour chaque film, on calcule{" "}
          <code style={{ fontFamily:"'DM Mono',monospace", background:"rgba(232,162,69,.1)", padding:"1px 7px", borderRadius:4, color:"#e8a245" }}>
            λ = max_i( wᵢ · (Bᵢ − fᵢ(x)) )
          </code>{" "}
          sur tous les critères actifs.<br/>
          Un λ ≤ 0 signifie que <em>tous les buts sont atteints simultanément</em>.
          Le film avec le λ minimum est la solution optimale, même si aucun film parfait n'existe.<br/>
          La <strong style={{ color:"#c0392b" }}>contrainte active</strong> est le critère qui maximise λ —
          c'est lui qui indique la principale source de déception.
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 9 — COMPOSANT RACINE
───────────────────────────────────────────────────────────────────────────── */
export default function CineOptim() {
  const [screen,       setScreen]       = useState("setup");
  const [criteria,     setCriteria]     = useState(CRITERIA_INIT);
  const [results,      setResults]      = useState([]);
  const [histogram,    setHistogram]    = useState([]);
  const [perfectCount, setPerfectCount] = useState(0);
  const [progress,     setProgress]     = useState(0);
  const [history,      setHistory]      = useState([]);
  const [relaxed,      setRelaxed]      = useState(false);
  const workerRef = useRef(null);

  /* Injecter styles globaux */
  useEffect(() => {
    const el = document.createElement("style");
    el.textContent = GLOBAL_CSS;
    document.head.appendChild(el);
    return () => document.head.removeChild(el);
  }, []);

  const launchSearch = useCallback(() => {
    const active = criteria.filter(c => c.active);
    if (!active.length) return;

    setScreen("computing");
    setProgress(0);
    setPerfectCount(0);
    setRelaxed(false);

    // Terminer le worker précédent
    workerRef.current?.terminate();

    const blob   = new Blob([WORKER_SRC], { type:"application/javascript" });
    const url    = URL.createObjectURL(blob);
    const worker = new Worker(url);
    workerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, pct, perfectCount: pc, results: res, histogram: hist, total } = e.data;
      if (type === "progress") {
        setProgress(pct);
        setPerfectCount(pc);
      } else if (type === "done") {
        setResults(res);
        setHistogram(hist);
        setPerfectCount(pc);
        setProgress(1);

        // Historique
        const entry = {
          id: Date.now(),
          time: new Date().toLocaleTimeString("fr-FR", { hour:"2-digit", minute:"2-digit" }),
          criteria: active.map(c => `${c.label} ${c.kind?"=":c.op} ${c.target}${c.unit||""}`).join(" · "),
          perfectCount: pc,
          best: res[0],
        };
        setHistory(h => [entry, ...h].slice(0, 5));

        setTimeout(() => setScreen("results"), 400);
        URL.revokeObjectURL(url);
      }
    };

    worker.postMessage({ movies: MOVIES_SAMPLE, criteria });
  }, [criteria]);

  const handleRelax = () => {
    setCriteria(prev => prev.map(c => {
      if (!c.active || !c.min) return c;
      if (c.id === "note"  && c.op === ">=") return { ...c, target: Math.max(c.min, +(c.target - 0.5).toFixed(1)) };
      if (c.id === "duree" && c.op === "<=") return { ...c, target: Math.min(c.max, c.target + 15) };
      if (c.id === "year"  && c.op === ">=") return { ...c, target: Math.max(c.min, c.target - 5) };
      return c;
    }));
    setRelaxed(true);
    setScreen("setup");
  };

  /* Cleanup worker */
  useEffect(() => () => workerRef.current?.terminate(), []);

  return (
    <div style={{ minHeight:"100vh", background:"var(--paper, #13100a)", color:"var(--cream, #f0e4c8)" }}>
      {screen === "setup" && (
        <ScreenSetup
          criteria={criteria} setCriteria={setCriteria}
          onLaunch={launchSearch}
          history={history} relaxed={relaxed}
        />
      )}
      {screen === "computing" && (
        <ScreenComputing progress={progress} perfectCount={perfectCount} criteria={criteria} />
      )}
      {screen === "results" && (
        <ScreenResults
          results={results} histogram={histogram}
          perfectCount={perfectCount} criteria={criteria}
          onNewSearch={() => setScreen("setup")}
          onRelax={handleRelax}
        />
      )}
    </div>
  );
}