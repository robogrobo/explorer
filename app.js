'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const SCENIC = ['mountain','beach','coast','lake','river','forest','landscape'];
const CONTINENTS = ['AF','AS','EU','NA','OC','SA'];
const DULL = ['traffic','indoor'];  // road and indoor cameras are left out
const UNSIGHTLY = /\b(airport|heliport|railway|railroad|station|stadium|championships?|competition|event|company|school|politic\w*|constituency|electorate|road|highway|motorway)\b|^(canton|district|county|province|state) /i;   // rarely a reason to travel
const MAX_OFFSET = 1000;      // free tier limit
const INCLUDE = 'categories,images,location,player,urls';

let key = store.get('key', ''), time = store.get('time', 'daylight');
let saved = store.get('saved', []);           // webcam ids, newest first
let cams = [], seen = new Set(), run = 0, busy = false, done = false, savedView = '', current = null;   // savedView: '', 'saved' or 'dest'
const totals = new Map();
let dests = store.get('destinations', []);    // { id, name, lat, lng }, newest first
let where = store.get('where', { continent: '', country: '', region: '' });
let nearest = true;       // Windy lists webcams around a pin by distance; Shuffle mixes them
let geo = null, pages = null, jump = false;

const pick = a => a[Math.floor(Math.random() * a.length)];
const mix = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

async function api(path, params) {
  const res = await fetch('https://api.windy.com/webcams/api/v3' + path + '?' + new URLSearchParams(params), { headers: { 'x-windy-api-key': key } });
  if (!res.ok) throw Object.assign(new Error(`Windy returned an error (${res.status}).`), { status: res.status });
  return res.json();
}
const fresh = id => api('/webcams/' + id, { include: INCLUDE });

// Only the first 1000 results of a query are reachable. For the world or a
// continent, each batch therefore samples random spots in several narrower lists.
async function sample() {
  const q = { limit: 12, include: INCLUDE, categories: $('category').value || pick(SCENIC), continents: where.continent || pick(CONTINENTS) };
  const id = q.categories + q.continents;
  const reach = Math.min(totals.get(id) ?? 200, MAX_OFFSET);
  let r = await api('/webcams', { ...q, offset: Math.floor(Math.random() * Math.max(1, reach - 11)) });
  totals.set(id, r.total);
  if (!r.webcams.length && r.total) r = await api('/webcams', { ...q, offset: 0 });
  return r.webcams;
}
// The part of a request that limits it to the chosen country, region or pin, and scenery.
function areaQuery(w) {
  const cat = $('category').value;
  return {
    ...(w.pin ? { nearby: `${w.pin.lat.toFixed(4)},${w.pin.lng.toFixed(4)},${w.pin.km}` } : w.region ? { regions: w.region } : { countries: w.country }),
    ...(cat ? { categories: cat } : w.pin ? {} : { categories: [...SCENIC, 'village', 'port'].join(), categoryOperation: 'or' })
  };
}
// A country, region or pin is small enough to go through completely, in random page order.
async function local() {
  const get = offset => api('/webcams', { limit: 24, offset, include: INCLUDE, ...areaQuery(where) });
  if (!pages) {
    const mine = run, first = await get(0);
    if (mine !== run) return [];
    pages = [];
    for (let o = 24; o < first.total && o <= MAX_OFFSET; o += 24) pages.push(o);
    if (where.pin && nearest) pages.reverse(); else mix(pages);   // taken from the end
    return first.webcams;
  }
  const o = pages[pages.length - 1], r = await get(o);
  pages = pages.filter(x => x !== o);
  return r.webcams;
}

async function more() {
  if (busy || done || !key) return;
  busy = true; const mine = run; say('Loading webcams…');
  try {
    let batch;
    if (savedView) {
      const ids = savedView === 'dest' ? dests.map(d => d.id) : saved, parts = [];
      for (let i = 0; i < ids.length; i += 50) parts.push(api('/webcams', { webcamIds: ids.slice(i, i + 50).join(), limit: 50, include: INCLUDE }));
      batch = (await Promise.all(parts)).flatMap(r => r.webcams).sort((a, b) => ids.indexOf(a.webcamId) - ids.indexOf(b.webcamId));
      if (mine !== run) return;
      done = true;
      const lost = ids.filter(id => !batch.some(c => c.webcamId === id));
      if (savedView === 'dest') say(!ids.length ? 'No destinations yet. Open a webcam and choose "Add to my destinations".' : lost.length ? 'No webcam available any more for: ' + dests.filter(d => lost.includes(d.id)).map(d => d.name).join('; ') : '');
      else say(!ids.length ? 'Nothing saved yet. Open a webcam and tap the bookmark.' : lost.length ? `${lost.length} saved webcam(s) could not be loaded.` : '');
    } else if (where.country || where.pin) {
      batch = await local();
      if (!where.pin || !nearest) mix(batch);
      if (mine !== run) return;
    } else {
      const got = await Promise.allSettled([sample(), sample(), sample()]);
      if (mine !== run) return;
      const ok = got.filter(r => r.status === 'fulfilled');
      if (!ok.length) throw got[0].reason;
      batch = mix(ok.flatMap(r => r.value));
    }
    const add = batch.filter(c => (savedView || (c.status !== 'inactive' && !c.categories?.some(x => DULL.includes(x.id)))) && c.images && c.location && !seen.has(c.webcamId) && seen.add(c.webcamId));
    if (savedView) add.sort((a, b) => !a.location.country - !b.location.country || (a.location.country || '').localeCompare(b.location.country || '') || a.title.localeCompare(b.title, undefined, { numeric: true }));   // by country, then name
    cams.push(...add);
    let group;
    for (const c of add) {
      const name = c.location.country || 'Other places';
      if (savedView && name !== group) { const h = document.createElement('h2'); h.textContent = group = name; $('grid').append(h); }
      $('grid').append(card(c, cams));
    }
    if (!savedView) {
      empty = add.length ? 0 : empty + 1;
      done = where.country || where.pin ? !pages.length : empty >= 4;
      say(!done ? '' : cams.length ? 'That is everything for this choice.' : 'No webcams found for this choice. Try other scenery or a wider area.');
    }
  } catch (e) {
    if (mine !== run) return;
    done = true;
    // Windy's key errors carry no CORS headers, so the browser reports them as network failures.
    say(e.status ? e.message : (location.hostname ? `Could not load from Windy. In your key settings at api.windy.com/keys, check that ${location.hostname} is an allowed domain. New keys can take a few minutes to work.` : 'Could not load from Windy. A key limited to certain domains does not work when this page is opened as a file. It has to be opened from its web address.'), () => { done = false; more(); });
  } finally {
    if (mine === run) { busy = false; if (!done) requestAnimationFrame(check); }
  }
}
let empty = 0;
function check() { if (!$('detail').open && $('status').getBoundingClientRect().top < innerHeight + 900) more(); }
function restart() {
  run++; busy = done = false; empty = 0; pages = null; cams = []; seen = new Set();
  $('grid').replaceChildren(); scrollTo(0, 0);
  $('showSaved').setAttribute('aria-pressed', savedView === 'saved');
  $('showDest').setAttribute('aria-pressed', savedView === 'dest');
  if (!key) return say('Add your free Windy API key to start.', () => { openPanel(); $('key').focus(); }, 'Add key');
  loadGeo();
  more();
}
async function loadGeo() {
  if (geo) return;
  try {
    const [countries, regions] = await Promise.all([api('/countries', {}), api('/regions', {})]);
    const byName = (a, b) => a.name.localeCompare(b.name);
    geo = { countries: countries.sort(byName), regions: regions.sort(byName) };
    $('countries').replaceChildren(...geo.countries.map(c => new Option(c.name, 'n:' + c.code)));
  } catch {}
  drawWhere();
}
function drawWhere() {
  $('pinOption')?.remove();
  if (where.pin) { const o = new Option(`Map pin, ${where.pin.km} km`, 'pin'); o.id = 'pinOption'; $('where').options[0].after(o); }
  $('openPicker').setAttribute('aria-pressed', !!where.pin);
  $('where').value = where.pin ? 'pin' : where.country ? 'n:' + where.country : where.continent;
  const list = where.country && geo ? geo.regions.filter(x => x.code.startsWith(where.country + '.') || x.code === where.region) : [];
  $('region').replaceChildren(new Option('All regions', ''), ...list.map(x => new Option(x.name, x.code)));
  $('region').value = where.region;
  $('region').hidden = !list.length;
}
function setWhere(w) { where = { continent: '', country: '', region: '', pin: null, ...w }; store.set('where', where); savedView = ''; nearest = true; drawWhere(); }
function say(text, action, label = 'Try again') {
  $('status').textContent = text;
  if (action) { const b = document.createElement('button'); b.textContent = label; b.onclick = action; $('status').append(b); }
}

const place = c => [c.location.city, c.location.region, c.location.country].filter((v, i, a) => v && v !== 'unknown' && a.indexOf(v) === i).join(', ');
// Addresses from the API are only used if they are https and belong to Windy.
function windyUrl(u) {
  try {
    const { protocol, hostname, href } = new URL(u);
    return protocol === 'https:' && (hostname === 'windy.com' || hostname.endsWith('.windy.com')) ? href : '';
  } catch { return ''; }
}
const src = c => windyUrl(c.images[time]?.preview) || windyUrl(c.images.current?.preview);
function card(c, list) {
  const b = document.createElement('button'), img = new Image(), cap = document.createElement('div'), t = document.createElement('b'), p = document.createElement('span');
  b.className = 'card'; cap.className = 'cap'; t.textContent = c.title; p.textContent = place(c);
  img.alt = ''; img.loading = 'lazy'; img.src = src(c);
  let tries = 0;
  img.onerror = async () => {       // image links expire after about 10 minutes
    if (tries++) return;
    try { c.images = (await fresh(c.webcamId)).images; img.src = src(c); } catch {}
  };
  b.redraw = () => { tries = 0; img.src = src(c); };
  cap.append(t, p); b.append(img, cap); b.onclick = () => open(c, list);
  return b;
}

function play(kind, start = false) {
  const url = windyUrl(current.cam.player?.[kind]);
  current.kind = kind;
  if (!url) return $('stage').replaceChildren();
  const f = document.createElement('iframe');
  f.src = start ? url + (url.includes('?') ? '&' : '?') + 'autoplay=1' : url; f.allowFullscreen = true; f.allow = 'fullscreen; autoplay'; f.title = 'Webcam history: ' + kind;
  $('stage').replaceChildren(f);      // a new frame each time keeps browser Back clean
  for (const b of $('ranges').children) b.setAttribute('aria-pressed', b.dataset.kind === kind);
}
let mapOn = store.get('map', false);
const MAPLIBRE = './vendor/maplibre-gl-6.23.1/';
let libLoading = null, mapView = null, mapPin = null;
// The map software is only loaded once a map is needed.
function loadLib() {
  return libLoading ??= (async () => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = MAPLIBRE + 'maplibre-gl.css';
    document.head.append(css);
    const [lib] = await Promise.all([import(MAPLIBRE + 'maplibre-gl.js'), new Promise((ok, no) => { css.onload = ok; css.onerror = no; })]);
    lib.setWorkerUrl(new URL(MAPLIBRE + 'maplibre-gl-worker.js', location.href).href);
    return lib;
  })().catch(e => { libLoading = null; throw e; });
}
function newMap(lib, holder, id, options) {
  const box = document.createElement('div'); box.id = id;
  holder.replaceChildren(box);
  const m = new lib.Map({ container: box, style: 'https://tiles.openfreemap.org/styles/bright', keyboard: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true }, ...options });
  m.touchZoomRotate.disableRotation();
  m.addControl(new lib.NavigationControl({ showCompass: false }));
  return m;
}
function mapFailed(holder) {
  const p = document.createElement('p'); p.textContent = 'The map could not be loaded.';
  holder.replaceChildren(p);
}
async function drawMap() {
  $('toggleMap').setAttribute('aria-pressed', mapOn);
  $('map').hidden = !mapOn;
  if (!mapOn) return;
  try {
    const lib = await loadLib();
    mapView ??= newMap(lib, $('map'), 'mapView', { zoom: 5.5 });
    mapPin ??= new lib.Marker({ color: '#d9480f' });
  } catch { return mapFailed($('map')); }
  if (!current || !mapOn) return;
  const at = [current.cam.location.longitude, current.cam.location.latitude];
  mapView.resize();
  mapView.jumpTo({ center: at, zoom: 5.5 });
  mapPin.setLngLat(at).addTo(mapView);
}
// Choosing a place: tap the big map, then browse webcams around the pin.
let pickMap = null, pickPin = null, picked = null, pickCount = 0;
async function openPicker() {
  $('picker').showModal();
  picked = where.pin ? { ...where.pin } : picked;
  if (picked) $('radius').value = picked.km; else $('pickInfo').textContent = 'Tap the map to set a pin.';
  try {
    const lib = await loadLib();
    if (!pickMap) {
      pickMap = newMap(lib, $('pickMap'), 'pickView', { center: [10, 30], zoom: 1.6 });
      pickPin = new lib.Marker({ color: '#d9480f' });
      pickMap.on('click', e => { const at = e.lngLat.wrap(); picked = { lat: at.lat, lng: at.lng, km: +$('radius').value }; drawPick(); });
      pickMap.on('load', () => {
        pickMap.addSource('area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        pickMap.addLayer({ id: 'area', type: 'fill', source: 'area', paint: { 'fill-color': '#d9480f', 'fill-opacity': 0.15 } });
        pickMap.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#d9480f', 'line-width': 2 } });
        drawArea();
      });
      if (picked) pickMap.jumpTo({ center: picked, zoom: 6 });
    }
    pickMap.resize();
  } catch { mapFailed($('pickMap')); }
  drawPick();
}
function drawArea() {
  const area = pickMap?.getSource('area');
  if (!area || !picked) return;
  const dy = picked.km / 111.2, dx = dy / Math.max(0.05, Math.cos(picked.lat * Math.PI / 180)), ring = [];
  for (let i = 0; i <= 64; i++) { const a = i / 32 * Math.PI; ring.push([picked.lng + dx * Math.cos(a), Math.max(-89, Math.min(89, picked.lat + dy * Math.sin(a)))]); }
  area.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
}
async function drawPick() {
  const n = ++pickCount;
  $('usePin').disabled = !picked;
  if (!picked) { $('pickInfo').textContent = 'Tap the map to set a pin.'; return; }
  pickPin?.setLngLat(picked).addTo(pickMap);
  drawArea();
  $('pickInfo').textContent = 'Looking for webcams…';
  let text = 'Tap somewhere else to move the pin.';
  try {
    const { total } = await api('/webcams', { ...areaQuery({ pin: picked }), limit: 1 });
    text = total ? `Up to ${total} webcam${total === 1 ? '' : 's'} here. ${text}` : 'No webcams here. Move the pin or choose a longer distance.';
  } catch {}
  if (n === pickCount) $('pickInfo').textContent = text;
}
$('openPicker').onclick = openPicker;
$('closePicker').onclick = () => $('picker').close();
$('radius').onchange = () => { if (picked) { picked.km = +$('radius').value; drawPick(); } };
$('usePin').onclick = () => { setWhere({ pin: { ...picked } }); $('picker').close(); restart(); };
async function open(c, list) {
  current = { cam: c, list };
  clearNote();
  const { latitude: lat, longitude: lng } = c.location, d = $('detail');
  $('dTitle').textContent = c.title;
  $('dPlace').textContent = `${place(c)} (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  $('apple').href = 'https://maps.apple.com/?' + new URLSearchParams({ ll: `${lat},${lng}`, q: c.title, z: 12 });
  $('windy').href = windyUrl(c.urls?.detail) || 'https://www.windy.com/webcams/' + encodeURIComponent(c.webcamId);
  $('ranges').replaceChildren(...[['live','Live'],['day','Day'],['month','Month'],['year','Year'],['lifetime','All time']]
    .filter(([k]) => windyUrl(c.player?.[k])).map(([k, label]) => { const b = document.createElement('button'); b.textContent = label; b.dataset.kind = k; b.onclick = () => play(k); return b; }));
  play('day');
  drawMap();
  const i = list.indexOf(c);
  $('prev').disabled = i < 1; $('next').disabled = i >= list.length - 1;
  const l = c.location;
  for (const [id, name, code, w] of [['goRegion', l.region, l.region_code, { country: l.country_code, region: l.region_code }], ['goCountry', l.country, l.country_code, { country: l.country_code }]]) {
    $(id).hidden = !name || !code || !l.country_code; $(id).textContent = 'Explore ' + name;
    $(id).onclick = () => { setWhere(w); jump = true; history.back(); };
  }
  drawSave(); drawDest(); drawIdeas(c);
  if (!d.open) { d.showModal(); history.pushState({ cam: 1 }, ''); }
  d.scrollTop = 0;
  $('near').replaceChildren(); $('nearStatus').textContent = 'Loading…';
  try {
    const r = await api('/webcams', { nearby: `${lat},${lng},50`, limit: 13, include: INCLUDE });
    if (current?.cam !== c) return;
    const near = r.webcams.filter(n => n.webcamId !== c.webcamId && n.images && n.location).slice(0, 12);
    $('near').append(...near.map(n => card(n, near)));
    $('nearStatus').textContent = near.length ? '' : 'No other webcams nearby.';
  } catch { if (current?.cam === c) $('nearStatus').textContent = 'Nearby webcams could not be loaded.'; }
}
function step(n) { const { cam, list } = current, c = list[list.indexOf(cam) + n]; if (c) open(c, list); }
function drawDest() {
  const on = dests.some(d => d.id === current.cam.webcamId);
  $('dest').textContent = on ? 'Remove from my destinations' : 'Add to my destinations';
  $('dest').classList.toggle('primary', !on);
  $('destInfo').textContent = on ? 'This place is one of your destinations.' : 'Keep it as a travel destination. You find the list under the flag in the overview.';
}

// Ideas for the area around a webcam: Apple Maps searches, a travel guide and well-known places.
function wiki(host, lat, lng, km, params) {
  return fetch(`https://${host}/w/api.php?` + new URLSearchParams({
    action: 'query', format: 'json', formatversion: 2, origin: '*', maxage: 86400, generator: 'search', gsrsearch: `nearcoord:${km}km,${lat.toFixed(3)},${lng.toFixed(3)}`, ...params
  })).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(r => (r.query?.pages || []).sort((a, b) => a.index - b.index));
}
const wikiPage = (host, title) => `https://${host}/wiki/` + encodeURIComponent(title.replace(/ /g, '_'));
function distance(a, b) {
  const r = Math.PI / 180, s = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
}
function outLink(text, href) {
  const a = document.createElement('a'); a.className = 'btn'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text; a.href = href; return a;
}
let ideasTimer, ideasWatch;
function drawIdeas(c) {
  const at = { lat: c.location.latitude, lng: c.location.longitude }, near = `${at.lat},${at.lng}`;
  const maps = q => 'https://maps.apple.com/?' + new URLSearchParams(q);
  $('ideas').replaceChildren(...[['Sights', 'tourist attraction'], ['Hikes', 'hiking trail'], ['Places to stay', 'hotel'], ['Restaurants', 'restaurant']].map(([t, q]) => outLink(t, maps({ q, sll: near, z: 12 }))), outLink('Directions', maps({ daddr: near })));
  $('sights').replaceChildren(); $('sightsBox').hidden = true;
  // Wikipedia is only asked once this section has been on screen for a moment.
  clearTimeout(ideasTimer); ideasWatch?.disconnect();
  const load = async () => {
    const here = () => current?.cam === c;
    wiki('en.wikivoyage.org', at.lat, at.lng, 40, { gsrlimit: 10, prop: 'coordinates', colimit: 10 }).then(p => {
      const best = p.filter(x => x.coordinates?.[0]).map(x => ({ t: x.title, km: distance(at, { lat: x.coordinates[0].lat, lng: x.coordinates[0].lon }) })).sort((a, b) => a.km - b.km)[0];
      if (best && here()) $('ideas').prepend(outLink('Travel guide: ' + best.t, wikiPage('en.wikivoyage.org', best.t)));
    }).catch(() => {});
    try {
      const pages = await wiki('en.wikipedia.org', at.lat, at.lng, 25, { gsrlimit: 20, gsrqiprofile: 'popular_inclinks', prop: 'pageimages|description|coordinates', piprop: 'thumbnail', pithumbsize: 330, pilimit: 20, colimit: 20 });
      if (!here()) return;
      const list = pages.filter(x => x.coordinates?.[0] && /^https:\/\/[a-z]+\.wikimedia\.org\//.test(x.thumbnail?.source) && !UNSIGHTLY.test(x.description || '')).slice(0, 8);
      $('sights').append(...list.map(x => {
        const a = outLink('', wikiPage('en.wikipedia.org', x.title)), img = new Image(), cap = document.createElement('div'), t = document.createElement('b'), d = document.createElement('span');
        a.className = 'card'; cap.className = 'cap'; img.alt = ''; img.loading = 'lazy'; img.src = x.thumbnail.source;
        t.textContent = x.title;
        d.textContent = [Math.round(distance(at, { lat: x.coordinates[0].lat, lng: x.coordinates[0].lon })) + ' km', x.description].filter(Boolean).join(', ');
        cap.append(t, d); a.append(img, cap); return a;
      }));
      $('sightsBox').hidden = !list.length;
    } catch {}
  };
  ideasWatch = new IntersectionObserver(es => {
    clearTimeout(ideasTimer);
    if (es.at(-1).isIntersecting) ideasTimer = setTimeout(() => { ideasWatch.disconnect(); if (current?.cam === c) load(); }, 600);
  });
  ideasWatch.observe($('ideas'));
}
function drawSave() { $('save').setAttribute('aria-pressed', saved.includes(current.cam.webcamId)); }

let noteTimer;
function clearNote() { $('note').textContent = ''; }
function showNote(text) { $('note').textContent = text; clearTimeout(noteTimer); noteTimer = setTimeout(clearNote, 1800); }
$('dest').onclick = () => {
  const { webcamId: id, title, location: l } = current.cam, had = dests.some(d => d.id === id);
  dests = had ? dests.filter(d => d.id !== id) : [{ id, name: title, lat: l.latitude, lng: l.longitude }, ...dests];
  store.set('destinations', dests); drawDest();
  showNote(had ? 'Removed from my destinations' : 'Added to my destinations');
};
$('save').onclick = () => {
  const id = current.cam.webcamId;
  saved = saved.includes(id) ? saved.filter(x => x !== id) : [id, ...saved];
  store.set('saved', saved); drawSave();
  showNote(saved.includes(id) ? 'Saved' : 'Removed from saved');
};
// Swipe sideways for the next or previous webcam. Not on the picture or mini map, from the screen edges (Safari's own back gesture) or while zoomed in.
// The text follows the finger; at the first or last webcam it only gives a little and springs back.
let touch = null;
const info = document.querySelector('.info'), calm = matchMedia('(prefers-reduced-motion: reduce)');
function slide(x, smooth) {
  info.style.transition = smooth && !calm.matches ? 'transform .28s cubic-bezier(.2,.8,.3,1)' : 'none';
  info.style.transform = x && !calm.matches ? `translateX(${x}px)` : '';
}
$('detail').addEventListener('touchstart', e => {
  const t = e.touches[0];
  touch = e.touches.length === 1 && !e.target.closest('.viewer') && t.clientX > 24 && t.clientX < innerWidth - 24 && !(window.visualViewport?.scale > 1.05) ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
}, { passive: true });
$('detail').addEventListener('touchmove', e => {
  if (!touch) return;
  const x = e.touches[0].clientX - touch.x, y = e.touches[0].clientY - touch.y;
  if (!touch.side && (Math.abs(x) < 10 || Math.abs(x) < 2 * Math.abs(y))) return;
  touch.side = true;
  slide($(x < 0 ? 'next' : 'prev').disabled ? Math.sign(x) * 60 * (1 - Math.exp(-Math.abs(x) / 150)) : x);
}, { passive: true });
$('detail').addEventListener('touchcancel', () => { touch = null; slide(0, true); });
$('detail').addEventListener('touchend', e => {
  if (!touch) return;
  const t = e.changedTouches[0], x = t.clientX - touch.x, y = t.clientY - touch.y, quick = e.timeStamp - touch.at < 800;
  touch = null;
  const b = $(x < 0 ? 'next' : 'prev');
  if (quick && Math.abs(x) >= 60 && Math.abs(x) >= 2 * Math.abs(y) && !b.disabled) {
    b.click();
    slide(-Math.sign(x) * 120);       // the next webcam's text comes in from the other side
    info.offsetWidth;
  }
  slide(0, true);
});
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
// Shares the webcam's public Windy page, which opens for anyone without a key.
$('share').onclick = async () => {
  const url = $('windy').href;
  try {
    if (navigator.share) return await navigator.share({ title: current.cam.title, url });
  } catch (e) { if (e.name === 'AbortError' || e.name === 'InvalidStateError') return; }   // closed, or already open
  try { await navigator.clipboard.writeText(url); showNote('Link copied'); } catch { showNote('Could not share the link'); }
};
$('toggleMap').onclick = () => { mapOn = !mapOn; store.set('map', mapOn); drawMap(); };
$('close').onclick = () => history.back();
$('detail').addEventListener('cancel', e => { e.preventDefault(); history.back(); });
addEventListener('popstate', () => {
  $('panel').close();
  if (!$('detail').open) return;
  $('detail').close(); $('stage').replaceChildren(); current = null;
  if (jump || savedView) { jump = false; restart(); } else check();
});
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('panel').open || $('picker').open) return;
  if (e.key === '?') return openPanel();
  if (!current) return;
  // The player is on another site, so it cannot be controlled directly, only loaded with autoplay on.
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat && current.kind !== 'live') play(current.kind, true); }
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
  if (e.key.toLowerCase() === 'q' && !e.repeat) history.back();
  if (e.key.toLowerCase() === 's' && !e.repeat) $('save').click();
  if (e.key.toLowerCase() === 'd' && !e.repeat) $('dest').click();
  if (e.key.toLowerCase() === 'l' && !e.repeat) $('toggleMap').click();
  if (e.key.toLowerCase() === 'm' && !e.repeat) $('apple').click();
});
// Keeps Space from also pressing whichever button has the focus.
addEventListener('keyup', e => { if (e.key === ' ' && current && !$('panel').open) e.preventDefault(); });
function openPanel() { $('key').value = key; $('panel').showModal(); }
document.querySelectorAll('.openPanel').forEach(b => b.onclick = openPanel);
$('closePanel').onclick = () => $('panel').close();
$('keyForm').onsubmit = e => {
  e.preventDefault();
  key = $('key').value.trim(); store.set('key', key);
  $('panel').close(); restart();
};
// Tapping the player or map moves the keyboard into that frame, where shortcuts are lost. Take it back.
addEventListener('blur', () => setTimeout(() => {
  if (current && document.activeElement?.tagName === 'IFRAME') { document.activeElement.blur(); window.focus(); }
}, 300));
// On phones the toolbar shrinks to one row while scrolling. The page keeps the full toolbar's space, so nothing jumps.
const head = document.querySelector('header');
let spare = 0;
function shrink() {
  const on = spare > 0 && scrollY >= spare;
  if (on === head.classList.contains('compact')) return;
  head.classList.toggle('compact', on);
  head.style.top = on ? '0' : -spare + 'px';
  document.querySelector('main').style.paddingTop = on ? spare + 'px' : '';
}
function measureHead() {
  const left = head.scrollLeft;
  document.querySelector('main').style.paddingTop = '';
  head.classList.remove('compact'); const full = head.offsetHeight;
  head.classList.add('compact'); spare = full - head.offsetHeight;
  head.classList.remove('compact'); head.style.top = -spare + 'px';
  shrink(); head.scrollLeft = left;
}
new MutationObserver(measureHead).observe($('region'), { attributes: true, attributeFilter: ['hidden'] });
addEventListener('resize', measureHead);
addEventListener('scroll', shrink, { passive: true });
measureHead();
addEventListener('scroll', check, { passive: true });
addEventListener('resize', check);

$('shuffle').onclick = () => { savedView = ''; nearest = false; restart(); };
$('showSaved').onclick = () => { savedView = savedView === 'saved' ? '' : 'saved'; restart(); };
$('showDest').onclick = () => { savedView = savedView === 'dest' ? '' : 'dest'; restart(); };
let two = store.get('two', false);          // phones in portrait: two images per row instead of one
const drawTwo = () => { document.body.classList.toggle('two', two); $('twoUp').setAttribute('aria-pressed', two); };
$('twoUp').onclick = () => { two = !two; store.set('two', two); drawTwo(); check(); };
drawTwo();
$('category').value = store.get('category', '');
$('category').onchange = () => { store.set('category', $('category').value); savedView = ''; restart(); };
$('where').onchange = () => { const v = $('where').value; setWhere(v.startsWith('n:') ? { country: v.slice(2) } : { continent: v }); restart(); };
$('region').onchange = () => { setWhere({ country: where.country, region: $('region').value }); restart(); };
const times = document.querySelectorAll('[data-time]');
const drawTime = () => times.forEach(b => b.setAttribute('aria-pressed', b.dataset.time === time));
times.forEach(b => b.onclick = () => { time = b.dataset.time; store.set('time', time); drawTime(); document.querySelectorAll('.card').forEach(c => c.redraw()); });
drawTime();

drawWhere();
restart();
