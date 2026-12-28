export const APP_VERSION = '1.14.1';

export const CATEGORIES = [
  { id: 'all', label: 'Všetko' },
  { id: 'skrutka', label: 'Skrutky' },
  { id: 'matica', label: 'Matice' },
  { id: 'podlozka', label: 'Podložky' },
  { id: 'hmozdinka', label: 'Hmoždinky' },
  { id: 'ine', label: 'Iné' }
];

export const ITEM_CATEGORIES = CATEGORIES.filter((c) => c.id !== 'all');

export const USAGE_OPTIONS = [
  { id: 'drevo', label: 'Do dreva / OSB', shortLabel: 'Do dreva / OSB' },
  { id: 'metricke', label: 'Metrické / strojové (kov)', shortLabel: 'Metrické / kov' },
  { id: 'plech', label: 'Do plechu / samorezné (TEX)', shortLabel: 'Plech / samorezné' },
  { id: 'sadrokarton', label: 'Do sadrokartónu (SDK)', shortLabel: 'Sadrokartón' },
  { id: 'murivo', label: 'Do muriva / betónu', shortLabel: 'Murivo / betón' },
  { id: 'exterier', label: 'Exteriér / terasy / vlhko', shortLabel: 'Exteriér / vlhko' }
];

export const MATERIAL_FILTER_GROUPS = [
  { id: 'ocel_biely', label: 'Oceľ (zinok biely)' },
  { id: 'ocel_zlty', label: 'Oceľ (zinok žltý)' },
  { id: 'nerez', label: 'Nerez A2 / A4' },
  { id: 'cierny_fosfat', label: 'Čiernená / fosfát' },
  { id: 'mosadz_al', label: 'Mosadz / Al / kov' },
  { id: 'plast_nylon', label: 'Plast / Nylon' }
];

export const THREAD_PRESET_GROUPS = [
  {
    id: 'metricke',
    label: 'Metrický (M)',
    presets: ['M2,5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16']
  },
  {
    id: 'metricke_dlzky',
    label: 'Metrický M×L',
    presets: ['M3×10', 'M3×16', 'M4×12', 'M4×20', 'M5×16', 'M5×25', 'M6×16', 'M6×20', 'M6×30', 'M6×40', 'M8×25', 'M8×30', 'M8×40', 'M8×60', 'M10×40', 'M12×50']
  },
  {
    id: 'drevo',
    label: 'Vruty do dreva',
    presets: ['3×16', '3×20', '3,5×25', '3,5×35', '4×30', '4×40', '4×50', '4,5×50', '5×50', '5×60', '5×80', '6×80', '6×100', '6×120', '8×120']
  },
  {
    id: 'plech',
    label: 'Plech / TEX',
    presets: ['2,9×13', '3,5×16', '3,9×16', '3,9×19', '4,2×16', '4,2×19', '4,2×25', '4,8×19', '4,8×25', '4,8×38', '5,5×25', '6,3×32']
  },
  {
    id: 'sadrokarton',
    label: 'Sadrokartón',
    presets: ['3,5×25', '3,5×35', '3,5×45', '3,5×55', '3,9×25', '3,9×35', '4,2×70']
  },
  {
    id: 'murivo',
    label: 'Murivo / hmoždinky',
    presets: ['5×25', '6×30', '6×40', '8×36', '8×40', '8×50', '8×60', '10×50', '10×60', '10×80', '12×60', '7,5×72', '7,5×112']
  }
];

export const THREAD_PRESETS = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', '3,5×', '4×', '4,5×', '5×', '6×', '8×', '10×'];

export const ALL_THREAD_SUGGESTIONS = Array.from(
  new Set([
    ...THREAD_PRESET_GROUPS.flatMap((g) => g.presets),
    'M2', 'M8×1,25', 'M10×1,25', 'M12×1,5'
  ])
);

export const LENGTH_PRESETS = [10, 16, 20, 25, 30, 35, 40, 50, 60, 80, 100, 120];

export const QTY_PRESETS = [10, 25, 50, 100, 200, 500];

export const ITEM_TEMPLATES = {
  skrutka: [
    { label: 'Metrická skrutka', name: 'Metrická skrutka', photoQuery: 'šesťhranná skrutka DIN 933 zinok', usage: 'metricke', threadGroup: 'metricke_dlzky', headType: 'Šesťhranná', driveType: 'Kľúč 10', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Do dreva PZ', name: 'Skrutka do dreva zápustná PZ', photoQuery: 'vrut do dreva zápustný PZ žltý zinok', usage: 'drevo', threadGroup: 'drevo', headType: 'Zápustná', driveType: 'PZ2', material: 'Oceľ', finish: 'Zinok žltý' },
    { label: 'Do dreva TX', name: 'Skrutka do dreva zápustná TX', photoQuery: 'vrut do dreva zápustný Torx TX', usage: 'drevo', threadGroup: 'drevo', headType: 'Zápustná', driveType: 'TX20', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Terasová nerez', name: 'Skrutka terasová nerezová TX', photoQuery: 'terasová skrutka nerez A2 Torx', usage: 'exterier', threadGroup: 'drevo', headType: 'Zápustná', driveType: 'TX25', material: 'Nerez A2', finish: 'Bez úpravy' },
    { label: 'Imbus (valcová)', name: 'Skrutka valcová Imbus', photoQuery: 'skrutka valcová imbus DIN 912 nerez', usage: 'metricke', threadGroup: 'metricke_dlzky', headType: 'Valcová', driveType: 'Imbus 5', material: 'Nerez A2', finish: 'Bez úpravy' },
    { label: 'Samorezná / TEX', name: 'Skrutka samorezná do plechu', photoQuery: 'samorezná skrutka do plechu TEX', usage: 'plech', threadGroup: 'plech', headType: 'Polguľatá', driveType: 'PH2', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Sadrokartón', name: 'Skrutka do sadrokartónu', photoQuery: 'skrutka do sadrokartónu čierna fosfátovaná', usage: 'sadrokarton', threadGroup: 'sadrokarton', headType: 'Zápustná', driveType: 'PH1', material: 'Oceľ', finish: 'Fosfátovaná (sadrokartón)' },
    { label: 'Do betónu / muriva', name: 'Skrutka do betónu / rámová', photoQuery: 'skrutka do betónu rámová Torx', usage: 'murivo', threadGroup: 'murivo', headType: 'Zápustná', driveType: 'TX30', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Do dreva polguľatá TX', name: 'Skrutka do dreva polguľatá TX', photoQuery: 'skrutka do dreva polguľatá hlava Torx TX biely zinok', usage: 'drevo', threadGroup: 'drevo', headType: 'Polguľatá', driveType: 'TX20', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Do dreva PZ (biely zinok)', name: 'Skrutka do dreva zápustná PZ', photoQuery: 'vrut do dreva zápustný PZ2 biely zinok', usage: 'drevo', threadGroup: 'drevo', headType: 'Zápustná', driveType: 'PZ2', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Do dreva TX (žltý zinok)', name: 'Skrutka do dreva zápustná TX', photoQuery: 'vrut do dreva zápustný Torx TX žltý zinok', usage: 'drevo', threadGroup: 'drevo', headType: 'Zápustná', driveType: 'TX20', material: 'Oceľ', finish: 'Zinok žltý' },
    { label: 'Konštrukčná taniérova TX', name: 'Skrutka konštrukčná taniérova TX', photoQuery: 'konštrukčná skrutka do dreva taniérova hlava Torx TX25', usage: 'drevo', threadGroup: 'drevo', headType: 'Taniérova', driveType: 'TX25', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Vrut šesťhranný (DIN 571)', name: 'Skrutka do dreva so šesťhrannou hlavou (DIN 571)', photoQuery: 'vrut do dreva šesťhranná hlava DIN 571 zinok', usage: 'drevo', threadGroup: 'drevo', headType: 'Šesťhranná', driveType: 'Kľúč 13', material: 'Oceľ', finish: 'Zinok biely', manufacturer: 'Bauhaus' }
  ],
  matica: [
    { label: 'Šesťhranná', name: 'Matica šesťhranná', photoQuery: 'matica šesťhranná DIN 934 zinok', usage: 'metricke', threadGroup: 'metricke', headType: 'Šesťhranná', driveType: 'Kľúč 10', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Samoisťovacia', name: 'Matica samoisťovacia s vložkou', photoQuery: 'samoisťovacia matica DIN 985', usage: 'metricke', threadGroup: 'metricke', headType: 'Šesťhranná', driveType: 'Kľúč 10', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Krídlová', name: 'Matica krídlová', photoQuery: 'krídlová matica DIN 315', usage: 'metricke', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Slepá (klobúková)', name: 'Matica slepá (klobúková)', photoQuery: 'klobúková matica DIN 1587 nerez', usage: 'exterier', threadGroup: 'metricke', headType: 'Šesťhranná', material: 'Nerez A2', finish: 'Bez úpravy' },
    { label: 'Spojovacia / predĺž.', name: 'Matica spojovacia predĺžená', photoQuery: 'predĺžená spojovacia matica DIN 6334', usage: 'metricke', threadGroup: 'metricke', headType: 'Šesťhranná', material: 'Oceľ', finish: 'Zinok biely' }
  ],
  podlozka: [
    { label: 'Plochá', name: 'Podložka plochá', photoQuery: 'plochá podložka DIN 125 zinok', usage: 'metricke', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Karosárska široká', name: 'Podložka karosárska široká', photoQuery: 'karosárska podložka široká DIN 9021', usage: 'drevo', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Pérová', name: 'Podložka pérová', photoQuery: 'pérová podložka DIN 127', usage: 'metricke', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Zúbkovaná', name: 'Podložka vejárová zúbkovaná', photoQuery: 'vejárová zúbkovaná podložka DIN 6798', usage: 'metricke', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' }
  ],
  hmozdinka: [
    { label: 'S / SX (Rozperná)', name: 'Hmoždinka S/SX rozperná', photoQuery: 'hmoždinka SX rozperná Fischer', plugCode: 'SX', usage: 'murivo', threadGroup: 'murivo', headType: 'Bez goliera (prievlačná)', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Plné materiály (betón, plná tehla)' },
    { label: 'UX (Univerzálna)', name: 'Hmoždinka UX univerzálna', photoQuery: 'hmoždinka UX univerzálna Fischer', plugCode: 'UX', usage: 'murivo', threadGroup: 'murivo', headType: 'S golierom', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Uzlovacia do plných aj dutých materiálov' },
    { label: 'S golierom', name: 'Hmoždinka s golierom', photoQuery: 'nylonová hmoždinka s golierom', plugCode: 'L', usage: 'murivo', threadGroup: 'murivo', headType: 'S golierom', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'S plochým nákružkom proti zapadnutiu do dutiny' },
    { label: 'N (Natĺkacia)', name: 'Hmoždinka N natĺkacia', photoQuery: 'natĺkacia hmoždinka s vrutom', plugCode: 'N', usage: 'murivo', threadGroup: 'murivo', headType: 'S golierom', material: 'Plast / Nylon', finish: 'Zinok biely', notes: 'So zatĺkacím vrutom na rýchlu montáž líšt a profilov' },
    { label: 'GK (Sadrokartón plast)', name: 'Hmoždinka GK do sadrokartónu', photoQuery: 'hmoždinka GK sadrokartón plastová', plugCode: 'GK', usage: 'sadrokarton', threadGroup: 'sadrokarton', headType: '', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Samovŕtacia plastová priamo do sadrokartónu' },
    { label: 'GKM (Sadrokartón kov)', name: 'Hmoždinka GKM do sadrokartónu', photoQuery: 'hmoždinka GKM kovová sadrokartón', plugCode: 'GKM', usage: 'sadrokarton', threadGroup: 'sadrokarton', headType: '', material: 'Kov (duté steny)', finish: 'Zinok biely', notes: 'Samovŕtacia kovová priamo do sadrokartónu' },
    { label: 'HM (Molly dutinová)', name: 'Hmoždinka HM (Molly) dutinová', photoQuery: 'kovová dutinová hmoždinka Molly HM', plugCode: 'HM', usage: 'sadrokarton', threadGroup: 'sadrokarton', headType: 'S golierom', material: 'Kov (duté steny)', finish: 'Zinok biely', notes: 'Kovová dutinová do dosiek (roztiahnutie kliešťami / skrutkou)' },
    { label: 'GB (Pórobetón)', name: 'Hmoždinka GB do pórobetónu', photoQuery: 'hmoždinka GB do pórobetónu ytong', plugCode: 'GB', usage: 'murivo', threadGroup: 'murivo', headType: '', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Špirálové rebrá na kotvenie do pórobetónu (Ytong)' },
    { label: 'FUR / SXR (Rámová)', name: 'Hmoždinka FUR/SXR rámová', photoQuery: 'rámová hmoždinka SXR Fischer', plugCode: 'SXR', usage: 'murivo', threadGroup: 'murivo', headType: 'S golierom', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Predĺžená na okenné rámy, zárubne a hranoly' },
    { label: 'DuoPower (Fischer)', name: 'Hmoždinka Fischer DuoPower', photoQuery: 'Fischer DuoPower hmoždinka', plugCode: 'DuoPower', manufacturer: 'Fischer', usage: 'murivo', threadGroup: 'murivo', headType: 'S golierom', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Dvojzložková červeno-sivá (Fischer) — do plných, dutých aj doskových materiálov' },
    { label: 'Na sťahovaciu pásku', name: 'Hmoždinka na sťahovaciu pásku', photoQuery: 'hmoždinka na sťahovaciu pásku čierna', usage: 'murivo', threadGroup: 'murivo', headType: 'Pre sťahovaciu pásku', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Montáž káblových / sťahovacích pások (napr. 8×36 čierna)' },
    { label: 'Chemická kotva', name: 'Chemická kotva / sitko', photoQuery: 'chemická kotva sitko kartuša', usage: 'murivo', threadGroup: 'murivo', material: 'Oceľ' },
    { label: 'UX bez goliera (prievlačná)', name: 'Hmoždinka UX bez goliera (prievlačná)', photoQuery: 'Fischer UX bez goliera prievlačná hmoždinka', plugCode: 'UX', manufacturer: 'Fischer', usage: 'murivo', threadGroup: 'murivo', headType: 'Bez goliera (prievlačná)', material: 'Plast / Nylon', finish: 'Bez úpravy', notes: 'Univerzálna uzlovacia hmoždinka na prievlačnú montáž' }
  ],
  ine: [
    { label: 'Závitová tyč', name: 'Závitová tyč', photoQuery: 'závitová tyč DIN 975 zinok', usage: 'metricke', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Kliniec', name: 'Kliniec stavebný', photoQuery: 'stavebný klinec oceľový', usage: 'drevo', threadGroup: 'drevo', material: 'Oceľ', finish: 'Bez úpravy' },
    { label: 'Trhací nit', name: 'Trhací nit Al/oceľ', photoQuery: 'trhací nit hliníkový', usage: 'plech', threadGroup: 'plech', material: 'Hliník', finish: 'Bez úpravy' },
    { label: 'Spona / objímka', name: 'Spona hadicová / káblová', photoQuery: 'hadicová spona nerez objímka', usage: 'exterier', threadGroup: 'metricke', material: 'Oceľ', finish: 'Zinok biely' }
  ]
};

export const MATERIAL_SUGGESTIONS = [
  'Oceľ',
  'Nerez A2',
  'Nerez A4',
  'Mosadz',
  'Plast / Nylon',
  'Kov (duté steny)',
  'Hliník'
];

export const DEFAULT_MANUFACTURER = 'No name';

export const MANUFACTURER_SUGGESTIONS = [
  'No name',
  'Bauhaus',
  'Fischer',
  'Mungo',
  'Spax',
  'Rapi-Tec'
];

export function normalizeManufacturer(value) {
  const clean = String(value ?? '').trim();
  return clean || DEFAULT_MANUFACTURER;
}

export const MANUFACTURER_BRANDS = {
  'no name': {
    label: 'No name',
    bg: '#e2e8f0',
    fg: '#475569',
    accent: '#94a3b8',
    mark: '—',
    hint: 'bez značky alebo neoznačený výrobca',
    isKnown: false
  },
  bauhaus: {
    label: 'Bauhaus',
    bg: '#ea580c',
    fg: '#ffffff',
    accent: '#dc2626',
    mark: 'B',
    hint: 'červeno-oranžový obal (Wisent, Stabilit)',
    isKnown: true
  },
  fischer: {
    label: 'Fischer',
    bg: '#dc2626',
    fg: '#ffffff',
    accent: '#64748b',
    mark: 'f',
    split: true,
    hint: 'červená alebo sivo-červená (DuoPower, SX, UX, logo ryby / „f“)',
    isKnown: true
  },
  mungo: {
    label: 'Mungo',
    bg: '#1d4ed8',
    fg: '#ffffff',
    accent: '#f59e0b',
    mark: 'm',
    split: true,
    hint: 'modrá alebo modro-oranžová (MB, ML, MQ, reliéf „m“)',
    isKnown: true
  },
  spax: {
    label: 'Spax',
    bg: '#15803d',
    fg: '#ffffff',
    accent: '#111827',
    mark: 'S',
    hint: 'zelený akcent, drážka T-STAR plus, písmeno „S“ na hlave',
    isKnown: true
  },
  'rapi-tec': {
    label: 'Rapi-Tec',
    bg: '#0369a1',
    fg: '#ffffff',
    accent: '#facc15',
    mark: 'R',
    split: true,
    hint: 'modro-žlté balenie, logo „RAPI-TEC“ / „RT“ na hlave',
    isKnown: true
  }
};

export function getManufacturerBrand(value) {
  const name = normalizeManufacturer(value);
  const key = stripDiacritics(name).trim();
  const exact = MANUFACTURER_BRANDS[key];
  if (exact) return { ...exact, name };
  const partial = Object.entries(MANUFACTURER_BRANDS).find(
    ([k, meta]) => meta.isKnown && (key.includes(k) || k.includes(key)) && key.length >= 3
  );
  if (partial) return { ...partial[1], name };
  const initial = name.charAt(0).toUpperCase() || '?';
  return {
    label: name,
    name,
    bg: '#334155',
    fg: '#f8fafc',
    accent: '#94a3b8',
    mark: initial,
    hint: '',
    isKnown: name.toLowerCase() !== 'no name'
  };
}

export function renderManufacturerSvg(value, size = 14) {
  const brand = getManufacturerBrand(value);
  const s = Number(size) || 14;
  if (!brand.isKnown) {
    return `<svg class="mfg-logo-svg" width="${s}" height="${s}" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="4" fill="${brand.bg}" stroke="${brand.accent}" stroke-width="1"/><line x1="5" y1="9" x2="13" y2="9" stroke="${brand.fg}" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  }
  const accentLayer = brand.split
    ? `<path d="M11 0H14C16.209 0 18 1.791 18 4V14C18 16.209 16.209 18 14 18H11V0Z" fill="${brand.accent}" opacity="0.92"/>`
    : `<path d="M0 14H18C18 16.209 16.209 18 14 18H4C1.791 18 0 16.209 0 14Z" fill="${brand.accent}" opacity="0.38"/>`;
  return `<svg class="mfg-logo-svg" width="${s}" height="${s}" viewBox="0 0 18 18" aria-hidden="true"><rect width="18" height="18" rx="4" fill="${brand.bg}"/>${accentLayer}<text x="9" y="12.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="800" fill="${brand.fg}">${escapeHtml(brand.mark)}</text></svg>`;
}

export function renderManufacturerBadge(value, { compact = false } = {}) {
  const brand = getManufacturerBrand(value);
  const name = normalizeManufacturer(value);
  const cls = compact
    ? 'mfg-badge mfg-badge-compact'
    : `chip mfg-badge${brand.isKnown ? ' mfg-badge-known' : ''}`;
  const titleAttr = brand.hint ? ` title="${escapeHtml(`${brand.label}: ${brand.hint}`)}"` : '';
  return `<span class="${cls}" style="--mfg-bg:${brand.bg};--mfg-accent:${brand.accent}"${titleAttr}>${renderManufacturerSvg(name, compact ? 12 : 14)}<span class="mfg-badge-label">${escapeHtml(name)}</span></span>`;
}

export const FINISH_SUGGESTIONS = [
  'Zinok biely',
  'Zinok žltý',
  'Čiernená',
  'Bez úpravy',
  'Pozinkovaná žiarovo',
  'Fosfátovaná (sadrokartón)'
];

export const WALL_PLUG_HEAD_OPTIONS = [
  'S golierom',
  'Bez goliera (prievlačná)',
  'Zápustná (so skrutkou)',
  'Široký golier / lem',
  'S okom / háčikom',
  'Krídelková (dutinová)',
  'Pre sťahovaciu pásku'
];

export const HEAD_SUGGESTIONS = [
  'Šesťhranná',
  'Zápustná',
  'Polguľatá',
  'Valcová',
  'Taniérova',
  'Šošovková',
  'Bez hlavy (červík)',
  ...WALL_PLUG_HEAD_OPTIONS
];

// Matrix from KUTIL.cz reference table (diameter in mm -> PH/PZ, Torx, Imbus, Hex wrench)
export const DRIVE_MATRIX = [
  { min: 0, max: 3.2, ph: 'PH1', pz: 'PZ1', tx: ['TX10'], imbus: 'Imbus 2,5', hex: ['Kľúč 5,5'] },
  { min: 3.2, max: 3.75, ph: 'PH1', pz: 'PZ1', tx: ['TX15'], imbus: 'Imbus 2,5', hex: [] },
  { min: 3.75, max: 4.25, ph: 'PH2', pz: 'PZ2', tx: ['TX20'], imbus: 'Imbus 3', hex: ['Kľúč 7'] },
  { min: 4.25, max: 5.5, ph: 'PH2', pz: 'PZ2', tx: ['TX20', 'TX25'], imbus: 'Imbus 4', hex: ['Kľúč 8'] },
  { min: 5.5, max: 7.0, ph: 'PH3', pz: 'PZ3', tx: ['TX25', 'TX30'], imbus: 'Imbus 5', hex: ['Kľúč 10'] },
  { min: 7.0, max: 9.0, ph: 'PH4', pz: 'PZ4', tx: ['TX40'], imbus: 'Imbus 6', hex: ['Kľúč 13'] },
  { min: 9.0, max: 11.0, ph: '', pz: '', tx: ['TX45', 'TX50'], imbus: 'Imbus 8', hex: ['Kľúč 17', 'Kľúč 16'] },
  { min: 11.0, max: 13.0, ph: '', pz: '', tx: ['TX50'], imbus: 'Imbus 10', hex: ['Kľúč 19'] },
  { min: 13.0, max: 15.0, ph: '', pz: '', tx: ['TX55'], imbus: 'Imbus 12', hex: ['Kľúč 22'] },
  { min: 15.0, max: 500, ph: '', pz: '', tx: ['TX55'], imbus: 'Imbus 14', hex: ['Kľúč 24'] }
];

export const DRIVE_SUGGESTIONS = [
  'PH1', 'PH2', 'PH3', 'PH4',
  'PZ1', 'PZ2', 'PZ3', 'PZ4',
  'TX10', 'TX15', 'TX20', 'TX25', 'TX30', 'TX40', 'TX45', 'TX50',
  'Imbus 2,5', 'Imbus 3', 'Imbus 4', 'Imbus 5', 'Imbus 6', 'Imbus 8', 'Imbus 10',
  'Kľúč 5,5', 'Kľúč 7', 'Kľúč 8', 'Kľúč 10', 'Kľúč 13', 'Kľúč 16', 'Kľúč 17', 'Kľúč 19',
  'Plochý'
];

export const BOX_COLORS = [
  '#1d4ed8',
  '#0f766e',
  '#b45309',
  '#b91c1c',
  '#6d28d9',
  '#475569',
  '#15803d',
  '#be185d'
];

export function stripDiacritics(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getCategoryLabel(id) {
  return ITEM_CATEGORIES.find((c) => c.id === id)?.label || 'Iné';
}

export function getUsageLabel(id) {
  return USAGE_OPTIONS.find((u) => u.id === id)?.shortLabel || '';
}

export function getDriveMatrixRow(diameterMm) {
  const d = Number(diameterMm);
  if (!Number.isFinite(d) || d <= 0) return null;
  return DRIVE_MATRIX.find((r) => d > r.min && d <= r.max) || DRIVE_MATRIX[0];
}

export function getDriveOptionsForDiameter(diameterMm) {
  const row = getDriveMatrixRow(diameterMm);
  if (!row) {
    return ['PZ2', 'PH2', 'TX20', 'TX25', 'Imbus 4', 'Imbus 5', 'Kľúč 8', 'Kľúč 10', 'Kľúč 13', 'Kľúč 17'];
  }
  return Array.from(
    new Set([...row.hex, row.imbus, ...row.tx, row.pz, row.ph].filter(Boolean))
  );
}

export function suggestDriveForDiameter(diameterMm, { headType = '', currentDrive = '', usage = '', category = 'skrutka', isMetric = false } = {}) {
  if (category === 'podlozka' || category === 'hmozdinka') return '';
  const row = getDriveMatrixRow(diameterMm);
  if (!row) return currentDrive || '';

  const head = stripDiacritics(headType);
  const cur = stripDiacritics(currentDrive);

  if (category === 'matica' || head.includes('sesthrann') || cur.startsWith('kluc')) {
    return row.hex[0] || row.imbus || row.tx[0] || '';
  }
  if (head.includes('valcov') || head.includes('bez hlavy') || head.includes('cervik') || cur.startsWith('imbus')) {
    return row.imbus || row.tx[0] || '';
  }
  if (cur.startsWith('tx') || usage === 'exterier' || usage === 'murivo') {
    return row.tx[0] || row.pz || row.hex[0] || '';
  }
  if (cur.startsWith('ph') || usage === 'sadrokarton' || usage === 'plech') {
    return row.ph || row.tx[0] || row.hex[0] || '';
  }
  if (cur.startsWith('pz') || usage === 'drevo') {
    return row.pz || row.tx[0] || '';
  }
  if (isMetric || usage === 'metricke') {
    return row.hex[0] || row.imbus || row.tx[0] || '';
  }
  return row.pz || row.tx[0] || row.imbus || row.hex[0] || '';
}

export function buildAutoItemName({
  category = 'skrutka',
  usage = '',
  threadSize = '',
  diameterMm = null,
  lengthMm = null,
  headType = '',
  driveType = '',
  material = '',
  finish = ''
} = {}) {
  let base = 'Položka';
  if (category === 'skrutka') {
    if (usage === 'metricke') base = 'Metrická skrutka';
    else if (usage === 'drevo') base = 'Skrutka do dreva';
    else if (usage === 'plech') base = 'Skrutka samorezná';
    else if (usage === 'sadrokarton') base = 'Skrutka do sadrokartónu';
    else if (usage === 'murivo') base = 'Skrutka do muriva';
    else if (usage === 'exterier') base = 'Skrutka exteriérová';
    else base = /^m\d/i.test(String(threadSize || '').trim()) ? 'Metrická skrutka' : 'Skrutka';
  } else if (category === 'matica') {
    base = 'Matica';
  } else if (category === 'podlozka') {
    base = 'Podložka';
  } else if (category === 'hmozdinka') {
    base = usage === 'sadrokarton' ? 'Hmoždinka do sadrokartónu' : 'Hmoždinka';
  } else {
    base = 'Spojovací materiál';
  }

  let sizeText = String(threadSize || '').trim();
  if (!sizeText && diameterMm && lengthMm) {
    sizeText = `${String(diameterMm).replace('.', ',')}×${lengthMm}`;
  } else if (!sizeText && diameterMm) {
    sizeText = `${String(diameterMm).replace('.', ',')} mm`;
  } else if (sizeText && lengthMm && !sizeText.includes('×') && !sizeText.includes('x')) {
    sizeText = `${sizeText}×${lengthMm}`;
  }

  const head = String(headType || '').trim();
  const drive = String(driveType || '').trim();
  const mat = String(material || '').trim();
  const fin = String(finish || '').trim();

  const parts = [base];
  if (sizeText) parts.push(sizeText);
  if (head) parts.push(head.toLowerCase());
  if (drive) parts.push(drive);

  let title = parts.join(' ');
  const matClean = stripDiacritics(mat);
  if (mat && (matClean.includes('nerez') || matClean.includes('mosadz') || matClean.includes('hlinik') || matClean.includes('plast'))) {
    title += `, ${mat}`;
  } else if (fin && !stripDiacritics(fin).includes('bez upravy')) {
    title += `, ${fin.replace(/\s*\(.*?\)/g, '').toLowerCase()}`;
  }

  return title.slice(0, 120);
}

export function parseThreadSpec(raw) {
  const trimmed = String(raw || '').trim();
  const plugMatch = trimmed.match(/^(DuoPower|SXR|SX|UX|GKM|GK|FUR|GB|HM|S|N|L|K|R)\s+(.+)$/i);
  const plugPrefix = plugMatch
    ? (plugMatch[1].toLowerCase() === 'duopower' ? 'DuoPower' : plugMatch[1].toUpperCase())
    : '';
  const body = plugMatch ? plugMatch[2] : trimmed;

  const cleanBody = body
    .replace(/\s*[xX*×]\s*/g, '×')
    .replace(/^m(\d)/, 'M$1');
  const normalized = plugPrefix ? `${plugPrefix} ${cleanBody}` : cleanBody;
  const isMetric = !plugPrefix && /^M\d/i.test(cleanBody);
  const m = cleanBody.match(/^M?(\d+(?:[.,]\d+)?)(?:×(\d+(?:[.,]\d+)?))?(?:\s*(?:L|K|R))?$/i);
  if (!m) {
    return { normalized, isMetric, diameterMm: null, lengthMm: null };
  }
  const d = Number(m[1].replace(',', '.'));
  const l = m[2] ? Number(m[2].replace(',', '.')) : null;
  return {
    normalized,
    isMetric,
    diameterMm: Number.isFinite(d) && d > 0 ? d : null,
    lengthMm: l && Number.isFinite(l) && l > 0 ? l : null
  };
}

export function getItemUsages(item) {
  const tags = new Set();
  if (item.usage && USAGE_OPTIONS.some((u) => u.id === item.usage)) {
    tags.add(item.usage);
  }
  const hay = stripDiacritics(`${item.name || ''} ${item.finish || ''} ${item.standard || ''} ${item.notes || ''}`);
  const mat = stripDiacritics(`${item.material || ''} ${item.finish || ''}`);
  const thread = String(item.threadSize || '').trim();

  if (item.category === 'hmozdinka' || /hmozd|kotv|beton|muriv|ramov|natlk/.test(hay)) {
    tags.add('murivo');
  }
  if (/sadrokart|sdk|fosfat/.test(hay)) {
    tags.add('sadrokarton');
  }
  if (/samorez|samovrt|plech|\btex\b|din\s*7981|din\s*7504|\bnit\b/.test(hay)) {
    tags.add('plech');
  }
  if (/drev|vrut|osb|drevotriesk|teras|spax|tesar|konstruk|kliniec/.test(hay)) {
    tags.add('drevo');
  }
  if (/nerez|\ba2\b|\ba4\b|ziarov|exterier|teras|mosadz/.test(`${hay} ${mat}`)) {
    tags.add('exterier');
  }
  if (
    /^m\d/i.test(thread) ||
    item.category === 'matica' ||
    item.category === 'podlozka' ||
    /din\s*(933|931|912|934|985|125|127|9021|975|1587|315|6334)|zavitov|metrick|strojov/.test(hay)
  ) {
    tags.add('metricke');
  }
  if (tags.size === 0 && item.category === 'skrutka' && /^\d/.test(thread)) {
    tags.add('drevo');
  }
  return Array.from(tags);
}

export function matchesMaterialGroup(item, groupId) {
  if (!groupId || groupId === 'all') return true;
  const mat = stripDiacritics(item.material || '');
  const fin = stripDiacritics(item.finish || '');
  const both = `${mat} ${fin}`;
  switch (groupId) {
    case 'nerez':
      return /nerez|\ba2\b|\ba4\b|inox/.test(both);
    case 'ocel_biely':
      return (/ocel/.test(mat) || !mat) && /biely|ziarov|pozink/.test(fin);
    case 'ocel_zlty':
      return (/ocel/.test(mat) || !mat) && /zlty/.test(fin);
    case 'cierny_fosfat':
      return /ciern|fosfat/.test(both);
    case 'mosadz_al':
      return /mosadz|hlinik|\bal\b|med|kov \(dute/.test(both);
    case 'plast_nylon':
      return /plast|nylon|pvc|polyamid/.test(both);
    default:
      return stripDiacritics(item.material || '') === stripDiacritics(groupId);
  }
}

export function categorySvg(category, size = 24) {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (category) {
    case 'skrutka':
      return `<svg ${s}><path d="M7 6h10l-1 4H8L7 6z"/><path d="M10 10v10l2 2 2-2V10"/><path d="M9.5 13h5M9.5 16h5M9.5 19h5"/></svg>`;
    case 'matica':
      return `<svg ${s}><polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5 12 3"/><circle cx="12" cy="12" r="3.5"/></svg>`;
    case 'podlozka':
      return `<svg ${s}><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/></svg>`;
    case 'hmozdinka':
      return `<svg ${s}><path d="M9 3h6l1 3H8l1-3z"/><path d="M8 6v9l2 6h4l2-6V6"/><path d="M12 6v15"/><path d="M8 11h8"/></svg>`;
    default:
      return `<svg ${s}><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8M12 8v8"/></svg>`;
  }
}

export function formatSpec(item) {
  const parts = [];
  if (item.threadSize) parts.push(item.threadSize);
  else if (item.diameterMm && item.lengthMm) parts.push(`${item.diameterMm}×${item.lengthMm} mm`);
  else if (item.diameterMm) parts.push(`Ø ${item.diameterMm} mm`);
  if (item.lengthMm && item.threadSize && !String(item.threadSize).includes('×') && !String(item.threadSize).includes('x')) {
    parts.push(`${item.lengthMm} mm`);
  }
  if (item.standard) parts.push(item.standard);
  return parts.join(' · ') || '—';
}

async function decodeImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close()
      };
    } catch {
      // fallback to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Neplatný obrázok'));
    };
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objUrl)
      });
    };
    img.src = objUrl;
  });
}

function renderCanvasToDataUrl(source, srcW, srcH, { maxSide, initialQuality, maxDataUrlLen, sharpenContrast = false }) {
  let width = srcW;
  let height = srcH;
  if (width > maxSide || height > maxSide) {
    if (width >= height) {
      height = Math.max(1, Math.round((height * maxSide) / width));
      width = maxSide;
    } else {
      width = Math.max(1, Math.round((width * maxSide) / height));
      height = maxSide;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  if (sharpenContrast && 'filter' in ctx) {
    ctx.filter = 'contrast(1.06)';
  }
  ctx.drawImage(source, 0, 0, width, height);

  let quality = initialQuality;
  let mime = 'image/webp';
  let dataUrl = canvas.toDataURL(mime, quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    mime = 'image/jpeg';
    quality = Math.max(0.4, initialQuality - 0.02);
    dataUrl = canvas.toDataURL(mime, quality);
  }
  while (maxDataUrlLen && dataUrl.length > maxDataUrlLen && quality > 0.34) {
    quality -= 0.1;
    dataUrl = canvas.toDataURL(mime, quality);
  }
  return {
    dataUrl,
    mimeType: mime,
    base64: dataUrl.split(',')[1] || ''
  };
}

export async function preparePhotoForAi(file, { aiMaxSide = 1440, includeThumb = true } = {}) {
  const decoded = await decodeImageFile(file);
  try {
    const ai = renderCanvasToDataUrl(decoded.source, decoded.width, decoded.height, {
      maxSide: aiMaxSide,
      initialQuality: 0.84,
      maxDataUrlLen: 1_400_000,
      sharpenContrast: true
    });

    if (!includeThumb) {
      return { ai, thumb: null };
    }

    const thumb = renderCanvasToDataUrl(decoded.source, decoded.width, decoded.height, {
      maxSide: 680,
      initialQuality: 0.74,
      maxDataUrlLen: 210_000,
      sharpenContrast: false
    });

    if (thumb.dataUrl.length > 240_000) {
      throw new Error('Fotka je príliš veľká aj po zmenšení.');
    }

    return { ai, thumb };
  } finally {
    decoded.cleanup();
  }
}

export async function compressPhotoForFirestore(file) {
  const { thumb } = await preparePhotoForAi(file, { aiMaxSide: 960, includeThumb: true });
  return thumb;
}
