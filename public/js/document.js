// Renders an offert (quote) or faktura (invoice) as self-contained HTML with
// inline styles, so the same markup works on screen, in print/PDF and in e-mail.
import { kr } from '../shared/invoice.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const fmtDate = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('sv-SE') : '');
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
const qty = (n) => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(n);

/**
 * @param {object} d
 * @param {'offert'|'faktura'} d.docType
 */
export function renderDocument(d) {
  const { docType, number, date, dueDate, company = {}, customer = {}, calc, display = 'specified',
    jobTitle = '', scope = [], notes = '', lateInterest = '' } = d;
  const isInvoice = docType === 'faktura';
  const title = isInvoice ? 'FAKTURA' : 'OFFERT';
  const ink = '#1f2a33'; const muted = '#5d6b75'; const line = '#e2ddd5'; const accent = '#e8661c';
  const td = `padding:7px 6px;border-bottom:1px solid ${line};vertical-align:top;`;
  const tdr = `${td}text-align:right;white-space:nowrap;`;
  const th = `padding:6px;border-bottom:2px solid ${ink};text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:${muted};`;

  let rows;
  if (display === 'total') {
    rows = `<tr><td style="${td}">${esc(jobTitle || 'Arbete och material enligt överenskommelse')}</td>
      <td style="${tdr}" colspan="3"></td><td style="${tdr}">${kr(calc.subtotalExVat)}</td></tr>`;
  } else {
    rows = calc.lines.map((l) => `<tr>
      <td style="${td}">${esc(l.description)}</td>
      <td style="${tdr}">${qty(l.quantity)}</td>
      <td style="${td}">${esc(l.unit)}</td>
      <td style="${tdr}">${kr(l.unitPriceExVat)}</td>
      <td style="${tdr}">${kr(l.amountExVat)}</td></tr>`).join('');
  }

  const totalLine = (label, value, extra = '') => `<tr><td style="padding:4px 6px;${extra}">${label}</td><td style="padding:4px 6px;text-align:right;white-space:nowrap;${extra}">${value}</td></tr>`;
  let totals = '';
  if (display === 'total' || calc.deductionType !== 'none') {
    totals += totalLine('varav arbetskostnad exkl. moms', kr(calc.laborExVat), `color:${muted};font-size:12px;`);
    if (calc.materialExVat > 0 || calc.otherExVat > 0) {
      totals += totalLine('varav material och övrigt exkl. moms', kr(calc.materialExVat + calc.otherExVat), `color:${muted};font-size:12px;`);
    }
  }
  totals += totalLine('Summa exkl. moms', kr(calc.subtotalExVat));
  totals += calc.reverseCharge ? totalLine('Moms', 'Omvänd betalningsskyldighet')
    : totalLine(`Moms ${Math.round(calc.vatRate * 100)} %`, kr(calc.vat));
  totals += totalLine('Totalt inkl. moms', kr(calc.totalIncVat), 'font-weight:600;');
  if (calc.deduction > 0) {
    totals += totalLine(`${calc.deductionType}-avdrag (preliminärt)`, `−${kr(calc.deduction)}`, 'color:#2f7d4f;font-weight:600;');
  }
  if (Math.abs(calc.roundingAdjustment) >= 0.005) totals += totalLine('Öresavrundning', kr(calc.roundingAdjustment), `color:${muted};font-size:12px;`);
  totals += totalLine(isInvoice ? 'ATT BETALA' : 'ATT BETALA (efter avdrag)', kr(calc.toPay, 0),
    `font-size:17px;font-weight:800;border-top:2px solid ${ink};padding-top:8px;`);

  const pay = [company.bankgiro && `Bankgiro ${esc(company.bankgiro)}`, company.plusgiro && `Plusgiro ${esc(company.plusgiro)}`,
    company.iban && `IBAN ${esc(company.iban)}`].filter(Boolean).join(' · ');

  const deductionInfo = calc.deductionType !== 'none' ? `
    <div style="margin-top:14px;padding:10px 12px;background:#e3f3e9;border-radius:6px;font-size:12px;">
      <strong>${calc.deductionType}-avdrag:</strong> Avdraget är ${calc.deductionType === 'ROT' ? '30' : '50'} % av arbetskostnaden inkl. moms
      och förutsätter att köparen har utrymme kvar för skattereduktion. Utförare ansöker om utbetalning hos Skatteverket.
      Om ansökan avslås betalar köparen mellanskillnaden.
      ${customer.personalNumber ? `<br>Personnummer: ${esc(customer.personalNumber)}` : ''}
      ${customer.propertyId ? `<br>Fastighetsbeteckning / BRF: ${esc(customer.propertyId)}` : ''}
    </div>` : '';

  const reverseInfo = calc.reverseCharge ? `
    <div style="margin-top:14px;padding:10px 12px;background:#fff3d6;border-radius:6px;font-size:12px;">
      <strong>Omvänd betalningsskyldighet för byggtjänster</strong> (mervärdesskattelagen). Köparen redovisar momsen.
      ${customer.vatNumber ? `<br>Köparens momsreg.nr: ${esc(customer.vatNumber)}` : ''}
      ${company.vatNumber ? `<br>Säljarens momsreg.nr: ${esc(company.vatNumber)}` : ''}
    </div>` : '';

  const scopeHtml = !isInvoice && scope.length ? `
    <h3 style="font-size:13px;margin:18px 0 6px;">Arbetsbeskrivning</h3>
    <ol style="margin:0;padding-left:18px;font-size:13px;color:${ink};">${scope.map((s) => `<li style="margin:2px 0;">${esc(s)}</li>`).join('')}</ol>` : '';

  const meta = isInvoice
    ? `Fakturadatum: ${fmtDate(date)}<br>Förfallodatum: <strong>${fmtDate(dueDate)}</strong><br>Fakturanr: <strong>${esc(number)}</strong>`
    : `Datum: ${fmtDate(date)}<br>Giltig till: <strong>${fmtDate(dueDate)}</strong><br>Offertnr: <strong>${esc(number)}</strong>`;

  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:${ink};font-size:13px;line-height:1.45;padding:32px;max-width:800px;margin:0 auto;background:#fff;">
  <table style="width:100%;border-collapse:collapse;"><tr>
    <td style="vertical-align:top;">
      <div style="font-size:20px;font-weight:800;">${esc(company.name || 'Ditt företag')}</div>
      <div style="color:${muted};font-size:12px;">${nl2br(company.address)}${company.phone ? `<br>${esc(company.phone)}` : ''}${company.email ? `<br>${esc(company.email)}` : ''}</div>
    </td>
    <td style="vertical-align:top;text-align:right;">
      <div style="font-size:26px;font-weight:800;letter-spacing:.06em;color:${accent};">${title}</div>
      <div style="font-size:12px;">${meta}</div>
    </td>
  </tr></table>

  <table style="width:100%;border-collapse:collapse;margin-top:22px;"><tr>
    <td style="vertical-align:top;width:55%;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:${muted};">${isInvoice ? 'Faktureras till' : 'Kund'}</div>
      <div style="font-weight:700;">${esc(customer.name || '')}</div>
      <div>${nl2br(customer.address)}</div>
      ${customer.email ? `<div style="color:${muted};">${esc(customer.email)}</div>` : ''}
    </td>
    <td style="vertical-align:top;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:${muted};">Avser</div>
      <div style="font-weight:700;">${esc(jobTitle)}</div>
      ${customer.workAddress ? `<div>Arbetsplats: ${esc(customer.workAddress)}</div>` : ''}
    </td>
  </tr></table>
  ${scopeHtml}

  <table style="width:100%;border-collapse:collapse;margin-top:18px;">
    <thead><tr><th style="${th}">Beskrivning</th><th style="${th}text-align:right;">Antal</th><th style="${th}">Enhet</th>
    <th style="${th}text-align:right;">À-pris</th><th style="${th}text-align:right;">Belopp</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table style="width:100%;max-width:360px;margin:12px 0 0 auto;border-collapse:collapse;">${totals}</table>
  ${deductionInfo}${reverseInfo}
  ${notes ? `<div style="margin-top:16px;font-size:12px;"><strong>Övrigt:</strong><br>${nl2br(notes)}</div>` : ''}
  ${!isInvoice ? `<div style="margin-top:28px;font-size:12px;">Offerten accepteras genom underskrift eller skriftligt svar.<br><br>
     <span style="display:inline-block;width:46%;border-top:1px solid ${ink};padding-top:4px;">Kundens underskrift</span>
     <span style="display:inline-block;width:6%;"></span>
     <span style="display:inline-block;width:40%;border-top:1px solid ${ink};padding-top:4px;">Datum</span></div>` : ''}

  <div style="margin-top:28px;padding-top:10px;border-top:1px solid ${line};font-size:11px;color:${muted};">
    ${esc(company.name || '')}${company.orgNumber ? ` · Org.nr ${esc(company.orgNumber)}` : ''}${company.vatNumber ? ` · Momsreg.nr ${esc(company.vatNumber)}` : ''}${company.fSkatt ? ' · Godkänd för F-skatt' : ''}
    ${pay ? `<br>${pay}` : ''}
    ${isInvoice ? `<br>Betalningsvillkor: ange fakturanummer vid betalning. ${esc(lateInterest)}` : ''}
  </div>
</div>`;
}

/** Plain-text version for mailto: links and e-mail fallbacks. */
export function renderDocumentText(d) {
  const { docType, number, date, dueDate, company = {}, customer = {}, calc, jobTitle } = d;
  const isInvoice = docType === 'faktura';
  const lines = [
    `${isInvoice ? 'Faktura' : 'Offert'} ${number} från ${company.name || ''}`,
    `Avser: ${jobTitle || ''}`,
    `${isInvoice ? 'Fakturadatum' : 'Datum'}: ${fmtDate(date)} · ${isInvoice ? 'Förfaller' : 'Giltig till'}: ${fmtDate(dueDate)}`,
    '',
    `Summa exkl. moms: ${kr(calc.subtotalExVat)}`,
    calc.reverseCharge ? 'Moms: omvänd betalningsskyldighet' : `Moms: ${kr(calc.vat)}`,
    `Totalt inkl. moms: ${kr(calc.totalIncVat)}`,
    ...(calc.deduction > 0 ? [`${calc.deductionType}-avdrag: −${kr(calc.deduction)}`] : []),
    `Att betala: ${kr(calc.toPay, 0)}`,
    '',
    ...(isInvoice && company.bankgiro ? [`Bankgiro: ${company.bankgiro}`] : []),
    `Hej ${customer.name || ''}! Se bifogad ${isInvoice ? 'faktura' : 'offert'} (PDF).`,
    '',
    `Vänliga hälsningar,\n${company.name || ''}${company.phone ? `\n${company.phone}` : ''}`,
  ];
  return lines.join('\n');
}
