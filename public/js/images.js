// Resize photos in the browser before upload: faster, cheaper (fewer image
// tokens) and within the API's per-image limits. 1568 px on the long side is
// the size above which Claude downsamples anyway.

const MAX_SIDE = 1568;
const THUMB_SIDE = 240;

async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back */ }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Kunde inte läsa bilden. Prova JPG eller PNG.'));
    img.src = URL.createObjectURL(file);
  });
}

function toJpeg(source, maxSide, quality) {
  const w = source.width; const h = source.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/** @returns {Promise<{data:string, mediaType:string, thumb:string}>} base64 data without prefix */
export async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Filen är ingen bild.');
  const bmp = await loadBitmap(file);
  const full = toJpeg(bmp, MAX_SIDE, 0.82);
  const thumb = toJpeg(bmp, THUMB_SIDE, 0.7);
  bmp.close?.();
  return { data: full.split(',')[1], mediaType: 'image/jpeg', thumb };
}

/** Company logo: max 600 × 200 px PNG (keeps transparency), as a data URL. */
export async function prepareLogo(file) {
  if (!file.type.startsWith('image/')) throw new Error('Filen är ingen bild.');
  const bmp = await loadBitmap(file);
  const scale = Math.min(1, 600 / bmp.width, 200 / bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas.toDataURL('image/png');
}
