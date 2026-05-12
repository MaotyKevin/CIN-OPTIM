/**
 * CinéOptim — Méthode du But à Atteindre sur dataset de films
 * Fichier JSX unique · Web Worker inline · Recharts · Sans backend
 *
 * IMPORTANT : movie_data.json doit être dans le même dossier que ce fichier JSX
 */

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  Cell, ReferenceLine, CartesianGrid, RadarChart, Radar,
  PolarGrid, PolarAngleAxis, PolarRadiusAxis,
} from "recharts";
import MOVIES from "./movies_data.json";

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 1 — WEB WORKER (stringifié, monté en Blob)
───────────────────────────────────────────────────────────────────────────── */
const WORKER_SRC = `
self.onmessage = function(e) {
  const { movies, criteria } = e.data;
  const active = criteria.filter(c => c.active);
  
  if (!active.length) {
    self.postMessage({ type:"done", results:[], histogram:[], perfectCount:0, total:0, stats:{}, suggestions:[] });
    return;
  }

  const scored = [];
  const CHUNK  = 1000;

  const critDevSum   = {};
  const critDevCount = {};
  for (const c of active) { 
    critDevSum[c.id] = 0; 
    critDevCount[c.id] = 0; 
  }

  for (let i = 0; i < movies.length; i++) {
    const m   = movies[i];
    let   lam = -Infinity;
    const bk  = {};

    for (const c of active) {
      let fi = 0, bi = 0;
      let isStringCrit = false;

      // --- 1. Extraction et Normalisation des données ---
      if (c.id === "note") { 
        fi = parseFloat(m.noteIMDb) || 0;  
        bi = parseFloat(c.target) || 0; 
      }
      else if (c.id === "duree") { 
        fi = parseInt(m.durée) || 90;       
        bi = parseInt(c.target) || 90; 
      }
      else if (c.id === "year") { 
        fi = parseInt(m.year) || 2000;      
        bi = parseInt(c.target) || 2000; 
      }
      else if (c.id === "genre") {
        isStringCrit = true;
        const mg = (m.types || "").split(",").map(s => s.trim().toLowerCase());
        const tg = (c.target || "").trim().toLowerCase();
        fi = mg.some(g => g === tg) ? 1 : 0;
        bi = 1; // Cible idéale : match (1)
      }
      else if (c.id === "langue") {
        isStringCrit = true;
        const ml = (m.language || "").trim().toLowerCase();
        const tl = (c.target || "").trim().toLowerCase();
        fi = (ml === tl) ? 1 : 0; 
        bi = 1;
      }
      else if (c.id === "region") {
        isStringCrit = true;
        const mr = (m.region || "").trim().toLowerCase();
        const tr = (c.target || "").trim().toLowerCase();
        fi = (mr === tr) ? 1 : 0; 
        bi = 1;
      }

      // --- 2. Calcul de la Déviation (dev) ---
      let dev;
      if (isStringCrit) {
        // Pour le texte, si fi=1 (match), dev=0. Sinon dev=1.
        dev = (fi === 1) ? 0 : 1;
      } else {
        // Pour les nombres, calcul de distance normalisée
        if (c.op === ">=") {
          dev = (bi - fi) / (c.range || 1);
        } else {
          dev = (fi - bi) / (c.range || 1);
        }
      }

      // Application du poids
      const wdev = dev * (c.weight / 3);
      bk[c.id] = { fi, bi, dev, wdev, op: c.op, label: c.label, unit: c.unit || "" };
      
      // La valeur lambda est le max des déviations pondérées (pénalité la plus forte)
      if (wdev > lam) lam = wdev;

      critDevSum[c.id] += dev;
      critDevCount[c.id] += 1;
    }

    scored.push({ ...m, _lambda: lam, _bk: bk });

    if (i % CHUNK === 0 && i > 0) {
      self.postMessage({ 
        type: "progress", 
        pct: i / movies.length, 
        perfectCount: scored.filter(s => s._lambda <= 0).length 
      });
    }
  }

  // Tri par score de pénalité (les plus proches de 0 ou < 0 en premier)
  scored.sort((a, b) => a._lambda - b._lambda);
  const perfectCount = scored.filter(s => s._lambda <= 0).length;

  // --- 3. Construction de l'Histogramme ---
  const lambdas = scored.map(s => s._lambda);
  const lmin = lambdas[0], lmax = lambdas[lambdas.length - 1];
  const bw = (lmax - lmin) / 40 || 0.05;
  const hist = {};
  for (const v of lambdas) {
    const kk = Math.round((Math.round((v - lmin) / bw) * bw + lmin) * 1000) / 1000;
    hist[kk] = (hist[kk] || 0) + 1;
  }
  const histogram = Object.entries(hist)
    .sort((a, b) => parseFloat(a) - parseFloat(b))
    .map(([k, c]) => ({ lambda: parseFloat(k), count: c }));

  const avgLambda = lambdas.reduce((a, b) => a + b, 0) / lambdas.length;
  const medLambda = lambdas[Math.floor(lambdas.length / 2)];

  // --- 4. Suggestions intelligentes ---
  const suggestions = [];
  for (const c of active) {
    const avgDev = critDevSum[c.id] / (critDevCount[c.id] || 1);
    if (avgDev > 0.05) {
      let tip = "";
      if (c.id === "note" && c.op === ">=")
        tip = "Baisser la note cible à " + (Math.max(1, c.target - 0.5)).toFixed(1) + " pourrait multiplier les résultats.";
      else if (c.id === "duree" && c.op === "<=")
        tip = "Accepter " + (parseInt(c.target) + 20) + " min augmenterait sensiblement le catalogue.";
      else if (c.id === "duree" && c.op === ">=")
        tip = "Baisser la durée minimale à " + Math.max(60, parseInt(c.target) - 20) + " min ouvrirait plus de titres.";
      else if (c.id === "year" && c.op === ">=")
        tip = "Repousser à partir de " + (parseInt(c.target) - 10) + " offrirait davantage de choix.";
      else if (c.id === "genre")
        tip = "Le genre '" + c.target + "' est peu représenté. Essayez 'Drama' ou 'Thriller'.";
      else if (c.id === "langue")
        tip = "Peu de films en '" + c.target + "'. 'en' ou 'fr' offrent plus de résultats.";
      else if (c.id === "region")
        tip = "La région '" + c.target + "' est sous-représentée. Essayez 'US' ou 'GB'.";
      
      if (tip) suggestions.push({ critId: c.id, label: c.label, avgDev: avgDev.toFixed(3), tip });
    }
  }

  const top = scored.slice(0, 50).map(s => ({
    TitleId: s.TitleId, title: s.title, region: s.region, language: s.language,
    types: s.types, durée: s.durée, noteIMDb: s.noteIMDb, year: s.year,
    lambda: s._lambda, breakdown: s._bk,
  }));

  self.postMessage({
    type: "done",
    results: top,
    histogram,
    perfectCount,
    total: scored.length,
    stats: { avgLambda, medLambda },
    suggestions,
  });
};
`;

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 2 — CONSTANTES UI
───────────────────────────────────────────────────────────────────────────── */
const ALL_GENRES = [
  "Action","Adult","Adventure","Animation","Biography",
  "Comedy","Crime","Documentary","Drama","Family",
  "Fantasy","Film-Noir","History","Horror","Music",
  "Musical","Mystery","News","Reality-TV","Romance",
  "Sci-Fi","Sport","Thriller","War","Western"
];
const ALL_LANGS   = ["fr","en","es","ja","de","it"];
const ALL_REGIONS = ["FR","US","GB","ES","JP","DE","IT","CA"];
const CRITERIA_INIT = [
  { id:"note",   label:"Note IMDb", icon:"★", active:false, op:">=", target:7.0,  weight:3, min:1,    max:10,   step:0.1, unit:"/10",  range:9   },
  { id:"duree",  label:"Durée",     icon:"◷", active:false, op:"<=", target:120,  weight:2, min:60,   max:240,  step:5,   unit:" min", range:180  },
  { id:"genre",  label:"Genre",     icon:"◉", active:false, op:"=",  target:"Drama", weight:3, kind:"genre" },
  { id:"langue", label:"Langue",    icon:"◎", active:false, op:"=",  target:"en", weight:2, kind:"lang"  },
  { id:"region", label:"Région",    icon:"◐", active:false, op:"=",  target:"US", weight:2, kind:"region"},
];

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 3 — STYLES GLOBAUX
───────────────────────────────────────────────────────────────────────────── */
const GLOBAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:ital,wght@0,400;0,500;1,400&family=Lora:ital,wght@0,400;0,600;1,400&display=swap');

*, *::before, *::after { box-sizing:border-box; margin:0; padding:0; }

:root {
  --ink:       #0e0b07;
  --paper:     #111009;
  --warm:      #1c1710;
  --warm2:     #211c12;
  --amber:     #e8a245;
  --amber-lt:  #f5c97a;
  --amber-dk:  #9e6a1f;
  --amber-xdk: #5c3c0e;
  --cream:     #f0e4c8;
  --muted:     #7a6a4f;
  --dim:       #3d3020;
  --dim2:      #2a2016;
  --red:       #c0392b;
  --red-lt:    #e55a4e;
  --green:     #27ae60;
  --green-lt:  #52c77d;
  --blue:      #3498db;
}

html { scroll-behavior: smooth; }
body {
  background: var(--paper);
  color: var(--cream);
  font-family: 'Lora', serif;
  min-height: 100vh;
}

body::before {
  content:""; position:fixed; inset:0; pointer-events:none; z-index:9999;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.035'/%3E%3C/svg%3E");
  opacity:.4; mix-blend-mode:overlay;
}

@keyframes scan {
  from { transform:translateY(-100vh); }
  to   { transform:translateY(200vh); }
}
body::after {
  content:""; position:fixed; left:0; width:100%; height:3px;
  background:linear-gradient(transparent,rgba(232,162,69,.05),transparent);
  animation:scan 10s linear infinite; pointer-events:none; z-index:9998;
}

::-webkit-scrollbar { width:4px; }
::-webkit-scrollbar-track { background:var(--ink); }
::-webkit-scrollbar-thumb { background:var(--amber-xdk); border-radius:2px; }
::-webkit-scrollbar-thumb:hover { background:var(--amber-dk); }

input[type=range] {
  -webkit-appearance:none; height:3px; border-radius:2px;
  background:var(--dim); outline:none; cursor:pointer; width:100%;
}
input[type=range]::-webkit-slider-thumb {
  -webkit-appearance:none; width:15px; height:15px; border-radius:50%;
  background:var(--amber); cursor:pointer;
  box-shadow:0 0 0 3px rgba(232,162,69,.15), 0 0 12px rgba(232,162,69,.4);
  transition:box-shadow .2s;
}
input[type=range]::-webkit-slider-thumb:hover {
  box-shadow:0 0 0 5px rgba(232,162,69,.2), 0 0 20px rgba(232,162,69,.5);
}

input[type=checkbox] {
  -webkit-appearance:none; width:17px; height:17px; border-radius:4px;
  border:1.5px solid var(--dim); background:transparent; cursor:pointer;
  position:relative; flex-shrink:0; transition:all .2s;
}
input[type=checkbox]:checked { background:var(--amber); border-color:var(--amber); }
input[type=checkbox]:checked::after {
  content:"✓"; position:absolute; top:-1px; left:2px;
  font-size:11px; color:var(--ink); font-weight:900;
}
input[type=checkbox]:hover:not(:checked) { border-color:var(--amber-dk); }

select {
  background:var(--warm); color:var(--cream); border:1px solid var(--dim);
  border-radius:7px; padding:7px 12px; font-size:13px;
  font-family:'DM Mono',monospace; cursor:pointer; outline:none;
  transition:border-color .2s;
}
select:focus { border-color:var(--amber); }

@keyframes fadeUp {
  from { opacity:0; transform:translateY(16px); }
  to   { opacity:1; transform:translateY(0); }
}
@keyframes fadeIn { from { opacity:0; } to { opacity:1; } }
@keyframes pulse  { 0%,100% { opacity:1; } 50% { opacity:.35; } }
@keyframes shimmer {
  0%   { background-position:-600px 0; }
  100% { background-position: 600px 0; }
}
@keyframes winnerGlow {
  0%,100% { box-shadow:0 0 0 1px var(--amber-xdk), 0 0 25px rgba(232,162,69,.08); }
  50%      { box-shadow:0 0 0 1px var(--amber-dk),  0 0 45px rgba(232,162,69,.22); }
}

.fade-up   { animation:fadeUp .45s ease both; }
.fade-up-2 { animation:fadeUp .45s ease .08s both; }
.fade-up-3 { animation:fadeUp .45s ease .16s both; }
.fade-up-4 { animation:fadeUp .45s ease .24s both; }
.fade-in   { animation:fadeIn .3s ease both; }
.winner-glow { animation:winnerGlow 3.5s ease infinite; }

.genre-tag {
  font-size:10px; padding:2px 9px; border-radius:20px;
  background:rgba(232,162,69,.07); border:1px solid rgba(232,162,69,.15);
  color:var(--amber-dk); font-family:'DM Mono',monospace; letter-spacing:.4px;
  transition:all .15s; cursor:default;
}
.genre-tag:hover { background:rgba(232,162,69,.14); border-color:rgba(232,162,69,.3); }

.custom-tooltip {
  background:#1c1710; border:1px solid #3d3020;
  border-radius:8px; padding:8px 14px;
  font-family:'DM Mono',monospace; font-size:12px; color:#f0e4c8;
}
`;

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 4 — SOUS-COMPOSANTS
───────────────────────────────────────────────────────────────────────────── */

function AnimatedCounter({ value, decimals = 0, duration = 600 }) {
  const [display, setDisplay] = useState(0);
  const start = useRef(null);
  const from  = useRef(0);

  useEffect(() => {
    const target  = value;
    const fromVal = from.current;
    start.current = null;
    const step = (ts) => {
      if (!start.current) start.current = ts;
      const progress = Math.min((ts - start.current) / duration, 1);
      const eased    = 1 - Math.pow(1 - progress, 3);
      setDisplay(fromVal + (target - fromVal) * eased);
      if (progress < 1) requestAnimationFrame(step);
      else from.current = target;
    };
    requestAnimationFrame(step);
  }, [value, duration]);

  return decimals > 0
    ? display.toFixed(decimals)
    : Math.round(display).toLocaleString("fr-FR");
}

function LambdaBadge({ value, size = "md" }) {
  const perfect = value <= 0;
  const good    = value <= 0.15;
  const ok      = value <= 0.4;
  const color   = perfect ? "#27ae60" : good ? "#52c77d" : ok ? "#e8a245" : "#c0392b";
  const sizes   = { sm: 13, md: 19, lg: 30 };
  return (
    <span style={{
      fontFamily: "'DM Mono',monospace",
      fontSize: sizes[size] ?? 19,
      fontWeight: 500,
      color,
      textShadow: `0 0 14px ${color}55`,
      whiteSpace: "nowrap",
    }}>
      λ = {value.toFixed(4)}
    </span>
  );
}

function BreakdownRow({ bd, isWorst }) {
  if (!bd) return null;
  const perfect = bd.wdev <= 0;
  const pct     = Math.min(Math.abs(bd.dev) * 100, 100);
  const fillPct = perfect ? 100 : Math.max(100 - pct * 100, 4);
  const color   = perfect ? "#27ae60" : isWorst ? "#c0392b" : "#e8a245";

  return (
    <div style={{ display:"flex", alignItems:"center", gap:10, fontSize:12 }}>
      <span style={{
        color: isWorst ? "#c97060" : "#7a6a4f",
        width:66, flexShrink:0,
        fontFamily:"'DM Mono',monospace", fontSize:11,
        fontWeight: isWorst ? 500 : 400,
      }}>
        {bd.label}
      </span>
      <div style={{ flex:1, height:5, background:"rgba(255,255,255,.05)", borderRadius:3, overflow:"hidden" }}>
        <div style={{
          height:"100%", borderRadius:3,
          width:`${fillPct}%`,
          background:color,
          transition:"width .7s cubic-bezier(.16,1,.3,1)",
          boxShadow:`0 0 6px ${color}40`,
        }}/>
      </div>
      <span style={{
        fontFamily:"'DM Mono',monospace", fontSize:11,
        color, minWidth:76, textAlign:"right",
      }}>
        {perfect
          ? `✓ ${typeof bd.fi === "number" ? bd.fi.toFixed(2) : bd.fi}${bd.unit}`
          : `+${bd.dev.toFixed(3)} écart`}
      </span>
    </div>
  );
}

function RadarPanel({ film, criteria }) {
  const active = criteria.filter(c => c.active);
  if (active.length < 3) return null;

  const data = active.map(c => {
    const bd = film.breakdown?.[c.id];
    return {
      criterion: c.label,
      score: bd ? Math.max(0, Math.round((1 - Math.max(0, bd.dev)) * 100)) : 100,
      fullMark: 100,
    };
  });

  return (
    <div style={{ marginTop:16 }}>
      <div style={{ fontSize:11, color:"#5a4a30", fontFamily:"'DM Mono',monospace", letterSpacing:1.5, marginBottom:8 }}>
        RADAR DES SCORES PAR CRITÈRE
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <RadarChart data={data} margin={{ top:10, right:30, bottom:10, left:30 }}>
          <PolarGrid stroke="rgba(255,255,255,.07)" />
          <PolarAngleAxis
            dataKey="criterion"
            tick={{ fill:"#7a6a4f", fontSize:10, fontFamily:"'DM Mono',monospace" }}
          />
          <PolarRadiusAxis angle={90} domain={[0,100]} tick={false} axisLine={false} />
          <Radar
            name={film.title}
            dataKey="score"
            stroke="#e8a245"
            fill="#e8a245"
            fillOpacity={0.15}
            dot={{ fill:"#e8a245", r:3 }}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

function FilmCard({ film, rank, criteria, compareMode, isSelected, onSelect, defaultOpen = false }) {
  const [open,      setOpen]      = useState(defaultOpen);
  const [showRadar, setShowRadar] = useState(false);
  const perfect    = film.lambda <= 0;
  const isWinner   = rank === 0;
  const activeCrit = criteria.filter(c => c.active);

  const worstCritId = useMemo(() => {
    if (!film.breakdown) return null;
    let worst = null, wMax = -Infinity;
    for (const [k, bd] of Object.entries(film.breakdown)) {
      if (bd.wdev > wMax) { wMax = bd.wdev; worst = k; }
    }
    return worst;
  }, [film]);

  return (
    <div
      className={isWinner ? "winner-glow fade-up" : "fade-up"}
      onClick={() => compareMode && onSelect?.(film)}
      style={{
        background: isWinner
          ? "linear-gradient(160deg,#1b1408 0%,#140f04 100%)"
          : "rgba(255,255,255,.018)",
        border:`1px solid ${isSelected ? "#e8a245" : isWinner ? "#4a3008" : "rgba(255,255,255,.055)"}`,
        borderRadius:13,
        padding:"20px 24px",
        cursor: compareMode ? "pointer" : "default",
        transition:"border-color .2s",
        position:"relative",
        outline: isSelected ? "1px solid rgba(232,162,69,.3)" : "none",
        outlineOffset:2,
      }}
    >
      {/* Badge rang */}
      <div style={{
        position:"absolute", top:-10, left:20,
        background: isWinner
          ? (perfect ? "linear-gradient(90deg,#145c30,#27ae60)" : "linear-gradient(90deg,#6b3d0a,#c47e1a)")
          : "#1c1710",
        border: isWinner ? "none" : "1px solid #3d3020",
        padding:"2px 14px", borderRadius:20,
        fontSize:10, fontWeight:700, letterSpacing:2,
        color: isWinner ? (perfect ? "#d0f5e2" : "#0e0b07") : "#5a4a30",
        fontFamily:"'DM Mono',monospace", textTransform:"uppercase",
      }}>
        {isWinner
          ? (perfect ? "✦ FILM PARFAIT" : "✦ MEILLEURE SOLUTION")
          : `#${rank + 1}`}
      </div>

      {/* Corps */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginTop: isWinner ? 10 : 4 }}>
        <div style={{ flex:1, minWidth:0, marginRight:18 }}>
          <div style={{
            fontFamily:"'Bebas Neue',sans-serif",
            fontSize: isWinner ? 24 : 17,
            letterSpacing:1.5,
            color: isWinner ? "#f5c97a" : "#f0e4c8",
            lineHeight:1.1, marginBottom:8,
            overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
          }}>
            {film.title}
          </div>

          <div style={{ display:"flex", gap:16, flexWrap:"wrap", fontFamily:"'DM Mono',monospace", fontSize:12, color:"#7a6a4f" }}>
            <span>★ {film.noteIMDb}</span>
            <span>◷ {film.durée} min</span>
            {film.year && <span>◈ {film.year}</span>}
            <span>◎ {film.language}</span>
            <span>◐ {film.region}</span>
          </div>

          <div style={{ marginTop:8, display:"flex", gap:5, flexWrap:"wrap" }}>
            {(film.types||"").split(",").slice(0,4).map(g => (
              <span key={g} className="genre-tag">{g.trim()}</span>
            ))}
          </div>

          {!perfect && worstCritId && film.breakdown?.[worstCritId] && (
            <div style={{
              marginTop:10, fontSize:11,
              fontFamily:"'DM Mono',monospace", color:"#7a4a40",
              display:"flex", alignItems:"center", gap:6,
            }}>
              <span style={{ color:"#c0392b" }}>⚠</span>
              Freiné par <strong style={{ color:"#c97060", marginLeft:4 }}>{film.breakdown[worstCritId].label}</strong>
              {" "}(écart <span style={{ color:"#c0392b" }}>+{film.breakdown[worstCritId].dev.toFixed(3)}</span>)
            </div>
          )}
        </div>

        {/* λ + actions */}
        <div style={{ textAlign:"right", flexShrink:0, display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
          <LambdaBadge value={film.lambda} size={isWinner ? "lg" : "md"} />
          <div style={{ fontSize:10, color:"#5a4a30", fontFamily:"'DM Mono',monospace" }}>
            {perfect ? "tous buts atteints" : "écart pondéré max"}
          </div>

          {activeCrit.length > 0 && (
            <div style={{ display:"flex", gap:6, marginTop:4 }}>
              <button
                onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
                style={{
                  padding:"3px 10px", borderRadius:6,
                  border:"1px solid #3d3020", background:"transparent",
                  fontSize:11, color:"#7a6a4f",
                  fontFamily:"'DM Mono',monospace",
                }}
                onMouseEnter={e => e.currentTarget.style.borderColor="#9e6a1f"}
                onMouseLeave={e => e.currentTarget.style.borderColor="#3d3020"}
              >
                {open ? "▲" : "▼"} λ détail
              </button>
              {activeCrit.length >= 3 && (
                <button
                  onClick={e => { e.stopPropagation(); setShowRadar(r => !r); setOpen(true); }}
                  style={{
                    padding:"3px 10px", borderRadius:6,
                    border:`1px solid ${showRadar ? "rgba(232,162,69,.4)" : "#3d3020"}`,
                    background: showRadar ? "rgba(232,162,69,.08)" : "transparent",
                    fontSize:11, color: showRadar ? "#e8a245" : "#7a6a4f",
                    fontFamily:"'DM Mono',monospace",
                  }}
                >
                  ◎ radar
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Breakdown */}
      {open && film.breakdown && (
        <div style={{
          marginTop:18, paddingTop:16,
          borderTop:"1px solid rgba(255,255,255,.05)",
          display:"flex", flexDirection:"column", gap:9,
        }}>
          <div style={{ fontSize:10, color:"#4a3a22", fontFamily:"'DM Mono',monospace", letterSpacing:1.5, marginBottom:2 }}>
            DÉCOMPOSITION DU λ PAR CRITÈRE
          </div>

          {activeCrit.map(c => (
            <BreakdownRow
              key={c.id}
              bd={film.breakdown[c.id]}
              isWorst={c.id === worstCritId && !perfect}
            />
          ))}

          {!perfect && worstCritId && film.breakdown[worstCritId] && (
            <div style={{
              marginTop:6, padding:"10px 14px",
              background:"rgba(192,57,43,.07)", border:"1px solid rgba(192,57,43,.18)",
              borderRadius:8, fontSize:12, lineHeight:1.7,
            }}>
              <span style={{ color:"#c0392b", fontWeight:600 }}>Contrainte active :</span>{" "}
              <span style={{ color:"#d0a090" }}>
                {film.breakdown[worstCritId].label} — valeur réelle{" "}
                <code style={{ fontFamily:"'DM Mono',monospace", color:"#e8a245" }}>
                  {typeof film.breakdown[worstCritId].fi === "number"
                    ? film.breakdown[worstCritId].fi.toFixed(2)
                    : film.breakdown[worstCritId].fi}
                  {film.breakdown[worstCritId].unit}
                </code>
                {" "}pour un but de{" "}
                <code style={{ fontFamily:"'DM Mono',monospace", color:"#e8a245" }}>
                  {film.breakdown[worstCritId].op}{" "}
                  {film.breakdown[worstCritId].bi}
                  {film.breakdown[worstCritId].unit}
                </code>.
                {" "}C'est ce critère qui détermine le λ final.
              </span>
            </div>
          )}

          {showRadar && <RadarPanel film={film} criteria={criteria} />}
        </div>
      )}
    </div>
  );
}

function CustomTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="custom-tooltip">
      <div>λ = <strong>{d.lambda.toFixed(3)}</strong></div>
      <div style={{ color:"#7a6a4f" }}>{d.count.toLocaleString("fr-FR")} films</div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 5 — ÉCRAN 1 : SETUP
───────────────────────────────────────────────────────────────────────────── */
function ScreenSetup({ criteria, setCriteria, onLaunch, history, relaxed, totalMovies }) {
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
          MÉTHODE DU BUT À ATTEINDRE · {totalMovies.toLocaleString("fr-FR")} FILMS
        </div>
        <div style={{ marginTop:16, fontSize:13, color:"#7a6a4f", fontStyle:"italic", lineHeight:1.7 }}>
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
              border:`1px solid ${c.active ? "rgba(232,162,69,.2)" : "rgba(255,255,255,.05)"}`,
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

            {/* Corps critère */}
            {c.active && (
              <div style={{ marginTop:16, paddingLeft:30, display:"flex", flexDirection:"column", gap:14 }}>

                {/* Opérateur numérique */}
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

                {/* Slider */}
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
                    />
                  </div>
                )}

                {/* Genre */}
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

                {/* Langue / Région */}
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

      {/* Bouton lancement */}
      {active.length === 0 ? (
        <div style={{ textAlign:"center", color:"#5a4a30", fontSize:13, marginTop:32, fontStyle:"italic" }}>
          ↑ Activez au moins un critère pour lancer la recherche
        </div>
      ) : (
        <div style={{ marginTop:32 }} className="fade-up">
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
              transition:"all .3s", cursor:"pointer",
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundPosition="100% 0"}
            onMouseLeave={e => e.currentTarget.style.backgroundPosition="0% 0"}
          >
            ⚡ LANCER L'OPTIMISATION
          </button>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 6 — ÉCRAN 2 : COMPUTING
───────────────────────────────────────────────────────────────────────────── */
function ScreenComputing({ progress, perfectCount, criteria, totalMovies }) {
  const active    = criteria.filter(c => c.active);
  const pct       = Math.round(progress * 100);
  const estimated = Math.round(progress * totalMovies);

  return (
    <div style={{
      minHeight:"100vh", display:"flex", flexDirection:"column",
      alignItems:"center", justifyContent:"center",
      gap:36, padding:"40px 20px",
      background:"radial-gradient(ellipse at 50% 40%, rgba(232,162,69,.03) 0%, transparent 70%)",
    }}>
      <div style={{ textAlign:"center" }}>
        <div style={{
          fontFamily:"'Bebas Neue',sans-serif", fontSize:42,
          letterSpacing:8, color:"#e8a245",
          textShadow:"0 0 40px rgba(232,162,69,.3)",
          animation:"pulse 2s ease infinite",
        }}>ANALYSE EN COURS</div>
        <div style={{ fontFamily:"'DM Mono',monospace", fontSize:11, color:"#5a4a30", letterSpacing:3, marginTop:6 }}>
          WEB WORKER ACTIF · {totalMovies.toLocaleString("fr-FR")} FILMS
        </div>
      </div>

      {/* Barre de progression */}
      <div style={{ width:"min(520px,92vw)" }}>
        <div style={{ display:"flex", justifyContent:"space-between", marginBottom:10 }}>
          <span style={{ fontFamily:"'DM Mono',monospace", fontSize:11, color:"#5a4a30", letterSpacing:1.5 }}>PROGRESSION</span>
          <span style={{ fontFamily:"'DM Mono',monospace", fontSize:13, color:"#e8a245", fontWeight:500 }}>
            <AnimatedCounter value={pct} />%
          </span>
        </div>
        <div style={{ height:7, background:"rgba(255,255,255,.04)", borderRadius:4, overflow:"hidden", position:"relative" }}>
          <div style={{
            height:"100%", borderRadius:4,
            width:`${pct}%`,
            background:"linear-gradient(90deg,#7a4f0d 0%,#e8a245 60%,#f5c97a 100%)",
            backgroundSize:"300% 100%",
            boxShadow:"0 0 16px rgba(232,162,69,.45)",
            transition:"width .25s cubic-bezier(.16,1,.3,1)",
            animation: pct < 100 ? "shimmer 1.8s linear infinite" : "none",
          }}/>
        </div>
        <div style={{ marginTop:8, fontFamily:"'DM Mono',monospace", fontSize:11, color:"#5a4a30", textAlign:"right" }}>
          ~{estimated.toLocaleString("fr-FR")} films analysés
        </div>
      </div>

      {/* Métriques */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16, width:"min(520px,92vw)" }}>
        <div style={{
          background:"rgba(39,174,96,.06)", border:"1px solid rgba(39,174,96,.18)",
          borderRadius:14, padding:"20px 24px", textAlign:"center",
        }}>
          <div style={{ fontFamily:"'DM Mono',monospace", fontSize:40, fontWeight:500, color:"#27ae60", lineHeight:1 }}>
            <AnimatedCounter value={perfectCount} duration={300} />
          </div>
          <div style={{ fontSize:10, color:"#3d6050", fontFamily:"'DM Mono',monospace", marginTop:8, letterSpacing:1.5 }}>
            FILMS PARFAITS (λ ≤ 0)
          </div>
        </div>
        <div style={{
          background:"rgba(232,162,69,.04)", border:"1px solid rgba(232,162,69,.12)",
          borderRadius:14, padding:"20px 24px", textAlign:"center",
        }}>
          <div style={{ fontFamily:"'DM Mono',monospace", fontSize:40, fontWeight:500, color:"#e8a245", lineHeight:1 }}>
            <AnimatedCounter value={pct} /><span style={{ fontSize:20 }}>%</span>
          </div>
          <div style={{ fontSize:10, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginTop:8, letterSpacing:1.5 }}>
            PROGRESSION
          </div>
        </div>
      </div>

      {/* Critères actifs */}
      <div style={{
        display:"flex", gap:24, flexWrap:"wrap", justifyContent:"center",
        padding:"16px 24px",
        background:"rgba(255,255,255,.015)", border:"1px solid rgba(255,255,255,.04)",
        borderRadius:12, width:"min(520px,92vw)",
      }}>
        {active.map(c => (
          <div key={c.id} style={{ textAlign:"center" }}>
            <div style={{ fontSize:22 }}>{c.icon}</div>
            <div style={{ fontSize:9, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginTop:5, letterSpacing:1.2 }}>
              {c.label.toUpperCase()}
            </div>
            <div style={{ fontSize:10, color:"#e8a245", fontFamily:"'DM Mono',monospace", marginTop:2 }}>
              {c.kind ? `= ${c.target}` : `${c.op} ${c.target}${c.unit||""}`}
            </div>
          </div>
        ))}
      </div>

      <div style={{ fontFamily:"'DM Mono',monospace", fontSize:11, color:"#3d3020", fontStyle:"italic", textAlign:"center" }}>
        L'interface reste fluide — calcul déporté dans un Web Worker séparé
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 7 — ÉCRAN 3 : RÉSULTATS
───────────────────────────────────────────────────────────────────────────── */
function ScreenResults({ results, histogram, perfectCount, criteria, onNewSearch, onRelax, totalMovies }) {
  const [compareMode,   setCompareMode]   = useState(false);
  const [selected,      setSelected]      = useState([]);
  const [showAllFilms,  setShowAllFilms]  = useState(false);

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

      {/* Top bar */}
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
            cursor:"pointer",
          }}
          onMouseEnter={e => e.currentTarget.style.color="#e8a245"}
          onMouseLeave={e => e.currentTarget.style.color="#7a6a4f"}
        >← NOUVELLE RECHERCHE</button>

        <div style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color:"#5a4a30" }}>
          {criteria.filter(c=>c.active).map(c=>`${c.icon} ${c.label} ${c.kind?"=":c.op} ${c.target}${c.unit||""}`).join("  ·  ")}
        </div>

        <div style={{ display:"flex", gap:10, alignItems:"center" }}>
          <span style={{ fontFamily:"'DM Mono',monospace", fontSize:12, color: perfectCount>0 ? "#27ae60":"#7a6a4f" }}>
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
              cursor:"pointer",
            }}
          >⚖ {compareMode ? "COMPARER ▸" : "MODE COMPARAISON"}</button>
        </div>
      </div>

      {/* Panneau comparaison */}
      {compareMode && selected.length === 2 && (
        <div className="fade-in" style={{
          background:"rgba(232,162,69,.04)", border:"1px solid rgba(232,162,69,.15)",
          borderRadius:14, padding:"22px 26px", marginBottom:28,
        }}>
          <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:18, letterSpacing:2, color:"#e8a245", marginBottom:18 }}>
            COMPARAISON CÔTE À CÔTE
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:20 }}>
            {selected.map((film) => (
              <div key={film.TitleId} style={{ background:"rgba(0,0,0,.3)", borderRadius:10, padding:16 }}>
                <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:16, color:"#f0e4c8", marginBottom:10 }}>
                  {film.title}
                </div>
                <LambdaBadge value={film.lambda} size="md" />
                <div style={{ marginTop:12, display:"flex", flexDirection:"column", gap:6 }}>
                  {criteria.filter(c=>c.active).map(c => (
                    <BreakdownRow key={c.id} bd={film.breakdown?.[c.id]} isWorst={false} />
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
        <div style={{ fontSize:12, color:"#5a4a30", textAlign:"center", fontFamily:"'DM Mono',monospace", marginBottom:16, fontStyle:"italic" }}>
          Cliquez sur {2-selected.length} film{2-selected.length>1?"s":""} ci-dessous pour les comparer
        </div>
      )}

      {/* Alerte aucun parfait */}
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
              color:"#e8a245", fontFamily:"'DM Mono',monospace", fontSize:12, cursor:"pointer",
            }}
          >↺ RELAXE MES BUTS</button>
        </div>
      )}

      {/* Film gagnant */}
      {winner && (
        <div className="fade-up" style={{ marginBottom:20 }}>
          <FilmCard
            film={winner} rank={0} criteria={criteria}
            compareMode={compareMode} isSelected={isSelected(winner)}
            onSelect={handleSelect} defaultOpen={true}
          />
        </div>
      )}

      {/* Finalistes */}
      {runners.length > 0 && (
        <div className="fade-up-2">
          <div style={{ fontSize:11, color:"#5a4a30", letterSpacing:2, fontFamily:"'DM Mono',monospace", marginBottom:12, marginTop:8 }}>
            FINALISTES
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:24 }}>
            {runners.map((m, i) => (
              <FilmCard key={m.TitleId} film={m} rank={i+1} criteria={criteria}
                compareMode={compareMode} isSelected={isSelected(m)} onSelect={handleSelect} />
            ))}
          </div>
        </div>
      )}

      {/* Autres résultats */}
      {others.length > 0 && (
        <div className="fade-up-3">
          <button
            onClick={() => setShowAllFilms(s => !s)}
            style={{
              width:"100%", padding:"10px",
              background:"transparent", border:"1px solid #3d3020",
              borderRadius:8, color:"#5a4a30",
              fontFamily:"'DM Mono',monospace", fontSize:12, letterSpacing:1,
              marginBottom:12, cursor:"pointer",
            }}
          >
            {showAllFilms ? "▲ MASQUER" : `▼ VOIR ${others.length} AUTRES RÉSULTATS`}
          </button>
          {showAllFilms && (
            <div style={{ display:"flex", flexDirection:"column", gap:8, marginBottom:24 }}>
              {others.map((m) => (
                <div
                  key={m.TitleId}
                  onClick={() => compareMode && handleSelect(m)}
                  style={{
                    display:"flex", alignItems:"center", justifyContent:"space-between",
                    background:"rgba(255,255,255,.015)",
                    border:`1px solid ${isSelected(m) ? "#e8a245":"rgba(255,255,255,.04)"}`,
                    borderRadius:8, padding:"10px 16px",
                    cursor: compareMode ? "pointer":"default",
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

      {/* Histogramme */}
      {histogram.length > 0 && (
        <div className="fade-up-3" style={{
          background:"rgba(255,255,255,.018)", border:"1px solid rgba(255,255,255,.05)",
          borderRadius:14, padding:"24px 26px", marginBottom:28,
        }}>
          <div style={{ fontFamily:"'Bebas Neue',sans-serif", fontSize:18, letterSpacing:2, color:"#e8a245", marginBottom:4 }}>
            DISTRIBUTION DES λ
          </div>
          <div style={{ fontSize:12, color:"#5a4a30", fontFamily:"'DM Mono',monospace", marginBottom:20 }}>
            Répartition de l'écart au but · {totalMovies.toLocaleString("fr-FR")} films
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

          <div style={{ display:"flex", gap:20, marginTop:12, flexWrap:"wrap" }}>
            {[
              { label:"Parfait (λ≤0)",  color:"#27ae60" },
              { label:"Bon (λ≤.15)",    color:"#52c77d" },
              { label:"Moyen (λ≤.4)",   color:"#e8a245" },
              { label:"Éloigné (λ>.4)", color:"#c0392b" },
            ].map(item => (
              <div key={item.label} style={{ display:"flex", alignItems:"center", gap:6, fontSize:11, color:"#7a6a4f", fontFamily:"'DM Mono',monospace" }}>
                <div style={{ width:10, height:10, background:item.color, borderRadius:2 }}/>
                {item.label}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Explication */}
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
          Le film avec le λ minimum est la solution optimale.{" "}
          La <strong style={{ color:"#c0392b" }}>contrainte active</strong> est le critère qui maximise λ —
          c'est lui qui indique la principale source de déception.
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   SECTION 8 — COMPOSANT RACINE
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

  const totalMovies = MOVIES.length;

  /* Styles globaux */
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

    workerRef.current?.terminate();

    const blob   = new Blob([WORKER_SRC], { type:"application/javascript" });
    const url    = URL.createObjectURL(blob);
    const worker = new Worker(url);
    workerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, pct, perfectCount: pc, results: res, histogram: hist } = e.data;
      if (type === "progress") {
        setProgress(pct);
        setPerfectCount(pc);
      } else if (type === "done") {
        setResults(res);
        setHistogram(hist);
        setPerfectCount(pc);
        setProgress(1);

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

    worker.postMessage({ movies: MOVIES, criteria });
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

  useEffect(() => () => workerRef.current?.terminate(), []);

  return (
    <div style={{ minHeight:"100vh", background:"#13100a", color:"#f0e4c8" }}>
      {screen === "setup" && (
        <ScreenSetup
          criteria={criteria} setCriteria={setCriteria}
          onLaunch={launchSearch}
          history={history} relaxed={relaxed}
          totalMovies={totalMovies}
        />
      )}
      {screen === "computing" && (
        <ScreenComputing
          progress={progress} perfectCount={perfectCount}
          criteria={criteria} totalMovies={totalMovies}
        />
      )}
      {screen === "results" && (
        <ScreenResults
          results={results} histogram={histogram}
          perfectCount={perfectCount} criteria={criteria}
          onNewSearch={() => setScreen("setup")}
          onRelax={handleRelax}
          totalMovies={totalMovies}
        />
      )}
    </div>
  );
}