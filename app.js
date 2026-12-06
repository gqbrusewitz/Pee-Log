'use strict';
const KEY = 'peelog.entries.v1';
const SKEY = 'peelog.settings.v1';
const $ = id => document.getElementById(id);

let settings = Object.assign({ on: false, every: 60, start: '08:00', end: '22:00', lastNotified: 0, sizes: [4, 8, 12, 16, 20], bed: '22:00', wake: '06:00', theme: 'system' }, load(SKEY, {}));
let entries = normalize(load(KEY, []));
let editingId = null;
let formType = 'drink';
let range = 7;

function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save() { localStorage.setItem(KEY, JSON.stringify(entries)); }
function saveSettings() { localStorage.setItem(SKEY, JSON.stringify(settings)); syncSettingsToSW(); }

// An entry is either a drink (oz > 0, pee 0) or a pee (oz 0, pee 1). Older entries holding both are split.
function normalize(list) {
  const out = [];
  for (const e of list) {
    if (e.oz && e.pee) { out.push({ ...e, pee: 0 }, { id: uid(), time: e.time, oz: 0, pee: 1 }); }
    else out.push(e);
  }
  if (out.length !== list.length) localStorage.setItem(KEY, JSON.stringify(out));
  return out;
}

function pad(n) { return String(n).padStart(2, '0'); }
function toLocalInput(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const formTime = () => $('date').value && $('clock').value ? new Date(`${$('date').value}T${$('clock').value}`).getTime() : Date.now();
function setFormTime(ts) { const v = toLocalInput(ts); $('date').value = v.slice(0, 10); $('clock').value = v.slice(11); }
function isNight(e) {
  if (typeof e.night === 'boolean') return e.night;
  const d = new Date(e.time), m = d.getHours() * 60 + d.getMinutes(), a = mins(settings.bed), b = mins(settings.wake);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
const dayKey = ts => toLocalInput(ts).slice(0, 10);
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
const fmtOz = n => String(Math.round(n * 100) / 100);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const msg = t => { $('msg').textContent = t; };
const sortedDesc = () => [...entries].sort((a, b) => b.time - a.time);

// ---------- theme ----------
function applyTheme() {
  const t = settings.theme, root = document.documentElement;
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
  // forced themes override the media-query-based browser bar colors
  $('metaLight').media = t === 'dark' ? 'not all' : t === 'light' ? 'all' : '(prefers-color-scheme: light)';
  $('metaDark').media = t === 'light' ? 'not all' : t === 'dark' ? 'all' : '(prefers-color-scheme: dark)';
  document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.theme === (t || 'system')));
}
document.querySelectorAll('#themeSeg button').forEach(b => b.onclick = () => {
  settings.theme = b.dataset.theme; saveSettings(); applyTheme();
});

// ---------- tabs ----------
function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(s => s.hidden = s.id !== 'tab-' + name);
  if (name === 'charts') { $('timeline').innerHTML = ''; tlSel = null; renderCharts(); }
  scrollTo(0, 0);
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

// ---------- lists ----------
function entryRow(e) {
  const row = document.createElement('div');
  row.className = 'entry';
  row.innerHTML = '<span class="t"></span><span class="d"></span><button class="copy">Copy</button><button class="edit">Edit</button><button class="del">✕</button>';
  row.querySelector('.t').textContent = new Date(e.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  row.querySelector('.d').textContent = e.pee ? '🚽 Pee' + (isNight(e) ? ' 🌙' : '') : `💧 ${fmtOz(e.oz)} fl oz`;
  row.querySelector('.edit').onclick = () => startEdit(e.id);
  row.querySelector('.copy').onclick = () => startCopy(e.id);
  row.querySelector('.del').onclick = () => {
    if (confirm('Delete this entry?')) { entries = entries.filter(x => x.id !== e.id); save(); render(); }
  };
  return row;
}
// Which history days are open or closed. Days not listed: today open, older days closed.
const DKEY = 'peelog-days-open';
let dayOpen = load(DKEY, {});
function isDayOpen(k) { return k in dayOpen ? dayOpen[k] : k === dayKey(Date.now()); }
function renderList(el, list, withHeaders) {
  el.innerHTML = '';
  if (!list.length) { el.innerHTML = '<div class="empty">No entries yet.</div>'; return; }
  if (!withHeaders) { list.forEach(e => el.append(entryRow(e))); return; }
  const days = new Map();
  for (const e of list) { const k = dayKey(e.time); if (!days.has(k)) days.set(k, []); days.get(k).push(e); }
  for (const [k, all] of days) {
    const h = document.createElement('div');
    h.className = 'day';
    h.innerHTML = '<button type="button" class="toggle"><span class="chev">▸</span><span class="dt"></span></button><span class="sum"></span><button type="button" class="copyday">Copy day</button>';
    const label = new Date(all[0].time).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    h.querySelector('.dt').textContent = label;
    h.querySelector('.sum').textContent = `${fmtOz(sum(all, x => x.oz))} fl oz · ${sum(all, x => x.pee)} pee`;
    h.querySelector('.copyday').onclick = () => openCopyDay(k, all.length, label);
    const body = document.createElement('div');
    body.className = 'day-body';
    all.forEach(e => body.append(entryRow(e)));
    const set = open => {
      h.classList.toggle('open', open);
      body.hidden = !open;
      h.querySelector('.toggle').setAttribute('aria-expanded', open);
    };
    set(isDayOpen(k));
    h.querySelector('.toggle').onclick = () => {
      const open = body.hidden;
      dayOpen[k] = open; localStorage.setItem(DKEY, JSON.stringify(dayOpen));
      set(open);
    };
    el.append(h, body);
  }
}
function render() {
  const all = sortedDesc();
  const today = all.filter(e => dayKey(e.time) === dayKey(Date.now()));
  $('todayOz').textContent = fmtOz(sum(today, e => e.oz));
  $('todayPee').textContent = sum(today, e => e.pee);
  renderList($('todayLog'), today, false);
  renderList($('log'), all, true);
  renderQuick();
  if (!$('tab-charts').hidden) renderCharts();
}

// ---------- form ----------
function setType(t) {
  formType = t;
  document.querySelectorAll('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.type === t));
  $('drinkFields').hidden = t !== 'drink';
  $('saveBtn').textContent = (editingId ? 'Save ' : 'Add ') + (t === 'drink' ? 'drink' : 'pee');
}
document.querySelectorAll('#typeSeg button').forEach(b => b.onclick = () => { if (!editingId) setType(b.dataset.type); });

function renderQuick() {
  const q = $('quick'); q.innerHTML = '';
  settings.sizes.forEach(n => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = n;
    b.onclick = () => { $('oz').value = n; };
    q.append(b);
  });
}
let timeTouched = false;
['date', 'clock'].forEach(id => $(id).addEventListener('input', () => { timeTouched = true; }));
function resetForm() {
  editingId = null; timeTouched = false;
  $('oz').value = ''; setFormTime(Date.now());
  $('cancelEdit').hidden = true; $('formMsg').textContent = '';
  setType(formType);
}
function startEdit(id) {
  const e = entries.find(x => x.id === id); if (!e) return;
  editingId = id;
  $('oz').value = e.oz || ''; setFormTime(e.time);
  $('cancelEdit').hidden = false;
  setType(e.pee ? 'pee' : 'drink');
  showTab('log');
}
function startCopy(id) {
  const e = entries.find(x => x.id === id); if (!e) return;
  resetForm();
  setType(e.pee ? 'pee' : 'drink');
  $('oz').value = e.oz || '';
  showTab('log');
  $('formMsg').textContent = 'Copied. Change the date, time or amount if needed, then add it.';
}
$('cancelEdit').onclick = resetForm;

// ---------- copy a whole day ----------
let toastTimer;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }
let copySrc = null;
function openCopyDay(key, count, label) {
  copySrc = key;
  $('copyInfo').textContent = `Copy ${count} ${count === 1 ? 'entry' : 'entries'} from ${label} to another date, keeping the same times. You can edit them afterwards.`;
  const t = dayKey(Date.now());
  $('copyTo').value = t !== key ? t : toLocalInput(Date.now() + 864e5).slice(0, 10);
  $('copyMsg').textContent = '';
  $('copyDlg').showModal();
}
$('copyCancel').onclick = () => $('copyDlg').close();
$('copyGo').onclick = () => {
  const to = $('copyTo').value;
  if (!to) { $('copyMsg').textContent = 'Pick a date.'; return; }
  if (to === copySrc) { $('copyMsg').textContent = 'Pick a different date.'; return; }
  const [Y, Mo, D] = to.split('-').map(Number);
  const src = entries.filter(e => dayKey(e.time) === copySrc);
  src.forEach(e => {
    const t = new Date(e.time);
    const copy = { id: uid(), time: new Date(Y, Mo - 1, D, t.getHours(), t.getMinutes()).getTime(), oz: e.oz, pee: e.pee };
    if (typeof e.night === 'boolean') copy.night = e.night;
    entries.push(copy);
  });
  save(); render(); $('copyDlg').close();
  toast(`Copied ${src.length} ${src.length === 1 ? 'entry' : 'entries'} to ${new Date(Y, Mo - 1, D).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`);
};
$('entryForm').onsubmit = ev => {
  ev.preventDefault();
  const time = formTime();
  const oz = formType === 'drink' ? parseFloat($('oz').value) || 0 : 0;
  const pee = formType === 'pee' ? 1 : 0;
  if (formType === 'drink' && !oz) { $('formMsg').textContent = 'Enter how many fl oz.'; return; }
  if (editingId) {
    const old = entries.find(x => x.id === editingId);
    if (old.time !== time) delete old.night;
    Object.assign(old, { oz, pee, time });
  }
  else entries.push({ id: uid(), time, oz, pee });
  save(); resetForm(); render();
  $('formMsg').textContent = 'Saved.';
  setTimeout(() => { $('formMsg').textContent = ''; }, 1500);
};

// ---------- charts ----------
function barChart({ series, labels, fmt = fmtOz, tip }) {
  const W = 320, H = 150, L = 24, B = 18, T = 12, n = labels.length;
  const totals = labels.map((_, i) => sum(series, x => x.values[i]));
  const niceMax = Math.ceil(Math.max(...totals, 1));
  const bw = (W - L) / n, plotH = H - B - T;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">`;
  s += `<line x1="${L}" x2="${W}" y1="${T}" y2="${T}"/><line x1="${L}" x2="${W}" y1="${H - B}" y2="${H - B}"/>`;
  s += `<text x="${L - 4}" y="${T + 3}" text-anchor="end">${fmt(niceMax)}</text><text x="${L - 4}" y="${H - B}" text-anchor="end">0</text>`;
  const step = Math.ceil(n / 8);
  for (let i = 0; i < n; i++) {
    const x = L + i * bw + bw * 0.15;
    let y = H - B;
    for (const ser of series) {
      const h = (ser.values[i] / niceMax) * plotH;
      if (h > 0) { y -= h; s += `<rect class="bar ${ser.cls || ''}" x="${x}" y="${y}" width="${bw * 0.7}" height="${h}"><title>${tip(i, ser)}</title></rect>`; }
    }
    if (i % step === 0) s += `<text x="${x + bw * 0.35}" y="${H - 5}" text-anchor="middle">${labels[i]}</text>`;
  }
  return s + '</svg>';
}
let tlSel = null;
function renderTimeline() {
  const host = $('timeline');
  const prevScroll = host.querySelector('.tl-scroll')?.scrollLeft;
  const wasAtEnd = host.querySelector('.tl-scroll') && (() => { const e = host.querySelector('.tl-scroll'); return e.scrollWidth - e.clientWidth - e.scrollLeft < 4; })();
  if (!entries.length) { host.innerHTML = '<div class="empty">No entries yet.</div>'; $('tlDetail').textContent = ''; return; }
  const by = {};
  for (const e of entries) {
    const k = dayKey(e.time), d = by[k] || (by[k] = { oz: 0, day: 0, night: 0 });
    d.oz += e.oz;
    if (e.pee) d[isNight(e) ? 'night' : 'day']++;
  }
  const first = new Date(Math.min(...entries.map(e => e.time))), last = new Date(Math.max(Date.now(), ...entries.map(e => e.time)));
  first.setHours(12, 0, 0, 0); last.setHours(12, 0, 0, 0);
  const days = [];
  for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d.getTime());
    days.push({ k, date: new Date(d), ...(by[k] || { oz: 0, day: 0, night: 0 }) });
  }
  if (!tlSel || !by[tlSel] && !days.some(d => d.k === tlSel)) tlSel = days[days.length - 1].k;
  const colW = 30, T = 10, B = 34, H = 230, plotH = H - T - B, W = days.length * colW;
  const maxOz = Math.max(40, Math.ceil(Math.max(...days.map(d => d.oz)) / 40) * 40);
  const maxPee = Math.max(4, Math.ceil(Math.max(...days.map(d => d.day + d.night)) / 4) * 4);
  const yOz = v => T + plotH - v / maxOz * plotH, yPee = v => T + plotH - v / maxPee * plotH;
  let grid = '', body = '', ax1 = '', ax2 = '';
  for (let i = 0; i <= 4; i++) {
    const y = T + plotH - i / 4 * plotH;
    grid += `<line class="grid" x1="0" x2="${W}" y1="${y}" y2="${y}"/>`;
    ax1 += `<text x="26" y="${y + 3}" text-anchor="end">${maxOz / 4 * i}</text>`;
    ax2 += `<text x="4" y="${y + 3}">${maxPee / 4 * i}</text>`;
  }
  days.forEach((d, i) => {
    const x = i * colW, bw = 9;
    if (d.k === tlSel) body += `<rect class="sel" x="${x}" y="0" width="${colW}" height="${H}"/>`;
    if (d.oz) body += `<rect class="fl" x="${x + 4}" y="${yOz(d.oz)}" width="${bw}" height="${T + plotH - yOz(d.oz)}" rx="2"/>`;
    const hd = d.day / maxPee * plotH, hn = d.night / maxPee * plotH;
    if (d.day) body += `<rect class="pd" x="${x + 4 + bw + 2}" y="${T + plotH - hd}" width="${bw}" height="${hd}" rx="2"/>`;
    if (d.night) body += `<rect class="pn" x="${x + 4 + bw + 2}" y="${T + plotH - hd - hn}" width="${bw}" height="${hn}" rx="2"/>`;
    const dom = d.date.getDate();
    if (dom === 1 || i === 0) body += `<text x="${x + 2}" y="${H - 4}">${d.date.toLocaleDateString(undefined, { month: 'short' })}</text>`;
    if (true) body += `<text x="${x + colW / 2}" y="${H - 18}" text-anchor="middle">${dom}</text>`;
    body += `<rect class="hit" data-k="${d.k}" x="${x}" y="0" width="${colW}" height="${H}"/>`;
  });
  host.innerHTML = `<svg width="30" height="${H}" aria-hidden="true">${ax1}</svg>` +
    `<div class="tl-scroll"><svg width="${W}" height="${H}" role="img">${grid}${body}</svg></div>` +
    `<svg width="22" height="${H}" aria-hidden="true">${ax2}</svg>`;
  const sc = host.querySelector('.tl-scroll');
  sc.scrollLeft = prevScroll == null || wasAtEnd ? sc.scrollWidth : prevScroll;
  const detail = k => {
    const d = days.find(x => x.k === k); if (!d) return;
    const n = d.day + d.night;
    $('tlDetail').textContent = `${d.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${fmtOz(d.oz)} fl oz · ${n} pee${n === 1 ? '' : 's'}${d.night ? ` (${d.night} 🌙)` : ''}`;
  };
  detail(tlSel);
  host.querySelectorAll('.hit').forEach(r => r.onclick = () => {
    tlSel = r.dataset.k;
    host.querySelector('.sel')?.remove();
    const x = days.findIndex(d => d.k === tlSel) * colW;
    r.parentNode.insertAdjacentHTML('afterbegin', `<rect class="sel" x="${x}" y="0" width="${colW}" height="${H}"/>`);
    detail(tlSel);
  });
}
function renderCharts() {
  renderTimeline();
  const days = [];
  for (let i = range - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  const keys = days.map(d => dayKey(d.getTime()));
  const inRange = entries.filter(e => keys.includes(dayKey(e.time)));
  const on = (k, f) => sum(inRange.filter(e => dayKey(e.time) === k && f(e)), e => e.pee);
  const ozBy = keys.map(k => sum(inRange.filter(e => dayKey(e.time) === k), e => e.oz));
  const dayPee = keys.map(k => on(k, e => !isNight(e)));
  const nightPee = keys.map(k => on(k, e => isNight(e)));
  const labels = days.map(d => `${d.getMonth() + 1}/${d.getDate()}`);
  const dayLabel = i => days[i].toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  const activeOz = ozBy.filter(v => v > 0).length;
  const totalPee = sum(dayPee, v => v) + sum(nightPee, v => v);
  const activePee = keys.filter((_, i) => dayPee[i] + nightPee[i] > 0).length;
  const pees = inRange.filter(e => e.pee).sort((a, b) => a.time - b.time);
  let gap = '–';
  if (pees.length > 1) gap = ((pees[pees.length - 1].time - pees[0].time) / (pees.length - 1) / 3600000).toFixed(1) + ' h';
  $('stats').innerHTML =
    `<div><b>${activeOz ? fmtOz(sum(ozBy, v => v) / activeOz) : '–'}</b><small>avg fl oz / day</small></div>` +
    `<div><b>${activePee ? fmtOz(totalPee / activePee) : '–'}</b><small>avg pees / day</small></div>` +
    `<div><b>${gap}</b><small>avg between pees</small></div>` +
    `<div><b>${fmtOz(sum(nightPee, v => v) / range)}</b><small>avg 🌙 night pees / day</small></div>`;

  $('chartOz').innerHTML = barChart({ series: [{ values: ozBy }], labels, tip: (i, s) => `${dayLabel(i)}: ${fmtOz(s.values[i])} fl oz` });
  $('chartPee').innerHTML = barChart({ series: [{ values: dayPee, cls: 'pee' }, { values: nightPee, cls: 'night' }], labels,
    tip: (i, s) => `${dayLabel(i)}: ${s.values[i]} ${s.cls === 'night' ? 'night' : 'day'} pee` });
  const hrs = Array.from({ length: 24 }, (_, h) => h);
  const hourSer = night => hrs.map(h => pees.filter(e => new Date(e.time).getHours() === h && isNight(e) === night).length);
  const hl = h => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
  $('chartHour').innerHTML = barChart({ series: [{ values: hourSer(false), cls: 'pee' }, { values: hourSer(true), cls: 'night' }], labels: hrs.map(hl),
    tip: (h, s) => `${hl(h)}: ${s.values[h]} ${s.cls === 'night' ? 'night' : 'day'} pee` });
}
document.querySelectorAll('#rangeSeg button').forEach(b => b.onclick = () => {
  range = +b.dataset.range;
  document.querySelectorAll('#rangeSeg button').forEach(x => x.classList.toggle('on', x === b));
  renderCharts();
});

// ---------- export / import ----------
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => dayKey(Date.now());
$('exportJson').onclick = () => download(`pee-log-${stamp()}.json`, JSON.stringify({ app: 'pee-log', version: 1, entries }, null, 2), 'application/json');
$('exportCsv').onclick = () => {
  const rows = ['time,fluid_fl_oz,urine,night'];
  [...entries].sort((a, b) => a.time - b.time).forEach(e => rows.push(`${new Date(e.time).toISOString()},${e.oz},${e.pee},${typeof e.night === 'boolean' ? +e.night : ''}`));
  download(`pee-log-${stamp()}.csv`, rows.join('\n'), 'text/csv');
};
function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.filter(r => r.some(c => c.trim()));
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "Aug 30, 2026" + "1:02 PM" (local time) -> ms, or NaN
function parseDateTime(d, t) {
  const dm = d.trim().match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  const tm = t.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
  if (!dm || !tm) return NaN;
  let h = +tm[1]; const ap = (tm[4] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
  return new Date(+dm[3], MONTHS.indexOf(dm[1].toLowerCase()), +dm[2], h, +tm[2], +(tm[3] || 0)).getTime();
}
function parseCsv(text) {
  const rows = csvRows(text), head = rows.shift().map(h => h.trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.some(n => h.startsWith(n)));
  const iDate = col('date'), iTime = col('time'), iType = col('type'), iAmt = col('amount', 'fluid'), iUrine = col('urine'), iNight = col('day/night', 'night');
  const nightOf = v => { v = (v || '').trim().toLowerCase(); return v === 'night' || v === '1' ? true : v === 'day' || v === '0' ? false : undefined; };
  return rows.map(r => {
    const e = { night: nightOf(r[iNight]) };
    if (iType >= 0) { // spreadsheet format: Date, Time, Type, Amount (oz), Day/Night
      e.time = parseDateTime(r[iDate] || '', r[iTime] || '');
      const type = (r[iType] || '').trim().toLowerCase();
      e.pee = type === 'pee' ? 1 : 0;
      e.oz = type === 'drink' ? parseFloat(r[iAmt]) || 0 : 0;
    } else { // this app's export: time, fluid_fl_oz, urine, night
      e.time = new Date((r[iTime] || r[0] || '').trim()).getTime();
      e.oz = parseFloat(r[iAmt]) || 0;
      e.pee = parseInt(r[iUrine]) ? 1 : 0;
    }
    return e;
  });
}
$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (!f) return;
  try {
    const text = await f.text();
    let incoming;
    const t0 = text.trim();
    if (t0.startsWith('{') || t0.startsWith('[')) {
      const j = JSON.parse(t0);
      incoming = Array.isArray(j) ? j : j.entries;
    } else incoming = parseCsv(text);
    const seen = new Set(entries.map(e => `${e.time}|${e.oz}|${e.pee}`));
    let added = 0, skipped = 0;
    for (const e of normalize(incoming.map(e => ({ time: Number(e.time) || new Date(e.time).getTime(), oz: Number(e.oz) || 0, pee: Number(e.pee) ? 1 : 0, night: typeof e.night === 'boolean' ? e.night : undefined })))) {
      const n = { id: uid(), time: e.time, oz: e.oz, pee: e.pee };
      if (typeof e.night === 'boolean') n.night = e.night;
      const sig = `${n.time}|${n.oz}|${n.pee}`;
      if (!isFinite(n.time) || (!n.oz && !n.pee) || seen.has(sig)) { skipped++; continue; }
      seen.add(sig); entries.push(n); added++;
    }
    save(); render();
    msg(`Imported ${added} entries${skipped ? `, skipped ${skipped}` : ''}.`);
  } catch (err) { msg('Import failed: ' + err.message); }
};

// ---------- reminders ----------
const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
function inWindow(now = new Date()) {
  const m = now.getHours() * 60 + now.getMinutes(), a = mins(settings.start), b = mins(settings.end);
  return a <= b ? m >= a && m <= b : m >= a || m <= b;
}
async function notify(body) {
  const reg = await navigator.serviceWorker?.ready;
  const opts = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'peelog-reminder' };
  if (reg) reg.showNotification('Pee Log', opts); else new Notification('Pee Log', opts);
}
function checkReminder() {
  if (!settings.on || Notification.permission !== 'granted' || !inWindow()) return;
  const lastEntry = entries.reduce((m, e) => Math.max(m, e.time), 0);
  const due = Math.max(settings.lastNotified, lastEntry) + settings.every * 60000;
  if (Date.now() >= due) {
    settings.lastNotified = Date.now(); localStorage.setItem(SKEY, JSON.stringify(settings));
    notify('Time to log your fluids and bathroom trips.');
  }
}
async function syncSettingsToSW() {
  const reg = await navigator.serviceWorker?.ready.catch(() => null);
  reg?.active?.postMessage({ type: 'settings', settings, lastEntry: entries.reduce((m, e) => Math.max(m, e.time), 0) });
}
async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!('periodicSync' in reg)) return;
    if (settings.on) await reg.periodicSync.register('peelog-remind', { minInterval: Math.max(15, settings.every) * 60000 });
    else await reg.periodicSync.unregister('peelog-remind');
  } catch {}
}

const dlg = $('settings');
$('settingsBtn').onclick = () => {
  $('sizes').value = settings.sizes.join(', ');
  $('bedtime').value = settings.bed; $('waketime').value = settings.wake;
  $('remindOn').checked = settings.on; $('remindEvery').value = settings.every;
  $('remindStart').value = settings.start; $('remindEnd').value = settings.end;
  dlg.showModal();
};
$('sizes').onchange = () => {
  const list = $('sizes').value.split(/[\s,]+/).map(parseFloat).filter(n => n > 0).slice(0, 8);
  settings.sizes = list.length ? list : [4, 8, 12, 16, 20];
  $('sizes').value = settings.sizes.join(', ');
  saveSettings(); renderQuick();
};
['bedtime', 'waketime'].forEach(id => $(id).onchange = () => {
  settings.bed = $('bedtime').value || '22:00'; settings.wake = $('waketime').value || '06:00';
  saveSettings(); render();
});
async function applySettings() {
  const on = $('remindOn').checked;
  if (on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  if (on && (!('Notification' in window) || Notification.permission !== 'granted')) {
    $('remindOn').checked = false;
    alert('Notifications are blocked. Allow them in your browser/site settings.');
  }
  settings.on = $('remindOn').checked;
  settings.every = +$('remindEvery').value;
  settings.start = $('remindStart').value || '08:00';
  settings.end = $('remindEnd').value || '22:00';
  settings.lastNotified = Date.now();
  saveSettings(); registerPeriodicSync();
}
['remindOn', 'remindEvery', 'remindStart', 'remindEnd'].forEach(id => $(id).onchange = applySettings);
$('testNotif').onclick = async () => {
  if (!('Notification' in window)) return alert('Notifications are not supported here.');
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission === 'granted') notify('Test notification — it works!');
  else alert('Notifications are blocked. Allow them in site settings.');
};

// ---------- init ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => { syncSettingsToSW(); registerPeriodicSync(); });
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type === 'notified') { settings.lastNotified = e.data.at; localStorage.setItem(SKEY, JSON.stringify(settings)); }
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (!editingId && !timeTouched) setFormTime(Date.now());
  render(); checkReminder();
});
setInterval(checkReminder, 60000);
applyTheme(); resetForm(); render(); checkReminder();
