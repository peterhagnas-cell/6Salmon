import { api } from './api.js';
import { loadSettings, saveSettings, projects, newId } from './store.js';
import { prepareImage } from './images.js';
import { speechSupported, startDictation } from './speech.js';
import { renderDocument, renderDocumentText, esc } from './document.js';
import { computePurchase, roomAreas, formatNumber } from '../shared/quantities.js';
import { calculateQuote, validateDocument, kr, TAX_RULES } from '../shared/invoice.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const state = {
  settings: loadSettings(),
  config: { demo: false, emailEnabled: false, accessCodeRequired: false },
  project: null,
  tab: 'overview',
  busy: {},
  draft: newDraft(),
  stopDictation: null,
};

function newDraft() {
  const s = loadSettings();
  return { images: [], description: '', includeTools: s.includeTools, location: s.location,
    measurements: { length: '', width: '', height: '', doors: '', windows: '' }, extraMeasures: '' };
}

// ---------- helpers ----------
function toast(msg, type = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast no-print ${type}`;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, type === 'error' ? 6000 : 3000);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (o[keys[i]] === undefined || o[keys[i]] === null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[keys[i]];
  }
  o[keys.at(-1)] = value;
}
function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function readInput(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'number') return el.value === '' ? '' : Number(el.value.replace(',', '.'));
  return el.value;
}
const isBusiness = () => state.settings.mode === 'business';
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso, days) => {
  const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + Number(days || 0)); return d.toISOString().slice(0, 10);
};
const btn = (label, action, { cls = '', busy = false, attrs = '' } = {}) => `<button type="button" class="btn ${cls}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}>${busy ? '<span class="spinner" aria-hidden="true"></span>' : ''}${label}</button>`;

let saveTimer;
function saveProjectSoon() {
  clearTimeout(saveTimer);
  const p = state.project;
  saveTimer = setTimeout(() => p && projects.save(p), 400);
}
function saveSettingsNow() { saveSettings(state.settings); }

// ---------- routing ----------
function parseRoute() {
  const h = location.hash.replace(/^#/, '') || '/';
  const parts = h.split('/').filter(Boolean);
  if (parts[0] === 'new') return { name: 'new' };
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 'p' && parts[1]) return { name: 'project', id: parts[1], tab: parts[2] };
  return { name: 'home' };
}

async function render() {
  const route = parseRoute();
  document.querySelectorAll('.bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === route.name));
  $('#mode-private').setAttribute('aria-pressed', String(!isBusiness()));
  $('#mode-business').setAttribute('aria-pressed', String(isBusiness()));
  if (state.stopDictation && route.name !== 'new') { state.stopDictation(); state.stopDictation = null; }

  if (route.name === 'home') view.innerHTML = await renderHome();
  else if (route.name === 'new') view.innerHTML = renderNew();
  else if (route.name === 'settings') view.innerHTML = renderSettings();
  else if (route.name === 'project') {
    if (!state.project || state.project.id !== route.id) {
      state.project = await projects.get(route.id);
      if (!state.project) { location.hash = '#/'; return; }
    }
    state.tab = route.tab || 'overview';
    if (state.tab === 'quote' && !isBusiness()) state.tab = 'overview';
    view.innerHTML = renderProject(state.project);
    if (state.tab === 'quote') updateQuoteSummary();
  }
}

// ---------- views: home ----------
async function renderHome() {
  const list = await projects.list();
  const intro = `<div class="card">
    <h1>Fota. Beskriv. Fixa.</h1>
    <p class="muted">Ta några bilder på rummet och berätta vad du vill göra. Byggkompis tar fram inköpslista med spill inräknat,
    hittar butiker och priser nära dig och visar arbetet steg för steg.${isBusiness() ? ' I företagsläget gör du offert och faktura direkt.' : ''}</p>
    <a class="btn primary block" href="#/new">📷 Starta nytt jobb</a>
  </div>`;
  if (!list.length) {
    return `${intro}<div class="empty muted"><div class="icon">🧰</div><p>Inga projekt än.</p></div>`;
  }
  return `${intro}<h2>Dina projekt</h2><div class="projects">${list.map((p) => {
    const q = p.plan?.questions?.length || 0;
    const thumb = p.images?.[0]?.thumb;
    return `<a class="card project-card" href="#/p/${p.id}">
      ${thumb ? `<img src="${thumb}" alt="">` : '<div class="ph">🏠</div>'}
      <div class="grow"><div style="font-weight:700">${esc(p.plan?.job_title || p.description?.slice(0, 60) || 'Projekt')}</div>
      <div class="small muted">${new Date(p.updatedAt || p.createdAt).toLocaleDateString('sv-SE')} · ${p.plan?.materials?.length || 0} material</div>
      ${q ? `<span class="pill warn">${q} frågor att svara på</span>` : ''}${p.prices ? ' <span class="pill ok">Priser hämtade</span>' : ''}</div>
    </a>`;
  }).join('')}</div>`;
}

// ---------- views: new job ----------
const QUICK = ['Måla om väggarna', 'Måla taket', 'Lägga nytt golv', 'Tapetsera', 'Byta kakel', 'Laga hål i väggen',
  'Byta blandare', 'Sätta upp lister', 'Bygga altan', 'Byta innerdörr'];

function photosGrid(images, { removable = true, addAction = 'pick-photos', captionPrefix = '' } = {}) {
  return `<div class="photos">
    ${images.map((img, i) => `<div class="photo"><img src="${img.thumb}" alt="Bild ${i + 1}">
      ${img.caption ? `<div class="cap">${esc(img.caption)}</div>` : ''}
      ${removable ? `<button type="button" class="remove" data-action="remove-photo" data-index="${i}" aria-label="Ta bort bild ${i + 1}">×</button>` : ''}</div>`).join('')}
    <label class="add-photo" data-caption="${esc(captionPrefix)}"><span><strong>+</strong>Ta foto<br>eller välj</span>
      <input class="visually-hidden" type="file" accept="image/*" multiple data-action="${addAction}" data-caption="${esc(captionPrefix)}"></label>
  </div>`;
}

function measurementInputs(prefix, m) {
  const f = (key, label, hint) => `<div class="field"><label for="${prefix}-${key}">${label}</label>
    <input id="${prefix}-${key}" type="number" inputmode="decimal" step="0.01" min="0" data-type="number" data-bind-draft="measurements.${key}" value="${esc(m[key])}">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  return `<div class="grid3">${f('length', 'Längd (m)')}${f('width', 'Bredd (m)')}${f('height', 'Takhöjd (m)')}
    ${f('doors', 'Antal dörrar')}${f('windows', 'Antal fönster')}</div>
    <div id="areas" class="small muted"></div>`;
}

function areasText(m) {
  if (!(m.length && m.width && m.height)) return 'Fyll i längd, bredd och takhöjd så räknas ytorna ut.';
  const a = roomAreas(m);
  return `Golv/tak: <strong>${formatNumber(a.floor_m2)} m²</strong> · Väggar (minus dörrar/fönster): <strong>${formatNumber(a.walls_m2)} m²</strong> · Golvlister: <strong>${formatNumber(a.skirting_m)} m</strong>`;
}

function renderNew() {
  const d = state.draft;
  const busy = state.busy.analyze;
  if (busy) {
    return `<div class="card loading"><div class="big-spinner"></div><h2>Analyserar bilderna…</h2>
      <p class="muted" id="loading-msg">AI:n tittar på ytor, mått och skick. Det tar oftast 20–60 sekunder.</p></div>`;
  }
  return `
  <h1>Nytt jobb</h1>
  <section class="card">
    <h2>1. Fota rummet</h2>
    <p class="small muted">Ta 2–4 bilder från olika håll. Lägg gärna en tumstock eller ett A4-papper i bild som skala.</p>
    ${photosGrid(d.images)}
  </section>
  <section class="card">
    <h2>2. Vad vill du göra?</h2>
    <div class="mic">
      <textarea id="desc" data-bind-draft="description" placeholder="T.ex. ”Jag vill måla om sovrummet i en ljusgrå kulör och laga hålen efter tavlorna.”">${esc(d.description)}</textarea>
      ${speechSupported ? `<button type="button" class="btn-mic ${state.stopDictation ? 'recording' : ''}" data-action="dictate" aria-label="${state.stopDictation ? 'Stoppa inspelning' : 'Prata in beskrivning'}">${state.stopDictation ? '■' : '🎤'}</button>` : ''}
    </div>
    ${speechSupported ? '' : '<p class="hint">Tips: använd tangentbordets mikrofon för att prata in text.</p>'}
    <div class="row" style="margin-top:8px">${QUICK.map((q) => `<button type="button" class="btn small" data-action="quick" data-text="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  </section>
  <details class="card" ${d.measurements.length ? 'open' : ''}>
    <summary>📏 Mått (valfritt – ger exaktare mängder)</summary>
    <div>${measurementInputs('m', d.measurements)}
    <div class="field" style="margin-top:10px"><label for="extra">Övriga mått eller detaljer</label>
      <input id="extra" type="text" data-bind-draft="extraMeasures" value="${esc(d.extraMeasures)}" placeholder="T.ex. ”nisch 1,2 × 0,6 m, fönsterbänk ska också målas”"></div></div>
  </details>
  <section class="card">
    <h2>3. Önskemål</h2>
    <label class="check"><input type="checkbox" data-bind-draft="includeTools" ${d.includeTools ? 'checked' : ''}> Ta med verktyg i listan (inte bara material)</label>
    <div class="field" style="margin-top:12px"><label for="loc">Ort eller postnummer (för butiker och priser)</label>
      <div class="row"><input id="loc" class="grow" style="flex:1" type="text" data-bind-draft="location" value="${esc(d.location)}" placeholder="T.ex. Uppsala">
      ${btn('📍 Min position', 'geolocate-draft', { cls: 'small', busy: state.busy.geo })}</div></div>
  </section>
  ${btn('✨ Analysera och skapa plan', 'analyze', { cls: 'primary block', attrs: d.images.length ? '' : 'disabled' })}
  ${d.images.length ? '' : '<p class="hint" style="text-align:center">Lägg till minst en bild för att fortsätta.</p>'}`;
}

// ---------- views: project ----------
function tabButton(id, label, count = 0) {
  return `<button type="button" role="tab" aria-selected="${state.tab === id}" data-action="tab" data-tab="${id}">${label}${count ? `<span class="count">${count}</span>` : ''}</button>`;
}

function renderProject(p) {
  const plan = p.plan;
  if (!plan) return '<div class="card">Projektet saknar plan.</div>';
  const tabs = `<div class="tabs" role="tablist">
    ${tabButton('overview', 'Översikt', plan.questions?.length || 0)}
    ${tabButton('shopping', 'Inköpslista')}
    ${tabButton('prices', 'Priser')}
    ${tabButton('steps', 'Arbetssteg')}
    ${isBusiness() ? tabButton('quote', 'Offert/Faktura') : ''}
  </div>`;
  const head = `<div style="margin-bottom:10px"><h1>${esc(plan.job_title)}</h1>
    <div class="row small">
      <span class="pill ${plan.difficulty === 'Kräver fackman' ? 'warn' : 'accent'}">${esc(plan.difficulty)}</span>
      <span class="pill">⏱ ca ${formatNumber(isBusiness() ? plan.estimated_hours : plan.diy_hours, 1)} h${isBusiness() ? '' : ' (gör-det-själv)'}</span>
      ${plan.deduction !== 'Inget' ? `<span class="pill ok">${esc(plan.deduction)}-avdrag möjligt</span>` : ''}
      <span class="pill">Säkerhet: ${esc(plan.confidence)}</span>
    </div></div>`;
  const body = {
    overview: renderOverview, shopping: renderShopping, prices: renderPrices, steps: renderSteps, quote: renderQuote,
  }[state.tab](p);
  return head + tabs + body;
}

function renderOverview(p) {
  const plan = p.plan;
  const answers = p.pendingAnswers || {};
  const questions = plan.questions || [];
  const qHtml = questions.map((q) => {
    let input;
    if (q.kind === 'choice' && q.options.length) {
      input = `<div class="opts">${q.options.map((o) => `<button type="button" data-action="answer-choice" data-q="${esc(q.id)}" data-value="${esc(o)}" aria-pressed="${answers[q.id] === o}">${esc(o)}</button>`).join('')}</div>`;
    } else if (q.kind === 'photo') {
      const n = p.images.filter((im) => im.caption === q.question).length;
      input = `<label class="btn small"><input class="visually-hidden" type="file" accept="image/*" multiple data-action="add-project-photo" data-caption="${esc(q.question)}">📷 ${n ? `Bild tillagd (${n}) – lägg till fler` : 'Lägg till bild'}</label>`;
    } else {
      input = `<input type="${q.kind === 'number' ? 'number' : 'text'}" ${q.kind === 'number' ? 'inputmode="decimal"' : ''} data-bind="pendingAnswers.${esc(q.id)}" value="${esc(answers[q.id] || '')}" placeholder="Ditt svar">`;
    }
    return `<div class="question"><div style="font-weight:600">${esc(q.question)}</div><div class="why">${esc(q.why)}</div>${input}</div>`;
  }).join('');

  return `
  ${questions.length ? `<section class="card"><h2>AI:n behöver veta lite mer</h2>
    <p class="small muted">Svara på det du kan – planen och mängderna blir exaktare.</p>${qHtml}
    <div class="field"><label for="extra-info">Något mer att lägga till?</label>
    <input id="extra-info" type="text" data-bind="pendingAnswers._extra" value="${esc(answers._extra || '')}" placeholder="T.ex. mått du har mätt upp"></div>
    ${btn('🔄 Uppdatera förslaget', 'refine', { cls: 'primary block', busy: state.busy.refine })}</section>` : ''}
  <section class="card"><h2>Sammanfattning</h2><p>${esc(plan.summary)}</p>
    ${plan.trades.length ? `<p class="small muted">Yrken: ${plan.trades.map(esc).join(', ')}</p>` : ''}
    <h3>Det här ser AI:n på bilderna</h3><ul>${plan.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
    <h3>Mått som används</h3>
    <table class="data"><tbody>${plan.measurements.map((m) => `<tr><td>${esc(m.label)}</td><td class="num"><strong>${formatNumber(m.value)} ${esc(m.unit)}</strong></td>
      <td><span class="pill ${m.source === 'användarens_mått' ? 'ok' : 'warn'}">${{ användarens_mått: 'uppmätt', uppskattat_från_bild: 'uppskattat', standardantagande: 'antagande' }[m.source]}</span></td></tr>`).join('')}</tbody></table>
  </section>
  ${plan.regulations.length || plan.safety.length ? `<section class="notice">
    ${plan.regulations.length ? `<strong>Regler och behörighet</strong><ul>${plan.regulations.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    ${plan.safety.length ? `<strong>Säkerhet</strong><ul>${plan.safety.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}</section>` : ''}
  <section class="card"><h2>Bilder</h2>${photosGrid(p.images, { removable: false, addAction: 'add-project-photo' })}
    ${!questions.length ? `<div class="field" style="margin-top:12px"><label for="extra-info2">Ändra eller lägg till information</label>
      <input id="extra-info2" type="text" data-bind="pendingAnswers._extra" value="${esc(answers._extra || '')}" placeholder="T.ex. ”Byt till diagonal läggning”"></div>
      ${btn('🔄 Uppdatera förslaget', 'refine', { cls: 'block', busy: state.busy.refine })}` : ''}
  </section>
  <div class="row" style="justify-content:center">${btn('🗑 Ta bort projektet', 'delete-project', { cls: 'ghost danger small' })}</div>`;
}

function purchaseQty(m) {
  return m.packages ?? m.purchase_quantity;
}

function renderShopping(p) {
  const plan = p.plan;
  const bought = p.bought || {};
  const mats = plan.materials.map((m) => `<li class="${bought[m.id] ? 'done' : ''}">
    <div class="item-head"><input type="checkbox" style="width:22px;height:22px;accent-color:var(--accent);flex:none;margin-top:2px" data-action="toggle-bought" data-id="${esc(m.id)}" ${bought[m.id] ? 'checked' : ''} aria-label="Köpt: ${esc(m.name)}">
      <div class="grow"><div class="title">${esc(m.name)}</div>
      <div class="buy">${esc(m.purchase_label)}</div>
      <div class="small muted">${esc(m.spec)}</div>
      <div class="calc">${esc(m.calculation)} → ${formatNumber(m.net_quantity)} ${esc(m.unit)} + ${m.waste_percent} % spill = ${formatNumber(m.gross_quantity)} ${esc(m.unit)}</div>
      <label class="net">Ändra nettobehov <input type="number" inputmode="decimal" step="0.1" min="0" data-action="edit-net" data-id="${esc(m.id)}" value="${m.net_quantity}"> ${esc(m.unit)}</label></div></div></li>`).join('');
  const tools = plan.tools.length ? `<section class="card"><h2>Verktyg</h2><ul class="list">${plan.tools.map((t) => `<li class="${bought[t.id] ? 'done' : ''}">
    <div class="item-head"><input type="checkbox" style="width:22px;height:22px;accent-color:var(--accent)" data-action="toggle-bought" data-id="${esc(t.id)}" ${bought[t.id] ? 'checked' : ''} aria-label="Har: ${esc(t.name)}">
    <div class="grow"><div class="title">${esc(t.name)}</div><div class="small muted">${esc(t.purpose)}</div></div>
    <div>${t.essential ? '' : '<span class="pill">Bra att ha</span>'} ${t.rentable ? '<span class="pill accent">Kan hyras</span>' : ''}</div></div></li>`).join('')}</ul></section>` : '';
  return `<section class="card"><div class="row"><h2 class="grow" style="margin:0">Material</h2>
    ${btn('🖨 Skriv ut', 'print-shopping', { cls: 'small' })}${btn('📋 Kopiera', 'copy-shopping', { cls: 'small' })}</div>
    <p class="small muted" style="margin-top:6px">Spill är inräknat och mängderna är avrundade uppåt till hela förpackningar.</p>
    <ul class="list">${mats}</ul></section>${tools}`;
}

function priceRows(p) {
  const plan = p.plan;
  const rows = [...plan.materials];
  if (p.priceIncludeTools) rows.push(...plan.tools.map((t) => ({ ...t, unit: 'st', packages: 1, purchase_label: '1 st', spec: t.purpose })));
  return rows;
}

function priceAnalysis(p) {
  const report = p.prices?.report;
  if (!report) return null;
  const byId = Object.fromEntries(priceRows(p).map((r) => [r.id, r]));
  const storeTotals = new Map(report.stores.map((s) => [s.name, { store: s, total: 0, found: 0 }]));
  let cheapestTotal = 0; let covered = 0;
  const items = report.items.filter((it) => byId[it.item_id]).map((it) => {
    const row = byId[it.item_id];
    const n = purchaseQty(row) || 1;
    const offers = [...it.offers].sort((a, b) => a.price_sek - b.price_sek);
    offers.forEach((o) => {
      const st = storeTotals.get(o.store) || { store: { name: o.store, url: o.url }, total: 0, found: 0 };
      if (!st.counted?.has(it.item_id)) {
        st.total += o.price_sek * n; st.found += 1; st.counted = (st.counted || new Set()).add(it.item_id);
      }
      storeTotals.set(o.store, st);
    });
    if (offers[0]) { cheapestTotal += offers[0].price_sek * n; covered += 1; }
    return { row, n, offers };
  });
  return { items, stores: [...storeTotals.values()], cheapestTotal, covered, totalRows: priceRows(p).length };
}

function renderPrices(p) {
  const loc = p.location || state.settings.location || '';
  const a = priceAnalysis(p);
  const form = `<section class="card"><h2>Butiker och priser nära dig</h2>
    <div class="field"><label for="ploc">Ort eller postnummer</label>
      <div class="row"><input id="ploc" style="flex:1" type="text" data-bind="location" value="${esc(loc)}" placeholder="T.ex. Göteborg">
      ${btn('📍', 'geolocate-project', { cls: 'small', busy: state.busy.geo, attrs: 'aria-label="Använd min position"' })}</div></div>
    ${p.plan.tools.length ? `<label class="check"><input type="checkbox" data-bind="priceIncludeTools" ${p.priceIncludeTools ? 'checked' : ''}> Sök även priser på verktyg</label>` : ''}
    <div style="margin-top:12px">${btn(p.prices ? '🔄 Sök priser igen' : '🔎 Sök priser', 'find-prices', { cls: 'primary block', busy: state.busy.prices })}</div>
    <p class="hint">Söker på webben efter byggvaruhus och färgbutiker i området. Tar ca 30–120 sekunder.</p></section>`;
  if (state.busy.prices) {
    return `${form}<div class="card loading"><div class="big-spinner"></div><p>Söker butiker och jämför priser…</p></div>`;
  }
  if (!a) return form;

  const storeRows = a.stores.filter((s) => s.found).sort((x, y) => y.found - x.found || x.total - y.total).map((s) => `<tr>
    <td>${s.store.url ? `<a href="${esc(s.store.url)}" target="_blank" rel="noopener">${esc(s.store.name)}</a>` : esc(s.store.name)}${s.store.address ? `<div class="small muted">${esc(s.store.address)}</div>` : ''}</td>
    <td class="num">${s.found}/${a.totalRows}</td><td class="num">${kr(s.total, 0)}</td></tr>`).join('');

  const items = a.items.map(({ row, n, offers }) => `<li><div class="item-head"><div class="grow"><div class="title">${esc(row.name)}</div>
    <div class="small muted">Behov: ${esc(row.purchase_label || '')}</div></div></div>
    ${offers.length ? `<table class="data" style="margin-top:6px"><tbody>${offers.map((o, i) => `<tr class="${i === 0 ? 'best' : ''}">
      <td>${esc(o.store)}<div class="small muted">${o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.product)}</a>` : esc(o.product)}</div></td>
      <td class="num">${kr(o.price_sek, 0)}<div class="small muted">${esc(o.price_unit)}</div></td>
      <td class="num"><strong>${kr(o.price_sek * n, 0)}</strong><div class="small muted">× ${formatNumber(n)}</div></td></tr>`).join('')}</tbody></table>`
    : '<p class="small muted">Inget pris hittades.</p>'}</li>`).join('');

  return `${form}
  <section class="card"><h2>Billigast totalt: ${kr(a.cheapestTotal, 0)}</h2>
    <p class="small muted">Om du köper varje vara där den är billigast (${a.covered} av ${a.totalRows} rader hittades). Priser inkl. moms.</p>
    <table class="data"><thead><tr><th>Butik</th><th class="num">Rader</th><th class="num">Summa</th></tr></thead><tbody>${storeRows}</tbody></table>
  </section>
  <section class="card"><h2>Per vara</h2><ul class="list">${items}</ul></section>
  <p class="notice info small">${esc(p.prices.report.notes || '')} Priserna hämtades ${new Date(p.prices.fetchedAt).toLocaleString('sv-SE')} och kan ha ändrats – kontrollera i butik. Lagerstatus visas inte.</p>`;
}

function renderSteps(p) {
  const steps = p.plan.steps;
  const done = p.stepsDone || {};
  const n = steps.filter((s) => done[s.step]).length;
  const total = steps.reduce((s, x) => s + (x.duration_hours || 0), 0);
  return `<section class="card"><div class="row"><h2 class="grow" style="margin:0">Steg för steg</h2><span class="small muted">${n}/${steps.length} klara · ca ${formatNumber(total, 1)} h</span></div>
    <div class="progress" style="margin:10px 0"><div style="width:${steps.length ? (n / steps.length) * 100 : 0}%"></div></div>
    <ol class="steps">${steps.map((s) => `<li class="step ${done[s.step] ? 'done' : ''}">
      <div class="num">${done[s.step] ? '✓' : s.step}</div>
      <div class="grow"><h3>Steg ${s.step}: ${esc(s.title)}</h3><p>${esc(s.description)}</p>
      <div class="small muted">⏱ ca ${formatNumber(s.duration_hours, 1)} h</div>
      ${s.tips.length ? `<ul>${s.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <label class="check" style="margin-top:8px"><input type="checkbox" data-action="toggle-step" data-step="${s.step}" ${done[s.step] ? 'checked' : ''}> Klart</label></div></li>`).join('')}</ol></section>
    ${p.plan.safety.length ? `<section class="notice"><strong>Säkerhet</strong><ul>${p.plan.safety.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>` : ''}`;
}

// ---------- quote / invoice ----------
function cheapestPrice(p, id) {
  const it = p.prices?.report?.items.find((i) => i.item_id === id);
  if (!it || !it.offers.length) return 0;
  return Math.min(...it.offers.map((o) => o.price_sek));
}

function allocateNumber(docType) {
  const n = state.settings.nextNumbers[docType];
  state.settings.nextNumbers[docType] = n + 1;
  saveSettingsNow();
  return String(n);
}

function ensureQuote(p) {
  if (p.quote) return p.quote;
  const d = state.settings.defaults;
  p.quote = {
    docType: 'offert',
    numbers: { offert: allocateNumber('offert') },
    date: today(),
    pricingMode: 'hours',
    hours: p.plan.estimated_hours,
    hourlyRate: d.hourlyRate,
    fixedPriceExVat: '',
    fixedLaborSharePercent: 70,
    materialMarkupPercent: d.materialMarkupPercent,
    internalHourlyCost: d.internalHourlyCost,
    otherCostsExVat: 0,
    deduction: p.plan.deduction === 'Inget' ? 'none' : p.plan.deduction,
    buyers: 1,
    deductionSpaceLeft: '',
    customerType: 'private',
    reverseCharge: false,
    display: 'specified',
    includeScope: true,
    notes: '',
    customer: { name: '', address: '', email: '', personalNumber: '', propertyId: '', vatNumber: '', workAddress: '' },
    materials: p.plan.materials.map((m) => ({
      include: true, name: m.name, quantity: purchaseQty(m), unit: m.packages != null ? 'förp' : m.unit,
      unitCostExVat: Math.round((cheapestPrice(p, m.id) / (1 + TAX_RULES.vatRate)) * 100) / 100,
    })),
  };
  saveProjectSoon();
  return p.quote;
}

function quoteCalc(q) {
  return calculateQuote({
    ...q,
    materials: q.materials.filter((m) => m.include),
    deduction: q.customerType === 'company' ? 'none' : q.deduction,
    reverseCharge: q.customerType === 'company' && q.reverseCharge,
  });
}

function docData(p) {
  const q = p.quote;
  const calc = quoteCalc(q);
  const docType = q.docType;
  if (!q.numbers[docType]) { q.numbers[docType] = allocateNumber(docType); saveProjectSoon(); }
  const d = state.settings.defaults;
  return {
    docType, calc, number: q.numbers[docType], date: q.date,
    dueDate: addDays(q.date, docType === 'faktura' ? d.paymentDays : d.validDays),
    company: state.settings.company, customer: q.customer, display: q.display,
    jobTitle: p.plan.job_title, scope: q.includeScope ? p.plan.steps.map((s) => s.title) : [],
    notes: q.notes, lateInterest: d.lateInterest,
  };
}

function seg(path, value, options) {
  return `<div class="seg" role="group">${options.map(([v, label]) => `<button type="button" data-action="seg" data-path="${path}" data-value="${v}" aria-pressed="${String(value) === String(v)}">${label}</button>`).join('')}</div>`;
}

function qField(label, path, value, { type = 'text', hint = '', attrs = '' } = {}) {
  const id = `q-${path.replace(/\./g, '-')}`;
  const num = type === 'number';
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" ${num ? 'inputmode="decimal" step="any" data-type="number"' : ''} data-bind="${path}" value="${esc(value)}" ${attrs}>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
}

function renderQuote(p) {
  const q = ensureQuote(p);
  const c = q.customer;
  const company = state.settings.company;
  const mats = q.materials.map((m, i) => `<li class="mat-row">
    <label class="check" style="font-weight:500"><input type="checkbox" data-bind="quote.materials.${i}.include" ${m.include ? 'checked' : ''}> ${esc(m.name)}</label>
    <div class="mat-inputs"><label class="small">Antal (${esc(m.unit)})<input type="number" inputmode="decimal" step="any" data-type="number" data-bind="quote.materials.${i}.quantity" value="${esc(m.quantity)}"></label>
    <label class="small">Inköp/${esc(m.unit)} exkl. moms<input type="number" inputmode="decimal" step="any" data-type="number" data-bind="quote.materials.${i}.unitCostExVat" value="${esc(m.unitCostExVat)}"></label></div></li>`).join('');

  return `
  ${!company.name || !company.orgNumber ? '<div class="notice">Fyll i företagsuppgifter under <a href="#/settings">Inställningar</a> – de behövs på offerten och fakturan.</div>' : ''}
  <section class="card"><h2>Dokument</h2>
    <div class="row">${seg('quote.docType', q.docType, [['offert', 'Offert'], ['faktura', 'Faktura']])}
    <div class="grow"></div>${qField('Datum', 'quote.date', q.date, { type: 'date' })}</div>
  </section>
  <section class="card"><h2>Kund</h2>
    <div class="row" style="margin-bottom:12px">${seg('quote.customerType', q.customerType, [['private', 'Privatperson'], ['company', 'Företag']])}</div>
    <div class="grid2">${qField('Namn', 'quote.customer.name', c.name)}${qField('E-post', 'quote.customer.email', c.email, { type: 'email' })}</div>
    <div class="field"><label for="q-addr">Adress</label><textarea id="q-addr" style="min-height:64px" data-bind="quote.customer.address">${esc(c.address)}</textarea></div>
    ${qField('Arbetsplatsens adress (om annan)', 'quote.customer.workAddress', c.workAddress)}
    ${q.customerType === 'company' ? `${qField('Kundens momsreg.nr', 'quote.customer.vatNumber', c.vatNumber, { hint: 'T.ex. SE556677889901' })}
      <label class="check"><input type="checkbox" data-bind="quote.reverseCharge" ${q.reverseCharge ? 'checked' : ''}> Omvänd byggmoms (kunden är ett byggföretag)</label>`
    : `<div class="grid2">${qField('Personnummer (för ROT/RUT)', 'quote.customer.personalNumber', c.personalNumber, { hint: 'Sparas bara i din telefon.' })}
      ${qField('Fastighetsbeteckning / BRF org.nr + lgh', 'quote.customer.propertyId', c.propertyId, { hint: 'Krävs för ROT.' })}</div>`}
  </section>
  <section class="card"><h2>Pris</h2>
    <div class="row" style="margin-bottom:12px">${seg('quote.pricingMode', q.pricingMode, [['hours', 'Timmar × pris'], ['fixed', 'Fast totalsumma']])}</div>
    ${q.pricingMode === 'hours' ? `<div class="grid2">${qField('Arbetade/beräknade timmar', 'quote.hours', q.hours, { type: 'number', hint: `AI:ns uppskattning: ${formatNumber(p.plan.estimated_hours, 1)} h` })}
      ${qField('Timpris exkl. moms (kr)', 'quote.hourlyRate', q.hourlyRate, { type: 'number' })}</div>
      <h3>Material</h3><p class="small muted">Inköpspris exkl. moms per enhet${p.prices ? ' (förifyllt med lägsta hittade pris)' : ' – sök priser under fliken Priser för att förifylla'}.</p>
      <ul class="list">${mats}</ul>
      <div class="grid2" style="margin-top:12px">${qField('Påslag på material (%)', 'quote.materialMarkupPercent', q.materialMarkupPercent, { type: 'number', hint: 'Din marginal på materialet.' })}
      ${qField('Resor/övrigt exkl. moms (kr)', 'quote.otherCostsExVat', q.otherCostsExVat, { type: 'number' })}</div>`
    : `<div class="grid2">${qField('Totalsumma exkl. moms (kr)', 'quote.fixedPriceExVat', q.fixedPriceExVat, { type: 'number' })}
      ${qField('Andel arbete (%)', 'quote.fixedLaborSharePercent', q.fixedLaborSharePercent, { type: 'number', hint: 'Behövs för ROT/RUT – bara arbete ger avdrag.' })}</div>
      ${qField('Beräknade timmar (för din marginal)', 'quote.hours', q.hours, { type: 'number' })}`}
    ${qField('Din egen kostnad per timme (lön + sociala avgifter)', 'quote.internalHourlyCost', q.internalHourlyCost, { type: 'number', hint: 'Används bara för att räkna din marginal – syns aldrig för kunden.' })}
  </section>
  ${q.customerType === 'private' ? `<section class="card"><h2>Skatteavdrag</h2>
    ${seg('quote.deduction', q.deduction, [['none', 'Inget'], ['ROT', `ROT ${TAX_RULES.ROT.rate * 100} %`], ['RUT', `RUT ${TAX_RULES.RUT.rate * 100} %`]])}
    ${q.deduction !== 'none' ? `<div class="grid2" style="margin-top:12px">
      <div class="field"><label>Antal köpare som delar avdraget</label>${seg('quote.buyers', q.buyers, [[1, '1'], [2, '2']])}</div>
      ${qField('Kvarvarande avdragsutrymme (kr, valfritt)', 'quote.deductionSpaceLeft', q.deductionSpaceLeft, { type: 'number', hint: 'Kunden ser sitt utrymme på skatteverket.se.' })}</div>` : ''}
    <p class="hint">Regler ${TAX_RULES.year}: ROT 30 % (max 50 000 kr/person/år), RUT 50 % (max 75 000 kr/person/år inkl. ROT). Endast arbetskostnad.</p>
  </section>` : ''}
  <section class="card"><h2>Utseende</h2>
    ${seg('quote.display', q.display, [['specified', 'Specificera rader'], ['total', 'Visa bara totalsumma']])}
    <label class="check" style="margin-top:12px"><input type="checkbox" data-bind="quote.includeScope" ${q.includeScope ? 'checked' : ''}> Ta med arbetsbeskrivning (stegen) på offerten</label>
    <div class="field" style="margin-top:12px"><label for="q-notes">Övrig text</label><textarea id="q-notes" style="min-height:64px" data-bind="quote.notes" placeholder="T.ex. ”Priset förutsätter fri tillgång till lokalen.”">${esc(q.notes)}</textarea></div>
  </section>
  <section class="card" id="quote-summary"></section>
  <div class="row">${btn('👁 Förhandsgranska', 'preview-doc', { cls: 'primary grow' })}</div>`;
}

function updateQuoteSummary() {
  const box = $('#quote-summary');
  const p = state.project;
  if (!box || !p?.quote) return;
  const d = docData(p);
  const { calc } = d;
  const missing = validateDocument({ docType: d.docType, company: d.company, customer: d.customer, calc });
  const line = (l, v, cls = '') => `<div class="line ${cls}"><span>${l}</span><span>${v}</span></div>`;
  box.innerHTML = `<h2>${d.docType === 'faktura' ? 'Faktura' : 'Offert'} nr ${esc(d.number)}</h2>
    <div class="totals">
      ${line('Arbete exkl. moms', kr(calc.laborExVat))}
      ${line('Material exkl. moms', kr(calc.materialExVat))}
      ${calc.otherExVat ? line('Övrigt exkl. moms', kr(calc.otherExVat)) : ''}
      ${line(calc.reverseCharge ? 'Moms (omvänd)' : 'Moms 25 %', kr(calc.vat))}
      ${line('Totalt inkl. moms', kr(calc.totalIncVat))}
      ${calc.deduction ? line(`${calc.deductionType}-avdrag`, `−${kr(calc.deduction)}`, 'deduct') : ''}
      ${line('Kunden betalar', kr(calc.toPay, 0), 'big')}
    </div>
    <hr class="divider">
    <div class="small"><strong>Din marginal</strong> (visas inte för kunden): påslag material ${kr(calc.margin.materialMarkupAmount, 0)} ·
      bruttovinst ${kr(calc.margin.grossProfit, 0)} (${formatNumber(calc.margin.grossMarginPercent, 1)} %)</div>
    ${calc.warnings.map((w) => `<div class="notice" style="margin-top:10px">${esc(w)}</div>`).join('')}
    ${missing.length ? `<div class="notice" style="margin-top:10px">Saknas för en korrekt ${d.docType}:<ul>${missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}`;
}

function openOverlay(html) {
  const o = $('#overlay');
  o.innerHTML = html;
  o.hidden = false;
  document.body.style.overflow = 'hidden';
  o.querySelector('button')?.focus();
}
// Scale the A4-width document down to fit narrow phone screens (print is unaffected).
function fitPaper() {
  const paper = $('#doc-paper'); const inner = paper?.querySelector('.paper-inner');
  if (!inner) return;
  const scale = Math.min(1, paper.clientWidth / 800);
  inner.style.transform = scale < 1 ? `scale(${scale})` : '';
  paper.style.height = scale < 1 ? `${inner.offsetHeight * scale}px` : '';
}
window.addEventListener('resize', fitPaper);

function closeOverlay() {
  const o = $('#overlay');
  o.hidden = true; o.innerHTML = '';
  document.body.style.overflow = '';
}

function previewDoc() {
  const p = state.project;
  const d = docData(p);
  const canEmail = Boolean(d.customer.email);
  openOverlay(`<div class="sheet"><div class="actions">
      ${btn('🖨 Skriv ut / spara PDF', 'print')}
      ${btn(`✉️ Mejla${canEmail ? ` till ${esc(d.customer.email)}` : ''}`, 'email-doc', { cls: 'primary', busy: state.busy.email })}
      ${btn('Stäng', 'close-overlay', { cls: 'dark' })}</div>
    <div class="paper" id="doc-paper"><div class="paper-inner">${renderDocument(d)}</div></div></div>`);
  fitPaper();
}

async function emailDoc() {
  const p = state.project;
  const d = docData(p);
  const subject = `${d.docType === 'faktura' ? 'Faktura' : 'Offert'} ${d.number} – ${d.jobTitle}`;
  if (!d.customer.email) { toast('Ange kundens e-post under Kund först.', 'error'); return; }
  if (state.config.emailEnabled) {
    state.busy.email = true; previewDoc();
    try {
      await api.email({ to: d.customer.email, subject, html: renderDocument(d), text: renderDocumentText(d), replyTo: d.company.email || undefined });
      toast(`Skickat till ${d.customer.email}`);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.busy.email = false; previewDoc();
    }
  } else {
    // No SMTP on the server: open the user's own mail app with a text version.
    const href = `mailto:${encodeURIComponent(d.customer.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(renderDocumentText(d))}`;
    window.location.href = href;
    toast('Spara dokumentet som PDF (Skriv ut → Spara som PDF) och bifoga det i mejlet.');
  }
}

function shoppingText(p) {
  const lines = [`Inköpslista – ${p.plan.job_title}`, ''];
  p.plan.materials.forEach((m) => lines.push(`☐ ${m.name}: ${m.purchase_label}${m.spec ? ` (${m.spec})` : ''}`));
  if (p.plan.tools.length) {
    lines.push('', 'Verktyg:');
    p.plan.tools.forEach((t) => lines.push(`☐ ${t.name}${t.rentable ? ' (kan hyras)' : ''}`));
  }
  return lines.join('\n');
}

function printShopping() {
  const p = state.project;
  const rows = p.plan.materials.map((m) => `<tr><td style="padding:6px;border-bottom:1px solid #ddd;">☐</td><td style="padding:6px;border-bottom:1px solid #ddd;"><strong>${esc(m.name)}</strong><br><span style="color:#666;font-size:12px">${esc(m.spec)}</span></td><td style="padding:6px;border-bottom:1px solid #ddd;text-align:right;white-space:nowrap"><strong>${esc(m.purchase_label)}</strong></td></tr>`).join('');
  const tools = p.plan.tools.map((t) => `<tr><td style="padding:6px;border-bottom:1px solid #ddd;">☐</td><td style="padding:6px;border-bottom:1px solid #ddd;">${esc(t.name)}</td><td style="padding:6px;border-bottom:1px solid #ddd;text-align:right">${t.rentable ? 'kan hyras' : ''}</td></tr>`).join('');
  openOverlay(`<div class="sheet"><div class="actions">${btn('🖨 Skriv ut', 'print')}${btn('Stäng', 'close-overlay', { cls: 'dark' })}</div>
    <div class="paper"><div style="padding:28px;font-family:system-ui,sans-serif;font-size:14px">
    <h1 style="font-size:20px">Inköpslista: ${esc(p.plan.job_title)}</h1>
    <p style="color:#666">Spill inräknat, avrundat uppåt till hela förpackningar.</p>
    <table style="width:100%;border-collapse:collapse">${rows}</table>
    ${tools ? `<h2 style="font-size:16px;margin-top:20px">Verktyg</h2><table style="width:100%;border-collapse:collapse">${tools}</table>` : ''}
    </div></div></div>`);
}

// ---------- views: settings ----------
function sField(label, path, { type = 'text', hint = '', textarea = false } = {}) {
  const v = getPath(state.settings, path) ?? '';
  const id = `s-${path.replace(/\./g, '-')}`;
  const num = type === 'number';
  return `<div class="field"><label for="${id}">${label}</label>${textarea
    ? `<textarea id="${id}" style="min-height:64px" data-bind-settings="${path}">${esc(v)}</textarea>`
    : `<input id="${id}" type="${type}" ${num ? 'inputmode="decimal" step="any" data-type="number"' : ''} data-bind-settings="${path}" value="${esc(v)}">`}
    ${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
}

function renderSettings() {
  const s = state.settings;
  return `<h1>Inställningar</h1>
  <section class="card"><h2>Läge</h2>
    ${seg('settings.mode', s.mode, [['private', 'Privatperson'], ['business', 'Företag']])}
    <p class="hint">Företagsläget lägger till offert och faktura med ROT/RUT, moms och marginal.</p>
    <label class="check" style="margin-top:10px"><input type="checkbox" data-bind-settings="includeTools" ${s.includeTools ? 'checked' : ''}> Ta med verktyg som standard</label>
    ${sField('Standardort för prissökning', 'location')}
  </section>
  ${state.config.accessCodeRequired ? `<section class="card"><h2>Åtkomstkod</h2>${sField('Kod från den som driftar appen', 'accessCode', { type: 'password' })}</section>` : ''}
  <section class="card"><h2>Företagsuppgifter</h2>
    <div class="grid2">${sField('Företagsnamn', 'company.name')}${sField('Organisationsnummer', 'company.orgNumber')}</div>
    <div class="grid2">${sField('Momsreg.nr', 'company.vatNumber', { hint: 'SE + org.nr + 01' })}${sField('Telefon', 'company.phone', { type: 'tel' })}</div>
    ${sField('Adress', 'company.address', { textarea: true })}
    <div class="grid2">${sField('E-post', 'company.email', { type: 'email' })}${sField('Webbplats', 'company.website')}</div>
    <div class="grid3">${sField('Bankgiro', 'company.bankgiro')}${sField('Plusgiro', 'company.plusgiro')}${sField('IBAN', 'company.iban')}</div>
    <label class="check"><input type="checkbox" data-bind-settings="company.fSkatt" ${s.company.fSkatt ? 'checked' : ''}> Godkänd för F-skatt</label>
  </section>
  <section class="card"><h2>Standardvärden</h2>
    <div class="grid2">${sField('Timpris exkl. moms (kr)', 'defaults.hourlyRate', { type: 'number' })}${sField('Påslag material (%)', 'defaults.materialMarkupPercent', { type: 'number' })}</div>
    <div class="grid2">${sField('Egen kostnad per timme (kr)', 'defaults.internalHourlyCost', { type: 'number' })}${sField('Betalningsvillkor (dagar)', 'defaults.paymentDays', { type: 'number' })}</div>
    <div class="grid2">${sField('Offert giltig (dagar)', 'defaults.validDays', { type: 'number' })}${sField('Nästa fakturanummer', 'nextNumbers.faktura', { type: 'number' })}</div>
    ${sField('Text om dröjsmålsränta', 'defaults.lateInterest')}
  </section>
  <section class="card"><h2>Data</h2><p class="small muted">Projekt, bilder och kunduppgifter sparas bara i den här enheten. Bilder skickas till AI-tjänsten när du analyserar.</p>
    ${btn('Radera alla projekt och inställningar', 'wipe', { cls: 'danger' })}</section>
  <p class="small muted" style="text-align:center">AI-modell: ${esc(state.config.model || '–')}${state.config.demo ? ' (demoläge)' : ''}</p>`;
}

// ---------- actions ----------
async function addFiles(files, target, caption = '') {
  const list = [...files].slice(0, 8);
  for (const f of list) {
    try {
      const img = await prepareImage(f);
      target.push({ id: newId(), ...img, ...(caption ? { caption } : {}) });
    } catch (err) {
      toast(err.message, 'error');
    }
  }
}

async function geolocate() {
  if (!navigator.geolocation) throw new Error('Platstjänster stöds inte.');
  const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 10000, maximumAge: 600000 }))
    .catch(() => { throw new Error('Kunde inte hämta position. Skriv in orten i stället.'); });
  const { latitude, longitude } = pos.coords;
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&accept-language=sv&lat=${latitude}&lon=${longitude}`);
  if (!r.ok) throw new Error('Kunde inte slå upp orten. Skriv in den i stället.');
  const j = await r.json();
  const a = j.address || {};
  return a.city || a.town || a.village || a.municipality || a.county || '';
}

function measurementsPayload(d) {
  const m = {};
  for (const [k, v] of Object.entries(d.measurements)) if (v !== '' && v != null) m[k] = Number(v);
  if (m.length && m.width && m.height) Object.assign(m, roomAreas(m));
  if (d.extraMeasures) m.övrigt = d.extraMeasures;
  return m;
}

async function analyzeDraft() {
  const d = state.draft;
  if (!d.images.length) return;
  state.busy.analyze = true;
  render();
  try {
    const measurements = measurementsPayload(d);
    const res = await api.analyze({
      images: d.images.map(({ data, mediaType, caption }) => ({ data, mediaType, caption })),
      description: d.description, mode: state.settings.mode, includeTools: d.includeTools,
      location: d.location || undefined, measurements,
    });
    const project = {
      id: newId(), createdAt: Date.now(), description: d.description, images: d.images,
      includeTools: d.includeTools, location: d.location, measurements, plan: res.plan, answers: [],
      pendingAnswers: {}, bought: {}, stepsDone: {}, priceIncludeTools: false,
    };
    await projects.save(project);
    if (d.location) { state.settings.location = d.location; saveSettingsNow(); }
    state.project = project;
    state.draft = newDraft();
    state.busy.analyze = false;
    location.hash = `#/p/${project.id}`;
  } catch (err) {
    state.busy.analyze = false;
    render();
    toast(err.message, 'error');
  }
}

async function refine() {
  const p = state.project;
  const pending = p.pendingAnswers || {};
  const newAnswers = (p.plan.questions || []).filter((q) => q.kind !== 'photo' && pending[q.id] !== undefined && pending[q.id] !== '')
    .map((q) => ({ question: q.question, answer: String(pending[q.id]) }));
  const photoQs = (p.plan.questions || []).filter((q) => q.kind === 'photo' && p.images.some((im) => im.caption === q.question));
  photoQs.forEach((q) => newAnswers.push({ question: q.question, answer: 'Se bifogad bild med samma bildtext.' }));
  if (pending._extra) newAnswers.push({ question: 'Ytterligare information från användaren', answer: pending._extra });
  if (!newAnswers.length && !p.newPhotos) { toast('Svara på någon fråga eller lägg till en bild först.', 'error'); return; }
  state.busy.refine = true;
  render();
  try {
    const answers = [...(p.answers || []), ...newAnswers];
    const res = await api.analyze({
      images: p.images.slice(-8).map(({ data, mediaType, caption }) => ({ data, mediaType, caption })),
      description: p.description, mode: state.settings.mode, includeTools: p.includeTools,
      location: p.location || undefined, measurements: p.measurements,
      previousPlan: stripPlan(p.plan), answers,
    });
    p.plan = res.plan; p.answers = answers; p.pendingAnswers = {}; p.newPhotos = false;
    delete p.quote; // quantities may have changed
    await projects.save(p);
    toast('Förslaget är uppdaterat.');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.busy.refine = false;
    render();
  }
}

// Send the previous plan without the client-side computed fields.
function stripPlan(plan) {
  return { ...plan, materials: plan.materials.map(({ gross_quantity, packages, purchase_quantity, purchase_label, ...m }) => m) };
}

async function findPrices() {
  const p = state.project;
  const loc = (p.location || state.settings.location || '').trim();
  if (loc.length < 2) { toast('Ange ort eller postnummer.', 'error'); $('#ploc')?.focus(); return; }
  state.busy.prices = true;
  render();
  try {
    const items = priceRows(p).slice(0, 25).map((r) => ({
      id: r.id, name: r.name, spec: r.spec || '', unit: r.unit, package_label: r.package_label ?? null,
      purchase_label: r.purchase_label, search_term: r.search_term,
    }));
    const res = await api.prices({ location: loc, items });
    p.prices = { report: res.report, fetchedAt: res.fetchedAt, location: loc };
    state.settings.location = loc; saveSettingsNow();
    await projects.save(p);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.busy.prices = false;
    render();
  }
}

const actions = {
  'set-mode': (el) => { state.settings.mode = el.dataset.mode; saveSettingsNow(); render(); },
  tab: (el) => { location.hash = `#/p/${state.project.id}/${el.dataset.tab}`; },
  quick: (el) => {
    const ta = $('#desc');
    state.draft.description = `${state.draft.description ? `${state.draft.description.trimEnd()} ` : ''}${el.dataset.text}.`;
    ta.value = state.draft.description; ta.focus();
  },
  'remove-photo': (el) => { state.draft.images.splice(Number(el.dataset.index), 1); render(); },
  dictate: () => {
    if (state.stopDictation) { state.stopDictation(); state.stopDictation = null; render(); return; }
    try {
      state.stopDictation = startDictation($('#desc'), {
        onEnd: () => { state.stopDictation = null; if (parseRoute().name === 'new') render(); },
        onError: (m) => toast(m, 'error'),
      });
      render();
    } catch (err) { toast(err.message, 'error'); }
  },
  'geolocate-draft': async () => {
    state.busy.geo = true; render();
    try { state.draft.location = await geolocate(); } catch (err) { toast(err.message, 'error'); }
    state.busy.geo = false; render();
  },
  'geolocate-project': async () => {
    state.busy.geo = true; render();
    try { state.project.location = await geolocate(); saveProjectSoon(); } catch (err) { toast(err.message, 'error'); }
    state.busy.geo = false; render();
  },
  analyze: analyzeDraft,
  refine,
  'find-prices': findPrices,
  'answer-choice': (el) => {
    const p = state.project;
    p.pendingAnswers = p.pendingAnswers || {};
    p.pendingAnswers[el.dataset.q] = el.dataset.value;
    saveProjectSoon(); render();
  },
  'toggle-bought': (el) => { const p = state.project; p.bought = p.bought || {}; p.bought[el.dataset.id] = el.checked; saveProjectSoon(); render(); },
  'toggle-step': (el) => { const p = state.project; p.stepsDone = p.stepsDone || {}; p.stepsDone[el.dataset.step] = el.checked; saveProjectSoon(); render(); },
  'delete-project': async () => {
    if (!confirm('Ta bort projektet? Det går inte att ångra.')) return;
    await projects.remove(state.project.id); state.project = null; location.hash = '#/';
  },
  'print-shopping': printShopping,
  'copy-shopping': async () => {
    const text = shoppingText(state.project);
    try {
      if (navigator.share) await navigator.share({ title: 'Inköpslista', text });
      else { await navigator.clipboard.writeText(text); toast('Inköpslistan är kopierad.'); }
    } catch { /* user cancelled */ }
  },
  seg: (el) => {
    const { path, value } = el.dataset;
    const v = /^\d+$/.test(value) ? Number(value) : value;
    if (path.startsWith('settings.')) {
      setPath(state.settings, path.slice(9), v); saveSettingsNow();
    } else {
      setPath(state.project, path, v); saveProjectSoon();
    }
    render();
  },
  'preview-doc': previewDoc,
  print: () => window.print(),
  'close-overlay': closeOverlay,
  'email-doc': emailDoc,
  wipe: async () => {
    if (!confirm('Radera alla projekt, bilder och inställningar på den här enheten?')) return;
    await projects.clear(); localStorage.clear();
    state.settings = loadSettings(); state.project = null; state.draft = newDraft();
    toast('All data raderad.'); location.hash = '#/'; render();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const action = el.dataset?.action;
  if (action === 'pick-photos') {
    await addFiles(el.files, state.draft.images); render(); return;
  }
  if (action === 'add-project-photo') {
    const p = state.project;
    await addFiles(el.files, p.images, el.dataset.caption || '');
    p.newPhotos = true; await projects.save(p); render();
    toast('Bilden är tillagd. Tryck ”Uppdatera förslaget” när du är klar.');
    return;
  }
  if (action === 'toggle-bought' || action === 'toggle-step') { actions[action](el); return; }
  if (action === 'edit-net') {
    const p = state.project;
    const m = p.plan.materials.find((x) => x.id === el.dataset.id);
    const v = Number(String(el.value).replace(',', '.'));
    if (m && Number.isFinite(v) && v >= 0) {
      Object.assign(m, { net_quantity: v, calculation: 'Ändrat manuellt' }, computePurchase({ ...m, net_quantity: v }));
      delete p.quote;
      saveProjectSoon(); render();
    }
    return;
  }
  if (el.type === 'checkbox') handleBind(el);
});

function handleBind(el) {
  if (el.dataset.bindDraft) {
    setPath(state.draft, el.dataset.bindDraft, readInput(el));
    if (el.dataset.bindDraft.startsWith('measurements.')) { const a = $('#areas'); if (a) a.innerHTML = areasText(state.draft.measurements); }
  } else if (el.dataset.bindSettings) {
    setPath(state.settings, el.dataset.bindSettings, readInput(el));
    saveSettingsNow();
  } else if (el.dataset.bind && state.project) {
    setPath(state.project, el.dataset.bind, readInput(el));
    saveProjectSoon();
    if (el.dataset.bind.startsWith('quote.')) {
      if (el.type === 'checkbox' && el.dataset.bind === 'quote.reverseCharge') render();
      else updateQuoteSummary();
    }
  }
}

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.type === 'checkbox' || el.dataset?.action) return;
  if (el.dataset?.bindDraft || el.dataset?.bindSettings || el.dataset?.bind) handleBind(el);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#overlay').hidden) closeOverlay();
});

window.addEventListener('hashchange', () => { closeOverlay(); render(); window.scrollTo(0, 0); });

// After render on the new-job page, show computed areas.
const observer = new MutationObserver(() => { const a = $('#areas'); if (a && !a.innerHTML) a.innerHTML = areasText(state.draft.measurements); });
observer.observe(view, { childList: true });

async function init() {
  try {
    state.config = await api.config();
    if (state.config.demo) {
      const b = $('#banner');
      b.textContent = 'Demoläge: servern har ingen API-nyckel, så analyser och priser är exempeldata.';
      b.hidden = false;
    }
  } catch { /* offline: keep defaults */ }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
