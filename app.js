// Shaft: offline-first spending, budgets, reports and net worth.
// Everything is saved on the phone (IndexedDB) and synced to PHP/MySQL whenever a connection is available.
const KINDS = ['tx', 'budgets', 'accounts', 'snaps', 'profile'];
const CATS = {
  expense: { Food: ['Groceries', 'Eating out', 'Snacks'], Transport: ['Fuel', 'Taxi or boda', 'Public fare'], 'Airtime & Data': [],
             Rent: [], Bills: ['Electricity', 'Water', 'Internet'], Shopping: [], Health: [], School: ['Fees', 'Books'], Other: [] },
  income:  { Salary: [], Allowance: [], Business: [], Gift: [], Other: [] }
};
// Set SERVER_URL to your Shaft server (e.g. 'https://example.com/shaft') to sync to MySQL.
// Leave it empty and the app works fully offline on the phone, with no syncing.
const SERVER_URL = '';
const API = SERVER_URL ? SERVER_URL.replace(/\/$/, '') + '/api/api.php' : 'api/api.php';
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const PAL = ['#0f326a', '#47a5be', '#1c4cba', '#a9d3ee', '#20718f', '#4298c9', '#d538f7', '#20a7c5'];   // taken from the logo
const $ = s => document.querySelector(s);

let db, view = 'home', syncing = false, waiting = 0, F = {}, welcomeMode = null;
let D = { tx: [], budgets: [], accounts: [], snaps: [], profile: [] };

/* ---------- settings (kept on this device) ---------- */
const S = (() => { try { return JSON.parse(localStorage.getItem('shaft.s')) || {}; } catch { return {}; } })();
const setS = (k, v) => { S[k] = v; try { localStorage.setItem('shaft.s', JSON.stringify(S)); } catch {} };

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let CUR = 'UGX', DEC = 0;                          // set from the user's profile
function setCur(c) { CUR = c || 'UGX'; try { DEC = new Intl.NumberFormat('en', { style: 'currency', currency: CUR }).resolvedOptions().maximumFractionDigits; } catch { DEC = 2; } }
const money = n => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('en', { minimumFractionDigits: DEC, maximumFractionDigits: DEC });
const firstName = () => ((D.profile[0] || {}).name || '').trim().split(' ')[0];
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const weekStart = d => addDays(d, -((d.getDay() + 6) % 7));
const today = () => ymd(new Date());
const fmtD = s => parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const tot = (list, type) => list.filter(t => t.type === type).reduce((s, t) => s + t.amount, 0);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const normTags = s => [...new Set(String(s).split(',').map(x => x.trim().toLowerCase()).filter(Boolean))].join(',');
const sorted = list => [...list].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 4500); }

/* ---------- local storage (IndexedDB) ---------- */
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('shaft', 3);
  r.onupgradeneeded = () => KINDS.forEach(k => { if (!r.result.objectStoreNames.contains(k)) r.result.createObjectStore(k, { keyPath: 'id' }); });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const st = (k, m) => db.transaction(k, m).objectStore(k);
const getAll = k => wrap(st(k, 'readonly').getAll());
const put = (k, o) => wrap(st(k, 'readwrite').put(o));
const remove = (k, id) => wrap(st(k, 'readwrite').delete(id));
async function load() {
  waiting = 0;
  for (const k of KINDS) { const a = await getAll(k); if (k !== 'snaps') waiting += a.filter(x => x.pending).length; D[k] = a.filter(x => !x.deleted); }
  setCur(D.profile[0] && D.profile[0].currency);
}
const refresh = async () => { await load(); render(); };
async function softDelete(kind, id) { const o = D[kind].find(x => x.id === id); if (o) await put(kind, { ...o, deleted: true, pending: true }); }

/* ---------- sync ---------- */
async function sync() {
  if (syncing || !navigator.onLine || (NATIVE && !SERVER_URL)) return;
  syncing = true; paintStatus();
  try {
    const sent = {}, changes = {};
    for (const k of KINDS) {
      const p = (await getAll(k)).filter(x => x.pending);
      sent[k] = new Map(p.map(x => [x.id, !!x.deleted]));
      changes[k] = p.map(({ pending, ...x }) => x);
    }
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) });
    const j = await res.json();
    if (!res.ok || !j.ok) throw new Error(j.error || res.status);
    for (const k of KINDS) {
      const keep = new Set();                       // records changed on the phone while syncing
      for (const x of await getAll(k)) {
        if (x.pending && (!sent[k].has(x.id) || sent[k].get(x.id) !== !!x.deleted)) keep.add(x.id); else await remove(k, x.id);
      }
      for (const x of j.data[k]) if (!keep.has(x.id)) await put(k, { ...x, deleted: false, pending: false });
    }
  } catch (e) { console.warn('Sync failed, will retry:', e.message || e); }
  syncing = false; await refresh();
}

/* ---------- budget logic ---------- */
function win(b, ref = new Date()) {
  if (b.period === 'custom') return [b.start, b.end];
  if (b.period === 'weekly') { const s = weekStart(ref); return [ymd(s), ymd(addDays(s, 6))]; }
  return [ymd(new Date(ref.getFullYear(), ref.getMonth(), 1)), ymd(new Date(ref.getFullYear(), ref.getMonth() + 1, 0))];
}
const spent = (b, s, e) => D.tx.filter(t => t.type === 'expense' && t.category === b.category &&
  (!b.subcategory || t.subcategory === b.subcategory) && t.date >= s && t.date <= e).reduce((a, t) => a + t.amount, 0);
function carry(b) {                                  // unused money from earlier periods
  if (!b.rollover || b.period === 'custom') return 0;
  const cur = win(b)[0]; let c = 0, ref = parse(b.start);
  for (let i = 0; i < 600; i++) {
    const [s, e] = win(b, ref); if (s >= cur) break;
    c = Math.max(0, b.amount + c - spent(b, s, e));
    ref = b.period === 'weekly' ? addDays(ref, 7) : new Date(ref.getFullYear(), ref.getMonth() + 1, 1);
  }
  return c;
}
function info(b) {
  const [s, e] = win(b), sp = spent(b, s, e), cr = carry(b), cap = b.amount + cr, left = cap - sp, pct = cap > 0 ? sp / cap : 0;
  const cls = pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : 'ok';
  const when = b.period === 'weekly' ? `Weekly, ${fmtD(s)} to ${fmtD(e)}` :
    b.period === 'monthly' ? 'Monthly, ' + parse(s).toLocaleString('en', { month: 'long' }) : `${fmtD(s)} to ${fmtD(e)}`;
  return { b, sp, cr, cap, left, pct, cls, when, txt: { ok: 'On track', warn: 'Near limit', over: 'Over budget' }[cls],
           label: b.category + (b.subcategory ? ' / ' + b.subcategory : '') };
}
const alertsHtml = () => D.budgets.map(info).filter(i => i.cls !== 'ok').map(i => i.cls === 'over'
  ? `<div class="banner over"><b>${esc(i.label)}</b> is over budget by ${money(-i.left)}.</div>`
  : `<div class="banner"><b>${esc(i.label)}</b> has used ${Math.round(i.pct * 100)}% of its budget. ${money(i.left)} left.</div>`).join('');
function budgetToast(t) {
  const hit = D.budgets.filter(b => b.category === t.category && (!b.subcategory || b.subcategory === t.subcategory)).map(info).find(i => i.cls !== 'ok');
  if (hit) toast(hit.cls === 'over' ? `${hit.label} is over budget by ${money(-hit.left)}.` : `${hit.label} has used ${Math.round(hit.pct * 100)}% of its budget.`);
}

/* ---------- net worth and forecast ---------- */
const cashBal = () => tot(D.tx, 'income') - tot(D.tx, 'expense');
const accSum = k => D.accounts.filter(a => a.kind === k).reduce((s, a) => s + a.value, 0);
const netWorth = () => cashBal() + accSum('asset') - accSum('liability');
async function snapshot() {
  if (!D.tx.length && !D.accounts.length) return;
  const ex = D.snaps.find(s => s.date === today());
  await put('snaps', { id: ex ? ex.id : uuid(), date: today(), net: netWorth(), deleted: false, pending: true });
  await load();
}
const afterChange = async () => { await load(); await snapshot(); render(); };

function forecast() {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth(), dim = new Date(y, m + 1, 0).getDate(), day = n.getDate();
  const key = (yy, mm) => { const d = new Date(yy, mm, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const short = (yy, mm) => new Date(yy, mm, 1).toLocaleString('en', { month: 'short' });
  const upTo = date => D.tx.filter(t => t.date <= date).reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0);
  const sumK = (k, type) => tot(D.tx.filter(t => t.date.startsWith(k)), type);
  const first = D.tx.reduce((a, t) => t.date < a ? t.date : a, '9999-99');
  const past = [1, 2, 3].map(i => key(y, m - i)).filter(k => k >= first.slice(0, 7));
  const cur = key(y, m), incSo = sumK(cur, 'income'), expSo = sumK(cur, 'expense');
  const avgI = past.length ? past.reduce((s, k) => s + sumK(k, 'income'), 0) / past.length : incSo;
  const avgE = past.length ? past.reduce((s, k) => s + sumK(k, 'expense'), 0) / past.length : expSo / day * dim;
  const now = upTo('9999-99-99');
  let bal = now + (Math.max(incSo, avgI) - incSo) - (Math.max(expSo, avgE) - expSo);
  const pts = [];
  for (let i = 4; i >= 1; i--) pts.push({ l: short(y, m - i), v: upTo(key(y, m - i) + '-31') });
  pts.push({ l: 'Now', v: now }, { l: 'End', v: bal });
  for (let i = 1; i <= 3; i++) { bal += avgI - avgE; pts.push({ l: short(y, m + i), v: bal }); }
  return { pts, end: pts[5].v, in3: pts[8].v, avgI, avgE };
}

/* ---------- charts (plain SVG, work offline) ---------- */
function donut(items) {
  const total = items.reduce((s, i) => s + i.v, 0); let off = 25;
  const seg = items.map((i, n) => { const p = i.v / total * 100;
    const c = `<circle r="15.9155" cx="21" cy="21" fill="none" stroke="${PAL[n % PAL.length]}" stroke-width="7" stroke-dasharray="${p.toFixed(2)} ${(100 - p).toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"/>`;
    off -= p; return c; }).join('');
  return `<svg viewBox="0 0 42 42" class="donut" role="img" aria-label="Spending by category">${seg}</svg>`;
}
function bars() {
  const n = new Date(), ms = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(n.getFullYear(), n.getMonth() - i, 1), k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, L = D.tx.filter(t => t.date.startsWith(k));
    ms.push({ l: d.toLocaleString('en', { month: 'short' }), i: tot(L, 'income'), e: tot(L, 'expense') });
  }
  const max = Math.max(1, ...ms.map(m => Math.max(m.i, m.e))), h = v => Math.round(v / max * 100);
  const g = ms.map((m, x) => { const X = 14 + x * 52;
    return `<rect x="${X}" y="${110 - h(m.i)}" width="18" height="${h(m.i)}" fill="#20a7c5"/><rect x="${X + 20}" y="${110 - h(m.e)}" width="18" height="${h(m.e)}" fill="#0f326a"/><text x="${X + 19}" y="126" text-anchor="middle" font-size="10" fill="#52638a">${m.l}</text>`; }).join('');
  return `<svg viewBox="0 0 330 134" class="chart" role="img" aria-label="Income and expenses by month">${g}</svg>
    <p class="legend2"><i class="sw" style="background:#20a7c5"></i>Income<i class="sw" style="background:#0f326a"></i>Expenses</p>`;
}
function line(pts, dash) {
  const W = 330, H = 140, L = 12, R = 12, T = 14, B = 26, vs = pts.map(p => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs); if (hi === lo) { hi += 1; lo -= 1; }
  const x = i => L + i * (W - L - R) / Math.max(1, pts.length - 1), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const P = (a, from) => a.map((p, i) => `${x(from + i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const cut = dash == null ? pts.length - 1 : dash;
  const zero = lo < 0 && hi > 0 ? `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#d3def2"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Trend line">${zero}
    <polyline points="${P(pts.slice(0, cut + 1), 0)}" fill="none" stroke="#1c4cba" stroke-width="2.5"/>
    ${dash != null ? `<polyline points="${P(pts.slice(cut), cut)}" fill="none" stroke="#1c4cba" stroke-width="2.5" stroke-dasharray="5 4"/>` : ''}
    ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="3" fill="#0f326a"/><text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#52638a">${esc(p.l)}</text>`).join('')}</svg>`;
}

/* ---------- views ---------- */
function rangeDates() {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  switch (S.range) {
    case 'last': return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
    case '90': return [ymd(addDays(n, -89)), ymd(n)];
    case 'year': return [`${y}-01-01`, `${y}-12-31`];
    case 'all': return ['0000-01-01', '9999-12-31'];
    default: return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  }
}
const chips = (cur, list, act) => `<div class="chips">${list.map(([k, l]) => `<button class="chip ${cur === k ? 'on' : ''}" data-act="${act}" data-v="${k}">${l}</button>`).join('')}</div>`;

function homeView() {
  const [f, t] = rangeDates(), L = D.tx.filter(x => x.date >= f && x.date <= t), inc = tot(L, 'income'), exp = tot(L, 'expense');
  const by = {}; L.filter(x => x.type === 'expense').forEach(x => by[x.category] = (by[x.category] || 0) + x.amount);
  const items = Object.entries(by).map(([l, v]) => ({ l, v })).sort((a, b) => b.v - a.v);
  const chart = S.chart || 'donut';
  const catBody = !items.length ? '<p class="empty">No spending in this period.</p>' : chart === 'donut'
    ? `<div class="cat-wrap">${donut(items)}<div class="legend">${items.map((i, n) => `<div><i class="sw" style="background:${PAL[n % PAL.length]}"></i><span>${esc(i.l)}</span><span>${Math.round(i.v / exp * 100)}%</span></div>`).join('')}</div></div>`
    : items.map(i => `<div class="bar"><div><span>${esc(i.l)}</span><span>${money(i.v)}</span></div><div class="track"><i style="width:${i.v / items[0].v * 100}%"></i></div></div>`).join('');
  const fc = forecast(), hasData = D.tx.length > 0;
  const recent = sorted(D.tx).slice(0, 15);
  return `<p class="hello">Hello, ${esc(firstName())}</p>${chips(S.range || 'month', [['month', 'This month'], ['last', 'Last month'], ['90', '90 days'], ['year', 'This year'], ['all', 'All time']], 'range')}
  <section class="hero"><p class="label">Balance</p><p class="big">${CUR} ${money(inc - exp)}</p>
    <div class="split"><div><p class="label">Total income</p><p class="in">${money(inc)}</p></div><div><p class="label">Total expenses</p><p>${money(exp)}</p></div></div></section>
  ${alertsHtml()}
  <section class="card"><div class="row"><h2>Spending by category</h2><div class="seg"><button class="${chart === 'donut' ? 'on' : ''}" data-act="chart" data-v="donut">Pie</button><button class="${chart === 'bars' ? 'on' : ''}" data-act="chart" data-v="bars">Bars</button></div></div>${catBody}</section>
  <section class="card"><h2>Spending trend, last 6 months</h2>${bars()}</section>
  <section class="card"><h2>Cash flow forecast</h2>${hasData ? `${line(fc.pts, 4)}
    <p class="label">Solid line is your balance so far. The dashed line is the projection, based on your average of the last few months (income ${money(fc.avgI)}, expenses ${money(fc.avgE)} per month).</p>
    <p>At this pace you will end this month with <b>${CUR} ${money(fc.end)}</b> and reach <b>${CUR} ${money(fc.in3)}</b> in three months.</p>` : '<p class="empty">Add transactions to see a forecast.</p>'}</section>
  <section><h2>Recent</h2><ul class="list">${recent.length ? recent.map(t => `<li><div class="what"><b>${esc(t.category)}${t.subcategory ? ' / ' + esc(t.subcategory) : ''}</b><span>${esc(t.date)}${t.tags ? ' · ' + esc(t.tags.split(',').join(', ')) : ''}${t.note ? ' · ' + esc(t.note) : ''}</span></div>${t.pending ? '<i class="wait" title="Waiting to sync"></i>' : ''}<span class="amt ${t.type}">${t.type === 'income' ? '+' : '-'}${money(t.amount)}</span><button class="x" data-act="delTx" data-v="${esc(t.id)}" aria-label="Delete">×</button></li>`).join('') : '<li class="empty">Tap + to add your first transaction.</li>'}</ul></section>`;
}

function budgetsView() {
  const infos = D.budgets.map(info), mode = S.mode || 'standard';
  const hint = { standard: 'Each budget shows how much you have used and how much is left.',
    zero: 'Give every shilling of income a job until nothing is left unassigned.',
    envelope: 'Each category is an envelope with a fixed allowance. When it is empty, stop spending from it.' }[mode];
  let zero = '';
  if (mode === 'zero') {
    const n = new Date(), dim = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
    const inc = tot(D.tx.filter(t => t.date.startsWith(today().slice(0, 7))), 'income');
    const asg = D.budgets.reduce((s, b) => s + (b.period === 'weekly' ? b.amount * dim / 7 : b.amount), 0), un = inc - asg;
    zero = `<section class="card"><div class="split"><div><p class="label">Income this month</p><b>${money(inc)}</b></div><div><p class="label">Assigned to budgets</p><b>${money(asg)}</b></div></div>
      <div class="banner ${Math.abs(un) < 1 ? '' : un < 0 ? 'over' : ''}" style="${Math.abs(un) < 1 ? 'border-left-color:#1c4cba;background:#dce8fb' : ''}">${Math.abs(un) < 1 ? 'All income is assigned.' : un > 0 ? `<b>${money(un)}</b> is not assigned yet. Add or raise a budget.` : `Budgets exceed income by <b>${money(-un)}</b>.`}</div></section>`;
  }
  const row = i => `<button class="card line" data-act="editBudget" data-v="${esc(i.b.id)}"><div class="row"><b>${esc(i.label)}</b><span class="tag ${i.cls}">${i.txt}</span></div>
    <p class="label">${esc(i.when)}</p><div class="track"><i class="${i.cls}" style="width:${Math.min(100, i.pct * 100)}%"></i></div>
    <div class="row"><span>Spent ${money(i.sp)} of ${money(i.cap)}</span><b class="${i.left < 0 ? 'neg' : ''}">${i.left < 0 ? 'Over by ' + money(-i.left) : money(i.left) + ' left'}</b></div>
    ${i.cr ? `<p class="label">Includes ${money(i.cr)} carried over</p>` : ''}</button>`;
  const tile = i => `<button class="tile ${i.cls}" data-act="editBudget" data-v="${esc(i.b.id)}"><span class="label">${esc(i.label)}</span><b class="rem ${i.left < 0 ? 'neg' : ''}">${money(Math.max(i.left, 0))}</b>
    <span class="label">${i.left < 0 ? 'Over by ' + money(-i.left) : 'left of ' + money(i.cap)}</span><div class="track"><i class="${i.cls}" style="width:${Math.min(100, i.pct * 100)}%"></i></div></button>`;
  const body = !infos.length ? '<p class="empty">No budgets yet. Add one to see what is left in each category.</p>'
    : mode === 'envelope' ? `<div class="tiles">${infos.map(tile).join('')}</div>` : `<div class="stack">${infos.map(row).join('')}</div>`;
  return `<div class="row"><h2>Budgets</h2><button class="btn" data-act="addBudget">New budget</button></div>
    <div class="seg wide">${[['standard', 'Standard'], ['zero', 'Zero-based'], ['envelope', 'Envelope']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="mode" data-v="${k}">${l}</button>`).join('')}</div>
    <p class="hint">${hint}</p>${zero}${alertsHtml()}${body}`;
}

const R = { from: ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: today(), type: 'all', cat: 'all', tag: '' };
const filt = () => sorted(D.tx.filter(t => t.date >= R.from && t.date <= R.to && (R.type === 'all' || t.type === R.type) &&
  (R.cat === 'all' || t.category === R.cat) && (!R.tag || (t.tags || '').split(',').includes(R.tag))));
function reportsView() {
  const L = filt(), inc = tot(L, 'income'), exp = tot(L, 'expense');
  const cats = [...new Set(D.tx.map(t => t.category))].sort();
  const by = {}; L.filter(t => t.type === 'expense').forEach(t => by[t.category] = (by[t.category] || 0) + t.amount);
  return `<h2>Custom report</h2>
  <section class="card"><div class="filters">
    <label>From<input type="date" data-r="from" value="${R.from}"></label><label>To<input type="date" data-r="to" value="${R.to}"></label>
    <label>Type<select data-r="type">${[['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']].map(([k, l]) => `<option value="${k}" ${R.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Category<select data-r="cat"><option value="all">All</option>${cats.map(c => `<option ${R.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label style="grid-column:1/3">Tag<input data-r="tag" placeholder="Leave blank for all tags" value="${esc(R.tag)}"></label></div></section>
  <section class="card"><div class="split"><div><p class="label">Income</p><b>${money(inc)}</b></div><div><p class="label">Expenses</p><b>${money(exp)}</b></div></div>
    <div class="split"><div><p class="label">Net</p><b class="${inc - exp < 0 ? 'neg' : ''}">${money(inc - exp)}</b></div><div><p class="label">Transactions</p><b>${L.length}</b></div></div>
    <div class="actions"><button class="ghost" data-act="csv">Export CSV</button><button class="primary" data-act="pdf">Export PDF</button></div></section>
  ${Object.keys(by).length ? `<section class="card"><h2>Expenses by category</h2>${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="bar"><div><span>${esc(c)}</span><span>${money(v)}</span></div><div class="track"><i style="width:${v / exp * 100}%"></i></div></div>`).join('')}</section>` : ''}
  <section class="card scroll"><table class="tbl"><thead><tr><th>Date</th><th>Category</th><th>Tags</th><th>Amount</th></tr></thead><tbody>
    ${L.slice(0, 200).map(t => `<tr><td>${esc(t.date)}</td><td>${esc(t.category)}${t.subcategory ? '<br><span class="label">' + esc(t.subcategory) + '</span>' : ''}</td><td>${esc((t.tags || '').split(',').join(', '))}</td><td>${t.type === 'income' ? '+' : '-'}${money(t.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing matches these filters.</td></tr>'}
  </tbody></table>${L.length > 200 ? '<p class="hint">Showing the latest 200. Exports include every match.</p>' : ''}</section>`;
}

function wealthView() {
  const cash = cashBal(), as = accSum('asset'), li = accSum('liability');
  const sn = [...D.snaps].sort((a, b) => a.date.localeCompare(b.date)).slice(-10).map(s => ({ l: s.date.slice(5), v: s.net }));
  return `<section class="hero"><p class="label">Net worth</p><p class="big">${CUR} ${money(netWorth())}</p>
    <div class="split"><div><p class="label">Assets</p><p class="in">${money(cash + as)}</p></div><div><p class="label">Liabilities</p><p>${money(li)}</p></div></div></section>
  <section class="card"><h2>Net worth over time</h2>${sn.length > 1 ? line(sn) : '<p class="empty">The trend appears once your net worth has been recorded on two different days.</p>'}</section>
  <div class="row"><h2>Accounts</h2><button class="btn" data-act="addAcct">Add account</button></div>
  <section class="card"><div class="row"><span>Tracked cash (income minus expenses)</span><b>${money(cash)}</b></div></section>
  ${D.accounts.length ? `<div class="stack">${D.accounts.map(a => `<button class="card line" data-act="editAcct" data-v="${esc(a.id)}"><div class="row"><b>${esc(a.name)}</b><span class="tag ${a.kind === 'liability' ? 'warn' : ''}">${a.kind === 'asset' ? 'Asset' : 'Liability'}</span></div><b>${CUR} ${money(a.value)}</b></button>`).join('')}</div>`
    : '<p class="empty">Add savings, mobile money, property or loans to track your net worth.</p>'}`;
}

function paintStatus() {
  const s = $('#status');
  s.className = 'status ' + (!navigator.onLine ? '' : waiting ? 'pending' : 'online');
  s.textContent = syncing ? 'Syncing...' : !navigator.onLine ? (waiting ? `Offline, ${waiting} waiting` : 'Offline') : waiting ? `${waiting} waiting, tap to sync` : 'Synced';
}
function render() {
  $('#view').innerHTML = { home: homeView, budgets: budgetsView, reports: reportsView, wealth: wealthView }[view]();
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
  paintStatus();
  const nm = ((D.profile[0] || {}).name || '?').trim(); $('#avatar').textContent = (nm[0] || '?').toUpperCase();
  if (!D.profile.length) { if (welcomeMode !== 'required') showWelcome(false); }
  else if (welcomeMode === 'required') { $('#welcome').hidden = true; welcomeMode = null; }
}

/* ---------- forms ---------- */
const sheet = h => { $('#sheetBody').innerHTML = h; $('#sheet').hidden = false; };
const closeSheet = () => { $('#sheet').hidden = true; };
const actions = (save, del) => `<div class="actions"><button type="button" class="ghost" data-act="close">Cancel</button>${del ? `<button type="button" class="ghost danger" data-act="${del}">Delete</button>` : ''}<button type="button" class="primary" data-act="${save}">Save</button></div>`;
function fillSubs(type, cat) {
  const s = new Set(CATS[type][cat] || []);
  D.tx.filter(t => t.type === type && t.category === cat && t.subcategory).forEach(t => s.add(t.subcategory));
  $('#subs').innerHTML = [...s].map(x => `<option value="${esc(x)}">`).join('');
}
function fillCats() {
  $('#fCat').innerHTML = Object.keys(CATS[F.type]).map(c => `<option>${esc(c)}</option>`).join('');
  fillSubs(F.type, $('#fCat').value);
  document.querySelectorAll('.toggle button').forEach(b => b.classList.toggle('on', b.dataset.v === F.type));
}
function openTx() {
  F = { type: 'expense' };
  sheet(`<div class="toggle"><button type="button" data-act="type" data-v="expense" class="on">Expense</button><button type="button" data-act="type" data-v="income">Income</button></div>
    <label>Amount (${CUR})<input id="fAmt" type="number" inputmode="decimal" min="1" step="any"></label>
    <label>Category<select id="fCat"></select></label>
    <label>Subcategory<input id="fSub" list="subs" maxlength="40" placeholder="Optional"></label><datalist id="subs"></datalist>
    <label>Date<input id="fDate" type="date" value="${today()}"></label>
    <label>Tags<input id="fTags" maxlength="200" placeholder="Optional, separated by commas"></label>
    <label>Note<input id="fNote" maxlength="255" placeholder="Optional"></label>${actions('saveTx')}`);
  fillCats(); $('#fAmt').focus();
}
async function saveTx() {
  const amount = parseFloat($('#fAmt').value); if (!(amount > 0)) { $('#fAmt').focus(); return; }
  const t = { id: uuid(), type: F.type, amount, category: $('#fCat').value, subcategory: $('#fSub').value.trim(), tags: normTags($('#fTags').value),
              note: $('#fNote').value.trim(), date: $('#fDate').value || today(), deleted: false, pending: true };
  await put('tx', t); closeSheet(); await afterChange(); if (t.type === 'expense') budgetToast(t); sync();
}
async function delTx(id) { if (!confirm('Delete this transaction?')) return; await softDelete('tx', id); await afterChange(); sync(); }

function openBudget(id) {
  const b = D.budgets.find(x => x.id === id) || { period: 'monthly', rollover: false, category: 'Food' }; F = { id: id || null, old: id ? b : null };
  sheet(`<h2>${id ? 'Edit budget' : 'New budget'}</h2>
    <label>Category<select id="bCat">${Object.keys(CATS.expense).map(c => `<option ${c === b.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label>Subcategory<input id="bSub" list="subs" maxlength="40" placeholder="Optional, blank covers the whole category" value="${esc(b.subcategory || '')}"></label><datalist id="subs"></datalist>
    <label>Amount (${CUR})<input id="bAmt" type="number" inputmode="decimal" min="1" step="any" value="${b.amount || ''}"></label>
    <label>Period<select id="bPer">${['weekly', 'monthly', 'custom'].map(p => `<option value="${p}" ${p === b.period ? 'selected' : ''}>${p[0].toUpperCase() + p.slice(1)}</option>`).join('')}</select></label>
    <div id="bCustom" class="two" ${b.period === 'custom' ? '' : 'hidden'}><label>Start<input id="bStart" type="date" value="${b.period === 'custom' ? b.start : today()}"></label><label>End<input id="bEnd" type="date" value="${b.end || ''}"></label></div>
    <label class="check"><input id="bRoll" type="checkbox" ${b.rollover ? 'checked' : ''} ${b.period === 'custom' ? 'disabled' : ''}> Carry unused money into the next period</label>
    ${actions('saveBudget', id && 'delBudget')}`);
  fillSubs('expense', $('#bCat').value);
}
async function saveBudget() {
  const period = $('#bPer').value, amount = parseFloat($('#bAmt').value), old = F.old;
  if (!(amount > 0)) { $('#bAmt').focus(); return; }
  let start, end = null;
  if (period === 'custom') { start = $('#bStart').value; end = $('#bEnd').value; if (!start || !end || end < start) { toast('Enter a start date and an end date that is not earlier.'); return; } }
  else start = (old && old.period === period && old.start) || win({ period })[0];
  await put('budgets', { id: F.id || uuid(), category: $('#bCat').value, subcategory: $('#bSub').value.trim(), amount, period, start, end,
                         rollover: period !== 'custom' && $('#bRoll').checked, deleted: false, pending: true });
  closeSheet(); await refresh(); sync();
}
async function delBudget() { if (!confirm('Delete this budget?')) return; await softDelete('budgets', F.id); closeSheet(); await refresh(); sync(); }

function openAcct(id) {
  const a = D.accounts.find(x => x.id === id) || { kind: 'asset' }; F = { id: id || null };
  sheet(`<h2>${id ? 'Edit account' : 'New account'}</h2>
    <label>Name<input id="aName" maxlength="60" placeholder="For example Savings, Mobile money, Loan" value="${esc(a.name || '')}"></label>
    <label>Kind<select id="aKind"><option value="asset" ${a.kind === 'asset' ? 'selected' : ''}>Asset (you own it)</option><option value="liability" ${a.kind === 'liability' ? 'selected' : ''}>Liability (you owe it)</option></select></label>
    <label>Current value (${CUR})<input id="aVal" type="number" inputmode="decimal" min="0" step="any" value="${a.value ?? ''}"></label>
    ${actions('saveAcct', id && 'delAcct')}`);
}
async function saveAcct() {
  const name = $('#aName').value.trim(), value = parseFloat($('#aVal').value);
  if (!name) { $('#aName').focus(); return; } if (!(value >= 0)) { $('#aVal').focus(); return; }
  await put('accounts', { id: F.id || uuid(), name, kind: $('#aKind').value, value, deleted: false, pending: true });
  closeSheet(); await afterChange(); sync();
}
async function delAcct() { if (!confirm('Delete this account?')) return; await softDelete('accounts', F.id); closeSheet(); await afterChange(); sync(); }

/* ---------- export ---------- */
function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function exportCSV() {
  const q = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['Date', 'Type', 'Category', 'Subcategory', 'Tags', 'Note', 'Amount']].concat(filt().map(t => [t.date, t.type, t.category, t.subcategory, t.tags, t.note, t.amount]));
  download(`shaft-report-${R.from}-to-${R.to}.csv`, new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
}
function makePDF(lines) {                                  // small self-contained PDF writer (Courier, A4)
  const W = 595, H = 842, M = 40, per = Math.floor((H - 2 * M) / 14), pages = [];
  for (let i = 0; i < lines.length; i += per) pages.push(lines.slice(i, i + per));
  const e = s => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  let out = '%PDF-1.4\n'; const offs = [];
  const add = s => { offs.push(out.length); out += `${offs.length} 0 obj\n${s}\nendobj\n`; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
  pages.forEach((ls, i) => {
    const s = `BT /F1 10 Tf 14 TL ${M} ${H - M} Td\n${ls.map(l => `(${e(l)}) Tj T*`).join('\n')}\nET`;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  const x = out.length;
  out += `xref\n0 ${offs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${offs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}
function exportPDF() {
  const L = filt(), inc = tot(L, 'income'), exp = tot(L, 'expense'), fit = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
  const lines = ['SHAFT REPORT', `Period: ${R.from} to ${R.to}`, `Type: ${R.type}   Category: ${R.cat}   Tag: ${R.tag || 'any'}`, `Created: ${today()}`, '',
    `Income:   ${CUR} ${money(inc)}`, `Expenses: ${CUR} ${money(exp)}`, `Net:      ${CUR} ${money(inc - exp)}`, `Entries:  ${L.length}`, '', 'Expenses by category'];
  const by = {}; L.filter(t => t.type === 'expense').forEach(t => by[t.category] = (by[t.category] || 0) + t.amount);
  Object.entries(by).sort((a, b) => b[1] - a[1]).forEach(([c, v]) => lines.push(`  ${fit(c, 30)}${money(v).padStart(14)}`));
  lines.push('', `${fit('Date', 11)}${fit('Type', 8)}${fit('Category / sub', 26)}${fit('Tags', 15)}${'Amount'.padStart(14)}`, '-'.repeat(74));
  L.forEach(t => lines.push(`${fit(t.date, 11)}${fit(t.type, 8)}${fit(t.category + (t.subcategory ? '/' + t.subcategory : ''), 26)}${fit(t.tags, 15)}${money(t.amount).padStart(14)}`));
  download(`shaft-report-${R.from}-to-${R.to}.pdf`, makePDF(lines));
}

/* ---------- first-run profile ---------- */
const COUNTRIES = Object.fromEntries(('Uganda:UGX|Kenya:KES|Tanzania:TZS|Rwanda:RWF|Burundi:BIF|South Sudan:SSP|DR Congo:CDF|Ethiopia:ETB|Somalia:SOS|Nigeria:NGN|Ghana:GHS|South Africa:ZAR|Zambia:ZMW|Zimbabwe:USD|Malawi:MWK|Mozambique:MZN|Botswana:BWP|Namibia:NAD|Angola:AOA|Sudan:SDG|Egypt:EGP|Morocco:MAD|Tunisia:TND|Algeria:DZD|Senegal:XOF|Ivory Coast:XOF|Cameroon:XAF|United States:USD|Canada:CAD|Mexico:MXN|Brazil:BRL|Argentina:ARS|United Kingdom:GBP|Ireland:EUR|France:EUR|Germany:EUR|Italy:EUR|Spain:EUR|Netherlands:EUR|Switzerland:CHF|Sweden:SEK|Norway:NOK|Denmark:DKK|Poland:PLN|Turkey:TRY|Russia:RUB|Ukraine:UAH|United Arab Emirates:AED|Saudi Arabia:SAR|Qatar:QAR|Israel:ILS|India:INR|Pakistan:PKR|Bangladesh:BDT|Sri Lanka:LKR|China:CNY|Japan:JPY|South Korea:KRW|Singapore:SGD|Malaysia:MYR|Indonesia:IDR|Philippines:PHP|Thailand:THB|Vietnam:VND|Australia:AUD|New Zealand:NZD').split('|').map(x => x.split(':')));
const CURRENCIES = Object.fromEntries(('UGX:Ugandan shilling|KES:Kenyan shilling|TZS:Tanzanian shilling|RWF:Rwandan franc|BIF:Burundian franc|SSP:South Sudanese pound|CDF:Congolese franc|ETB:Ethiopian birr|SOS:Somali shilling|NGN:Nigerian naira|GHS:Ghanaian cedi|ZAR:South African rand|ZMW:Zambian kwacha|MWK:Malawian kwacha|MZN:Mozambican metical|BWP:Botswana pula|NAD:Namibian dollar|AOA:Angolan kwanza|SDG:Sudanese pound|EGP:Egyptian pound|MAD:Moroccan dirham|TND:Tunisian dinar|DZD:Algerian dinar|XOF:West African CFA franc|XAF:Central African CFA franc|USD:US dollar|CAD:Canadian dollar|MXN:Mexican peso|BRL:Brazilian real|ARS:Argentine peso|GBP:British pound|EUR:Euro|CHF:Swiss franc|SEK:Swedish krona|NOK:Norwegian krone|DKK:Danish krone|PLN:Polish zloty|TRY:Turkish lira|RUB:Russian ruble|UAH:Ukrainian hryvnia|AED:UAE dirham|SAR:Saudi riyal|QAR:Qatari riyal|ILS:Israeli shekel|INR:Indian rupee|PKR:Pakistani rupee|BDT:Bangladeshi taka|LKR:Sri Lankan rupee|CNY:Chinese yuan|JPY:Japanese yen|KRW:South Korean won|SGD:Singapore dollar|MYR:Malaysian ringgit|IDR:Indonesian rupiah|PHP:Philippine peso|THB:Thai baht|VND:Vietnamese dong|AUD:Australian dollar|NZD:New Zealand dollar').split('|').map(x => x.split(':')));

function showWelcome(edit) {
  const p = D.profile[0] || {}; welcomeMode = edit ? 'edit' : 'required';
  const w = $('#welcome'); w.hidden = false;
  w.innerHTML = `<form id="pform" class="wcard" novalidate>
    <span class="logo"><img src="logo.jpeg" alt="Shaft"></span>
    <h2>${edit ? 'Your profile' : 'Welcome to Shaft'}</h2>
    <p class="hint">${edit ? 'Changing the currency only changes the label. Existing amounts are not converted.' : 'Tell us a little about you to get started. All three fields are required.'}</p>
    <label>Full name<input id="pName" maxlength="60" autocomplete="name" value="${esc(p.name || '')}"></label>
    <label>Country<input id="pCountry" list="countries" maxlength="60" autocomplete="country-name" placeholder="Start typing your country" value="${esc(p.country || '')}"></label>
    <datalist id="countries">${Object.keys(COUNTRIES).map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <label>Currency<select id="pCur"><option value="">Choose a currency</option>${Object.entries(CURRENCIES).map(([c, n]) => `<option value="${c}" ${c === p.currency ? 'selected' : ''}>${c} - ${esc(n)}</option>`).join('')}</select></label>
    <p id="pErr" class="err" role="alert"></p>
    <div class="actions">${edit ? '<button type="button" class="ghost" data-act="closeWelcome">Cancel</button>' : ''}<button type="submit" class="primary">${edit ? 'Save' : 'Continue'}</button></div></form>`;
  $('#pName').focus();
}
async function saveProfile() {
  const name = $('#pName').value.trim(), country = $('#pCountry').value.trim(), currency = $('#pCur').value, err = $('#pErr');
  const bad = (m, id) => { err.textContent = m; $(id).focus(); };
  if (!name) return bad('Enter your name.', '#pName');
  if (!country) return bad('Enter your country.', '#pCountry');
  if (!currency) return bad('Choose your currency.', '#pCur');
  const old = D.profile[0];
  await put('profile', { id: old ? old.id : uuid(), name, country, currency, deleted: false, pending: true });
  $('#welcome').hidden = true; welcomeMode = null; await load(); render(); sync();
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const v = el.dataset.v, a = {
    tab: () => { view = v; render(); scrollTo(0, 0); }, range: () => { setS('range', v); render(); }, chart: () => { setS('chart', v); render(); },
    mode: () => { setS('mode', v); render(); }, add: openTx, addBudget: () => openBudget(), addAcct: () => openAcct(),
    editBudget: () => openBudget(v), editAcct: () => openAcct(v), delTx: () => delTx(v), type: () => { F.type = v; fillCats(); },
    saveTx, saveBudget, delBudget, saveAcct, delAcct, csv: exportCSV, pdf: exportPDF, close: closeSheet, sync, profile: () => showWelcome(true),
    closeWelcome: () => { $('#welcome').hidden = true; welcomeMode = null; }
  }[el.dataset.act];
  if (a) a();
});
document.addEventListener('change', e => {
  const t = e.target, k = t.dataset.r;
  if (k) { R[k] = k === 'tag' ? t.value.trim().toLowerCase() : t.value; render(); return; }
  if (t.id === 'fCat') fillSubs(F.type, t.value);
  if (t.id === 'bCat') fillSubs('expense', t.value);
  if (t.id === 'bPer') { $('#bCustom').hidden = t.value !== 'custom'; $('#bRoll').disabled = t.value === 'custom'; }
});

document.addEventListener('submit', e => { if (e.target.id === 'pform') { e.preventDefault(); saveProfile(); } });
document.addEventListener('input', e => {
  if (e.target.id !== 'pCountry') return;
  const c = COUNTRIES[Object.keys(COUNTRIES).find(k => k.toLowerCase() === e.target.value.trim().toLowerCase())];
  if (c) $('#pCur').value = c;                      // suggest the local currency
});

(async function init() {
  db = await open(); await load();
  if ((D.tx.length || D.accounts.length) && !D.snaps.some(s => s.date === today())) await snapshot();
  render(); addEventListener('online', sync); addEventListener('offline', paintStatus); sync();
  if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
