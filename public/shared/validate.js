// Swedish identity number checks, shared by browser, signing page and server.

const digits = (s) => String(s ?? '').replace(/\D/g, '');

/** Luhn (mod 10) check used for personnummer and organisationsnummer. */
export function luhnValid(tenDigits) {
  if (!/^\d{10}$/.test(tenDigits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    let d = Number(tenDigits[i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Accepts ÅÅMMDD-NNNN, ÅÅÅÅMMDDNNNN (with or without separator), incl. samordningsnummer. */
export function validPersonalNumber(value) {
  const d = digits(value);
  if (d.length !== 10 && d.length !== 12) return false;
  const ten = d.slice(-10);
  const month = Number(ten.slice(2, 4));
  let day = Number(ten.slice(4, 6));
  if (day > 60) day -= 60; // samordningsnummer
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  return luhnValid(ten);
}

/** Normalise to ÅÅÅÅMMDD-NNNN (needed in Skatteverket's ROT/RUT request). */
export function formatPersonalNumber(value) {
  const d = digits(value);
  if (d.length === 12) return `${d.slice(0, 8)}-${d.slice(8)}`;
  if (d.length === 10) {
    const yy = Number(d.slice(0, 2));
    const now = new Date().getFullYear() % 100;
    // A '+' separator means 100+ years old.
    const century = String(value).includes('+') ? (yy > now ? 18 : 19) : (yy > now ? 19 : 20);
    return `${century}${d.slice(0, 6)}-${d.slice(6)}`;
  }
  return String(value ?? '').trim();
}

export function validOrgNumber(value) {
  const d = digits(value);
  const ten = d.length === 12 && d.startsWith('16') ? d.slice(2) : d;
  return ten.length === 10 && Number(ten[2]) >= 2 && luhnValid(ten);
}

/** Loose check of a fastighetsbeteckning, e.g. "Uppsala Kåbo 1:23". */
export function validPropertyId(value) {
  return /\p{L}.*\d+:\d+/u.test(String(value ?? '').trim());
}

export function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? '').trim());
}
