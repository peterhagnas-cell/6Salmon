// Customer side: review an offert or ÄTA, fill in ROT/RUT details, sign with BankID or a drawn signature.
import { api } from './api.js';
import { renderDocument, esc } from './document.js';
import { kr } from '../shared/invoice.js';
import { validPersonalNumber, validOrgNumber, validPropertyId, validEmail } from '../shared/validate.js';

const $ = (sel, root = document) => root.querySelector(sel);
const root = $('#sign');
const token = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');

const state = {
  share: null,
  busy: false,
  form: {
    signerName: '', email: '', phone: '', accept: false,
    buyers: [{ name: '', personalNumber: '' }], propertyType: 'house', propertyId: '', brfOrgNumber: '', apartmentNumber: '',
    declineReason: '',
  },
  signature: { empty: true },
  receipt: null,
  method: 'bankid',    // 'bankid' | 'drawn' – BankID first when the server offers it
  bankid: null,        // running BankID order
};

const isMobile = window.matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent);

// BankID's recommended user messages (RFA codes).
const BANKID_PENDING = {
  outstandingTransaction: () => (state.bankid?.qrMode ? 'Starta BankID-appen i mobilen och skanna QR-koden.' : 'Tryck på Öppna BankID-appen för att signera.'),
  noClient: () => 'Starta BankID-appen.',
  started: () => 'Söker efter BankID, det kan ta en liten stund …',
  userSign: () => 'Skriv in din säkerhetskod i BankID-appen och välj Skriv under.',
  userCallConfirm: () => 'Bekräfta i BankID-appen.',
  userMrtd: () => 'Följ instruktionerna i BankID-appen.',
};
const BANKID_FAILED = {
  expiredTransaction: 'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Om du inte har något giltigt BankID kan du skaffa ett hos din bank. Försök sedan igen.',
  certificateErr: 'Det BankID du försöker använda är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din internetbank.',
  userCancel: 'Åtgärden avbruten.',
  cancelled: 'Åtgärden avbruten. Försök igen.',
  startFailed: 'BankID-appen verkar inte finnas i din dator eller telefon. Installera den och skaffa ett BankID hos din internetbank.',
  userDeclinedCall: 'Åtgärden avbruten.',
};

function toast(msg, type = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast no-print ${type}`;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, type === 'error' ? 7000 : 3500);
}

const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { dateStyle: 'long', timeStyle: 'short' }) : '');
const KIND = { offert: 'offerten', ata: 'ÄTA-arbetet' };

function statusBanner(s) {
  const what = KIND[s.kind] || 'dokumentet';
  if (s.status === 'signed') return `<div class="notice ok"><strong>✔ Godkänd</strong> ${fmtDateTime(s.decidedAt)}${s.signerName ? ` av ${esc(s.signerName)}` : ''}.</div>`;
  if (s.status === 'declined') return `<div class="notice">Du har avböjt ${what}. Kontakta hantverkaren om du ändrar dig.</div>`;
  if (s.status === 'withdrawn') return `<div class="notice">Hantverkaren har dragit tillbaka ${what}. Du har troligen fått en ny länk.</div>`;
  if (s.status === 'expired') return `<div class="notice">${what[0].toUpperCase()}${what.slice(1)} har gått ut. Kontakta hantverkaren för en ny.</div>`;
  return '';
}

function field(label, key, { type = 'text', hint = '', attrs = '', value } = {}) {
  const v = value ?? state.form[key] ?? '';
  return `<div class="field"><label for="f-${key}">${label}</label><input id="f-${key}" type="${type}" data-key="${key}" value="${esc(v)}" ${attrs}>${hint ? `<div class="hint" id="h-${key}">${hint}</div>` : ''}</div>`;
}

const pnHint = (pn) => (!pn ? 'ÅÅÅÅMMDD-NNNN' : validPersonalNumber(pn) ? '<span class="ok-text">✔ Giltigt personnummer</span>' : '<span class="err-text">Kontrollera personnumret</span>');

function rotForm(calc) {
  const type = calc.deductionType;
  const f = state.form;
  const buyers = f.buyers.map((b, i) => `<div class="grid2">
      <div class="field"><label for="b${i}n">Köpare ${i + 1}, namn</label><input id="b${i}n" type="text" autocomplete="name" data-buyer="${i}" data-bkey="name" value="${esc(b.name)}"></div>
      <div class="field"><label for="b${i}p">Personnummer</label><input id="b${i}p" type="text" inputmode="numeric" data-buyer="${i}" data-bkey="personalNumber" value="${esc(b.personalNumber)}" placeholder="ÅÅÅÅMMDD-NNNN">
        <div class="hint" id="hb${i}">${pnHint(b.personalNumber)}</div></div></div>`).join('');
  const property = type !== 'ROT' ? '' : `
    <div class="field"><label>Typ av bostad</label><div class="seg" role="group">
      <button type="button" data-prop="house" aria-pressed="${f.propertyType === 'house'}">Villa/fritidshus</button>
      <button type="button" data-prop="brf" aria-pressed="${f.propertyType === 'brf'}">Bostadsrätt</button></div></div>
    ${f.propertyType === 'brf'
    ? `<div class="grid2">${field('Bostadsrättsföreningens org.nr', 'brfOrgNumber', { hint: 'Finns på avgiftsavin eller hos föreningen' })}
        ${field('Lägenhetsnummer', 'apartmentNumber', { hint: 'Skatteverkets fyrsiffriga nummer', attrs: 'inputmode="numeric"' })}</div>`
    : field('Fastighetsbeteckning', 'propertyId', { hint: 'T.ex. Uppsala Kåbo 1:23. Finns på lantmateriet.se eller i lagfarten.' })}`;
  return `<section class="card no-print"><h2>Uppgifter för ${type}-avdrag</h2>
    <p class="small muted">Hantverkaren behöver uppgifterna för att ansöka om ${type}-avdraget hos Skatteverket. Avdraget dras direkt på fakturan
      (${kr(calc.deduction, 0)} enligt ${KIND.offert}).</p>
    ${buyers}
    ${f.buyers.length < 2 ? '<button type="button" class="btn small" data-action="add-buyer">+ Vi är två som delar avdraget</button>' : ''}
    <div style="margin-top:12px">${property}</div>
  </section>`;
}

function signForm(s) {
  const d = s.document;
  const needsRot = s.kind === 'offert' && d.calc.deductionType && d.calc.deductionType !== 'none';
  const f = state.form;
  const methods = s.signMethods || ['drawn'];
  const bankid = state.method === 'bankid';
  const label = s.kind === 'ata' ? 'ÄTA' : 'offert';
  return `${needsRot ? rotForm(d.calc) : ''}
  <section class="card sign-box no-print"><h2>Godkänn ${KIND[s.kind] || 'dokumentet'}</h2>
    ${methods.length > 1 ? `<div class="field"><label>Hur vill du signera?</label><div class="seg" role="group">
      <button type="button" data-method="bankid" aria-pressed="${bankid}">BankID</button>
      <button type="button" data-method="drawn" aria-pressed="${!bankid}">Rita signatur</button></div></div>` : ''}
    <div class="grid2">${field('E-post (för kvitto)', 'email', { type: 'email', attrs: 'autocomplete="email"' })}${field('Mobil', 'phone', { type: 'tel', attrs: 'autocomplete="tel"' })}</div>
    ${bankid ? '' : `${field('Ditt namn', 'signerName', { attrs: 'autocomplete="name"' })}
    <label>Signera med fingret eller musen</label>
    <div class="sig-wrap"><canvas class="sig-pad" id="sig" aria-label="Signaturyta"></canvas><div class="sig-hint" id="sig-hint">Rita din signatur här</div></div>
    <div class="row" style="justify-content:flex-end;margin:6px 0 12px"><button type="button" class="btn small ghost" data-action="clear-sig">Rensa</button></div>`}
    <label class="check"><input type="checkbox" data-key="accept" ${f.accept ? 'checked' : ''}> Jag har läst ${KIND[s.kind] || 'dokumentet'} inklusive villkor och beställer arbetet enligt ovan.</label>
    ${bankid
    ? `<div id="bankid-panel" style="margin-top:14px">${bankidPanel()}</div>`
    : `<button type="button" class="btn primary block" style="margin-top:14px" data-action="sign" ${state.busy ? 'disabled' : ''}>${state.busy ? '<span class="spinner"></span>' : ''}✔ Godkänn ${label}</button>`}
    <details style="margin-top:14px"><summary class="small muted" style="cursor:pointer">Vill du inte godkänna?</summary>
      <div class="field" style="margin-top:8px"><label for="f-declineReason">Meddelande till hantverkaren (valfritt)</label>
        <textarea id="f-declineReason" data-key="declineReason" style="min-height:70px">${esc(f.declineReason)}</textarea></div>
      <button type="button" class="btn danger small" data-action="decline">Avböj</button></details>
    <p class="hint" style="margin-top:12px">Vid godkännandet sparas ${bankid ? 'namn och personnummer från BankID, BankID-underskriften' : 'namn, signatur'}, tidpunkt, IP-adress och ett kontrollvärde för dokumentet som bevis på avtalet.</p>
  </section>`;
}

function bankidPanel() {
  const b = state.bankid;
  const label = state.share.kind === 'ata' ? 'ÄTA' : 'offert';
  if (!b || b.status === 'failed') {
    return `${b?.message ? `<div class="notice" role="alert">${esc(b.message)}</div>` : ''}
      <button type="button" class="btn bankid-btn block" data-action="bankid-start" ${state.busy ? 'disabled' : ''}>${state.busy ? '<span class="spinner"></span>' : ''}Signera ${label} med BankID</button>`;
  }
  const universal = `https://app.bankid.com/?autostarttoken=${encodeURIComponent(b.autoStartToken)}&redirect=null`;
  const local = `bankid:///?autostarttoken=${encodeURIComponent(b.autoStartToken)}&redirect=null`;
  const qr = `<div class="bankid-qr" aria-label="QR-kod för BankID">${b.qr}</div>`;
  return `<div class="bankid-box">
    <p class="bankid-msg" role="status" aria-live="polite">${esc(b.message)}</p>
    ${b.qrMode
    ? `${qr}<p class="small muted">Öppna BankID-appen, tryck på QR-symbolen och skanna koden.</p>
       <a class="btn small ghost" href="${isMobile ? universal : local}" data-action="bankid-same-device">BankID på den här enheten</a>`
    : `<a class="btn bankid-btn block" href="${universal}">Öppna BankID-appen</a>
       <button type="button" class="btn small ghost" data-action="bankid-qr">BankID på en annan enhet (QR-kod)</button>`}
    <button type="button" class="btn small ghost danger" data-action="bankid-cancel">Avbryt</button>
  </div>`;
}

function updateBankIdPanel({ full = false } = {}) {
  const panel = $('#bankid-panel');
  if (!panel) return;
  const b = state.bankid;
  const qrEl = panel.querySelector('.bankid-qr');
  const msgEl = panel.querySelector('.bankid-msg');
  if (!full && b?.status === 'pending' && msgEl && (qrEl || !b.qrMode)) {
    msgEl.textContent = b.message;
    if (qrEl) qrEl.innerHTML = b.qr;
    return;
  }
  panel.innerHTML = bankidPanel();
}

function customerPayload() {
  const f = state.form;
  return {
    email: f.email || undefined, phone: f.phone || undefined,
    buyers: f.buyers.filter((b) => b.name || b.personalNumber),
    propertyType: f.propertyType, propertyId: f.propertyId, brfOrgNumber: f.brfOrgNumber, apartmentNumber: f.apartmentNumber,
  };
}

async function startBankId() {
  const missing = clientMissing();
  if (missing.length) { toast(`Fyll i ${missing.join(', ')}.`, 'error'); return; }
  state.busy = true;
  updateBankIdPanel({ full: true });
  try {
    const r = await api.bankidStart(token, { accept: true, customer: customerPayload() });
    state.bankid = { ...r, status: 'pending', hintCode: 'outstandingTransaction', qrMode: !isMobile };
    state.bankid.message = BANKID_PENDING.outstandingTransaction();
    state.busy = false;
    updateBankIdPanel({ full: true });
    pollBankId(r.orderRef);
  } catch (err) {
    state.busy = false;
    state.bankid = { status: 'failed', message: err.message };
    updateBankIdPanel({ full: true });
    if (err.status === 409) await load();
  }
}

async function pollBankId(orderRef) {
  await new Promise((r) => { setTimeout(r, 1000); });
  const b = state.bankid;
  if (!b || b.orderRef !== orderRef || b.status !== 'pending') return;
  let res;
  try {
    res = await api.bankidCollect(token, orderRef);
  } catch (err) {
    if (err.status === 409) { state.bankid = null; toast(err.message, 'error'); await load(); return; }
    if (!err.status || err.status >= 500) { pollBankId(orderRef); return; } // temporary network problem: keep trying
    state.bankid = { status: 'failed', message: err.message };
    updateBankIdPanel({ full: true });
    return;
  }
  if (state.bankid?.orderRef !== orderRef) return; // cancelled meanwhile
  if (res.status === 'pending') {
    Object.assign(b, { hintCode: res.hintCode, qr: res.qr || b.qr });
    b.message = (BANKID_PENDING[res.hintCode] || BANKID_PENDING.outstandingTransaction)();
    updateBankIdPanel();
    pollBankId(orderRef);
  } else if (res.status === 'failed') {
    state.bankid = { status: 'failed', message: BANKID_FAILED[res.hintCode] || 'Okänt fel. Försök igen.' };
    updateBankIdPanel({ full: true });
  } else {
    state.bankid = null;
    state.receipt = { method: 'BankID', signerName: res.signerName, personalNumber: res.personalNumber, decidedAt: res.decidedAt, docHash: res.docHash };
    state.share.status = 'signed';
    render();
    window.scrollTo(0, 0);
  }
}

async function cancelBankId() {
  const b = state.bankid;
  state.bankid = null;
  updateBankIdPanel({ full: true });
  if (b?.orderRef) await api.bankidCancel(token, b.orderRef).catch(() => {});
}

function paper(doc) {
  return `<div class="paper" id="doc-paper"><div class="paper-inner">${renderDocument(doc)}</div></div>`;
}

function render() {
  const s = state.share;
  if (!s) return;
  const d = s.document;
  $('#brand').textContent = d.company?.name || 'Granska och godkänn';
  document.title = `${s.kind === 'ata' ? 'ÄTA' : 'Offert'} ${d.number || ''} – ${d.company?.name || ''}`;
  if (state.receipt) {
    const r = state.receipt;
    root.innerHTML = `<section class="card receipt"><div class="big">✅</div><h1>Tack! ${s.kind === 'ata' ? 'ÄTA-arbetet är godkänt' : 'Offerten är godkänd'}.</h1>
      <p>${esc(d.company?.name || 'Hantverkaren')} har fått besked.</p>
      <p class="small muted">${r.method === 'BankID' ? `Signerat med BankID av ${esc(r.signerName)}<br>` : ''}Godkänt ${fmtDateTime(r.decidedAt)}<br>Dokument-ID ${esc(String(r.docHash).slice(0, 16))}</p>
      <button type="button" class="btn" data-action="print">🖨 Spara kopia som PDF</button></section>
      ${paper({ ...d, signature: { method: r.method, signerName: r.signerName || state.form.signerName, personalNumber: r.personalNumber, signatureImage: r.signatureImage, decidedAt: r.decidedAt, docHash: r.docHash } })}`;
    fitPaper();
    return;
  }
  const open = s.status === 'sent' || s.status === 'viewed';
  root.innerHTML = `${statusBanner(s)}
    ${open ? `<section class="card no-print"><h1 style="margin-bottom:4px">${s.kind === 'ata' ? 'ÄTA' : 'Offert'} från ${esc(d.company?.name || '')}</h1>
      <p class="muted" style="margin:0">${esc(d.jobTitle || '')} · Att betala <strong>${kr(d.calc.toPay, 0)}</strong>${d.calc.deduction ? ` efter ${d.calc.deductionType}-avdrag` : ''}</p>
      <p class="small muted" style="margin-top:6px">Läs igenom dokumentet nedan och godkänn längst ner.</p></section>` : ''}
    ${paper(d)}
    ${open ? signForm(s) : `<div class="row no-print" style="margin-top:12px"><button type="button" class="btn" data-action="print">🖨 Skriv ut / PDF</button></div>`}`;
  fitPaper();
  if (open && state.method === 'drawn') setupPad();
}

function fitPaper() {
  const p = $('#doc-paper');
  if (!p) return;
  const inner = p.firstElementChild;
  const scale = Math.min(1, p.clientWidth / 800);
  inner.style.transform = `scale(${scale})`;
  p.style.height = `${inner.offsetHeight * scale}px`;
}
window.addEventListener('resize', () => { fitPaper(); });

// ---- signature pad ----
let pad;
function setupPad() {
  const canvas = $('#sig');
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#13212c';
  state.signature = { empty: true, length: 0 };
  let last = null;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    last = pos(e);
    ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    state.signature.length += Math.hypot(p.x - last.x, p.y - last.y);
    if (state.signature.length > 30) { state.signature.empty = false; $('#sig-hint')?.remove(); }
    last = p;
    e.preventDefault();
  });
  const end = () => { last = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  pad = { canvas, clear: () => { ctx.clearRect(0, 0, canvas.width, canvas.height); state.signature = { empty: true, length: 0 }; } };
}

/** Signature on white background, trimmed in size to keep the upload small. */
function signatureImage() {
  const src = pad.canvas;
  const out = document.createElement('canvas');
  const scale = Math.min(1, 600 / src.width);
  out.width = Math.round(src.width * scale);
  out.height = Math.round(src.height * scale);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

// ---- validation ----
function clientMissing() {
  const s = state.share;
  const f = state.form;
  const missing = [];
  const d = s.document;
  if (s.kind === 'offert' && d.calc.deductionType && d.calc.deductionType !== 'none') {
    const buyers = f.buyers.filter((b) => b.name || b.personalNumber);
    if (!buyers.length) missing.push('namn och personnummer för köparen');
    buyers.forEach((b, i) => {
      if (!b.name) missing.push(`namn för köpare ${i + 1}`);
      if (!validPersonalNumber(b.personalNumber)) missing.push(`giltigt personnummer för köpare ${i + 1}`);
    });
    if (d.calc.deductionType === 'ROT') {
      if (f.propertyType === 'brf') {
        if (!validOrgNumber(f.brfOrgNumber)) missing.push('föreningens organisationsnummer');
        if (!f.apartmentNumber) missing.push('lägenhetsnummer');
      } else if (!validPropertyId(f.propertyId)) missing.push('fastighetsbeteckning (t.ex. Uppsala Kåbo 1:23)');
    }
  }
  if (f.email && !validEmail(f.email)) missing.push('en giltig e-postadress');
  if (state.method === 'drawn') {
    if (f.signerName.trim().length < 2) missing.push('ditt namn');
    if (state.signature.empty) missing.push('din signatur');
  }
  if (!f.accept) missing.push('kryss i rutan att du godkänner');
  return missing;
}

async function sign() {
  const missing = clientMissing();
  if (missing.length) { toast(`Fyll i ${missing.join(', ')}.`, 'error'); return; }
  const f = state.form;
  const sig = signatureImage();
  state.busy = true;
  const btn = $('[data-action="sign"]');
  if (btn) btn.disabled = true;
  try {
    const res = await api.sign(token, {
      signerName: f.signerName.trim(), signatureImage: sig, accept: true, customer: customerPayload(),
    });
    state.receipt = { ...res, signatureImage: sig };
    state.share.status = 'signed';
    render();
    window.scrollTo(0, 0);
  } catch (err) {
    toast(err.message, 'error');
    if (err.status === 409) await load();
  } finally {
    state.busy = false;
    const b = $('[data-action="sign"]');
    if (b) b.disabled = false;
  }
}

async function decline() {
  if (!confirm('Vill du avböja? Hantverkaren får ett meddelande.')) return;
  try {
    await api.decline(token, { reason: state.form.declineReason });
    await load();
  } catch (err) { toast(err.message, 'error'); }
}

// ---- events ----
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.key) {
    state.form[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
  } else if (el.dataset.buyer !== undefined) {
    const b = state.form.buyers[Number(el.dataset.buyer)];
    b[el.dataset.bkey] = el.value;
    if (el.dataset.bkey === 'personalNumber') $(`#hb${el.dataset.buyer}`).innerHTML = pnHint(el.value);
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.type === 'checkbox' && el.dataset.key) state.form[el.dataset.key] = el.checked;
});
document.addEventListener('click', (e) => {
  const prop = e.target.closest('[data-prop]');
  if (prop) { state.form.propertyType = prop.dataset.prop; rerenderKeepingSignature(); return; }
  const method = e.target.closest('[data-method]');
  if (method) {
    if (state.bankid?.status === 'pending') { toast('Avbryt BankID först.', 'error'); return; }
    state.method = method.dataset.method;
    state.bankid = null;
    rerenderKeepingSignature();
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'sign') sign();
  else if (a === 'bankid-start') startBankId();
  else if (a === 'bankid-cancel') cancelBankId();
  else if (a === 'bankid-qr') { if (state.bankid) { state.bankid.qrMode = true; state.bankid.message = BANKID_PENDING.outstandingTransaction(); updateBankIdPanel({ full: true }); } }
  else if (a === 'decline') decline();
  else if (a === 'clear-sig') { pad?.clear(); if (!$('#sig-hint')) $('.sig-wrap').insertAdjacentHTML('beforeend', '<div class="sig-hint" id="sig-hint">Rita din signatur här</div>'); }
  else if (a === 'add-buyer') { state.form.buyers.push({ name: '', personalNumber: '' }); rerenderKeepingSignature(); }
  else if (a === 'print') window.print();
});

// Re-render the form without losing a drawn signature.
function rerenderKeepingSignature() {
  const had = state.method === 'drawn' && !state.signature.empty && pad?.canvas.isConnected ? pad.canvas.toDataURL() : null;
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
  if (had) {
    const img = new Image();
    img.onload = () => {
      const ctx = pad.canvas.getContext('2d');
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(img, 0, 0); ctx.restore();
      state.signature = { empty: false, length: 999 };
      $('#sig-hint')?.remove();
    };
    img.src = had;
  }
}

async function load() {
  try {
    state.share = await api.publicShare(token);
    const methods = state.share.signMethods || ['drawn'];
    if (!methods.includes(state.method)) state.method = methods[0];
    render();
  } catch (err) {
    root.innerHTML = `<section class="card empty"><div class="icon">🔍</div><h1>Dokumentet hittades inte</h1>
      <p class="muted">${esc(err.status === 404 ? 'Länken är felaktig eller så har dokumentet tagits bort.' : err.message)}</p></section>`;
  }
}

load();
