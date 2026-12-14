// Demo mode: used when no ANTHROPIC_API_KEY is configured, and in tests.
// Returns realistic, deterministic data so the whole app can be tried offline.
import { roomAreas } from '../../public/shared/quantities.js';
import { PlanSchema, PriceReportSchema } from './schemas.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function paintPlan({ measurements, includeTools, answers }) {
  const m = measurements || {};
  const areas = m.length && m.width && m.height ? roomAreas(m) : { walls_m2: 30.6, ceiling_m2: 12, skirting_m: 13.1, floor_m2: 12 };
  const hasUserMeasures = Boolean(m.length && m.width && m.height);
  const coats = 2;
  const wallPaint = Math.round((areas.walls_m2 * coats / 8) * 100) / 100;
  const ceilingPaint = Math.round((areas.ceiling_m2 * coats / 7) * 100) / 100;
  const answered = (answers || []).length > 0;

  return {
    job_title: 'Måla om väggar och tak i sovrum',
    summary: `Väggarna har hel men något smutsig och flammig yta med några små hål efter tavelkrokar. Planen är att tvätta, laga hål, spackla, slipa och måla två lager väggfärg (glans 7) samt två lager takfärg. Väggyta ca ${areas.walls_m2} m², tak ca ${areas.ceiling_m2} m².`,
    trades: ['Målare'],
    difficulty: 'Lätt',
    estimated_hours: 14,
    diy_hours: 22,
    observations: [
      'Väggarna verkar vara målad väv eller gipsskiva i gott skick.',
      'Små hål efter tavelkrokar och en spricka vid dörrkarmen.',
      'Taket är vitt med lätt gulnad yta vid fönstret.',
      'Golvet är parkett – behöver skyddas noga.',
    ],
    measurements: [
      { label: 'Väggyta exkl. dörr/fönster', value: areas.walls_m2, unit: 'm²', source: hasUserMeasures ? 'användarens_mått' : 'uppskattat_från_bild' },
      { label: 'Takyta', value: areas.ceiling_m2, unit: 'm²', source: hasUserMeasures ? 'användarens_mått' : 'uppskattat_från_bild' },
      { label: 'Takhöjd', value: Number(m.height) || 2.5, unit: 'm', source: hasUserMeasures ? 'användarens_mått' : 'standardantagande' },
    ],
    questions: answered ? [] : [
      { id: 'q1', question: 'Vilken kulör vill du ha på väggarna – samma som nu eller en ny?', why: 'Byte från mörk till ljus kulör kan kräva ett extra lager.', kind: 'choice', options: ['Samma/likande kulör', 'Ljusare kulör', 'Mörkare kulör'] },
      { id: 'q2', question: 'Ta en bild på hela väggen med dörren och en tumstock i bild.', why: 'Gör att jag kan bekräfta takhöjd och väggyta.', kind: 'photo', options: [] },
      { id: 'q3', question: 'Är taket tidigare målat med limfärg (smetar vitt när man gnider)?', why: 'Limfärg måste tvättas bort innan ny takfärg.', kind: 'choice', options: ['Ja', 'Nej', 'Vet inte'] },
    ],
    materials: [
      { id: 'm1', name: 'Väggfärg helmatt/glans 7', spec: 'Akrylatfärg för inomhusväggar, glans 7, brytbar', category: 'färg', net_quantity: wallPaint, unit: 'l', waste_percent: 10, package_size: 3, package_label: '3 l burk', calculation: `${areas.walls_m2} m² × ${coats} lager ÷ 8 m²/l`, search_term: 'väggfärg glans 7 3 liter' },
      { id: 'm2', name: 'Takfärg helmatt', spec: 'Akrylatfärg för tak, glans 2–3, vit', category: 'färg', net_quantity: ceilingPaint, unit: 'l', waste_percent: 10, package_size: 3, package_label: '3 l burk', calculation: `${areas.ceiling_m2} m² × ${coats} lager ÷ 7 m²/l`, search_term: 'takfärg 3 liter vit' },
      { id: 'm3', name: 'Fin- och bredspackel', spec: 'Lättspackel, färdigblandad', category: 'spackel_fog', net_quantity: 1, unit: 'l', waste_percent: 10, package_size: 0.5, package_label: '0,5 l tub', calculation: 'Lagning av hål och spricka', search_term: 'lättspackel 0,5 l' },
      { id: 'm4', name: 'Målartvätt', spec: 'Koncentrat för tvätt före målning', category: 'skydd_förbrukning', net_quantity: 1, unit: 'l', waste_percent: 0, package_size: 1, package_label: '1 l flaska', calculation: '1 l räcker till ca 50 m²', search_term: 'målartvätt 1 liter' },
      { id: 'm5', name: 'Maskeringstejp', spec: 'Målartejp för känsliga ytor, 36 mm', category: 'skydd_förbrukning', net_quantity: 2, unit: 'rulle', waste_percent: 0, package_size: 1, package_label: 'rulle 50 m', calculation: `Lister + fönster + dörr ≈ ${Math.round(areas.skirting_m * 2 + 10)} m`, search_term: 'maskeringstejp 36 mm' },
      { id: 'm6', name: 'Täckpapp/golvskydd', spec: 'Kraftig täckpapp, rulle 1 × 25 m', category: 'skydd_förbrukning', net_quantity: areas.floor_m2, unit: 'm²', waste_percent: 10, package_size: 25, package_label: 'rulle 25 m²', calculation: `Golvyta ${areas.floor_m2} m²`, search_term: 'täckpapp 25 m' },
      { id: 'm7', name: 'Slippapper korn 120', spec: 'För slipning av spackel', category: 'skydd_förbrukning', net_quantity: 5, unit: 'ark', waste_percent: 0, package_size: 10, package_label: 'paket 10 ark', calculation: 'Uppskattat', search_term: 'slippapper korn 120' },
    ],
    tools: includeTools ? [
      { id: 't1', name: 'Färgroller 18 cm + skaft', purpose: 'Måla väggar', essential: true, rentable: false, search_term: 'färgroller 18 cm' },
      { id: 't2', name: 'Pensel 50 mm (vinklad)', purpose: 'Skärning mot tak och lister', essential: true, rentable: false, search_term: 'pensel vinklad 50 mm' },
      { id: 't3', name: 'Spackelspade 2-pack', purpose: 'Spackla hål', essential: true, rentable: false, search_term: 'spackelspade set' },
      { id: 't4', name: 'Färgtråg med galler', purpose: 'Rulla av färg', essential: true, rentable: false, search_term: 'färgtråg' },
      { id: 't5', name: 'Teleskopskaft', purpose: 'Måla tak utan stege', essential: false, rentable: false, search_term: 'teleskopskaft roller' },
    ] : [],
    steps: [
      { step: 1, title: 'Förbered rummet', description: 'Flytta ut möbler eller ställ dem mitt i rummet. Täck golvet med täckpapp och tejpa i skarvarna. Skruva bort strömbrytar- och uttagslock.', duration_hours: 1.5, tips: ['Slå av säkringen innan du skruvar loss lock.'] },
      { step: 2, title: 'Tvätta väggar och tak', description: 'Tvätta alla ytor med målartvätt, skölj med rent vatten och låt torka.', duration_hours: 2, tips: ['Torktid ca 2–4 timmar.'] },
      { step: 3, title: 'Laga och spackla', description: 'Spackla hål och sprickan vid dörrkarmen. Låt torka och slipa slätt med korn 120. Dammtorka.', duration_hours: 2, tips: ['Djupa hål spacklas i två omgångar.'] },
      { step: 4, title: 'Maskera', description: 'Tejpa lister, fönster- och dörrkarmar.', duration_hours: 1, tips: ['Tryck fast tejpkanten ordentligt så färgen inte kryper under.'] },
      { step: 5, title: 'Måla taket', description: 'Skär in med pensel mot väggarna, rulla sedan taket i våder bort från fönstret. Två lager.', duration_hours: 4, tips: ['Övermålningsbar efter ca 2–3 timmar.'] },
      { step: 6, title: 'Måla väggarna', description: 'Skär in mot tak och lister, rulla väggen i W-mönster och jämna ut uppifrån och ned. Två lager.', duration_hours: 6, tips: ['Måla vägg för vägg i ett svep för att undvika skarvar.'] },
      { step: 7, title: 'Efterarbete', description: 'Dra bort tejpen medan sista lagret är lite fuktigt. Sätt tillbaka lock och möbler.', duration_hours: 1.5, tips: ['Full härdning efter ca 4 veckor – var försiktig med möbler mot väggarna.'] },
    ],
    safety: ['Vädra under och efter målning.', 'Slå av strömmen innan lock på uttag och strömbrytare tas bort.'],
    regulations: ['Målning inomhus kräver ingen behörighet eller bygglov.'],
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
      const plan = PlanSchema.parse(paintPlan(input));
      return { plan, usage: null, costUSD: 0, model: 'demo' };
    },
    async findPrices({ items, location }) {
      await wait(delayMs);
      const city = location || 'din ort';
      const stores = [
        { name: `Bauhaus ${city}`, chain: 'Bauhaus', address: '', url: 'https://www.bauhaus.se' },
        { name: `Byggmax ${city}`, chain: 'Byggmax', address: '', url: 'https://www.byggmax.se' },
        { name: `Colorama ${city}`, chain: 'Colorama', address: '', url: 'https://www.colorama.se' },
      ];
      const base = (s) => [...s].reduce((a, c) => a + c.charCodeAt(0), 0);
      const report = {
        stores,
        items: items.map((it) => {
          const p = 49 + (base(it.name) % 400);
          return {
            item_id: it.id,
            offers: stores.map((s, i) => ({
              store: s.name,
              product: `${it.name} (demo)`,
              price_sek: Math.round(p * (1 + i * 0.12)),
              price_unit: it.package_label ? `per ${it.package_label}` : `per ${it.unit || 'st'}`,
              url: s.url,
            })),
          };
        }),
        notes: 'DEMOLÄGE: priserna är påhittade exempel. Lägg in en API-nyckel för riktiga priser.',
      };
      return { report: PriceReportSchema.parse(report), usage: null, costUSD: 0, model: 'demo' };
    },
  };
}
