# Rutea · Planea tu viaje. Vive tu camino.

Planificador de viajes por carretera en México, en tiempo real y sin servidor:
el navegador consulta APIs públicas en vivo (OpenStreetMap/Nominatim, OSRM,
Overpass, Open-Meteo y Wikipedia).

## Qué hace
- Busca cualquier origen y destino de México y calcula la ruta real por carretera.
- Gasolina según tu auto y casetas detectadas sobre la ruta (monto editable).
- Presupuesto por secciones (transporte, hospedaje, comida, diversión, extras)
  con gastos «se divide» o «personal» y el resultado: cuánto debería llevar cada quien.
- Atracciones y escalas en vivo en el mapa, con tiempo recomendado y costo aproximado.
- Itinerario por día con prioridades, traslados y avisos de «no da tiempo».
- Modo Hoy: siguiente parada, checklist, gastos reales y saldar cuentas.
- Clima en vivo, qué empacar, «¿A dónde voy?», compartir por WhatsApp e imprimir/PDF.

## Archivos
- `index.html`, `styles.css`, `app.js` — la app (sin build step).
- `_headers` — cabeceras de seguridad para Cloudflare Pages (CSP incluida).
- `_redirects`, `robots.txt`, `sitemap.xml`, `ads.txt` — SEO y monetización.

## Publicar
Sube estos archivos a un repositorio de GitHub y conecta el repo en
Cloudflare Pages (sin comando de build; directorio de salida: la raíz).
La guía paso a paso está en `guia-rutea-github-cloudflare.md`.

## Datos y fuentes
Lugares y mapa © OpenStreetMap · Rutas OSRM · Clima Open-Meteo ·
Descripciones y fotos Wikipedia/Wikimedia cuando existen.
Los costos de lugares y casetas son aproximados y editables.

## Privacidad
Sin cuentas ni servidor propio: tu viaje se guarda solo en tu dispositivo
(localStorage). Las consultas en vivo van directo de tu navegador a las
APIs públicas listadas en `_headers`.
