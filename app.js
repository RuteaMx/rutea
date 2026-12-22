/* Rutea · Planea tu viaje. Vive tu camino.
   Versión pública client-side: el navegador consulta APIs públicas en vivo.
   Fuentes: Nominatim y Overpass (OpenStreetMap), OSRM, Open-Meteo, Wikipedia, Wikimedia Commons y Openverse. */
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
    ruta: null, rutaEstimada: false, rutaAlts: [], rutaSel: 0,
    lugares: [], lugaresFuente: "", casetasRuta: [], gasolineras: [],
    seleccion: [], votos: {}, votante: "p1",
    itinerario: null,
    gastos: [], checks: {}, packChecks: {},
    clima: null, sugerencias: null, sugPresupuesto: 2000, sugDias: 2,
    hotel: null, hotelTxt: "", hotelCostoNoche: 0, hotelesCerca: [],
    hotelPersonasCuarto: 2, hotelCuartos: 0
  };
}
let S = freshState();
let cargandoLugares = false;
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
function llegadaMins(){ return parseHora(S.salidaHora || "07:00") + (S.ruta ? S.ruta.mins : 0); }
function cierreMins(p){
  const m = String(p.horario || "").match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  let c = Number(m[3]) * 60 + Number(m[4]);
  if (c <= Number(m[1]) * 60 + Number(m[2])) c += 1440;
  return c;
}
function sugerenciaLugar(p){
  if (!S.ruta) return "";
  if (p.esEscala) return "🛣️ Te queda de paso el día de salida";
  const llegada = llegadaMins(), cierre = cierreMins(p);
  if (cierre && llegada + 20 + (p.mins || 45) > cierre)
    return "🌙 El día de llegada no alcanzas antes de que cierre (" + fmtHora(cierre) + "); mejor otro día temprano";
  if (p.hora === "manana" && llegada >= 13 * 60)
    return "🌅 Luce en la mañana: mejor al día siguiente temprano";
  if (p.hora === "atardecer" && llegada <= 17.5 * 60)
    return "🌇 Te queda bien el día de llegada, hacia el atardecer";
  if (llegada + (p.mins || 45) <= 19.5 * 60)
    return "✅ Te queda bien el día de llegada (llegas aprox. " + fmtHora(llegada) + ")";
  return "📅 Mejor déjalo para el día siguiente, llegas ya tarde (" + fmtHora(llegada) + ")";
}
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
    nivel: S.nivel, overrides: hotelOverrides(), split: S.split, colchonPct: S.colchonPct
  };
}
function personasViaje(){ return S.modo === "solo" ? 1 : S.personas.length; }
function cuartosNecesarios(){
  if (Number(S.hotelCuartos) > 0) return Math.max(1, Math.round(Number(S.hotelCuartos)));
  return Math.max(1, Math.ceil(personasViaje() / Math.max(1, Number(S.hotelPersonasCuarto) || 2)));
}
function hotelOverrides(){
  const ov = Object.assign({}, S.overrides);
  if (ov.hospedaje == null && S.hotel && Number(S.hotelCostoNoche) > 0)
    ov.hospedaje = Number(S.hotelCostoNoche) * Math.max(0, S.dias - 1) * cuartosNecesarios();
  return ov;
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
  const cur = which === "origen" ? S.origen : which === "hotel" ? S.hotel : S.destino;
  const txt = which === "origen" ? S.origenTxt : which === "hotel" ? S.hotelTxt : S.destinoTxt;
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
    if (which === "origen") S.origenTxt = q; else if (which === "hotel") S.hotelTxt = q; else S.destinoTxt = q;
    clearTimeout(timer);
    if (q.length < 3){ box.hidden = true; return; }
    timer = setTimeout(async () => {
      try {
        let url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=mx&accept-language=es&q=" + encodeURIComponent(q);
        if (which === "hotel") url += "&extratags=1";
        if (which === "hotel" && S.destino) url += "&viewbox=" + (S.destino.lon-0.35) + "," + (S.destino.lat+0.3) + "," + (S.destino.lon+0.35) + "," + (S.destino.lat-0.3);
        const res = await fetchJSON(url, { headers: { "Accept": "application/json" } });
        if (!res.length){ box.innerHTML = `<button type="button" disabled>Sin resultados en México para «${esc(q)}»</button>`; box.hidden = false; return; }
        box.innerHTML = res.map((r, i) => `<button type="button" data-i="${i}">${esc(r.name || r.display_name.split(",")[0])}<small>${esc(r.display_name)}</small></button>`).join("");
        box.hidden = false;
        box.querySelectorAll("[data-i]").forEach(b => b.onclick = () => {
          const r = res[Number(b.dataset.i)];
          const place = { nombre: (r.name || r.display_name.split(",")[0]).trim(), completo: r.display_name, lat: Number(r.lat), lon: Number(r.lon), tags: r.extratags || {} };
          if (which === "hotel"){
            S.hotel = place; S.hotelTxt = place.nombre;
            if (!(Number(S.hotelCostoNoche) > 0)) S.hotelCostoNoche = LEVELS[S.nivel].hospedaje;
            box.hidden = true; save();
            banner("Hotel guardado: " + place.nombre + ". El hospedaje del presupuesto usa " + money(S.hotelCostoNoche) + " aprox. por noche (editable).", "ok");
            render(); enrichHotelChosen(); enrichHotelPhotos(); return;
          }
          if (which === "origen"){ S.origen = place; S.origenTxt = place.nombre; } else { S.destino = place; S.destinoTxt = place.nombre; }
          S.ruta = null; S.rutaAlts = []; S.rutaSel = 0; S.lugares = []; S.itinerario = null; S.clima = null; S.hotelesCerca = [];
          box.hidden = true; save(); render();
          if (S.origen && S.destino) planRoute();
        });
      } catch(e){
        box.innerHTML = `<button type="button" disabled>El buscador está tardando un poco. Revisa tu internet e inténtalo otra vez.</button>`; box.hidden = false;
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
      <div><label class="lbl" for="horaSalidaViaje">¿A qué hora sales?</label><input class="inp" id="horaSalidaViaje" type="time" value="${esc(S.salidaHora || "07:00")}"></div>
    </div>
    <div><label class="lbl">Días de viaje</label><div class="opts">${[1,2,3,4,5].map(d => optBtn("dias", String(d), d + (d===1?" día":" días"), String(S.dias))).join("")}</div></div>
    ${S.ruta ? `<p class="mut">🚗 Saliendo a las <strong>${esc(S.salidaHora || "07:00")}</strong> llegas aprox. a las <strong>${fmtHora(llegadaMins())}</strong> (${fmtMin(S.ruta.mins)} de manejo). Con eso Rutea te marca en cada lugar si te queda bien el día de llegada o mejor otro día.</p>` : `<p class="mut">Pon tu hora de salida y, al calcular la ruta, Rutea estima tu hora de llegada y qué lugares te quedan bien ese día.</p>`}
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
      <span>Sales / llegas aprox.</span><b>${esc(S.salidaHora || "07:00")} → ${fmtHora(llegadaMins())}</b>
      <span>Casetas en la ruta</span><b>${S.casetasRuta.length ? S.casetasRuta.length + " detectadas" : "—"}</b>
      <span>Gasolina estimada</span><b>${money(b.gasolina)} (${b.litros.toFixed(1)} L)</b>
      <span>Cada quien debería llevar</span><b>${money(b.llevar)}</b>
    </div>
    ${routeAltsHtml()}
    ${!S.casetasRuta.length && !S.rutaEstimada ? `<p class="mut">🛣️ <strong>Ruta por libre: sin casetas</strong> en el camino elegido. Si sabes que esta ruta sí cobra, escribe el total de ida en la tarjeta de casetas.</p>` : ""}
    ${cargandoLugares ? `<p class="mut"><span class="spin"></span>Buscando lugares y hoteles para darte un cálculo más preciso… tu ruta y casetas ya están listas.</p>` : ""}
    ${S.rutaEstimada ? `<p class="mut">Ruta estimada por distancia; en cuanto haya buena conexión se afina con la carretera real.</p>` : `<p class="mut">Ruta calculada sobre la carretera real, en vivo.</p>`}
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
  on("horaSalidaViaje", e => { S.salidaHora = e.target.value || "07:00"; S.itinerario = null; save(); render(); });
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
  document.querySelectorAll("[data-rutaalt]").forEach(b => b.onclick = () => chooseRoute(Number(b.dataset.rutaalt)));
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
let rutaLoaderSaltada = false;
function showRouteLoader(stage, pct){
  const loader = $("#loader"); if (!loader) return;
  rutaLoaderSaltada = false;
  loader.classList.remove("hide");
  const st = $("#loadStage"); if (st) st.textContent = stage;
  const bar = $("#loadBar"), pc = $("#loadPct");
  if (bar) bar.style.width = pct + "%";
  if (pc) pc.textContent = pct + "%";
  const skip = $("#loadSkip");
  if (skip) skip.textContent = "Toca para ver tu ruta en cuanto esté y seguir cargando en segundo plano";
  loader.onclick = () => { rutaLoaderSaltada = true; hideRouteLoader(); };
}
function setRouteStage(stage, pct){
  if (rutaLoaderSaltada) return;
  const st = $("#loadStage"); if (st) st.textContent = stage;
  const bar = $("#loadBar"), pc = $("#loadPct");
  if (bar) bar.style.width = pct + "%";
  if (pc) pc.textContent = pct + "%";
}
function hideRouteLoader(){
  const loader = $("#loader"); if (!loader) return;
  loader.classList.add("hide");
}
function prevTollMontos(){
  const m = {};
  S.casetasRuta.forEach(c => { m[c.lat.toFixed(3) + "|" + c.lon.toFixed(3)] = c.monto || 0; });
  return m;
}
function applyRouteChoice(i, prevMontos){
  const a = S.rutaAlts[i]; if (!a) return;
  S.rutaSel = i;
  S.ruta = { km: a.km, mins: a.mins, geometry: a.geometry };
  S.casetasRuta = finalizeTolls([], prevMontos || {}, a.geometry);
  applyTollSum();
}
/* Rutas alternativas reales: solo las que devuelve el servicio de rutas,
   sin inventar caminos. Cada una se nombra según sus propios datos. */
function mainRoads(route){
  const agg = {};
  (route.legs || []).forEach(l => (l.steps || []).forEach(st => {
    const k = (st.ref || st.name || "").trim();
    if (k) agg[k] = (agg[k] || 0) + (st.distance || 0) / 1000;
  }));
  return Object.entries(agg).filter(([, km]) => km >= 4)
    .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
}
function dedupeRouteAlts(alts){
  const out = [];
  alts.forEach(a => {
    const dup = out.some(b =>
      Math.abs(a.km - b.km) <= Math.max(2, b.km * 0.015) &&
      Math.abs(a.mins - b.mins) <= 4 &&
      a.casetas === b.casetas &&
      Math.abs(a.totalIda - b.totalIda) <= 10);
    if (!dup) out.push(a);
  });
  return out.slice(0, 3);
}
function routeAltTags(a){
  const alts = S.rutaAlts || [];
  const tags = [];
  if (alts.length > 1){
    if (a.mins === Math.min(...alts.map(x => x.mins))) tags.push("La más rápida");
    if (a.km === Math.min(...alts.map(x => x.km))) tags.push("Más corta");
    const minT = Math.min(...alts.map(x => x.totalIda));
    if (a.totalIda === minT && alts.some(x => x.totalIda > minT)) tags.push("Menos casetas");
  }
  tags.push(a.casetas ? "Por cuota" : "Por libre");
  return tags;
}
function routeAltsHtml(){
  if (!S.ruta || S.rutaEstimada) return "";
  const alts = S.rutaAlts || [];
  if (alts.length <= 1)
    return `<p class="mut" style="margin:8px 0 4px">🛣️ Esta es la ruta disponible para tu viaje.</p>`;
  const cards = alts.map((a, i) => {
    const tags = routeAltTags(a);
    const sel = S.rutaSel === i;
    return `<button type="button" class="route-alt ${sel ? "sel" : ""}" data-rutaalt="${i}" aria-pressed="${sel}">
      <span class="route-alt-title">${sel ? "✓ " : ""}${esc(tags[0])}${sel ? " · elegida" : ""}</span>
      <span class="route-alt-tags">${tags.slice(1).map(t => `<span class="chip">${esc(t)}</span>`).join("")}</span>
      <span class="route-alt-data">${a.km.toFixed(0)} km · ${fmtMin(a.mins)} aprox. · llegas ${fmtHora(parseHora(S.salidaHora || "07:00") + a.mins)}</span>
      <span class="route-alt-data">${a.casetas ? a.casetas + " caseta(s) · " + money(a.totalIda) + " aprox. de ida" : "Sin casetas"}</span>
      ${a.carreteras && a.carreteras.length ? `<span class="route-alt-roads">Por ${esc(a.carreteras.join(" · "))}</span>` : ""}
    </button>`;
  }).join("");
  return `<p class="mut" style="margin:10px 0 6px"><strong>Elige tu camino:</strong> estas son las rutas disponibles. Al cambiar, se recalculan mapa, casetas, gasolina, presupuesto y tu hora de llegada.</p>
  <div class="route-alts">${cards}</div>`;
}
function chooseRoute(i){
  if (!S.rutaAlts[i] || i === S.rutaSel) return;
  const prev = prevTollMontos();
  applyRouteChoice(i, prev);
  S.itinerario = null;
  // Las marcas de lugares y la llegada se recalculan solas con la nueva ruta;
  // los lugares del destino no se vuelven a cargar, solo se ajustan escalas.
  S.lugares.forEach(p => { if (p.esEscala) p.desvioKm = Math.round(distToRouteKm(p) * 10) / 10; });
  save();
  const a = S.rutaAlts[i];
  banner("Ruta elegida: " + routeAltTags(a)[0] + " · " + a.km.toFixed(0) + " km · " +
    (S.casetasRuta.length ? S.casetasRuta.length + " caseta(s), " + money(S.casetasIda) + " aprox. de ida" : "sin casetas") +
    ". Presupuesto y llegada recalculados.", "ok");
  render();
  refreshEscalas();
  enrichTollLocations(S.casetasRuta);
}
async function refreshEscalas(){
  // Solo escalas y gasolineras del camino nuevo; el destino queda como está.
  if (!S.ruta || !S.ruta.geometry || !S.destino) return;
  const parts = [];
  sampleRoutePoints(S.ruta.geometry, 40).slice(0, 6).forEach(pt => {
    const a = "(around:5000," + pt.lat + "," + pt.lon + ")";
    parts.push(`node["amenity"="fuel"]${a};`);
    parts.push(`node["tourism"~"attraction|museum|viewpoint"]${a};`);
    parts.push(`node["natural"~"beach|waterfall|hot_spring"]${a};`);
  });
  if (!parts.length) return;
  try {
    const elements = await overpassRaw("[out:json][timeout:25];(" + parts.join("") + ");out center tags 120;");
    const fuels = [], escalas = [];
    elements.forEach(p => {
      const t = p.tags || {};
      if (t.amenity === "fuel"){ fuels.push({ nombre: p.nombre || "Gasolinera", lat: p.lat, lon: p.lon }); return; }
      if (!p.nombre || haversineKm(S.destino, p) <= 12) return;
      const c = classifyPlace(p);
      c.esEscala = true; c.desvioKm = Math.round(distToRouteKm(p) * 10) / 10;
      escalas.push(c);
    });
    const destinoLugares = S.lugares.filter(p => !p.esEscala);
    const ids = new Set(destinoLugares.map(p => p.id));
    S.lugares = sortPlaces(destinoLugares.concat(escalas.filter(p => !ids.has(p.id))));
    if (fuels.length) S.gasolineras = fuels.slice(0, 20);
    save(); render();
    enrichPlacePhotos();
  } catch(e){ /* se quedan las escalas anteriores con su desvío recalculado */ }
}
async function planRoute(){
  if (!S.origen || !S.destino) return;
  const t0 = Date.now();
  showRouteLoader("Trazando tu ruta por carretera…", 18);
  banner("Calculando ruta y buscando lugares en vivo…");
  const stops = S.seleccion.filter(p => p.esEscala);
  const coords = [S.origen, ...stops, S.destino].map(p => p.lon + "," + p.lat).join(";");
  const prev = prevTollMontos();
  try {
    const alt = stops.length ? "" : "&alternatives=3";
    const r = await fetchJSON("https://router.project-osrm.org/route/v1/driving/" + coords + "?overview=full&geometries=geojson&steps=true" + alt);
    if (!r.routes || !r.routes.length) throw new Error("sin ruta");
    setRouteStage("Buscando las casetas de tu carretera…", 55);
    S.rutaAlts = dedupeRouteAlts(r.routes.slice(0, 3).map(route => {
      const geometry = route.geometry.coordinates.map(c => [c[1], c[0]]);
      const tolls = finalizeTolls([], {}, geometry);
      return { km: route.distance / 1000, mins: route.duration / 60, geometry,
               carreteras: mainRoads(route),
               casetas: tolls.length, totalIda: tolls.reduce((a,c) => a + tollEffective(c), 0) };
    }));
    S.rutaEstimada = false;
    applyRouteChoice(0, prev);
  } catch(e){
    const km = haversineKm(S.origen, S.destino) * 1.25;
    S.rutaAlts = [{ km, mins: km / 70 * 60, geometry: [[S.origen.lat, S.origen.lon], [S.destino.lat, S.destino.lon]], casetas: 0, totalIda: 0 }];
    S.rutaEstimada = true;
    applyRouteChoice(0, prev);
    banner("Tu ruta va estimada por distancia mientras mejora la conexión. Toca «Calcular ruta y lugares» para afinarla con la carretera real.");
  }
  setRouteStage("Casi listo: armando tu presupuesto…", 85);
  save(); render();
  const espera = Math.max(0, 1100 - (Date.now() - t0));
  setTimeout(() => {
    hideRouteLoader();
    if (S.ruta && !S.rutaEstimada)
      banner("Ruta lista: " + S.ruta.km.toFixed(0) + " km" + (S.casetasRuta.length ? ", " + S.casetasRuta.length + " caseta(s) (" + money(S.casetasIda) + " aprox. de ida)" : ", por libre sin casetas") + (S.rutaAlts.length > 1 ? ". Hay " + S.rutaAlts.length + " rutas disponibles: elige tu camino en Viaje o en el Mapa." : "") + " Buscando lugares y hoteles para darte un cálculo más preciso…", "ok");
  }, espera);
  loadPlacesLive();
  googleTolls();
}
/* Overpass robusto: UNA sola consulta combinada (nunca 20 en paralelo, eso satura
   el servidor y deja todo vacío), con espejos, timeout por intento y espera entre
   reintentos. Si Overpass no responde, se usa Nominatim como respaldo en vivo. */
const OVERPASS_ENDPOINTS = [
  { url: "https://overpass-api.de/api/interpreter", timeout: 25000 },
  { url: "https://maps.mail.ru/osm/tools/overpass/api/interpreter", timeout: 35000 },
  { url: "https://z.overpass-api.de/api/interpreter", timeout: 20000 },
  { url: "https://overpass.kumi.systems/api/interpreter", timeout: 15000 }
];
async function overpassRaw(query){
  let lastErr = null;
  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++){
    const ep = OVERPASS_ENDPOINTS[i];
    try {
      const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), ep.timeout) : null;
      const r = await fetch(ep.url, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query), signal: ctl ? ctl.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json(); // algunos espejos caídos responden HTML con 200: esto lo detecta
      if (!j || !Array.isArray(j.elements)) throw new Error("respuesta inválida");
      return j.elements.map(el => {
        const t = el.tags || {};
        const la = el.lat != null ? el.lat : (el.center && el.center.lat);
        const lo = el.lon != null ? el.lon : (el.center && el.center.lon);
        if (la == null || lo == null) return null;
        return { id: "osm" + el.type + el.id, nombre: t.name || t["name:es"] || "", tags: t, lat: la, lon: lo };
      }).filter(Boolean);
    } catch(e){
      lastErr = e;
      // Si un servidor no responde (cola saturada), se intenta el siguiente espejo.
      if (i < OVERPASS_ENDPOINTS.length - 1) await new Promise(res => setTimeout(res, 2000 * (i + 1)));
    }
  }
  throw lastErr || new Error("Overpass no respondió");
}
function combinedQuery(){
  const d = S.destino, parts = [];
  const aroundD = r => "(around:" + r + "," + d.lat + "," + d.lon + ")";
  // Atracciones y comida del destino
  parts.push(`node["tourism"~"attraction|museum|viewpoint|zoo|theme_park|gallery|artwork"]${aroundD(10000)};`);
  parts.push(`way["tourism"~"attraction|museum|viewpoint|zoo|theme_park|gallery"]${aroundD(10000)};`);
  parts.push(`node["historic"]${aroundD(10000)};`);
  parts.push(`node["natural"~"beach|waterfall|peak|cave_entrance|hot_spring|spring"]${aroundD(10000)};`);
  parts.push(`way["leisure"~"park|nature_reserve"]${aroundD(10000)};`);
  parts.push(`node["amenity"="place_of_worship"]["wikidata"]${aroundD(10000)};`);
  parts.push(`node["amenity"~"restaurant|cafe|marketplace"]["name"]${aroundD(10000)};`);
  // Hoteles recomendados cerca del destino
  parts.push(`node["tourism"~"hotel|hostel|guest_house|motel"]["name"]${aroundD(8000)};`);
  parts.push(`way["tourism"~"hotel|hostel|guest_house|motel"]["name"]${aroundD(8000)};`);
  // Escalas y gasolineras en el camino (muestras espaciadas, en la misma consulta)
  if (S.ruta && S.ruta.geometry){
    sampleRoutePoints(S.ruta.geometry, 40).slice(0, 6).forEach(pt => {
      const a = "(around:5000," + pt.lat + "," + pt.lon + ")";
      parts.push(`node["amenity"="fuel"]${a};`);
      parts.push(`node["tourism"~"attraction|museum|viewpoint"]${a};`);
      parts.push(`node["natural"~"beach|waterfall|hot_spring"]${a};`);
    });
    // Casetas: todas las del rectángulo de la ruta; luego se filtran por cercanía
    // real a la carretera (antes se muestreaba cada 15 km con radio 3 km y las
    // casetas entre muestras se perdían).
    const g = S.ruta.geometry;
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    g.forEach(p => { minLat = Math.min(minLat,p[0]); maxLat = Math.max(maxLat,p[0]); minLon = Math.min(minLon,p[1]); maxLon = Math.max(maxLon,p[1]); });
    if (maxLat - minLat < 5 && maxLon - minLon < 5){
      parts.push(`node["barrier"="toll_booth"](${(minLat-0.04).toFixed(4)},${(minLon-0.04).toFixed(4)},${(maxLat+0.04).toFixed(4)},${(maxLon+0.04).toFixed(4)});`);
    } else {
      sampleRoutePoints(g, 10).slice(0, 30).forEach(pt => parts.push(`node["barrier"="toll_booth"](around:6000,${pt.lat},${pt.lon});`));
    }
  }
  return "[out:json][timeout:50];(" + parts.join("") + ");out center tags 500;";
}
async function overpass(lat, lon, radius, kinds){
  // Compatibilidad para ¿A dónde voy?: una sola consulta, mismos espejos/reintentos.
  const around = "(around:" + radius + "," + lat + "," + lon + ")";
  const q = "[out:json][timeout:40];(node[\"tourism\"~\"attraction|museum|viewpoint\"]" + around +
    ";node[\"historic\"]" + around + ";node[\"natural\"~\"beach|waterfall\"]" + around + ";);out center tags 200;";
  return overpassRaw(q);
}
function distToGeometryKm(p, g){
  if (!g || g.length < 2) return Infinity;
  let best = Infinity;
  for (let i = 0; i < g.length; i++){
    const d = haversineKm({ lat: g[i][0], lon: g[i][1] }, p);
    if (d < best) best = d;
  }
  return best;
}
function distToRouteKm(p){
  if (!S.ruta || !S.ruta.geometry) return Infinity;
  return distToGeometryKm(p, S.ruta.geometry);
}
/* Dataset de referencia de casetas de México (nombre, lat, lon), cosechado de OpenStreetMap el 2026-12-22: 665 plazas únicas. La ruta y los lugares se consultan en vivo; esto solo ubica casetas sobre la ruta. */
const CASETAS_MX = [["",14.39182,-87.61517],["Peaje Palín",14.40852,-90.7019],["Peaje Santa Inés Petapa",14.48817,-90.54178],["Peaje Zona 4 de Villa Nueva",14.49325,-90.58559],["",14.49496,-90.50227],["Peaje El Carmen Zona 4 de Villa Nueva",14.4971,-90.57606],["Puesto de Cuarentena Las Palmas",14.49873,-91.41199],["Peaje Naciones Unidas",14.49904,-90.60026],["Peaje VAS: Zona 21",14.53792,-90.53571],["",14.54546,-91.4593],["peaje Siguatepeque",14.56321,-87.82796],["",14.59788,-90.52615],["RODOLFO ROBLES",14.67705,-92.14967],["Estación de Peaje Yojoa",15.03064,-87.92793],["",15.43722,-88.02098],["",15.46321,-87.96046],["",15.55978,-87.9849],["",15.82373,-87.89939],["",15.9074,-96.92801],["TEHUANTEPEC",16.16215,-95.28919],["",16.25734,-93.87548],["",16.46923,-96.74504],["IXTEPEC A1",16.56147,-95.1354],["Jiquipilas",16.62111,-93.6017],["CHIAPA DE CORZO",16.73065,-93.00949],["Ocozocoautla",16.73849,-93.40038],["Pinotepa",16.83049,-99.75869],["Metlapil",16.85581,-99.75396],["OCOZOCOAUTLA",16.86314,-93.40679],["",16.88595,-99.83937],["",16.88615,-92.72531],["",16.8997,-96.26086],["",16.90831,-96.36116],["",16.91119,-99.78029],["",16.92427,-96.3263],["",16.92832,-99.80191],["",16.93831,-99.81991],["La Venta Bis",16.94214,-99.82254],["",17.071,-88.98744],["Tikal ticket check station",17.11738,-89.67645],["Collection Booth",17.15941,-89.0696],["TECPAN",17.19699,-100.62676],["",17.25459,-92.10804],["Huitzo",17.27508,-96.91531],["Huitzo",17.27871,-96.91464],["MALPASITO",17.34879,-93.58626],["",17.39273,-92.0001],["",17.39476,-91.99102],["PALO BLANCO",17.42393,-99.46685],["Palenque Entrance Station #1",17.49175,-92.02522],["",17.59613,-99.39651],["",17.70737,-92.01782],["Suchixtlahuaca",17.72321,-97.35354],["Suchixtlahuaca",17.72661,-97.35275],["N39 USUMACINTA",17.85989,-91.78363],["ACAYUCAN",17.91008,-94.93729],["LAS CHOAPAS",17.94377,-94.1723],["",17.9476,-92.78524],["FELICIANO",18.00467,-101.96391],["FELICIANO",18.00568,-101.96178],["Cobro",18.01343,-94.39673],["DOVALI",18.01407,-94.44338],["Cobro",18.01513,-94.4537],["176 SANCHEZ MAGALLANES",18.03069,-93.81323],["Villahermosa",18.07609,-92.93062],["Villahermosa",18.07663,-92.93668],["Puente Coatzacoalcos I",18.11512,-94.41094],["Puente Caracol",18.13313,-96.13666],["",18.14712,-94.39692],["PAPALOAPAN",18.15958,-96.09671],["",18.23146,-99.21545],["Miahuatlán Nro 77",18.26463,-97.31552],["Cosamaloapan",18.33506,-95.82225],["CULIACAN",18.33622,-99.50833],["Tehuacán",18.48713,-97.45615],["ZACAPALCO",18.53793,-99.44743],["LAS LEÑAS",18.55382,-101.97214],["C BIS- TAXCO",18.58862,-99.55993],["DOVALI BIS",18.61285,-91.86077],["",18.6525,-99.00192],["",18.65285,-99.00951],["ALPUYECA",18.69856,-99.278],["Puente Tlacotalpan",18.70463,-95.64132],["Alpuyeca 101",18.723,-99.26005],["Puente de Alvarado",18.76986,-95.74458],["105 XOCHITEPEC",18.77494,-99.22533],["Puente de la Unidad",18.78552,-91.49485],["Aeropuerto",18.8025,-99.22057],["",18.83807,-96.73848],["Central de Abastos",18.83818,-99.21709],["116 Cuitláhuac",18.83944,-96.7469],["",18.85289,-99.66878],["27 Esperanza",18.87082,-97.38585],["",18.90349,-98.98532],["",18.9055,-98.9875],["Siglo XXI",18.91638,-98.48468],["Cabina de peaje: Caseta Cuyutlan",18.92782,-104.08149],["",18.93095,-99.02548],["Caseta",18.938,-98.13558],["",18.98466,-99.10892],["Via Atlixcayotl",19.00503,-98.27087],["",19.04602,-98.82822],["",19.04924,-98.02915],["26 AMOZOC",19.04968,-98.03223],["1 Bis TRES MARIA CA",19.0509,-99.24143],["1 Bis TRES MARIA CB",19.05633,-99.24105],["Amozoc III",19.06362,-98.06907],["",19.07265,-104.27071],["",19.07691,-98.15002],["Paso de los Toros",19.08168,-96.19846],["",19.0831,-98.18366],["",19.0844,-96.19649],["Mazapiltepec",19.10894,-97.67092],["",19.12245,-99.60207],["",19.12719,-98.26392],["",19.13152,-98.26815],["",19.13299,-99.79098],["",19.15098,-99.54914],["",19.15118,-99.54372],["SANATA CASILDA",19.15295,-101.97812],["SANATA CASILDA",19.15642,-101.97611],["",19.19654,-99.52516],["Zacatelco",19.21151,-98.26404],["",19.2336,-100.07229],["",19.23664,-99.14563],["",19.23921,-96.25793],["SAN MARTIN",19.24128,-98.38562],["TLALPAN",19.24252,-99.14871],["",19.25359,-98.44222],["",19.26609,-99.29449],["",19.27459,-97.82644],["",19.29035,-99.43492],["CHALCO",19.2923,-98.8825],["",19.2934,-98.87598],["",19.29588,-99.21299],["7 SAN MARCOS",19.29641,-98.87071],["",19.30011,-98.87519],["AUCAL",19.30157,-98.40406],["SAN MARTIN TEXMELUCA",19.3018,-98.40963],["Cuapiaxtla",19.30437,-97.80545],["",19.3058,-99.06093],["acceso",19.30599,-99.69485],["",19.30709,-98.87177],["Cuapiaxtla",19.31034,-97.79751],["La Antigua",19.32039,-96.31081],["El Cerrillo",19.32632,-99.51594],["",19.3292,-99.21188],["",19.33169,-99.31486],["",19.33469,-99.31255],["",19.34503,-99.23964],["",19.3455,-99.25306],["Valle de Bravo",19.34821,-99.98944],["",19.34895,-99.30662],["TARETAN",19.35192,-101.91733],["",19.35225,-99.30572],["",19.35444,-99.98301],["San Nicolás",19.35479,-99.48078],["TARETAN",19.35543,-101.91797],["",19.35986,-99.27335],["SANTA FE",19.36339,-99.26731],["",19.36737,-99.09521],["para el Cañón de Tacotalpan",19.36748,-96.75854],["",19.37469,-99.09724],["",19.37578,-99.54944],["",19.3776,-99.05874],["",19.37825,-99.08675],["",19.37958,-99.17675],["",19.38097,-99.55551],["Toluca-Zitacuaro Libre Toll Both",19.38122,-99.80879],["La Hortaliza",19.38133,-99.80594],["",19.39532,-99.29525],["",19.39706,-96.62162],["Ayotuxco",19.40067,-99.38098],["El Dorado",19.40821,-99.71602],["",19.40923,-103.52788],["Bosque Real",19.41889,-99.29919],["",19.42568,-98.99864],["Chamapa-Autovan",19.4345,-99.30367],["",19.43581,-98.99842],["Chamapa",19.43986,-99.29708],["ZURUMUCAPIO",19.44152,-101.88286],["",19.45069,-98.91113],["",19.45244,-100.2819],["",19.45841,-99.03363],["",19.46878,-99.31135],["ENTRONQUE PEÑON",19.46884,-99.00443],["",19.47432,-96.77538],["ZIRAHUEN A1",19.48238,-101.73107],["A-6",19.48645,-99.01578],["",19.4873,-99.31066],["",19.49598,-98.94732],["PEÑON TEXCOCO",19.50288,-98.91268],["ZIRAHUEN",19.50559,-101.65935],["Cantona",19.50698,-97.49655],["Cantona",19.50894,-97.49715],["",19.51251,-99.16276],["SANCTORUM",19.51301,-98.46815],["",19.51363,-99.16524],["",19.51371,-99.17537],["",19.5141,-99.15678],["SANCTORUM",19.51604,-98.46926],["",19.51611,-99.20792],["",19.51613,-99.10355],["SANCTORUM",19.51867,-98.47183],["",19.51916,-99.28622],["Payuca",19.52167,-97.63803],["",19.53103,-99.5274],["",19.54504,-99.2772],["Chapultepec",19.54548,-101.53581],["",19.54858,-99.27743],["",19.55173,-97.28952],["T-2 Conmex",19.57554,-99.02051],["",19.58255,-99.27111],["\"A-5 Hank Glez\". Km. 37+578",19.58487,-99.02805],["San Cristobal-Indios Verdes",19.5878,-99.04201],["",19.5904,-88.07128],["",19.59309,-103.59345],["",19.60064,-98.92554],["91 La Revolución",19.60284,-99.03797],["",19.60485,-99.20585],["Revolución",19.60898,-99.03404],["",19.60918,-99.237],["A-2",19.61088,-99.03857],["",19.61175,-99.0257],["",19.61617,-98.9483],["Km 21 Ojo de Agua",19.61877,-99.02946],["CALPULALPAN Km 88 + 806.50",19.6203,-98.54819],["Las Vigas",19.63053,-97.12793],["",19.63528,-99.20514],["Seybaplaya",19.6367,-90.67208],["",19.63777,-99.16445],["",19.63792,-99.15587],["",19.63827,-99.15929],["",19.66536,-99.00206],["",19.69397,-99.08037],["",19.7023,-99.08517],["",19.70424,-99.08744],["Cuto",19.71075,-101.33716],["TEPOTZOTLAN",19.71535,-99.20758],["",19.74121,-101.10056],["CD. SAHAGUN - 1",19.75605,-98.62909],["",19.76001,-97.54827],["Atlacomulco",19.76242,-99.85561],["",19.79851,-97.4562],["",19.81992,-99.23989],["",19.82267,-99.23586],["JOROBAS 1",19.82595,-99.25004],["TULANCINGO - 4",19.83368,-98.70007],["",19.83766,-99.9455],["",19.86143,-98.06069],["",19.86326,-98.0562],["Contepec",19.87573,-100.18806],["Contepec",19.87653,-100.17648],["",19.88134,-101.20272],["HUANIQUEO",19.88341,-101.51103],["",19.8855,-101.01005],["JERAHUARO A2",19.89363,-100.65124],["JERAHUARO A1",19.89449,-100.64674],["ZINAPECUARO",19.90169,-100.78842],["ATLACOMULCO II",19.9118,-99.85248],["ACAMBAY",19.92341,-99.8442],["PACHUCA",19.92744,-98.89147],["",19.93326,-103.52989],["AJOLOAPAN - 2",19.95599,-99.05419],["CUITZEO A2",19.96861,-101.16086],["PANINDICUARO",19.97218,-101.75699],["JILOTEPEC",19.97659,-99.53147],["QUERETARO 2",19.99657,-99.49053],["QUERETARO 3",19.99785,-99.49206],["QUERETARO 1",19.99872,-99.48756],["QUERETARO 4",19.99986,-99.48923],["",20.04017,-96.68047],["",20.04388,-96.68413],["ATITALAQUIA",20.06615,-99.21859],["TULA II - 2",20.07164,-99.36824],["TULA II - 3",20.07267,-99.36983],["ENTRONQUE LA CINTA",20.07344,-101.13662],["",20.07687,-101.13677],["",20.07855,-87.60986],["TULA I",20.09821,-99.28509],["TULA I - 4",20.09944,-99.28337],["TULA I",20.09972,-99.28059],["Los Reyes",20.13512,-98.12285],["84 Tejocotal",20.14738,-98.28652],["Tejocotal",20.14934,-98.28796],["",20.17349,-102.24391],["ECUANDUREO",20.17504,-102.19134],["Cobre ENTRONQUE URIANGATO",20.18292,-101.15728],["",20.18665,-98.02983],["PUENTE NACIONAL NAUTLA",20.21022,-96.77873],["POLOTITLAN",20.22591,-99.8107],["Peaje Vista Hermosa",20.26916,-102.44311],["Peaje Valle Hermoso A1",20.26983,-102.43916],["",20.2778,-100.05911],["",20.29011,-99.94973],["Palmillas",20.29078,-99.91977],["PALMILLAS",20.2958,-99.92834],["",20.32315,-102.56726],["",20.34838,-100.27753],["LAPIEDAD",20.35278,-102.02521],["VALTERILLA",20.37292,-101.14833],["",20.37345,-103.57624],["",20.38827,-100.01284],["La Piedad - Guadalajara",20.39545,-101.99807],["",20.39558,-101.9934],["OCOTLAN",20.40594,-102.73907],["",20.41589,-103.55705],["PUENTE NACIONAL TECOLUTLA",20.43778,-97.0865],["El Piñal",20.45882,-97.85385],["",20.45911,-97.24645],["TOTOMOXTLE Entronque Cazones",20.46067,-97.24639],["",20.49762,-100.5881],["",20.50667,-100.87092],["",20.50965,-100.7652],["Apaseo El Grande",20.5112,-100.59946],["",20.53371,-100.62764],["ENTRONQUE VALTERILLA A1",20.54264,-101.13777],["",20.54714,-101.13714],["VALTERILLA A1",20.55308,-101.13635],["",20.57115,-100.48085],["QUERETARO",20.5721,-100.47282],["",20.57278,-103.10132],["VILLAGRAN 2",20.57946,-100.99236],["VILLAGRAN",20.58223,-100.99217],["",20.58671,-103.10111],["",20.58804,-103.09848],["",20.58867,-103.10173],["",20.59079,-87.11085],["",20.59087,-101.14412],["CERRO GORDO",20.59105,-101.1367],["",20.59225,-101.14141],["",20.59758,-101.17746],["SALAMANCA",20.59844,-101.18088],["YOSTIRO",20.60114,-101.43854],["LA JOYA",20.60493,-103.13905],["",20.61099,-97.61446],["",20.61565,-103.24275],["",20.61925,-103.21587],["",20.62016,-103.20503],["Mendoza Salamanca-León",20.67295,-101.21359],["13 Puente Tuxpan",20.68843,-97.4946],["",20.69898,-87.14428],["CHICHIMEQUILLAS",20.70557,-100.34372],["Cobros LAS ARANDAS 2",20.73438,-101.38221],["ARANDAS",20.73749,-101.38001],["",20.75292,-97.48238],["\"La Cruz de Huanacaxtle\"",20.77499,-105.37422],["EL ARENAL",20.77876,-103.66239],["",20.7797,-105.2539],["\"San Vicente\"",20.7814,-105.36996],["Ingreso al Diente",20.78478,-103.39907],["TEPATITLAN AUX.",20.82086,-102.79397],["TEPATITLAN",20.82464,-102.79502],["TEQUILA",20.85421,-103.86106],["",20.89549,-87.43954],["",20.89997,-87.43498],["",20.93008,-97.68071],["Caseata Plan de Barrancas Cuerpo A",20.94751,-104.06293],["",20.96144,-101.3848],["",20.97215,-101.29982],["",20.98247,-101.29012],["Loza de Barrera",20.98386,-101.54223],["a Puerto Interior",20.98446,-101.53551],["PLAN DE BARRANCAS",21.00533,-104.14418],["",21.00717,-101.51156],["",21.03056,-102.55494],["\"La Peñita\"",21.06637,-105.21826],["LEON Linea 8",21.06938,-101.67948],["\"La Peñita\"",21.07023,-105.21728],["LEON Linea 5",21.08187,-101.74581],["\"Amado Nervo\"",21.08902,-104.71734],["",21.09826,-101.77869],["LEON",21.10274,-101.78456],["JALOSTOTITLAN",21.11783,-102.45762],["JALOSTOTITLAN",21.12023,-102.45558],["Ramal a Compostela",21.20441,-104.88637],["TEQUEPEXPAN",21.2137,-104.59341],["SAN JUAN A2",21.22532,-102.31341],["Compostela (53)",21.22945,-104.88744],["",21.32435,-97.62569],["",21.32717,-97.62735],["SANTA MARIA DE ORO",21.32748,-104.66399],["",21.37417,-104.70892],["",21.39099,-104.82812],["ENCARNACION",21.48967,-102.2432],["",21.49017,-101.76332],["",21.4985,-104.8134],["cobro",21.5073,-105.20108],["",21.56083,-104.96793],["",21.56142,-104.97078],["TRAPICHILLO",21.57176,-104.98747],["Estación de Inspección de Aguascalientes",21.67623,-102.28867],["",21.80547,-101.01441],["",21.80928,-101.01524],["",21.81343,-101.01269],["Estación Yago",21.84455,-105.08564],["Estación Yago",21.84686,-105.08524],["",21.86353,-99.62339],["",21.87365,-101.60154],["",21.90233,-98.95291],["",21.9042,-98.95544],["",21.90491,-99.3849],["",21.90546,-98.95282],["",21.93926,-99.27005],["",21.94022,-99.27379],["Ruiz",21.95184,-105.11607],["Ruiz A2",21.95305,-105.12094],["Autovía San Luis",21.96761,-99.17462],["",22.00581,-102.35783],["",22.07254,-100.63801],["Libramiento Oriente de San Luis Potosí",22.12975,-100.82513],["PUENTE PANUCO",22.14877,-98.14491],["",22.15643,-101.07203],["",22.1635,-101.07921],["",22.20334,-97.93746],["Puente Tampico",22.21836,-97.82473],["",22.22262,-100.63166],["LOMA REAL",22.27588,-97.89336],["",22.29989,-100.97131],["",22.31927,-100.28472],["Cerritos",22.4284,-100.31961],["",22.44036,-100.3346],["",22.4422,-100.33941],["Acaponeta",22.45385,-105.42475],["Acaponeta A2",22.45409,-105.41881],["",22.4761,-100.38624],["",22.50321,-97.90095],["",22.52078,-100.65648],["",22.63026,-100.11336],["Cobros Nro 87 ZACATECAS",22.71078,-102.44883],["",22.84654,-102.56696],["",22.84703,-102.56329],["",22.92429,-109.9173],["CALERA",22.94185,-102.68988],["",22.95345,-102.69226],["",22.95419,-109.9737],["",22.96486,-102.71369],["",22.98006,-105.87249],["ROSARIO",22.98492,-105.87668],["n°86 San José del Cabo",23.04991,-109.71957],["MORFIN CHAVEZ",23.17797,-102.82869],["Cobros No 98 Mesillas",23.25497,-106.05396],["Cobros Nro 98 Mesillas",23.2584,-106.05092],["MARMOL",23.47122,-106.56958],["Matehuala Omega",23.66401,-100.60727],["",23.70623,-105.57126],["",23.78958,-103.79115],["",23.86455,-105.23321],["",23.87075,-105.19144],["Durango",24.00514,-104.73448],["",24.02051,-104.69107],["",24.03438,-104.63804],["",24.03501,-104.65278],["",24.03627,-104.64957],["Durango",24.13173,-104.53408],["QUILA",24.39703,-107.27091],["COSTA RICA",24.57024,-107.43017],["YERBANIS",24.73073,-103.86195],["",24.74884,-107.46216],["Libramiento de CULIACAN",24.74894,-107.56861],["",24.94889,-107.54568],["CUENCAME",24.98101,-103.73543],["LOS CHORROS",25.18675,-100.73201],["HUACHICHIL",25.2455,-100.80149],["",25.39301,-108.12774],["",25.39485,-108.12988],["Casera de Cobro Nro 162 PLAN DE AYALA",25.44421,-101.30389],["1P",25.44833,-101.06706],["PLAYA 1 A2",25.45693,-101.06368],["LA CARBONERA",25.51095,-100.86835],["PUENTE SINALOA",25.51293,-108.34764],["LEON GUZMAN",25.52054,-103.63944],["CADEREYTA",25.60106,-100.00576],["",25.60742,-100.00122],["PLAYA 2P",25.61229,-100.9134],["P2 A2",25.61594,-100.90851],["",25.62224,-100.07125],["LA CUCHILLA",25.62701,-102.87836],["",25.64915,-103.36145],["",25.65053,-103.36921],["",25.656,-99.63107],["",25.66288,-99.62859],["Inicia Autopista Reynosa o Aeropuerto Mty",25.69166,-100.15771],["",25.69474,-100.56945],["",25.6962,-100.5773],["",25.75831,-99.37399],["",25.77523,-100.15933],["",25.78207,-100.47288],["",25.78455,-100.4753],["",25.78488,-100.47054],["",25.78769,-100.1685],["",25.79051,-100.46353],["",25.79563,-100.45756],["",25.81291,-99.17366],["PC 128 Gral. Savio",25.8135,-99.16958],["",25.81802,-100.39333],["",25.83389,-100.30583],["LOS TOMATES",25.87422,-97.47466],["MATAMOROS",25.89138,-97.50397],["",25.89388,-97.50578],["",25.89933,-97.49704],["",25.90681,-97.43405],["BERMEJILLO Nro 160",25.92371,-103.62213],["",25.94473,-98.22759],["",25.97634,-109.03352],["",25.98765,-98.43161],["",26.01248,-98.22613],["Puente Libre Comercio",26.02166,-97.73883],["NUEVO PROGRESO",26.03623,-97.95446],["REYNOSA PHARR",26.04181,-98.20883],["",26.05939,-98.08017],["LAS FLORES",26.06055,-97.9504],["",26.06901,-98.07361],["",26.08866,-98.20189],["REYNOSA",26.09324,-98.27093],["",26.09703,-98.27128],["",26.10968,-98.34486],["",26.14354,-98.31433],["",26.31188,-98.84191],["AGUALEGUAS A1",26.33977,-100.07119],["CAMARGO",26.36246,-98.80634],["",26.36678,-98.80179],["MIGUEL ALEMAN",26.4029,-99.02067],["",26.4046,-99.01768],["SABINAS AUX",26.5083,-100.00893],["SABINAS",26.51208,-100.00719],["",26.58284,-99.14261],["CEBALLOS Nro 161",26.58669,-104.05775],["Peaje VALLECITOS",26.64236,-99.94219],["",26.71051,-107.08402],["",26.71081,-107.30367],["Peaje Estación Don Nro 149",26.84984,-109.3732],["",27.03318,-104.95356],["Savalza",27.08225,-104.84153],["Jimenez",27.245,-104.93329],["Navojoa - Cd. Obregón",27.32042,-109.71974],["",27.49815,-99.50275],["",27.53923,-99.45146],["NUEVO LAREDO III",27.59523,-99.54158],["ESPERANZA",27.60373,-109.9391],["",27.6045,-109.89874],["",27.60909,-107.55817],["",27.67337,-97.1749],["SOLIDARIDAD",27.69737,-99.74777],["Camargo",27.73092,-105.1977],["Agricultural Check Point",27.99174,-114.01302],["",28.02703,-97.04565],["GUAYMAS",28.03649,-110.92413],["Saucillo",28.04643,-105.32924],["",28.17664,-108.18596],["",28.19063,-108.20948],["",28.30339,-100.91006],["Cobro",28.32736,-106.55038],["",28.58699,-105.54796],["Jimenez",28.60347,-105.95134],["PIEDRAS NEGRAS",28.70523,-100.51304],["",28.72364,-106.92799],["",28.76668,-106.75327],["Sacramento",28.79052,-106.13926],["",28.80275,-106.45302],["Sacramento",28.86021,-106.21651],["",29.05499,-105.10469],["",29.09211,-95.11167],["152 HERMOSILLO",29.22071,-110.93022],["",29.2938,-103.49627],["CD ACUÑA",29.32529,-100.92841],["",29.32708,-98.62211],["",29.33293,-100.92101],["",29.33357,-98.62459],["",29.45852,-98.69996],["",29.463,-98.70203],["Ojo Laguna",29.48166,-106.40671],["",29.52134,-98.47491],["",29.52318,-98.47925],["",29.52528,-98.47326],["",29.52735,-98.47629],["",29.53965,-98.75388],["",29.60441,-98.60868],["Galeana",30.00432,-107.24254],["",30.14341,-96.39236],["",30.20424,-97.6643],["",30.20546,-97.67062],["",30.20825,-97.67046],["",30.20923,-97.66595],["",30.21078,-92.01938],["",30.34158,-98.13176],["",30.41433,-97.88652],["Villa Ahumada",30.43706,-106.52189],["",30.49597,-98.81982],["",30.59355,-111.51846],["Número 153 MAGDALENA",30.62928,-110.94872],["",30.79012,-92.2842],["",31.06133,-97.81915],["Nogales",31.25835,-110.97478],["",31.34517,-106.42353],["",31.41182,-106.19557],["",31.43099,-106.1517],["",31.4355,-106.14403],["",31.44158,-109.91403],["Patagonia Lake",31.49339,-110.85438],["",31.57688,-106.66674],["International Toll Booth",31.67101,-106.34019],["",31.67286,-106.33653],["Entrada Trepachanga",31.6819,-106.50633],["",31.74217,-110.88683],["Puente Internacional Paso del Norte",31.7459,-106.48638],["",31.74961,-106.48714],["",31.7502,-106.48336],["",31.75822,-106.40181],["",31.79551,-106.39234],["",31.79737,-106.39497],["ENSENADA Nro 36",31.90308,-116.73274],["Saguaro National Park Entrance Station",32.18003,-110.73577],["",32.2167,-111.13045],["",32.28391,-117.03019],["",32.28567,-117.03272],["",32.30996,-110.82312],["Rosarito",32.31116,-117.04438],["",32.33596,-117.05489],["",32.34079,-108.6974],["",32.37513,-114.76069],["",32.39687,-110.6921],["SAN LUIS RIO COLORADO",32.49166,-114.80875],["",32.50811,-116.98375],["Playas de Tijuana Nro 34",32.51406,-117.10953],["EL HONGO",32.52172,-116.32002],["Cobre TECATE",32.52592,-116.69024],["MEXICALI OMEGA",32.53352,-115.42076],["",32.53359,-115.40861],["",32.53987,-117.029],["",32.54178,-117.02637],["",32.54406,-117.03514],["",32.54536,-117.02999],["Tijuana-Tecate",32.54569,-116.85219],["",32.54655,-116.93761],["ESPERANZA 1",32.55119,-116.62151],["LA RUMOROSA",32.55587,-116.03649],["La Rumorosa",32.56259,-116.04797],["",32.57672,-117.08643],["",32.5778,-116.95889],["Sesame Place Parking Lot",32.58925,-117.00922],["",32.62177,-96.97899],["",32.62805,-115.24893],["CA-125 Toll Gantry",32.63235,-116.97133],["CA-125 Toll Gantry",32.64507,-116.96994],["CA-125 Toll Gantry",32.64808,-116.97119],["",32.65667,-115.47754],["CA-125 Toll Gantry",32.65729,-116.97336],["",32.65914,-115.4756],["",32.65938,-115.48069],["CA-125 Toll Gantry",32.66055,-116.97857],["",32.66883,-114.59742],["CA-125 Toll Gantry",32.67274,-116.98524],["",32.68043,-94.17621],["",32.7095,-117.1699],["",32.71833,-117.17237],["",32.71987,-114.72794],["",32.73103,-117.2074],["",32.73794,-117.18452],["",32.75461,-97.07026],["",32.75784,-109.70769],["",32.76324,-117.23087],["",32.76414,-117.22635],["",32.76725,-96.86748],["White Sands National Park",32.78262,-106.17568]];
function datasetTollsOnGeometry(geometry){
  // Dataset completo de casetas de México (OpenStreetMap, cosechado 2026-12-22)
  // embebido en la app: las casetas se calculan al instante contra tu carretera,
  // sin depender de que el servidor de lugares responda.
  if (!geometry || geometry.length < 2) return [];
  const out = [];
  for (const [nombre, lat, lon] of CASETAS_MX){
    const t = { nombre, lat, lon, monto: 0 };
    if (distToGeometryKm(t, geometry) <= 1.0) out.push(t);
  }
  // Plazas con tarifa publicada que el dataset no traiga pegadas a la ruta
  TARIFAS_CASETAS.forEach(t => {
    if (t.lat == null) return;
    const k = { nombre: t.nombre, lat: t.lat, lon: t.lon, monto: 0 };
    if (distToGeometryKm(k, geometry) <= 2.5 && !out.some(x => haversineKm(x, k) < 1.5)) out.push(k);
  });
  return out;
}
function finalizeTolls(rawTolls, prevMontos, geometry){
  geometry = geometry || (S.ruta && S.ruta.geometry);
  // Base: dataset embebido. Complemento: casetas que Overpass traiga en vivo.
  let tolls = datasetTollsOnGeometry(geometry);
  (rawTolls || []).filter(t => distToGeometryKm(t, geometry) <= 1.2).forEach(t => {
    if (!tolls.some(x => haversineKm(x, t) < 1.5)) tolls.push(t);
  });
  // Sin duplicados de carriles/plazas vecinas: se prefiere la que trae nombre
  tolls.sort((a,b) => (b.nombre ? 1 : 0) - (a.nombre ? 1 : 0));
  const dedup = [];
  tolls.forEach(t => { if (!dedup.some(x => haversineKm(x, t) < 1.5)) dedup.push(t); });
  dedup.forEach(t => {
    t.monto = (prevMontos || {})[t.lat.toFixed(3) + "|" + t.lon.toFixed(3)] || t.monto || 0;
    if (!t.nombre) t.nombre = "Caseta (sin nombre en el mapa)";
    const m = matchTarifa(t.nombre, t.lat, t.lon);
    if (m){
      t.tarifa = m.tarifaAuto; t.tarifaAnio = m.anio || ""; t.corredor = m.corredor || "";
      t.nombre = m.nombre;
    }
  });
  // Una misma plaza publicada puede aparecer varias veces (cuerpos/auxiliares
  // a kilómetros): se cobra una vez, se cuenta una vez.
  const seenTarifa = new Set();
  let out = dedup.filter(t => {
    if (!t.tarifa) return true;
    if (seenTarifa.has(t.nombre)) return false;
    seenTarifa.add(t.nombre); return true;
  });
  out = estimateTolls(out, geometry);
  // Entre dos plazas de tarifa publicada, las casetas estimadas suelen ser
  // auxiliares de entrada/salida parcial del mismo tramo (el viaje completo
  // ya paga en las plazas principales): no se suman para no cobrar doble.
  const pub = out.filter(t => t.tarifa);
  if (pub.length >= 2){
    const first = pub[0].kmRuta, last = pub[pub.length - 1].kmRuta;
    out = out.filter(t => t.tarifa || t.kmRuta <= first || t.kmRuta >= last);
    out = estimateTolls(out, geometry);
  }
  return out;
}
function hotelCostoDefault(){ return LEVELS[S.nivel].hospedaje; }
const HOTEL_TAG_KEYS = ["tourism","stars","phone","contact:phone","website","contact:website","email","contact:email",
  "internet_access","wifi","parking","swimming_pool","restaurant","air_conditioning","breakfast","capacity","rooms","beds","addr:street","addr:housenumber","addr:city"];
function hotelTags(t){
  const out = {};
  HOTEL_TAG_KEYS.forEach(k => { if (t && t[k]) out[k] = t[k]; });
  return out;
}
function finalizeHotels(raw){
  const seen = new Set();
  return raw.filter(h => h.nombre).map(h => {
    const tags = hotelTags(h.tags);
    const hotel = {
      id: h.id || ("hotel" + h.lat.toFixed(4) + h.lon.toFixed(4)),
      nombre: h.nombre, lat: h.lat, lon: h.lon, tags,
      distKm: Math.round(haversineKm(S.destino, h) * 10) / 10,
      costoNoche: 0, foto: h.foto || "", fotos: h.fotos || []
    };
    hotel.costoNoche = precioHotelDefault(hotel);
    return hotel;
  }).filter(h => h.distKm <= 15).filter(h => {
    const k = h.nombre.toLowerCase() + "|" + h.lat.toFixed(3);
    if (seen.has(k)) return false; seen.add(k); return true;
  }).sort((a,b) => a.distKm - b.distKm).slice(0, 12);
}
async function nominatimFallback(){
  // Overpass saturado: Nominatim (mismo OpenStreetMap) sí responde. Consultas
  // secuenciales con pausa, como pide su política de uso.
  const d = S.destino;
  const vb = (d.lon-0.11) + "," + (d.lat+0.10) + "," + (d.lon+0.11) + "," + (d.lat-0.10);
  const searches = [
    ["hotel", "hotel"], ["playa", "playa"], ["museo", "museo"],
    ["parque", "parque"], ["mirador", "mirador"], ["restaurante", "comida"]
  ];
  const places = [], hotels = [];
  for (const [term, kind] of searches){
    try {
      const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=12&bounded=1&accept-language=es&viewbox=" + vb + "&q=" + encodeURIComponent(term);
      const res = await fetchJSON(url, { headers: { "Accept": "application/json" } }, 0);
      res.forEach(r => {
        const p = { id: "nom" + r.osm_type + r.osm_id, nombre: (r.name || r.display_name.split(",")[0]).trim(),
                    lat: Number(r.lat), lon: Number(r.lon), tags: {} };
        if (!p.nombre || isNaN(p.lat)) return;
        if (kind === "hotel"){ if (/hotel|hostel|posada|suites|resort|motel|casa|villa|departamento|hospedaje/i.test(p.nombre)) hotels.push(p); return; }
        const info = CAT_INFO[kind] || CAT_INFO.otro;
        places.push({ id: p.id, nombre: p.nombre, lat: p.lat, lon: p.lon, cat: info.cat, tipo: kind, tags: {}, mins: info.mins,
          costo: info.costo, hora: info.hora, prio: info.prio, wiki: "", horario: "", desc: "", foto: "",
          esEscala: false, desvioKm: 0 });
      });
    } catch(e){ /* sigue con la siguiente búsqueda */ }
    await new Promise(res => setTimeout(res, 1100));
  }
  return { places, hotels };
}
async function loadPlacesLive(){
  if (!S.destino) return;
  cargandoLugares = true;
  // Caché de 24 h: muestra al instante y refresca en segundo plano
  try {
    const cached = JSON.parse(localStorage.getItem(placesCacheKey()) || "null");
    if (cached && Date.now() - cached.ts < 86400000 && cached.lugares && cached.lugares.length){
      S.lugares = cached.lugares; S.gasolineras = cached.gasolineras || []; // casetas: siempre del dataset contra la ruta actual
      S.hotelesCerca = cached.hotelesCerca || [];
      S.lugaresFuente = "actualizándose…";
      save(); render();
    }
  } catch(e){}
  banner("Buscando lugares y hoteles para darte un cálculo más preciso… tu ruta y casetas ya están listas.");
  const prevMontos = {};
  S.casetasRuta.forEach(c => { prevMontos[c.lat.toFixed(3) + "|" + c.lon.toFixed(3)] = c.monto || 0; });
  try {
    const elements = await overpassRaw(combinedQuery());
    const places = [], fuels = [], rawTolls = [], rawHotels = [];
    elements.forEach(p => {
      const t = p.tags || {};
      if (t.barrier === "toll_booth"){ rawTolls.push({ nombre: p.nombre, lat: p.lat, lon: p.lon }); return; }
      if (/^(hotel|hostel|guest_house|motel)$/.test(t.tourism || "")){ rawHotels.push(p); return; }
      if (t.amenity === "fuel"){ fuels.push({ nombre: p.nombre || "Gasolinera", lat: p.lat, lon: p.lon }); return; }
      if (!p.nombre) return;
      const c = classifyPlace(p);
      if (haversineKm(S.destino, p) > 12){ c.esEscala = true; c.desvioKm = Math.round(distToRouteKm(p) * 10) / 10; }
      places.push(c);
    });
    S.lugares = sortPlaces(places);
    S.hotelesCerca = finalizeHotels(rawHotels);
    S.casetasRuta = finalizeTolls(rawTolls, prevMontos);
    S.gasolineras = fuels.slice(0, 20);
    applyTollSum();
    S.lugaresFuente = "en vivo";
    try { localStorage.setItem(placesCacheKey(), JSON.stringify({ ts: Date.now(), lugares: S.lugares, casetasRuta: S.casetasRuta, gasolineras: S.gasolineras, hotelesCerca: S.hotelesCerca })); } catch(e){}
    save();
    banner("Listo: " + S.lugares.length + " lugares, " + S.hotelesCerca.length + " hoteles cerca y " + S.casetasRuta.length + " caseta(s) en tu ruta. Agrégalos desde el mapa; el hotel, en Presupuesto.", "ok");
    cargandoLugares = false;
    render();
    enrichTollLocations(S.casetasRuta);
    enrichPlacePhotos();
    enrichWikipedia();
    enrichHotelPhotos();
  } catch(e){
    // Overpass no respondió tras los reintentos: respaldo en vivo con Nominatim
    // para lugares/hoteles y plazas conocidas para casetas. Nunca vacío en silencio.
    try {
      const fb = await nominatimFallback();
      if (fb.places.length || fb.hotels.length){
        S.lugares = sortPlaces(fb.places);
        S.hotelesCerca = finalizeHotels(fb.hotels);
        S.casetasRuta = finalizeTolls([], prevMontos);
        applyTollSum();
        S.lugaresFuente = "lugares principales de la zona";
        save();
        banner("Listo: te mostramos los lugares principales de la zona (" + S.lugares.length + " lugares y " + S.hotelesCerca.length + " hoteles) y las casetas calculadas sobre tu ruta. Algunos lugares más pueden aparecer en unos momentos con «Actualizar lugares».", "ok");
        cargandoLugares = false;
        render();
        enrichTollLocations(S.casetasRuta);
        enrichPlacePhotos();
        enrichHotelPhotos();
        return;
      }
      throw new Error("sin respaldo");
    } catch(e2){
      const key = S.destino.nombre.toLowerCase().includes("taxco") ? "taxco" : null;
      S.casetasRuta = finalizeTolls([], prevMontos);
      applyTollSum();
      if (key){
        S.lugares = FALLBACK[key].map((p,i) => ({ id:"fb"+i, nombre:p.nombre, lat:p.lat, lon:p.lon, cat:p.cat, tipo:p.cat, tags:{}, mins:p.mins, costo:p.costo, hora:p.hora, prio: i<2?"imperdible":"si", wiki:"", horario:"", desc:p.desc, descFuente:"", foto:"", esEscala:false, desvioKm:0 }));
        S.lugaresFuente = "lugares principales";
        banner("Te mostramos los lugares principales de Taxco; la lista se completa sola en cuanto haya buena conexión.", "ok");
      } else {
        S.lugares = []; S.lugaresFuente = "cargándose";
        banner("Tu ruta y presupuesto ya están calculados" + (S.casetasRuta.length ? ", con las casetas de tu carretera" : "") + ". Los lugares de la zona se están cargando: toca «Actualizar lugares» en el mapa en unos momentos para verlos.", "ok");
      }
      cargandoLugares = false;
      save(); render();
      enrichPlacePhotos();
      enrichHotelPhotos();
    }
  }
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
  const tags = {};
  ["tourism","natural","leisure","historic","amenity","cuisine","religion","building","man_made","waterway","sport","description","addr:street","addr:city","fee","wheelchair"].forEach(key => { if (t[key]) tags[key] = t[key]; });
  return {
    id: p.id, nombre: p.nombre || "Lugar sin nombre", lat: p.lat, lon: p.lon,
    cat: info.cat, tipo: k, tags, mins: info.mins, costo: info.costo, hora: info.hora,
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
const TARIFAS_CASETAS = [{"nombre":"Siglo XXI (Atlixco–Jantetelco)","alias":["Siglo XXI","Caseta Siglo XXI","Atlixco - Jantetelco","Atlixco–Jantetelco"],"corredor":"Atlixco–Jantetelco (Siglo XXI Puebla)","tarifaAuto":220,"anio":2026,"lat":18.91638,"lon":-98.48468},{"nombre":"Vía Atlixcáyotl","alias":["Via Atlixcayotl","Caseta Vía Atlixcáyotl","Puebla - Atlixco"],"corredor":"Puebla–Atlixco (Vía Atlixcáyotl)","tarifaAuto":60,"anio":2026,"lat":19.00503,"lon":-98.27087},{"nombre":"Jantetelco–El Higuerón (Siglo XXI)","alias":["Jantetelco - El Higuerón","Tlaltizapán","San Rafael","Caseta Siglo XXI Morelos"],"corredor":"Siglo XXI Morelos (94D) · según tramo","tarifaAuto":130,"anio":2026,"lat":18.65285,"lon":-99.00951},{"nombre":"Las Cruces (Maxitúnel)","alias":["Maxitúnel","Maxitunel","Caseta Las Cruces"],"corredor":"Maxitúnel de Acapulco","tarifaAuto":195,"anio":2026,"lat":16.88595,"lon":-99.83937},{"nombre":"Zacapalco","alias":["Caseta Zacapalco"],"corredor":"Zacapalco–Taxco","tarifaAuto":47,"anio":2026,"lat":18.53793,"lon":-99.44743},{"nombre":"Rancho Viejo (Taxco)","alias":["Rancho Viejo","Caseta Rancho Viejo"],"corredor":"Zacapalco–Taxco","tarifaAuto":19,"anio":2026,"lat":18.58862,"lon":-99.55993},{"nombre":"Tlalpan","alias":["Caseta Tlalpan","Caseta de Tlalpan","Plaza de cobro Tlalpan"],"corredor":"México–Cuernavaca (95D)","tarifaAuto":159,"anio":2026,"lat":19.2425,"lon":-99.1487},{"nombre":"Alpuyeca","lat":18.7225,"lon":-99.2601,"alias":["Caseta Alpuyeca","Ing. Francisco Velasco Durán","Francisco Velasco Durán","Ing. Francisco Velazco Duran"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":102,"anio":2026},{"nombre":"Paso Morelos","lat":18.2314,"lon":-99.2154,"alias":["Caseta Paso Morelos","Plaza de cobro Paso Morelos"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":213,"anio":2026},{"nombre":"Palo Blanco","lat":17.4238,"lon":-99.4669,"alias":["Caseta Palo Blanco","Plaza de cobro Palo Blanco"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":194,"anio":2026},{"nombre":"La Venta (Acapulco)","alias":["La Venta","Caseta La Venta","Plaza de cobro La Venta"],"corredor":"Cuernavaca–Acapulco (95D)","tarifaAuto":174,"anio":2026,"lat":16.9284,"lon":-99.8019},{"nombre":"La Pera","alias":["Caseta La Pera","La Pera A","La Pera B","Plaza de cobro La Pera"],"corredor":"La Pera–Cuautla (115D, circuito cerrado)","tarifaAuto":88,"anio":2026,"lat":18.98466,"lon":-99.10892},{"nombre":"Iguala","alias":["Caseta Iguala","Plaza de cobro Iguala","Puente de Ixtla–Iguala"],"corredor":"Puente de Ixtla–Iguala (95D)","tarifaAuto":114,"anio":2026,"lat":18.33622,"lon":-99.50833},{"nombre":"San Marcos","alias":["Caseta San Marcos","Plaza de cobro San Marcos"],"corredor":"México–Puebla (150D)","tarifaAuto":180,"anio":2026,"lat":19.2964,"lon":-98.8707},{"nombre":"San Martín Texmelucan","alias":["San Martín","Caseta San Martín Texmelucan","Caseta San Martín","Plaza de cobro San Martín Texmelucan"],"corredor":"México–Puebla (150D)","tarifaAuto":55,"anio":2026,"lat":19.2715,"lon":-98.3976},{"nombre":"Amozoc","alias":["Caseta Amozoc","Plaza de cobro Amozoc"],"corredor":"Puebla–Acatzingo (150D)","tarifaAuto":96,"anio":2026,"lat":19.0521,"lon":-98.0384},{"nombre":"Esperanza","alias":["Caseta Esperanza","Plaza de cobro Esperanza"],"corredor":"Acatzingo–Ciudad Mendoza (150D)","tarifaAuto":181,"anio":2026,"lat":18.8708,"lon":-97.3859},{"nombre":"Fortín","alias":["Caseta Fortín","Plaza de cobro Fortín","Fortin"],"corredor":"Ciudad Mendoza–Córdoba (150D)","tarifaAuto":44,"anio":2026,"lat":18.905,"lon":-97.005},{"nombre":"Cuitláhuac","alias":["Caseta Cuitláhuac","Plaza de cobro Cuitláhuac","Cuitlahuac"],"corredor":"Córdoba–Veracruz (150D)","tarifaAuto":149,"anio":2026,"lat":18.8394,"lon":-96.7469},{"nombre":"Paso del Toro","alias":["Caseta Paso del Toro","Plaza de cobro Paso del Toro"],"corredor":"Córdoba–Veracruz (150D)","tarifaAuto":139,"anio":2026,"lat":19.08168,"lon":-96.19846},{"nombre":"Tehuacán","alias":["Caseta Tehuacán","Plaza de cobro Tehuacán","Tehuacan"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":59,"anio":2026,"lat":18.4871,"lon":-97.4561},{"nombre":"Miahuatlán","alias":["Caseta Miahuatlán","Plaza de cobro Miahuatlán","Miahuatlan"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":43,"anio":2026,"lat":18.2646,"lon":-97.3155},{"nombre":"Suchixtlahuaca","alias":["Caseta Suchixtlahuaca","Plaza de cobro Suchixtlahuaca"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":101,"anio":2026,"lat":17.7259,"lon":-97.3529},{"nombre":"Huitzo","alias":["Caseta Huitzo","Plaza de cobro Huitzo","Huitzo Directa"],"corredor":"Cuacnopalan–Oaxaca (135D)","tarifaAuto":116,"anio":2026,"lat":17.2761,"lon":-96.9151},{"nombre":"Tepotzotlán","alias":["Caseta Tepotzotlán","Plaza de cobro Tepotzotlán","Tepotzotlan"],"corredor":"México–Querétaro (57D)","tarifaAuto":115,"anio":2026,"lat":19.7153,"lon":-99.2076},{"nombre":"Palmillas","alias":["Caseta Palmillas","Plaza de cobro Palmillas"],"corredor":"México–Querétaro (57D)","tarifaAuto":115,"anio":2026,"lat":20.2948,"lon":-99.9264},{"nombre":"Chichimequillas","alias":["Caseta Chichimequillas","Plaza de cobro Chichimequillas"],"corredor":"Libramiento Noreste de Querétaro (57D)","tarifaAuto":66,"anio":2026,"lat":20.7056,"lon":-100.3437},{"nombre":"La Venta (México–Toluca)","alias":["La Venta","Caseta La Venta","Plaza de cobro La Venta","México–La Marquesa"],"corredor":"México–Toluca (15D)","tarifaAuto":120,"anio":2026,"lat":19.33169,"lon":-99.31486},{"nombre":"La Marquesa","alias":["Caseta La Marquesa","Marquesa","Marquesa T2","Lerma–La Marquesa","Peñapista","Plaza de cobro La Marquesa"],"corredor":"Lerma–La Marquesa (15D)","tarifaAuto":77,"anio":2026,"lat":19.29035,"lon":-99.43492},{"nombre":"Xonacatlán","alias":["Caseta Xonacatlán","Plaza de cobro Xonacatlán","Xonacatlan"],"corredor":"Toluca–Atlacomulco","tarifaAuto":111,"anio":2026,"lat":19.37578,"lon":-99.54944},{"nombre":"El Dorado","alias":["Caseta El Dorado","Plaza de cobro El Dorado"],"corredor":"Toluca–Atlacomulco","tarifaAuto":58,"anio":2026,"lat":19.4082,"lon":-99.716},{"nombre":"Toluca–Atlacomulco","alias":["Caseta Toluca-Atlacomulco","Caseta Toluca–Atlacomulco","Plaza de cobro Toluca–Atlacomulco"],"corredor":"Toluca–Atlacomulco","tarifaAuto":58,"anio":2026,"lat":19.76242,"lon":-99.85561},{"nombre":"Ojo de Agua","alias":["Caseta Ojo de Agua","Plaza de cobro Ojo de Agua","No. 21 Ojo de Agua","Plaza No. 21"],"corredor":"México–Pachuca (85D)","tarifaAuto":73,"anio":2026,"lat":19.6188,"lon":-99.0295},{"nombre":"Ecatepec–Pirámides","alias":["Caseta Ecatepec","Caseta Pirámides","Ecatepec-Piramides","Plaza de cobro Ecatepec"],"corredor":"Ecatepec–Pirámides","tarifaAuto":118,"anio":2026,"lat":19.61617,"lon":-98.9483},{"nombre":"Peñón–Texcoco","alias":["Caseta Peñón-Texcoco","Caseta Peñón","Plaza de cobro Peñón-Texcoco","Penon-Texcoco"],"corredor":"Peñón–Texcoco","tarifaAuto":67,"anio":2026,"lat":19.5029,"lon":-98.9127},{"nombre":"Atlacomulco (Atlacomulco–Maravatío)","alias":["Atlacomulco","Caseta Atlacomulco","Plaza de cobro Atlacomulco"],"corredor":"Atlacomulco–Maravatío (15D)","tarifaAuto":70,"anio":2026,"lat":19.8122,"lon":-99.8546},{"nombre":"Contepec","alias":["Caseta Contepec","Plaza de cobro Contepec"],"corredor":"Atlacomulco–Maravatío (15D)","tarifaAuto":70,"anio":2026,"lat":19.8761,"lon":-100.1823},{"nombre":"Zinapécuaro","alias":["Caseta Zinapécuaro","Plaza de cobro Zinapécuaro","Zinapecuaro"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":208,"anio":2026,"lat":19.9017,"lon":-100.7884},{"nombre":"Panindícuaro","alias":["Caseta Panindícuaro","Plaza de cobro Panindícuaro","Panindicuaro"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":271,"anio":2026,"lat":19.9722,"lon":-101.757},{"nombre":"Ecuandureo","alias":["Caseta Ecuandureo","Plaza de cobro Ecuandureo"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":145,"anio":2026,"lat":20.175,"lon":-102.1913},{"nombre":"Ocotlán","alias":["Caseta Ocotlán","Plaza de cobro Ocotlán","Ocotlan"],"corredor":"Maravatío–Zapotlanejo (15D)","tarifaAuto":285,"anio":2026,"lat":20.4059,"lon":-102.7391},{"nombre":"Arenal","alias":["El Arenal","Caseta Arenal","Caseta El Arenal","Plaza de cobro Arenal"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":218,"anio":2026,"lat":20.7788,"lon":-103.6624},{"nombre":"Plan de Barrancas","alias":["Caseta Plan de Barrancas","Plaza de cobro Plan de Barrancas"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":326,"anio":2026,"lat":20.9764,"lon":-104.1036},{"nombre":"Santa María del Oro","alias":["Caseta Santa María del Oro","Sta. Ma. del Oro","Santa Maria del Oro","Plaza de cobro Santa María del Oro"],"corredor":"Guadalajara–Tepic (15D)","tarifaAuto":191,"anio":2026,"lat":21.32748,"lon":-104.66399},{"nombre":"Trapichillo","alias":["Caseta Trapichillo","Plaza de cobro Trapichillo"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":154,"anio":2026,"lat":21.5718,"lon":-104.9875},{"nombre":"Ruiz","alias":["Caseta Ruiz","Estación Ruiz","Caseta Estación Ruiz","Ruíz","Plaza de cobro Ruiz"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":219,"anio":2026,"lat":21.9524,"lon":-105.1185},{"nombre":"Acaponeta","alias":["Caseta Acaponeta","Plaza de cobro Acaponeta"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":448,"anio":2026,"lat":22.454,"lon":-105.4218},{"nombre":"Rosario","alias":["El Rosario","Caseta Rosario","Caseta El Rosario","Plaza de cobro Rosario"],"corredor":"Tepic–Mazatlán (15D)","tarifaAuto":256,"anio":2026,"lat":22.9849,"lon":-105.8767}];
function normName(s){ return String(s||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim(); }
function matchTarifa(nombre, lat, lon){
  const n = normName(nombre);
  if (!n) return null;
  const matches = TARIFAS_CASETAS.filter(t => {
    const names = [t.nombre, ...(t.alias || [])].map(normName);
    return names.some(x => x && (n.includes(x) || x.includes(n)));
  });
  if (!matches.length){
    if (lat != null){
      const near = TARIFAS_CASETAS.filter(t => t.lat != null && haversineKm({lat,lon}, t) < 3)
        .sort((a,b) => haversineKm({lat,lon}, a) - haversineKm({lat,lon}, b));
      if (near.length) return near[0];
    }
    return null;
  }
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
      banner("Para esta ruta Rutea usa su propio aproximado de casetas.");
    }
    save(); render();
  } catch(e){
    banner("Rutea usa su propio aproximado de casetas. Si quieres el estimado de Google, revisa tu clave en Más → Ayuda y ajustes.");
  }
}
async function enrichTollLocations(tolls){
  for (const t of tolls){
    const m = matchTarifa(t.nombre, t.lat, t.lon);
    if (m){
      t.tarifa = m.tarifaAuto; t.tarifaAnio = m.anio || ""; t.corredor = m.corredor || "";
      if (/sin nombre/.test(t.nombre)) t.nombre = m.nombre;
    }
    if (!t.cercaDe){
      try {
        const r = await fetchJSON("https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&lat=" + t.lat + "&lon=" + t.lon, {}, 0);
        const a = r.address || {};
        t.cercaDe = a.city || a.town || a.village || a.municipality || a.county || "";
      } catch(e){ t.cercaDe = t.cercaDe || ""; }
      await new Promise(res => setTimeout(res, 1100));
    }
  }
  applyTollSum(); save(); render();
}
function estimateTolls(tolls, geometry){
  // Estimación honesta: las autopistas mexicanas cobran aprox. $2.00 por km de tramo (auto).
  // Cada caseta se estima por la distancia desde la caseta anterior (o el origen), entre $30 y $260.
  const g = geometry || (S.ruta && S.ruta.geometry);
  if (!g || g.length < 2) return tolls;
  const cum = [0];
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
async function wikiSummaryByName(nombre, localidad){
  // Busca el artículo del lugar; solo acepta si el título comparte palabras
  // significativas con el nombre (no traer otro lugar con nombre parecido).
  const q = nombre + (localidad ? " " + localidad : "");
  const s = await fetchJSON("https://es.wikipedia.org/w/api.php?action=query&format=json&origin=*&list=search&srlimit=4&srsearch=" + encodeURIComponent(q), {}, 0);
  const words = normName(nombre).split(" ").filter(w => w.length > 3 && !/^(zona|arqueologica|hotel|museo|parque|iglesia|templo|cerro|playa|mercado|restaurante|el|la|los|las|de|del)$/.test(w));
  for (const hit of (s.query && s.query.search) || []){
    const titleWords = normName(hit.title).split(" ");
    const match = words.filter(w => titleWords.some(tw => tw.includes(w) || w.includes(tw))).length;
    if (!words.length || match < Math.min(1, words.length)) continue;
    const sum = await fetchJSON("https://es.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(hit.title), {}, 0);
    if (sum && sum.extract && sum.type !== "disambiguation") return sum;
  }
  return null;
}
async function enrichWikipedia(){
  const targets = S.lugares.filter(p => !p.desc && (p.wiki || p.prio === "imperdible" || p.prio === "si")).slice(0, 20);
  for (const p of targets){
    try {
      let title = "";
      if (String(p.wiki).includes(":")) title = String(p.wiki).split(":").slice(1).join(":");
      else if (/^Q\d+$/.test(String(p.wiki))){
        const q = await fetchJSON("https://www.wikidata.org/wiki/Special:EntityData/" + p.wiki + ".json", {}, 0);
        const ent = q.entities && q.entities[p.wiki];
        title = ent && ent.sitelinks && ent.sitelinks.eswiki ? ent.sitelinks.eswiki.title : "";
      }
      let s = null;
      if (title) s = await fetchJSON("https://es.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title), {}, 0);
      else s = await wikiSummaryByName(p.nombre, S.destino ? S.destino.nombre : "");
      if (!s) continue;
      if (s.extract){ p.desc = s.extract; p.descFuente = ""; }
      if (s.thumbnail && s.thumbnail.source){ p.foto = s.thumbnail.source; p.fotoFuente = "Fotos del lugar y alrededores"; }
      if (s.originalimage && s.originalimage.source) p.fotos = [s.originalimage.source];
    } catch(e){ /* sin descripción: la tarjeta sigue útil */ }
    await new Promise(res => setTimeout(res, 250));
  }
  save(); if (S.tab === "mapa" && !detailId) render();
}

/* ===== Fotos reales de lugares y hoteles (sin degradado) ===== */
function placeEmoji(p){
  const t = p.tipo || p.cat || "";
  if (t === "playa") return "🏖️";
  if (t === "cascada") return "💦";
  if (t === "mirador") return "🔭";
  if (t === "museo") return "🏛️";
  if (t === "comida") return "🍽️";
  if (t === "templo") return "⛪";
  if (t === "historico" || t === "imperdible" || t === "atraccion") return "⭐";
  if (t === "parque" || t === "naturaleza") return "🌿";
  return "📍";
}
function placeThumb(p){
  // Sin foto real no hay caja de imagen: la tarjeta queda limpia, sin degradado.
  if (p.foto) return `<img class="place-thumb" src="${esc(p.foto)}" alt="" loading="lazy">`;
  return "";
}
const FOTOS_LS = "rutea-fotos-v2";
function fotoCache(){ try { return JSON.parse(localStorage.getItem(FOTOS_LS) || "{}"); } catch(e){ return {}; } }
function fotoKey(p){ return normName(p.nombre) + "|" + Number(p.lat).toFixed(3) + "|" + Number(p.lon).toFixed(3); }
const FOTO_GENERICAS = /^(zona|arqueologica|arqueologico|hotel|hostel|museo|parque|iglesia|templo|capilla|cerro|playa|mercado|restaurante|plaza|mayor|principal|centro|jardin|jardines|calle|avenida|san|santa|santo|el|la|los|las|de|del|y|en)$/;
function palabrasFoto(nombre){
  return normName(nombre).split(" ").filter(w => w.length > 3 && !FOTO_GENERICAS.test(w));
}
function fotoTituloMalo(title){
  return /\b(map|mapa|logo|escudo|bandera|flag|diagram|diagrama|coat of arms|locator|ubicacion)\b/.test(title);
}
function commonsScored(pages, p){
  const words = palabrasFoto(p.nombre);
  const scored = pages.map(pg => {
    const ii = pg.imageinfo && pg.imageinfo[0];
    if (!ii || !ii.thumburl || !/^image\/(jpeg|png)$/.test(ii.mime || "")) return null;
    const title = normName(String(pg.title || "").replace(/^File:/i, ""));
    if (fotoTituloMalo(title)) return null;
    const co = pg.coordinates && pg.coordinates[0];
    const dist = co ? haversineKm(p, { lat: co.lat, lon: co.lon }) : 9;
    const match = words.filter(w => title.includes(w)).length;
    const locWords = (typeof S !== "undefined" && S.destino) ? palabrasFoto(S.destino.nombre) : [];
    const locMatch = locWords.some(w => title.includes(w)) ? 1 : 0;
    return { url: ii.thumburl, dist, match, score: match * 10 + locMatch * 5 - dist };
  }).filter(Boolean).sort((a,b) => b.score - a.score);
  const seen = new Set();
  const uniq = scored.filter(x => { if (seen.has(x.url)) return false; seen.add(x.url); return true; });
  return { urls: uniq.slice(0, 6).map(x => x.url), exact: uniq.some(x => x.match > 0) };
}
async function commonsGeo(p, radius, limit){
  const url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch"
    + "&ggscoord=" + p.lat + "|" + p.lon + "&ggsradius=" + radius + "&ggslimit=" + (limit || 20)
    + "&ggsnamespace=6&prop=imageinfo|coordinates&iiprop=url|mime&iiurlwidth=800";
  const j = await fetchJSON(url, {}, 0);
  return commonsScored(Object.values((j.query && j.query.pages) || {}), p);
}
async function commonsPhotos(p, radius, limit){
  return (await commonsGeo(p, radius, limit)).urls;
}
async function commonsTextPhotos(p, localidad){
  // Búsqueda por texto nombre+localidad, validada: el título debe compartir
  // palabras significativas del nombre y (localidad en el título, coordenadas
  // cercanas o coincidencia fuerte), para no traer otro lugar homónimo.
  const words = palabrasFoto(p.nombre);
  const locWords = palabrasFoto(localidad || "");
  const queries = [];
  if (localidad) queries.push(p.nombre + " " + localidad);
  if (words.length) queries.push(p.nombre);
  for (const q of [...new Set(queries)]){
    const url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search"
      + "&gsrsearch=" + encodeURIComponent(q + " filetype:bitmap") + "&gsrnamespace=6&gsrlimit=12"
      + "&prop=imageinfo|coordinates&iiprop=url|mime&iiurlwidth=800";
    const j = await fetchJSON(url, {}, 0);
    const pages = Object.values((j.query && j.query.pages) || {}).filter(pg => {
      const title = normName(String(pg.title || "").replace(/^File:/i, ""));
      if (fotoTituloMalo(title)) return false;
      const match = words.filter(w => title.includes(w)).length;
      const locMatch = locWords.some(w => title.includes(w));
      const co = pg.coordinates && pg.coordinates[0];
      const cerca = co ? haversineKm(p, { lat: co.lat, lon: co.lon }) <= 20 : false;
      if (!words.length) return locMatch && cerca;
      if (!match) return false;
      return locMatch || cerca || match >= 2;
    });
    const r = commonsScored(pages, p);
    if (r.urls.length) return r.urls;
    await new Promise(res => setTimeout(res, 250));
  }
  return [];
}
let openverseUsos = 0;
async function openversePhotos(p, localidad){
  // Último recurso de texto: fotos con licencia libre. Anónimo tiene límite
  // diario bajo, así que se usa poco (máx. 8 por carga) y solo sin foto previa.
  if (openverseUsos >= 8) return [];
  const words = palabrasFoto(p.nombre);
  const locWords = palabrasFoto(localidad || "");
  if (!words.length && !locWords.length) return [];
  openverseUsos++;
  const q = (p.nombre + " " + (localidad || "") + " Mexico").trim();
  const url = "https://api.openverse.org/v1/images/?q=" + encodeURIComponent(q)
    + "&page_size=10&license_type=commercial,modification"
    + "&fields=id,title,url,thumbnail,license,foreign_landing_url,tags";
  let j;
  try { j = await fetchJSON(url, {}, 0); }
  catch(e){ openverseUsos = 8; return []; }
  const urls = [];
  for (const x of (j.results || [])){
    const texto = normName((x.title || "") + " " + ((x.tags || []).map(t => t.name || t).join(" ")));
    if (fotoTituloMalo(texto)) continue;
    const match = words.filter(w => texto.includes(w)).length;
    const locMatch = locWords.some(w => texto.includes(w));
    if (words.length && !match) continue;
    if (!locMatch && match < 2) continue;
    if (!/\.(jpe?g|png)(\?|$)/i.test(x.url || "")) continue;
    if (x.thumbnail) urls.push(x.thumbnail);
    if (urls.length >= 6) break;
  }
  return urls;
}
let fotoLocalidadCache = null;
async function fotoLocalidad(){
  // Foto de la localidad destino como «alrededores» cuando el punto exacto
  // no tiene foto libre cercana (pueblos chicos sin cobertura por coordenada).
  if (fotoLocalidadCache !== null) return fotoLocalidadCache;
  fotoLocalidadCache = "";
  try {
    if (S.destino){
      const sum = await wikiSummaryByName(S.destino.nombre, "");
      if (sum && sum.thumbnail && sum.thumbnail.source) fotoLocalidadCache = sum.thumbnail.source;
    }
  } catch(e){}
  return fotoLocalidadCache;
}
async function buscarFotos(p, localidad){
  // Cadena de cobertura máxima, foto real siempre:
  // coordenadas 700 m → texto nombre+localidad → 2 km → Openverse → 5 km → localidad.
  let geo = { urls: [], exact: false };
  try { geo = await commonsGeo(p, 700, 20); } catch(e){}
  if (geo.urls.length && geo.exact) return geo.urls;
  let texto = [];
  try { texto = await commonsTextPhotos(p, localidad); } catch(e){}
  if (texto.length) return [...new Set([...texto, ...geo.urls])].slice(0, 6);
  if (geo.urls.length) return geo.urls;
  try { const g2 = await commonsGeo(p, 2000, 20); if (g2.urls.length) return g2.urls; } catch(e){}
  try { const ov = await openversePhotos(p, localidad); if (ov.length) return ov; } catch(e){}
  try { const g5 = await commonsGeo(p, 5000, 20); if (g5.urls.length) return g5.urls; } catch(e){}
  if (S.destino && haversineKm(S.destino, p) <= 15){
    const loc = await fotoLocalidad();
    if (loc) return [loc];
  }
  return [];
}
let fotosEnCurso = false;
async function enrichPlacePhotos(){
  if (fotosEnCurso || !S.lugares.length) return;
  fotosEnCurso = true;
  try {
    const cache = fotoCache();
    let changed = 0;
    for (const p of S.lugares){
      if (p.foto && p.fotos && p.fotos.length) continue;
      const hit = cache[fotoKey(p)];
      if (hit && hit.foto){ if (!p.foto){ p.foto = hit.foto; p.fotoFuente = hit.fuente; } if (!p.fotos || !p.fotos.length) p.fotos = hit.fotos; continue; }
      if (hit && hit.sinFoto && Date.now() - hit.ts < 7 * 86400000) continue;
      try {
        const fotos = await buscarFotos(p, S.destino ? S.destino.nombre : "");
        if (fotos.length){
          if (!p.foto){ p.foto = fotos[0]; p.fotoFuente = "Fotos del lugar y alrededores"; }
          p.fotos = [...new Set([...(p.fotos || []), ...fotos])].slice(0, 6);
          cache[fotoKey(p)] = { foto: p.foto, fotos: p.fotos, fuente: p.fotoFuente, ts: Date.now() };
          changed++;
        } else {
          cache[fotoKey(p)] = { sinFoto: true, ts: Date.now() };
        }
      } catch(e){ /* sin foto real: tarjeta limpia, sin caja de imagen */ }
      if (changed && changed % 2 === 0){ save(); if (S.tab === "mapa" && !detailId) render(); }
      await new Promise(res => setTimeout(res, 250));
    }
    try { localStorage.setItem(FOTOS_LS, JSON.stringify(cache)); } catch(e){}
    save(); if (S.tab === "mapa" && !detailId) render();
  } finally { fotosEnCurso = false; }
}
const descUsadas = new Set();
function queEncontrar(p){
  if (p.desc) return { texto: p.desc, fuente: "" };
  const t = p.tags || {}, tipo = p.tipo || p.cat;
  if (t.description && String(t.description).length > 25) return { texto: String(t.description), fuente: "" };
  const cocina = { mexican:"comida mexicana", seafood:"mariscos", regional:"comida regional", tacos:"tacos", pizza:"pizza", burger:"hamburguesas", coffee_shop:"café", bakery:"panadería", ice_cream:"helados", chinese:"comida china", japanese:"comida japonesa", italian:"comida italiana", steak_house:"cortes de carne", barbecue:"carnes asadas" };
  const detalle = [];
  const tradMap = { archaeological_site:"sitio arqueológico", peak:"cerro o cima", artwork:"arte urbano", viewpoint:"mirador", museum:"museo", gallery:"galería", beach:"playa", waterfall:"cascada", park:"parque", nature_reserve:"reserva natural", ruins:"ruinas", castle:"castillo", church:"iglesia", chapel:"capilla", attraction:"atracción", theme_park:"parque temático", zoo:"zoológico", aquarium:"acuario", hot_spring:"aguas termales", cave_entrance:"cueva" };
  const trad = v => tradMap[String(v || "")] || String(v || "").replace(/_/g, " ");
  if (t.historic) detalle.push("está registrado como " + trad(t.historic));
  if (t.tourism && !/attraction|yes/.test(t.tourism)) detalle.push("en el mapa figura como " + trad(t.tourism));
  if (t.leisure) detalle.push("es zona de " + trad(t.leisure));
  if (t.natural) detalle.push("es un punto natural: " + trad(t.natural));
  if (t.religion) detalle.push("de tradición " + trad(t.religion));
  if (t.building && t.building !== "yes") detalle.push("edificio tipo " + trad(t.building));
  if (t.sport) detalle.push("para " + trad(t.sport));
  if (t["addr:street"]) detalle.push("sobre " + t["addr:street"] + (t["addr:city"] ? ", " + t["addr:city"] : ""));
  if (t.fee === "yes") detalle.push("con costo de entrada registrado");
  if (t.fee === "no") detalle.push("sin costo de entrada registrado");
  if (S.destino && !p.esEscala) detalle.push("a " + (Math.round(haversineKm(S.destino, p) * 10) / 10) + " km aprox. de " + S.destino.nombre);
  if (p.esEscala) detalle.push("escala en el camino, desvío de " + p.desvioKm + " km aprox.");
  let base = "";
  if (tipo === "playa") base = p.nombre + ": playa para nadar, caminar por la orilla y ver el atardecer. Revisa ahí si hay salvavidas y el oleaje antes de meterte.";
  else if (tipo === "cascada") base = p.nombre + ": naturaleza con agua para refrescarte y tomar fotos; lleva calzado que se pueda mojar y pregunta ahí por el acceso.";
  else if (tipo === "mirador") base = p.nombre + ": mirador para el paisaje y fotos panorámicas; luce más al amanecer o al atardecer y es parada corta.";
  else if (tipo === "museo") base = p.nombre + ": museo o galería para conocer la cultura e historia de la zona; buena opción al mediodía, cuando el sol pega más.";
  else if (tipo === "comida" || p.cat === "comida"){
    const c = t.cuisine ? t.cuisine.split(";").map(x => cocina[x.trim()] || trad(x.trim())).join(", ") : "";
    base = t.amenity === "marketplace"
      ? p.nombre + ": mercado local con comida, antojitos y productos de la región en un solo lugar."
      : p.nombre + ": lugar para comer" + (c ? ", según el mapa sirven " + c : "") + ". El costo de la tarjeta es aproximado por persona; menú y precios reales se confirman ahí.";
  }
  else if (tipo === "templo") base = p.nombre + ": templo parte del centro y la historia del lugar; entra con respeto si hay celebración y por fuera suele ser de los puntos más fotografiados.";
  else if (tipo === "historico" || t.historic) base = p.nombre + ": sitio histórico para caminarlo con calma y tomar fotos, parte de la identidad de la zona.";
  else if (tipo === "parque" || p.cat === "naturaleza") base = p.nombre + ": naturaleza y aire libre para caminar, descansar a la sombra y estirar las piernas entre manejos.";
  else base = p.nombre + ": punto de interés de la zona, bueno como parada si te queda de paso; confirma ahí qué ofrece.";
  let texto = base + (detalle.length ? " Datos del lugar: " + detalle.join("; ") + "." : "");
  if (p.horario) texto += " Horario según el mapa: " + p.horario + ".";
  // Deduplicación: si otro lugar ya mostró el mismo texto, se distingue con sus datos reales.
  if (descUsadas.has(texto)) texto = p.nombre + " — " + texto;
  descUsadas.add(texto);
  return { texto, fuente: "" };
}
/* Si una foto no carga se quita la imagen: nunca icono roto ni degradado. */
if (typeof document !== "undefined") document.addEventListener("error", e => {
  const img = e.target;
  if (img && img.tagName === "IMG" && (img.dataset.gallery || img.classList.contains("place-thumb"))) img.remove();
}, true);
let detailId = null;
function openPlaceDetail(id){
  detailId = id;
  try { history.pushState({ ruteaPlace: id }, ""); } catch(e){}
  renderPlaceDetail();
  const p = S.lugares.find(x => x.id === id);
  if (p && (!p.fotos || p.fotos.length < 2)){
    buscarFotos(p, S.destino ? S.destino.nombre : "").then(fotos => {
      if (fotos.length){ p.fotos = [...new Set([...(p.fotos || []), ...fotos])].slice(0, 6); if (!p.foto){ p.foto = fotos[0]; p.fotoFuente = "Fotos del lugar y alrededores"; } save(); }
      if (detailId === id) renderPlaceDetail();
    }).catch(() => {});
  }
}
function closePlaceDetail(fromPop){
  detailId = null;
  const box = $("#placeDetail"); if (box) box.innerHTML = "";
  document.body.style.overflow = "";
  if (!fromPop){ try { if (history.state && history.state.ruteaPlace) history.back(); } catch(e){} }
}
window.addEventListener("popstate", () => { if (detailId) closePlaceDetail(true); });
function renderPlaceDetail(){
  const box = $("#placeDetail"); if (!box) return;
  const p = S.lugares.find(x => x.id === detailId);
  if (!p){ box.innerHTML = ""; return; }
  const added = S.seleccion.some(x => x.id === p.id);
  const votes = S.votos[p.id] || [];
  const horaTxt = { manana:"Mañana", mediodia:"Mediodía", tarde:"Tarde", atardecer:"Atardecer" }[p.hora] || p.hora;
  const dist = S.destino ? Math.round(haversineKm(S.destino, p) * 10) / 10 : null;
  const que = queEncontrar(p);
  const fotos = (p.fotos && p.fotos.length) ? p.fotos : (p.foto ? [p.foto] : []);
  document.body.style.overflow = "hidden";
  box.innerHTML = `<div class="modal-back" data-close-detail="1">
    <div class="modal-card" role="dialog" aria-label="Información de ${esc(p.nombre)}">
      <button class="modal-x" type="button" data-close-detail="1" aria-label="Cerrar">✕</button>
      ${fotos.length ? `<div class="gallery">${fotos.map((f,i) => `<img src="${esc(f)}" alt="" loading="${i ? "lazy" : "eager"}" data-gallery="1">`).join("")}</div>
      <p class="mut" style="margin:6px 0 0">Vista previa · ${esc(p.fotoFuente || "Fotos del lugar y alrededores")} · desliza para ver más fotos.</p>`
      : ""}
      <h3 style="margin:10px 0 4px;font-size:20px">${esc(p.nombre)}</h3>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <span class="chip">${placeEmoji(p)} ${esc(p.cat)}</span>
        <span class="chip ${p.prio==="imperdible"?"mg":""}">${p.prio==="imperdible"?"Imperdible":p.prio==="si"?"Si da tiempo":"Opcional"}</span>
        ${dist != null && !p.esEscala ? `<span class="chip ok">a ${dist} km aprox. del destino</span>` : ""}
        ${p.esEscala ? `<span class="chip ok">Escala en el camino · desvío ${p.desvioKm} km</span>` : ""}
        ${votes.length ? `<span class="chip mg">♥ ${votes.length}</span>` : ""}
      </div>
      ${sugerenciaLugar(p) ? `<p style="margin:10px 0 0"><span class="chip ok" style="white-space:normal">${esc(sugerenciaLugar(p))}</span></p>` : ""}
      <h4 class="sec" style="margin:14px 0 4px">👀 Qué vas a encontrar</h4>
      <p style="font-size:14.5px;margin:0">${esc(que.texto)}</p>
      ${que.fuente ? `<p class="mut">Fuente: ${esc(que.fuente)}.</p>` : ""}
      <div class="grid2" style="margin-top:6px">
        <div><label class="lbl" for="dMins">Tiempo de visita (min)</label><input class="inp" id="dMins" type="number" min="5" step="5" value="${p.mins}"></div>
        <div><label class="lbl" for="dCosto">Costo aprox. por persona $</label><input class="inp" id="dCosto" type="number" min="0" step="10" value="${p.costo}"></div>
        <div><label class="lbl" for="dHora">Mejor hora</label><select class="inp" id="dHora">
          ${[["manana","Mañana"],["mediodia","Mediodía"],["tarde","Tarde"],["atardecer","Atardecer"]].map(([v,l]) => `<option value="${v}" ${p.hora===v?"selected":""}>${l}</option>`).join("")}</select></div>
        <div><label class="lbl" for="dPrio">Prioridad</label><select class="inp" id="dPrio">
          ${[["imperdible","Imperdible"],["si","Si da tiempo"],["opcional","Opcional"]].map(([v,l]) => `<option value="${v}" ${p.prio===v?"selected":""}>${l}</option>`).join("")}</select></div>
      </div>
      ${p.horario ? `<p class="mut" style="margin-top:8px">Horario registrado: <strong>${esc(p.horario)}</strong>. Confírmalo al llegar.</p>` : ""}
      <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:12px">
        <button class="btn small ${added?"":"primary"}" type="button" data-detail-add="${p.id}">${added ? "✓ En tu itinerario (quitar)" : "Agregar al itinerario"}</button>
        <a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}&travelmode=driving" target="_blank" rel="noopener">Cómo llegar</a>
        <button class="btn small" type="button" data-close-detail="1">Cerrar</button>
      </div>
      ${S.modo === "compartido" ? `<div class="vote-row"><span class="mut" style="align-self:center">Vota:</span>${peopleList().map(per => `<button type="button" class="vote ${votes.includes(per.id)?"sel":""}" data-detail-vote="${p.id}" data-per="${per.id}">${votes.includes(per.id)?"♥ ":""}${esc(per.nombre)}</button>`).join("")}</div>` : ""}
    </div>
  </div>`;
  box.querySelectorAll("[data-close-detail]").forEach(el => el.onclick = e => { if (e.target === el || el.classList.contains("modal-x") || el.tagName === "BUTTON") closePlaceDetail(); });
  const sync = () => {
    p.mins = Math.max(5, Number($("#dMins").value) || p.mins);
    p.costo = Math.max(0, Number($("#dCosto").value) || 0);
    p.hora = $("#dHora").value; p.prio = $("#dPrio").value;
    const sel = S.seleccion.find(x => x.id === p.id);
    if (sel){ sel.mins = p.mins; sel.costo = p.costo; sel.hora = p.hora; sel.prio = p.prio; S.itinerario = null; }
    save();
  };
  ["dMins","dCosto","dHora","dPrio"].forEach(id => { const el = document.getElementById(id); if (el) el.onchange = sync; });
  const addBtn = box.querySelector("[data-detail-add]");
  if (addBtn) addBtn.onclick = () => { sync(); const id = p.id; closePlaceDetail(); togglePlace(id); };
  box.querySelectorAll("[data-detail-vote]").forEach(b => b.onclick = () => {
    const per = b.dataset.per;
    S.votos[p.id] = S.votos[p.id] || [];
    const i = S.votos[p.id].indexOf(per);
    if (i >= 0) S.votos[p.id].splice(i,1); else S.votos[p.id].push(per);
    save(); renderPlaceDetail();
  });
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
    ${routeAltsHtml()}
    <p class="mut">Ruta y lugares en vivo${S.lugaresFuente ? " · " + esc(S.lugaresFuente) : ""}. El tráfico en vivo se abre en Google Maps/Waze con tu ruta y escalas.</p>
    ${S.casetasRuta.length ? `<p class="mut">Casetas en tu ruta, en orden, con costo aproximado calculado por Rutea: ${S.casetasRuta.map(c => esc(c.nombre) + " (≈" + money(tollEffective(c)) + ")").join(" · ")}. Total de ida aprox. <strong>${money(S.casetasRuta.reduce((a,c) => a + tollEffective(c), 0))}</strong>. Ajusta cualquier precio en <strong>Viaje → Casetas de tu ruta</strong>.</p>` : (S.ruta ? `<p class="mut">No detectamos casetas en esta ruta: puede ser carretera libre. Confírmalo en la <a href="https://app.sct.gob.mx/sibuac_internet/ControllerUI?action=cmdEscogeRuta" target="_blank" rel="noopener">SICT</a>.</p>` : "")}
  </section>
  <section class="card magenta">
    <h2 class="sec">📍 Lugares para visitar (${S.lugares.length})</h2>
    ${cargandoLugares ? `<p class="mut"><span class="spin"></span>Buscando lugares para darte un cálculo más preciso…</p>` : ""}
    <div class="opts" id="catFilter">${cats.map(c => `<button type="button" class="opt ${catSel===c?"sel":""}" data-cat="${c}">${catSel===c?"✓ ":""}${c==="todos"?"Todos":c}</button>`).join("")}</div>
    <div id="placesList" style="margin-top:10px">${placesHtml()}</div>
  </section><div id="placeDetail"></div>`;
}
let catSel = "todos";
function placesHtml(){
  descUsadas.clear();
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
  const descTxt = queEncontrar(p).texto;
  return `<article class="card place" style="margin-bottom:10px">
    <button type="button" class="place-head" data-info="${p.id}" aria-label="Ver información de ${esc(p.nombre)}">
      ${placeThumb(p)}
      <span class="place-head-txt">
        <span class="place-name">${esc(p.nombre)}</span>
        <span class="place-chips">
          <span class="chip">${placeEmoji(p)} ${esc(p.cat)}</span>
          <span class="chip ${p.prio==="imperdible"?"mg":""}">${p.prio==="imperdible"?"Imperdible":p.prio==="si"?"Si da tiempo":"Opcional"}</span>
          ${p.esEscala ? `<span class="chip ok">Escala · desvío ${p.desvioKm} km</span>` : ""}
          ${votes.length ? `<span class="chip mg">♥ ${votes.length}</span>` : ""}
        </span>
        ${sugerenciaLugar(p) ? `<span class="chip ok" style="white-space:normal">${esc(sugerenciaLugar(p))}</span>` : ""}
        <span class="place-more">Ver información · ${p.foto ? "fotos y " : ""}qué vas a encontrar ›</span>
      </span>
    </button>
    <p style="font-size:13.5px">${esc(descTxt.slice(0, 220))}${descTxt.length > 220 ? "…" : ""}</p>
    <div class="kv">
      <span>Tiempo recomendado</span><b>${fmtMin(p.mins)}</b>
      <span>Costo aprox. por persona</span><b>${p.costo ? money(p.costo) : "Gratis"}</b>
      <span>Mejor hora</span><b>${horaTxt}</b>
      ${p.horario ? `<span>Horario (OSM)</span><b>${esc(p.horario)}</b>` : ""}
    </div>
    <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:8px">
      <button class="btn small ${added?"":"primary"}" type="button" data-add="${p.id}">${added ? "✓ En tu itinerario (quitar)" : "Agregar al itinerario"}</button>
      <button class="btn small" type="button" data-info="${p.id}">ℹ️ Información</button>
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
  document.querySelectorAll("[data-rutaalt]").forEach(b => b.onclick = () => chooseRoute(Number(b.dataset.rutaalt)));
  document.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { catSel = b.dataset.cat; render(); });
  document.querySelectorAll("[data-add]").forEach(b => b.onclick = () => togglePlace(b.dataset.add));
  document.querySelectorAll("[data-info]").forEach(b => b.onclick = () => openPlaceDetail(b.dataset.info));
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

/* ===== Hotel: contacto, precios, personas, qué incluye, imagen =====
   Solo datos reales del mapa (OpenStreetMap). Lo que no conste no se afirma:
   precios siempre aproximados y editables, con botón a precios reales. */
function hotelInfo(h){
  const t = (h && h.tags) || {};
  const tel = t.phone || t["contact:phone"] || "";
  let web = t.website || t["contact:website"] || "";
  if (web && !/^https?:\/\//i.test(web)) web = "https://" + web;
  const email = t.email || t["contact:email"] || "";
  const stars = Number(t.stars) > 0 ? Math.min(5, Math.round(Number(t.stars))) : 0;
  const chips = [];
  if (stars) chips.push("⭐".repeat(stars) + " " + stars + " estrella(s) según el mapa");
  if (/^(wlan|yes|free)$/i.test(t.internet_access || "") || /^(yes|free|wlan)$/i.test(t.wifi || "")) chips.push("📶 Wi-Fi");
  if (/^(yes|surface|multi-storey|underground)$/i.test(t.parking || "")) chips.push("🅿️ Estacionamiento");
  if (/^yes$/i.test(t.swimming_pool || "")) chips.push("🏊 Alberca");
  if (/^yes$/i.test(t.restaurant || "")) chips.push("🍽️ Restaurante");
  if (/^yes$/i.test(t.air_conditioning || "")) chips.push("❄️ Aire acondicionado");
  if (/^yes$/i.test(t.breakfast || "")) chips.push("🥐 Desayuno");
  const capacidad = Number(t.capacity) || 0, cuartosMapa = Number(t.rooms) || 0;
  const direccion = [t["addr:street"], t["addr:housenumber"], t["addr:city"]].filter(Boolean).join(" ");
  return { tel, web, email, stars, chips, capacidad, cuartosMapa, direccion, tieneContacto: !!(tel || web || email) };
}
function precioRangoHotel(h){
  const info = hotelInfo(h);
  const porEstrellas = { 5:[2200,4500], 4:[1400,2600], 3:[900,1600], 2:[600,1000], 1:[400,800] };
  if (info.stars) return porEstrellas[info.stars];
  return { economico:[500,900], moderado:[800,1500], comodo:[1400,2600], premium:[2400,4500] }[S.nivel] || [800,1500];
}
function precioHotelDefault(h){
  const info = hotelInfo(h);
  if (!info.stars) return hotelCostoDefault();
  const r = precioRangoHotel(h);
  return Math.round((r[0] + r[1]) / 2 / 10) * 10;
}
function hotelThumb(h){
  if (h && h.foto) return `<img class="place-thumb hotel-thumb" src="${esc(h.foto)}" alt="" loading="lazy">`;
  return "";
}
function hotelContactoHtml(h){
  const info = hotelInfo(h);
  const ciudad = S.destino ? S.destino.nombre : "";
  const buscar = "https://www.google.com/search?q=" + encodeURIComponent(h.nombre + " " + ciudad + " teléfono contacto");
  if (!info.tieneContacto)
    return `<p class="mut">📞 Sin contacto registrado en el mapa. <a href="${buscar}" target="_blank" rel="noopener">Buscar contacto ↗</a></p>`;
  return `<p class="mut" style="font-size:13.5px">
    ${info.tel ? `📞 <a href="tel:${esc(info.tel.replace(/[^+0-9]/g,""))}">${esc(info.tel)}</a><br>` : ""}
    ${info.web ? `🌐 <a href="${esc(info.web)}" target="_blank" rel="noopener">${esc(info.web.replace(/^https?:\/\//,""))}</a><br>` : ""}
    ${info.email ? `✉️ <a href="mailto:${esc(info.email)}">${esc(info.email)}</a>` : ""}
    <br><small>Confirma el contacto antes de reservar.</small></p>`;
}
function hotelPreciosUrl(h){
  const ciudad = S.destino ? S.destino.nombre : "";
  let url = "https://www.booking.com/searchresults.es.html?ss=" + encodeURIComponent(h.nombre + " " + ciudad);
  if (S.fecha){
    const ini = new Date(S.fecha + "T12:00:00");
    const fin = new Date(ini.getTime() + Math.max(1, S.dias - 1) * 86400000);
    const f = d => d.toISOString().slice(0, 10);
    url += "&checkin=" + f(ini) + "&checkout=" + f(fin) + "&group_adults=" + personasViaje() + "&no_rooms=" + cuartosNecesarios();
  }
  return url;
}
let hotelFotosEnCurso = false;
async function enrichHotelPhotos(){
  if (hotelFotosEnCurso) return;
  const targets = [];
  if (S.hotel && !S.hotel.foto) targets.push(S.hotel);
  (S.hotelesCerca || []).forEach(h => { if (!h.foto) targets.push(h); });
  if (!targets.length) return;
  hotelFotosEnCurso = true;
  try {
    const cache = fotoCache();
    for (const h of targets){
      const hit = cache[fotoKey(h)];
      if (hit && hit.foto){ h.foto = hit.foto; h.fotos = hit.fotos; h.fotoFuente = hit.fuente; }
      else if (!(hit && hit.sinFoto && Date.now() - hit.ts < 7 * 86400000)){
        try {
          let fotos = [];
          try {
            const sum = await wikiSummaryByName(h.nombre, S.destino ? S.destino.nombre : "");
            if (sum && sum.thumbnail && sum.thumbnail.source) fotos = [sum.thumbnail.source];
            if (sum && sum.originalimage && sum.originalimage.source) fotos.push(sum.originalimage.source);
          } catch(e){}
          if (!fotos.length) fotos = await buscarFotos(h, S.destino ? S.destino.nombre : "");
          if (fotos.length){
            h.foto = fotos[0]; h.fotos = [...new Set(fotos)].slice(0, 6);
            h.fotoFuente = "Fotos del hotel y alrededores";
            cache[fotoKey(h)] = { foto: h.foto, fotos: h.fotos, fuente: h.fotoFuente, ts: Date.now() };
          } else {
            cache[fotoKey(h)] = { sinFoto: true, ts: Date.now() };
          }
        } catch(e){ /* sin foto real: tarjeta limpia, sin caja de imagen */ }
      }
      if (h.foto){ save(); if (S.tab === "presupuesto" && !hotelDetailKey) render(); if (hotelDetailKey) renderHotelDetail(); }
      await new Promise(res => setTimeout(res, 250));
    }
    try { localStorage.setItem(FOTOS_LS, JSON.stringify(cache)); } catch(e){}
    save();
    if (S.tab === "presupuesto" && !hotelDetailKey) render();
    if (hotelDetailKey) renderHotelDetail();
  } finally { hotelFotosEnCurso = false; }
}
const hotelChosenTried = new Set();
async function enrichHotelChosen(){
  if (!S.hotel) return;
  const h = S.hotel;
  if (h.tags && Object.keys(h.tags).length > 1) return;
  const key = h.nombre + "|" + Number(h.lat).toFixed(4) + "|" + Number(h.lon).toFixed(4);
  if (hotelChosenTried.has(key)) return;
  hotelChosenTried.add(key);
  try {
    const q = "[out:json][timeout:30];(node[\"tourism\"~\"hotel|hostel|guest_house|motel\"](around:400," + h.lat + "," + h.lon + ");way[\"tourism\"~\"hotel|hostel|guest_house|motel\"](around:400," + h.lat + "," + h.lon + "););out center tags 10;";
    const els = await overpassRaw(q);
    const match = els.filter(e => e.nombre).sort((a,b) => haversineKm(h, a) - haversineKm(h, b))[0];
    if (match && haversineKm(h, match) < 0.6){
      h.tags = Object.assign({}, hotelTags(match.tags), h.tags || {});
      if (!(Number(S.hotelCostoNoche) > 0)) S.hotelCostoNoche = precioHotelDefault(h);
      save();
      if (S.tab === "presupuesto") render();
      if (hotelDetailKey) renderHotelDetail();
    }
  } catch(e){ /* sin datos extra: se muestra «sin contacto registrado» */ }
}
let hotelDetailKey = null;
function hotelByKey(key){
  if (key === "elegido") return S.hotel ? Object.assign({}, S.hotel, { costoNoche: Number(S.hotelCostoNoche) || precioHotelDefault(S.hotel) }) : null;
  return (S.hotelesCerca || [])[Number(key)] || null;
}
function openHotelDetail(key){
  hotelDetailKey = String(key);
  try { history.pushState({ ruteaHotel: hotelDetailKey }, ""); } catch(e){}
  renderHotelDetail();
  const h = hotelByKey(hotelDetailKey);
  if (h && (!h.fotos || h.fotos.length < 2)){
    buscarFotos(h, S.destino ? S.destino.nombre : "").then(fotos => {
      if (fotos.length){
        const real = hotelDetailKey === "elegido" ? S.hotel : (S.hotelesCerca || [])[Number(hotelDetailKey)];
        if (real){ real.fotos = [...new Set([...(real.fotos || []), ...fotos])].slice(0, 6); if (!real.foto){ real.foto = fotos[0]; real.fotoFuente = "Fotos del hotel y alrededores"; } save(); }
      }
      if (hotelDetailKey) renderHotelDetail();
    }).catch(() => {});
  }
  if (hotelDetailKey === "elegido") enrichHotelChosen();
}
function closeHotelDetail(fromPop){
  hotelDetailKey = null;
  const box = $("#hotelDetail"); if (box) box.innerHTML = "";
  document.body.style.overflow = "";
  if (!fromPop){ try { if (history.state && history.state.ruteaHotel) history.back(); } catch(e){} }
}
window.addEventListener("popstate", () => { if (hotelDetailKey) closeHotelDetail(true); });
function renderHotelDetail(){
  const box = $("#hotelDetail"); if (!box) return;
  const h = hotelByKey(hotelDetailKey);
  if (!h){ box.innerHTML = ""; return; }
  const info = hotelInfo(h);
  const rango = precioRangoHotel(h);
  const costo = Number(h.costoNoche) > 0 ? Number(h.costoNoche) : precioHotelDefault(h);
  const noches = Math.max(0, S.dias - 1), cuartos = cuartosNecesarios();
  const fotos = (h.fotos && h.fotos.length) ? h.fotos : (h.foto ? [h.foto] : []);
  const esElegido = S.hotel && S.hotel.nombre === h.nombre;
  document.body.style.overflow = "hidden";
  box.innerHTML = `<div class="modal-back" data-close-hotel="1">
    <div class="modal-card" role="dialog" aria-label="Información de ${esc(h.nombre)}">
      <button class="modal-x" type="button" data-close-hotel="1" aria-label="Cerrar">✕</button>
      ${fotos.length ? `<div class="gallery">${fotos.map((f,i) => `<img src="${esc(f)}" alt="" loading="${i ? "lazy" : "eager"}" data-gallery="1">`).join("")}</div>
      <p class="mut" style="margin:6px 0 0">Vista previa · ${esc(h.fotoFuente || "Fotos del hotel y alrededores")} · desliza para ver más.</p>`
      : ""}
      <h3 style="margin:10px 0 4px;font-size:20px">${esc(h.nombre)}</h3>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${info.stars ? `<span class="chip mg">${"⭐".repeat(info.stars)} ${info.stars} estrella(s)</span>` : ""}
        ${h.distKm != null ? `<span class="chip ok">a ${h.distKm} km aprox. del destino</span>` : ""}
        ${info.direccion ? `<span class="chip">📍 ${esc(info.direccion)}</span>` : ""}
      </div>
      <h4 class="sec" style="margin:14px 0 4px">📞 Contacto</h4>
      ${hotelContactoHtml(h)}
      <h4 class="sec" style="margin:14px 0 4px">💲 Precios</h4>
      <p style="font-size:14.5px;margin:0">Rango aprox. por noche y cuarto: <strong>${money(rango[0])} – ${money(rango[1])}</strong> ${info.stars ? "(según sus estrellas en el mapa)" : "(según tu nivel de presupuesto)"}. Es un <strong>aproximado</strong>: el precio real depende de fechas y disponibilidad, confírmalo con el hotel.</p>
      <div class="grid2" style="margin-top:8px">
        <div><label class="lbl" for="hCosto">Tu precio por noche y cuarto $</label>
        <input class="inp" id="hCosto" type="number" min="0" step="10" value="${costo}"></div>
        <div><label class="lbl">Total aprox. del viaje</label>
        <p style="margin:10px 0 0"><strong>${money(costo * noches * cuartos)}</strong> <span class="mut">(${money(costo)} × ${noches} noche(s) × ${cuartos} cuarto(s))</span></p></div>
      </div>
      <div style="margin-top:8px"><a class="btn small primary" href="${hotelPreciosUrl(h)}" target="_blank" rel="noopener">Ver precios reales ↗</a></div>
      <h4 class="sec" style="margin:14px 0 4px">👥 Cuántas personas</h4>
      ${info.capacidad ? `<p style="font-size:14.5px;margin:0">Capacidad registrada en el mapa: <strong>${info.capacidad} persona(s)</strong>${info.cuartosMapa ? " · " + info.cuartosMapa + " cuarto(s) en total" : ""}.</p>`
        : `<p class="mut" style="margin:0">El mapa no registra cuántas personas caben por cuarto. Rutea calcula con tu grupo: ${personasViaje()} persona(s), ${S.hotelPersonasCuarto || 2} por cuarto → <strong>${cuartos} cuarto(s)</strong>. Ajusta personas por cuarto y cuartos en la tarjeta del hotel.</p>`}
      <h4 class="sec" style="margin:14px 0 4px">✨ Qué incluye</h4>
      ${info.chips.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${info.chips.map(c => `<span class="chip ok">${esc(c)}</span>`).join("")}</div>
      <p class="mut">Lo que no aparece aquí puede existir pero aún no está registrado. Confírmalo al reservar.</p>`
      : `<p class="mut" style="margin:0">Servicios no registrados en el mapa (alberca, wifi, desayuno…): confirma qué incluye al reservar.</p>`}
      <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:12px">
        ${esElegido ? `<button class="btn small" type="button" disabled>✓ Es tu hotel</button>`
          : `<button class="btn small primary" type="button" id="hUsar">Usar este hotel</button>`}
        <a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lon}&travelmode=driving" target="_blank" rel="noopener">Cómo llegar</a>
        <button class="btn small" type="button" data-close-hotel="1">Cerrar</button>
      </div>
    </div>
  </div>`;
  box.querySelectorAll("[data-close-hotel]").forEach(el => el.onclick = e => { if (e.target === el || el.classList.contains("modal-x") || el.tagName === "BUTTON") closeHotelDetail(); });
  const hc = $("#hCosto");
  if (hc) hc.onchange = () => {
    const v = Number(hc.value) || costo;
    if (hotelDetailKey === "elegido" || esElegido) S.hotelCostoNoche = v;
    const real = (S.hotelesCerca || [])[Number(hotelDetailKey)];
    if (real) real.costoNoche = v;
    save(); renderHotelDetail();
    if (S.tab === "presupuesto"){ const keep = hotelDetailKey; render(); hotelDetailKey = keep; renderHotelDetail(); }
  };
  const usar = $("#hUsar");
  if (usar) usar.onclick = () => {
    S.hotel = { nombre: h.nombre, completo: h.nombre, lat: h.lat, lon: h.lon, tags: h.tags || {}, foto: h.foto || "", fotos: h.fotos || [], fotoFuente: h.fotoFuente || "" };
    S.hotelTxt = h.nombre; S.hotelCostoNoche = costo;
    save(); closeHotelDetail();
    banner("Hotel elegido: " + h.nombre + " a " + money(costo) + " aprox. por noche y cuarto. Ya está en tu presupuesto.", "ok");
    render();
  };
}
function hotelCardHtml(){
  const noches = Math.max(0, S.dias - 1);
  const costo = Number(S.hotelCostoNoche) > 0 ? Number(S.hotelCostoNoche) : hotelCostoDefault();
  const cuartos = cuartosNecesarios();
  const personas = personasViaje();
  const elegidoInfo = S.hotel ? hotelInfo(S.hotel) : null;
  return `<section class="card blue"><h2 class="sec">🏨 Hotel donde me quedaré</h2>
    ${placeField("inHotel","Busca tu hotel (si ya sabes a dónde irás)","hotel")}
    ${S.hotel ? `
    <button type="button" class="place-head" data-hotelinfo="elegido" style="margin-top:10px">
      ${hotelThumb(S.hotel)}
      <span class="place-head-txt">
        <span class="place-name">${esc(S.hotel.nombre)}</span>
        <span class="place-chips">
          ${elegidoInfo.stars ? `<span class="chip mg">${"⭐".repeat(elegidoInfo.stars)}</span>` : ""}
          <span class="chip ok">${money(costo)} aprox./noche</span>
          ${elegidoInfo.tieneContacto ? `<span class="chip">📞 Con contacto</span>` : ""}
        </span>
        <span class="place-more">Ver información · contacto, precios y qué incluye ›</span>
      </span>
    </button>
    ${hotelContactoHtml(S.hotel)}
    <div class="grid2" style="margin-top:8px">
      <div><label class="lbl" for="hotelCosto">Costo aprox. por noche y cuarto $</label>
      <input class="inp" id="hotelCosto" type="number" min="0" step="10" value="${costo}"></div>
      <div><label class="lbl">Total hospedaje aprox.</label>
      <p style="margin:10px 0 0"><strong>${money(costo * noches * cuartos)}</strong> <span class="mut">(${money(costo)} × ${noches} noche(s) × ${cuartos} cuarto(s))</span></p></div>
      <div><label class="lbl" for="hotelPersonasCuarto">Personas por cuarto</label>
      <input class="inp" id="hotelPersonasCuarto" type="number" min="1" max="10" step="1" value="${S.hotelPersonasCuarto || 2}"></div>
      <div><label class="lbl" for="hotelCuartos">Cuartos (0 = automático)</label>
      <input class="inp" id="hotelCuartos" type="number" min="0" max="20" step="1" value="${S.hotelCuartos || 0}"></div>
    </div>
    <p class="mut">Tu grupo: ${personas} persona(s) → ${cuartos} cuarto(s). El presupuesto usa este hotel con ese desglose; el precio es un aproximado editable: pon el precio real de tu reserva cuando lo tengas, ese manda. <a href="${hotelPreciosUrl(S.hotel)}" target="_blank" rel="noopener">Ver precios reales ↗</a> · <button class="del" type="button" id="btnQuitarHotel">Quitar hotel</button></p>`
    : `<p class="mut">Si ya tienes hotel, búscalo aquí y el hospedaje se calcula con su costo por noche y los cuartos que necesite tu grupo. Si no, elige uno de los recomendados cerca de tu destino o deja el estimado por nivel (${money(hotelCostoDefault())} aprox. por noche).</p>`}
    ${S.hotelesCerca && S.hotelesCerca.length ? `<h3 class="sec" style="margin:14px 0 6px">⭐ Hoteles recomendados cerca de ${esc(S.destino ? S.destino.nombre : "tu destino")}</h3>
    <p class="mut" style="margin:0 0 6px">Hoteles cerca de tu destino, con contacto y servicios cuando están registrados. El costo por noche es un aproximado editable, no el precio real: toca un hotel para ver su información y precios reales.</p>
    ${S.hotelesCerca.map((h,i) => { const info = hotelInfo(h); return `<div class="row" style="align-items:flex-start">
      <button type="button" class="place-head" data-hotelinfo="${i}" style="flex:1">
        ${hotelThumb(h)}
        <span class="place-head-txt">
          <span class="place-name">${esc(h.nombre)}</span>
          <span class="place-chips">
            ${info.stars ? `<span class="chip mg">${"⭐".repeat(info.stars)}</span>` : ""}
            <span class="chip ok">a ${h.distKm} km aprox.</span>
            ${info.tieneContacto ? `<span class="chip">📞 Contacto</span>` : ""}
            ${info.chips.slice(0,2).map(c => `<span class="chip">${esc(c)}</span>`).join("")}
          </span>
          <small class="mut">${money(h.costoNoche)} aprox./noche · Ver información ›</small>
        </span>
      </button>
      <span style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
        <input class="inp" data-hotelcosto="${i}" type="number" min="0" step="10" value="${h.costoNoche}" style="width:92px" aria-label="Costo aprox. por noche de ${esc(h.nombre)}">
        <button class="btn small ${S.hotel && S.hotel.nombre === h.nombre ? "" : "primary"}" type="button" data-usehotel="${i}">${S.hotel && S.hotel.nombre === h.nombre ? "✓ Es tu hotel" : "Usar este"}</button>
      </span></div>`; }).join("")}`
    : (S.destino ? `<p class="mut">${cargandoLugares ? `<span class="spin"></span>Buscando hoteles cerca de tu destino…` : "Los hoteles recomendados cerca aparecen al calcular tu ruta (pestaña Viaje → «Calcular ruta y lugares»)."}</p>` : `<p class="mut">Elige tu destino en Viaje para ver hoteles recomendados cerca.</p>`)}
  </section><div id="hotelDetail"></div>`;
}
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
  ${hotelCardHtml()}
  ${sec("hospedaje","🛏️ Hospedaje", b.hospedaje, S.hotel && Number(S.hotelCostoNoche) > 0 && S.overrides.hospedaje == null
    ? `${esc(S.hotel.nombre)}: ${money(S.hotelCostoNoche)} aprox. por noche y cuarto × ${Math.max(0,S.dias-1)} noche(s) × ${cuartosNecesarios()} cuarto(s). Ajusta precio y cuartos en la tarjeta del hotel.`
    : `${Math.max(0,S.dias-1)} noche(s) para el grupo, nivel ${LEVELS[S.nivel].nombre} (${money(hotelCostoDefault())} aprox./noche). Pon tu hotel arriba o edita el monto.`)}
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
  bindSearch("inHotel","hotel");
  const hc = $("#hotelCosto");
  if (hc) hc.addEventListener("change", () => { S.hotelCostoNoche = Number(hc.value) || 0; save(); render(); });
  const qh = $("#btnQuitarHotel");
  if (qh) qh.onclick = () => { S.hotel = null; S.hotelTxt = ""; S.hotelCostoNoche = 0; save(); banner("Hotel quitado: el hospedaje vuelve al estimado por nivel.", "ok"); render(); };
  document.querySelectorAll("[data-hotelcosto]").forEach(inp => inp.addEventListener("change", () => {
    const h = S.hotelesCerca[Number(inp.dataset.hotelcosto)]; if (!h) return;
    h.costoNoche = Number(inp.value) || hotelCostoDefault(); save(); render();
  }));
  document.querySelectorAll("[data-usehotel]").forEach(b => b.onclick = () => {
    const h = S.hotelesCerca[Number(b.dataset.usehotel)]; if (!h) return;
    S.hotel = { nombre: h.nombre, completo: h.nombre, lat: h.lat, lon: h.lon, tags: h.tags || {}, foto: h.foto || "", fotos: h.fotos || [], fotoFuente: h.fotoFuente || "" };
    S.hotelTxt = h.nombre; S.hotelCostoNoche = h.costoNoche || precioHotelDefault(h);
    save(); banner("Hotel elegido: " + h.nombre + " a " + money(S.hotelCostoNoche) + " aprox. por noche y cuarto. Ya está en tu presupuesto.", "ok"); render(); enrichHotelPhotos();
  });
  document.querySelectorAll("[data-hotelinfo]").forEach(b => b.onclick = () => openHotelDetail(b.dataset.hotelinfo));
  const hpc = $("#hotelPersonasCuarto");
  if (hpc) hpc.addEventListener("change", () => { S.hotelPersonasCuarto = Math.max(1, Math.min(10, Number(hpc.value) || 2)); save(); render(); });
  const hcu = $("#hotelCuartos");
  if (hcu) hcu.addEventListener("change", () => { S.hotelCuartos = Math.max(0, Math.min(20, Number(hcu.value) || 0)); save(); render(); });
  if (S.hotel) enrichHotelChosen();
  enrichHotelPhotos();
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
    <p class="mut">Lugares elegidos: ${S.seleccion.length}. Sales a las <strong>${esc(S.salidaHora || "07:00")}</strong>${S.ruta ? " y llegas aprox. a las <strong>" + fmtHora(llegadaMins()) + "</strong>; el día 1 arranca a tu llegada" : ""}. El plan ordena por prioridad, votos y mejor hora, con traslados y comida incluidos.</p>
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
    banner("La búsqueda de destinos está tardando un poco. Revisa tu internet e inténtalo otra vez.");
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

/* ============ Pregúntale a Rutea (IA) ============
   La pregunta y un resumen del viaje calculado van a /api/ia (mismo sitio);
   la IA responde solo con esos datos. Sin claves en el navegador. */
let iaRespuesta = "", iaPregunta = "", iaCargando = false;
function iaContexto(){
  const b = budget();
  const L = [];
  L.push("Origen: " + (S.origen ? S.origen.nombre : "sin elegir"));
  L.push("Destino: " + (S.destino ? S.destino.nombre : "sin elegir"));
  if (S.fecha) L.push("Fecha de salida: " + S.fecha);
  L.push("Días de viaje: " + S.dias + " · Personas: " + peopleList().length + " (" + (S.modo === "solo" ? "solo" : "compartido") + ") · Nivel: " + LEVELS[S.nivel].nombre);
  if (S.ruta){
    const a = S.rutaAlts[S.rutaSel];
    L.push("Ruta elegida: " + (a ? routeAltTags(a).join(", ") : "la disponible") +
      (a && a.carreteras && a.carreteras.length ? " por " + a.carreteras.join(", ") : "") +
      " · " + S.ruta.km.toFixed(0) + " km · " + fmtMin(S.ruta.mins) + " de manejo aprox." +
      (S.idaYVuelta ? " · ida y vuelta" : " · solo ida"));
    if (S.rutaAlts.length > 1)
      L.push("Otras rutas disponibles: " + S.rutaAlts.map((x,i) => i === S.rutaSel ? null :
        routeAltTags(x)[0] + " " + x.km.toFixed(0) + " km, " + fmtMin(x.mins) + ", " +
        (x.casetas ? x.casetas + " caseta(s) " + money(x.totalIda) + " aprox. ida" : "sin casetas")).filter(Boolean).join("; "));
    L.push("Hora de salida: " + (S.salidaHora || "07:00") + " · Llegada aprox.: " + fmtHora(llegadaMins()));
  } else L.push("Ruta: todavía no calculada.");
  if (S.casetasRuta.length){
    L.push("Casetas de ida (" + S.casetasRuta.length + "): " +
      S.casetasRuta.map(c => c.nombre + " " + money(tollEffective(c)) + " (" + tollKind(c) + ")").join("; "));
    L.push("Total casetas ida aprox.: " + money(S.casetasIda));
  } else if (S.ruta) L.push("Casetas: ninguna detectada en la ruta elegida (por libre).");
  L.push("Gasolina estimada: " + b.litros.toFixed(1) + " L · " + money(b.gasolina) +
    " (rendimiento " + S.rendimiento + " km/L, precio " + money(S.precioLitro) + "/L aprox.)");
  L.push("Presupuesto: cada quien debería llevar " + money(b.llevar) +
    " · transporte " + money(b.transporte) + " · hospedaje " + money(b.hospedaje) +
    " · comida por persona " + money(b.comidaPP) + " · diversión por persona " + money(b.diversionPP));
  if (S.hotel) L.push("Hotel elegido: " + S.hotel.nombre + " · " + money(S.hotelCostoNoche) + " aprox. por noche");
  const lugares = S.lugares.filter(x => !x.esEscala).slice(0, 14);
  if (lugares.length)
    L.push("Lugares principales: " + lugares.map(x =>
      x.nombre + " (" + x.cat + ", " + fmtMin(x.mins) + ", " + (x.costo ? money(x.costo) + " aprox." : "gratis") +
      ", mejor " + x.hora + (x.horario ? ", horario " + x.horario : "") + ")").join("; "));
  const escalas = S.lugares.filter(x => x.esEscala).slice(0, 6);
  if (escalas.length)
    L.push("Escalas en el camino: " + escalas.map(x => x.nombre + " (desvío " + x.desvioKm + " km aprox.)").join("; "));
  if (S.seleccion.length)
    L.push("Lugares ya elegidos para el itinerario: " + S.seleccion.map(x => x.nombre).join(", "));
  return L.join("\n").slice(0, 3800);
}
async function preguntarIA(pregunta){
  pregunta = String(pregunta || "").trim().slice(0, 400);
  if (!pregunta || iaCargando) return;
  iaPregunta = pregunta; iaCargando = true; iaRespuesta = "";
  render();
  try {
    const r = await fetch("/api/ia", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pregunta, contexto: iaContexto() })
    });
    const j = await r.json().catch(() => null);
    iaRespuesta = (r.ok && j && j.respuesta) ? String(j.respuesta)
      : "La IA está descansando, inténtalo en un rato. Tu ruta y presupuesto siguen calculados como siempre.";
  } catch(e){
    iaRespuesta = "La IA está descansando, inténtalo en un rato. Tu ruta y presupuesto siguen calculados como siempre.";
  }
  iaCargando = false;
  render();
}
function iaHtml(){
  const rapidas = ["¿Cuántas casetas son y cuánto es?",
    "Ármame el plan del primer día",
    "¿Me alcanza el presupuesto? ¿Cuánto debería llevar cada quien?"];
  return `<section class="card magenta"><h2 class="sec">✨ Pregúntale a Rutea</h2>
    <p class="mut">Pregunta sobre <strong>tu viaje calculado</strong>: casetas, presupuesto, qué lugares te quedan bien según tu hora de llegada. Responde solo con los datos de tu ruta, en montos aproximados.</p>
    ${S.ruta ? "" : `<p class="mut">Primero calcula tu ruta en <strong>Viaje</strong> para que responda con tus números.</p>`}
    <div class="opts">${rapidas.map(q => `<button type="button" class="opt" data-ia-q="${esc(q)}" ${iaCargando ? "disabled" : ""}>${esc(q)}</button>`).join("")}</div>
    <label class="lbl" for="iaInput">Tu pregunta</label>
    <div style="display:flex;gap:7px;flex-wrap:wrap">
      <input class="inp" id="iaInput" maxlength="400" placeholder="Ej. ¿A qué hora me conviene salir?" value="${esc(iaPregunta)}" style="flex:1 1 220px;width:auto">
      <button class="btn primary" type="button" id="btnIA" ${iaCargando ? "disabled" : ""}>Preguntar</button>
    </div>
    ${iaCargando ? `<p class="mut" style="margin-top:10px"><span class="spin"></span>Pensando con los datos de tu viaje…</p>` : ""}
    ${iaRespuesta ? `<div class="ia-resp">${esc(iaRespuesta).replace(/\n/g, "<br>")}</div>
    <p class="mut">Respuesta generada con los datos de tu viaje; los montos son aproximados. Verifica casetas en la página oficial antes de salir.</p>` : ""}
  </section>`;
}
function bindIA(){
  document.querySelectorAll("[data-ia-q]").forEach(b => b.onclick = () => preguntarIA(b.dataset.iaQ));
  const btn = $("#btnIA"), inp = $("#iaInput");
  if (btn && inp){
    btn.onclick = () => preguntarIA(inp.value);
    inp.onkeydown = e => { if (e.key === "Enter"){ e.preventDefault(); preguntarIA(inp.value); } };
  }
}

function viewMas(){
  const wx = S.clima;
  const destName = S.destino ? encodeURIComponent(S.destino.nombre) : "";
  return `
  ${iaHtml()}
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
    <p class="mut">Rutea guarda tu viaje solo en este dispositivo. Ruta, lugares, hoteles y clima se consultan en vivo para tu destino.</p>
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
  bindIA();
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
  function hide(){ if (done) return; done = true; loader.classList.add("hide"); }
  function step(t){
    if (done) return;
    const p = Math.min(1, (t - t0) / dur);
    bar.style.width = (p * 100) + "%"; pct.textContent = Math.round(p * 100) + "%";
    if (p < 1) requestAnimationFrame(step); else setTimeout(hide, 250);
  }
  requestAnimationFrame(step);
  loader.onclick = hide;
}
if (typeof document !== "undefined"){
  document.addEventListener("DOMContentLoaded", () => {
    startLoader();
    $("#btnNewTop").addEventListener("click", newTrip);
    render();
    if (S.origen && S.destino && !S.ruta) planRoute();
  });
}
