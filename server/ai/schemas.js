import { z } from 'zod';
import { MATERIAL_CATEGORIES } from '../../public/shared/quantities.js';

// Structured output for the room analysis. Keys in English, content in Swedish.
export const PlanSchema = z.object({
  job_title: z.string().describe('Kort rubrik för jobbet, t.ex. "Måla om sovrum"'),
  summary: z.string().describe('2–4 meningar om vad som ska göras och hur'),
  trades: z.array(z.string()).describe('Yrken som berörs, t.ex. Målare, Golvläggare, Elektriker'),
  difficulty: z.enum(['Lätt', 'Medel', 'Svår', 'Kräver fackman']),
  estimated_hours: z.number().describe('Uppskattad arbetstid i timmar för en van hantverkare'),
  diy_hours: z.number().describe('Uppskattad arbetstid i timmar för en privatperson'),
  observations: z.array(z.string()).describe('Vad du ser på bilderna som påverkar jobbet'),
  measurements: z.array(z.object({
    label: z.string(),
    value: z.number(),
    unit: z.string(),
    source: z.enum(['användarens_mått', 'uppskattat_från_bild', 'standardantagande']),
  })),
  questions: z.array(z.object({
    id: z.string(),
    question: z.string(),
    why: z.string().describe('Varför svaret påverkar materialet/arbetet'),
    kind: z.enum(['text', 'number', 'choice', 'photo']),
    options: z.array(z.string()).describe('Svarsalternativ om kind=choice, annars tom'),
  })),
  materials: z.array(z.object({
    id: z.string(),
    name: z.string(),
    spec: z.string().describe('Specifikation: typ, glans, kulör, dimension, klass'),
    category: z.enum(MATERIAL_CATEGORIES),
    net_quantity: z.number().describe('Nettobehov UTAN spill'),
    unit: z.string(),
    waste_percent: z.number().describe('Föreslaget spill i procent'),
    package_size: z.number().nullable().describe('Vanlig förpackningsstorlek i samma enhet, null om okänt'),
    package_label: z.string().nullable().describe('T.ex. "10 l burk" eller "paket à 2,2 m²"'),
    calculation: z.string().describe('Hur nettobehovet räknats fram, t.ex. "31,6 m² × 2 lager ÷ 8 m²/l"'),
    search_term: z.string().describe('Söktext för att hitta produkten i svenska byggvaruhus'),
  })),
  tools: z.array(z.object({
    id: z.string(),
    name: z.string(),
    purpose: z.string(),
    essential: z.boolean(),
    rentable: z.boolean().describe('Brukar kunna hyras i stället för att köpas'),
    search_term: z.string(),
  })),
  steps: z.array(z.object({
    step: z.number().int(),
    title: z.string(),
    description: z.string(),
    duration_hours: z.number(),
    tips: z.array(z.string()),
  })),
  safety: z.array(z.string()),
  regulations: z.array(z.string()).describe('Behörighetskrav, branschregler, bygglov/anmälan'),
  deduction: z.enum(['ROT', 'RUT', 'Inget']).describe('Vilket skatteavdrag arbetet normalt kvalificerar för'),
  confidence: z.enum(['låg', 'medel', 'hög']),
});

// Strict tool used by the price search to report its findings.
export const PriceReportSchema = z.object({
  stores: z.array(z.object({
    name: z.string().describe('Butikens namn inkl. ort, t.ex. "Bauhaus Barkarby"'),
    chain: z.string(),
    address: z.string().describe('Gatuadress om känd, annars tom sträng'),
    url: z.string(),
  })),
  items: z.array(z.object({
    item_id: z.string().describe('id från inköpslistan'),
    offers: z.array(z.object({
      store: z.string().describe('Ska matcha ett namn i stores'),
      product: z.string(),
      price_sek: z.number().describe('Pris inkl. moms i kronor för EN förpackning/enhet enligt price_unit'),
      price_unit: z.string().describe('T.ex. "per 10 l burk", "per m²", "per st"'),
      url: z.string(),
    })),
  })),
  notes: z.string().describe('Viktiga reservationer, t.ex. att priser kan ha ändrats'),
});
