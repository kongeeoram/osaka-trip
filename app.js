{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const J = s => new Date(s + ':00+09:00');
const WD = ['일','월','화','수','목','금','토'];
const kst = d => new Date(d.getTime() + 9 * 3600e3);
const fmt = d => { const k = kst(d); return `${k.getUTCMonth()+1}/${k.getUTCDate()}(${WD[k.getUTCDay()]}) ${String(k.getUTCHours()).padStart(2,'0')}:${String(k.getUTCMinutes()).padStart(2,'0')}`; };
const ymd = d => { const k = kst(d); return `${k.getUTCFullYear()}-${String(k.getUTCMonth()+1).padStart(2,'0')}-${String(k.getUTCDate()).padStart(2,'0')}`; };
const MON = { on: false, orig: null };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const gmap = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const gloc = it => it.q ? gmap(it.q) : it.at ? gmap(it.at[0] + ',' + it.at[1]) : gmap(it.p);
const walkTo = (from, to, q) => `https://www.google.com/maps/dir/?api=1&origin=${from[0]},${from[1]}&destination=${q ? encodeURIComponent(q) : to[0] + ',' + to[1]}&travelmode=walking`;
let toastT;
const toast = msg => { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 4000); };

let D, map, layers = {}, meMarker, sel = 'all', me = null;
const done = load('ot.done', {});
const fired = load('ot.fired', {});

function notify(title, body) {
  toast(title + (body ? ' · ' + body : ''));
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, tag: title }); } catch {}
}

/* ---------- 지금 알림 ---------- */
function events() {
  const ev = [];
  D.todos.filter(t => t.by !== 'claude').forEach(t => ev.push({ kind: 'todo', id: t.id, due: J(t.due), r: t.r.map(J), t: t.t, n: t.n }));
  D.alerts.forEach((a, i) => ev.push({ kind: 'alert', id: 'a' + i, due: J(a.at), r: [J(a.at)], t: a.t }));
  return ev.sort((a, b) => a.due - b.due);
}
function renderNow() {
  const now = new Date(), out = [];
  const ev = events();
  for (const e of ev) {
    if (e.kind === 'todo' && done[e.id]) continue;
    if (e.kind === 'todo' && e.due < now) out.push(['late', '지난 할 일', e]);
    else if (e.r.some(r => r <= now) && e.due >= now && e.kind === 'todo') out.push(['soon', '지금 할 일', e]);
    else if (e.kind === 'alert' && e.due <= now && now - e.due < 3600e3) out.push(['soon', '지금', e]);
  }
  const next = ev.filter(e => e.due > now && !(e.kind === 'todo' && done[e.id]) && !out.some(o => o[2] === e)).slice(0, 3);
  next.forEach(e => out.push(['next', '다음', e]));
  const cur = curItem(now);
  if (cur) out.unshift(['soon', '지금 일정', { t: cur.p, n: cur.m, due: J(cur.d + 'T' + cur.t) }]);
  $('nowList').innerHTML = out.length ? out.map(([c, tag, e]) => `<div class="alert ${c === 'late' ? 'late' : c === 'soon' ? 'soon' : ''}"><span class="tag">${tag}</span><div><p>${esc(e.t)}</p><p class="when">${fmt(e.due)}${e.kind === 'todo' ? ' 까지' : ''}${e.n ? ' · ' + esc(e.n) : ''}</p></div></div>`).join('') : '<p>남은 알림이 없어요. 즐거운 여행 되세요!</p>';
  const left = Math.ceil((J('2026-12-22T00:00') - now) / 864e5);
  $('dday').textContent = left > 0 ? `출발까지 D-${left}!` : now < J('2026-12-27T00:00') ? `여행 ${Math.floor((now - J('2026-12-22T00:00')) / 864e5) + 1}일째` : '여행 끝! 다녀오셨어요';
}
function curItem(now) {
  const day = D.days.find(d => d.d === ymd(now));
  if (!day) return null;
  let c = null;
  for (const it of day.items) if (J(day.d + 'T' + it.t) <= now) c = { ...it, d: day.d };
  return c;
}
function tick() {
  const now = new Date();
  for (const e of events()) {
    if (e.kind === 'todo' && done[e.id]) continue;
    e.r.forEach((r, i) => {
      const k = e.id + ':' + i;
      if (r <= now && now - r < 6 * 3600e3 && !fired[k]) { fired[k] = 1; notify(e.t, e.kind === 'todo' ? fmt(e.due) + '까지' : ''); }
    });
  }
  save('ot.fired', fired);
  renderNow();
  markRows();
}

/* ---------- 지도·일정 (MapLibre + OpenFreeMap, 한국어 지명) ---------- */
const ll = a => [a[1], a[0]];
let styleReady = false;
let candOn = load('ot.cand', false);
function setCand(on, user) {
  candOn = on; save('ot.cand', on);
  const b = $('candT'); b.setAttribute('aria-pressed', on); $('candTxt').textContent = `카페·디저트 후보 57곳 ${on ? '지도에서 숨기기' : '지도에 보기'}`;
  if (!styleReady) return;
  ['cand', 'candL'].forEach(id => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
  if (on && user) {
    const all = allPlaces().filter(p => p.cand), bb = map.getBounds();
    const inView = all.filter(p => bb.contains(ll(p.at))).length;
    if (inView) toast(`지금 지도 안에 후보 ${inView}곳 (분홍 점, 누르면 이름)`);
    else {
      const c = map.getCenter(), near = all.map(p => ({ p, d: dist([c.lat, c.lng], p.at) })).sort((a, b) => a.d - b.d).slice(0, 5);
      if (near.length) { const b2 = new maplibregl.LngLatBounds([c.lng, c.lat], [c.lng, c.lat]); near.forEach(x => b2.extend(ll(x.p.at))); map.fitBounds(b2, { padding: 50, maxZoom: 15, duration: 400 }); }
      toast('지금 화면엔 후보가 없어서 가까운 후보가 보이게 지도를 넓혔어요');
    }
  }
}
const popup = html => new maplibregl.Popup({ offset: 30, maxWidth: '260px' }).setHTML(html);
function pinEl(html, label) {
  const el = document.createElement('div');
  el.className = 'pin';
  el.innerHTML = html + (label ? `<span class="lbl">${esc(label)}</span>` : '');
  return el;
}

/* ---------- 일본 지명 로마자 → 한글 (일본어 표기법 기준) ---------- */
const KO_W = { station: '역', river: '강', street: '', avenue: '', dori: '도리', bridge: '다리', park: '공원', shrine: '신사', temple: '절', castle: '성', 'department store': '백화점', line: '선', loop: '순환선', expressway: '고속도로', port: '항', tower: '타워', island: '섬', bay: '만', hospital: '병원', 'elementary school': '초등학교', 'junior high school': '중학교', 'high school': '고등학교', school: '학교', university: '대학', museum: '박물관', market: '시장', 'shopping street': '상점가', arcade: '상점가', airport: '공항', mount: '산', mountain: '산', pond: '연못', garden: '정원', gardens: '정원', hotel: '호텔', building: '빌딩', hall: '홀', center: '센터', square: '광장', canal: '운하', city: '시', ward: '구', town: '정', village: '촌', prefecture: '현', exit: '출구', north: '북', south: '남', east: '동', west: '서', 'national highway route': '국도', route: '', tunnel: '터널', mall: '몰', zoo: '동물원', aquarium: '수족관', stadium: '경기장', library: '도서관', office: '사무소', 'post office': '우체국', police: '경찰', 'police box': '파출소', 'city hall': '시청', 'ward office': '구청', jr: 'JR', the: '', 'south gate': '남문', 'north gate': '북문', 'east gate': '동문', 'west gate': '서문', 'central gate': '중앙문', gate: '게이트', central: '중앙', front: '앞', plaza: '플라자', terminal: '터미널', 'bus stop': '정류장', bus: '버스', 'port tower': '포트타워', 'ferris wheel': '관람차', shopping: '쇼핑', 'sky building': '스카이빌딩', 'umeda sky building': '우메다 스카이빌딩', 'osaka castle': '오사카성', 'tsutenkaku': '쓰텐카쿠', 'dotonbori': '도톤보리', 'kuromon': '구로몬' };
const KO_ON = { '': 11, k: 0, g: 0, s: 9, z: 12, t: 3, d: 3, n: 2, h: 18, b: 7, p: 17, m: 6, r: 5, w: 11, f: 18, j: 12, v: 7 };
const KO_V = { a: 0, i: 20, u: 13, e: 5, o: 8 }, KO_YV = { a: 2, i: 20, u: 17, e: 5, o: 12 };
const hs = (c, v, f = 0) => String.fromCharCode(0xAC00 + (c * 21 + v) * 28 + f);
function roma2ko(w) {
  w = w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‐-]/g, "'");
  const out = []; let i = 0;
  const V = c => !!c && 'aiueo'.includes(c);
  while (i < w.length) {
    const first = !out.length, c = w[i];
    if (c === "'") { i++; continue; }
    if ((c === 'n' && !V(w[i + 1] || '') && w[i + 1] !== 'y') || (c === 'm' && 'bpm'.includes(w[i + 1] || '-'))) {
      if (!out.length) return null; out[out.length - 1] += 4; i++; continue; // ㄴ 받침
    }
    if (c === w[i + 1] && !V(c) && c !== 'n' || (c === 't' && w.slice(i + 1, i + 3) === 'ch')) {
      if (!out.length) return null; out[out.length - 1] += 19; i++; continue; // ㅅ 받침(촉음)
    }
    let on, y = false, sp = null;
    const m = w.slice(i).match(/^(sh|ch|ts|[kgszdtnhbpmrwfjyv]?)(y?)([aiueo])/);
    if (!m) return null;
    let [all, cs, yy, v] = m; i += all.length;
    if (cs === 'y') { on = 11; y = true; } else if (cs === 'sh') { on = 9; y = true; } else if (cs === 'ch') { on = first ? 12 : 14; y = true; }
    else if (cs === 'ts') { on = 10; if (v === 'u') sp = 18; } else if (cs === 'j') { on = 12; y = true; }
    else { on = KO_ON[cs]; if (on === undefined) return null; y = !!yy; if (!first && cs === 'k') on = 15; if (!first && cs === 't') on = 16; }
    if (cs === 'j' || cs === 'ch') y = false; else if (cs === 'sh') y = v !== 'e' && v !== 'i';
    let vv = sp ?? (y ? KO_YV[v] : KO_V[v]);
    if ((cs === 's' || cs === 'z') && v === 'u') vv = 18;
    if (cs === 'w') vv = v === 'a' ? 9 : KO_V[v];
    if (cs === 'f' && v !== 'u') vv = { a: 9, i: 16, e: 15, o: 14 }[v];
    out.push((on * 21 + vv) * 28);
  }
  return out.map(n => String.fromCharCode(0xAC00 + n)).join('');
}
function latin2ko(s) {
  if (!s) return null;
  let t = ' ' + s.replace(/[()（）,]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase() + ' ';
  t = t.replace(/ national highway route (\d+) /g, ' 국도 $1호선 ').replace(/ (\d+)[ -]?ch[oō]me /g, ' $1초메 ').replace(/ ch[oō]me /g, ' 초메 ');
  const ks = Object.keys(KO_W).sort((a, b) => b.length - a.length);
  for (const k of ks) t = t.split(' ' + k + ' ').join(' \u0001' + KO_W[k] + ' ');
  const words = t.trim().split(' ').filter(Boolean), res = [];
  for (const wd of words) {
    if (wd[0] === '\u0001') { const v = wd.slice(1); if (v) res.push(v); continue; }
    if (/^[\d가-힣]+$/.test(wd)) { res.push(wd); continue; }
    const m = wd.match(/^([a-zāīūēō'‐-]+)(\d*)$/); if (!m) return null;
    const k = roma2ko(m[1]); if (!k) return null; res.push(k + m[2]);
  }
  const r = res.join(' ').replace(/ (역|강|선|다리|공원|신사|절|성|시|구|정|현|산|출구|상점가|시장)(?= |$)/g, '$1');
  return /[가-힣]/.test(r) ? r : null;
}
const koDict = new Map(Object.entries(load('ot.ko3', {})));
let koTimer = null, koSize = -1;
function koExpr() {
  const m = ['match', ['get', 'name']];
  koDict.forEach((v, k) => m.push(k, v));
  return koDict.size ? ['coalesce', ['get', 'name:ko'], m.concat([['get', 'name']])] : ['coalesce', ['get', 'name:ko'], ['get', 'name']];
}
function koApply() {
  if (koDict.size === koSize) return; koSize = koDict.size;
  const ex = koExpr();
  for (const l of map.getStyle().layers) { const tf = l.layout && l.layout['text-field']; if (tf && JSON.stringify(tf).includes('name')) map.setLayoutProperty(l.id, 'text-field', ex); }
}
const koTried = new Set(koDict.keys());
const KO_POI = /^(railway|bus|attraction|place_of_worship|museum|park|castle|zoo|aquarium|stadium|ferry_terminal|harbor)$/;
function koScan() {
  let add = 0;
  for (const sl of ['place', 'transportation_name', 'poi', 'water_name', 'waterway', 'aerodrome_label', 'mountain_peak', 'park']) {
    let fs = []; try { fs = map.querySourceFeatures('openmaptiles', { sourceLayer: sl }); } catch (e) { }
    for (const f of fs) {
      const p = f.properties; if (!p.name || p['name:ko'] || koTried.has(p.name)) continue;
      koTried.add(p.name);
      if (sl === 'poi' && !KO_POI.test(p.class || '')) continue;
      if (/[가-힣]/.test(p.name)) continue;
      const k = latin2ko(p['name:latin']) || latin2ko(p['name:en']);
      if (k) { koDict.set(p.name, k); add++; }
    }
  }
  if (add) {
    if (koDict.size > 5000) [...koDict.keys()].slice(0, koDict.size - 5000).forEach(k => koDict.delete(k));
    koApply(); try { save('ot.ko3', Object.fromEntries(koDict)); } catch (e) { }
  }
}
function circlePoly(c, r) {
  const pts = [];
  for (let i = 0; i <= 64; i++) { const t = i / 64 * 2 * Math.PI; pts.push([c[1] + r / (111320 * Math.cos(c[0] * Math.PI / 180)) * Math.cos(t), c[0] + r / 110540 * Math.sin(t)]); }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
}
function buildMap() {
  if (!window.maplibregl) { $('map').innerHTML = '<p style="padding:16px">지도를 불러오지 못했어요. 인터넷 연결을 확인하세요.</p>'; return; }
  map = new maplibregl.Map({ container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty', center: [135.45, 34.75], zoom: 8, attributionControl: { compact: true }, localIdeographFontFamily: '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif' }); window.tripMap = map;
  map.on('dragstart', () => { follow = false; });
  map.on('zoom', () => map.getContainer().classList.toggle('zin', map.getZoom() >= 16.3));
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
  map.on('zoom', () => $('map').classList.toggle('zin', map.getZoom() >= 13.5));
  map.on('error', e => { if (/tile|style|source/i.test(String(e?.error?.message || ''))) $('mapNote').hidden = false; });
  new maplibregl.Marker({ element: pinEl('<span class="pinb hotel"><span>숙</span></span>'), anchor: 'bottom' }).setLngLat(ll([34.70326, 135.50544]))
    .setPopup(popup(`<b>숙소</b><br>Apartment Hotel 11 Higashi Umeda<br><a href="${gmap('Apartment Hotel 11 Higashi Umeda')}" target="_blank" rel="noopener">구글 지도에서 열기</a>`)).addTo(map);
  D.days.forEach(d => {
    const mk = []; let n = 0; const pts = []; const seen = new Set();
    d.items.forEach(it => {
      if (!it.at) return;
      const k = it.at.join();
      if (seen.has(k)) return; seen.add(k);
      n++; pts.push(it.at);
      mk.push(new maplibregl.Marker({ element: pinEl(`<span class="pinb" style="background:${d.color}"><span>${n}</span></span>`, it.p), anchor: 'bottom' }).setLngLat(ll(it.at))
        .setPopup(popup(`<b>${esc(d.label)} ${esc(it.t)}</b><br>${esc(it.p)}<br><a href="${gloc(it)}" target="_blank" rel="noopener">구글 지도에서 열기</a>`)));
    });
    const med = i => [...pts.map(p => p[i])].sort((a, b) => a - b)[pts.length >> 1];
    const c = [med(0), med(1)];
    const fit = pts.filter(p => dist(c, p) < 12000);
    layers[d.d] = { mk, pts, fit: fit.length >= 2 ? fit : pts, color: d.color };
  });
  map.on('style.load', () => {
    koSize = -1; koApply();
    map.on('idle', () => { clearTimeout(koTimer); koTimer = setTimeout(koScan, 150); });
    Object.entries(layers).forEach(([k, l]) => {
      const day = D.days.find(x => x.d === k), segs = day.route && day.route.length ? day.route : [{ m: 'walk', c: l.pts.map(ll) }];
      const fc = m => ({ type: 'FeatureCollection', features: segs.filter(x => x.m === m).map(x => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: x.c } })) });
      const tfc = { type: 'FeatureCollection', features: segs.filter(x => x.m !== 'walk').map(x => ({ type: 'Feature', properties: { m: x.m === 'bus' ? 'bus' : 'rail' }, geometry: { type: 'LineString', coordinates: x.c } })) };
      map.addSource('t' + k, { type: 'geojson', data: tfc });
      map.addLayer({ id: 't' + k, type: 'line', source: 't' + k, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 'm'], 'bus', '#b07d00', '#2b2f36'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 15, 8] } });
      map.addLayer({ id: 'tw' + k, type: 'line', source: 't' + k, layout: { 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'm'], 'bus', '#ffd43b', '#ffffff'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.6, 15, 3.5], 'line-dasharray': [3, 3] } });
      map.addSource('s' + k, { type: 'geojson', data: { type: 'FeatureCollection', features: (day.streets || []).map(x => ({ type: 'Feature', properties: { n: x.n }, geometry: { type: 'LineString', coordinates: x.c } })) } });
      map.addLayer({ id: 'sc' + k, type: 'line', source: 's' + k, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 14] } });
      map.addLayer({ id: 's' + k, type: 'line', source: 's' + k, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#9c36b5', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 17, 9] } });
      map.addLayer({ id: 'sl' + k, type: 'symbol', source: 's' + k, minzoom: 14, layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'symbol-spacing': 260 }, paint: { 'text-color': '#862e9c', 'text-halo-color': '#fff', 'text-halo-width': 2 } });
      map.addSource('r' + k, { type: 'geojson', data: fc('walk') });
      map.addLayer({ id: 'r' + k, type: 'line', source: 'r' + k, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': l.color, 'line-width': 5, 'line-opacity': .8 } });
    });
    map.addSource('food', { type: 'geojson', data: foodGeo() });
    map.addLayer({ id: 'foodC', type: 'circle', source: 'food', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 6, 15, 11, 18, 14], 'circle-color': ['match', ['get', 'k'], '식당', '#e8590c', '#f06595'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'foodL', type: 'symbol', source: 'food', minzoom: 13.5, layout: { 'text-field': ['get', 's'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-variable-anchor': ['top', 'bottom', 'right', 'left'], 'text-radial-offset': 1.1, 'text-justify': 'auto', 'text-max-width': 8, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': ['match', ['get', 'k'], '식당', '#c2410c', '#c2255c'], 'text-halo-color': '#fff', 'text-halo-width': 1.8 } });
    map.on('click', 'foodC', e => { const p = e.features[0].properties, at = JSON.parse(p.at); popup(`<b>${esc(p.n)}</b><br><small>${esc(p.k === '식당' ? '식당 후보' : '카페·간식 후보')}${p.to === '1' ? ' · 테이크아웃만' : ''}${p.rsv === '1' ? ' · 예약 필요' : ''}</small>${p.menu ? '<br>' + esc(p.menu) : ''}${p.h ? '<br><small>' + esc(p.h) + '</small>' : ''}${p.mm ? '<br><small>' + esc(p.mm) + '</small>' : ''}<br><a href="${me ? walkTo(me, at, p.q) : gmap(p.q || p.n)}" target="_blank" rel="noopener">${me ? '여기서 걸어가는 길' : '구글 지도에서 열기'}</a>`).setLngLat(e.lngLat).addTo(map); });
    map.on('mouseenter', 'foodC', () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', 'foodC', () => map.getCanvas().style.cursor = '');
    map.addSource('cand', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'cand', type: 'circle', source: 'cand', layout: { visibility: candOn ? 'visible' : 'none' }, paint: { 'circle-radius': 8, 'circle-color': '#f06595', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'candL', type: 'symbol', source: 'cand', minzoom: 13.5, layout: { visibility: candOn ? 'visible' : 'none', 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9 }, paint: { 'text-color': '#c2255c', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
    map.on('click', 'cand', e => { const p = e.features[0].properties; popup(`<b>${esc(p.n)}</b><br>${esc(p.k)} 후보${p.m ? '<br>' + esc(p.m) : ''}<br><a href="${gmap(p.n)}" target="_blank" rel="noopener">구글 지도에서 열기</a>`).setLngLat(e.lngLat).addTo(map); });
    map.on('mouseenter', 'cand', () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', 'cand', () => map.getCanvas().style.cursor = '');
    map.addSource('me500', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'me500', type: 'fill', source: 'me500', paint: { 'fill-color': '#1971c2', 'fill-opacity': .08, 'fill-outline-color': '#1971c2' } });
    styleReady = true; setCand(candOn);
    drawPlaces(); showDay(sel); drawMe();
  });
}
function foodGeo(k) {
  if (!D) return { type: 'FeatureCollection', features: [] };
  return { type: 'FeatureCollection', features: D.days.filter(d => !k || k === 'all' || k === d.d).flatMap(d => (d.food || []).filter(f => f.at).map(f => ({ type: 'Feature', properties: { n: f.n, s: f.n.replace(/ \(.*$/, '').replace(/ [^ ]*[一-龯ぁ-んァ-ヶ][^ ]*/g, '').slice(0, 14), k: f.k === '식당' ? '식당' : '카페', menu: f.menu || '', h: f.h || '', mm: f.mm || '', q: f.q || f.n, at: JSON.stringify(f.at), to: f.to ? '1' : '', rsv: f.rsv ? '1' : '', day: d.d }, geometry: { type: 'Point', coordinates: ll(f.at) } }))) };
}
function drawPlaces() {
  if (!styleReady) return;
  map.getSource('cand').setData({ type: 'FeatureCollection', features: allPlaces().filter(p => p.cand).map(p => ({ type: 'Feature', properties: { n: p.n, k: p.k, m: p.m || '' }, geometry: { type: 'Point', coordinates: ll(p.at) } })) });
}
function showDay(k) {
  if (!map) return;
  Object.entries(layers).forEach(([d, l]) => {
    const on = k === 'all' || k === d;
    l.mk.forEach(m => on ? m.addTo(map) : m.remove());
    if (styleReady) ['r', 't', 'tw', 'sc', 's', 'sl'].forEach(x => map.setLayoutProperty(x + d, 'visibility', on ? 'visible' : 'none'));
  });
  if (styleReady && map.getSource('food')) map.getSource('food').setData(foodGeo(k));
  const pts = k === 'all' ? Object.values(layers).flatMap(l => l.pts) : layers[k].fit;
  map.resize();
  if (pts.length) { const b = new maplibregl.LngLatBounds(ll(pts[0]), ll(pts[0])); pts.forEach(p => b.extend(ll(p))); map.fitBounds(b, { padding: 50, maxZoom: 15.5, duration: 0 }); }
}
function drawMe() {
  if (!map || !me) return;
  if (!meMarker) { const el = document.createElement('div'); el.className = 'me'; el.innerHTML = '<i></i>'; meMarker = new maplibregl.Marker({ element: el }).setLngLat(ll(me)).setPopup(popup('내 위치')).addTo(map); }
  else meMarker.setLngLat(ll(me));
  if (styleReady) map.getSource('me500').setData(circlePoly(me, 500));
}
function select(k) {
  sel = k;
  try { renderPanel(k); } catch (e) { console.error(e); }
  document.querySelectorAll('#chips button').forEach(b => b.setAttribute('aria-selected', b.dataset.k === k));
  showDay(k);
  const days = k === 'all' ? D.days : D.days.filter(d => d.d === k);
  $('dayList').innerHTML = days.map(d => {
    let n = 0; const seen = new Set();
    return `<div class="day"><h3 style="color:${d.color}">${esc(d.label)} · ${esc(d.title)}</h3><p class="sub">${esc(d.sub)} <span class="small">(세부 초안)</span>${MON.on ? `<br><span class="fare">이날 교통비 4명 ${yen(dayFare(d))} · 1인 ${yen(dayFare(d) / 4)}</span>` : ''}</p><ol class="tl">${d.items.map(it => {
      if (it.mv) { const m = it.mv; return `<li class="mv ${m.by}${m.alt ? ' alt' : ''}" data-at="${d.d}T${it.t}"><span class="t">${esc(it.tl || it.t)}</span><div>${m.was ? `<div class="was">원래 계획: <s>${esc(m.was)}</s></div>` : ''}<div class="line">${m.real ? '<span class="realb">실제로 간 길</span>' : ''}<span class="by">${({ train: '전철', subway: '지하철', bus: '버스', tram: '노면전차', walk: '도보', taxi: '택시', car: '자동차' })[m.by] || ''}</span>${esc(m.line)}</div><div class="ft">${esc(m.from)} → ${esc(m.to)}</div><div class="m">${esc(m.min)}${m.fare ? ` · 1인 ${yen(m.fare)} × 4명 = <b>${yen(m.fare * 4)}</b>` : ''}${m.note ? ' · ' + esc(m.note) : ''}${m.src ? ` · <a href="${esc(m.src)}" target="_blank" rel="noopener">공식 요금</a>` : ''}${m.tt ? ` · <a href="${esc(m.tt)}" target="_blank" rel="noopener">공식 시간표</a>` : ''}</div>${m.tlist ? `<div class="ttbox"><b>🕒 ${esc(m.tlist[0])}</b><ul>${m.tlist.slice(1).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}${m.steps ? `<ol class="wsteps">${m.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}${m.links ? `<div class="m">${m.links.map(x => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.t || x.n)}</a>`).join(' · ')}</div>` : ''}${m.zoom ? `<button type="button" class="zoomBtn" data-zoom="${esc(JSON.stringify(m.zoom))}" data-day="${d.d}">🗺 지도에서 이 길 크게 보기</button>` : ''}</div></li>`; }
      let num = '';
      if (it.at && !seen.has(it.at.join())) { seen.add(it.at.join()); n++; num = `<span class="num" style="background:${d.color};display:inline-grid;width:20px;height:20px;font-size:11px;border-width:1px;margin-right:6px;vertical-align:-3px">${n}</span>`; }
      return `<li class="${it.star ? 'star' : ''}" data-at="${d.d}T${it.t}"><span class="t">${esc(it.tl || it.t)}</span><div><div class="p">${num}${it.at || it.q ? `<a href="${gloc(it)}" target="_blank" rel="noopener">${esc(it.p)}</a>` : esc(it.p)}${it.chk ? ' <span class="chkb">위치 확인 필요</span>' : ''}${it.tf === 1 ? ' <span class="tfY">텍스프리</span>' : it.tf === 0 ? ' <span class="tfN">면세 미확인 · 매장에 물어보기</span>' : ''}</div>${it.m || it.src ? `<div class="m">${esc(it.m || '')}${it.src ? ` · <a href="${esc(it.src)}" target="_blank" rel="noopener">공식 안내</a>` : ''}</div>` : ''}${it.img ? `<div class="schImg">${it.img.map(m => `<a href="${esc(m.src)}" target="_blank" rel="noopener"><img src="${esc(m.src)}" alt="${esc(m.cap)}" loading="lazy"></a><small>${esc(m.cap)}</small>`).join('')}</div>` : ''}${it.eat ? `<div class="eatBtns">${it.eat.map(k => `<button type="button" data-eat="${k}" data-day="${d.d}">${FOODK[k]} ${FOODN[k]} 후보 ${foodOf(d, k).length}</button>`).join('')}</div>` : ''}</div></li>`;
    }).join('')}</ol></div>`;
  }).join('');
  markRows();
  save('ot.sel', k);
}
const FOODK = { 식당: '🍜', 카페: '☕' }, FOODN = { 식당: '식당', 카페: '카페·간식' };
let foodTab = '식당';
function foodOf(d, k) {
  const w = WD[kst(J(d.d + 'T12:00')).getUTCDay()];
  const own = (d.food || []).filter(f => f.k === k).map(f => ({ ...f, off: closed(f.h || '', w) }));
  const pts = (d.route || []).filter(x => x.m === 'walk').flatMap(x => x.c.map(c => [c[1], c[0]])).concat(d.items.filter(i => i.at).map(i => i.at));
  const mine = pts.length ? D.places.filter(p => p.f === k).map(p => ({ ...p, dd: Math.min(...pts.map(q => dist(q, p.at))) }))
    .filter(p => p.dd < 800 && !closed(p.m || '', w)).sort((a, b) => a.dd - b.dd)
    .map(p => ({ area: '동선 근처 (내 지도 후보, 메모 기준)', k, n: p.n, menu: p.menu || '', h: `동선에서 약 ${Math.round(p.dd / 50) * 50}m · ${p.m || ''}`, q: p.n, to: p.to })) : [];
  return own.concat(mine);
}
let foodOpen = false;
document.addEventListener('toggle', e => { if (e.target.id === 'food') foodOpen = e.target.open; }, true);
function foodHtml(d) {
  const w = WD[kst(J(d.d + 'T12:00')).getUTCDay()];
  const list = foodOf(d, foodTab), groups = {};
  list.forEach(f => (groups[f.area] = groups[f.area] || []).push(f));
  return `<details class="food fold" id="food"${foodOpen ? ' open' : ''}><summary><h3>🍜 먹을 곳 후보 <b class="fcnt">${foodOf(d, '식당').length + foodOf(d, '카페').length}곳</b> <small>누르면 펼쳐져요</small></h3></summary><div class="foodIn">
    <div class="ftabs" role="tablist">${['식당', '카페'].map(k => `<button type="button" role="tab" data-ft="${k}" aria-selected="${k === foodTab}">${FOODK[k]} ${FOODN[k]} <b>${foodOf(d, k).length}</b></button>`).join('')}</div>
    ${d.foodNote ? `<p class="small">${esc(d.foodNote)}</p>` : ''}
    ${list.length ? Object.entries(groups).map(([a, fs]) => `<p class="at">${esc(a)}</p><ul class="flist">${fs.map(f => `<li class="${f.off ? 'off' : ''}"><div class="fn"><a href="${gmap(f.q || f.n)}" target="_blank" rel="noopener">${esc(f.n)}</a>${f.top ? `<span class="top1">${f.top === 1 ? '1순위' : esc(f.top)}</span>` : ''}${f.rsv ? `<span class="rsv">예약 필요</span>` : ''}${f.to ? `<span class="tob">테이크아웃만</span>` : ''}${f.off ? `<span class="offb">${w}요일 휴무</span>` : ''}${f.chk ? '<span class="chkb">위치 확인 필요</span>' : ''}</div>${f.menu ? `<div class="mn">${esc(f.menu)}</div>` : ''}${(f.ph || []).length ? `<div class="fph">${f.ph.map(p => `<figure><img src="${esc(p.src)}" alt="${esc(p.cap)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"><figcaption>${esc(p.cap)}</figcaption></figure>`).join('')}</div>` : ''}<div class="fbtn"><a class="gbtn" href="${gmap(f.q || f.n)}" target="_blank" rel="noopener">📍 구글 지도에서 보기</a>${f.mu ? `<a class="gbtn" href="${esc(f.mu)}" target="_blank" rel="noopener">📷 사진 더 보기</a>` : ''}</div>${f.rsv ? `<div class="rsvn">예약: ${esc(f.rsv)}</div>` : ''}<div class="hr">${esc(f.h || '')}${f.src ? ` · <a href="${esc(f.src)}" target="_blank" rel="noopener">공식</a>` : ''}</div></li>`).join('')}</ul>`).join('') : '<p class="small">이날 이 종류 후보는 아직 없어요</p>'}
  </div></details>`;
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-ft],[data-eat]'); if (!t) return;
  foodTab = t.dataset.ft || t.dataset.eat; foodOpen = true;
  if (t.dataset.day && t.dataset.day !== sel) select(t.dataset.day); else renderPanel(sel);
  if (t.dataset.eat) $('food')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
function markRows() {
  const now = new Date(), rows = [...document.querySelectorAll('.tl li[data-at]')];
  rows.forEach(r => r.classList.remove('cur', 'past'));
  let cur = null;
  rows.forEach(r => { if (J(r.dataset.at) <= now) { r.classList.add('past'); cur = r; } });
  if (cur && ymd(now) === cur.dataset.at.slice(0, 10)) { cur.classList.remove('past'); cur.classList.add('cur'); }
}

/* ---------- 날씨 (일본 기상청) ---------- */
const AMD = { '270000': '62078', '280000': '63518', '260000': '61286' }, WX = {}, OFFICE = { '2026-12-22': ['280000', '고베'], '2026-12-23': ['260000', '교토'] };
const officeOf = d => OFFICE[d] || ['270000', '오사카'];
const jmaUrl = o => `https://www.jma.go.jp/bosai/forecast/#area_type=offices&area_code=${o}`;
function wxText(c) {
  c = +c; const M = ['', '맑음', '흐림', '비', '눈'], m = Math.floor(c / 100), r = c % 100;
  let t = M[m] || '';
  const other = { 1: [1, '흐림'], 2: [2, '맑음'] }[m];
  if (m <= 2) {
    const o = other[1];
    if (r === 1) t += ` 가끔 ${o}`; else if (r === 2 || r === 3) t += ' 가끔 비'; else if (r === 4) t += ' 가끔 눈';
    else if (r === 10 || r === 11) t += ` 후 ${o}`; else if (r >= 12 && r <= 14) t += ' 후 비'; else if (r >= 15 && r <= 17) t += ' 후 눈'; else if (r) t += ' (변덕)';
  } else if (m === 3) {
    if (r === 1) t += ' 가끔 맑음'; else if (r === 2) t += ' 가끔 그침'; else if (r === 3 || r === 9) t += ' 또는 눈'; else if (r >= 11 && r <= 12) t += ' 후 맑음'; else if (r >= 13 && r <= 14) t += ' 후 흐림'; else if (r >= 15) t += ' 후 눈';
  } else if (m === 4 && r) t += ' (비 섞임 가능)';
  return t;
}
function wxIcon(c) {
  const m = Math.floor(+c / 100), r = +c % 100;
  const sun = '<circle cx="16" cy="14" r="7" fill="#ffc83d"/><g stroke="#ffc83d" stroke-width="2.4" stroke-linecap="round"><path d="M16 2v3M16 23v3M4 14h3M25 14h3M7.5 5.5l2 2M22.5 20.5l2 2M24.5 5.5l-2 2M9.5 20.5l-2 2"/></g>';
  const cloud = (x, y, f) => `<path transform="translate(${x} ${y})" d="M6 18h17a5 5 0 0 0 0-10 7 7 0 0 0-13-1A5.5 5.5 0 0 0 6 18z" fill="${f}"/>`;
  const rain = '<g stroke="#3b82f6" stroke-width="2.4" stroke-linecap="round"><path d="M11 27l-2 4M17 27l-2 4M23 27l-2 4"/></g>';
  const snow = '<g fill="#8ec5ff"><circle cx="10" cy="29" r="2"/><circle cx="17" cy="31" r="2"/><circle cx="24" cy="29" r="2"/></g>';
  let g = m === 1 ? sun + (r ? cloud(6, 8, '#e6ecf7') : '') : m === 2 ? (r === 1 || r === 10 || r === 11 ? '<g transform="translate(-4 -4) scale(.8)">' + sun + '</g>' : '') + cloud(2, 4, '#c9d3e6') : cloud(2, 2, '#9fb0cc');
  if (m === 3 || (m <= 2 && [2, 3, 12, 13, 14].includes(r))) g += rain;
  if (m === 4 || [4, 15, 16, 17].includes(r) || (m === 3 && [3, 9, 15, 16, 17].includes(r))) g += snow;
  return `<svg class="wxi" viewBox="0 0 34 34" aria-hidden="true">${g}</svg>`;
}
async function loadWx() {
  const offices = ['270000', '280000', '260000'];
  await Promise.all(offices.map(async o => {
    try {
      const j = await (await fetch(`https://www.jma.go.jp/bosai/forecast/data/forecast/${o}.json`)).json();
      const out = {}, day = s => s.slice(0, 10);
      const wk = j[1]?.timeSeries;
      if (wk) wk[0].timeDefines.forEach((t, i) => {
        const a = wk[0].areas[0], b = wk[1].areas[0];
        out[day(t)] = { code: a.weatherCodes[i], pop: a.pops[i], min: b.tempsMin[i], max: b.tempsMax[i] };
      });
      const st = j[0].timeSeries;
      st[0].timeDefines.forEach((t, i) => { const o2 = out[day(t)] ||= {}; o2.code = st[0].areas[0].weatherCodes[i]; o2.jp = st[0].areas[0].weathers?.[i]; });
      st[1].timeDefines.forEach((t, i) => { const v = st[1].areas[0].pops[i]; if (v === '') return; const o2 = out[day(t)] ||= {}; o2.pops = [...(o2.pops || []), +v]; });
      Object.values(out).forEach(x => { if (x.pops) x.pop = String(Math.max(...x.pops)); });
      const tp = st[2]?.areas?.[0], today = ymd(new Date()), mm = {};
      if (tp) st[2].timeDefines.forEach((t, i) => { const v = tp.temps[i]; if (v === '' || v === undefined) return; const k = day(t), m = mm[k] ||= {}; if (t.slice(11, 13) === '09') m.max = v; else m.min = v; });
      Object.entries(mm).forEach(([k, m]) => { const o2 = out[k] ||= {}; if (m.max !== undefined) o2.max = m.max; if (m.min !== undefined && !(k === today && m.min === m.max)) o2.min = m.min; });
      if (out[today] && (out[today].min === '' || out[today].min === undefined) && AMD[o]) {
        try {
          const h = +kst(new Date()).toISOString().slice(11, 13), dd = today.replace(/-/g, ''); let lo;
          for (let b = 0; b <= h; b += 3) { const p = await (await fetch(`https://www.jma.go.jp/bosai/amedas/data/point/${AMD[o]}/${dd}_${String(b).padStart(2, '0')}.json`)).json(); Object.values(p).forEach(v => { const x = v.temp?.[0]; if (typeof x === 'number' && (lo === undefined || x < lo)) lo = x; }); }
          if (lo !== undefined) { out[today].min = String(lo); out[today].minObs = 1; }
        } catch (e) { console.error(e); }
      }
      WX[o] = { at: j[0].reportDatetime, d: out };
    } catch (e) { console.error(e); }
  }));
  renderOv(); renderPanel(sel);
}
function wxCell(d, big) {
  const [o, city] = officeOf(d), w = WX[o]?.d[d];
  if (!WX[o]) return '<span class="small">날씨 불러오는 중…</span>';
  if (!w || !w.code) return `<span class="small">${city} 예보는 일주일 전부터 나와요</span>`;
  const has = x => x !== '' && x !== undefined && x !== null;
  const t = has(w.min) || has(w.max) ? `최저 ${has(w.min) ? esc(w.min) + '°' + (w.minObs ? '(관측)' : '') : '–'} · 최고 ${has(w.max) ? esc(w.max) + '°' : '–'}` : '';
  return `<span class="wx${big ? ' big' : ''}">${wxIcon(w.code)}<span><b>${esc(city)} ${esc(wxText(w.code))}</b><small>${t}${w.pop !== '' && w.pop !== undefined ? ` · 비 올 확률 ${esc(w.pop)}%` : ''}</small></span></span>`;
}

/* ---------- 한눈에 보기 ---------- */
function renderOv() {
  const by = { train: '전철', subway: '지하철', bus: '버스', tram: '노면전차' };
  $('ovBody').innerHTML = D.days.map(d => {
    const stars = d.items.filter(i => i.star).map(i => esc(i.p.replace(/ \(.*\)/, ''))).join(', ');
    const mv = [...new Set(d.items.filter(i => i.mv && !i.mv.alt && i.mv.by !== 'walk').map(i => i.mv.line.replace(/ \(.*\)/, '').replace(/^방법 [①②③] /, '').replace(/ (신쾌속|쾌속)$/, '')))].map(esc).join(', ');
    return `<tr data-k="${d.d}" style="--c:${d.color}"><td><b>${esc(d.label)}</b></td><td><b class="where">${esc(d.title)}</b></td><td>${stars}</td><td>${mv}</td><td>${wxCell(d.d)}</td><td class="num2">${MON.on ? `${yen(dayFare(d))}<br><small>1인 ${yen(dayFare(d) / 4)}</small>` : '🔒'}</td></tr>`;
  }).join('');
  const tf = D.days.reduce((a, d) => a + dayFare(d), 0), left = D.todos.filter(t => t.by !== 'claude' && !done[t.id]).length;
  $('ovFoot').textContent = `숙소 4박 히가시우메다 · 가는 편 KE729 12/22 07:20 · 오는 편 KE2122 12/26 20:20 · ${MON.on ? `교통비 합계 ${yen(tf)} · ` : ''}남은 할 일 ${left}개 · 줄을 누르면 그날 탭이 열려요`;
}
$('ovBody').addEventListener('click', e => { const tr = e.target.closest('tr[data-k]'); if (tr && D) { select(tr.dataset.k); $('plan').scrollIntoView(); } });

/* ---------- 날짜 탭 패널 ---------- */
function renderPanel(k) {
  const el = $('dayPanel');
  if (k === 'all') { el.innerHTML = '<p class="small">날짜를 누르면 그날 미리 준비할 것, 챙길 것, 장소별로 살 것이 나와요. 여행 중에는 그날 탭이 자동으로 열려요.</p>'; return; }
  const di = D.days.findIndex(d => d.d === k), d = D.days[di];
  const end = J(d.d + 'T23:59'), start = di ? J(D.days[di - 1].d + 'T23:59') : new Date(0);
  const prep = D.todos.filter(t => t.by !== 'claude' && J(t.due) > start && J(t.due) <= end).sort((a, b) => J(a.due) - J(b.due));
  const cb = (id, label, extra = '') => `<li><label class="${done[id] ? 'done' : ''}"><input type="checkbox" data-id="${id}" ${done[id] ? 'checked' : ''}><span>${label}${extra}</span></label></li>`;
  const w = WD[kst(J(d.d + 'T12:00')).getUTCDay()];
  const pts = layers[d.d] ? layers[d.d].fit : d.items.filter(i => i.at).map(i => i.at);
  const [wo] = officeOf(d.d);
  el.innerHTML = `<div class="wxbar" style="--c:${d.color}">${wxCell(d.d, 1)}<a class="small" href="${jmaUrl(wo)}" target="_blank" rel="noopener">일본 기상청 예보${WX[wo] ? ' · ' + fmt(new Date(WX[wo].at)) + ' 발표' : ''}</a></div><div class="panel" style="--c:${d.color}">
    <section><h3>미리 준비할 것</h3>${prep.length ? `<ul class="ticks">${prep.map(t => cb(t.id, esc(t.t), `<small>${fmt(J(t.due))}까지</small>`)).join('')}</ul>` : '<p class="small">없어요</p>'}</section>
    <section><h3>이날 챙길 것</h3><ul class="ticks">${(d.bring || []).map((x, i) => cb(`b${di}-${i}`, esc(x))).join('')}</ul></section>
    <section><h3>장소별로 살 것</h3>${(d.buy || []).map((g, j) => `<p class="at">${esc(g.at)}</p><ul class="ticks">${g.i.map((x, i) => cb(`y${di}-${j}-${i}`, itemHtml(x))).join('')}</ul>`).join('')}</section>
    ${foodHtml(d)}
  </div>`;
}

/* ---------- 내 근처 ---------- */
function allPlaces() {
  if (!D) return [];
  const list = [], seen = new Set();
  const add = (n, k, at, cand, m, q) => { const key = n + at.join(); if (seen.has(key)) return; seen.add(key); list.push({ n, k, at, cand, m: m || '', q }); };
  D.days.forEach(d => d.items.forEach(it => it.at && add(it.p, d.label + ' 일정', it.at, false, '', it.q)));
  D.days.forEach(d => (d.food || []).forEach(f => f.at && add(f.n, d.label + ' 먹을 곳 후보', f.at, true, [f.menu, f.h].filter(Boolean).join(' · '), f.q)));
  D.places.forEach(p => add(p.n, p.k, p.at, true, p.m));
  load('ot.kml', []).forEach(p => add(p.n, p.k || '마이맵', p.at, true, p.m));
  const pc = $('placeCount'); if (pc) pc.textContent = list.length;
  return list;
}
function dist(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function dir(a, b) {
  const y = b[0] - a[0], x = (b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180);
  const deg = (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
  return ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(deg / 45) % 8] + '쪽';
}
const inside = load('ot.inside', {});
function closed(m, w) {
  w = w || WD[kst(new Date()).getUTCDay()];
  return (m.match(/([월화수목금토일](?:·[월화수목금토일])*)\s*(?:요일\s*)?휴무/g) || []).some(x => x.includes(w));
}
function renderNear() {
  if (!me) return;
  const list = allPlaces().map(p => ({ ...p, d: dist(me, p.at) })).filter(p => p.d <= 500).sort((a, b) => a.d - b.d);
  $('nearList').innerHTML = list.length ? list.map(p => `<div class="place"><div><b>${esc(p.n)}</b><span class="d">${esc(p.k)} · ${dir(me, p.at)}으로 ${Math.round(p.d)}m · 걸어서 약 ${Math.max(1, Math.ceil(p.d / 80))}분</span>${closed(p.m) ? '<span class="d" style="color:var(--acc)">오늘 휴무일일 수 있어요</span>' : ''}${p.m ? `<span class="d">${esc(p.m)}</span>` : ''}</div><a class="btn" href="${walkTo(me, p.at, p.q)}" target="_blank" rel="noopener">걸어가는 길</a></div>`).join('') : '<p>500m 안에 등록한 장소가 없어요.</p>';
  const today = ymd(new Date());
  list.forEach(p => {
    const k = today + p.n;
    if (!inside[k]) { inside[k] = 1; notify('근처에 ' + p.n, `${dir(me, p.at)}으로 ${Math.round(p.d)}m, 걸어서 약 ${Math.max(1, Math.ceil(p.d / 80))}분`); }
  });
  save('ot.inside', inside);
}
let geoW = null, follow = false;
function startGeo(fromMap) {
  if (!('geolocation' in navigator)) { $('geoState').textContent = '이 브라우저는 위치를 지원하지 않아요.'; toast('이 브라우저는 위치를 지원하지 않아요.'); return; }
  if (fromMap === true) follow = true;
  if (geoW !== null) { if (me && map && follow) map.easeTo({ center: ll(me), zoom: Math.max(map.getZoom(), 17.3) }); return; }
  $('geoState').textContent = '위치 찾는 중…';
  if (fromMap === true) toast('내 위치 찾는 중… 위치 허용을 눌러 주세요');
  let first = true;
  geoW = navigator.geolocation.watchPosition(pos => {
    me = [pos.coords.latitude, pos.coords.longitude];
    try { localStorage.setItem('ot.geo', '1'); } catch (e) {}
    $('geoState').textContent = `등록 장소 ${allPlaces().length}곳 · 위치 켜짐 (정확도 약 ${Math.round(pos.coords.accuracy)}m)`;
    $('meBtn').classList.add('on');
    drawMe();
    if (map && follow) map.easeTo(first ? { center: ll(me), zoom: Math.max(map.getZoom(), 17.3) } : { center: ll(me) });
    first = false;
    renderNear();
  }, err => {
    const m = err.code === 1 ? '위치 권한이 꺼져 있어요. 주소창 왼쪽 자물쇠(또는 ⋮ → 설정 → 사이트 설정 → 위치)에서 이 사이트 위치를 허용하고, 휴대폰 위치(GPS)도 켜 주세요.' : '위치를 찾지 못했어요. 휴대폰 위치(GPS)가 켜져 있는지 봐 주세요.';
    $('geoState').textContent = m; toast(m);
    if (err.code === 1) { navigator.geolocation.clearWatch(geoW); geoW = null; try { localStorage.removeItem('ot.geo'); } catch (e) {} }
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  $('geoBtn').textContent = '위치 켜짐';
}
function importKml(file) {
  if (/\.kmz$/i.test(file.name)) { toast('KMZ는 못 읽어요. 내보낼 때 「KML로 내보내기」에 체크해 주세요.'); return; }
  const fr = new FileReader();
  fr.onload = () => {
    const doc = new DOMParser().parseFromString(fr.result, 'text/xml');
    const out = [];
    doc.querySelectorAll('Placemark').forEach(pm => {
      const name = pm.querySelector('name')?.textContent.trim();
      const c = pm.querySelector('Point coordinates')?.textContent.trim().split(',');
      const folder = pm.closest('Folder')?.querySelector('name')?.textContent.trim();
      if (name && c && c.length >= 2 && isFinite(+c[0]) && isFinite(+c[1])) out.push({ n: name, k: folder || '마이맵', at: [+c[1], +c[0]] });
    });
    if (!out.length) { toast('장소를 찾지 못했어요. 마이맵에서 KML로 내보낸 파일인지 확인해 주세요.'); return; }
    save('ot.kml', out);
    drawPlaces(); renderNear();
    toast(`마이맵 장소 ${out.length}곳을 넣었어요.`);
  };
  fr.readAsText(file);
}

/* ---------- 교통비·쓴 돈 ---------- */
const yen = n => '¥' + Math.round(n).toLocaleString('ko-KR');
const legs = d => d.items.filter(i => i.mv && i.mv.fare && !i.mv.alt);
const dayFare = d => legs(d).reduce((a, i) => a + i.mv.fare, 0) * 4;
function renderCost() {
  if (!MON.on) { $('costH').textContent = '교통비 🔒'; $('costBars').innerHTML = ''; return; }
  const tot = D.days.reduce((a, d) => a + dayFare(d), 0), max = Math.max(...D.days.map(dayFare));
  $('costH').textContent = `교통비 4명 ${yen(tot)} · 1인 ${yen(tot / 4)}`;
  $('costBars').innerHTML = D.days.map(d => `<div class="bar"><span>${esc(d.label.slice(0, 5))}</span><div class="b" style="width:${dayFare(d) / max * 100}%;background:${d.color}"></div><span class="v">${yen(dayFare(d))}<small>1인 ${yen(dayFare(d) / 4)}</small></span><span class="x">${legs(d).map(i => esc(i.mv.line.replace(/ \(.*\)/, '')) + ' ' + yen(i.mv.fare)).join(' · ')}</span></div>`).join('');
}
function spendSummary(sp, both, won) {
  const R = 29796 / 3600, cat = k => sp.filter(x => x.c === k), sY = r => r.reduce((a, x) => a + (+x.amt || 0), 0), sW = r => r.reduce((a, x) => a + (+x.won || 0), 0);
  const krw = (y, w) => Math.round((y * R + w) / 10000);
  const all = [sY(sp), sW(sp)], shop = cat('shop'), rest = sp.filter(x => x.c !== 'shop'), ry = sY(rest), rw = sW(rest);
  const L = [['air', '항공권'], ['stay', '숙박비'], ['bus', '국내 교통비 (심야버스·주차료)'], ['food', '먹은 것 (식당·간식·편의점·슈퍼)'], ['fare', '일본 교통비 (ICOCA 충전·공항 리무진)'], ['ticket', '입장료'], ['etc', '코인로커·숙박세']];
  return `<div class="spSum"><h3>여행 전체 비용 정리</h3><p>전체 <b>${both(...all)}</b> · 약 ${krw(...all).toLocaleString()}만 원</p><p>쇼핑 ${both(sY(shop), sW(shop))} · 약 ${krw(sY(shop), sW(shop)).toLocaleString()}만 원 <small>(아이들 쇼핑 지원금 포함)</small></p><p>쇼핑을 뺀 여행 비용 <b>${both(ry, rw)}</b> · 약 ${krw(ry, rw).toLocaleString()}만 원 (1인 약 ${Math.round(krw(ry, rw) / 4).toLocaleString()}만 원)</p><ul class="plain">${L.map(([k, n]) => { const r = cat(k); return r.length ? `<li><span>${n}</span><b>${both(sY(r), sW(r))}</b></li>` : ''; }).join('')}</ul><p class="small">원화 환산은 12/26 카드 청구 환율(3,600엔 = 29,796원)로 계산한 어림값이에요. 면세 환급 전 금액이에요.</p></div>`;
}
function renderSpend() {
  $('monLock').hidden = MON.on; $('monLockBtn').hidden = !MON.on;
  if (!MON.on) { $('spendH').textContent = '쓴 돈 🔒'; $('spendList').innerHTML = ''; return; }
  const sp = D.spend || [], tf = D.days.reduce((a, d) => a + dayFare(d), 0);
  const tot = sp.reduce((a, x) => a + (+x.amt || 0), 0), totW = sp.reduce((a, x) => a + (+x.won || 0), 0);
  const won = n => n.toLocaleString('ko-KR') + '원';
  const both = (y, w) => [y || !w ? yen(y) : '', w ? won(w) : ''].filter(Boolean).join(' + ');
  $('spendH').textContent = sp.length ? `쓴 돈 ${both(tot, totW)}` : '쓴 돈';
  $('spendList').innerHTML = `<div class="spendGrid">${D.days.map(d => {
    const rows = sp.filter(x => x.d === d.d), sum = rows.reduce((a, x) => a + (+x.amt || 0), 0), sumW = rows.reduce((a, x) => a + (+x.won || 0), 0);
    return `<details class="spDay"><summary><span class="spL" style="color:${d.color}">${esc(d.label)} ${esc(d.title)}</span><span class="spT">${rows.length ? both(sum, sumW) : '아직 없음'}</span><span class="spA" aria-hidden="true">▾</span></summary><div class="spIn">${rows.length ? `<ul class="plain">${rows.map(x => `<li><span>${esc(x.what)}</span><b>${x.won ? won(+x.won) : yen(+x.amt || 0)}${x.krw ? `<small class="krw">카드 ${won(+x.krw)}</small>` : ''}</b></li>`).join('')}</ul>` : '<p class="small">아직 기록이 없어요</p>'}${rows.some(x => x.krw) ? `<p class="small">카드로 청구된 원화 ${won(rows.reduce((a, x) => a + (+x.krw || 0), 0))} (위 엔화에 포함, 따로 더하지 않음)</p>` : ''}<p class="small">교통비 예상 4명 ${yen(dayFare(d))} · 1인 ${yen(dayFare(d) / 4)}</p></div></details>`;
  }).join('')}${(() => { const rows = sp.filter(x => x.d === 'pre'); return rows.length ? `<details class="spDay"><summary><span class="spL">여행 전후에 낸 돈 (전체 비용)</span><span class="spT">${both(rows.reduce((a, x) => a + (+x.amt || 0), 0), rows.reduce((a, x) => a + (+x.won || 0), 0))}</span><span class="spA" aria-hidden="true">▾</span></summary><div class="spIn"><ul class="plain">${rows.map(x => `<li><span>${esc(x.what)}</span><b>${x.won ? won(+x.won) : yen(+x.amt || 0)}</b></li>`).join('')}</ul></div></details>` : ''; })()}</div><p class="total">지금까지 쓴 돈 <b>${both(tot, totW)}</b> · 엔화는 교통비 예상 포함 <b>${yen(tot + tf)}</b> (원화는 따로)</p>${spendSummary(sp, both, won)}`;
}

/* ---------- 할 일·준비물·체크 ---------- */
function renderTodos() {
  const now = new Date();
  const list = [...D.todos].sort((a, b) => J(a.due) - J(b.due));
  const mine = list.filter(t => t.by !== 'claude'), cl = list.filter(t => t.by === 'claude');
  const res = t => t.res ? `<div class="res"><b>알아본 결과</b> ${esc(t.res)}${t.ru ? ` <a href="${esc(t.ru)}" target="_blank" rel="noopener">원문</a>` : ''}</div>` : '';
  $('todoList').innerHTML = mine.map(t => {
    const late = !done[t.id] && J(t.due) < now;
    return `<li class="${done[t.id] ? 'done' : ''}"><input type="checkbox" id="c-${t.id}" data-id="${t.id}" ${done[t.id] ? 'checked' : ''} aria-label="${esc(t.t)}"><div><span class="due ${late ? 'late' : ''}">${fmt(J(t.due))}까지${late ? ' · 지남' : ''}</span><label class="tt" for="c-${t.id}" style="display:block">${esc(t.t)}</label>${t.n ? `<p class="n">${esc(t.n)}</p>` : ''}${res(t)}${t.u ? `<p class="n"><a href="${esc(t.u)}" target="_blank" rel="noopener">공식 페이지</a></p>` : ''}${t.copy ? `<button class="copy ghost" type="button" data-copy="${esc(t.n)}">영어 문장 복사</button>` : ''}</div></li>`;
  }).join('') + (cl.length ? `<li class="clh"><h3>Claude가 알아본 것 <small>체크할 필요 없어요</small></h3></li>` + cl.map(t => `<li class="cl ${t.st === 'done' ? 'ok' : 'wait'}"><span class="clb">${t.st === 'done' ? '확인 완료' : '확인 예정'} · Claude</span><div><span class="tt" style="display:block">${esc(t.t)}</span>${t.st !== 'done' ? `<span class="due">${fmt(J(t.due))}까지 다시 확인</span>` : ''}${res(t)}${t.u ? `<p class="n"><a href="${esc(t.u)}" target="_blank" rel="noopener">공식 페이지</a></p>` : ''}</div></li>`).join('') : '');
  const left = mine.filter(t => !done[t.id]).length;
  $('todoCount').textContent = `직접 할 일 ${mine.length}개 중 ${left}개 남음 · 체크하면 알림도 꺼져요`;
}
function itemHtml(x) {
  if (typeof x === 'string') return esc(x);
  return esc(x.t) + (x.img ? `<span class="pics">${x.img.map(m => `<a href="${esc(m.u)}" target="_blank" rel="noopener"><img src="${esc(m.src)}" alt="${esc(m.cap)}" loading="lazy"><small>${esc(m.cap)}<br>공식 제품 페이지</small></a>`).join('')}</span>` : '');
}
function tickList(el, items, prefix) {
  el.innerHTML = items.map((x, i) => { const id = prefix + i; return `<li><label class="${done[id] ? 'done' : ''}"><input type="checkbox" id="c-${id}" data-id="${id}" ${done[id] ? 'checked' : ''}><span>${itemHtml(x)}</span></label></li>`; }).join('');
}
function renderPack() {
  $('packList').innerHTML = D.pack.map((g, gi) => `<section><h3>${esc(g.g)}</h3><ul class="ticks" id="pk${gi}"></ul></section>`).join('');
  D.pack.forEach((g, gi) => tickList($('pk' + gi), g.i, `p${gi}-`));
  tickList($('shopList'), D.shop, 's');
}

function init(data) {
  D = data;
  $('upd').textContent = D.updated;
  $('chips').innerHTML = `<button type="button" role="tab" data-k="all">전체</button>` + D.days.map(d => `<button type="button" role="tab" data-k="${d.d}" style="--c:${d.color}">${esc(d.label)} ${esc(d.title)}</button>`).join('');
  $('checkList').innerHTML = D.checks.map(c => `<li>${esc(c.t)}${c.s ? `<p class="s">${esc(c.s)}</p>` : ''}${c.u ? `<p class="s"><a href="${esc(c.u)}" target="_blank" rel="noopener">공식 페이지</a></p>` : ''}</li>`).join('');
  $('cafeList').innerHTML = D.cafes.map(c => `<li>${esc(c)}</li>`).join('');
  try { renderCost(); renderSpend(); renderOv(); } catch (e) { console.error(e); }
  setTimeout(monAuto, 0);
  loadWx();
  setInterval(loadWx, 3 * 3600e3);
  $('srcList').innerHTML = D.sources.map(s => `<li><a href="${esc(s[1])}" target="_blank" rel="noopener">${esc(s[0])}</a></li>`).join('');
  const safe = f => { try { f(); } catch (e) { console.error(e); } };
  safe(renderTodos); safe(renderPack); safe(buildMap); safe(allPlaces);
  const today = ymd(new Date());
  const trip = D.days.some(d => d.d === today);
  if (trip) { const p = $('plan'); p.parentNode.insertBefore(p, $('ov')); }
  select(trip ? today : load('ot.sel', D.days[0].d));
  tick();
  setInterval(tick, 30000);
  if ('Notification' in window && Notification.permission === 'granted') $('notifBtn').textContent = '이 기기 알림 켜짐';
}

/* ---------- 이벤트 ---------- */
$('chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) select(b.dataset.k); });
const goDay = e => { const li = e.target.closest('.route li'); if (li && D) { select(li.dataset.k); $('plan').scrollIntoView(); } };
document.querySelector('.route').addEventListener('click', goDay);
document.querySelector('.route').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goDay(e); } });
document.addEventListener('change', e => {
  const c = e.target;
  if (c.type === 'checkbox' && c.dataset.id) {
    done[c.dataset.id] = c.checked; save('ot.done', done);
    c.closest('li').classList.toggle('done', c.checked);
    c.closest('label')?.classList.toggle('done', c.checked);
    if (c.dataset.id.startsWith('t')) { renderTodos(); renderNow(); renderPanel(sel); renderOv(); }
  }
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('복사했어요'); } catch { toast('복사가 안 돼요. 길게 눌러 복사해 주세요.'); }
});
$('notifBtn').addEventListener('click', async () => {
  if (!('Notification' in window)) { toast('이 브라우저는 페이지 알림을 지원하지 않아요. 캘린더 파일을 써 주세요.'); return; }
  const p = await Notification.requestPermission();
  if (p === 'granted') { $('notifBtn').textContent = '이 기기 알림 켜짐'; notify('알림이 켜졌어요', '페이지를 열어 둔 동안 할 일 시간에 알려 드려요'); }
  else toast('알림이 허용되지 않았어요. 브라우저 설정에서 허용할 수 있어요.');
});
$('geoBtn').addEventListener('click', () => startGeo(false));
$('candT').addEventListener('click', () => setCand(!candOn, true));
$('meBtn').addEventListener('click', () => startGeo(true));
try {
  if (localStorage.getItem('ot.geo') === '1') startGeo(false);
  else if (navigator.permissions) navigator.permissions.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') startGeo(false); }).catch(() => {});
} catch (e) {}
$('kmlFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) importKml(f); e.target.value = ''; });

fetch('data.json?t=' + Date.now(), { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
  .then(d => { try { init(d); } catch (e) { console.error(e); toast('일부 화면을 그리지 못했어요: ' + e.message); } })
  .catch(e => { $('nowList').textContent = '데이터를 불러오지 못했어요. 새로고침해 주세요. (' + e.message + ')'; });

document.addEventListener('click', e => {
  const b = e.target.closest('[data-zoom]'); if (!b || !map) return;
  const z = JSON.parse(b.dataset.zoom);
  if (sel !== b.dataset.day && sel !== 'all') select(b.dataset.day);
  document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => { map.resize(); const bb = new maplibregl.LngLatBounds(ll(z[0]), ll(z[0])); z.forEach(p => bb.extend(ll(p))); map.fitBounds(bb, { padding: { top: 50, bottom: 90, left: 50, right: 50 }, maxZoom: 18, duration: 600 }); }, 450);
});

/* ---------- 여행 기록 (가족 비밀번호로 잠김) ---------- */
const LOG = { key: null, data: null, day: null, urls: {} };
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function logKey(pw, meta) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(meta.salt), iterations: meta.it, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}
const logDec = (key, buf) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
async function logOpen(pw) {
  const meta = await (await fetch('log.enc?t=' + Date.now(), { cache: 'no-store' })).json();
  let key;
  if (pw) key = await logKey(pw, meta);
  else { const s = localStorage.getItem('ot.logk'); if (!s) return false; key = await crypto.subtle.importKey('raw', b64(s), 'AES-GCM', true, ['decrypt']); }
  const plain = await logDec(key, b64(meta.ct));
  LOG.key = key; LOG.data = JSON.parse(new TextDecoder().decode(plain));
  if (pw) { const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key)); localStorage.setItem('ot.logk', btoa(String.fromCharCode(...raw))); }
  return true;
}
async function logPhoto(img, again) {
  const u = img.dataset.u;
  if (!again && LOG.urls[u]) { img.src = LOG.urls[u]; return; }
  if (LOG.urls[u]) { try { URL.revokeObjectURL(LOG.urls[u]); } catch (e) {} delete LOG.urls[u]; }
  try {
    const r = await fetch(u + (again ? '?r=' + Date.now() : ''), again ? { cache: 'no-store' } : {});
    if (!r.ok) throw new Error(r.status);
    const buf = new Uint8Array(await r.arrayBuffer()); const p = await logDec(LOG.key, buf);
    img.src = LOG.urls[u] = URL.createObjectURL(new Blob([p], { type: img.tagName === 'VIDEO' ? 'video/mp4' : 'image/jpeg' }));
  } catch (e) { if (!again) return logPhoto(img, true); img.alt = '사진을 열지 못했어요 · 눌러서 다시'; }
}
/* 사진은 한꺼번에 풀지 않고 3장씩 차례로(휴대폰 메모리), 화면 가까운 사진부터. 깨지면 한 번 더 받아 오기 */
const logQ = []; let logRun = 0;
function logPump() {
  while (logRun < 3 && logQ.length) {
    const el = logQ.shift(); if (!el.isConnected || el.src) continue;
    logRun++; logPhoto(el).finally(() => { logRun--; logPump(); });
  }
}
const logIO = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) { logIO.unobserve(x.target); const i = logQ.indexOf(x.target); if (i > 0) { logQ.splice(i, 1); logQ.unshift(x.target); } logPump(); } }), { rootMargin: '600px 0px' }) : null;
function logWatch(el) {
  el.addEventListener('error', () => { if (!el.dataset.re) { el.dataset.re = 1; logPhoto(el, true); } });
  el.addEventListener('click', () => { if (el.tagName === 'IMG' && !(el.complete && el.naturalWidth)) { el.dataset.re = ''; logPhoto(el, true); } });
  logQ.push(el); if (logIO) logIO.observe(el);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !LOG.key) return;
  document.querySelectorAll('#logBody img[data-u]').forEach(el => { if (el.src && el.complete && !el.naturalWidth) { el.dataset.re = ''; logPhoto(el, true); } });
});
function logRender() {
  const L = LOG.data, tk = e => e.day + (/^\d/.test(e.time || '') ? e.time : '99');
  const E = (L.entries || []).slice().sort((a, b) => tk(a).localeCompare(tk(b)));
  const days = ['12-21', '12-22', '12-23', '12-24', '12-25', '12-26'];
  const title = { '12-21': '짐 싸는 날', '12-22': '한국에서 고베로', '12-23': '교토', '12-24': '도톤보리', '12-25': '오사카의 크리스마스', '12-26': '오사카성, 그리고 집으로' };
  const col = k => (D.days.find(d => d.d === '2026-' + k) || {}).color || '#e8590c';
  if (!LOG.day) { const t = new Date(Date.now() + 9 * 3600e3).toISOString().slice(5, 10); const has = days.filter(k => E.some(e => e.day === k)); LOG.day = days.includes(t) ? t : (has[has.length - 1] || '12-22'); }
  const k = LOG.day, es = E.filter(e => e.day === k), dd = (L.days || {})[k] || {};
  const items = es.flatMap(e => e.items || []), sum = (f, c) => items.filter(f).reduce((a, i) => a + (+i[c] || 0), 0);
  const eatY = sum(i => i.k === 'eat', 'yen'), fareY = sum(i => i.k === 'fare', 'yen'), fareW = sum(i => i.k === 'fare', 'won'), buyY = sum(i => !i.k, 'yen'), allW = sum(() => true, 'won'), allY = eatY + fareY + buyY;
  const cell = (l, v) => `<div><dt>${l}</dt><dd>${v}</dd></div>`, y = n => '¥' + n.toLocaleString(), w = n => n.toLocaleString() + '원', no = '<span class="pre">기록 전</span>';
  const places = new Set(es.map(e => e.place)).size;
  $('logBody').innerHTML = `<div class="logChips">${days.map(d => `<button type="button" data-ld="${d}" aria-selected="${d === k}" style="--c:${col(d)}">${d.replace('12-', '12/')}${E.some(e => e.day === d) ? ' 📷' : ''}</button>`).join('')}</div>
  <h3 class="logT" style="--c:${col(k)}">${k.replace('12-', '12/')} · ${esc(title[k] || '')}</h3>
  <dl class="logNum">${cell('걸음 수', dd.steps ? (+dd.steps).toLocaleString() + '보' : no)}${cell('들른 곳', places + '곳')}${cell('먹는 데 쓴 돈', eatY ? y(eatY) : no)}${cell('교통비', [fareY ? y(fareY) : '', fareW ? w(fareW) : ''].filter(Boolean).join(' + ') || no)}${cell('쇼핑', buyY ? y(buyY) : no)}${cell('오늘 쓴 돈', [allY ? y(allY) : '', allW ? w(allW) : ''].filter(Boolean).join(' + ') || no)}</dl>
  ${es.length ? `<ol class="logList">${es.map(e => `<li class="${e.star ? 'star' : ''}"><div class="lt">${esc(e.time || '')}</div><div class="lc"><h4>${esc(e.place || '')}</h4>${(e.photos || []).length ? `<div class="pola">${e.photos.map((p, i) => `<figure style="--r:${[-2.2, 1.8, -1, 2.4][i % 4]}deg">${p.v ? `<video data-u="${esc(p.u)}" controls playsinline loop muted preload="metadata"></video>` : `<img data-u="${esc(p.u)}" decoding="async" alt="${esc(p.alt || '')}" style="${p.pos ? 'object-position:' + esc(p.pos) : ''}">`}<figcaption>${esc(p.alt || '')}</figcaption></figure>`).join('')}</div>` : ''}${e.text ? `<p class="ltx">${esc(e.text)}</p>` : ''}${(e.items || []).length ? `<ul class="litems">${e.items.map(i => `<li><span>${i.k === 'eat' ? '🍙' : i.k === 'fare' ? '🚌' : '🛍'} ${esc(i.n)}</span><b>${i.yen ? y(+i.yen) : i.won ? w(+i.won) : /포함/.test(i.n) ? '¥0' : no}</b></li>`).join('')}</ul>` : ''}${(e.quotes || []).map(q => `<p class="lq"><b>${esc(q.who)}</b> “${esc(q.t)}”</p>`).join('')}</div></li>`).join('')}</ol>` : '<p class="small">아직 이날 기록이 없어요. 사진과 한 줄을 Claude에게 보내 주세요.</p>'}
  <p class="small"><button type="button" id="logLockBtn" class="linkBtn">이 기기에서 다시 잠그기</button></p>`;
  logQ.length = 0; document.querySelectorAll('#logBody [data-u]').forEach(logWatch); logPump();
}
async function logInit() {
  try { if (await logOpen()) { $('logLock').hidden = true; $('logBody').hidden = false; logRender(); } } catch (e) { localStorage.removeItem('ot.logk'); }
}
$('logForm').addEventListener('submit', async e => {
  e.preventDefault(); $('logErr').textContent = '여는 중…';
  try { await logOpen($('logPw').value.trim()); $('logErr').textContent = ''; $('logLock').hidden = true; $('logBody').hidden = false; logRender(); }
  catch (er) { $('logErr').textContent = '비밀번호가 맞지 않아요.'; }
});
$('logBody').addEventListener('click', e => {
  const b = e.target.closest('[data-ld]'); if (b) { LOG.day = b.dataset.ld; logRender(); return; }
  if (e.target.id === 'logLockBtn') { localStorage.removeItem('ot.logk'); LOG.key = LOG.data = null; $('logBody').hidden = true; $('logBody').innerHTML = ''; $('logLock').hidden = false; $('logPw').value = ''; }
});
logInit();

/* ---------- 쓴 돈·교통비 (따로 비밀번호로 잠김, money.enc) ---------- */
function monApply(m) {
  D.spend = m.spend || [];
  Object.entries(m.fare || {}).forEach(([k, v]) => { const [i, j] = k.split('.').map(Number); const it = D.days[i] && D.days[i].items[j]; if (it && it.mv) it.mv.fare = v; });
  Object.entries(m.note || {}).forEach(([k, v]) => { const [i, j, o, f] = k.split('.'); const it = D.days[+i] && D.days[+i].items[+j]; if (it) (o === 'mv' ? it.mv : it)[f] = v; });
  MON.on = true;
}
function monStrip() {
  delete D.spend; D.days.forEach(d => d.items.forEach(it => { if (it.mv) delete it.mv.fare; }));
  if (MON.orig) MON.orig.forEach(([it, o, f, v]) => { (o === 'mv' ? it.mv : it)[f] = v; });
  MON.on = false;
}
function monRedraw() { const safe = f => { try { f(); } catch (e) { console.error(e); } }; safe(renderCost); safe(renderSpend); safe(renderOv); safe(() => select(sel)); }
async function monOpen(pw) {
  const meta = await (await fetch('money.enc?t=' + Date.now(), { cache: 'no-store' })).json();
  let key;
  if (pw) key = await logKey(pw, meta);
  else { const s = localStorage.getItem('ot.monk'); if (!s) return false; key = await crypto.subtle.importKey('raw', b64(s), 'AES-GCM', true, ['decrypt']); }
  const m = JSON.parse(new TextDecoder().decode(await logDec(key, b64(meta.ct))));
  MON.orig = Object.keys(m.note || {}).map(k => { const [i, j, o, f] = k.split('.'); const it = D.days[+i].items[+j]; return [it, o, f, (o === 'mv' ? it.mv : it)[f]]; });
  monApply(m);
  if (pw) { const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key)); localStorage.setItem('ot.monk', btoa(String.fromCharCode(...raw))); }
  return true;
}
$('monForm').addEventListener('submit', async e => {
  e.preventDefault(); $('monErr').textContent = '여는 중…';
  try { await monOpen($('monPw').value.trim()); $('monErr').textContent = ''; monRedraw(); }
  catch (er) { $('monErr').textContent = '비밀번호가 맞지 않아요.'; }
});
$('monLockBtn').addEventListener('click', () => { localStorage.removeItem('ot.monk'); monStrip(); $('monPw').value = ''; monRedraw(); });
async function monAuto() { try { if (await monOpen()) monRedraw(); } catch (e) { localStorage.removeItem('ot.monk'); } }
}


(() => {
  const b = document.createElement('button');
  b.id = 'toTop'; b.type = 'button'; b.setAttribute('aria-label', '맨 위로'); b.innerHTML = '▲<small>맨 위로</small>';
  b.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  document.body.appendChild(b);
  const f = () => b.classList.toggle('show', window.scrollY > 300);
  addEventListener('scroll', f, { passive: true }); f();
})();
