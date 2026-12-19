{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const J = s => new Date(s + ':00+09:00');
const WD = ['일','월','화','수','목','금','토'];
const kst = d => new Date(d.getTime() + 9 * 3600e3);
const fmt = d => { const k = kst(d); return `${k.getUTCMonth()+1}/${k.getUTCDate()}(${WD[k.getUTCDay()]}) ${String(k.getUTCHours()).padStart(2,'0')}:${String(k.getUTCMinutes()).padStart(2,'0')}`; };
const ymd = d => { const k = kst(d); return `${k.getUTCFullYear()}-${String(k.getUTCMonth()+1).padStart(2,'0')}-${String(k.getUTCDate()).padStart(2,'0')}`; };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const gmap = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const walkTo = (from, to) => `https://www.google.com/maps/dir/?api=1&origin=${from[0]},${from[1]}&destination=${to[0]},${to[1]}&travelmode=walking`;
let toastT;
const toast = msg => { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 4000); };

let D, map, layers = {}, placeLayer, meMarker, meCircle, sel = 'all', me = null;
const done = load('ot.done', {});
const fired = load('ot.fired', {});

function notify(title, body) {
  toast(title + (body ? ' · ' + body : ''));
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, tag: title }); } catch {}
}

/* ---------- 지금 알림 ---------- */
function events() {
  const ev = [];
  D.todos.forEach(t => ev.push({ kind: 'todo', id: t.id, due: J(t.due), r: t.r.map(J), t: t.t, n: t.n }));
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

/* ---------- 지도·일정 ---------- */
function icon(n, c) { return L.divIcon({ className: 'pin', html: `<span class="pinb" style="background:${c}"><span>${n}</span></span>`, iconSize: [30, 38], iconAnchor: [15, 36], popupAnchor: [0, -32] }); }
const hotelIcon = L => L.divIcon({ className: 'pin', html: '<span class="pinb hotel"><span>숙</span></span>', iconSize: [34, 42], iconAnchor: [17, 40], popupAnchor: [0, -36] });
function buildMap() {
  if (!window.L) { $('map').innerHTML = '<p style="padding:16px">지도를 불러오지 못했어요. 인터넷 연결을 확인하세요.</p>'; return; }
  map = L.map('map', { scrollWheelZoom: true, tap: true }).setView([34.75, 135.45], 9);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map).on('tileerror', () => { $('mapNote').hidden = false; });
  L.marker([34.70326, 135.50544], { icon: hotelIcon(L), zIndexOffset: 1000, title: '숙소' }).bindPopup(`<b>숙소</b><br>Apartment Hotel 11 Higashi Umeda<br><a href="${gmap('Apartment Hotel 11 Higashi Umeda')}" target="_blank" rel="noopener">구글 지도에서 열기</a>`).addTo(map);
  map.on('zoomend', () => $('map').classList.toggle('zin', map.getZoom() >= 14));
  D.days.forEach(d => {
    const g = L.layerGroup(); let n = 0; const pts = []; const seen = new Set();
    d.items.forEach(it => {
      if (!it.at) return;
      const k = it.at.join();
      if (seen.has(k)) return; seen.add(k);
      n++; pts.push(it.at);
      L.marker(it.at, { icon: icon(n, d.color), title: it.p }).bindTooltip(esc(it.p), { permanent: true, direction: 'right', offset: [12, -20], className: 'lbl' }).bindPopup(`<b>${esc(d.label)} ${esc(it.t)}</b><br>${esc(it.p)}<br><a href="${gmap(it.q || it.p)}" target="_blank" rel="noopener">구글 지도에서 열기</a>`).addTo(g);
    });
    L.polyline(pts, { color: d.color, weight: 4, opacity: .55, lineJoin: 'round' }).addTo(g);
    const med = i => [...pts.map(p => p[i])].sort((a, b) => a - b)[pts.length >> 1];
    const c = [med(0), med(1)];
    const fit = pts.filter(p => dist(c, p) < 12000);
    layers[d.d] = { g, pts, fit: fit.length >= 2 ? fit : pts };
  });
  placeLayer = L.layerGroup();
  if ($('candT').checked) placeLayer.addTo(map);
  drawPlaces();
}
function drawPlaces() {
  if (!placeLayer) return;
  placeLayer.clearLayers();
  allPlaces().filter(p => p.cand).forEach(p => L.circleMarker(p.at, { radius: 5, color: '#fff', weight: 1.5, fillColor: '#f06595', fillOpacity: .9 }).bindPopup(`<b>${esc(p.n)}</b><br>${esc(p.k)} 후보${p.m ? '<br>' + esc(p.m) : ''}<br><a href="${gmap(p.n)}" target="_blank" rel="noopener">구글 지도에서 열기</a>`).addTo(placeLayer));
}
function select(k) {
  sel = k;
  try { renderPanel(k); } catch (e) { console.error(e); }
  document.querySelectorAll('#chips button').forEach(b => b.setAttribute('aria-selected', b.dataset.k === k));
  if (map) {
    Object.entries(layers).forEach(([d, l]) => (k === 'all' || k === d) ? l.g.addTo(map) : l.g.remove());
    const pts = k === 'all' ? Object.values(layers).flatMap(l => l.pts) : layers[k].fit;
    map.invalidateSize(); if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
  }
  const days = k === 'all' ? D.days : D.days.filter(d => d.d === k);
  $('dayList').innerHTML = days.map(d => {
    let n = 0; const seen = new Set();
    return `<div class="day"><h3 style="color:${d.color}">${esc(d.label)} · ${esc(d.title)}</h3><p class="sub">${esc(d.sub)} <span class="small">(세부 초안)</span><br><span class="fare">이날 교통비 4명 ${yen(dayFare(d))}</span></p><ol class="tl">${d.items.map(it => {
      if (it.mv) { const m = it.mv; return `<li class="mv ${m.by}" data-at="${d.d}T${it.t}"><span class="t">${esc(it.t)}</span><div><div class="line"><span class="by">${({ train: '전철', subway: '지하철', bus: '버스', tram: '노면전차', walk: '도보' })[m.by] || ''}</span>${esc(m.line)}</div><div class="ft">${esc(m.from)} → ${esc(m.to)}</div><div class="m">${esc(m.min)}${m.fare ? ` · 1인 ${yen(m.fare)} × 4명 = <b>${yen(m.fare * 4)}</b>` : ''}${m.note ? ' · ' + esc(m.note) : ''}${m.src ? ` · <a href="${esc(m.src)}" target="_blank" rel="noopener">공식 요금</a>` : ''}</div></div></li>`; }
      let num = '';
      if (it.at && !seen.has(it.at.join())) { seen.add(it.at.join()); n++; num = `<span class="num" style="background:${d.color};display:inline-grid;width:20px;height:20px;font-size:11px;border-width:1px;margin-right:6px;vertical-align:-3px">${n}</span>`; }
      return `<li class="${it.star ? 'star' : ''}" data-at="${d.d}T${it.t}"><span class="t">${esc(it.t)}</span><div><div class="p">${num}${it.at ? `<a href="${gmap(it.q || it.p)}" target="_blank" rel="noopener">${esc(it.p)}</a>` : esc(it.p)}</div>${it.m ? `<div class="m">${esc(it.m)}</div>` : ''}</div></li>`;
    }).join('')}</ol></div>`;
  }).join('');
  markRows();
  save('ot.sel', k);
}
function markRows() {
  const now = new Date(), rows = [...document.querySelectorAll('.tl li[data-at]')];
  rows.forEach(r => r.classList.remove('cur', 'past'));
  let cur = null;
  rows.forEach(r => { if (J(r.dataset.at) <= now) { r.classList.add('past'); cur = r; } });
  if (cur && ymd(now) === cur.dataset.at.slice(0, 10)) { cur.classList.remove('past'); cur.classList.add('cur'); }
}

/* ---------- 날씨 (일본 기상청) ---------- */
const WX = {}, OFFICE = { '2026-12-22': ['280000', '고베'], '2026-12-23': ['260000', '교토'] };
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
      WX[o] = { at: j[0].reportDatetime, d: out };
    } catch (e) { console.error(e); }
  }));
  renderOv(); renderPanel(sel);
}
function wxCell(d, big) {
  const [o, city] = officeOf(d), w = WX[o]?.d[d];
  if (!WX[o]) return '<span class="small">날씨 불러오는 중…</span>';
  if (!w || !w.code) return `<span class="small">${city} 예보는 일주일 전부터 나와요</span>`;
  const t = [w.min, w.max].some(x => x !== '' && x !== undefined) ? `${w.min || '–'}° / ${w.max || '–'}°` : '';
  return `<span class="wx${big ? ' big' : ''}">${wxIcon(w.code)}<span><b>${esc(city)} ${esc(wxText(w.code))}</b><small>${t}${w.pop !== '' && w.pop !== undefined ? ` · 비 올 확률 ${esc(w.pop)}%` : ''}</small></span></span>`;
}

/* ---------- 한눈에 보기 ---------- */
function renderOv() {
  const by = { train: '전철', subway: '지하철', bus: '버스', tram: '노면전차' };
  $('ovBody').innerHTML = D.days.map(d => {
    const stars = d.items.filter(i => i.star).map(i => esc(i.p.replace(/ \(.*\)/, ''))).join(', ');
    const mv = [...new Set(d.items.filter(i => i.mv && i.mv.fare).map(i => i.mv.line.replace(/ \(.*\)/, '')))].map(esc).join(', ');
    return `<tr data-k="${d.d}" style="--c:${d.color}"><td><b>${esc(d.label)}</b></td><td><b class="where">${esc(d.title)}</b></td><td>${stars}</td><td>${mv}</td><td>${wxCell(d.d)}</td><td class="num2">${yen(dayFare(d))}</td></tr>`;
  }).join('');
  const tf = D.days.reduce((a, d) => a + dayFare(d), 0), left = D.todos.filter(t => !done[t.id]).length;
  $('ovFoot').textContent = `숙소 4박 히가시우메다 · 가는 편 KE729 12/22 07:20 · 오는 편 KE2122 12/26 20:20 · 교통비 합계 ${yen(tf)} · 남은 할 일 ${left}개 · 줄을 누르면 그날 탭이 열려요`;
}
$('ovBody').addEventListener('click', e => { const tr = e.target.closest('tr[data-k]'); if (tr && D) { select(tr.dataset.k); $('plan').scrollIntoView(); } });

/* ---------- 날짜 탭 패널 ---------- */
function renderPanel(k) {
  const el = $('dayPanel');
  if (k === 'all') { el.innerHTML = '<p class="small">날짜를 누르면 그날 미리 준비할 것, 챙길 것, 장소별로 살 것이 나와요. 여행 중에는 그날 탭이 자동으로 열려요.</p>'; return; }
  const di = D.days.findIndex(d => d.d === k), d = D.days[di];
  const end = J(d.d + 'T23:59'), start = di ? J(D.days[di - 1].d + 'T23:59') : new Date(0);
  const prep = D.todos.filter(t => J(t.due) > start && J(t.due) <= end).sort((a, b) => J(a.due) - J(b.due));
  const cb = (id, label, extra = '') => `<li><label class="${done[id] ? 'done' : ''}"><input type="checkbox" data-id="${id}" ${done[id] ? 'checked' : ''}><span>${label}${extra}</span></label></li>`;
  const w = WD[kst(J(d.d + 'T12:00')).getUTCDay()];
  const pts = layers[d.d] ? layers[d.d].fit : d.items.filter(i => i.at).map(i => i.at);
  const near = D.places.filter(p => p.m !== undefined || true).map(p => ({ ...p, dd: Math.min(...pts.map(q => dist(q, p.at))) }))
    .filter(p => p.dd < 1500 && !['쇼핑', '치이카와'].includes(p.k) && !closed(p.m || '', w)).sort((a, b) => a.dd - b.dd).slice(0, 8);
  const [wo] = officeOf(d.d);
  el.innerHTML = `<div class="wxbar" style="--c:${d.color}">${wxCell(d.d, 1)}<a class="small" href="${jmaUrl(wo)}" target="_blank" rel="noopener">일본 기상청 예보${WX[wo] ? ' · ' + fmt(new Date(WX[wo].at)) + ' 발표' : ''}</a></div><div class="panel" style="--c:${d.color}">
    <section><h3>미리 준비할 것</h3>${prep.length ? `<ul class="ticks">${prep.map(t => cb(t.id, esc(t.t), `<small>${fmt(J(t.due))}까지</small>`)).join('')}</ul>` : '<p class="small">없어요</p>'}</section>
    <section><h3>이날 챙길 것</h3><ul class="ticks">${(d.bring || []).map((x, i) => cb(`b${di}-${i}`, esc(x))).join('')}</ul></section>
    <section><h3>장소별로 살 것</h3>${(d.buy || []).map((g, j) => `<p class="at">${esc(g.at)}</p><ul class="ticks">${g.i.map((x, i) => cb(`y${di}-${j}-${i}`, esc(x))).join('')}</ul>`).join('')}</section>
    <section><h3>${w}요일에 여는 근처 카페·디저트 후보</h3>${near.length ? `<ul class="plain">${near.map(p => `<li><a href="${gmap(p.n)}" target="_blank" rel="noopener">${esc(p.n)}</a><small>${esc(p.m || '')}</small></li>`).join('')}</ul><p class="small">메모 기준이라 가기 전에 영업 확인하세요.</p>` : '<p class="small">동선 근처 후보가 없어요</p>'}</section>
  </div>`;
}

/* ---------- 내 근처 ---------- */
function allPlaces() {
  const list = [], seen = new Set();
  const add = (n, k, at, cand, m) => { const key = n + at.join(); if (seen.has(key)) return; seen.add(key); list.push({ n, k, at, cand, m: m || '' }); };
  D.days.forEach(d => d.items.forEach(it => it.at && add(it.p, d.label + ' 일정', it.at, false)));
  D.places.forEach(p => add(p.n, p.k, p.at, true, p.m));
  load('ot.kml', []).forEach(p => add(p.n, p.k || '마이맵', p.at, true, p.m));
  $('placeCount').textContent = list.length;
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
  $('nearList').innerHTML = list.length ? list.map(p => `<div class="place"><div><b>${esc(p.n)}</b><span class="d">${esc(p.k)} · ${dir(me, p.at)}으로 ${Math.round(p.d)}m · 걸어서 약 ${Math.max(1, Math.ceil(p.d / 80))}분</span>${closed(p.m) ? '<span class="d" style="color:var(--acc)">오늘 휴무일일 수 있어요</span>' : ''}${p.m ? `<span class="d">${esc(p.m)}</span>` : ''}</div><a class="btn" href="${walkTo(me, p.at)}" target="_blank" rel="noopener">걸어가는 길</a></div>`).join('') : '<p>500m 안에 등록한 장소가 없어요.</p>';
  const today = ymd(new Date());
  list.forEach(p => {
    const k = today + p.n;
    if (!inside[k]) { inside[k] = 1; notify('근처에 ' + p.n, `${dir(me, p.at)}으로 ${Math.round(p.d)}m, 걸어서 약 ${Math.max(1, Math.ceil(p.d / 80))}분`); }
  });
  save('ot.inside', inside);
}
function startGeo() {
  if (!('geolocation' in navigator)) { $('geoState').textContent = '이 브라우저는 위치를 지원하지 않아요.'; return; }
  $('geoState').textContent = '위치 찾는 중…';
  navigator.geolocation.watchPosition(pos => {
    me = [pos.coords.latitude, pos.coords.longitude];
    $('geoState').textContent = `등록 장소 ${allPlaces().length}곳 · 위치 켜짐 (정확도 약 ${Math.round(pos.coords.accuracy)}m)`;
    if (map) {
      if (!meMarker) { meMarker = L.circleMarker(me, { radius: 8, color: '#fff', weight: 3, fillColor: '#1971c2', fillOpacity: 1 }).addTo(map).bindPopup('내 위치'); meCircle = L.circle(me, { radius: 500, color: '#1971c2', weight: 1, fillOpacity: .06 }).addTo(map); }
      else { meMarker.setLatLng(me); meCircle.setLatLng(me); }
    }
    renderNear();
  }, err => { $('geoState').textContent = err.code === 1 ? '위치 권한이 꺼져 있어요. 브라우저 설정에서 이 사이트 위치를 허용해 주세요.' : '위치를 찾지 못했어요.'; }, { enableHighAccuracy: true, maximumAge: 20000, timeout: 30000 });
  $('geoBtn').textContent = '위치 켜짐';
  if (map) { document.getElementById('near').scrollIntoView(); }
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
const legs = d => d.items.filter(i => i.mv && i.mv.fare);
const dayFare = d => legs(d).reduce((a, i) => a + i.mv.fare, 0) * 4;
function renderCost() {
  const tot = D.days.reduce((a, d) => a + dayFare(d), 0), max = Math.max(...D.days.map(dayFare));
  $('costH').textContent = `교통비 4명 ${yen(tot)}`;
  $('costBars').innerHTML = D.days.map(d => `<div class="bar"><span>${esc(d.label.slice(0, 5))}</span><div class="b" style="width:${dayFare(d) / max * 100}%;background:${d.color}"></div><span class="v">${yen(dayFare(d))}</span><span class="x">${legs(d).map(i => esc(i.mv.line.replace(/ \(.*\)/, '')) + ' ' + yen(i.mv.fare)).join(' · ')}</span></div>`).join('');
}
function renderSpend() {
  const sp = D.spend || [], tf = D.days.reduce((a, d) => a + dayFare(d), 0);
  const tot = sp.reduce((a, x) => a + (+x.amt || 0), 0);
  $('spendH').textContent = sp.length ? `쓴 돈 ${yen(tot)}` : '쓴 돈';
  $('spendList').innerHTML = `<div class="spendGrid">${D.days.map(d => {
    const rows = sp.filter(x => x.d === d.d), sum = rows.reduce((a, x) => a + (+x.amt || 0), 0);
    return `<section><h3 style="color:${d.color}">${esc(d.label)} ${esc(d.title)}</h3><p class="big">${rows.length ? yen(sum) : '아직 없음'}</p>${rows.length ? `<ul class="plain">${rows.map(x => `<li><span>${esc(x.what)}</span><b>${yen(+x.amt || 0)}</b></li>`).join('')}</ul>` : ''}<p class="small">교통비 예상 ${yen(dayFare(d))}</p></section>`;
  }).join('')}</div><p class="total">지금까지 쓴 돈 <b>${yen(tot)}</b> · 교통비 예상 포함 <b>${yen(tot + tf)}</b></p>`;
}

/* ---------- 할 일·준비물·체크 ---------- */
function renderTodos() {
  const now = new Date();
  const list = [...D.todos].sort((a, b) => J(a.due) - J(b.due));
  $('todoList').innerHTML = list.map(t => {
    const late = !done[t.id] && J(t.due) < now;
    return `<li class="${done[t.id] ? 'done' : ''}"><input type="checkbox" id="c-${t.id}" data-id="${t.id}" ${done[t.id] ? 'checked' : ''} aria-label="${esc(t.t)}"><div><span class="due ${late ? 'late' : ''}">${fmt(J(t.due))}까지${late ? ' · 지남' : ''}</span><label class="tt" for="c-${t.id}" style="display:block">${esc(t.t)}</label>${t.n ? `<p class="n">${esc(t.n)}</p>` : ''}${t.u ? `<p class="n"><a href="${esc(t.u)}" target="_blank" rel="noopener">공식 페이지</a></p>` : ''}${t.copy ? `<button class="copy ghost" type="button" data-copy="${esc(t.n)}">영어 문장 복사</button>` : ''}</div></li>`;
  }).join('');
  const left = list.filter(t => !done[t.id]).length;
  $('todoCount').textContent = `${list.length}개 중 ${left}개 남음 · 체크하면 알림도 꺼져요`;
}
function tickList(el, items, prefix) {
  el.innerHTML = items.map((x, i) => { const id = prefix + i; return `<li><label class="${done[id] ? 'done' : ''}"><input type="checkbox" id="c-${id}" data-id="${id}" ${done[id] ? 'checked' : ''}><span>${esc(x)}</span></label></li>`; }).join('');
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
$('geoBtn').addEventListener('click', startGeo);
$('candT').addEventListener('change', e => { if (map) e.target.checked ? placeLayer.addTo(map) : placeLayer.remove(); });
$('meBtn').addEventListener('click', () => { if (!me) { startGeo(); return; } if (map) map.setView(me, 16); });
$('kmlFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) importKml(f); e.target.value = ''; });

fetch('data.json?t=' + Date.now(), { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
  .then(d => { try { init(d); } catch (e) { console.error(e); toast('일부 화면을 그리지 못했어요: ' + e.message); } })
  .catch(e => { $('nowList').textContent = '데이터를 불러오지 못했어요. 새로고침해 주세요. (' + e.message + ')'; });
}
