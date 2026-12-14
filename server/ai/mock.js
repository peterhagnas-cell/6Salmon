// Demo mode: used when no ANTHROPIC_API_KEY is configured, and in tests.
// Returns realistic, deterministic data so the whole app can be tried offline.
import { roomAreas } from '../../public/shared/quantities.js';
import { PlanSchema, AtaSchema } from './schemas.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => Math.round(n * 100) / 100;

function paintPlan({ measurements, answers }) {
  const m = measurements || {};
  const measured = Boolean(m.length && m.width && m.height);
  const a = measured ? roomAreas(m) : { walls_m2: 30.6, ceiling_m2: 12, floor_m2: 12, skirting_m: 13.1 };
  const answered = (answers || []).length > 0;
  const src = measured ? 'användarens_mått' : 'uppskattat_från_bild';

  return {
    job_title: 'Målning av sovrum, väggar och tak',
    summary: `Väggarna är i gott skick med mindre hål och en spricka vid dörrkarmen. Tak med lätt gulnad yta. Bredspackling av väggar rekommenderas för jämnt resultat. Väggar ca ${a.walls_m2} m², tak ca ${a.ceiling_m2} m².`,
    trades: ['Målare'],
    complexity: 'Normal',
    observations: [
      'Väggar av gips/målad väv i gott skick, några hål efter tavelkrokar.',
      'Spricka vid dörrkarm – kan behöva armeringsremsa.',
      'Parkettgolv som måste skyddas.',
      'Möbler kvar i rummet – kunden bör tömma eller samla mitt i rummet.',
    ],
    measurements: [
      { label: 'Väggyta exkl. öppningar', value: a.walls_m2, unit: 'm²', source: src },
      { label: 'Takyta', value: a.ceiling_m2, unit: 'm²', source: src },
      { label: 'Takhöjd', value: Number(m.height) || 2.5, unit: 'm', source: measured ? 'användarens_mått' : 'standardantagande' },
    ],
    questions: answered ? [] : [
      { id: 'q1', question: 'Byter kunden till en betydligt ljusare eller mörkare kulör?', why: 'Stort kulörbyte kan kräva en tredje strykning.', kind: 'choice', options: ['Ungefär samma', 'Mycket ljusare', 'Mycket mörkare'] },
      { id: 'q2', question: 'Fotografera taket nära fönstret.', why: 'Avgör om gulningen är fukt eller nikotin (spärrfärg).', kind: 'photo', options: [] },
      { id: 'q3', question: 'Ska fönstersmygar och dörrfoder också målas?', why: 'Påverkar timmar och snickerifärg.', kind: 'choice', options: ['Ja', 'Nej'] },
    ],
    scope_of_work: [
      'Täckning av golv och skydd av snickerier',
      'Rengöring av väggar och tak med målartvätt',
      'Lagning av hål och spricka vid dörrkarm, armering vid behov',
      'Bredspackling av väggar 2 ggr inkl. slipning',
      'Målning av tak 2 strykningar, helmatt',
      'Målning av väggar 2 strykningar, glans 7',
      'Bortforsling av täckmaterial och slutstädning',
    ],
    labor: [
      { trade: 'Målare', hours: r2(4 + a.walls_m2 * 0.35 + a.ceiling_m2 * 0.3), description: 'förarbete, spackling och målning' },
    ],
    materials: [
      { id: 'm1', name: 'Väggfärg glans 7', spec: 'Akrylat, brytbar', category: 'färg', net_quantity: r2(a.walls_m2 * 2 / 8), unit: 'l', waste_percent: 10, package_size: 10, package_label: '10 l burk', calculation: `${a.walls_m2} m² × 2 strykningar ÷ 8 m²/l`, estimated_unit_cost: 1150 },
      { id: 'm2', name: 'Takfärg helmatt', spec: 'Vit, glans 2', category: 'färg', net_quantity: r2(a.ceiling_m2 * 2 / 7), unit: 'l', waste_percent: 10, package_size: 3, package_label: '3 l burk', calculation: `${a.ceiling_m2} m² × 2 strykningar ÷ 7 m²/l`, estimated_unit_cost: 320 },
      { id: 'm3', name: 'Bredspackel', spec: 'Lätt bredspackel, hink', category: 'spackel_fog', net_quantity: r2(a.walls_m2 * 2 * 0.25), unit: 'l', waste_percent: 10, package_size: 10, package_label: '10 l hink', calculation: `${a.walls_m2} m² × 2 ggr × 0,25 l/m²`, estimated_unit_cost: 260 },
      { id: 'm4', name: 'Täckpapp', spec: 'Rulle 1 × 25 m', category: 'skydd_förbrukning', net_quantity: a.floor_m2, unit: 'm²', waste_percent: 10, package_size: 25, package_label: 'rulle 25 m²', calculation: `Golvyta ${a.floor_m2} m²`, estimated_unit_cost: 210 },
      { id: 'm5', name: 'Målartejp 36 mm', spec: 'För känsliga ytor', category: 'skydd_förbrukning', net_quantity: 2, unit: 'rulle', waste_percent: 0, package_size: 1, package_label: 'rulle 50 m', calculation: 'Lister, fönster och dörr', estimated_unit_cost: 55 },
    ],
    rentals: [],
    fees: [],
    reservations: [
      'Dolda skador i underlaget som upptäcks under arbetet åtgärdas efter överenskommelse som ÄTA på löpande räkning.',
      'Rummet ska vara tömt eller möbler samlade mitt i rummet vid arbetets start.',
      'Kulör väljs av kunden senast 3 dagar före start.',
    ],
    regulations: ['Målning inomhus kräver ingen särskild behörighet eller anmälan.'],
    deduction: 'ROT',
    confidence: answered ? 'hög' : 'medel',
  };
}

export function createMockAI({ delayMs = 300 } = {}) {
  return {
    demo: true,
    model: 'demo',
    async analyze(input) {
      await wait(delayMs);
      return { plan: PlanSchema.parse(paintPlan(input)), usage: null, costUSD: 0, model: 'demo' };
    },
    async ata({ description }) {
      await wait(delayMs);
      const ata = {
        title: 'Byte av golvlist i hall',
        type: 'Tillägg',
        customer_description: `Enligt önskemål på plats: ${(description || 'byte av skadad golvlist i hallen').trim().replace(/[.!]+$/, '')}. Befintlig list demonteras, ny list kapas, spikas, fogas och målas.`,
        labor: [{ trade: 'Snickare', hours: 2.5, description: 'demontering och montering av list' }, { trade: 'Målare', hours: 1, description: 'fogning och målning' }],
        materials: [
          { id: 'a1', name: 'Golvlist furu 12×56 mm', spec: 'Grundmålad vit', category: 'lister', net_quantity: 7.5, unit: 'm', waste_percent: 10, package_size: 2.7, package_label: '2,7 m längd', calculation: 'Hallens omkrets minus dörröppningar', estimated_unit_cost: 49 },
          { id: 'a2', name: 'Akrylfog vit', spec: '300 ml patron', category: 'lim_tätning', net_quantity: 1, unit: 'st', waste_percent: 0, package_size: 1, package_label: 'patron 300 ml', calculation: 'En patron räcker', estimated_unit_cost: 39 },
        ],
        rentals: [],
        schedule_impact: 'Ingen påverkan, görs samma dag.',
      };
      return { ata: AtaSchema.parse(ata), usage: null, costUSD: 0, model: 'demo' };
    },
  };
}
