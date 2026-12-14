// Renders an offert, ÄTA or fakturaunderlag as self-contained HTML with inline
// styles, so the same markup works on screen, on the customer's signing page,
// in print/PDF and in e-mail.
import { kr, LINE_KINDS } from '../shared/invoice.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export const fmtDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('sv-SE') : '');
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : '');
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
const qty = (n) => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(n);
const TITLES = { offert: 'OFFERT', ata: 'ÄTA', faktura: 'FAKTURA' };

const C = { ink: '#1f2a33', muted: '#5d6b75', line: '#e2ddd5', accent: '#e8661c', ok: '#2f7d4f' };

function linesTable(calc, display) {
  const td = `padding:7px 6px;border-bottom:1px solid ${C.line};vertical-align:top;`;
  const tdr = `${td}text-align:right;white-space:nowrap;`;
  const th = `padding:6px;border-bottom:2px solid ${C.ink};text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:${C.muted};`;
  const multi = calc.sections.length > 1;
  let rows = '';
  for (const s of calc.sections) {
    if (display === 'total' || s.fixed) {
      rows += `<tr><td style="${td}" colspan="4">${esc(s.title)}${s.fixed ? ' – fast pris' : ''}</td><td style="${tdr}">${kr(s.subtotalExVat)}</td></tr>`;
      continue;
    }
    if (multi) rows += `<tr><td colspan="5" style="padding:12px 6px 4px;font-weight:700;border-bottom:1px solid ${C.line};">${esc(s.title)}</td></tr>`;
    let lastKind = '';
    for (const l of s.lines) {
      if (l.kind !== lastKind) {
        rows += `<tr><td colspan="5" style="padding:8px 6px 2px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:${C.muted};">${LINE_KINDS[l.kind] || ''}</td></tr>`;
        lastKind = l.kind;
      }
      rows += `<tr><td style="${td}">${esc(l.description)}</td><td style="${tdr}">${qty(l.quantity)}</td><td style="${td}">${esc(l.unit)}</td>
        <td style="${tdr}">${kr(l.unitPriceExVat)}</td><td style="${tdr}">${kr(l.amountExVat)}</td></tr>`;
    }
    if (multi) rows += `<tr><td colspan="4" style="padding:4px 6px;text-align:right;color:${C.muted};font-size:12px;">Summa ${esc(s.title)}</td><td style="padding:4px 6px;text-align:right;font-size:12px;">${kr(s.subtotalExVat)}</td></tr>`;
  }
  return `<table style="width:100%;border-collapse:collapse;margin-top:18px;">
    <thead><tr><th style="${th}">Beskrivning</th><th style="${th}text-align:right;">Antal</th><th style="${th}">Enhet</th>
    <th style="${th}text-align:right;">À-pris</th><th style="${th}text-align:right;">Belopp</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function totalsTable(calc, docType) {
  const line = (label, value, extra = '') => `<tr><td style="padding:4px 6px;${extra}">${label}</td><td style="padding:4px 6px;text-align:right;white-space:nowrap;${extra}">${value}</td></tr>`;
  const small = `color:${C.muted};font-size:12px;`;
  let t = '';
  t += line('varav arbetskostnad exkl. moms', kr(calc.laborExVat), small);
  const rest = calc.materialExVat + calc.rentalExVat + calc.feeExVat;
  if (rest > 0) t += line('varav material, hyra och avgifter exkl. moms', kr(rest), small);
  t += line('Summa exkl. moms', kr(calc.subtotalExVat));
  t += calc.reverseCharge ? line('Moms', 'Omvänd betalningsskyldighet') : line(`Moms ${Math.round(calc.vatRate * 100)} %`, kr(calc.vat));
  t += line('Totalt inkl. moms', kr(calc.totalIncVat), 'font-weight:600;');
  if (calc.deduction > 0) t += line(`${calc.deductionType}-avdrag (preliminärt)`, `−${kr(calc.deduction)}`, `color:${C.ok};font-weight:600;`);
  if (Math.abs(calc.roundingAdjustment) >= 0.005) t += line('Öresavrundning', kr(calc.roundingAdjustment), small);
  t += line(docType === 'faktura' ? 'ATT BETALA' : 'ATT BETALA efter avdrag', kr(calc.toPay, 0),
    `font-size:17px;font-weight:800;border-top:2px solid ${C.ink};padding-top:8px;`);
  return `<table style="width:100%;max-width:380px;margin:12px 0 0 auto;border-collapse:collapse;">${t}</table>`;
}

function box(color, html) {
  return `<div style="margin-top:14px;padding:10px 12px;background:${color};border-radius:6px;font-size:12px;">${html}</div>`;
}

/**
 * @param {object} d  see app.js docData()
 * @param {'offert'|'ata'|'faktura'} d.docType
 */
export function renderDocument(d) {
  const { docType, number, date, dueDate, company = {}, customer = {}, calc, display = 'specified', jobTitle = '',
    scope = [], reservations = [], terms = '', notes = '', ata = null, signature = null, parentNumber = '' } = d;
  const isInvoice = docType === 'faktura';
  const isAta = docType === 'ata';

  const meta = isInvoice
    ? `Fakturadatum: ${fmtDate(date)}<br>Förfallodatum: <strong>${fmtDate(dueDate)}</strong><br>Fakturanr: <strong>${esc(number)}</strong>`
    : isAta
      ? `Datum: ${fmtDate(date)}<br>Nr: <strong>${esc(number)}</strong>${parentNumber ? `<br>Till offert/avtal: ${esc(parentNumber)}` : ''}`
      : `Datum: ${fmtDate(date)}<br>Giltig till: <strong>${fmtDate(dueDate)}</strong><br>Offertnr: <strong>${esc(number)}</strong>`;

  const pay = [company.bankgiro && `Bankgiro ${esc(company.bankgiro)}`, company.plusgiro && `Plusgiro ${esc(company.plusgiro)}`,
    company.swish && `Swish ${esc(company.swish)}`, company.iban && `IBAN ${esc(company.iban)}`].filter(Boolean).join(' · ');

  const buyers = (customer.buyers || []).filter((b) => b.name || b.personalNumber);
  const property = customer.propertyType === 'brf'
    ? (customer.brfOrgNumber ? `Bostadsrättsförening org.nr ${esc(customer.brfOrgNumber)}, lägenhet ${esc(customer.apartmentNumber)}` : '')
    : esc(customer.propertyId || '');
  const deductionInfo = calc.deductionType !== 'none' ? box('#e3f3e9', `<strong>${calc.deductionType}-avdrag:</strong>
      Avdraget är ${calc.deductionType === 'ROT' ? '30' : '50'} % av arbetskostnaden inkl. moms och förutsätter att köparen har utrymme kvar för
      skattereduktion. ${isInvoice ? 'Vi ansöker om utbetalning hos Skatteverket. Om ansökan avslås helt eller delvis betalar köparen mellanskillnaden.'
      : 'Uppgifter för ansökan lämnas vid godkännandet.'}
      ${isInvoice && buyers.length ? `<br>Köpare: ${buyers.map((b) => `${esc(b.name)} (${esc(b.personalNumber)})`).join(', ')}` : ''}
      ${isInvoice && property ? `<br>Fastighet/bostad: ${property}` : ''}`) : '';

  const reverseInfo = calc.reverseCharge ? box('#fff3d6', `<strong>Omvänd betalningsskyldighet för byggtjänster.</strong> Köparen redovisar momsen.
      ${customer.vatNumber ? `<br>Köparens momsreg.nr: ${esc(customer.vatNumber)}` : ''}${company.vatNumber ? `<br>Säljarens momsreg.nr: ${esc(company.vatNumber)}` : ''}`) : '';

  const listBlock = (title, items) => (items.length ? `<h3 style="font-size:13px;margin:18px 0 6px;">${title}</h3>
    <ul style="margin:0;padding-left:18px;font-size:13px;">${items.map((s) => `<li style="margin:2px 0;">${esc(s)}</li>`).join('')}</ul>` : '');

  const ataBlock = isAta && ata ? `<div style="margin-top:16px;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:${C.muted};">${esc(ata.type || 'Tillägg')}sarbete</div>
      <div style="font-size:15px;font-weight:700;">${esc(ata.title)}</div>
      <p style="margin:6px 0;">${nl2br(ata.description)}</p>
      ${ata.scheduleImpact ? `<div style="font-size:12px;color:${C.muted};">Påverkan på tidplan: ${esc(ata.scheduleImpact)}</div>` : ''}
    </div>` : '';

  const bankidSigned = signature?.method === 'BankID';
  const maskedPnr = signature?.personalNumber ? `${esc(String(signature.personalNumber).slice(0, 8))}-****` : '';
  const signatureBlock = signature ? `<div style="margin-top:22px;padding:12px;border:1px solid ${C.ok};border-radius:6px;font-size:12px;">
      <div style="color:${C.ok};font-weight:700;">✔ ${bankidSigned ? 'Signerad med BankID' : 'Godkänd digitalt'}</div>
      ${signature.signatureImage ? `<img src="${esc(signature.signatureImage)}" alt="Signatur" style="height:60px;margin:6px 0;display:block;">` : ''}
      ${esc(signature.signerName)}${maskedPnr ? ` (${maskedPnr})` : ''} · ${fmtDateTime(signature.decidedAt)}<br>
      <span style="color:${C.muted};">Dokument-ID ${esc(String(signature.docHash || '').slice(0, 16))}</span></div>`
    : (!isInvoice ? `<div style="margin-top:22px;font-size:12px;color:${C.muted};">Godkänns digitalt via länk eller med underskrift:<br><br>
      <span style="display:inline-block;width:46%;border-top:1px solid ${C.ink};padding-top:4px;">Kundens underskrift och namnförtydligande</span>
      <span style="display:inline-block;width:6%;"></span>
      <span style="display:inline-block;width:40%;border-top:1px solid ${C.ink};padding-top:4px;">Datum</span></div>` : '');

  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:${C.ink};font-size:13px;line-height:1.45;padding:32px;max-width:800px;margin:0 auto;background:#fff;">
  <table style="width:100%;border-collapse:collapse;"><tr>
    <td style="vertical-align:top;">
      ${company.logo ? `<img src="${esc(company.logo)}" alt="" style="max-height:56px;max-width:200px;display:block;margin-bottom:6px;">` : ''}
      <div style="font-size:18px;font-weight:800;">${esc(company.name || 'Ditt företag')}</div>
      <div style="color:${C.muted};font-size:12px;">${nl2br(company.address)}${company.phone ? `<br>${esc(company.phone)}` : ''}${company.email ? `<br>${esc(company.email)}` : ''}</div>
    </td>
    <td style="vertical-align:top;text-align:right;">
      <div style="font-size:26px;font-weight:800;letter-spacing:.06em;color:${C.accent};">${TITLES[docType]}</div>
      <div style="font-size:12px;">${meta}</div>
    </td>
  </tr></table>

  <table style="width:100%;border-collapse:collapse;margin-top:22px;"><tr>
    <td style="vertical-align:top;width:55%;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:${C.muted};">${isInvoice ? 'Faktureras till' : 'Kund'}</div>
      <div style="font-weight:700;">${esc(customer.name || '')}</div>
      <div>${nl2br(customer.address)}</div>
      ${customer.email ? `<div style="color:${C.muted};">${esc(customer.email)}</div>` : ''}
    </td>
    <td style="vertical-align:top;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:${C.muted};">Avser</div>
      <div style="font-weight:700;">${esc(jobTitle)}</div>
      ${customer.workAddress ? `<div>Arbetsplats: ${esc(customer.workAddress)}</div>` : ''}
    </td>
  </tr></table>
  ${ataBlock}
  ${!isInvoice && !isAta ? listBlock('Arbetsbeskrivning', scope) : ''}
  ${linesTable(calc, display)}
  ${totalsTable(calc, docType)}
  ${deductionInfo}${reverseInfo}
  ${!isInvoice ? listBlock('Förbehåll', reservations) : ''}
  ${notes ? `<div style="margin-top:14px;font-size:12px;"><strong>Övrigt:</strong><br>${nl2br(notes)}</div>` : ''}
  ${terms ? `<div style="margin-top:14px;font-size:11px;color:${C.muted};"><strong style="color:${C.ink};">Villkor:</strong> ${nl2br(terms)}</div>` : ''}
  ${signatureBlock}

  <div style="margin-top:26px;padding-top:10px;border-top:1px solid ${C.line};font-size:11px;color:${C.muted};">
    ${esc(company.name || '')}${company.orgNumber ? ` · Org.nr ${esc(company.orgNumber)}` : ''}${company.vatNumber ? ` · Momsreg.nr ${esc(company.vatNumber)}` : ''}${company.fSkatt ? ' · Godkänd för F-skatt' : ''}
    ${pay ? `<br>${pay}` : ''}${company.website ? ` · ${esc(company.website)}` : ''}
    ${isInvoice ? '<br>Ange fakturanummer vid betalning.' : ''}
  </div>
</div>`;
}

/** Plain-text summary for SMS / mail bodies. */
export function shareMessage({ docType, number, jobTitle, company = {}, calc, url }) {
  const what = docType === 'ata' ? `ÄTA ${number}` : `offert ${number}`;
  return `Hej! Här är ${what} från ${company.name || 'oss'} för ${jobTitle}. `
    + `Att betala: ${kr(calc.toPay, 0)}${calc.deduction ? ` efter ${calc.deductionType}-avdrag` : ''}. `
    + `Granska och godkänn här: ${url}`;
}

export function invoiceText({ number, date, dueDate, company = {}, customer = {}, calc, jobTitle }) {
  return [
    `Faktura ${number} från ${company.name || ''}`,
    `Avser: ${jobTitle || ''}`,
    `Fakturadatum: ${fmtDate(date)} · Förfaller: ${fmtDate(dueDate)}`,
    '',
    `Totalt inkl. moms: ${kr(calc.totalIncVat)}`,
    ...(calc.deduction ? [`${calc.deductionType}-avdrag: −${kr(calc.deduction)}`] : []),
    `Att betala: ${kr(calc.toPay, 0)}`,
    ...(company.bankgiro ? [`Bankgiro: ${company.bankgiro}`] : []),
    ...(company.swish ? [`Swish: ${company.swish}`] : []),
    '',
    `Hej ${customer.name || ''}! Fakturan finns bifogad som PDF.`,
    '',
    `Vänliga hälsningar,\n${company.name || ''}${company.phone ? `\n${company.phone}` : ''}`,
  ].join('\n');
}
