/* Rutea · Planea tu viaje. Vive tu camino.
   Versión pública client-side: el navegador consulta APIs públicas en vivo.
   Fuentes: Nominatim y Overpass (OpenStreetMap), OSRM, Open-Meteo, Wikipedia. */
"use strict";

/* ============ Cálculos puros (probados con node) ============ */
const LEVELS = {
  economico: { nombre: "Económico", comida: 250, diversion: 150, hospedaje: 700 },
  moderado:  { nombre: "Moderado",  comida: 400, diversion: 300, hospedaje: 1100 },
  comodo:    { nombre: "Cómodo",    comida: 650, diversion: 550, hospedaje: 2000 },
  premium:   { nombre: "Premium",   comida: 1000, diversion: 900, hospedaje: 3500 }
};
const CARS = {
  compacto: { nombre: "Compacto", rend: 17 },
  sedan:    { nombre: "Sedán", rend: 13 },
  suv:      { nombre: "SUV", rend: 10 },
  pickup:   { nombre: "Pickup", rend: 9 },
  moto:     { nombre: "Moto", rend: 28 }
};
function round10(x){ return Math.round(x / 10) * 10; }
function calcBudget(inp){
  const dist = Math.max(0, Number(inp.distanciaKm) || 0);
  const rendBase = Math.max(1, Number(inp.rendimiento) || 17);
  const rendEf = inp.aire ? rendBase * 0.90 : rendBase;
  const kmTotales = dist * (inp.idaYVuelta ? 2 : 1) * (1 + (Number(inp.desviosPct) || 0) / 100);
  const litros = rendEf > 0 ? kmTotales / rendEf : 0;
  const gasolina = litros * (Number(inp.precioLitro) || 0);
  const casetas = (Number(inp.casetasIda) || 0) * (inp.idaYVuelta ? 2 : 1);
  const transporte = gasolina + casetas;
  const dias = Math.max(1, Number(inp.dias) || 1);
  const personas = Math.max(1, Number(inp.personas) || 1);
  const niv = LEVELS[inp.nivel] || LEVELS.moderado;
  const ov = inp.overrides || {};
  const hospedaje = ov.hospedaje != null ? Number(ov.hospedaje) : niv.hospedaje * Math.max(0, dias - 1);
  const comidaPP = ov.comida != null ? Number(ov.comida) : niv.comida * dias;
  const diversionPP = ov.diversion != null ? Number(ov.diversion) : niv.diversion;
  const extras = ov.extras != null ? Number(ov.extras) : 0;
  const split = inp.split || { transporte:true, hospedaje:true, comida:false, diversion:false, extras:true };
  let compartido = 0, personalPP = 0;
  if (split.transporte) compartido += transporte; else personalPP += transporte;
  if (split.hospedaje) compartido += hospedaje; else personalPP += hospedaje;
  if (split.comida) compartido += comidaPP * personas; else personalPP += comidaPP;
  if (split.diversion) compartido += diversionPP * personas; else personalPP += diversionPP;
  if (split.extras) compartido += extras; else personalPP += extras / personas;
  const pp = compartido / personas + personalPP;
  const colchon = Number(inp.colchonPct) || 0;
  const llevar = round10(pp * (1 + colchon / 100));
  const total = compartido + personalPP * personas;
  return { kmTotales, litros, gasolina, casetas, transporte, hospedaje, comidaPP, diversionPP, extras,
           compartido, personalPP, pp, llevar, total, rendEf };
}
function haversineKm(a, b){
  const R = 6371, r = Math.PI / 180;
  const dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  const h = Math.sin(dLa/2)**2 + Math.cos(a.lat*r) * Math.cos(b.lat*r) * Math.sin(dLo/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function settleDebts(expenses, people){
  const bal = {}; people.forEach(p => bal[p.id] = 0);
  expenses.forEach(e => {
    const parts = e.participantes && e.participantes.length ? e.participantes : people.map(p => p.id);
    const share = e.monto / parts.length;
    if (bal[e.pagador] != null) bal[e.pagador] += e.monto;
    parts.forEach(id => { if (bal[id] != null) bal[id] -= share; });
  });
  const name = id => (people.find(p => p.id === id) || {}).nombre || id;
  const debtors = [], creditors = [];
  Object.keys(bal).forEach(id => {
    const v = Math.round(bal[id] * 100) / 100;
    if (v < -0.01) debtors.push({ id, amt: -v });
    else if (v > 0.01) creditors.push({ id, amt: v });
  });
  debtors.sort((a,b) => b.amt - a.amt); creditors.sort((a,b) => b.amt - a.amt);
  const pays = []; let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length){
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    if (pay > 0.01) pays.push({ de: name(debtors[i].id), para: name(creditors[j].id), monto: Math.round(pay) });
    debtors[i].amt -= pay; creditors[j].amt -= pay;
    if (debtors[i].amt <= 0.01) i++;
    if (creditors[j].amt <= 0.01) j++;
  }
  return pays;
}
if (typeof module !== "undefined" && module.exports){
  module.exports = { calcBudget, haversineKm, settleDebts, LEVELS, CARS, round10 };
}

/* ============ Estado ============ */
const LS_KEY = "rutea-v1", LS_SAVED = "rutea-saved-v1";
function freshState(){
  return {
    tab: "viaje",
    origen: null, destino: null, origenTxt: "", destinoTxt: "",
    fecha: "", dias: 2, salidaHora: "07:00", regresoHora: "16:00",
    modo: "compartido",
    personas: [{id:"p1",nombre:"Persona 1"},{id:"p2",nombre:"Persona 2"}],
    nivel: "moderado", auto: "compacto", rendimiento: 17, aire: true,
    precioLitro: 23.69, casetasIda: 0, casetasOficial: 0, casetasGoogle: 0, casetasGoogleUsar: false, gKey: "", idaYVuelta: true, desviosPct: 12, colchonPct: 10,
    split: { transporte:true, hospedaje:true, comida:false, diversion:false, extras:true },
    overrides: {}, presVista: "grupo", miPersona: "p1",
    ruta: null, rutaEstimada: false,
    lugares: [], lugaresFuente: "", casetasRuta: [], gasolineras: [],
    seleccion: [], votos: {}, votante: "p1",
    itinerario: null,
    gastos: [], checks: {}, packChecks: {},
    clima: null, sugerencias: null, sugPresupuesto: 2000, sugDias: 2
  };
}
let S = freshState();
try { const raw = localStorage.getItem(LS_KEY); if (raw) S = Object.assign(freshState(), JSON.parse(raw)); } catch(e){}
function save(){ try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch(e){} }
function savedTrips(){ try { return JSON.parse(localStorage.getItem(LS_SAVED) || "[]"); } catch(e){ return []; } }
function setSavedTrips(list){ try { localStorage.setItem(LS_SAVED, JSON.stringify(list)); } catch(e){} }

/* ============ Utilidades ============ */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = x => "$" + Math.round(Number(x) || 0).toLocaleString("es-MX");
const fmtMin = m => { m = Math.round(m); if (m < 60) return m + " min"; const h = Math.floor(m/60), r = m % 60; return h + " h" + (r ? " " + r + " min" : ""); };
const fmtHora = mins => { mins = ((Math.round(mins) % 1440) + 1440) % 1440; const h = Math.floor(mins/60), m = mins % 60; return String(h).padStart(2,"0") + ":" + String(m).padStart(2,"0"); };
const parseHora = s => { const p = String(s || "07:00").split(":"); return (Number(p[0])||0) * 60 + (Number(p[1])||0); };
const uid = () => "x" + Math.random().toString(36).slice(2, 9);
function banner(msg, kind){
  const b = $("#banner"); if (!b) return;
  if (!msg){ b.hidden = true; b.textContent = ""; return; }
  b.hidden = false; b.className = "banner" + (kind ? " " + kind : ""); b.textContent = msg;
  window.scrollTo({ top: 0, behavior: "smooth" });
}
async function fetchJSON(url, opts, retries){
  retries = retries == null ? 1 : retries;
  let err;
  for (let i = 0; i <= retries; i++){
    try {
      const r = await fetch(url, opts);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch(e){ err = e; if (i < retries) await new Promise(res => setTimeout(res, 700)); }
  }
  throw err;
}
function budgetInput(){
  return {
    distanciaKm: S.ruta ? S.ruta.km : 0,
    idaYVuelta: S.idaYVuelta, desviosPct: S.desviosPct,
    rendimiento: S.rendimiento, aire: S.aire, precioLitro: S.precioLitro,
    casetasIda: S.casetasIda, dias: S.dias, personas: S.modo === "solo" ? 1 : S.personas.length,
    nivel: S.nivel, overrides: S.overrides, split: S.split, colchonPct: S.colchonPct
  };
}
function budget(){ return calcBudget(budgetInput()); }
function peopleList(){ return S.modo === "solo" ? [{id:"p1", nombre:"Yo"}] : S.personas; }

/* Respaldo curado mínimo: SOLO si las APIs en vivo fallan (con aviso visible). */
const FALLBACK = {
  taxco: [
    { nombre:"Iglesia de Santa Prisca", cat:"imperdible", lat:18.5566, lon:-99.6053, mins:60, costo:25, hora:"manana", desc:"Templo barroco de cantera rosa, símbolo de Taxco." },
    { nombre:"Teleférico y Cristo Monumental", cat:"imperdible", lat:18.5660, lon:-99.6100, mins:90, costo:120, hora:"tarde", desc:"Vista panorámica de Taxco desde el cerro." },
    { nombre:"Museo Guillermo Spratling", cat:"museo", lat:18.5555, lon:-99.6045, mins:45, costo:50, hora:"manana", desc:"Platería y arte prehispánico." },
    { nombre:"Pozas Azules (Atzala)", cat:"naturaleza", lat:18.6120, lon:-99.5690, mins:120, costo:80, hora:"mediodia", desc:"Pozas de agua azul turquesa para nadar." },
    { nombre:"Grutas de Cacahuamilpa", cat:"naturaleza", lat:18.6700, lon:-99.5100, mins:150, costo:150, hora:"manana", desc:"Cavernas enormes con formaciones de roca." }
  ]
};

/* ============ Navegación ============ */
const TABS = [
  ["viaje","🧭","Viaje"],["mapa","🗺️","Mapa"],["presupuesto","💰","Presupuesto"],
  ["itinerario","📅","Itinerario"],["hoy","🚗","Hoy"],["mas","✨","Más"]
];
function renderTabs(){
  $("#tabbar").innerHTML = TABS.map(t =>
    `<button type="button" data-tab="${t[0]}" class="${S.tab===t[0]?"sel":""}" aria-current="${S.tab===t[0]}"><span class="ic">${t[1]}</span>${S.tab===t[0]?"✓ ":""}${t[2]}</button>`).join("");
  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; save(); render(); });
}
function optBtn(group, val, label, cur){
  return `<button type="button" class="opt ${cur===val?"sel":""}" data-opt="${group}" data-val="${val}">${cur===val?"✓ ":""}${label}</button>`;
}
function bindOpts(scope){
  scope.querySelectorAll("[data-opt]").forEach(b => b.onclick = () => {
    const g = b.dataset.opt, v = b.dataset.val;
    if (g === "nivel") S.nivel = v;
    if (g === "modo"){ S.modo = v; }
    if (g === "auto"){ S.auto = v; S.rendimiento = CARS[v].rend; }
    if (g === "dias") S.dias = Number(v);
    save(); render();
  });
}

/* ============ Buscador de lugares (Nominatim en vivo) ============ */
function placeField(id, label, which){
  const cur = which === "origen" ? S.origen : S.destino;
  const txt = which === "origen" ? S.origenTxt : S.destinoTxt;
  return `<label class="lbl" for="${id}">${label}</label>
  <div class="searchbox">
    <input class="inp" id="${id}" type="text" autocomplete="off" placeholder="Escribe un pueblo, ciudad o lugar de México…"
      value="${esc(cur ? cur.nombre : txt)}" data-which="${which}">
    <div class="suggest" id="${id}-sug" hidden></div>
  </div>
  ${cur ? `<p class="mut">✓ ${esc(cur.nombre)} · ${cur.lat.toFixed(4)}, ${cur.lon.toFixed(4)}</p>` : ""}`;
}
function bindSearch(id, which){
  const input = document.getElementById(id), box = document.getElementById(id + "-sug");
  if (!input) return;
  let timer = null;
  input.addEventListener("input", () => {
    const q = input.value.trim();
    if (which === "origen") S.origenTxt = q; else S.destinoTxt = q;
    clearTimeout(timer);
    if (q.length < 3){ box.hidden = true; return; }
    timer = setTimeout(async () => {
      try {
        const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=mx&accept-language=es&q=" + encodeURIComponent(q);
        const res = await fetchJSON(url, { headers: { "Accept": "application/json" } });
        if (!res.length){ box.innerHTML = `<button type="button" disabled>Sin resultados en México para «${esc(q)}»</button>`; box.hidden = false; return; }
        box.innerHTML = res.map((r, i) => `<button type="button" data-i="${i}">${esc(r.name || r.display_name.split(",")[0])}<small>${esc(r.display_name)}</small></button>`).join("");
        box.hidden = false;
        box.querySelectorAll("[data-i]").forEach(b => b.onclick = () => {
          const r = res[Number(b.dataset.i)];
          const place = { nombre: (r.name || r.display_name.split(",")[0]).trim(), completo: r.display_name, lat: Number(r.lat), lon: Number(r.lon) };
          if (which === "origen"){ S.origen = place; S.origenTxt = place.nombre; } else { S.destino = place; S.destinoTxt = place.nombre; }
          S.ruta = null; S.lugares = []; S.itinerario = null; S.clima = null;
          box.hidden = true; save(); render();
          if (S.origen && S.destino) planRoute();
        });
      } catch(e){
        box.innerHTML = `<button type="button" disabled>Sin conexión con el buscador. Revisa tu internet e inténtalo otra vez.</button>`; box.hidden = false;
      }
    }, 450);
  });
  input.addEventListener("blur", () => setTimeout(() => { box.hidden = true; }, 250));
}
async function useMyLocation(which){
  if (!navigator.geolocation){ banner("Tu navegador no permite ubicación. Escribe tu lugar a mano.", "err"); return; }
  banner("Buscando tu ubicación…");
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    let nombre = "Mi ubicación";
    try {
      const r = await fetchJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=es`);
      if (r && r.display_name) nombre = (r.name || r.display_name.split(",")[0]).trim();
    } catch(e){}
    const place = { nombre, completo: nombre, lat, lon };
    if (which === "origen"){ S.origen = place; S.origenTxt = nombre; } else { S.destino = place; S.destinoTxt = nombre; }
    S.ruta = null; save(); banner("Ubicación lista: " + nombre, "ok"); render();
    if (S.origen && S.destino) planRoute();
  }, () => banner("No se pudo obtener tu ubicación. Revisa el permiso de ubicación o escribe tu lugar.", "err"), { timeout: 12000 });
}

/* ============ Pestaña Viaje ============ */
function viewViaje(){
  const b = budget();
  const saved = savedTrips();
  const personasHtml = S.modo === "solo"
    ? `<p class="mut">Viajas solo: todo el presupuesto es para ti.</p>`
    : `<div class="step"><button type="button" id="pMinus" aria-label="Menos personas">−</button><input class="inp" id="pCount" type="number" inputmode="numeric" min="1" max="12" value="${S.personas.length}" aria-label="Número de personas" style="width:72px;text-align:center"><button type="button" id="pPlus" aria-label="Más personas">+</button><span class="mut">personas (escribe el número o usa + y −)</span></div>
       ${S.personas.map((p,i) => `<label class="lbl" for="pn${i}">Nombre ${i+1}</label><input class="inp" id="pn${i}" data-pname="${p.id}" value="${esc(p.nombre)}" maxlength="24">`).join("")}`;
  return `
  <section class="card accent">
    <h2 class="sec">🧭 Crear viaje</h2>
    ${placeField("inOrigen","¿De dónde sales?","origen")}
    <div style="margin-top:8px"><button class="btn small" type="button" id="locOrigen">📍 Usar mi ubicación</button></div>
    ${placeField("inDestino","¿A dónde vas?","destino")}
    <div style="margin-top:8px"><button class="btn small" type="button" id="locDestino">📍 Usar mi ubicación</button></div>
    <div class="grid2">
      <div><label class="lbl" for="fecha">Fecha de salida</label><input class="inp" id="fecha" type="date" value="${esc(S.fecha)}"></div>
      <div><label class="lbl">Días de viaje</label><div class="opts">${[1,2,3,4,5].map(d => optBtn("dias", String(d), d + (d===1?" día":" días"), String(S.dias))).join("")}</div></div>
    </div>
    <label class="lbl">¿Solo o compartido?</label>
    <div class="opts">${optBtn("modo","solo","Solo yo",S.modo)}${optBtn("modo","compartido","Compartido",S.modo)}</div>
    ${personasHtml}
    <label class="lbl">Nivel de presupuesto</label>
    <div class="opts">${Object.keys(LEVELS).map(k => optBtn("nivel", k, LEVELS[k].nombre, S.nivel)).join("")}</div>
    <label class="lbl">Tu auto</label>
    <div class="opts">${Object.keys(CARS).map(k => optBtn("auto", k, CARS[k].nombre, S.auto)).join("")}</div>
    <div class="grid3">
      <div><label class="lbl" for="rend">Rendimiento km/L</label><input class="inp" id="rend" type="number" min="3" max="60" step="0.1" value="${S.rendimiento}"></div>
      <div><label class="lbl" for="precio">Gasolina $/L</label><input class="inp" id="precio" type="number" min="1" step="0.01" value="${S.precioLitro}"></div>
      <div><label class="lbl" for="casetas">Casetas ida $</label><input class="inp" id="casetas" type="number" min="0" step="1" value="${S.casetasIda}"></div>
    </div>
    <p class="mut">Precio de referencia: Magna $23.69/L (promedio nacional, 9-dic-2026). Ajústalo al precio de tu gasolinera.</p>
    ${S.casetasRuta.length ? `<div class="card" style="margin:8px 0"><strong>🛣️ Tu ruta tiene ${S.casetasRuta.length} caseta(s)</strong>
      <p class="mut" style="margin:4px 0">Aquí está cada una: dónde queda y cuánto cobra. Las marcadas <strong>«Tarifa publicada»</strong> usan el precio oficial publicado de esa plaza (tarifas vigentes desde el 30-nov-2026; es la tarifa de paso completo: si entras o sales a media autopista, la plaza puede cobrar menos); las <strong>«Estimada»</strong> son un cálculo por distancia (≈$2/km) y <strong>no son seguras</strong>: el cobro real puede variar. Para el total seguro, confírmalo en la <a href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">herramienta oficial de la SICT</a> y escribe ese total abajo: ese manda sobre todo.</p>
      ${S.casetasRuta.map((c,i) => `<div class="row"><span>${i+1}. ${esc(c.nombre)}<br><span class="mut">${c.kmRuta != null ? "km " + c.kmRuta + " de tu ruta" : ""}${c.cercaDe ? " · cerca de " + esc(c.cercaDe) : ""}${c.corredor ? " · " + esc(c.corredor) : ""} · ${tollKind(c)}</span></span><span><b>${money(tollEffective(c))}</b> $ <input class="inp" data-toll="${i}" type="number" min="0" step="1" value="${c.monto || ""}" placeholder="${tollEffective(c)}" style="width:80px;display:inline-block" aria-label="Costo real de ${esc(c.nombre)}"></span></div>`).join("")}
      <div class="row"><span>Total de ida ${Number(S.casetasOficial) > 0 ? "(oficial SICT)" : "(con estimaciones)"}</span><b>${money(S.casetasIda)}</b></div>
      <div class="row"><span class="mut">De ese total: tarifas publicadas ${money(S.casetasRuta.filter(c => tollKind(c).startsWith("Tarifa")).reduce((a,c) => a + tollEffective(c), 0))} · estimadas ${money(S.casetasRuta.filter(c => tollKind(c) === "Estimada").reduce((a,c) => a + tollEffective(c), 0))}</span></div>
      <label class="lbl" for="sictTotal">Total oficial de la SICT, ida $ (opcional, manda sobre las estimaciones)</label>
      <input class="inp" id="sictTotal" type="number" min="0" step="1" value="${S.casetasOficial || ""}" placeholder="Ej. 486">
      <div style="margin-top:8px;display:flex;gap:7px;flex-wrap:wrap">
        <a class="btn small primary" href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">Verificar en la página oficial (SICT) ↗</a>
        ${S.gKey ? `<button class="btn small" type="button" id="btnGoogleTolls">Consultar estimado de Google</button>` : ""}
      </div>
      ${S.casetasGoogle > 0 ? `<div class="row"><span>Google estima <b>${money(S.casetasGoogle)}</b> de casetas (aproximado, según Google)</span><button class="btn small ${S.casetasGoogleUsar ? "" : "primary"}" type="button" id="btnUseGoogle">${S.casetasGoogleUsar ? "✓ Usando el de Google (quitar)" : "Usar este total"}</button></div>` : (S.gKey ? `<p class="mut">Con tu clave de Google, Rutea le pide a Google su estimado de casetas de esta ruta. También es aproximado.</p>` : `<p class="mut">¿Quieres otro estimado? Con una clave de Google Maps (Routes API) Rutea puede pedirle a Google su estimado de casetas. Pégala en <strong>Más → Ayuda y ajustes</strong>. Sin clave, Rutea usa tarifas publicadas y su cálculo por distancia.</p>`)}
      <p class="mut">Recuerda: todo precio de casetas aquí es un <strong>aproximado</strong>. Si quieres verificar el cobro seguro, ve a la página oficial de la SICT con el botón de arriba.</p>
    </div>` : (S.ruta ? `<p class="mut">🛣️ No detectamos casetas en esta ruta: puede ser carretera libre. Si sabes que hay casetas, escribe el total de ida arriba y confírmalo en la <a href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">SICT</a>.</p>` : `<p class="mut">🛣️ Al calcular tu ruta, Rutea detecta las casetas de tu carretera en orden y te deja poner el costo de cada una.</p>`)}
    <label class="switch"><input type="checkbox" id="aire" ${S.aire?"checked":""}> Uso aire acondicionado (gasta ~10% más)</label>
    <label class="switch"><input type="checkbox" id="redondo" ${S.idaYVuelta?"checked":""}> Ida y vuelta</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
      <button class="btn primary" type="button" id="btnRuta" ${S.origen && S.destino ? "" : "disabled"}>Calcular ruta y lugares</button>
      <button class="btn" type="button" id="btnGuardar">Guardar viaje</button>
      <button class="btn" type="button" id="btnNuevo">Nuevo viaje</button>
    </div>
    ${!(S.origen && S.destino) ? `<p class="mut">Elige origen y destino para calcular. ¿Sin destino en mente? Ve a <strong>Más → ¿A dónde voy?</strong></p>` : ""}
  </section>
  ${S.ruta ? `<section class="card magenta"><h2 class="sec">🛣️ Tu ruta</h2>
    <div class="kv">
      <span>Distancia por carretera</span><b>${S.ruta.km.toFixed(0)} km</b>
      <span>Tiempo de manejo</span><b>${fmtMin(S.ruta.mins)}</b>
      <span>Casetas en la ruta</span><b>${S.casetasRuta.length ? S.casetasRuta.length + " detectadas" : "—"}</b>
      <span>Gasolina estimada</span><b>${money(b.gasolina)} (${b.litros.toFixed(1)} L)</b>
      <span>Cada quien debería llevar</span><b>${money(b.llevar)}</b>
    </div>
    ${S.rutaEstimada ? `<p class="mut">⚠️ Ruta estimada sin conexión (distancia recta × 1.25). Con internet se calcula la carretera real.</p>` : `<p class="mut">Ruta en vivo: OSRM · Lugares: OpenStreetMap</p>`}
    <div class="map-tools">
      <button class="btn small primary" type="button" data-go="mapa">Ver mapa y lugares</button>
      <button class="btn small" type="button" data-go="presupuesto">Ver presupuesto</button>
      <a class="btn small" href="${gmapsUrl()}" target="_blank" rel="noopener">Navegar en Google Maps</a>
      <a class="btn small" href="${wazeUrl()}" target="_blank" rel="noopener">Navegar en Waze</a>
    </div></section>` : ""}
  ${saved.length ? `<section class="card blue"><h2 class="sec">💾 Viajes guardados</h2>
    ${saved.map((t,i) => `<div class="row"><span><strong>${esc(t.nombre)}</strong><br><small class="mut">${esc(t.fechaTxt || "")}</small></span><span><button class="btn small" type="button" data-load="${i}">Abrir</button> <button class="del" type="button" data-del="${i}">Borrar</button></span></div>`).join("")}
  </section>` : ""}
  <section class="card"><h2 class="sec">❓ Ayuda rápida</h2>
    <p class="mut">1) Escribe tu origen y destino. 2) Toca «Calcular ruta y lugares». 3) En el mapa agrega los lugares que te gusten. 4) En Presupuesto revisa cuánto llevar cada quien. 5) En Itinerario se arma tu día, y en Hoy llevas el viaje en vivo.</p>
    <button class="btn" type="button" id="btnEjemplo">Ver ejemplo Cuautla → Taxco</button>
  </section>`;
}
function bindViaje(){
  bindSearch("inOrigen","origen"); bindSearch("inDestino","destino"); bindOpts(document);
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("change", fn); };
  const locO = $("#locOrigen"); if (locO) locO.onclick = () => useMyLocation("origen");
  const locD = $("#locDestino"); if (locD) locD.onclick = () => useMyLocation("destino");
  on("fecha", e => { S.fecha = e.target.value; S.clima = null; save(); });
  on("rend", e => { S.rendimiento = Number(e.target.value) || S.rendimiento; save(); render(); });
  on("precio", e => { S.precioLitro = Number(e.target.value) || S.precioLitro; save(); render(); });
  on("casetas", e => { S.casetasIda = Number(e.target.value) || 0; save(); render(); });
  document.querySelectorAll("[data-toll]").forEach(inp => inp.addEventListener("change", () => {
    const c = S.casetasRuta[Number(inp.dataset.toll)]; if (!c) return;
    c.monto = Number(inp.value) || 0; applyTollSum(); save(); render();
  }));
  const sict = $("#sictTotal");
  if (sict) sict.addEventListener("change", () => { S.casetasOficial = Number(sict.value) || 0; applyTollSum(); save(); render(); });
  const bgt = $("#btnGoogleTolls"); if (bgt) bgt.onclick = () => googleTolls();
  const bug = $("#btnUseGoogle"); if (bug) bug.onclick = () => { S.casetasGoogleUsar = !S.casetasGoogleUsar; applyTollSum(); save(); render(); };
  on("aire", e => { S.aire = e.target.checked; save(); render(); });
  on("redondo", e => { S.idaYVuelta = e.target.checked; save(); render(); });
  document.querySelectorAll("[data-pname]").forEach(inp => inp.addEventListener("change", () => {
    const p = S.personas.find(x => x.id === inp.dataset.pname); if (p){ p.nombre = inp.value.trim() || p.nombre; save(); }
  }));
  const pm = $("#pMinus"), pp = $("#pPlus");
  const setPeopleCount = (n) => {
    n = Math.max(1, Math.min(12, Math.round(n) || S.personas.length));
    while (S.personas.length < n) S.personas.push({ id: uid(), nombre: "Persona " + (S.personas.length + 1) });
    while (S.personas.length > n) S.personas.pop();
    save(); render();
  };
  if (pm) pm.onclick = () => setPeopleCount(S.personas.length - 1);
  if (pp) pp.onclick = () => setPeopleCount(S.personas.length + 1);
  const pc = $("#pCount");
  if (pc){
    pc.onfocus = () => pc.select();
    pc.onkeydown = (e) => { if (e.key === "Enter"){ e.preventDefault(); pc.blur(); } };
    pc.onchange = () => setPeopleCount(parseInt(pc.value, 10));
  }
  const br = $("#btnRuta"); if (br) br.onclick = () => planRoute();
  const bn = $("#btnNuevo"); if (bn) bn.onclick = newTrip;
  const be = $("#btnEjemplo"); if (be) be.onclick = loadExample;
  const bg = $("#btnGuardar"); if (bg) bg.onclick = saveTrip;
  document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => { S.tab = b.dataset.go; save(); render(); });
  document.querySelectorAll("[data-load]").forEach(b => b.onclick = () => loadTrip(Number(b.dataset.load)));
  document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { const l = savedTrips(); l.splice(Number(b.dataset.del),1); setSavedTrips(l); render(); });
}
function newTrip(){
  const tab = S.tab; S = freshState(); S.tab = tab === "mas" ? "viaje" : tab;
  save(); banner("Viaje nuevo: origen y destino limpios.", "ok"); render();
}
function saveTrip(){
  if (!S.origen || !S.destino){ banner("Primero elige origen y destino para guardar el viaje.", "err"); return; }
  const list = savedTrips();
  list.unshift({ nombre: S.origen.nombre + " → " + S.destino.nombre, fechaTxt: (S.fecha || "Sin fecha") + " · " + S.dias + " día(s)", estado: JSON.parse(JSON.stringify(S)) });
  setSavedTrips(list.slice(0, 20)); banner("Viaje guardado en este dispositivo.", "ok"); render();
}
function loadTrip(i){
  const t = savedTrips()[i]; if (!t) return;
  S = Object.assign(freshState(), t.estado); save(); banner("Viaje cargado: " + t.nombre, "ok"); render();
  if (S.origen && S.destino && !S.ruta) planRoute();
}
function loadExample(){
  S = freshState();
  S.origen = { nombre:"Cuautla", completo:"Cuautla, Morelos, México", lat:18.81262, lon:-98.95557 };
  S.destino = { nombre:"Taxco de Alarcón", completo:"Taxco de Alarcón, Guerrero, México", lat:18.55635, lon:-99.60542 };
  S.origenTxt = "Cuautla"; S.destinoTxt = "Taxco de Alarcón";
  S.dias = 2; S.modo = "compartido";
  S.personas = [{id:"p1",nombre:"Persona 1"},{id:"p2",nombre:"Persona 2"},{id:"p3",nombre:"Persona 3"},{id:"p4",nombre:"Persona 4"}];
  S.nivel = "moderado"; S.auto = "compacto"; S.rendimiento = 17; S.aire = true; S.casetasIda = 180;
  save(); banner("Ejemplo cargado. Calculando ruta en vivo…"); render(); planRoute();
}
function gmapsUrl(){
  if (!S.origen || !S.destino) return "https://www.google.com/maps";
  const wps = S.seleccion.filter(p => p.esEscala).map(p => p.lat + "," + p.lon).join("|");
  return "https://www.google.com/maps/dir/?api=1&origin=" + S.origen.lat + "," + S.origen.lon +
    "&destination=" + S.destino.lat + "," + S.destino.lon + (wps ? "&waypoints=" + encodeURIComponent(wps) : "") + "&travelmode=driving";
}
function wazeUrl(){
  if (!S.destino) return "https://www.waze.com";
  return "https://www.waze.com/ul?ll=" + S.destino.lat + "," + S.destino.lon + "&navigate=yes";
}

/* ============ Ruta y lugares en vivo (OSRM + Overpass) ============ */
async function planRoute(){
  if (!S.origen || !S.destino) return;
  banner("Calculando ruta y buscando lugares en vivo…");
  const stops = S.seleccion.filter(p => p.esEscala);
  const coords = [S.origen, ...stops, S.destino].map(p => p.lon + "," + p.lat).join(";");
  try {
    const r = await fetchJSON("https://router.project-osrm.org/route/v1/driving/" + coords + "?overview=full&geometries=geojson");
    if (!r.routes || !r.routes.length) throw new Error("sin ruta");
    const route = r.routes[0];
    S.ruta = { km: route.distance / 1000, mins: route.duration / 60, geometry: route.geometry.coordinates.map(c => [c[1], c[0]]) };
    S.rutaEstimada = false;
  } catch(e){
    const km = haversineKm(S.origen, S.destino) * 1.25;
    S.ruta = { km, mins: km / 70 * 60, geometry: [[S.origen.lat, S.origen.lon], [S.destino.lat, S.destino.lon]] };
    S.rutaEstimada = true;
    banner("No se pudo consultar la ruta en vivo. Mostrando estimación sin conexión; revisa tu internet y toca «Calcular ruta y lugares» otra vez.", "err");
  }
  save(); render();
  loadPlacesLive();
  googleTolls();
}
function overpassQuery(lat, lon, radius, kinds){
  const around = "(around:" + radius + "," + lat + "," + lon + ")";
  const parts = [];
  if (kinds.includes("atracciones")){
    parts.push(`node["tourism"~"attraction|museum|viewpoint|zoo|theme_park|gallery|artwork"]${around};`);
    parts.push(`way["tourism"~"attraction|museum|viewpoint|zoo|theme_park|gallery"]${around};`);
    parts.push(`node["historic"]${around};`);
    parts.push(`node["natural"~"beach|waterfall|peak|cave_entrance|hot_spring|spring"]${around};`);
    parts.push(`way["leisure"~"park|nature_reserve"]${around};`);
    parts.push(`node["amenity"="place_of_worship"]["wikidata"]${around};`);
  }
  if (kinds.includes("comida")){
    parts.push(`node["amenity"~"restaurant|cafe|marketplace"]["name"]${around};`);
  }
  if (kinds.includes("servicios")){
    parts.push(`node["amenity"="fuel"]${around};`);
    parts.push(`node["amenity"="toilets"]${around};`);
    parts.push(`node["tourism"="viewpoint"]${around};`);
  }
  if (kinds.includes("casetas")){
    parts.push(`node["barrier"="toll_booth"]${around};`);
  }
  return "[out:json][timeout:25];(" + parts.join("") + ");out center tags 120;";
}
async function overpass(lat, lon, radius, kinds){
  const q = overpassQuery(lat, lon, radius, kinds);
  const r = await fetchJSON("https://overpass-api.de/api/interpreter", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(q)
  }, 1);
  return (r.elements || []).map(el => {
    const t = el.tags || {};
    const la = el.lat != null ? el.lat : (el.center && el.center.lat);
    const lo = el.lon != null ? el.lon : (el.center && el.center.lon);
    if (la == null || lo == null) return null;
    return { id: "osm" + el.type + el.id, nombre: t.name || t["name:es"] || "", tags: t, lat: la, lon: lo };
  }).filter(Boolean);
}
const CAT_INFO = {
  museo:      { cat:"museo", mins:75, costo:60, hora:"manana", prio:"si" },
  mirador:    { cat:"naturaleza", mins:30, costo:0, hora:"atardecer", prio:"si" },
  playa:      { cat:"naturaleza", mins:180, costo:50, hora:"mediodia", prio:"imperdible" },
  cascada:    { cat:"naturaleza", mins:120, costo:80, hora:"manana", prio:"imperdible" },
  parque:     { cat:"naturaleza", mins:60, costo:0, hora:"tarde", prio:"si" },
  historico:  { cat:"imperdible", mins:60, costo:50, hora:"manana", prio:"imperdible" },
  templo:     { cat:"imperdible", mins:45, costo:0, hora:"manana", prio:"si" },
  comida:     { cat:"comida", mins:60, costo:200, hora:"mediodia", prio:"si" },
  atraccion:  { cat:"imperdible", mins:90, costo:100, hora:"manana", prio:"imperdible" },
  otro:       { cat:"opcional", mins:45, costo:50, hora:"tarde", prio:"opcional" }
};
function classifyPlace(p){
  const t = p.tags || {};
  let k = "otro";
  if (t.tourism === "museum" || t.tourism === "gallery") k = "museo";
  else if (t.tourism === "viewpoint") k = "mirador";
  else if (t.natural === "beach") k = "playa";
  else if (t.natural === "waterfall" || t.natural === "hot_spring" || t.natural === "spring") k = "cascada";
  else if (t.leisure === "park" || t.leisure === "nature_reserve" || t.natural === "peak" || t.natural === "cave_entrance") k = "parque";
  else if (t.historic) k = "historico";
  else if (t.amenity === "place_of_worship") k = "templo";
  else if (t.amenity === "restaurant" || t.amenity === "cafe" || t.amenity === "marketplace") k = "comida";
  else if (t.tourism) k = "atraccion";
  const info = CAT_INFO[k];
  const wiki = t.wikipedia || t.wikidata || "";
  return {
    id: p.id, nombre: p.nombre || "Lugar sin nombre", lat: p.lat, lon: p.lon,
    cat: info.cat, mins: info.mins, costo: info.costo, hora: info.hora,
    prio: wiki ? "imperdible" : info.prio, wiki, horario: t.opening_hours || "",
    desc: "", foto: "", esEscala: false, desvioKm: 0
  };
}
function sampleRoutePoints(geometry, everyKm){
  if (!geometry || geometry.length < 2) return [];
  const pts = []; let acc = 0;
  for (let i = 1; i < geometry.length; i++){
    const a = { lat: geometry[i-1][0], lon: geometry[i-1][1] }, b = { lat: geometry[i][0], lon: geometry[i][1] };
    acc += haversineKm(a, b);
    if (acc >= everyKm){ pts.push(b); acc = 0; }
  }
  return pts.slice(0, 12);
}
function placesCacheKey(){ return "rutea-places-" + S.destino.lat.toFixed(2) + "-" + S.destino.lon.toFixed(2); }
/* Tarifas publicadas de plazas conocidas (auto). Se llena con tarifas verificadas;
   si una caseta no coincide, su precio se marca como ESTIMADO, nunca como seguro. */
const TARIFAS_CASETAS = [{"nombre":"Tlalpan","alias":["Caseta Tlalpan","Caseta de Tlalpan","Plaza de cobro Tlalpan"],"corredor":"México–Cuernavaca (95D)","tarifaAuto":159,"anio":2026},{"nombre":"Alpuyeca","alias":["Caseta Alpuyeca","Ing. Francisco Velasco Durán","Francisco Velasco Durán","Ing. Francisco Velazco Duran"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":102,"anio":2026},{"nombre":"Paso Morelos","alias":["Caseta Paso Morelos","Plaza de cobro Paso Morelos"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":213,"anio":2026},{"nombre":"Palo Blanco","alias":["Caseta Palo Blanco","Plaza de cobro Palo Blanco"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":194,"anio":2026},{"nombre":"La Venta (Acapulco)","alias":["La Venta","Caseta La Venta","Plaza de cobro La Venta"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":174,"anio":2026,"lat":16.87,"lon":-99.84},{"nombre":"La Pera","alias":["Caseta La Pera","La Pera A","La Pera B","Plaza de cobro La Pera"],"corredor":"La Pera–Cuautla (115D, circuito cerrado)","tarifaAuto":88,"anio":2026},{"nombre":"Iguala","alias":["Caseta Iguala","Plaza de cobro Iguala","Puente de Ixtla–Iguala"],"corredor":"Puente de Ixtla–Iguala (95D)","tarifaAuto":114,"anio":2026},{"nombre":"San Marcos","alias":["Caseta San Marcos","Plaza de cobro San Marcos"],"corredor":"México–Puebla (150D)","tarifaAuto":180,"anio":2026},{"nombre":"San Martín Texmelucan","alias":["San Martín","Caseta San Martín Texmelucan","Caseta San Martín","Plaza de cobro San Martín Texmelucan"],"corredor":"México–Puebla (150D)","tarifaAuto":55,"anio":2026},{"nombre":"Amozoc","alias":["Caseta Amozoc","Plaza de cobro Amozoc"],"corredor":"Puebla–Acatzingo (150D)","tarifaAuto":96,"anio":2026},{"nombre":"Esperanza","alias":["Caseta Esperanza","Plaza de cobro Esperanza"],"corredor":"Acatzingo–Ciudad Mendoza (150D)","tarifaAuto":181,"anio":2026},{"nombre":"Fortín","alias":["Caseta Fortín","Plaza de cobro Fortín","Fortin"],"corredor":"Ciudad Mendoza–Córdoba (150D)","tarifaAuto":44,"anio":2026},{"nombre":"Cuitláhuac","alias":["Caseta Cuitláhuac","Plaza de cobro Cuitláhuac","Cuitlahuac"],"corredor":"Córdoba–Veracruz (150D)","tarifaAuto":149,"anio":2026},{"nombre":"Paso del Toro","alias":["Caseta Paso del Toro","Plaza de cobro Paso del Toro"],"corredor":"Córdoba–Veracruz (150D)","tarifaAuto":139,"anio":2026},{"nombre":"Tehuacán","alias":["Caseta Tehuacán","Plaza de cobro Tehuacán","Tehuacan"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":59,"anio":2026},{"nombre":"Miahuatlán","alias":["Caseta Miahuatlán","Plaza de cobro Miahuatlán","Miahuatlan"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":43,"anio":2026},{"nombre":"Suchixtlahuaca","alias":["Caseta Suchixtlahuaca","Plaza de cobro Suchixtlahuaca"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":101,"anio":2026},{"nombre":"Huitzo","alias":["Caseta Huitzo","Plaza de cobro Huitzo","Huitzo Directa"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":116,"anio":2026},{"nombre":"Tepotzotlán","alias":["Caseta Tepotzotlán","Plaza de cobro Tepotzotlán","Tepotzotlan"],"corredor":"México–Querétaro (57D)","tarifaAuto":115,"anio":2026},{"nombre":"Palmillas","alias":["Caseta Palmillas","Plaza de cobro Palmillas"],"corredor":"México–Querétaro (57D)","tarifaAuto":115,"anio":2026},{"nombre":"Chichimequillas","alias":["Caseta Chichimequillas","Plaza de cobro Chichimequillas"],"corredor":"Libramiento Noreste de Querétaro (57D)","tarifaAuto":66,"anio":2026},{"nombre":"La Venta (México–Toluca)","alias":["La Venta","Caseta La Venta","Plaza de cobro La Venta","México–La Marquesa"],"corredor":"México–Toluca (15D)","tarifaAuto":120,"anio":2026,"lat":19.29,"lon":-99.34},{"nombre":"La Marquesa","alias":["Caseta La Marquesa","Marquesa","Marquesa T2","Lerma–La Marquesa","Peñapista","Plaza de cobro La Marquesa"],"corredor":"Lerma–La Marquesa (15D)","tarifaAuto":77,"anio":2026},{"nombre":"Xonacatlán","alias":["Caseta Xonacatlán","Plaza de cobro Xonacatlán","Xonacatlan"],"corredor":"Toluca–Atlacomulco","tarifaAuto":111,"anio":2026},{"nombre":"El Dorado","alias":["Caseta El Dorado","Plaza de cobro El Dorado"],"corredor":"Toluca–Atlacomulco","tarifaAuto":58,"anio":2026},{"nombre":"Toluca–Atlacomulco","alias":["Caseta Toluca-Atlacomulco","Caseta Toluca–Atlacomulco","Plaza de cobro Toluca–Atlacomulco"],"corredor":"Toluca–Atlacomulco","tarifaAuto":58,"anio":2026},{"nombre":"Ojo de Agua","alias":["Caseta Ojo de Agua","Plaza de cobro Ojo de Agua","No. 21 Ojo de Agua","Plaza No. 21"],"corredor":"México–Pachuca (85D)","tarifaAuto":73,"anio":2026},{"nombre":"Ecatepec–Pirámides","alias":["Caseta Ecatepec","Caseta Pirámides","Ecatepec-Piramides","Plaza de cobro Ecatepec"],"corredor":"Ecatepec–Pirámides","tarifaAuto":118,"anio":2026},{"nombre":"Peñón–Texcoco","alias":["Caseta Peñón-Texcoco","Caseta Peñón","Plaza de cobro Peñón-Texcoco","Penon-Texcoco"],"corredor":"Peñón–Texcoco","tarifaAuto":67,"anio":2026},{"nombre":"Atlacomulco (Atlacomulco–Maravatío)","alias":["Atlacomulco","Caseta Atlacomulco","Plaza de cobro Atlacomulco"],"corredor":"Atlacomulco–Maravatío (15D)","tarifaAuto":70,"anio":2026},{"nombre":"Contepec","alias":["Caseta Contepec","Plaza de cobro Contepec"],"corredor":"Atlacomulco–Maravatío (15D)","tarifaAuto":70,"anio":2026},{"nombre":"Zinapécuaro","alias":["Caseta Zinapécuaro","Plaza de cobro Zinapécuaro","Zinapecuaro"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":208,"anio":2026},{"nombre":"Panindícuaro","alias":["Caseta Panindícuaro","Plaza de cobro Panindícuaro","Panindicuaro"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":271,"anio":2026},{"nombre":"Ecuandureo","alias":["Caseta Ecuandureo","Plaza de cobro Ecuandureo"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":145,"anio":2026},{"nombre":"Ocotlán","alias":["Caseta Ocotlán","Plaza de cobro Ocotlán","Ocotlan"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":285,"anio":2026},{"nombre":"Arenal","alias":["El Arenal","Caseta Arenal","Caseta El Arenal","Plaza de cobro Arenal"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":218,"anio":2026},{"nombre":"Plan de Barrancas","alias":["Caseta Plan de Barrancas","Plaza de cobro Plan de Barrancas"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":326,"anio":2026},{"nombre":"Santa María del Oro","alias":["Caseta Santa María del Oro","Sta. Ma. del Oro","Santa Maria del Oro","Plaza de cobro Santa María del Oro"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":191,"anio":2026},{"nombre":"Trapichillo","alias":["Caseta Trapichillo","Plaza de cobro Trapichillo"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":154,"anio":2026},{"nombre":"Ruiz","alias":["Caseta Ruiz","Estación Ruiz","Caseta Estación Ruiz","Ruíz","Plaza de cobro Ruiz"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":219,"anio":2026},{"nombre":"Acaponeta","alias":["Caseta Acaponeta","Plaza de cobro Acaponeta"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":448,"anio":2026},{"nombre":"Rosario","alias":["El Rosario","Caseta Rosario","Caseta El Rosario","Plaza de cobro Rosario"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":256,"anio":2026}];
function normName(s){ return String(s||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim(); }
function matchTarifa(nombre, lat, lon){
  const n = normName(nombre);
  if (!n) return null;
  const matches = TARIFAS_CASETAS.filter(t => {
    const names = [t.nombre, ...(t.alias || [])].map(normName);
    return names.some(x => x && (n.includes(x) || x.includes(n)));
  });
  if (!matches.length) return null;
  if (matches.length > 1 && lat != null){
    const withCoords = matches.filter(t => t.lat != null);
    if (withCoords.length){
      withCoords.sort((a,b) => haversineKm({lat,lon}, a) - haversineKm({lat,lon}, b));
      if (haversineKm({lat,lon}, withCoords[0]) < 120) return withCoords[0];
    }
  }
  return matches[0];
}
function tollEffective(c){
  if (Number(c.monto) > 0) return Number(c.monto);
  if (Number(c.tarifa) > 0) return Number(c.tarifa);
  return Number(c.montoEst) || 0;
}
function tollKind(c){
  if (Number(c.monto) > 0) return "Tu precio";
  if (Number(c.tarifa) > 0) return "Tarifa publicada" + (c.tarifaAnio ? " " + c.tarifaAnio : "");
  return "Estimada";
}
function applyTollSum(){
  if (Number(S.casetasOficial) > 0){ S.casetasIda = Number(S.casetasOficial); return; }
  if (S.casetasGoogleUsar && Number(S.casetasGoogle) > 0){ S.casetasIda = Number(S.casetasGoogle); return; }
  if (!S.casetasRuta.length) return;
  S.casetasIda = S.casetasRuta.reduce((a,c) => a + tollEffective(c), 0);
}
async function googleTolls(){
  if (!S.gKey || !S.origen || !S.destino) return;
  try {
    const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": S.gKey,
        "X-Goog-FieldMask": "routes.travelAdvisory.tollInfo,routes.distanceMeters,routes.duration"
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: S.origen.lat, longitude: S.origen.lon } } },
        destination: { location: { latLng: { latitude: S.destino.lat, longitude: S.destino.lon } } },
        travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE",
        extraComputations: ["TOLLS"],
        routeModifiers: { vehicleInfo: { emissionType: "GASOLINE" } }
      })
    });
    if (!r.ok) throw new Error("google " + r.status);
    const j = await r.json();
    const price = j.routes && j.routes[0] && j.routes[0].travelAdvisory && j.routes[0].travelAdvisory.tollInfo && j.routes[0].travelAdvisory.tollInfo.estimatedPrice;
    if (price && price.length){
      const p = price[0];
      S.casetasGoogle = Math.round((Number(p.units) || 0) + (Number(p.nanos) || 0) / 1e9);
      banner("Google estima " + money(S.casetasGoogle) + " de casetas en esta ruta (aproximado). Revísalo en Viaje → Casetas.", "ok");
    } else {
      S.casetasGoogle = 0;
      banner("Google no devolvió precio de casetas para esta ruta. Rutea usa su propio aproximado.", "err");
    }
    save(); render();
  } catch(e){
    banner("No se pudo consultar el estimado de Google (revisa tu clave y que Routes API esté activada). Rutea usa su propio aproximado.", "err");
  }
}
async function enrichTollLocations(tolls){
  await Promise.all(tolls.map(async t => {
    const m = matchTarifa(t.nombre, t.lat, t.lon);
    if (m){ t.tarifa = m.tarifaAuto; t.tarifaAnio = m.anio || ""; t.corredor = m.corredor || ""; }
    try {
      const r = await fetchJSON("https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&lat=" + t.lat + "&lon=" + t.lon, {}, 0);
      const a = r.address || {};
      t.cercaDe = a.city || a.town || a.village || a.municipality || a.county || "";
    } catch(e){ t.cercaDe = t.cercaDe || ""; }
  }));
  applyTollSum(); save(); render();
}
function estimateTolls(tolls){
  // Estimación honesta: las autopistas mexicanas cobran aprox. $2.00 por km de tramo (auto).
  // Cada caseta se estima por la distancia desde la caseta anterior (o el origen), entre $30 y $260.
  if (!S.ruta || !S.ruta.geometry || S.ruta.geometry.length < 2) return tolls;
  const g = S.ruta.geometry, cum = [0];
  for (let i = 1; i < g.length; i++) cum.push(cum[i-1] + haversineKm({lat:g[i-1][0],lon:g[i-1][1]}, {lat:g[i][0],lon:g[i][1]}));
  tolls.forEach(t => {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < g.length; i++){
      const d = haversineKm({lat:g[i][0],lon:g[i][1]}, t);
      if (d < bestD){ bestD = d; best = i; }
    }
    t.kmRuta = Math.round(cum[best] * 10) / 10;
  });
  tolls.sort((a,b) => a.kmRuta - b.kmRuta);
  let prevKm = 0;
  tolls.forEach(t => {
    const tramo = Math.max(5, t.kmRuta - prevKm);
    t.montoEst = Math.max(30, Math.min(260, Math.round(tramo * 2)));
    prevKm = t.kmRuta;
  });
  return tolls;
}
function sortPlaces(places){
  const seen = new Set();
  places = places.filter(p => {
    const k = p.nombre.toLowerCase() + "|" + p.lat.toFixed(3) + "|" + p.lon.toFixed(3);
    if (seen.has(k)) return false; seen.add(k); return true;
  });
  const rank = p => (p.wiki ? 0 : 1) + (p.prio === "imperdible" ? 0 : p.prio === "si" ? 1 : 2);
  places.sort((a,b) => (a.esEscala - b.esEscala) || rank(a) - rank(b) || haversineKm(S.destino, a) - haversineKm(S.destino, b));
  return places.slice(0, 60);
}
async function loadPlacesLive(){
  if (!S.destino) return;
  // Caché de 24 h: muestra al instante y refresca en segundo plano
  try {
    const cached = JSON.parse(localStorage.getItem(placesCacheKey()) || "null");
    if (cached && Date.now() - cached.ts < 86400000 && cached.lugares && cached.lugares.length){
      S.lugares = cached.lugares; S.casetasRuta = cached.casetasRuta || []; S.gasolineras = cached.gasolineras || [];
      S.lugaresFuente = "guardados (actualizando en vivo…)";
      save(); render();
    }
  } catch(e){}
  banner("Buscando atracciones, escalas y casetas en vivo…");
  try {
    const samples = S.ruta ? sampleRoutePoints(S.ruta.geometry, 35).slice(0, 8) : [];
    const tollSamples = S.ruta ? sampleRoutePoints(S.ruta.geometry, 15).slice(0, 14) : [];
    const prevMontos = {};
    S.casetasRuta.forEach(c => { prevMontos[c.lat.toFixed(3) + "|" + c.lon.toFixed(3)] = c.monto || 0; });
    // Todo en paralelo: destino, escalas y casetas a la vez
    const destPromise = overpass(S.destino.lat, S.destino.lon, 10000, ["atracciones","comida"]);
    const samplePromises = samples.map(pt => overpass(pt.lat, pt.lon, 6000, ["servicios","atracciones"]).then(near => ({ pt, near })).catch(() => null));
    const tollPromises = tollSamples.map((pt, idx) => overpass(pt.lat, pt.lon, 3000, ["casetas"]).then(near => ({ idx, near })).catch(() => null));
    // Progresivo: los lugares del destino se muestran en cuanto llegan
    const destPlaces = await destPromise;
    let places = destPlaces.filter(p => p.nombre).map(classifyPlace);
    S.lugares = sortPlaces(places);
    S.lugaresFuente = "en vivo (OpenStreetMap)";
    save(); banner("Lugares del destino listos (" + S.lugares.length + "). Buscando escalas y casetas en tu ruta…", "ok"); render();
    const [sampleResults, tollResults] = await Promise.all([Promise.all(samplePromises), Promise.all(tollPromises)]);
    const fuels = [];
    sampleResults.filter(Boolean).forEach(({ pt, near }) => near.forEach(p => {
      const t = p.tags || {};
      if (t.amenity === "fuel"){ fuels.push({ nombre: p.nombre || "Gasolinera", lat: p.lat, lon: p.lon }); return; }
      if (p.nombre){
        const c = classifyPlace(p); c.esEscala = true;
        c.desvioKm = Math.round(haversineKm(pt, p) * 10) / 10;
        places.push(c);
      }
    }));
    // Casetas: en orden de la ruta, sin duplicados cercanos, con su monto guardado
    const rawTolls = [];
    tollResults.filter(Boolean).forEach(({ idx, near }) => near.forEach(p => {
      if ((p.tags || {}).barrier === "toll_booth") rawTolls.push({ nombre: p.nombre || "Caseta", lat: p.lat, lon: p.lon, idx });
    }));
    rawTolls.sort((a,b) => a.idx - b.idx);
    const tolls = [];
    rawTolls.forEach(t => {
      if (!tolls.some(x => haversineKm(x, t) < 1.5))
        tolls.push({ nombre: t.nombre, lat: t.lat, lon: t.lon, monto: prevMontos[t.lat.toFixed(3) + "|" + t.lon.toFixed(3)] || 0 });
    });
    S.lugares = sortPlaces(places);
    S.casetasRuta = estimateTolls(tolls); S.gasolineras = fuels.slice(0, 20);
    applyTollSum();
    S.lugaresFuente = "en vivo (OpenStreetMap)";
    try { localStorage.setItem(placesCacheKey(), JSON.stringify({ ts: Date.now(), lugares: S.lugares, casetasRuta: S.casetasRuta, gasolineras: S.gasolineras })); } catch(e){}
    save(); banner("Listo: " + S.lugares.length + " lugares y " + tolls.length + " caseta(s) en tu ruta. Agrégalos desde el mapa.", "ok"); render();
    enrichTollLocations(S.casetasRuta);
    enrichWikipedia();
  } catch(e){
    // Respaldo curado mínimo, solo sin conexión y con aviso visible
    const key = S.destino.nombre.toLowerCase().includes("taxco") ? "taxco" : null;
    if (key){
      S.lugares = FALLBACK[key].map((p,i) => ({ id:"fb"+i, nombre:p.nombre, lat:p.lat, lon:p.lon, cat:p.cat, mins:p.mins, costo:p.costo, hora:p.hora, prio: i<2?"imperdible":"si", wiki:"", horario:"", desc:p.desc, foto:"", esEscala:false, desvioKm:0 }));
      S.lugaresFuente = "respaldo sin conexión";
      banner("Sin conexión con los lugares en vivo. Mostrando lugares guardados de respaldo para Taxco; con internet se actualizan solos.", "err");
    } else {
      S.lugares = []; S.lugaresFuente = "sin conexión";
      banner("Sin conexión con los lugares en vivo. Revisa tu internet y toca «Calcular ruta y lugares» otra vez.", "err");
    }
    save(); render();
  }
}
async function enrichWikipedia(){
  const targets = S.lugares.filter(p => p.wiki && !p.desc).slice(0, 12);
  for (const p of targets){
    try {
      let title = "";
      if (String(p.wiki).includes(":")) title = String(p.wiki).split(":").slice(1).join(":");
      else if (/^Q\d+$/.test(String(p.wiki))){
        const q = await fetchJSON("https://www.wikidata.org/wiki/Special:EntityData/" + p.wiki + ".json", {}, 0);
        const ent = q.entities && q.entities[p.wiki];
        title = ent && ent.sitelinks && ent.sitelinks.eswiki ? ent.sitelinks.eswiki.title : "";
      }
      if (!title) continue;
      const s = await fetchJSON("https://es.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title), {}, 0);
      if (s.extract) p.desc = s.extract;
      if (s.thumbnail && s.thumbnail.source) p.foto = s.thumbnail.source;
    } catch(e){ /* sin descripción: la tarjeta sigue útil */ }
  }
  save(); if (S.tab === "mapa") render();
}

/* ============ Pestaña Mapa ============ */
let map = null, mapLayers = [];
function pinIcon(color, txt){
  return L.divIcon({ className: "", html: `<div class="pin-ic" style="background:${color}"><span>${txt}</span></div>`, iconSize: [30,30], iconAnchor: [15,28] });
}
function viewMapa(){
  if (!S.destino) return `<section class="card accent"><h2 class="sec">🗺️ Mapa</h2><p>Primero elige tu destino en la pestaña <strong>Viaje</strong> y toca «Calcular ruta y lugares».</p></section>`;
  const b = budget();
  const cats = ["todos","imperdible","naturaleza","museo","comida","escalas","opcional"];
  return `
  <section class="card accent">
    <h2 class="sec">🗺️ ${esc(S.origen ? S.origen.nombre : "")} → ${esc(S.destino.nombre)}</h2>
    <div id="map" aria-label="Mapa de tu ruta"></div>
    <div class="map-tools">
      <a class="btn small primary" href="${gmapsUrl()}" target="_blank" rel="noopener">Navegar (Google Maps)</a>
      <a class="btn small" href="${wazeUrl()}" target="_blank" rel="noopener">Navegar (Waze)</a>
      <button class="btn small" type="button" id="btnLocate">📍 Mi ubicación</button>
      <button class="btn small" type="button" id="btnReloadPlaces">↻ Actualizar lugares</button>
    </div>
    <div class="kv">
      <span>Distancia</span><b>${S.ruta ? S.ruta.km.toFixed(0) + " km" : "—"}</b>
      <span>Manejo</span><b>${S.ruta ? fmtMin(S.ruta.mins) : "—"}</b>
      <span>Casetas detectadas</span><b>${S.casetasRuta.length}</b>
      <span>Gasolineras en ruta</span><b>${S.gasolineras.length}</b>
      <span>Cada quien lleva</span><b>${money(b.llevar)}</b>
    </div>
    <p class="mut">Fuentes en vivo: ruta OSRM · lugares OpenStreetMap${S.lugaresFuente ? " · " + esc(S.lugaresFuente) : ""}. El tráfico en vivo se abre en Google Maps/Waze con tu ruta y escalas.</p>
    ${S.casetasRuta.length ? `<p class="mut">Casetas en tu ruta, en orden, con costo aproximado calculado por Rutea: ${S.casetasRuta.map(c => esc(c.nombre) + " (≈" + money(tollEffective(c)) + ")").join(" · ")}. Total de ida aprox. <strong>${money(S.casetasRuta.reduce((a,c) => a + tollEffective(c), 0))}</strong>. Ajusta cualquier precio en <strong>Viaje → Casetas de tu ruta</strong>.</p>` : (S.ruta ? `<p class="mut">No detectamos casetas en esta ruta: puede ser carretera libre. Confírmalo en la <a href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">SICT</a>.</p>` : "")}
  </section>
  <section class="card magenta">
    <h2 class="sec">📍 Lugares para visitar (${S.lugares.length})</h2>
    <div class="opts" id="catFilter">${cats.map(c => `<button type="button" class="opt ${catSel===c?"sel":""}" data-cat="${c}">${catSel===c?"✓ ":""}${c==="todos"?"Todos":c}</button>`).join("")}</div>
    <div id="placesList" style="margin-top:10px">${placesHtml()}</div>
  </section>`;
}
let catSel = "todos";
function placesHtml(){
  const match = p => catSel === "todos" || p.cat === catSel || (catSel === "imperdible" && p.prio === "imperdible") || (catSel === "escalas" && p.esEscala);
  const list = S.lugares.filter(match);
  if (!list.length) return `<p class="mut">No hay lugares en esta categoría todavía. Toca «Actualizar lugares».</p>`;
  if (catSel !== "todos") return list.map(p => placeCard(p)).join("");
  const groups = [
    ["⭐ Imperdibles", p => !p.esEscala && p.prio === "imperdible"],
    ["🌿 Naturaleza", p => !p.esEscala && p.cat === "naturaleza" && p.prio !== "imperdible"],
    ["🏛️ Museos y cultura", p => !p.esEscala && p.cat === "museo"],
    ["🍽️ Comida", p => !p.esEscala && p.cat === "comida"],
    ["🛣️ Escalas en el camino", p => p.esEscala],
    ["✨ Opcionales", p => !p.esEscala && p.prio === "opcional"]
  ];
  const used = new Set();
  let html = "";
  groups.forEach(([title, fn]) => {
    const items = list.filter(p => fn(p) && !used.has(p.id));
    if (!items.length) return;
    items.forEach(p => used.add(p.id));
    html += `<h3 class="sec" style="margin:14px 0 8px">${title} (${items.length})</h3>` + items.map(p => placeCard(p)).join("");
  });
  const rest = list.filter(p => !used.has(p.id));
  if (rest.length) html += `<h3 class="sec" style="margin:14px 0 8px">📍 Más lugares (${rest.length})</h3>` + rest.map(p => placeCard(p)).join("");
  return html;
}
function placeCard(p){
  const added = S.seleccion.some(x => x.id === p.id);
  const votes = S.votos[p.id] || [];
  const horaTxt = { manana:"Mañana", mediodia:"Mediodía", tarde:"Tarde", atardecer:"Atardecer" }[p.hora] || p.hora;
  return `<article class="card place" style="margin-bottom:10px">
    ${p.foto ? `<img src="${esc(p.foto)}" alt="${esc(p.nombre)}" loading="lazy">` : ""}
    <h3>${esc(p.nombre)}</h3>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <span class="chip">${esc(p.cat)}</span>
      <span class="chip ${p.prio==="imperdible"?"mg":""}">${p.prio==="imperdible"?"Imperdible":p.prio==="si"?"Si da tiempo":"Opcional"}</span>
      ${p.esEscala ? `<span class="chip ok">Escala en el camino · desvío ${p.desvioKm} km</span>` : ""}
      ${votes.length ? `<span class="chip mg">♥ ${votes.length}</span>` : ""}
    </div>
    ${p.desc ? `<p style="font-size:13.5px">${esc(p.desc.slice(0, 280))}${p.desc.length > 280 ? "…" : ""}</p>` : ""}
    <div class="kv">
      <span>Tiempo recomendado</span><b>${fmtMin(p.mins)}</b>
      <span>Costo aprox. por persona</span><b>${p.costo ? money(p.costo) : "Gratis"}</b>
      <span>Mejor hora</span><b>${horaTxt}</b>
      ${p.horario ? `<span>Horario (OSM)</span><b>${esc(p.horario)}</b>` : ""}
    </div>
    <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:8px">
      <button class="btn small ${added?"":"primary"}" type="button" data-add="${p.id}">${added ? "✓ En tu itinerario (quitar)" : "Agregar al itinerario"}</button>
      <a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}&travelmode=driving" target="_blank" rel="noopener">Cómo llegar</a>
    </div>
    ${S.modo === "compartido" ? `<div class="vote-row"><span class="mut" style="align-self:center">Vota:</span>${peopleList().map(per => `<button type="button" class="vote ${votes.includes(per.id)?"sel":""}" data-vote="${p.id}" data-per="${per.id}">${votes.includes(per.id)?"♥ ":""}${esc(per.nombre)}</button>`).join("")}</div>` : ""}
  </article>`;
}
function initMap(){
  const el = document.getElementById("map");
  if (!el || typeof L === "undefined") return;
  if (map){ map.remove(); map = null; }
  map = L.map("map");
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const bounds = [];
  if (S.ruta && S.ruta.geometry){
    const line = L.polyline(S.ruta.geometry, { color: "#5100FF", weight: 5, opacity: .9 }).addTo(map);
    L.polyline(S.ruta.geometry, { color: "#D000FF", weight: 2, opacity: .8, dashArray: "2 8" }).addTo(map);
    bounds.push(...S.ruta.geometry);
  }
  if (S.origen){ L.marker([S.origen.lat, S.origen.lon], { icon: pinIcon("#002FFF","S") }).addTo(map).bindPopup("<b>Salida:</b> " + esc(S.origen.nombre)); bounds.push([S.origen.lat, S.origen.lon]); }
  if (S.destino){ L.marker([S.destino.lat, S.destino.lon], { icon: pinIcon("#D000FF","★") }).addTo(map).bindPopup("<b>Destino:</b> " + esc(S.destino.nombre)); bounds.push([S.destino.lat, S.destino.lon]); }
  S.lugares.forEach(p => {
    const added = S.seleccion.some(x => x.id === p.id);
    const m = L.marker([p.lat, p.lon], { icon: pinIcon(added ? "#0e8a4d" : (p.esEscala ? "#b25e00" : "#5100FF"), added ? "✓" : "•") }).addTo(map);
    m.bindPopup(`<b>${esc(p.nombre)}</b><br>${fmtMin(p.mins)} · ${p.costo ? money(p.costo) + " aprox." : "Gratis"}<br><button type="button" data-popup-add="${p.id}">${added ? "Quitar del itinerario" : "Agregar al itinerario"}</button>`);
  });
  S.casetasRuta.forEach((c,i) => L.marker([c.lat, c.lon], { icon: pinIcon("#5b5470","$") }).addTo(map).bindPopup(`<b>Caseta ${i+1} de ${S.casetasRuta.length}: ${esc(c.nombre)}</b><br>${c.kmRuta != null ? "km " + c.kmRuta + " de tu ruta" : ""}${c.cercaDe ? " · cerca de " + esc(c.cercaDe) : ""}<br>Cobra: <b>${money(tollEffective(c))}</b> (${tollKind(c)})`));
  bindPopupButtons();
  if (bounds.length) map.fitBounds(bounds, { padding: [24,24] });
  else if (S.destino) map.setView([S.destino.lat, S.destino.lon], 12);
  setTimeout(() => map && map.invalidateSize(), 120);
}
function bindPopupButtons(){
  if (!map) return;
  map.on("popupopen", e => {
    const el = e.popup && e.popup.getElement ? e.popup.getElement() : null;
    const b = el ? el.querySelector("[data-popup-add]") : null;
    if (b) b.onclick = () => togglePlace(b.dataset.popupAdd);
  });
}
function togglePlace(id){
  const i = S.seleccion.findIndex(x => x.id === id);
  if (i >= 0) S.seleccion.splice(i, 1);
  else {
    const p = S.lugares.find(x => x.id === id); if (!p) return;
    S.seleccion.push(JSON.parse(JSON.stringify(p)));
  }
  S.itinerario = null; save(); render();
  if (S.seleccion.some(x => x.esEscala) && S.origen && S.destino) planRoute();
}
function bindMapa(){
  initMap();
  document.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { catSel = b.dataset.cat; render(); });
  document.querySelectorAll("[data-add]").forEach(b => b.onclick = () => togglePlace(b.dataset.add));
  document.querySelectorAll("[data-vote]").forEach(b => b.onclick = () => {
    const pid = b.dataset.vote, per = b.dataset.per;
    S.votos[pid] = S.votos[pid] || [];
    const i = S.votos[pid].indexOf(per);
    if (i >= 0) S.votos[pid].splice(i,1); else S.votos[pid].push(per);
    save(); render();
  });
  const rl = $("#btnReloadPlaces"); if (rl) rl.onclick = () => planRoute();
  const lc = $("#btnLocate"); if (lc) lc.onclick = () => {
    if (!navigator.geolocation || !map){ banner("Ubicación no disponible en este navegador.", "err"); return; }
    navigator.geolocation.watchPosition(pos => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      L.marker(ll, { icon: pinIcon("#002FFF","●") }).addTo(map).bindPopup("Estás aquí").openPopup();
      map.setView(ll, Math.max(map.getZoom(), 13));
    }, () => banner("No se pudo obtener tu ubicación. Revisa el permiso.", "err"), { timeout: 12000 });
  };
}

/* ============ Pestaña Presupuesto ============ */
function viewPresupuesto(){
  const b = budget();
  const personas = S.modo === "solo" ? 1 : S.personas.length;
  const sec = (key, titulo, monto, detalle) => `
    <div class="card" style="margin-bottom:10px">
      <div class="row"><strong>${titulo}</strong><b>${money(monto)}</b></div>
      <p class="mut" style="margin:2px 0 6px">${detalle}</p>
      <div class="opts">
        <button type="button" class="opt ${S.split[key]?"sel":""}" data-split="${key}" data-v="1">${S.split[key]?"✓ ":""}Se divide entre todos</button>
        <button type="button" class="opt ${!S.split[key]?"sel":""}" data-split="${key}" data-v="0">${!S.split[key]?"✓ ":""}Es personal</button>
      </div>
      ${key !== "transporte" ? `<label class="lbl" for="ov-${key}">Monto editable ${key==="comida"||key==="diversion" ? "(por persona)" : "(total)"}</label>
      <input class="inp" id="ov-${key}" data-ov="${key}" type="number" min="0" step="10" value="${S.overrides[key] != null ? S.overrides[key] : Math.round(key==="hospedaje"?b.hospedaje:key==="comida"?b.comidaPP:key==="diversion"?b.diversionPP:b.extras)}">` : ""}
    </div>`;
  const maxBar = Math.max(b.transporte, b.hospedaje, b.comidaPP*personas, b.diversionPP*personas, b.extras, 1);
  const bar = (label, val) => `<div class="bar-row"><span>${label}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.round(val/maxBar*100)}%"></div></div><b>${money(val)}</b></div>`;
  const vistaToggle = `<div class="opts" style="margin-bottom:10px">
    <button type="button" class="opt ${S.presVista!=="mio"?"sel":""}" data-presvista="grupo">${S.presVista!=="mio"?"✓ ":""}Grupo</button>
    <button type="button" class="opt ${S.presVista==="mio"?"sel":""}" data-presvista="mio">${S.presVista==="mio"?"✓ ":""}Mi dinero</button>
  </div>`;
  if (S.presVista === "mio") return vistaToggle + miDineroHtml(b, personas);
  return vistaToggle + `
  <section class="card magenta" style="text-align:center">
    <p class="mut" style="margin:0">CADA QUIEN DEBERÍA LLEVAR</p>
    <div class="big">${money(b.llevar)}</div>
    <p class="mut">Por persona, con ${S.colchonPct}% de colchón para imprevistos · Nivel ${LEVELS[S.nivel].nombre} · ${personas} persona(s) · ${S.dias} día(s)</p>
    <div class="kv" style="text-align:left">
      <span>Total del viaje</span><b>${money(b.total)}</b>
      <span>Por persona sin colchón</span><b>${money(b.pp)}</b>
      <span>Parte compartida por persona</span><b>${money(b.compartido/personas)}</b>
      <span>Parte personal por persona</span><b>${money(b.personalPP)}</b>
    </div>
  </section>
  <section class="card accent"><h2 class="sec">💰 Presupuesto por secciones</h2>
    ${bar("Transporte", b.transporte)}${bar("Hospedaje", b.hospedaje)}${bar("Comida", b.comidaPP*personas)}${bar("Diversión", b.diversionPP*personas)}${bar("Extras", b.extras)}
    <div class="grid2" style="margin-top:8px">
      <div><label class="lbl" for="desvios">Desvíos a lugares %</label><input class="inp" id="desvios" type="number" min="0" max="60" step="1" value="${S.desviosPct}"></div>
      <div><label class="lbl" for="colchon">Colchón imprevistos %</label><input class="inp" id="colchon" type="number" min="0" max="50" step="1" value="${S.colchonPct}"></div>
    </div>
  </section>
  ${sec("transporte","🚗 Transporte (gasolina + casetas)", b.transporte,
    `${b.kmTotales.toFixed(0)} km totales ÷ ${b.rendEf.toFixed(1)} km/L = ${b.litros.toFixed(1)} L × ${money(S.precioLitro)} = ${money(b.gasolina)} de gasolina + ${money(b.casetas)} de casetas (${S.idaYVuelta?"ida y vuelta":"solo ida"}).`)}
  ${sec("hospedaje","🛏️ Hospedaje", b.hospedaje, `${Math.max(0,S.dias-1)} noche(s) para el grupo, nivel ${LEVELS[S.nivel].nombre}. Edita el monto si ya tienes hotel.`)}
  ${sec("comida","🍽️ Comida", b.comidaPP*personas, `${money(b.comidaPP)} por persona en ${S.dias} día(s).`)}
  ${sec("diversion","🎟️ Diversión y entradas", b.diversionPP*personas, `${money(b.diversionPP)} por persona en todo el viaje (entradas, tours, antojos).`)}
  ${sec("extras","🎁 Extras", b.extras, "Souvenirs, estacionamientos, propinas u otros gastos que quieras sumar.")}
  ${!S.ruta ? `<div class="alert info">Aún no hay ruta calculada: la gasolina saldrá en $0. Elige origen y destino en <strong>Viaje</strong> y toca «Calcular ruta y lugares».</div>` : ""}
  <section class="card"><h2 class="sec">👥 ¿Quién pone qué?</h2>
    ${peopleList().map(p => `<div class="row"><span>${esc(p.nombre)}</span><b>${money(b.llevar)}</b></div>`).join("")}
    <p class="mut">Cada quien lleva su parte. Si alguien paga algo por adelantado, regístralo en <strong>Hoy → Gastos reales</strong> y Rutea salda las cuentas.</p>
  </section>`;
}
function miDineroHtml(b, personas){
  const people = peopleList();
  const me = people.find(p => p.id === S.miPersona) || people[0];
  const esMio = S.modo === "solo" || me.id === people[0].id;
  const pagado = S.gastos.filter(g => g.pagador === me.id).reduce((a,g) => a + g.monto, 0);
  const miParteReal = S.gastos.reduce((a,g) => a + (g.participantes.includes(me.id) ? g.monto / g.participantes.length : 0), 0);
  const saldo = pagado - miParteReal;
  const meQueda = b.llevar - miParteReal;
  const misGastos = S.gastos.filter(g => g.pagador === me.id);
  return `
  ${S.modo === "compartido" ? `<section class="card accent"><h2 class="sec">👤 ¿El dinero de quién quieres ver?</h2>
    <div class="opts">${people.map(p => `<button type="button" class="opt ${p.id===me.id?"sel":""}" data-mipersona="${p.id}">${p.id===me.id?"✓ ":""}${esc(p.nombre)}</button>`).join("")}</div>
    <p class="mut">Por defecto ves el tuyo. Si alguien más quiere llevar su dinero en la app, elige su nombre y aquí aparece solo lo suyo.</p>
  </section>` : ""}
  <section class="card magenta" style="text-align:center">
    <p class="mut" style="margin:0">${esMio ? "DEBES LLEVAR" : "DEBE LLEVAR " + esc(me.nombre).toUpperCase()}</p>
    <div class="big">${money(b.llevar)}</div>
    <p class="mut">Tu dinero para el viaje, con ${S.colchonPct}% de colchón · ${S.dias} día(s)</p>
    <div class="kv" style="text-align:left">
      <span>Tu parte de lo compartido</span><b>${money(b.compartido/personas)}</b>
      <span>Tus gastos personales</span><b>${money(b.personalPP)}</b>
      <span>Sin colchón</span><b>${money(b.pp)}</b>
    </div>
  </section>
  <section class="card accent"><h2 class="sec">💸 Tu dinero en el viaje</h2>
    <div class="kv">
      <span>Has pagado tú</span><b>${money(pagado)}</b>
      <span>Tu parte de los gastos reales</span><b>${money(miParteReal)}</b>
      <span>${saldo >= 0 ? "Te deben" : "Debes"}</span><b>${money(Math.abs(saldo))}</b>
      <span>Te queda por gastar</span><b>${money(meQueda)}</b>
    </div>
    <p class="mut">«Te queda por gastar» es lo que debes llevar menos tu parte de lo ya gastado. Los pagos entre ustedes se saldan en <strong>Hoy → Saldar cuentas</strong>; la ventana del grupo sigue en la vista <strong>Grupo</strong>, igual que antes.</p>
  </section>
  <section class="card"><h2 class="sec">🧾 Gastos que pagaste tú</h2>
    ${misGastos.length ? misGastos.map(g => `<div class="row"><span>${esc(g.concepto)}</span><b>${money(g.monto)}</b></div>`).join("") : `<p class="mut">Todavía no registras gastos. En <strong>Hoy → Gastos reales</strong> anota lo que pagues y aquí se refleja tu dinero.</p>`}
  </section>`;
}
function bindPresupuesto(){
  document.querySelectorAll("[data-presvista]").forEach(b => b.onclick = () => { S.presVista = b.dataset.presvista; save(); render(); });
  document.querySelectorAll("[data-mipersona]").forEach(b => b.onclick = () => { S.miPersona = b.dataset.mipersona; save(); render(); });
  document.querySelectorAll("[data-split]").forEach(b => b.onclick = () => {
    S.split[b.dataset.split] = b.dataset.v === "1"; save(); render();
  });
  document.querySelectorAll("[data-ov]").forEach(inp => inp.addEventListener("change", () => {
    S.overrides[inp.dataset.ov] = Number(inp.value) || 0; save(); render();
  }));
  const d = $("#desvios"); if (d) d.addEventListener("change", () => { S.desviosPct = Number(d.value) || 0; save(); render(); });
  const c = $("#colchon"); if (c) c.addEventListener("change", () => { S.colchonPct = Number(c.value) || 0; save(); render(); });
}

/* ============ Itinerario ============ */
const HORA_ORD = { manana:0, mediodia:1, tarde:2, atardecer:3 };
const PRIO_ORD = { imperdible:0, si:1, opcional:2 };
function transferMin(a, b){ if (!a || !b) return 15; return Math.max(10, Math.round(haversineKm(a,b) / 30 * 60)); }
function buildItinerary(){
  const places = [...S.seleccion].sort((a,b) =>
    (PRIO_ORD[a.prio]-PRIO_ORD[b.prio]) || ((S.votos[b.id]||[]).length-(S.votos[a.id]||[]).length) || (HORA_ORD[a.hora]-HORA_ORD[b.hora]));
  const days = []; const unassigned = [];
  const driveMins = S.ruta ? S.ruta.mins : 0;
  const startDay = parseHora(S.salidaHora);
  const cap = 9 * 60; // minutos de actividad por día
  let idx = 0;
  for (let d = 0; d < S.dias; d++){
    const events = []; let cursor, prev = d === 0 ? S.origen : S.destino;
    if (d === 0){
      cursor = startDay;
      events.push({ t: cursor, tipo:"salida", label: "Salida de " + (S.origen ? S.origen.nombre : "origen"), mins: 0, costo: 0 });
      const escala = places.filter(p => p.esEscala);
      escala.forEach(p => {
        cursor += Math.round(driveMins / Math.max(1, escala.length + 1));
        events.push({ t: cursor, tipo:"lugar", label: "Escala: " + p.nombre, mins: p.mins, costo: p.costo, id: p.id });
        cursor += p.mins; prev = p;
      });
      cursor = startDay + driveMins + escala.reduce((s,p) => s + p.mins, 0);
      events.push({ t: cursor, tipo:"llegada", label: "Llegada a " + (S.destino ? S.destino.nombre : "destino"), mins: 0, costo: 0 });
    } else cursor = 9 * 60;
    let used = 0, lunchDone = false;
    const dayPlaces = places.filter(p => !p.esEscala);
    while (idx < dayPlaces.length){
      const p = dayPlaces[idx];
      const tr = transferMin(prev, p);
      if (!lunchDone && cursor + tr >= 13 * 60 && d !== S.dias - 1 || (!lunchDone && cursor >= 12.5 * 60)){
        events.push({ t: Math.max(cursor, 13*60), tipo:"comida", label: "Comida", mins: 60, costo: 0 });
        cursor = Math.max(cursor, 13*60) + 60; lunchDone = true; used += 60;
      }
      if (used + tr + p.mins > cap){ break; }
      cursor += tr;
      if (tr >= 12) events.push({ t: cursor - tr, tipo:"traslado", label: "Traslado (" + fmtMin(tr) + ")", mins: tr, costo: 0 });
      events.push({ t: cursor, tipo:"lugar", label: p.nombre, mins: p.mins, costo: p.costo, id: p.id });
      cursor += p.mins; used += tr + p.mins; prev = p; idx++;
    }
    if (d === S.dias - 1 && S.dias > 1){
      const ret = parseHora(S.regresoHora);
      events.push({ t: Math.max(cursor, ret), tipo:"regreso", label: "Regreso a " + (S.origen ? S.origen.nombre : "casa") + " (" + fmtMin(driveMins) + " de manejo)", mins: 0, costo: 0 });
    }
    days.push({ dia: d + 1, events, costo: events.reduce((s,e) => s + (e.costo || 0), 0), usados: used });
  }
  const dayPlacesAll = places.filter(p => !p.esEscala);
  for (let k = idx; k < dayPlacesAll.length; k++) unassigned.push(dayPlacesAll[k]);
  return { days, unassigned };
}
function viewItinerario(){
  if (!S.destino) return `<section class="card accent"><h2 class="sec">📅 Itinerario</h2><p>Primero crea tu viaje en la pestaña <strong>Viaje</strong>.</p></section>`;
  if (!S.itinerario) S.itinerario = buildItinerary();
  const it = S.itinerario;
  const fechaTxt = d => {
    if (!S.fecha) return "Día " + d;
    const dt = new Date(S.fecha + "T12:00:00"); dt.setDate(dt.getDate() + d - 1);
    return "Día " + d + " · " + dt.toLocaleDateString("es-MX", { weekday:"long", day:"numeric", month:"long" });
  };
  return `
  <section class="card accent"><h2 class="sec">📅 Tu itinerario</h2>
    <div class="grid2">
      <div><label class="lbl" for="salidaHora">Hora de salida (día 1)</label><input class="inp" id="salidaHora" type="time" value="${esc(S.salidaHora)}"></div>
      <div><label class="lbl" for="regresoHora">Hora de regreso (último día)</label><input class="inp" id="regresoHora" type="time" value="${esc(S.regresoHora)}"></div>
    </div>
    <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:10px">
      <button class="btn primary" type="button" id="btnGen">Armar itinerario</button>
      <button class="btn" type="button" id="btnAutoAdd">Agregar imperdibles</button>
      <button class="btn" type="button" data-go="mapa">Elegir lugares en el mapa</button>
    </div>
    <p class="mut">Lugares elegidos: ${S.seleccion.length}. El plan ordena por prioridad, votos y mejor hora, con traslados y comida incluidos.</p>
  </section>
  ${it.unassigned.length ? `<div class="alert warn">⚠️ <strong>No da tiempo</strong> para: ${it.unassigned.map(p => esc(p.nombre)).join(", ")}. Quita algún lugar, agrega un día o muévelo a otro viaje.</div>` : ""}
  ${it.days.map(day => `<section class="card ${day.dia % 2 ? "magenta" : "blue"}">
    <h2 class="sec">${fechaTxt(day.dia)}</h2>
    <div class="tl">${day.events.map(e => `<div class="ev ${e.tipo==="traslado"?"drive":""}"><b class="t">${fmtHora(e.t)}</b> ${esc(e.label)}${e.mins && e.tipo==="lugar" ? ` <span class="mut">(${fmtMin(e.mins)}${e.costo ? " · " + money(e.costo) + " pp aprox." : ""})</span>` : ""}${e.id ? ` <button class="del" type="button" data-remove="${e.id}">quitar</button>` : ""}</div>`).join("")}</div>
    <p class="mut">Entradas del día aprox.: ${money(day.costo)} por persona.</p>
  </section>`).join("")}`;
}
function bindItinerario(){
  const g = $("#btnGen"); if (g) g.onclick = () => { S.itinerario = buildItinerary(); save(); render(); };
  const a = $("#btnAutoAdd"); if (a) a.onclick = () => {
    S.lugares.filter(p => p.prio === "imperdible").slice(0, 8).forEach(p => {
      if (!S.seleccion.some(x => x.id === p.id)) S.seleccion.push(JSON.parse(JSON.stringify(p)));
    });
    S.itinerario = buildItinerary(); save(); render();
  };
  const sh = $("#salidaHora"); if (sh) sh.addEventListener("change", () => { S.salidaHora = sh.value; S.itinerario = null; save(); render(); });
  const rh = $("#regresoHora"); if (rh) rh.addEventListener("change", () => { S.regresoHora = rh.value; S.itinerario = null; save(); render(); });
  document.querySelectorAll("[data-remove]").forEach(b => b.onclick = () => togglePlace(b.dataset.remove));
  document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => { S.tab = b.dataset.go; save(); render(); });
}

/* ============ Hoy ============ */
const CHECKS = ["INE y licencia de manejo","Cargador y cable del celular","Agua y snacks para el camino","Efectivo para casetas y propinas","Tanque lleno o gasolinera ubicada","Llanta de refacción y herramientas","Reservas de hotel a la mano","Medicinas personales"];
function viewHoy(){
  if (!S.destino) return `<section class="card accent"><h2 class="sec">🚗 Hoy</h2><p>Crea tu viaje primero y aquí llevarás el día en vivo.</p></section>`;
  if (!S.itinerario) S.itinerario = buildItinerary();
  const b = budget();
  let dayIdx = 0;
  if (S.fecha){
    const start = new Date(S.fecha + "T00:00:00"), now = new Date();
    dayIdx = Math.min(S.dias - 1, Math.max(0, Math.floor((now - start) / 86400000)));
  }
  const day = S.itinerario.days[dayIdx] || { events: [] };
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const next = day.events.find(e => e.t >= nowMin && e.tipo === "lugar") || day.events.find(e => e.t >= nowMin);
  const gastado = S.gastos.reduce((s,e) => s + e.monto, 0);
  const pct = b.total > 0 ? Math.min(100, Math.round(gastado / b.total * 100)) : 0;
  const pays = settleDebts(S.gastos, peopleList());
  const nextPlace = next && next.id ? S.seleccion.find(p => p.id === next.id) : null;
  return `
  <section class="card magenta"><h2 class="sec">🚗 Hoy · Día ${dayIdx + 1} de ${S.dias}</h2>
    ${next ? `<p style="font-size:16px">Siguiente: <strong>${esc(next.label)}</strong> a las <strong>${fmtHora(next.t)}</strong></p>
    ${nextPlace ? `<a class="btn primary" href="https://www.google.com/maps/dir/?api=1&destination=${nextPlace.lat},${nextPlace.lon}&travelmode=driving" target="_blank" rel="noopener">Navegar a ${esc(nextPlace.nombre)}</a>` : ""}`
    : `<p>Ya no quedan paradas hoy. ¡A descansar!</p>`}
    <div class="tl" style="margin-top:10px">${day.events.map(e => `<div class="ev ${e.tipo==="traslado"?"drive":""}"><b class="t">${fmtHora(e.t)}</b> ${esc(e.label)}</div>`).join("")}</div>
  </section>
  <section class="card accent"><h2 class="sec">✅ Antes de salir</h2>
    ${CHECKS.map((c,i) => `<label class="check ${S.checks["c"+i]?"done":""}"><input type="checkbox" data-check="c${i}" ${S.checks["c"+i]?"checked":""}><span>${c}</span></label>`).join("")}
  </section>
  <section class="card blue"><h2 class="sec">🧾 Gastos reales</h2>
    <div class="progress"><div style="width:${pct}%"></div></div>
    <p class="mut">Gastado ${money(gastado)} de ${money(b.total)} planeado (${pct}%).</p>
    <div class="grid2">
      <div><label class="lbl" for="gConcepto">Concepto</label><input class="inp" id="gConcepto" placeholder="Ej. Gasolina, comida…"></div>
      <div><label class="lbl" for="gMonto">Monto $</label><input class="inp" id="gMonto" type="number" min="1" step="1" placeholder="0"></div>
    </div>
    <div class="grid2">
      <div><label class="lbl" for="gPagador">¿Quién pagó?</label><select class="inp" id="gPagador">${peopleList().map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join("")}</select></div>
      <div><label class="lbl" for="gTipo">Tipo</label><select class="inp" id="gTipo"><option value="compartido">Se divide entre todos</option><option value="personal">Personal (solo quien pagó)</option></select></div>
    </div>
    <button class="btn primary" type="button" id="btnGasto" style="margin-top:10px">Registrar gasto</button>
    <div style="margin-top:8px">${S.gastos.length ? S.gastos.map((e,i) => `<div class="exp"><span><strong>${esc(e.concepto)}</strong><br><small class="mut">Pagó ${esc((peopleList().find(p=>p.id===e.pagador)||{}).nombre||"")} · ${e.participantes.length > 1 ? "se divide" : "personal"}</small></span><span><b>${money(e.monto)}</b> <button class="del" type="button" data-delgasto="${i}">borrar</button></span></div>`).join("") : `<p class="mut">Aún no registras gastos.</p>`}</div>
    ${pays.length ? `<div class="settle"><strong>Para saldar cuentas:</strong><br>${pays.map(p => `${esc(p.de)} → ${esc(p.para)}: <b>${money(p.monto)}</b>`).join("<br>")}</div>` : (S.gastos.length ? `<div class="settle">Cuentas saldadas: nadie debe nada. 🎉</div>` : "")}
  </section>`;
}
function bindHoy(){
  document.querySelectorAll("[data-check]").forEach(c => c.addEventListener("change", () => { S.checks[c.dataset.check] = c.checked; save(); render(); }));
  const bg = $("#btnGasto"); if (bg) bg.onclick = () => {
    const concepto = $("#gConcepto").value.trim(), monto = Number($("#gMonto").value) || 0;
    if (!concepto || monto <= 0){ banner("Escribe concepto y un monto mayor a $0.", "err"); return; }
    const pagador = $("#gPagador").value, tipo = $("#gTipo").value;
    S.gastos.push({ concepto, monto, pagador, participantes: tipo === "compartido" ? peopleList().map(p => p.id) : [pagador] });
    save(); render();
  };
  document.querySelectorAll("[data-delgasto]").forEach(b => b.onclick = () => { S.gastos.splice(Number(b.dataset.delgasto),1); save(); render(); });
}

/* ============ Más: clima, empacar, ¿a dónde voy?, compartir, reservas ============ */
async function loadWeather(){
  if (!S.destino) return;
  banner("Consultando clima en vivo…");
  try {
    const start = S.fecha || new Date().toISOString().slice(0,10);
    const endD = new Date(start + "T12:00:00"); endD.setDate(endD.getDate() + Math.max(0, S.dias - 1));
    const end = endD.toISOString().slice(0,10);
    const url = "https://api.open-meteo.com/v1/forecast?latitude=" + S.destino.lat + "&longitude=" + S.destino.lon +
      "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,weather_code&timezone=auto&start_date=" + start + "&end_date=" + end;
    const r = await fetchJSON(url);
    S.clima = r.daily; save(); banner("Clima en vivo listo (Open-Meteo).", "ok"); render();
  } catch(e){
    banner("No se pudo consultar el clima (puede ser que tu fecha esté muy lejos: el pronóstico llega a 16 días). Inténtalo más cerca del viaje.", "err");
  }
}
function wxIcon(code){
  if (code === 0) return "☀️"; if (code <= 3) return "🌤️"; if (code <= 48) return "🌫️";
  if (code <= 67) return "🌧️"; if (code <= 77) return "🌨️"; if (code <= 82) return "🌦️"; return "⛈️";
}
function packingList(){
  const items = ["Ropa para " + S.dias + " día(s)", "Artículos de higiene", "Cargador y cable", "INE y licencia", "Tarjeta y algo de efectivo"];
  const cats = new Set(S.seleccion.map(p => p.cat));
  const names = S.seleccion.map(p => p.nombre.toLowerCase()).join(" ");
  if (cats.has("naturaleza") || /playa|poza|cascada|rio|río/.test(names)) items.push("Traje de baño", "Bloqueador solar", "Toalla", "Sandalias");
  if (/gruta|cueva|cerro|mirador|sendero/.test(names) || cats.has("naturaleza")) items.push("Tenis cómodos", "Gorra", "Botella de agua");
  if (S.clima && S.clima.precipitation_probability_max && Math.max(...S.clima.precipitation_probability_max) >= 40) items.push("Impermeable o paraguas", "Bolsa para ropa mojada");
  if (S.clima && S.clima.temperature_2m_max && Math.max(...S.clima.temperature_2m_max) >= 30) items.push("Bloqueador solar", "Gorra o sombrero", "Ropa ligera extra");
  if (S.clima && S.clima.temperature_2m_min && Math.min(...S.clima.temperature_2m_min) <= 12) items.push("Chamarra abrigadora");
  if (S.dias >= 3) items.push("Mochila pequeña para el día", "Bolsa para ropa sucia");
  items.push("Botiquín básico", "Snacks para el camino");
  return [...new Set(items)];
}
async function suggestDestinations(){
  if (!S.origen){ banner("Primero elige tu origen en Viaje (o usa tu ubicación) para sugerirte destinos.", "err"); return; }
  banner("Buscando destinos en vivo según tu presupuesto…");
  try {
    const places = await overpass(S.origen.lat, S.origen.lon, 280000, ["atracciones"]);
    const named = places.filter(p => p.nombre && (p.tags.wikipedia || p.tags.wikidata || p.tags.tourism === "attraction"));
    const clusters = new Map();
    named.forEach(p => {
      const k = p.lat.toFixed(1) + "," + p.lon.toFixed(1);
      if (!clusters.has(k)) clusters.set(k, { lat: p.lat, lon: p.lon, top: p, count: 0 });
      clusters.get(k).count++;
    });
    const personas = S.modo === "solo" ? 1 : S.personas.length;
    const list = [...clusters.values()].map(c => {
      const km = haversineKm(S.origen, c) * 1.3;
      const est = calcBudget({ distanciaKm: km, idaYVuelta: true, desviosPct: S.desviosPct, rendimiento: S.rendimiento, aire: S.aire,
        precioLitro: S.precioLitro, casetasIda: Math.round(km * 0.9), dias: S.sugDias, personas, nivel: S.nivel, overrides: {}, split: S.split, colchonPct: S.colchonPct });
      return { nombre: c.top.nombre, lat: c.lat, lon: c.lon, km: Math.round(km), llevar: est.llevar, count: c.count,
               estado: est.llevar <= S.sugPresupuesto ? "alcanza" : est.llevar <= S.sugPresupuesto * 1.2 ? "justo" : "no" };
    }).filter(x => x.km > 25).sort((a,b) => a.km - b.km).slice(0, 8);
    S.sugerencias = list; save(); banner(list.length ? "Destinos sugeridos en vivo listos." : "No encontré destinos cercanos con esos datos.", list.length ? "ok" : "err"); render();
  } catch(e){
    banner("Sin conexión para buscar destinos en vivo. Revisa tu internet e inténtalo otra vez.", "err");
  }
}
function planText(){
  const b = budget();
  const lines = ["🧭 Rutea · Planea tu viaje. Vive tu camino.", ""];
  if (S.origen && S.destino) lines.push("Ruta: " + S.origen.nombre + " → " + S.destino.nombre + (S.ruta ? " (" + S.ruta.km.toFixed(0) + " km, " + fmtMin(S.ruta.mins) + " de manejo)" : ""));
  lines.push("Fecha: " + (S.fecha || "por definir") + " · " + S.dias + " día(s) · " + peopleList().length + " persona(s) · Nivel " + LEVELS[S.nivel].nombre);
  lines.push("", "💰 Cada quien debería llevar: " + money(b.llevar));
  lines.push("Total del viaje: " + money(b.total) + " (gasolina " + money(b.gasolina) + ", casetas " + money(b.casetas) + ", hospedaje " + money(b.hospedaje) + ")");
  if (S.itinerario){
    S.itinerario.days.forEach(d => {
      lines.push("", "📅 Día " + d.dia + ":");
      d.events.forEach(e => lines.push("  " + fmtHora(e.t) + " " + e.label));
    });
  }
  lines.push("", "Hecho con Rutea");
  return lines.join("\n");
}
function fillPrint(){
  const b = budget();
  const it = S.itinerario || { days: [] };
  $("#printArea").innerHTML = `<h1>Rutea · Planea tu viaje. Vive tu camino.</h1>
  <p><strong>${esc(S.origen ? S.origen.nombre : "")} → ${esc(S.destino ? S.destino.nombre : "")}</strong> · ${esc(S.fecha || "Sin fecha")} · ${S.dias} día(s)</p>
  <h2>Presupuesto</h2>
  <table><tr><th>Concepto</th><th>Monto</th></tr>
  <tr><td>Gasolina (${b.litros.toFixed(1)} L)</td><td>${money(b.gasolina)}</td></tr>
  <tr><td>Casetas</td><td>${money(b.casetas)}</td></tr>
  <tr><td>Hospedaje</td><td>${money(b.hospedaje)}</td></tr>
  <tr><td>Comida (total)</td><td>${money(b.comidaPP * peopleList().length)}</td></tr>
  <tr><td>Diversión (total)</td><td>${money(b.diversionPP * peopleList().length)}</td></tr>
  <tr><td><strong>Total del viaje</strong></td><td><strong>${money(b.total)}</strong></td></tr>
  <tr><td><strong>Cada quien debería llevar</strong></td><td><strong>${money(b.llevar)}</strong></td></tr></table>
  ${it.days.map(d => `<h2>Día ${d.dia}</h2><table><tr><th>Hora</th><th>Actividad</th></tr>${d.events.map(e => `<tr><td>${fmtHora(e.t)}</td><td>${esc(e.label)}</td></tr>`).join("")}</table>`).join("")}
  <p>Generado con Rutea. Costos aproximados y editables.</p>`;
}
function viewMas(){
  const wx = S.clima;
  const destName = S.destino ? encodeURIComponent(S.destino.nombre) : "";
  return `
  <section class="card accent"><h2 class="sec">🌦️ Clima del destino</h2>
    ${S.destino ? (wx ? `<div class="wx">${wx.time.map((t,i) => `<div class="d"><strong>${wxIcon(wx.weather_code[i])} ${new Date(t+"T12:00:00").toLocaleDateString("es-MX",{weekday:"short",day:"numeric",month:"short"})}</strong><br>${Math.round(wx.temperature_2m_max[i])}° / ${Math.round(wx.temperature_2m_min[i])}°<br>Lluvia ${wx.precipitation_probability_max[i] ?? "—"}%<br>Atardecer ${String(wx.sunset[i]).slice(11,16)}</div>`).join("")}</div><p class="mut">Clima en vivo: Open-Meteo. Programa miradores cerca del atardecer.</p>`
      : `<p class="mut">Consulta el clima real de ${esc(S.destino.nombre)} para tus fechas.</p><button class="btn primary" type="button" id="btnClima">Ver clima en vivo</button>`)
    : `<p class="mut">Elige un destino en Viaje para ver su clima.</p>`}
  </section>
  <section class="card blue"><h2 class="sec">🎒 Qué empacar</h2>
    ${packingList().map((it,i) => `<label class="check ${S.packChecks["k"+i]?"done":""}"><input type="checkbox" data-pack="k${i}" ${S.packChecks["k"+i]?"checked":""}><span>${esc(it)}</span></label>`).join("")}
  </section>
  <section class="card magenta"><h2 class="sec">🧭 ¿A dónde voy?</h2>
    <p class="mut">Sin destino en mente: Rutea busca lugares turísticos en vivo cerca de tu origen y estima si te alcanza.</p>
    <div class="grid2">
      <div><label class="lbl" for="sugPres">Presupuesto por persona $</label><input class="inp" id="sugPres" type="number" min="100" step="100" value="${S.sugPresupuesto}"></div>
      <div><label class="lbl" for="sugDias">Días libres</label><input class="inp" id="sugDias" type="number" min="1" max="15" step="1" value="${S.sugDias}"></div>
    </div>
    <button class="btn primary" type="button" id="btnSug" style="margin-top:10px">Buscar destinos en vivo</button>
    ${S.sugerencias ? S.sugerencias.map((s,i) => `<div class="row"><span><strong>${esc(s.nombre)}</strong><br><small class="mut">${s.km} km aprox. · cada quien ${money(s.llevar)}</small></span><span><span class="chip ${s.estado==="alcanza"?"ok":s.estado==="justo"?"warn":""}">${s.estado==="alcanza"?"Te alcanza":s.estado==="justo"?"Justo":"No alcanza"}</span> <button class="btn small" type="button" data-sug="${i}">Ir ahí</button></span></div>`).join("") : ""}
  </section>
  <section class="card accent"><h2 class="sec">📤 Compartir tu plan</h2>
    <div style="display:flex;gap:7px;flex-wrap:wrap">
      <a class="btn primary" href="https://wa.me/?text=${encodeURIComponent(planText())}" target="_blank" rel="noopener">Enviar por WhatsApp</a>
      <button class="btn" type="button" id="btnCopy">Copiar resumen</button>
      <button class="btn" type="button" id="btnTxt">Descargar .txt</button>
      <button class="btn" type="button" id="btnPrint">Imprimir / PDF</button>
    </div>
    <p class="mut">El PDF sirve sin internet: guárdalo en tu celular antes de salir.</p>
  </section>
  <section class="card blue"><h2 class="sec">🏨 Reservas y actividades</h2>
    ${S.destino ? `<div style="display:flex;gap:7px;flex-wrap:wrap">
      <a class="btn" href="https://www.booking.com/searchresults.es.html?ss=${destName}" target="_blank" rel="noopener">Hoteles en ${esc(S.destino.nombre)} ↗</a>
      <a class="btn" href="https://www.civitatis.com/es/buscar/?q=${destName}" target="_blank" rel="noopener">Tours y actividades ↗</a>
      <a class="btn" href="https://www.getyourguide.es/s/?q=${destName}" target="_blank" rel="noopener">Experiencias ↗</a>
    </div><p class="mut">Enlaces externos de búsqueda; Rutea no vende ni garantiza precios. Revisa siempre el total antes de pagar.</p>`
    : `<p class="mut">Elige un destino para ver hoteles y actividades.</p>`}
  </section>
  <section class="card"><h2 class="sec">⚙️ Ayuda y ajustes</h2>
    <p class="mut">Rutea guarda tu viaje solo en este dispositivo (localStorage). Los datos en vivo vienen de OpenStreetMap, OSRM, Open-Meteo y Wikipedia.</p>
    <div style="display:flex;gap:7px;flex-wrap:wrap">
      <button class="btn" type="button" id="btnEjemplo2">Ver ejemplo Cuautla → Taxco</button>
      <button class="btn" type="button" id="btnNuevo2">Nuevo viaje (limpiar todo)</button>
    </div>
    <p class="mut">¿Casetas? Todo precio aquí es un aproximado; confirma el monto oficial en la <a href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">SICT · Traza tu Ruta</a>. ¿Precio de gasolina? Consulta la <a href="https://www.gob.mx/cre" target="_blank" rel="noopener">CNE/CRE</a> y ajústalo en Viaje.</p>
    <label class="lbl" for="gKey">Clave de Google Maps (opcional, para el estimado de casetas de Google)</label>
    <input class="inp" id="gKey" type="password" value="${esc(S.gKey)}" placeholder="Pega tu clave de Routes API" autocomplete="off">
    <p class="mut">Cómo obtenerla: en Google Cloud crea un proyecto, activa <strong>Routes API</strong> y crea una clave. Google da crédito mensual gratis; pasado ese crédito cobra por consulta, así que restringe la clave a tu página (referrer) y solo a Routes API. La clave se guarda solo en este dispositivo y el estimado de Google también es aproximado.</p>
  </section>`;
}
function bindMas(){
  const gk = $("#gKey"); if (gk) gk.addEventListener("change", () => { S.gKey = gk.value.trim(); save(); banner(S.gKey ? "Clave de Google guardada en este dispositivo. Calcula tu ruta para pedir su estimado de casetas." : "Clave de Google borrada.", "ok"); });
  const bc = $("#btnClima"); if (bc) bc.onclick = loadWeather;
  document.querySelectorAll("[data-pack]").forEach(c => c.addEventListener("change", () => { S.packChecks[c.dataset.pack] = c.checked; save(); render(); }));
  const sp = $("#sugPres"); if (sp) sp.addEventListener("change", () => { S.sugPresupuesto = Number(sp.value) || 2000; save(); });
  const sd = $("#sugDias"); if (sd) sd.addEventListener("change", () => { S.sugDias = Number(sd.value) || 2; save(); });
  const bs = $("#btnSug"); if (bs) bs.onclick = suggestDestinations;
  document.querySelectorAll("[data-sug]").forEach(b => b.onclick = () => {
    const s = S.sugerencias[Number(b.dataset.sug)]; if (!s) return;
    S.destino = { nombre: s.nombre, completo: s.nombre, lat: s.lat, lon: s.lon }; S.destinoTxt = s.nombre;
    S.dias = S.sugDias; S.ruta = null; S.lugares = []; S.itinerario = null; S.clima = null;
    S.tab = "viaje"; save(); render(); planRoute();
  });
  const cp = $("#btnCopy"); if (cp) cp.onclick = async () => {
    try { await navigator.clipboard.writeText(planText()); banner("Resumen copiado. Pégalo donde quieras.", "ok"); }
    catch(e){ banner("No se pudo copiar automáticamente. Usa WhatsApp o descargar .txt.", "err"); }
  };
  const tx = $("#btnTxt"); if (tx) tx.onclick = () => {
    const blob = new Blob([planText()], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "rutea-mi-viaje.txt"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const pr = $("#btnPrint"); if (pr) pr.onclick = () => { fillPrint(); window.print(); };
  const e2 = $("#btnEjemplo2"); if (e2) e2.onclick = loadExample;
  const n2 = $("#btnNuevo2"); if (n2) n2.onclick = newTrip;
}

/* ============ Render principal ============ */
let _lastTab = null;
function render(){
  const keepScroll = _lastTab === S.tab ? window.scrollY : 0;
  _lastTab = S.tab;
  renderTabs();
  const v = $("#view");
  if (S.tab === "viaje"){ v.innerHTML = viewViaje(); bindViaje(); }
  else if (S.tab === "mapa"){ v.innerHTML = viewMapa(); bindMapa(); }
  else if (S.tab === "presupuesto"){ v.innerHTML = viewPresupuesto(); bindPresupuesto(); }
  else if (S.tab === "itinerario"){ v.innerHTML = viewItinerario(); bindItinerario(); }
  else if (S.tab === "hoy"){ v.innerHTML = viewHoy(); bindHoy(); }
  else { v.innerHTML = viewMas(); bindMas(); }
  window.scrollTo({ top: keepScroll });
}

/* ============ Arranque ============ */
function startLoader(){
  const loader = $("#loader"), bar = $("#loadBar"), pct = $("#loadPct");
  const t0 = performance.now(), dur = 2800; let done = false;
  function hide(){ if (done) return; done = true; loader.classList.add("hide"); setTimeout(() => loader.remove(), 500); }
  function step(t){
    const p = Math.min(1, (t - t0) / dur);
    bar.style.width = (p * 100) + "%"; pct.textContent = Math.round(p * 100) + "%";
    if (p < 1) requestAnimationFrame(step); else setTimeout(hide, 250);
  }
  requestAnimationFrame(step);
  loader.addEventListener("click", hide);
}
if (typeof document !== "undefined"){
  document.addEventListener("DOMContentLoaded", () => {
    startLoader();
    $("#btnNewTop").addEventListener("click", newTrip);
    render();
    if (S.origen && S.destino && !S.ruta) planRoute();
  });
}
