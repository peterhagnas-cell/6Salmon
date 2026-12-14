import { z } from 'zod';
import { MATERIAL_CATEGORIES } from '../../public/shared/quantities.js';

// Keys in English, content in Swedish. Money is never calculated by the AI:
// it gives quantities and hours; prices come from the company's price list.

const Labor = z.object({
  trade: z.string().describe('Yrke – använd exakt ett namn ur företagets prislista när det passar'),
  hours: z.number().describe('Arbetstimmar för en yrkesperson, realistiskt inkl. förberedelser och efterarbete'),
  description: z.string().describe('Kort, t.ex. "spackling och målning väggar"'),
});

const Material = z.object({
  id: z.string(),
  name: z.string().describe('Använd exakt namnet ur företagets egna material när det motsvarar'),
  spec: z.string().describe('Typ, glans, kulör, dimension, klass'),
  category: z.enum(MATERIAL_CATEGORIES),
  net_quantity: z.number().describe('Nettobehov UTAN spill'),
  unit: z.string(),
  waste_percent: z.number(),
  package_size: z.number().nullable().describe('Vanlig förpackningsstorlek i samma enhet, null om okänt'),
  package_label: z.string().nullable().describe('T.ex. "10 l burk" eller "paket à 2,2 m²"'),
  calculation: z.string().describe('Hur nettobehovet räknats, t.ex. "31,6 m² × 2 strykningar ÷ 8 m²/l"'),
  estimated_unit_cost: z.number().nullable().describe('Grov uppskattning av hantverkarens nettopris exkl. moms per förpackning (eller per enhet om förpackning saknas). Ersätts av företagets eget pris.'),
});

const Rental = z.object({
  name: z.string().describe('Bara specialhyra som faktureras kunden: byggställning, skylift, golvslip, avfuktare, container. Inte vanliga handverktyg.'),
  quantity: z.number(),
  unit: z.string().describe('dag, vecka eller st'),
  reason: z.string(),
  estimated_price: z.number().nullable().describe('Grov uppskattning av pris exkl. moms per enhet om den inte finns i prislistan'),
});

export const PlanSchema = z.object({
  job_title: z.string().describe('Kort rubrik för offerten, t.ex. "Målning av sovrum, väggar och tak"'),
  summary: z.string().describe('Intern sammanfattning till hantverkaren, 2–3 meningar'),
  trades: z.array(z.string()),
  complexity: z.enum(['Enkel', 'Normal', 'Komplex', 'Kräver behörighet']),
  observations: z.array(z.string()).describe('Vad du ser på bilderna som påverkar pris och utförande'),
  measurements: z.array(z.object({
    label: z.string(),
    value: z.number(),
    unit: z.string(),
    source: z.enum(['användarens_mått', 'uppskattat_från_bild', 'standardantagande']),
  })),
  questions: z.array(z.object({
    id: z.string(),
    question: z.string(),
    why: z.string(),
    kind: z.enum(['text', 'number', 'choice', 'photo']),
    options: z.array(z.string()),
  })),
  scope_of_work: z.array(z.string()).describe('Arbetsbeskrivning till KUNDEN i offerten: korta punkter i fackspråk, t.ex. "Täckning av golv och snickerier", "Bredspackling 2 ggr", "Målning 2 strykningar, glans 7". Inga instruktioner till hantverkaren.'),
  labor: z.array(Labor),
  materials: z.array(Material),
  rentals: z.array(Rental),
  fees: z.array(z.object({
    name: z.string().describe('Exakt namn ur företagets avgifter i prislistan'),
    quantity: z.number(),
  })).describe('Bara avgifter som finns i prislistan, t.ex. bortforsling eller extra framkörning'),
  reservations: z.array(z.string()).describe('Förbehåll att skriva i offerten, t.ex. "Dolda skador i underlaget åtgärdas som ÄTA på löpande räkning"'),
  regulations: z.array(z.string()).describe('Behörighet, branschregler, bygglov/anmälan, asbest/PCB-risk'),
  deduction: z.enum(['ROT', 'RUT', 'Inget']),
  confidence: z.enum(['låg', 'medel', 'hög']),
});

export const AtaSchema = z.object({
  title: z.string().describe('Kort rubrik, t.ex. "Byte av golvlist i hall"'),
  type: z.enum(['Ändring', 'Tillägg']),
  customer_description: z.string().describe('Beskrivning till kunden av vad som ändras/tillkommer och varför, 1–3 meningar, sakligt'),
  labor: z.array(Labor),
  materials: z.array(Material),
  rentals: z.array(Rental),
  schedule_impact: z.string().describe('Påverkan på tidplanen, t.ex. "Ingen" eller "+1 arbetsdag"'),
});
