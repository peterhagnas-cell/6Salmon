// Byggkompis – kalkyl, offert, ÄTA och fakturaunderlag för hantverksföretag.
import { api } from './api.js';
import { loadSettings, saveSettings, projects, newId } from './store.js';
import { prepareImage, prepareLogo } from './images.js';
import { speechSupported, startDictation } from './speech.js';
import { renderDocument, shareMessage, invoiceText, esc, fmtDate } from './document.js';
import { roomAreas, formatNumber } from '../shared/quantities.js';
import { calculateDocument, validateDocument, missingDeductionDetails, priceLine, toCsv, kr, LINE_KINDS } from '../shared/invoice.js';
import { linesFromPlan, priceListForAI } from '../shared/pricing.js';
import { validOrgNumber, validPersonalNumber } from '../shared/validate.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const state = {
  settings: loadSettings(),
  config: { demo: false, emailEnabled: false, accessCodeRequired: false },
  project: null,
  route: { name: 'home' },
  busy: {},
  draft: newDraft(),
  stopDictation: null,
  pollTimer: null,
};

function newDraft() {
  return { images: [], description: '', customerName: '', workAddress: '',
    measurements: { length: '', width: '', height: '', doors: '', windows: '' }, extraMeasures: '' };
}

// ---------- small helpers ----------
const today = () => new Date().toLocaleDateString('sv-SE');
const addDays = (iso, days) => {
  const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + Number(days || 0)); return d.toLocaleDateString('sv-SE');
};
// Numbers in inputs are shown with Swedish decimal comma.
const numVal = (v) => (v === '' || v === null || v === undefined ? '' : String(v).replace('.', ','));
const btn = (label, action, { cls = '', busy = false, attrs = '' } = {}) => `<button type="button" class="btn ${cls}" data-action="${action}" ${busy ? 'disabled' : ''} ${attrs}>${busy ? '<span class="spinner" aria-hidden="true"></span>' : ''}${label}</button>`;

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
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

function readInput(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'number') {
    if (el.value.trim() === '') return '';
    const n = Number(el.value.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : '';
  }
  return el.value;
}

// Simple string hash (FNV-1a) to notice when a sent document has changed.
function fingerprint(obj) {
  const s = JSON.stringify(obj);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

let saveTimer;
function saveProjectSoon() {
  clearTimeout(saveTimer);
  const p = state.project;
  saveTimer = setTimeout(() => p && projects.save(p), 300);
}
const saveSettingsNow = () => saveSettings(state.settings);

const STATUS = {
  draft: ['Utkast', ''],
  sent: ['Skickad – väntar på kund', 'accent'],
  viewed: ['Öppnad av kunden', 'accent'],
  signed: ['Godkänd', 'ok'],
  declined: ['Avböjd', 'warn'],
  withdrawn: ['Återkallad', ''],
  expired: ['Utgången', 'warn'],
};
const statusPill = (s) => `<span class="pill ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || esc(s)}</span>`;
const isOpen = (s) => s === 'sent' || s === 'viewed';

// ---------- project model & calculations ----------
function newProject({ images, description, measurements, plan }) {
  const s = state.settings;
  const number = String(s.nextNumbers.offert);
  s.nextNumbers.offert = Number(s.nextNumbers.offert) + 1;
  saveSettingsNow();
  return {
    id: newId(), createdAt: Date.now(), description, images, measurements, plan, answers: [], pendingAnswers: {},
    customer: {
      type: 'private', name: state.draft.customerName, email: '', phone: '', address: '', workAddress: state.draft.workAddress,
      vatNumber: '', buyers: [{ name: '', personalNumber: '' }], propertyType: 'house', propertyId: '', brfOrgNumber: '', apartmentNumber: '',
    },
    calc: {
      lines: linesFromPlan(plan, s.priceList), edited: false, pricingMode: 'itemized', fixedPriceExVat: '', fixedLaborSharePercent: 70, fixedHours: '',
      materialMarkupPercent: s.priceList.materialMarkupPercent, deduction: plan.deduction === 'Inget' ? 'none' : plan.deduction,
      buyerCount: 1, deductionSpaceLeft: '', reverseCharge: false,
    },
    offer: {
      number, date: today(), display: 'specified', scopeText: (plan.scope_of_work || []).join('\n'),
      reservationsText: (plan.reservations || []).join('\n'), notes: '', status: 'draft', share: null, response: null,
    },
    atas: [],
    invoice: null,
  };
}

const deductionOf = (p) => (p.customer.type === 'company' ? 'none' : p.calc.deduction || 'none');
const reverseOf = (p) => p.customer.type === 'company' && Boolean(p.calc.reverseCharge);
const textLines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

function baseSection(p, { laborOverrides } = {}) {
  const c = p.calc;
  let lines = c.lines;
  if (laborOverrides) {
    lines = lines.map((l) => (l.kind === 'labor' && laborOverrides[l.id] !== undefined && laborOverrides[l.id] !== ''
      ? { ...l, quantity: laborOverrides[l.id] } : l));
  }
  const fixed = c.pricingMode === 'fixed'
    ? { priceExVat: c.fixedPriceExVat, laborSharePercent: c.fixedLaborSharePercent, hours: c.fixedHours } : null;
  return { title: p.atas.some((a) => a.status === 'signed') ? `Enligt offert ${p.offer.number}` : (p.plan?.job_title || 'Arbete'), lines, fixed };
}

function calcFor(p, sections, buyers) {
  return calculateDocument({
    sections,
    materialMarkupPercent: p.calc.materialMarkupPercent,
    deduction: deductionOf(p),
    buyers: buyers ?? p.calc.buyerCount,
    deductionSpaceLeft: p.calc.deductionSpaceLeft,
    reverseCharge: reverseOf(p),
    internalHourlyCost: state.settings.internalHourlyCost,
  });
}

const offerCalc = (p) => calcFor(p, [baseSection(p)]);
const ataCalc = (p, a) => calcFor(p, [{ title: `ÄTA ${a.number}: ${a.title || 'Tillägg'}`, lines: a.lines }]);
const approvedAtas = (p) => p.atas.filter((a) => a.status === 'signed');
function invoiceCalc(p) {
  const buyers = (p.customer.buyers || []).filter((b) => b.name || b.personalNumber).length || p.calc.buyerCount;
  return calcFor(p, [
    baseSection(p, { laborOverrides: p.invoice?.laborOverrides || {} }),
    ...approvedAtas(p).map((a) => ({ title: `ÄTA ${a.number}: ${a.title || 'Tillägg'}`, lines: a.lines })),
  ], buyers);
}

function termsText(p, docType) {
  const t = state.settings.terms;
  const base = p.customer.type === 'company' ? t.business : t.consumer;
  const pay = `${t.payment} Betalningsvillkor: ${t.paymentDays} dagar netto.`;
  if (docType === 'offert') return `Offerten gäller i ${t.offerValidDays} dagar från offertdatum. ${base}\n${pay}`;
  if (docType === 'ata') return `ÄTA-arbetet utförs enligt samma villkor som huvudavtalet (offert ${p.offer.number}). ${base}`;
  return pay;
}

function signatureOf(obj) {
  const r = obj.response;
  return obj.status === 'signed' && r ? { method: r.method, signerName: r.signerName, personalNumber: r.personalNumber, signatureImage: r.signatureImage, decidedAt: r.decidedAt, docHash: r.docHash } : null;
}

/** Document data for renderDocument. forShare strips internal data. */
function docData(p, docType, ata = null) {
  const company = state.settings.company;
  const customer = { ...p.customer };
  if (docType === 'offert') {
    return {
      docType, number: p.offer.number, date: p.offer.date, dueDate: addDays(p.offer.date, state.settings.terms.offerValidDays),
      company, customer, calc: offerCalc(p), display: p.offer.display, jobTitle: p.plan?.job_title || '',
      scope: textLines(p.offer.scopeText), reservations: textLines(p.offer.reservationsText), notes: p.offer.notes,
      terms: termsText(p, 'offert'), signature: signatureOf(p.offer),
    };
  }
  if (docType === 'ata') {
    return {
      docType, number: ata.number, date: ata.date || today(), company, customer, calc: ataCalc(p, ata), display: 'specified',
      jobTitle: p.plan?.job_title || '', parentNumber: `Offert ${p.offer.number}`,
      ata: { type: ata.type, title: ata.title, description: ata.description, scheduleImpact: ata.scheduleImpact },
      terms: termsText(p, 'ata'), signature: signatureOf(ata),
    };
  }
  const inv = p.invoice || {};
  return {
    docType: 'faktura', number: inv.number, date: inv.date, dueDate: addDays(inv.date, state.settings.terms.paymentDays),
    company, customer, calc: invoiceCalc(p), display: inv.display || 'specified', jobTitle: p.plan?.job_title || '',
    notes: inv.notes, terms: termsText(p, 'faktura'),
  };
}

function shareDocument(d) {
  const { signature, ...rest } = d;
  const calc = { ...rest.calc };
  delete calc.margin;
  const customer = { name: d.customer.name, address: d.customer.address, workAddress: d.customer.workAddress,
    email: d.customer.email, vatNumber: d.customer.vatNumber, type: d.customer.type };
  return { ...rest, calc, customer };
}

function projectStatus(p) {
  if (p.invoice?.invoicedAt) return ['Fakturerad', 'ok'];
  if (p.invoice) return ['Fakturaunderlag', 'accent'];
  const s = p.offer?.status || 'draft';
  return [STATUS[s][0].replace(' – väntar på kund', ''), STATUS[s][1]];
}

// ---------- routing ----------
function parseRoute() {
  const parts = (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);
  if (parts[0] === 'new') return { name: 'new' };
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 'p' && parts[1]) return { name: 'project', id: parts[1], tab: parts[2] || 'overview', sub: parts[3] };
  return { name: 'home' };
}

async function render() {
  const route = parseRoute();
  state.route = route;
  document.querySelectorAll('.bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === route.name));
  if (state.stopDictation) { state.stopDictation(); state.stopDictation = null; }

  if (route.name === 'home') view.innerHTML = await renderHome();
  else if (route.name === 'new') view.innerHTML = renderNew();
  else if (route.name === 'settings') view.innerHTML = renderSettings();
  else if (route.name === 'project') {
    if (!state.project || state.project.id !== route.id) {
      state.project = await projects.get(route.id);
      if (!state.project) { location.hash = '#/'; return; }
      refreshShares({ quiet: true });
    }
    view.innerHTML = renderProject(state.project, route);
  }
  schedulePolling();
}

// ---------- home ----------
function setupChecklist() {
  const s = state.settings;
  const c = s.company;
  const items = [
    [Boolean(c.name && c.orgNumber && c.address), 'Företagsnamn, org.nr och adress'],
    [Boolean(c.fSkatt), 'F-skatt'],
    [Boolean(c.bankgiro || c.plusgiro || c.swish || c.iban), 'Bankgiro, plusgiro, Swish eller IBAN'],
    [Boolean(s.priceListConfirmed), 'Egna timpriser, avgifter och materialpåslag'],
  ];
  if (items.every(([ok]) => ok)) return '';
  return `<section class="card setup"><h2>Kom igång</h2>
    <p class="small muted">Fyll i dina uppgifter en gång, så hamnar de automatiskt på varje offert och faktura och AI:n räknar med dina priser.</p>
    <ul class="checklist">${items.map(([ok, label]) => `<li class="${ok ? 'ok' : ''}">${ok ? '✔' : '○'} ${label}</li>`).join('')}</ul>
    <a class="btn dark block" href="#/settings">Gå till Inställningar</a></section>`;
}

async function renderHome() {
  const list = await projects.list();
  const intro = `<section class="card hero">
    <h1>Från foto till signerad offert</h1>
    <p class="muted">Fota jobbet och prata in vad kunden vill ha. Du får en kalkyl med dina egna timpriser och påslag,
      en offert som kunden godkänner i mobilen, ÄTA-hantering och ett färdigt fakturaunderlag med ROT/RUT.</p>
    <a class="btn primary block" href="#/new">📷 Nytt jobb</a>
  </section>`;
  if (!list.length) return `${setupChecklist()}${intro}<div class="empty muted"><div class="icon">🧰</div><p>Inga jobb än.</p></div>`;
  return `${setupChecklist()}${intro}<h2>Jobb</h2><div class="projects">${list.map((p) => {
    const [label, cls] = projectStatus(p);
    const pendingAtas = (p.atas || []).filter((a) => isOpen(a.status)).length;
    const thumb = p.images?.[0]?.thumb;
    let total = '';
    try { total = kr(offerCalc(p).toPay, 0); } catch { /* ignore */ }
    return `<a class="card project-card" href="#/p/${p.id}">
      ${thumb ? `<img src="${thumb}" alt="">` : '<div class="ph">🏠</div>'}
      <div class="grow"><div style="font-weight:700">${esc(p.plan?.job_title || 'Jobb')}</div>
      <div class="small muted">${esc(p.customer?.name || 'Kund ej angiven')} · Offert ${esc(p.offer?.number)} · ${total}</div>
      <span class="pill ${cls}">${label}</span>${pendingAtas ? ` <span class="pill accent">${pendingAtas} ÄTA väntar</span>` : ''}</div>
    </a>`;
  }).join('')}</div>`;
}

// ---------- new job ----------
const QUICK = ['Målning av rum', 'Bredspackling och målning', 'Nytt golv', 'Badrumsrenovering', 'Köksmontering',
  'Byte av innerdörrar', 'Tapetsering', 'Fasadmålning', 'Altanbygge', 'Byte av fönster'];

function photosGrid(images, { action, removeAction, caption = '' }) {
  return `<div class="photos">
    ${images.map((img, i) => `<div class="photo"><img src="${img.thumb}" alt="Bild ${i + 1}">
      ${img.caption ? `<div class="cap">${esc(img.caption)}</div>` : ''}
      ${removeAction ? `<button type="button" class="remove" data-action="${removeAction}" data-index="${i}" aria-label="Ta bort bild ${i + 1}">×</button>` : ''}</div>`).join('')}
    <label class="add-photo"><span><strong>+</strong>Ta foto<br>eller välj</span>
      <input class="visually-hidden" type="file" accept="image/*" multiple data-action="${action}" data-caption="${esc(caption)}"></label>
  </div>`;
}

function micTextarea(id, bindAttr, value, placeholder) {
  const rec = state.stopDictation && state.dictatingId === id;
  return `<div class="mic"><textarea id="${id}" ${bindAttr} placeholder="${esc(placeholder)}">${esc(value)}</textarea>
    ${speechSupported ? `<button type="button" class="btn-mic ${rec ? 'recording' : ''}" data-action="dictate" data-target="${id}" aria-label="${rec ? 'Stoppa inspelning' : 'Prata in text'}">${rec ? '■' : '🎤'}</button>` : ''}</div>
    ${speechSupported ? '' : '<p class="hint">Tips: använd tangentbordets mikrofon för att prata in text.</p>'}`;
}

function areasText(m) {
  if (!(m.length && m.width && m.height)) return 'Fyll i längd, bredd och takhöjd så räknas ytorna ut.';
  const a = roomAreas(m);
  return `Golv/tak: <strong>${formatNumber(a.floor_m2)} m²</strong> · Väggar (minus dörrar/fönster): <strong>${formatNumber(a.walls_m2)} m²</strong> · Golvlister: <strong>${formatNumber(a.skirting_m)} m</strong>`;
}

function renderNew() {
  const d = state.draft;
  if (state.busy.analyze) {
    return `<div class="card loading"><div class="big-spinner"></div><h2>Räknar på jobbet…</h2>
      <p class="muted">AI:n går igenom bilderna, mäter ytor och tar fram tidsåtgång och material med dina priser. Oftast 20–60 sekunder.</p></div>`;
  }
  const f = (key, label) => `<div class="field"><label for="m-${key}">${label}</label>
    <input id="m-${key}" type="text" inputmode="decimal" data-type="number" data-bind-draft="measurements.${key}" value="${esc(d.measurements[key])}"></div>`;
  return `<h1>Nytt jobb</h1>
  <section class="card"><h2>1. Fota</h2>
    <p class="small muted">2–4 bilder från olika håll. En tumstock i bild ger bättre mått.</p>
    ${photosGrid(d.images, { action: 'pick-photos', removeAction: 'remove-draft-photo' })}
  </section>
  <section class="card"><h2>2. Vad ska göras?</h2>
    ${micTextarea('desc', 'data-bind-draft="description"', d.description, 'T.ex. ”Kunden vill ha sovrummet bredspacklat och målat, ljusgrå väggar, vitt tak. Laga sprickan vid dörren.”')}
    <div class="row" style="margin-top:8px">${QUICK.map((q) => `<button type="button" class="btn small" data-action="quick" data-text="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  </section>
  <details class="card" ${d.measurements.length ? 'open' : ''}><summary>📏 Mått (ger exaktare kalkyl)</summary>
    <div><div class="grid3">${f('length', 'Längd (m)')}${f('width', 'Bredd (m)')}${f('height', 'Takhöjd (m)')}${f('doors', 'Antal dörrar')}${f('windows', 'Antal fönster')}</div>
    <div id="areas" class="small muted">${areasText(d.measurements)}</div>
    <div class="field" style="margin-top:10px"><label for="extra">Övriga mått eller detaljer</label>
      <input id="extra" type="text" data-bind-draft="extraMeasures" value="${esc(d.extraMeasures)}" placeholder="T.ex. ”nisch 1,2 × 0,6 m, fönsterbänk ingår”"></div></div>
  </details>
  <section class="card"><h2>3. Kund (valfritt)</h2>
    <div class="grid2"><div class="field"><label for="cust">Kundens namn</label><input id="cust" type="text" data-bind-draft="customerName" value="${esc(d.customerName)}"></div>
    <div class="field"><label for="waddr">Arbetsplats</label><input id="waddr" type="text" data-bind-draft="workAddress" value="${esc(d.workAddress)}"></div></div>
  </section>
  ${btn('✨ Skapa kalkyl', 'analyze', { cls: 'primary block', attrs: d.images.length ? '' : 'disabled' })}
  ${d.images.length ? '' : '<p class="hint" style="text-align:center">Lägg till minst en bild för att fortsätta.</p>'}`;
}

// ---------- project ----------
const TABS = [['overview', 'Översikt'], ['calc', 'Kalkyl'], ['offer', 'Offert'], ['ata', 'ÄTA'], ['invoice', 'Faktura']];

function renderProject(p, route) {
  const tab = TABS.some(([id]) => id === route.tab) ? route.tab : 'overview';
  const openAtas = p.atas.filter((a) => isOpen(a.status)).length;
  const qs = p.plan?.questions?.length || 0;
  const tabs = `<div class="tabs" role="tablist">${TABS.map(([id, label]) => {
    const count = id === 'overview' ? qs : id === 'ata' ? openAtas : 0;
    return `<button type="button" role="tab" aria-selected="${tab === id}" data-action="tab" data-tab="${id}">${label}${count ? `<span class="count">${count}</span>` : ''}</button>`;
  }).join('')}</div>`;
  const [label, cls] = projectStatus(p);
  const head = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><h1 style="margin:0">${esc(p.plan?.job_title || 'Jobb')}</h1><span class="pill ${cls}">${label}</span></div>
    <p class="small muted" style="margin-top:-4px">${esc(p.customer.name || 'Kund ej angiven')} · Offert ${esc(p.offer.number)}</p>`;
  const body = { overview: renderOverview, calc: renderCalc, offer: renderOffer, ata: renderAta, invoice: renderInvoice }[tab](p, route);
  return head + tabs + body;
}

function renderOverview(p) {
  const plan = p.plan;
  const questions = plan.questions || [];
  const locked = p.offer.status === 'signed';
  const qHtml = questions.map((q) => {
    const val = p.pendingAnswers?.[q.id] ?? '';
    let input;
    if (q.kind === 'choice' && q.options?.length) {
      input = `<div class="opts">${q.options.map((o) => `<button type="button" data-action="answer-choice" data-q="${q.id}" data-value="${esc(o)}" aria-pressed="${val === o}">${esc(o)}</button>`).join('')}</div>`;
    } else if (q.kind === 'photo') {
      const has = p.images.some((im) => im.caption === q.question);
      input = has ? '<span class="pill ok">Bild tillagd</span>' : `<label class="btn small">📷 Lägg till bild<input class="visually-hidden" type="file" accept="image/*" data-action="add-project-photo" data-caption="${esc(q.question)}"></label>`;
    } else {
      input = `<input type="text" ${q.kind === 'measurement' ? 'inputmode="decimal"' : ''} data-bind="pendingAnswers.${q.id}" value="${esc(val)}" placeholder="Svar">`;
    }
    return `<div class="question"><div style="font-weight:600">${esc(q.question)}</div><div class="why">${esc(q.why)}</div>${input}</div>`;
  }).join('');

  return `
  ${questions.length && !locked ? `<section class="card"><h2>Frågor för en säkrare kalkyl</h2>${qHtml}
    <div class="field"><label for="extra-a">Något mer AI:n ska veta?</label><input id="extra-a" type="text" data-bind="pendingAnswers._extra" value="${esc(p.pendingAnswers?._extra || '')}"></div>
    ${btn('🔄 Uppdatera kalkylen', 'refine', { cls: 'primary block', busy: state.busy.refine })}</section>` : ''}
  <section class="card"><h2>Bedömning</h2>
    <p>${esc(plan.summary)}</p>
    <div class="row small"><span class="pill">${esc(plan.complexity)}</span>${(plan.trades || []).map((t) => `<span class="pill">${esc(t)}</span>`).join('')}<span class="muted">Säkerhet: ${esc(plan.confidence)}</span></div>
    ${plan.observations?.length ? `<h3 style="margin-top:12px">Iakttagelser</h3><ul>${plan.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    ${plan.measurements?.length ? `<h3>Mått</h3><table class="data"><tbody>${plan.measurements.map((m) => `<tr><td>${esc(m.label)}</td><td class="num">${formatNumber(m.value)} ${esc(m.unit)}</td><td class="small muted">${esc(String(m.source).replace(/_/g, ' '))}</td></tr>`).join('')}</tbody></table>` : ''}
    ${plan.regulations?.length ? `<div class="notice info" style="margin-top:12px"><strong>Regler och behörighet</strong><ul>${plan.regulations.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
  </section>
  <section class="card"><h2>Bilder</h2>${photosGrid(p.images, { action: 'add-project-photo' })}
    ${p.newPhotos && !locked ? `<p class="small">Nya bilder tillagda. ${btn('🔄 Uppdatera kalkylen', 'refine', { cls: 'small', busy: state.busy.refine })}</p>` : ''}</section>
  <div class="row">${btn('Kalkyl →', 'tab', { cls: 'dark grow', attrs: 'data-tab="calc"' })}${btn('Ta bort jobbet', 'delete-project', { cls: 'danger' })}</div>`;
}

// ---------- line editor (kalkyl and ÄTA) ----------
function sourcePill(l) {
  if (l.source === 'prislista') return '<span class="pill ok" title="Pris från din prislista">Din prislista</span>';
  if (l.source === 'uppskattat') return '<span class="pill warn" title="AI:ns uppskattning – kontrollera mot ditt grossistpris">Uppskattat pris</span>';
  if (l.source === 'saknas') return '<span class="pill warn">Pris saknas</span>';
  return '';
}

function lineRow(l, path, markup, locked) {
  const isMat = l.kind === 'material';
  const priced = priceLine(l, markup);
  const dis = locked ? 'disabled' : '';
  const numInput = (key, label) => `<label>${label}<input type="text" inputmode="decimal" data-type="number" data-bind="${path}.${key}" value="${esc(numVal(l[key]))}" ${dis}></label>`;
  return `<li class="cline">
    <div class="cline-head">${sourcePill(l)}<span class="grow"></span>${locked ? '' : `<button type="button" class="icon-btn" data-action="remove-line" data-path="${path}" aria-label="Ta bort rad">✕</button>`}</div>
    <input type="text" aria-label="Beskrivning" data-bind="${path}.description" value="${esc(l.description)}" ${dis}>
    <div class="line-grid">
      ${numInput('quantity', 'Antal')}
      <label>Enhet<input type="text" data-bind="${path}.unit" value="${esc(l.unit)}" ${dis}></label>
      ${isMat ? numInput('unitCostExVat', 'Inköp netto/enh.') : numInput('unitPriceExVat', 'À-pris exkl. moms')}
      <div class="amt"><span class="hint">Belopp</span><strong data-amount-for="${path}">${kr(priced.amountExVat)}</strong></div>
    </div>
    ${isMat ? `<div class="hint" data-sell-for="${path}">Säljpris ${kr(priced.unitPriceExVat)}/${esc(l.unit)} (påslag ${esc(markup)} %)</div>` : ''}
    ${isMat && l.source !== 'prislista' && !locked ? btn('Spara inköpspriset i min prislista', 'save-material', { cls: 'small ghost', attrs: `data-path="${path}"` }) : ''}
  </li>`;
}

function addFromListSelect(listPath) {
  const pl = state.settings.priceList;
  const opt = (group, kind, items, fmt) => (items.length ? `<optgroup label="${group}">${items.map((x, i) => `<option value="${kind}:${i}">${esc(fmt(x))}</option>`).join('')}</optgroup>` : '');
  return `<select data-action="add-from-list" data-list="${listPath}" aria-label="Lägg till från prislistan">
    <option value="">+ Lägg till från prislistan…</option>
    ${opt('Arbete', 'labor', pl.laborRates, (r) => `${r.name} – ${kr(r.price, 0)}/tim`)}
    ${opt('Avgifter', 'fee', pl.fees, (f) => `${f.name} – ${kr(f.price, 0)}/${f.unit || 'st'}`)}
    ${opt('Hyra', 'rental', pl.rentals, (r) => `${r.name} – ${kr(r.price, 0)}/${r.unit || 'dag'}`)}
    ${opt('Egna material', 'material', pl.materials, (m) => `${m.name} – inköp ${kr(m.cost, 0)}/${m.unit || 'st'}`)}
  </select>`;
}

function linesEditor(lines, listPath, markup, locked) {
  const groups = Object.keys(LINE_KINDS).map((kind) => {
    const rows = lines.map((l, i) => [l, i]).filter(([l]) => (l.kind || 'other') === kind);
    if (!rows.length) return '';
    return `<h3 class="kind-head">${LINE_KINDS[kind]}</h3><ul class="lines">${rows.map(([l, i]) => lineRow(l, `${listPath}.${i}`, markup, locked)).join('')}</ul>`;
  }).join('');
  const add = locked ? '' : `<div class="add-lines">${addFromListSelect(listPath)}
    <div class="row">${Object.entries(LINE_KINDS).map(([k, label]) => btn(`+ ${label.split(' ')[0]}`, 'add-line', { cls: 'small', attrs: `data-list="${listPath}" data-kind="${k}"` })).join('')}</div></div>`;
  return `${groups || '<p class="muted">Inga rader än.</p>'}${add}`;
}

function summaryHtml(calc, { margin = false, compact = false } = {}) {
  const line = (label, value, cls = '') => `<div class="line ${cls}"><span>${label}</span><span>${value}</span></div>`;
  let h = '<div class="totals">';
  if (!compact) {
    h += line(`Arbete (${formatNumber(calc.hours)} tim)`, kr(calc.laborExVat));
    if (calc.materialExVat) h += line('Material', kr(calc.materialExVat));
    if (calc.rentalExVat) h += line('Hyra maskiner/ställning', kr(calc.rentalExVat));
    if (calc.feeExVat) h += line('Avgifter och övrigt', kr(calc.feeExVat));
  }
  h += line('Summa exkl. moms', kr(calc.subtotalExVat));
  h += line(calc.reverseCharge ? 'Moms (omvänd)' : 'Moms 25 %', kr(calc.vat));
  h += line('Totalt inkl. moms', kr(calc.totalIncVat));
  if (calc.deduction) h += line(`${calc.deductionType}-avdrag`, `−${kr(calc.deduction)}`, 'deduct');
  h += line('Kunden betalar', kr(calc.toPay, 0), 'big');
  h += '</div>';
  if (calc.warnings.length) h += `<div class="notice" style="margin-top:10px">${calc.warnings.map(esc).join('<br>')}</div>`;
  if (margin) {
    const m = calc.margin;
    h += `<details class="margin"><summary>Intern marginal (visas inte för kunden)</summary><div class="totals small">
      ${line('Materialinköp netto', kr(m.materialPurchaseExVat))}
      ${line('Påslag på material', kr(m.materialMarkupAmount))}
      ${line('Egen lönekostnad', state.settings.internalHourlyCost ? kr(m.internalLaborCost) : 'ange i Inställningar')}
      ${line('Täckningsbidrag', `${kr(m.grossProfit)} (${formatNumber(m.grossMarginPercent, 1)} %)`, 'strong')}</div></details>`;
  }
  return h;
}

function renderCalc(p) {
  const c = p.calc;
  const locked = p.offer.status === 'signed';
  const calc = offerCalc(p);
  const fixed = c.pricingMode === 'fixed';
  const dis = locked ? 'disabled' : '';
  const nField = (label, path, hint = '') => `<div class="field"><label>${label}<input type="text" inputmode="decimal" data-type="number" data-bind="${path}" value="${esc(numVal(getPath(p, path)))}" ${dis}></label>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  const materials = c.lines.filter((l) => l.kind === 'material' && Number(l.quantity) > 0);
  return `
  ${locked ? '<div class="notice ok">Offerten är godkänd och kalkylen är låst. Ändringar och tillägg görs som ÄTA.</div>' : ''}
  ${isOpen(p.offer.status) ? '<div class="notice">Offerten är skickad. Ändrar du kalkylen behöver du skicka offerten igen.</div>' : ''}
  <section class="card"><h2>Prissättning</h2>
    ${seg('calc.pricingMode', c.pricingMode, [['itemized', 'Löpande/specificerat'], ['fixed', 'Fast pris']], locked)}
    <div class="grid2" style="margin-top:12px">${nField('Materialpåslag (%)', 'calc.materialMarkupPercent', 'Standard från din prislista')}
    ${fixed ? nField('Fast pris exkl. moms (kr)', 'calc.fixedPriceExVat') : ''}</div>
    ${fixed ? `<div class="grid2">${nField('Andel arbete (%)', 'calc.fixedLaborSharePercent', 'Underlag för ROT/RUT')}${nField('Beräknade timmar', 'calc.fixedHours')}</div>
      <p class="hint">Raderna nedan används som internt underlag. Kunden ser bara det fasta priset.</p>` : ''}
  </section>
  <section class="card"><h2>Rader</h2>${linesEditor(c.lines, 'calc.lines', c.materialMarkupPercent, locked)}</section>
  <section class="card"><h2>Summering</h2><div id="live-summary">${summaryHtml(calc, { margin: true })}</div></section>
  ${materials.length ? `<section class="card"><h2>Beställning till grossist</h2>
    <p class="small muted">Mängder med spill inräknat, avrundat till hela förpackningar.</p>
    <ul class="order">${materials.map((l) => `<li><strong>${formatNumber(l.quantity)} ${esc(l.unit)}</strong> ${esc(l.description)}</li>`).join('')}</ul>
    ${btn('📋 Kopiera beställningslista', 'copy-order', { cls: 'small' })}</section>` : ''}
  ${btn('Offert →', 'tab', { cls: 'dark block', attrs: 'data-tab="offer"' })}`;
}

function seg(path, value, options, disabled = false) {
  return `<div class="seg" role="group">${options.map(([v, label]) => `<button type="button" data-action="seg" data-path="${path}" data-value="${esc(v)}" aria-pressed="${String(value) === String(v)}" ${disabled ? 'disabled' : ''}>${label}</button>`).join('')}</div>`;
}

// ---------- customer fields ----------
function field(label, path, { type = 'text', hint = '', value, attrs = '', id } = {}) {
  const v = value ?? getPath(state.project, path) ?? '';
  const fid = id || `f-${path.replace(/\./g, '-')}`;
  return `<div class="field"><label for="${fid}">${label}</label><input id="${fid}" type="${type}" data-bind="${path}" value="${esc(v)}" ${attrs}>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
}

function customerCard(p, { locked = false } = {}) {
  const c = p.customer;
  const dis = locked ? 'disabled' : '';
  return `<section class="card"><h2>Kund</h2>
    ${seg('customer.type', c.type, [['private', 'Privatperson'], ['company', 'Företag/BRF']], locked)}
    <div class="grid2" style="margin-top:12px">${field(c.type === 'company' ? 'Företagsnamn' : 'Namn', 'customer.name', { attrs: dis })}
      ${field('Mobil', 'customer.phone', { type: 'tel', attrs: dis })}</div>
    <div class="grid2">${field('E-post', 'customer.email', { type: 'email', attrs: dis })}
      ${c.type === 'company' ? field('Momsreg.nr', 'customer.vatNumber', { attrs: dis, hint: 'Krävs vid omvänd moms' }) : field('Arbetsplats', 'customer.workAddress', { attrs: dis })}</div>
    <div class="field"><label for="f-caddr">Faktureringsadress</label><textarea id="f-caddr" style="min-height:64px" data-bind="customer.address" ${dis}>${esc(c.address)}</textarea></div>
    ${c.type === 'company' ? `${field('Arbetsplats', 'customer.workAddress', { attrs: dis })}
      <label class="check"><input type="checkbox" data-bind="calc.reverseCharge" ${p.calc.reverseCharge ? 'checked' : ''} ${dis}> Omvänd betalningsskyldighet (kunden är byggföretag)</label>` : ''}
  </section>`;
}

function rotFields(p, { title = 'Uppgifter för ROT/RUT', intro = '' } = {}) {
  const c = p.customer;
  const type = deductionOf(p);
  if (type === 'none') return '';
  const buyers = c.buyers?.length ? c.buyers : [{ name: '', personalNumber: '' }];
  const pnHint = (pn) => (!pn ? '' : validPersonalNumber(pn) ? '<span class="ok-text">✔ Giltigt</span>' : '<span class="err-text">Kontrollera personnumret</span>');
  return `<details class="card" ${missingDeductionDetails(c, type).length ? '' : 'open'}><summary>${title}</summary><div>
    ${intro ? `<p class="small muted">${intro}</p>` : ''}
    ${buyers.map((b, i) => `<div class="grid2">${field(`Köpare ${i + 1} namn`, `customer.buyers.${i}.name`)}
      ${field(`Köpare ${i + 1} personnummer`, `customer.buyers.${i}.personalNumber`, { hint: pnHint(b.personalNumber), attrs: 'inputmode="numeric" placeholder="ÅÅÅÅMMDD-NNNN"' })}</div>`).join('')}
    ${buyers.length < 2 ? btn('+ Lägg till köpare 2', 'add-buyer', { cls: 'small' }) : ''}
    ${type === 'ROT' ? `<div style="margin-top:12px">${seg('customer.propertyType', c.propertyType, [['house', 'Villa/fritidshus'], ['brf', 'Bostadsrätt']])}</div>
      ${c.propertyType === 'brf'
    ? `<div class="grid2" style="margin-top:10px">${field('BRF:ens org.nr', 'customer.brfOrgNumber')}${field('Lägenhetsnummer', 'customer.apartmentNumber', { hint: 'Skatteverkets fyrsiffriga nummer' })}</div>`
    : `<div style="margin-top:10px">${field('Fastighetsbeteckning', 'customer.propertyId', { hint: 'T.ex. Uppsala Kåbo 1:23' })}</div>`}` : ''}
  </div></details>`;
}

function deductionCard(p, locked) {
  if (p.customer.type === 'company') return '';
  const c = p.calc;
  return `<section class="card"><h2>Skattereduktion</h2>
    ${seg('calc.deduction', c.deduction, [['ROT', 'ROT'], ['RUT', 'RUT'], ['none', 'Inget avdrag']], locked)}
    ${c.deduction !== 'none' ? `<div class="grid2" style="margin-top:12px">
      <div class="field"><label>Antal köpare som delar avdraget</label>${seg('calc.buyerCount', c.buyerCount, [['1', '1'], ['2', '2']], locked)}</div>
      <div class="field"><label>Kvarvarande avdragsutrymme (kr, valfritt)<input type="text" inputmode="decimal" data-type="number" data-bind="calc.deductionSpaceLeft" value="${esc(numVal(c.deductionSpaceLeft))}" ${locked ? 'disabled' : ''}></label></div></div>
      <p class="hint">Kunden fyller själv i personnummer och fastighetsbeteckning när offerten godkänns.</p>` : ''}
  </section>`;
}

// ---------- sharing / signing ----------
function shareBox(obj, docType, ataId = '') {
  if (!obj.share) return '';
  const data = `data-ata="${ataId}"`;
  const status = obj.status;
  const r = obj.response || {};
  let info = '';
  if (status === 'signed') {
    info = `<div class="notice ok"><strong>✔ Godkänd ${r.decidedAt ? new Date(r.decidedAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : ''}</strong>
      av ${esc(r.signerName || '')} (${esc(r.method || 'digitalt')}).${r.docHash ? `<br><span class="small">Dokument-ID ${esc(String(r.docHash).slice(0, 16))}</span>` : ''}</div>`;
  } else if (status === 'declined') {
    info = `<div class="notice"><strong>Kunden avböjde.</strong>${r.reason ? `<br>”${esc(r.reason)}”` : ''}</div>`;
  } else if (isOpen(status)) {
    info = `<p class="small muted">Skickad ${new Date(obj.share.sentAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}. Statusen uppdateras automatiskt.</p>`;
  }
  const open = isOpen(status);
  return `<section class="card share"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Kundens godkännande</h2>${statusPill(status)}</div>
    ${info}
    ${open ? `<div class="link-box"><input type="text" readonly value="${esc(obj.share.url)}" aria-label="Länk till kunden" id="link-${ataId || 'offer'}"></div>
      <div class="row share-actions">
        ${btn('💬 SMS', 'share-sms', { cls: 'small', attrs: data })}
        ${btn('✉️ E-post', 'share-mail', { cls: 'small', attrs: data })}
        ${navigator.share ? btn('📤 Dela', 'share-native', { cls: 'small', attrs: data }) : ''}
        ${btn('📋 Kopiera länk', 'share-copy', { cls: 'small', attrs: data })}
        ${btn('✍️ Signera på plats', 'share-open', { cls: 'small', attrs: data })}
      </div>
      <div class="row" style="margin-top:8px">${btn('🔄 Uppdatera status', 'refresh-status', { cls: 'small ghost', busy: state.busy.refresh })}
        ${btn('Återkalla', 'withdraw', { cls: 'small ghost danger', attrs: data })}</div>` : ''}
  </section>`;
}

function renderOffer(p) {
  const o = p.offer;
  const locked = o.status === 'signed';
  const d = docData(p, 'offert');
  const missing = validateDocument({ docType: 'offert', company: d.company, customer: d.customer, calc: d.calc });
  const changed = isOpen(o.status) && o.share?.fingerprint && o.share.fingerprint !== fingerprint(shareDocument(d));
  const dis = locked ? 'disabled' : '';
  const canSend = !locked && !missing.length;
  return `
  ${shareBox(o, 'offert')}
  ${changed ? '<div class="notice">Offerten har ändrats sedan den skickades. Skicka den igen så att kunden godkänner rätt version.</div>' : ''}
  ${customerCard(p, { locked })}
  ${deductionCard(p, locked)}
  ${locked ? rotFields(p, { title: 'Kundens ROT/RUT-uppgifter' }) : ''}
  <section class="card"><h2>Offertens innehåll</h2>
    <div class="grid2">${field('Offertdatum', 'offer.date', { type: 'date', attrs: dis })}
      <div class="field"><label>Visa för kunden</label>${seg('offer.display', o.display, [['specified', 'Specificerat'], ['total', 'Totalsumma']], locked)}</div></div>
    <div class="field"><label for="scope">Arbetsbeskrivning (en rad per moment)</label>
      <textarea id="scope" data-bind="offer.scopeText" ${dis}>${esc(o.scopeText)}</textarea>
      <div class="hint">Det här ser kunden, t.ex. ”Täckning av golv, bredspackling 2 ggr, målning 2 strykningar”.</div></div>
    <div class="field"><label for="res">Förbehåll (en rad per förbehåll)</label><textarea id="res" style="min-height:80px" data-bind="offer.reservationsText" ${dis}>${esc(o.reservationsText)}</textarea></div>
    <div class="field"><label for="notes">Övrigt till kunden</label><textarea id="notes" style="min-height:64px" data-bind="offer.notes" ${dis}>${esc(o.notes)}</textarea></div>
  </section>
  <section class="card"><h2>Att betala</h2><div id="live-summary">${summaryHtml(d.calc, { compact: true })}</div></section>
  ${missing.length ? `<div class="notice"><strong>Det här saknas innan offerten kan skickas:</strong><ul>${missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
  <div class="stack">
    ${btn('👁 Förhandsgranska / PDF', 'preview', { cls: 'block', attrs: 'data-doc="offert"' })}
    ${locked ? '' : btn(o.share && o.status !== 'draft' ? '📨 Skicka ny version för godkännande' : '📨 Skicka för godkännande', 'send', { cls: 'primary block', busy: state.busy.send, attrs: `data-ata="" ${canSend ? '' : 'disabled'}` })}
    ${locked || isOpen(o.status) ? '' : btn('Markera som godkänd på papper', 'manual-approve', { cls: 'ghost block small', attrs: 'data-ata=""' })}
  </div>`;
}

// ---------- ÄTA ----------
function renderAta(p, route) {
  const a = route.sub && p.atas.find((x) => x.id === route.sub);
  if (a) return renderAtaEditor(p, a);
  const list = p.atas.map((x) => {
    let total = '';
    try { total = kr(ataCalc(p, x).subtotalExVat); } catch { /* ignore */ }
    return `<a class="card ata-card" href="#/p/${p.id}/ata/${x.id}"><div class="grow"><div style="font-weight:700">ÄTA ${esc(x.number)} · ${esc(x.title || 'Ny ÄTA')}</div>
      <div class="small muted">${esc(x.type)} · ${total} exkl. moms</div></div>${statusPill(x.status)}</a>`;
  }).join('');
  return `
  <section class="card"><h2>Ändrings- och tilläggsarbeten</h2>
    <p class="small muted">Dyker det upp något nytt på plats? Fota, prata in vad som ändrats och skicka till kunden. Kunden godkänner i mobilen innan du utför arbetet, och godkända ÄTA följer med på fakturan.</p>
    ${p.offer.status !== 'signed' ? '<p class="hint">Tips: ÄTA används normalt efter att offerten är godkänd.</p>' : ''}
    ${btn('➕ Lägg till ÄTA', 'new-ata', { cls: 'primary block' })}
  </section>
  ${list || '<div class="empty muted"><p>Inga ÄTA än.</p></div>'}`;
}

function renderAtaEditor(p, a) {
  const idx = p.atas.indexOf(a);
  const locked = a.status === 'signed';
  const dis = locked ? 'disabled' : '';
  const calc = ataCalc(p, a);
  const missing = validateDocument({ docType: 'ata', company: state.settings.company, customer: p.customer, calc });
  if (!a.title) missing.push('Rubrik för ÄTA');
  if (!a.lines.length) missing.push('Minst en rad');
  const base = `atas.${idx}`;
  return `<p><a href="#/p/${p.id}/ata">← Alla ÄTA</a></p>
  <h2>ÄTA ${esc(a.number)}</h2>
  ${shareBox(a, 'ata', a.id)}
  ${locked ? '' : `<section class="card"><h3>1. Vad har ändrats?</h3>
    ${photosGrid(a.images || [], { action: 'add-ata-photo', removeAction: 'remove-ata-photo' })}
    <div style="margin-top:10px">${micTextarea('ata-input', `data-bind="${base}.input"`, a.input || '', 'T.ex. ”Golvlisten i hallen är rötskadad, kunden vill byta hela listen, ca 8 meter.”')}</div>
    ${btn('✨ Föreslå ÄTA med AI', 'ata-ai', { cls: 'dark block', busy: state.busy.ata, attrs: 'style="margin-top:10px"' })}
  </section>`}
  <section class="card"><h3>${locked ? 'ÄTA' : '2. Beskrivning till kunden'}</h3>
    ${seg(`${base}.type`, a.type, [['Tillägg', 'Tillägg'], ['Ändring', 'Ändring']], locked)}
    <div style="margin-top:10px">${field('Rubrik', `${base}.title`, { attrs: dis })}</div>
    <div class="field"><label for="ata-desc">Beskrivning</label><textarea id="ata-desc" style="min-height:80px" data-bind="${base}.description" ${dis}>${esc(a.description)}</textarea></div>
    ${field('Påverkan på tidplan', `${base}.scheduleImpact`, { attrs: dis })}
  </section>
  <section class="card"><h3>${locked ? 'Rader' : '3. Rader'}</h3>${linesEditor(a.lines, `${base}.lines`, p.calc.materialMarkupPercent, locked)}</section>
  <section class="card"><h3>Summa</h3><div id="live-summary">${summaryHtml(calc, { compact: false })}</div></section>
  ${missing.length && !locked ? `<div class="notice"><strong>Saknas innan ÄTA kan skickas:</strong><ul>${missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
  <div class="stack">
    ${btn('👁 Förhandsgranska', 'preview', { cls: 'block', attrs: `data-doc="ata" data-ata="${a.id}"` })}
    ${locked ? '' : btn(isOpen(a.status) ? '📨 Skicka ny version' : '📨 Skicka till kunden för godkännande', 'send', { cls: 'primary block', busy: state.busy.send, attrs: `data-ata="${a.id}" ${missing.length ? 'disabled' : ''}` })}
    ${locked || isOpen(a.status) ? '' : btn('Markera som godkänd på papper', 'manual-approve', { cls: 'ghost block small', attrs: `data-ata="${a.id}"` })}
    ${a.status === 'draft' ? btn('Ta bort ÄTA', 'delete-ata', { cls: 'danger block small', attrs: `data-ata="${a.id}"` }) : ''}
  </div>`;
}

// ---------- invoice ----------
function renderInvoice(p) {
  if (!p.invoice) {
    return `<section class="card"><h2>Fakturaunderlag</h2>
      <p class="muted">När jobbet är klart skapar du ett fakturaunderlag från den godkända offerten och alla godkända ÄTA.
      Justera faktisk tid, kontrollera ROT/RUT-uppgifterna och skriv ut, mejla eller exportera till ditt bokföringsprogram.</p>
      ${p.offer.status !== 'signed' ? '<div class="notice">Offerten är inte godkänd än.</div>' : ''}
      ${btn('🧾 Skapa fakturaunderlag', 'create-invoice', { cls: 'primary block' })}</section>`;
  }
  const inv = p.invoice;
  const d = docData(p, 'faktura');
  const missing = validateDocument({ docType: 'faktura', company: d.company, customer: d.customer, calc: d.calc });
  const labor = p.calc.pricingMode === 'itemized' ? p.calc.lines.filter((l) => l.kind === 'labor') : [];
  const pendingAtas = p.atas.filter((a) => a.status !== 'signed' && a.status !== 'withdrawn' && a.status !== 'declined');
  return `
  ${inv.invoicedAt ? `<div class="notice ok">Markerad som fakturerad ${new Date(inv.invoicedAt).toLocaleDateString('sv-SE')}.</div>` : ''}
  <section class="card"><h2>Faktura ${esc(inv.number)}</h2>
    <div class="grid2">${field('Fakturadatum', 'invoice.date', { type: 'date' })}
      <div class="field"><label>Visa för kunden</label>${seg('invoice.display', inv.display, [['specified', 'Specificerat'], ['total', 'Totalsumma']])}</div></div>
    <p class="small muted">Förfallodatum ${fmtDate(d.dueDate)} (${state.settings.terms.paymentDays} dagar).</p>
  </section>
  ${labor.length ? `<section class="card"><h2>Faktisk tid</h2><p class="small muted">Fyll i nedlagd tid om den skiljer sig från offerten.</p>
    ${labor.map((l) => `<div class="field"><label>${esc(l.description)} <span class="muted">(offert ${formatNumber(l.quantity)} ${esc(l.unit)})</span>
      <input type="text" inputmode="decimal" data-type="number" data-bind="invoice.laborOverrides.${l.id}" value="${esc(numVal(inv.laborOverrides?.[l.id]))}" placeholder="${formatNumber(l.quantity)}"></label></div>`).join('')}</section>` : ''}
  <section class="card"><h2>ÄTA</h2>
    ${approvedAtas(p).length ? `<ul class="list">${approvedAtas(p).map((a) => `<li>✔ ÄTA ${esc(a.number)} ${esc(a.title)} – ${kr(ataCalc(p, a).subtotalExVat)} exkl. moms</li>`).join('')}</ul>` : '<p class="muted small">Inga godkända ÄTA.</p>'}
    ${pendingAtas.length ? `<div class="notice">${pendingAtas.length} ÄTA är inte godkända och kommer inte med på fakturan.</div>` : ''}
  </section>
  ${customerCard(p)}
  ${rotFields(p, { title: 'ROT/RUT-uppgifter för ansökan', intro: 'Fylls i automatiskt när kunden godkänner offerten digitalt.' })}
  <section class="card"><h2>Summa</h2><div id="live-summary">${summaryHtml(d.calc, { margin: true })}</div></section>
  ${missing.length ? `<div class="notice"><strong>Saknas för en korrekt faktura:</strong><ul>${missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
  <div class="stack">
    ${btn('👁 Förhandsgranska / PDF', 'preview', { cls: 'block', attrs: 'data-doc="faktura"' })}
    ${btn('✉️ Skicka faktura via e-post', 'email-invoice', { cls: 'block', busy: state.busy.email })}
    ${btn('⬇️ Exportera CSV (Fortnox, Visma, Excel)', 'export-csv', { cls: 'block' })}
    ${inv.invoicedAt ? '' : btn('Markera som fakturerad', 'mark-invoiced', { cls: 'ghost block small' })}
  </div>
  <p class="hint" style="margin-top:12px">Byggkompis tar fram underlaget. Bokföring, kundreskontra och ROT-ansökan görs i ditt bokföringsprogram eller på Skatteverkets e-tjänst.</p>`;
}

// ---------- settings ----------
function sField(label, path, { type = 'text', hint = '', textarea = false, number = false } = {}) {
  const v = getPath(state.settings, path) ?? '';
  const id = `s-${path.replace(/\./g, '-')}`;
  return `<div class="field"><label for="${id}">${label}</label>${textarea
    ? `<textarea id="${id}" style="min-height:80px" data-bind-settings="${path}">${esc(v)}</textarea>`
    : `<input id="${id}" type="${number ? 'text' : type}" ${number ? 'inputmode="decimal" data-type="number"' : ''} data-bind-settings="${path}" value="${esc(number ? numVal(v) : v)}">`}
    ${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
}

function priceTable(list, cols, title, addLabel) {
  const rows = state.settings.priceList[list];
  return `<h3>${title}</h3><div class="pl-rows">${rows.map((r, i) => `<div class="pl-row">${cols.map(([key, label, kind]) => (kind === 'check'
    ? `<label class="check small"><input type="checkbox" data-bind-settings="priceList.${list}.${i}.${key}" ${r[key] ? 'checked' : ''}> ${label}</label>`
    : `<label class="pl-${kind || 'text'}">${label}<input type="text" ${kind === 'num' ? 'inputmode="decimal" data-type="number"' : ''} data-bind-settings="priceList.${list}.${i}.${key}" value="${esc(kind === 'num' ? numVal(r[key]) : (r[key] ?? ''))}"></label>`)).join('')}
    <button type="button" class="icon-btn" data-action="pl-remove" data-list="${list}" data-index="${i}" aria-label="Ta bort">✕</button></div>`).join('')}</div>
    ${btn(addLabel, 'pl-add', { cls: 'small', attrs: `data-list="${list}"` })}`;
}

function renderSettings() {
  const s = state.settings;
  const c = s.company;
  const orgHint = c.orgNumber ? (validOrgNumber(c.orgNumber) || validPersonalNumber(c.orgNumber) ? '<span class="ok-text">✔ Giltigt</span>' : '<span class="err-text">Kontrollera numret</span>') : 'Enskild firma: ditt personnummer';
  return `<h1>Inställningar</h1>
  ${state.config.accessCodeRequired ? `<section class="card"><h2>Åtkomstkod</h2>${sField('Kod från den som driftar appen', 'accessCode', { type: 'password' })}</section>` : ''}
  <section class="card"><h2>Företagsprofil</h2>
    <p class="small muted">Visas automatiskt på alla offerter, ÄTA och fakturor.</p>
    <div class="logo-row">${c.logo ? `<img src="${c.logo}" alt="Logotyp" class="logo-preview">` : '<div class="logo-preview empty-logo">Logga</div>'}
      <div class="row"><label class="btn small">Välj logotyp<input class="visually-hidden" type="file" accept="image/*" data-action="pick-logo"></label>
      ${c.logo ? btn('Ta bort', 'remove-logo', { cls: 'small ghost' }) : ''}</div></div>
    <div class="grid2">${sField('Företagsnamn', 'company.name')}${sField('Organisationsnummer', 'company.orgNumber', { hint: orgHint })}</div>
    <div class="grid2">${sField('Momsreg.nr', 'company.vatNumber', { hint: 'SE + org.nr + 01' })}${sField('Telefon', 'company.phone', { type: 'tel' })}</div>
    ${sField('Adress', 'company.address', { textarea: true })}
    <div class="grid2">${sField('E-post', 'company.email', { type: 'email', hint: 'Hit skickas besked när kunden godkänner' })}${sField('Webbplats', 'company.website')}</div>
    <div class="grid2">${sField('Bankgiro', 'company.bankgiro')}${sField('Swish', 'company.swish')}</div>
    <div class="grid2">${sField('Plusgiro', 'company.plusgiro')}${sField('IBAN', 'company.iban')}</div>
    <label class="check"><input type="checkbox" data-bind-settings="company.fSkatt" ${c.fSkatt ? 'checked' : ''}> Godkänd för F-skatt</label>
  </section>
  <section class="card"><h2>Prislista och timdebitering</h2>
    <p class="small muted">AI:n använder alltid dina priser. Alla belopp exkl. moms.</p>
    <div class="grid2">${sField('Materialpåslag (%)', 'priceList.materialMarkupPercent', { number: true, hint: 'Läggs på ditt grossistpris' })}
      ${sField('Egen kostnad per timme (kr)', 'internalHourlyCost', { number: true, hint: 'Lön + sociala avgifter. Bara för din marginal.' })}</div>
    ${priceTable('laborRates', [['name', 'Yrke'], ['price', 'Timpris', 'num']], 'Timpriser', '+ Lägg till yrke')}
    ${priceTable('fees', [['name', 'Avgift'], ['price', 'Pris', 'num'], ['unit', 'Enhet', 'unit'], ['auto', 'Alltid med', 'check']], 'Avgifter', '+ Lägg till avgift')}
    ${priceTable('rentals', [['name', 'Maskin/ställning'], ['price', 'Pris', 'num'], ['unit', 'Enhet', 'unit']], 'Hyra som faktureras kunden', '+ Lägg till hyresartikel')}
    ${priceTable('materials', [['name', 'Material'], ['cost', 'Inköp netto', 'num'], ['unit', 'Enhet', 'unit']], 'Egna materialpriser (grossistnetto)', '+ Lägg till material')}
    ${s.priceListConfirmed ? '<p class="small ok-text" style="margin-top:12px">✔ Prislistan är genomgången.</p>' : btn('✔ Prislistan stämmer', 'confirm-pricelist', { cls: 'dark block', attrs: 'style="margin-top:14px"' })}
  </section>
  <section class="card"><h2>Villkor</h2>
    <div class="grid2">${sField('Offert giltig (dagar)', 'terms.offerValidDays', { number: true })}${sField('Betalningsvillkor (dagar)', 'terms.paymentDays', { number: true })}</div>
    ${sField('Villkor mot privatpersoner', 'terms.consumer', { textarea: true })}
    ${sField('Villkor mot företag', 'terms.business', { textarea: true })}
    ${sField('Betalningstext', 'terms.payment', { textarea: true })}
  </section>
  <section class="card"><h2>Nummerserier</h2>
    <div class="grid2">${sField('Nästa offertnummer', 'nextNumbers.offert', { number: true })}${sField('Nästa fakturanummer', 'nextNumbers.faktura', { number: true })}</div>
  </section>
  <section class="card"><h2>Data</h2><p class="small muted">Jobb, bilder och kunduppgifter sparas i den här enheten. Bilder skickas till AI-tjänsten vid analys.
    Dokument som skickas för signering sparas på servern tills de gallras.</p>
    ${btn('Radera alla jobb och inställningar', 'wipe', { cls: 'danger' })}</section>
  <p class="small muted" style="text-align:center">${state.config.models ? `AI: kalkyl ${esc(state.config.models.analyze)} · ÄTA ${esc(state.config.models.ata)}${state.config.models.escalate ? ` · reserv ${esc(state.config.models.escalate)}` : ''}` : `AI-modell: ${esc(state.config.model || '–')}`}${state.config.demo ? ' (demoläge)' : ''}</p>`;
}

// ---------- overlay / preview ----------
function openOverlay(html) {
  const o = $('#overlay');
  o.innerHTML = html;
  o.hidden = false;
  document.body.style.overflow = 'hidden';
  fitPaper();
}
function closeOverlay() {
  const o = $('#overlay');
  o.hidden = true;
  o.innerHTML = '';
  document.body.style.overflow = '';
}
function fitPaper() {
  const paper = $('#doc-paper');
  if (!paper) return;
  const inner = paper.firstElementChild;
  const scale = Math.min(1, paper.clientWidth / 800);
  inner.style.transform = `scale(${scale})`;
  paper.style.height = `${inner.offsetHeight * scale}px`;
}
window.addEventListener('resize', fitPaper);

function previewDoc(el) {
  const p = state.project;
  const kind = el.dataset.doc;
  const ata = kind === 'ata' ? p.atas.find((a) => a.id === el.dataset.ata) : null;
  const d = docData(p, kind, ata);
  openOverlay(`<div class="sheet"><div class="actions">${btn('🖨 Skriv ut / PDF', 'print')}${btn('Stäng', 'close-overlay', { cls: 'dark' })}</div>
    <div class="paper" id="doc-paper"><div class="paper-inner">${renderDocument(d)}</div></div></div>`);
}

// ---------- actions ----------
async function addFiles(files, target, caption = '') {
  for (const f of [...files].slice(0, 8)) {
    try {
      target.push({ id: newId(), ...(await prepareImage(f)), ...(caption ? { caption } : {}) });
    } catch (err) { toast(err.message, 'error'); }
  }
}

function measurementsPayload(d) {
  const m = {};
  for (const [k, v] of Object.entries(d.measurements)) if (v !== '' && v != null) m[k] = Number(v);
  if (m.length && m.width && m.height) Object.assign(m, roomAreas(m));
  if (d.extraMeasures) m.övrigt = d.extraMeasures;
  return m;
}
const imagesPayload = (imgs) => imgs.slice(-8).map(({ data, mediaType, caption }) => ({ data, mediaType, caption }));

async function analyzeDraft() {
  const d = state.draft;
  if (!d.images.length) return;
  state.busy.analyze = true; render();
  try {
    const measurements = measurementsPayload(d);
    const res = await api.analyze({ images: imagesPayload(d.images), description: d.description, measurements,
      priceList: priceListForAI(state.settings.priceList) });
    const project = newProject({ images: d.images, description: d.description, measurements, plan: res.plan });
    await projects.save(project);
    state.project = project;
    state.draft = newDraft();
    state.busy.analyze = false;
    location.hash = `#/p/${project.id}/${project.plan.questions?.length ? 'overview' : 'calc'}`;
  } catch (err) {
    state.busy.analyze = false; render(); toast(err.message, 'error');
  }
}

const stripPlan = (plan) => ({ ...plan, materials: plan.materials.map(({ gross_quantity, packages, purchase_quantity, purchase_label, ...m }) => m) });

async function refine() {
  const p = state.project;
  const pending = p.pendingAnswers || {};
  const qs = p.plan.questions || [];
  const newAnswers = qs.filter((q) => q.kind !== 'photo' && pending[q.id] !== undefined && pending[q.id] !== '')
    .map((q) => ({ question: q.question, answer: String(pending[q.id]) }));
  qs.filter((q) => q.kind === 'photo' && p.images.some((im) => im.caption === q.question))
    .forEach((q) => newAnswers.push({ question: q.question, answer: 'Se bifogad bild med samma bildtext.' }));
  if (pending._extra) newAnswers.push({ question: 'Ytterligare information från hantverkaren', answer: pending._extra });
  if (!newAnswers.length && !p.newPhotos) { toast('Svara på någon fråga eller lägg till en bild först.', 'error'); return; }
  if (p.calc.edited && !confirm('Kalkylraderna ersätts med ett nytt förslag. Dina ändringar av raderna försvinner. Fortsätta?')) return;
  state.busy.refine = true; render();
  try {
    const answers = [...(p.answers || []), ...newAnswers];
    const res = await api.analyze({ images: imagesPayload(p.images), description: p.description, measurements: p.measurements,
      priceList: priceListForAI(state.settings.priceList), previousPlan: stripPlan(p.plan), answers });
    p.plan = res.plan; p.answers = answers; p.pendingAnswers = {}; p.newPhotos = false;
    p.calc.lines = linesFromPlan(res.plan, state.settings.priceList); p.calc.edited = false;
    if (p.offer.status === 'draft') {
      p.offer.scopeText = (res.plan.scope_of_work || []).join('\n');
      p.offer.reservationsText = (res.plan.reservations || []).join('\n');
    }
    await projects.save(p);
    toast('Kalkylen är uppdaterad.');
  } catch (err) { toast(err.message, 'error'); } finally { state.busy.refine = false; render(); }
}

function blankLine(kind) {
  const base = { id: `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, quantity: 1, source: 'manuell' };
  if (kind === 'labor') {
    const r = state.settings.priceList.laborRates[0];
    return { ...base, description: r ? `Arbete ${r.name.toLowerCase()}` : 'Arbete', unit: 'tim', unitPriceExVat: r?.price ?? 0 };
  }
  if (kind === 'material') return { ...base, description: '', unit: 'st', unitCostExVat: 0 };
  return { ...base, description: '', unit: kind === 'rental' ? 'dag' : 'st', unitPriceExVat: 0 };
}

function lineFromList(kind, item) {
  const id = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  if (kind === 'labor') return { id, kind, description: `Arbete ${item.name.toLowerCase()}`, quantity: 1, unit: 'tim', unitPriceExVat: item.price, source: 'prislista' };
  if (kind === 'material') return { id, kind, description: item.name, quantity: 1, unit: item.unit || 'st', unitCostExVat: item.cost, source: 'prislista' };
  return { id, kind, description: item.name, quantity: 1, unit: item.unit || (kind === 'rental' ? 'dag' : 'st'), unitPriceExVat: item.price, source: 'prislista' };
}

function markEdited(path) {
  if (path.startsWith('calc.lines')) state.project.calc.edited = true;
}

function target(el) {
  const p = state.project;
  const ataId = el.dataset.ata;
  if (ataId) {
    const a = p.atas.find((x) => x.id === ataId);
    return { obj: a, kind: 'ata', doc: () => docData(p, 'ata', a) };
  }
  return { obj: p.offer, kind: 'offert', doc: () => docData(p, 'offert') };
}

async function send(el) {
  const p = state.project;
  const t = target(el);
  const d = t.doc();
  const missing = validateDocument({ docType: t.kind, company: d.company, customer: d.customer, calc: d.calc });
  if (missing.length) { toast(`Saknas: ${missing[0]}`, 'error'); return; }
  state.busy.send = true; render();
  try {
    if (t.obj.share && isOpen(t.obj.status)) {
      await api.withdraw(t.obj.share.id, t.obj.share.ownerKey).catch(() => {});
    }
    const doc = shareDocument(d);
    const validDays = t.kind === 'offert' ? state.settings.terms.offerValidDays : 30;
    const expiresAt = new Date(`${addDays(t.kind === 'offert' ? p.offer.date : today(), validDays)}T23:59:59`).toISOString();
    const res = await api.share({ kind: t.kind, document: doc, expiresAt });
    t.obj.share = { id: res.id, token: res.token, ownerKey: res.ownerKey, url: res.url, sentAt: Date.now(), fingerprint: fingerprint(doc) };
    t.obj.status = 'sent';
    t.obj.response = null;
    if (t.kind === 'ata') t.obj.date = today();
    await projects.save(p);
    toast('Klart! Skicka länken till kunden.');
  } catch (err) { toast(err.message, 'error'); } finally { state.busy.send = false; render(); }
}

function shareText(el) {
  const p = state.project;
  const t = target(el);
  const d = t.doc();
  return shareMessage({ docType: t.kind, number: d.number, jobTitle: d.jobTitle, company: d.company, calc: d.calc, url: t.obj.share.url });
}

function applySigned(p, obj, view) {
  obj.status = view.status;
  if (view.response) obj.response = { ...view.response, decidedAt: view.decidedAt, docHash: view.docHash };
  if (view.status === 'signed' && view.response?.customer) {
    const c = view.response.customer;
    const cust = p.customer;
    if (c.buyers?.length) { cust.buyers = c.buyers; p.calc.buyerCount = Math.min(2, c.buyers.length); }
    for (const k of ['propertyType', 'propertyId', 'brfOrgNumber', 'apartmentNumber']) if (c[k]) cust[k] = c[k];
    if (c.email && !cust.email) cust.email = c.email;
    if (c.phone && !cust.phone) cust.phone = c.phone;
  }
}

async function refreshShares({ quiet = false } = {}) {
  const p = state.project;
  if (!p) return;
  const targets = [p.offer, ...p.atas].filter((o) => o.share && isOpen(o.status));
  if (!targets.length) return;
  let changed = false;
  for (const obj of targets) {
    try {
      const v = await api.shareStatus(obj.share.id, obj.share.ownerKey);
      if (v.status !== obj.status) {
        applySigned(p, obj, v);
        changed = true;
        if (v.status === 'signed') toast(`${obj === p.offer ? 'Offerten' : `ÄTA ${obj.number}`} är godkänd av kunden! 🎉`);
        if (v.status === 'declined') toast(`${obj === p.offer ? 'Offerten' : `ÄTA ${obj.number}`} avböjdes.`, 'error');
      }
    } catch (err) {
      if (!quiet) toast(err.message, 'error');
    }
  }
  if (changed && state.project === p) {
    await projects.save(p);
    const active = document.activeElement;
    if (!active || !['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) render();
  }
}

function schedulePolling() {
  clearInterval(state.pollTimer);
  const p = state.project;
  if (state.route.name !== 'project' || !p) return;
  if ([p.offer, ...p.atas].some((o) => o.share && isOpen(o.status))) {
    state.pollTimer = setInterval(() => refreshShares({ quiet: true }), 15000);
  }
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const actions = {
  tab: (el) => { location.hash = `#/p/${state.project.id}/${el.dataset.tab}`; },
  quick: (el) => {
    const ta = $('#desc');
    state.draft.description = `${state.draft.description ? `${state.draft.description.trimEnd()} ` : ''}${el.dataset.text}.`;
    ta.value = state.draft.description; ta.focus();
  },
  'remove-draft-photo': (el) => { state.draft.images.splice(Number(el.dataset.index), 1); render(); },
  'remove-ata-photo': (el) => {
    const a = state.project.atas.find((x) => x.id === state.route.sub);
    a.images.splice(Number(el.dataset.index), 1); saveProjectSoon(); render();
  },
  dictate: (el) => {
    if (state.stopDictation) { state.stopDictation(); state.stopDictation = null; render(); return; }
    try {
      const id = el.dataset.target;
      state.dictatingId = id;
      state.stopDictation = startDictation($(`#${id}`), {
        onEnd: () => { state.stopDictation = null; const b = $(`[data-target="${id}"]`); if (b) { b.classList.remove('recording'); b.textContent = '🎤'; } },
        onError: (m) => toast(m, 'error'),
      });
      el.classList.add('recording'); el.textContent = '■';
    } catch (err) { toast(err.message, 'error'); }
  },
  analyze: analyzeDraft,
  refine,
  'answer-choice': (el) => {
    const p = state.project;
    p.pendingAnswers = p.pendingAnswers || {};
    p.pendingAnswers[el.dataset.q] = el.dataset.value;
    saveProjectSoon(); render();
  },
  'delete-project': async () => {
    if (!confirm('Ta bort jobbet? Det går inte att ångra.')) return;
    await projects.remove(state.project.id); state.project = null; location.hash = '#/';
  },
  seg: (el) => {
    const { path, value } = el.dataset;
    const v = /^\d+$/.test(value) ? Number(value) : value;
    if (path.startsWith('settings.')) { setPath(state.settings, path.slice(9), v); saveSettingsNow(); render(); return; }
    const p = state.project;
    setPath(p, path, v);
    if (path === 'calc.pricingMode' && v === 'fixed' && !p.calc.fixedPriceExVat) {
      const c = offerCalc({ ...p, calc: { ...p.calc, pricingMode: 'itemized' } });
      p.calc.fixedPriceExVat = Math.round(c.subtotalExVat);
      p.calc.fixedHours = c.hours;
      p.calc.fixedLaborSharePercent = c.subtotalExVat ? Math.round((c.laborExVat / c.subtotalExVat) * 100) : 70;
    }
    if (path === 'customer.type' && v === 'company') p.calc.deduction = 'none';
    if (path === 'customer.type' && v === 'private') p.calc.reverseCharge = false;
    saveProjectSoon(); render();
  },
  'add-line': (el) => {
    const p = state.project;
    const list = getPath(p, el.dataset.list);
    list.push(blankLine(el.dataset.kind));
    markEdited(el.dataset.list);
    saveProjectSoon(); render();
    const inputs = view.querySelectorAll(`[data-bind^="${el.dataset.list}.${list.length - 1}.description"]`);
    inputs[0]?.focus();
  },
  'remove-line': (el) => {
    const p = state.project;
    const parts = el.dataset.path.split('.');
    const index = Number(parts.pop());
    getPath(p, parts.join('.')).splice(index, 1);
    markEdited(el.dataset.path);
    saveProjectSoon(); render();
  },
  'save-material': (el) => {
    const l = getPath(state.project, el.dataset.path);
    const name = l.description.replace(/\s*\([^)]*\)\s*$/, '').trim() || l.description;
    const list = state.settings.priceList.materials;
    const existing = list.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (existing) Object.assign(existing, { cost: Number(l.unitCostExVat) || 0, unit: l.unit });
    else list.push({ name, cost: Number(l.unitCostExVat) || 0, unit: l.unit });
    saveSettingsNow();
    l.source = 'prislista';
    saveProjectSoon(); render();
    toast(`”${name}” sparat i prislistan.`);
  },
  'copy-order': async () => {
    const p = state.project;
    const text = [`Beställning – ${p.plan.job_title}${p.customer.workAddress ? `, ${p.customer.workAddress}` : ''}`, '',
      ...p.calc.lines.filter((l) => l.kind === 'material' && Number(l.quantity) > 0).map((l) => `${formatNumber(l.quantity)} ${l.unit}  ${l.description}`)].join('\n');
    try {
      if (navigator.share) await navigator.share({ title: 'Beställning', text });
      else { await navigator.clipboard.writeText(text); toast('Beställningslistan är kopierad.'); }
    } catch { /* cancelled */ }
  },
  'add-buyer': () => { state.project.customer.buyers.push({ name: '', personalNumber: '' }); saveProjectSoon(); render(); },
  preview: previewDoc,
  print: () => window.print(),
  'close-overlay': closeOverlay,
  send,
  'share-sms': (el) => {
    const phone = (state.project.customer.phone || '').replace(/[^\d+]/g, '');
    window.location.href = `sms:${phone}?&body=${encodeURIComponent(shareText(el))}`;
  },
  'share-mail': async (el) => {
    const p = state.project;
    const t = target(el);
    const subject = `${t.kind === 'ata' ? 'ÄTA' : 'Offert'} ${t.doc().number} från ${state.settings.company.name}`;
    const text = shareText(el);
    if (state.config.emailEnabled && p.customer.email) {
      try {
        await api.email({ to: p.customer.email, subject, text,
          html: `<p>${esc(text).replace(esc(t.obj.share.url), `<a href="${esc(t.obj.share.url)}">${esc(t.obj.share.url)}</a>`)}</p>`,
          replyTo: state.settings.company.email || undefined });
        toast(`Skickat till ${p.customer.email}`);
        return;
      } catch (err) { toast(err.message, 'error'); return; }
    }
    window.location.href = `mailto:${encodeURIComponent(p.customer.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  },
  'share-native': async (el) => {
    try { await navigator.share({ title: 'Offert', text: shareText(el) }); } catch { /* cancelled */ }
  },
  'share-copy': async (el) => {
    const url = target(el).obj.share.url;
    try { await navigator.clipboard.writeText(url); toast('Länken är kopierad.'); } catch {
      const input = $(`#link-${el.dataset.ata || 'offer'}`); input?.select(); toast('Markera och kopiera länken.');
    }
  },
  'share-open': (el) => { window.open(target(el).obj.share.url, '_blank', 'noopener'); },
  'refresh-status': async () => {
    state.busy.refresh = true; render();
    await refreshShares();
    state.busy.refresh = false; render();
  },
  withdraw: async (el) => {
    if (!confirm('Återkalla länken? Kunden kan då inte längre godkänna.')) return;
    const t = target(el);
    try {
      const v = await api.withdraw(t.obj.share.id, t.obj.share.ownerKey);
      t.obj.status = v.status === 'withdrawn' ? 'withdrawn' : v.status;
      if (v.status !== 'withdrawn') applySigned(state.project, t.obj, v);
      await projects.save(state.project); render();
    } catch (err) { toast(err.message, 'error'); }
  },
  'manual-approve': async (el) => {
    const name = prompt('Vem godkände (namn)?', state.project.customer.name || '');
    if (!name) return;
    const t = target(el);
    t.obj.status = 'signed';
    t.obj.response = { method: 'på papper/muntligt', signerName: name, decidedAt: new Date().toISOString() };
    await projects.save(state.project); render();
  },
  'new-ata': async () => {
    const p = state.project;
    const n = p.atas.length + 1;
    const a = { id: newId(), number: `${p.offer.number}-${n}`, createdAt: Date.now(), type: 'Tillägg', title: '', description: '',
      scheduleImpact: '', input: '', images: [], lines: [], status: 'draft', share: null, response: null };
    p.atas.push(a);
    await projects.save(p);
    location.hash = `#/p/${p.id}/ata/${a.id}`;
  },
  'ata-ai': async () => {
    const p = state.project;
    const a = p.atas.find((x) => x.id === state.route.sub);
    const description = (a.input || '').trim();
    if (description.length < 3) { toast('Beskriv vad som har ändrats först.', 'error'); $('#ata-input')?.focus(); return; }
    state.busy.ata = true; render();
    try {
      const res = await api.ata({ images: imagesPayload(a.images || []).slice(-4), description, jobTitle: p.plan?.job_title,
        priceList: priceListForAI(state.settings.priceList) });
      const s = res.ata;
      Object.assign(a, { title: s.title, type: s.type, description: s.customer_description, scheduleImpact: s.schedule_impact || '',
        lines: linesFromPlan(s, state.settings.priceList, { includeAutoFees: false }) });
      await projects.save(p);
      toast('Förslaget är klart. Kontrollera raderna.');
    } catch (err) { toast(err.message, 'error'); } finally { state.busy.ata = false; render(); }
  },
  'delete-ata': async (el) => {
    if (!confirm('Ta bort ÄTA?')) return;
    const p = state.project;
    p.atas = p.atas.filter((a) => a.id !== el.dataset.ata);
    await projects.save(p);
    location.hash = `#/p/${p.id}/ata`;
  },
  'create-invoice': async () => {
    const p = state.project;
    const s = state.settings;
    p.invoice = { number: String(s.nextNumbers.faktura), date: today(), display: 'specified', laborOverrides: {}, notes: '' };
    s.nextNumbers.faktura = Number(s.nextNumbers.faktura) + 1;
    saveSettingsNow();
    await projects.save(p); render();
  },
  'mark-invoiced': async () => { state.project.invoice.invoicedAt = Date.now(); await projects.save(state.project); render(); },
  'export-csv': () => {
    const p = state.project;
    const d = docData(p, 'faktura');
    download(`fakturaunderlag-${d.number}.csv`, toCsv(d.calc, { number: d.number, customerName: p.customer.name }), 'text/csv;charset=utf-8');
  },
  'email-invoice': async () => {
    const p = state.project;
    const d = docData(p, 'faktura');
    if (!p.customer.email) { toast('Ange kundens e-post under Kund först.', 'error'); return; }
    const subject = `Faktura ${d.number} – ${d.jobTitle}`;
    if (state.config.emailEnabled) {
      state.busy.email = true; render();
      try {
        await api.email({ to: p.customer.email, subject, html: renderDocument(d), text: invoiceText(d), replyTo: d.company.email || undefined });
        toast(`Skickat till ${p.customer.email}`);
      } catch (err) { toast(err.message, 'error'); } finally { state.busy.email = false; render(); }
    } else {
      window.location.href = `mailto:${encodeURIComponent(p.customer.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(invoiceText(d))}`;
      toast('Spara fakturan som PDF (Förhandsgranska → Skriv ut) och bifoga den i mejlet.');
    }
  },
  'pl-add': (el) => {
    const blank = { laborRates: { name: '', price: 0 }, fees: { name: '', price: 0, unit: 'st', auto: false },
      rentals: { name: '', price: 0, unit: 'dag' }, materials: { name: '', cost: 0, unit: 'st' } }[el.dataset.list];
    state.settings.priceList[el.dataset.list].push(blank);
    saveSettingsNow(); render();
  },
  'pl-remove': (el) => {
    state.settings.priceList[el.dataset.list].splice(Number(el.dataset.index), 1);
    saveSettingsNow(); render();
  },
  'confirm-pricelist': () => { state.settings.priceListConfirmed = true; saveSettingsNow(); render(); toast('Prislistan är sparad.'); },
  'remove-logo': () => { state.settings.company.logo = ''; saveSettingsNow(); render(); },
  wipe: async () => {
    if (!confirm('Radera alla jobb, bilder och inställningar på den här enheten?')) return;
    await projects.clear(); localStorage.clear();
    state.settings = loadSettings(); state.project = null; state.draft = newDraft();
    toast('All data raderad.'); location.hash = '#/'; render();
  },
};

// ---------- live updates while typing ----------
function updateLive() {
  const p = state.project;
  if (!p) return;
  const markup = p.calc.materialMarkupPercent;
  view.querySelectorAll('[data-amount-for]').forEach((el) => {
    const l = getPath(p, el.dataset.amountFor);
    if (l) el.textContent = kr(priceLine(l, markup).amountExVat);
  });
  view.querySelectorAll('[data-sell-for]').forEach((el) => {
    const l = getPath(p, el.dataset.sellFor);
    if (l) el.textContent = `Säljpris ${kr(priceLine(l, markup).unitPriceExVat)}/${l.unit} (påslag ${markup} %)`;
  });
  const box = $('#live-summary');
  if (!box) return;
  const { tab, sub } = state.route;
  if (tab === 'calc') box.innerHTML = summaryHtml(offerCalc(p), { margin: true });
  else if (tab === 'offer') box.innerHTML = summaryHtml(offerCalc(p), { compact: true });
  else if (tab === 'invoice') box.innerHTML = summaryHtml(invoiceCalc(p), { margin: true });
  else if (tab === 'ata' && sub) {
    const a = p.atas.find((x) => x.id === sub);
    if (a) box.innerHTML = summaryHtml(ataCalc(p, a));
  }
}

function handleBind(el, { rerender = false } = {}) {
  if (el.dataset.bindDraft) {
    setPath(state.draft, el.dataset.bindDraft, readInput(el));
    if (el.dataset.bindDraft.startsWith('measurements.')) { const a = $('#areas'); if (a) a.innerHTML = areasText(state.draft.measurements); }
  } else if (el.dataset.bindSettings) {
    setPath(state.settings, el.dataset.bindSettings, readInput(el));
    saveSettingsNow();
    if (rerender) render();
  } else if (el.dataset.bind && state.project) {
    setPath(state.project, el.dataset.bind, readInput(el));
    markEdited(el.dataset.bind);
    saveProjectSoon();
    if (rerender) render(); else updateLive();
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const action = el.dataset?.action;
  if (action === 'pick-photos') { await addFiles(el.files, state.draft.images); render(); return; }
  if (action === 'add-project-photo') {
    const p = state.project;
    await addFiles(el.files, p.images, el.dataset.caption || '');
    p.newPhotos = true; await projects.save(p); render();
    toast('Bilden är tillagd. Tryck ”Uppdatera kalkylen” när du är klar.');
    return;
  }
  if (action === 'add-ata-photo') {
    const a = state.project.atas.find((x) => x.id === state.route.sub);
    a.images = a.images || [];
    await addFiles(el.files, a.images);
    await projects.save(state.project); render();
    return;
  }
  if (action === 'pick-logo') {
    try { state.settings.company.logo = await prepareLogo(el.files[0]); saveSettingsNow(); render(); } catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'add-from-list') {
    const [kind, i] = el.value.split(':');
    if (!kind) return;
    const listKey = { labor: 'laborRates', fee: 'fees', rental: 'rentals', material: 'materials' }[kind];
    const item = state.settings.priceList[listKey][Number(i)];
    getPath(state.project, el.dataset.list).push(lineFromList(kind, item));
    markEdited(el.dataset.list);
    saveProjectSoon(); render();
    return;
  }
  // Checkboxes and fields that change what is shown: re-render.
  const structural = el.type === 'checkbox' || el.type === 'date'
    || /^(customer\.buyers\.\d+\.personalNumber|company\.orgNumber|calc\.materialMarkupPercent)$/.test(el.dataset?.bind || el.dataset?.bindSettings || '');
  if (el.dataset?.bindDraft || el.dataset?.bindSettings || el.dataset?.bind) handleBind(el, { rerender: structural });
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.type === 'checkbox' || el.dataset?.action) return;
  if (el.dataset?.bindDraft || el.dataset?.bindSettings || el.dataset?.bind) handleBind(el);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#overlay').hidden) closeOverlay();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshShares({ quiet: true }); });
window.addEventListener('hashchange', () => { closeOverlay(); render(); window.scrollTo(0, 0); });

async function init() {
  try {
    state.config = await api.config();
    if (state.config.demo) {
      const b = $('#banner');
      b.textContent = 'Demoläge: servern har ingen API-nyckel, så AI-förslagen är exempeldata.';
      b.hidden = false;
    }
  } catch { /* offline: keep defaults */ }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => {});
}

init();
