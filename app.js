'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const SCENIC = ['mountain','beach','coast','lake','river','forest','landscape'];
const CONTINENTS = ['AF','AS','EU','NA','OC','SA'];
const DULL = ['traffic','indoor'];  // road and indoor cameras are left out
const MAX_OFFSET = 1000;      // free tier limit
const INCLUDE = 'categories,images,location,player,urls';

let key = store.get('key', ''), time = store.get('time', 'daylight');
let saved = store.get('saved', []);           // webcam ids, newest first
let cams = [], seen = new Set(), run = 0, busy = false, done = false, savedView = false, current = null;
const totals = new Map();
let where = store.get('where', { continent: '', country: '', region: '' });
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
// A country or region is small enough to go through completely, in random page order.
async function local() {
  const cat = $('category').value;
  const get = offset => api('/webcams', {
    limit: 24, offset, include: INCLUDE,
    ...(where.region ? { regions: where.region } : { countries: where.country }),
    ...(cat ? { categories: cat } : { categories: [...SCENIC, 'village', 'port'].join(), categoryOperation: 'or' })
  });
  if (!pages) {
    const mine = run, first = await get(0);
    if (mine !== run) return [];
    pages = [];
    for (let o = 24; o < first.total && o <= MAX_OFFSET; o += 24) pages.push(o);
    mix(pages);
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
      const parts = [];
      for (let i = 0; i < saved.length; i += 50) parts.push(api('/webcams', { webcamIds: saved.slice(i, i + 50).join(), limit: 50, include: INCLUDE }));
      batch = (await Promise.all(parts)).flatMap(r => r.webcams).sort((a, b) => saved.indexOf(a.webcamId) - saved.indexOf(b.webcamId));
      if (mine !== run) return;
      done = true;
      const lost = saved.length - batch.length;
      say(!saved.length ? 'Nothing saved yet. Open a webcam and choose Save.' : lost ? `${lost} saved webcam(s) could not be loaded.` : '');
    } else if (where.country) {
      batch = mix(await local());
      if (mine !== run) return;
    } else {
      const got = await Promise.allSettled([sample(), sample(), sample()]);
      if (mine !== run) return;
      const ok = got.filter(r => r.status === 'fulfilled');
      if (!ok.length) throw got[0].reason;
      batch = mix(ok.flatMap(r => r.value));
    }
    const add = batch.filter(c => c.status !== 'inactive' && (savedView || !c.categories?.some(x => DULL.includes(x.id))) && c.images && c.location && !seen.has(c.webcamId) && seen.add(c.webcamId));
    cams.push(...add); $('grid').append(...add.map(c => card(c, cams)));
    if (!savedView) {
      empty = add.length ? 0 : empty + 1;
      done = where.country ? !pages.length : empty >= 4;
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
  $('showSaved').setAttribute('aria-pressed', savedView);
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
  $('where').value = where.country ? 'n:' + where.country : where.continent;
  const list = where.country && geo ? geo.regions.filter(x => x.code.startsWith(where.country + '.') || x.code === where.region) : [];
  $('region').replaceChildren(new Option('All regions', ''), ...list.map(x => new Option(x.name, x.code)));
  $('region').value = where.region;
  $('region').hidden = !list.length;
}
function setWhere(w) { where = { continent: '', country: '', region: '', ...w }; store.set('where', where); savedView = false; drawWhere(); }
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
  hideStill();
  if (!url) return $('stage').replaceChildren();
  const f = document.createElement('iframe');
  f.src = start ? url + (url.includes('?') ? '&' : '?') + 'autoplay=1' : url; f.allowFullscreen = true; f.allow = 'fullscreen; autoplay'; f.title = 'Webcam history: ' + kind;
  $('stage').replaceChildren(f);      // a new frame each time keeps browser Back clean
  for (const b of $('ranges').children) b.setAttribute('aria-pressed', b.dataset.kind === kind);
}
// Height of the sun above the horizon in degrees, accurate to well under a degree.
function sunHeight(lat, lng, ms = Date.now()) {
  const r = Math.PI / 180, d = ms / 864e5 - 10957.5, g = (357.529 + 0.98560028 * d) * r;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = 23.439 * r;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const hour = (280.46062 + 360.98564737 * d + lng) * r - ra;
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(hour)) / r;
}
// Windy's player always opens on the newest image. If daylight is chosen but it is dark there now,
// show the daylight picture first and then play the month, whose images are taken around midday.
function start(c) {
  const month = time === 'daylight' && windyUrl(c.player?.month) && sunHeight(c.location.latitude, c.location.longitude) < 5;
  play(month ? 'month' : 'day', month);
  const url = month && windyUrl(c.images.daylight?.preview), frame = $('stage').firstChild;
  if (!url || !frame) return;
  const img = new Image(); img.alt = ''; img.src = url;
  $('still').replaceChildren(img); $('still').hidden = false;
  const reveal = () => { if ($('stage').firstChild === frame) hideStill(); };
  frame.addEventListener('load', () => setTimeout(reveal, 2500));   // its first daylight image comes after 1.5 s
  setTimeout(reveal, 10000);
}
function hideStill() { $('still').hidden = true; $('still').replaceChildren(); }
let mapOn = store.get('map', false);
function drawMap() {
  $('toggleMap').setAttribute('aria-pressed', mapOn);
  $('map').hidden = !mapOn;
  $('map').replaceChildren();
  if (!mapOn) return;
  const { latitude: lat, longitude: lng } = current.cam.location;
  const dy = 1.5, dx = dy * 1.4 / Math.max(0.2, Math.cos(lat * Math.PI / 180));   // roughly 330 km high
  const f = document.createElement('iframe');
  f.title = 'Map of the webcam location';
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups');
  f.src = 'https://www.openstreetmap.org/export/embed.html?' + new URLSearchParams({
    bbox: [lng - dx, Math.max(-85, lat - dy), lng + dx, Math.min(85, lat + dy)].map(n => n.toFixed(4)).join(), layer: 'mapnik', marker: `${lat},${lng}`
  });
  $('map').append(f);
}
async function open(c, list) {
  current = { cam: c, list };
  const { latitude: lat, longitude: lng } = c.location, d = $('detail');
  $('dTitle').textContent = c.title;
  $('dPlace').textContent = `${place(c)} (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  $('apple').href = 'https://maps.apple.com/?' + new URLSearchParams({ ll: `${lat},${lng}`, q: c.title, z: 12 });
  $('windy').href = windyUrl(c.urls?.detail) || 'https://www.windy.com/webcams/' + encodeURIComponent(c.webcamId);
  $('ranges').replaceChildren(...[['live','Live'],['day','Day'],['month','Month'],['year','Year'],['lifetime','All time']]
    .filter(([k]) => windyUrl(c.player?.[k])).map(([k, label]) => { const b = document.createElement('button'); b.textContent = label; b.dataset.kind = k; b.onclick = () => play(k); return b; }));
  start(c);
  drawMap();
  const i = list.indexOf(c);
  $('prev').disabled = i < 1; $('next').disabled = i >= list.length - 1;
  const l = c.location;
  for (const [id, name, code, w] of [['goRegion', l.region, l.region_code, { country: l.country_code, region: l.region_code }], ['goCountry', l.country, l.country_code, { country: l.country_code }]]) {
    $(id).hidden = !name || !code || !l.country_code; $(id).textContent = 'Explore ' + name;
    $(id).onclick = () => { setWhere(w); jump = true; history.back(); };
  }
  drawSave();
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
function drawSave() { $('save').textContent = saved.includes(current.cam.webcamId) ? 'Remove from saved' : 'Save'; }

$('save').onclick = () => {
  const id = current.cam.webcamId;
  saved = saved.includes(id) ? saved.filter(x => x !== id) : [id, ...saved];
  store.set('saved', saved); drawSave();
};
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('toggleMap').onclick = () => { mapOn = !mapOn; store.set('map', mapOn); drawMap(); };
$('close').onclick = () => history.back();
$('detail').addEventListener('cancel', e => { e.preventDefault(); history.back(); });
addEventListener('popstate', () => {
  $('panel').close();
  if (!$('detail').open) return;
  $('detail').close(); $('stage').replaceChildren(); $('map').replaceChildren(); hideStill(); current = null;
  if (jump || savedView) { jump = false; restart(); } else check();
});
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('panel').open) return;
  if (e.key === '?') return openPanel();
  if (!current) return;
  // The player is on another site, so it cannot be controlled directly, only loaded with autoplay on.
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat && current.kind !== 'live') play(current.kind, true); }
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
  if (e.key.toLowerCase() === 'q' && !e.repeat) history.back();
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
addEventListener('scroll', check, { passive: true });
addEventListener('resize', check);

$('shuffle').onclick = () => { savedView = false; restart(); };
$('showSaved').onclick = () => { savedView = !savedView; restart(); };
$('category').value = store.get('category', '');
$('category').onchange = () => { store.set('category', $('category').value); savedView = false; restart(); };
$('where').onchange = () => { const v = $('where').value; setWhere(v.startsWith('n:') ? { country: v.slice(2) } : { continent: v }); restart(); };
$('region').onchange = () => { setWhere({ country: where.country, region: $('region').value }); restart(); };
const times = document.querySelectorAll('[data-time]');
const drawTime = () => times.forEach(b => b.setAttribute('aria-pressed', b.dataset.time === time));
times.forEach(b => b.onclick = () => { time = b.dataset.time; store.set('time', time); drawTime(); document.querySelectorAll('.card').forEach(c => c.redraw()); });
drawTime();

drawWhere();
restart();
