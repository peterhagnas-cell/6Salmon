// Swedish speech-to-text with the browser's built-in Web Speech API.
// Supported in Chrome/Edge (Android, desktop) and Safari (iOS 14.5+).

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = Boolean(Recognition);

/**
 * Start dictation into any textarea/input. Returns a stop function.
 * @param {HTMLTextAreaElement} textarea
 * @param {{onEnd?:Function, onError?:Function}} handlers
 */
export function startDictation(textarea, { onEnd, onError } = {}) {
  if (!Recognition) throw new Error('Röstinmatning stöds inte i den här webbläsaren.');
  const rec = new Recognition();
  rec.lang = 'sv-SE';
  rec.continuous = true;
  rec.interimResults = true;
  const base = textarea.value ? `${textarea.value.trimEnd()} ` : '';
  let finalText = '';

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const r = event.results[i];
      if (r.isFinal) finalText += `${r[0].transcript.trim()} `;
      else interim += r[0].transcript;
    }
    textarea.value = base + finalText + interim;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };
  rec.onerror = (e) => {
    const msg = e.error === 'not-allowed' ? 'Mikrofonen är blockerad. Tillåt mikrofon i webbläsarens inställningar.'
      : e.error === 'no-speech' ? 'Hörde inget tal. Försök igen.' : `Röstinmatning avbröts (${e.error}).`;
    onError?.(msg);
  };
  rec.onend = () => onEnd?.();
  rec.start();
  return () => rec.stop();
}
