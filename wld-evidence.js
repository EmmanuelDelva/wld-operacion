/* WLD Operación — panel de evidencia experimental, lectura local exclusivamente. */
(function(root){
"use strict";
const SCHEMA="wld-research-efficiency-v1";
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
function validate(x){
  if(!x||x.schema!==SCHEMA||x.mode!=="RESEARCH_ONLY"||x.canonical_ev!==null||x.canonical_status!=="INSUFFICIENT_DATA")throw Error("Archivo no compatible con evidencia experimental.");
  if(typeof x.source_version!=="string"||x.source_version.length>100||!/^[a-f0-9]{64}$/i.test(x.source_sha256)||!finite(Date.parse(x.as_of)))throw Error("Procedencia incompleta.");
  function group(g){
    if(!g||!integer(g.n)||g.n<1||!integer(g.positive)||!integer(g.loss)||g.positive+g.loss>g.n)throw Error("Muestra no válida.");
    for(const k of ["ev","mean_win_R","mean_loss_R","mean_mae_R","mean_mfe_R","mean_gross_R","mean_fee_R","mean_funding_credit_R","entry_gap_adverse_R_median"])if(!finite(g[k]))throw Error("Métrica ausente: "+k);
    if(Math.abs(g.ev-(g.mean_gross_R-g.mean_fee_R+g.mean_funding_credit_R))>1e-6||Math.abs(g.ev-(g.positive*g.mean_win_R+g.loss*g.mean_loss_R)/g.n)>1e-6)throw Error("Expectativa no reconcilia.");
    if(!g.tp_counts||![1,2,3].every(i=>integer(g.tp_counts[i])&&g.tp_counts[i]<=g.n)||g.tp_counts[3]>g.tp_counts[2]||g.tp_counts[2]>g.tp_counts[1])throw Error("Objetivos no reconcilian.");
    if(!integer(g.mfe_ge_1R)||!integer(g.mfe_ge_1R_net_nonpositive)||g.mfe_ge_1R>g.n||g.mfe_ge_1R_net_nonpositive>g.mfe_ge_1R)throw Error("Excursiones no válidas.");
    return g;
  }
  group(x.total);group(x.oos_chronological);
  if(x.oos_chronological.n>x.total.n||!Array.isArray(x.histogram)||x.histogram.length>30||!x.histogram.every(b=>b&&typeof b.label==="string"&&b.label.length<=30&&integer(b.n))||x.histogram.reduce((s,b)=>s+b.n,0)!==x.total.n)throw Error("Distribución no reconcilia.");
  return x;
}
const fmt=x=>Number(x).toFixed(3)+" R";
function mount(host){
 if(!host||host.dataset.mounted)return;
 host.dataset.mounted="1";
 function el(tag,t){const n=document.createElement(tag);if(t!=null)n.textContent=t;return n;}
 const detail=el("details");detail.className="card";detail.style.padding="12px 14px";
 const title=el("summary","Laboratorio WLD · evidencia experimental");title.style.fontWeight="750";detail.append(title);
 const note=el("p","Importa phase5_efficiency.json desde tu Drive/Archivos. El archivo se procesa únicamente aquí; no se envía, almacena ni usa para señales, sizing o alertas. EV canónico: insuficiente.");note.className="sub";detail.append(note);
 const input=el("input");input.type="file";input.accept=".json,application/json";input.setAttribute("aria-label","Importar evidencia WLD en JSON");
 const clear=el("button","Quitar evidencia");clear.className="sec";clear.style.marginTop="6px";
 const result=el("div");result.setAttribute("aria-live","polite");result.style.marginTop="10px";
 detail.append(input,clear,result);host.append(detail);
 let generation=0;
 function render(x){
   result.replaceChildren();
   const g=x.total,o=x.oos_chronological;
   const warning=el("p","INVESTIGACIÓN · NO OPERABLE · no es rendimiento de cuenta ni validación canónica.");warning.style.color="var(--warn)";warning.style.fontWeight="700";result.append(warning);
   const provenance=el("p",x.source_version+" · corte "+x.as_of+" · SHA-256 declarado "+x.source_sha256.slice(0,12)+"… (no verificado por la app)");provenance.className="sub";result.append(provenance);
   function row(label,val){const r=el("div");r.className="kv";const k=el("span",label),v=el("span",val);k.className="k";v.className="v mono";r.append(k,v);result.append(r);}
   row("Simulaciones",String(g.n));row("EV neto",fmt(g.ev));row("EV tramo cronológico ("+o.n+")",fmt(o.ev));row("Aciertos", (100*g.positive/g.n).toFixed(1)+" %");row("Ganancia / pérdida media",fmt(g.mean_win_R)+" / "+fmt(g.mean_loss_R));row("MFE / MAE media",fmt(g.mean_mfe_R)+" / "+fmt(g.mean_mae_R));row("TP1 / TP2 / TP3", [1,2,3].map(i=>g.tp_counts[i]).join(" / "));row("MFE ≥1R sin ganancia neta",String(g.mfe_ge_1R_net_nonpositive));row("Desviación adversa mediana",fmt(g.entry_gap_adverse_R_median));
   const h=el("p","Distribución de R neto");h.style.fontWeight="700";result.append(h);
   for(const b of x.histogram){const r=el("div");r.style.cssText="display:grid;grid-template-columns:82px 1fr 32px;align-items:center;gap:7px;font-size:12px;margin:5px 0";const track=el("div");track.style.cssText="background:var(--line);height:8px;border-radius:5px;overflow:hidden";const bar=el("div");bar.style.cssText="height:100%;background:var(--acc)";bar.style.width=(100*b.n/g.n)+"%";track.append(bar);r.append(el("span",b.label),track,el("span",String(b.n)));result.append(r);}
   const lim=el("p","MAE/MFE son envolventes de vela; el tramo cronológico ya fue examinado. No se infieren fills ni se promociona el modelo. Sin asesoría financiera.");lim.className="sub";result.append(lim);
 }
 input.addEventListener("change",async()=>{const mine=++generation;const f=input.files&&input.files[0];if(!f)return;try{if(f.size>1024*1024)throw Error("Archivo superior a 1 MB.");const x=validate(JSON.parse(await f.text()));if(mine===generation)render(x);}catch(e){if(mine===generation)result.replaceChildren(el("p","No importado: "+String(e.message).slice(0,200)));}});
 clear.addEventListener("click",()=>{generation++;input.value="";result.replaceChildren();});
}
if(typeof module==="object"&&module.exports)module.exports={validate};
else if(typeof document!=="undefined"){const run=()=>mount(document.getElementById("wld-evidence"));if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run,{once:true});else run();}
})(typeof globalThis!=="undefined"?globalThis:this);
