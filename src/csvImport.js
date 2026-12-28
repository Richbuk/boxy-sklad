import {
  buildAutoItemName,
  DEFAULT_MANUFACTURER,
  getCategoryLabel,
  ITEM_CATEGORIES,
  normalizeManufacturer,
  parseThreadSpec,
  stripDiacritics,
  suggestDriveForDiameter,
  USAGE_OPTIONS
} from './schema.js?v=1.13.0';

export const IMPORT_HEADERS = [
  'Box',
  'Zóna',
  'Druh',
  'Použitie',
  'Názov',
  'Závit',
  'Priemer (mm)',
  'Dĺžka (mm)',
  'Hlava',
  'Drážka',
  'Materiál',
  'Povrch',
  'Výrobca',
  'Ks',
  'Min. ks',
  'Poznámka'
];

const HEADER_ALIASES = {
  box: 'boxCode',
  kodboxu: 'boxCode',
  stitek: 'boxCode',
  stitok: 'boxCode',
  boxcode: 'boxCode',
  zona: 'zone',
  polica: 'zone',
  regal: 'zone',
  zone: 'zone',
  druh: 'category',
  kategoria: 'category',
  category: 'category',
  typ: 'category',
  pouzitie: 'usage',
  usage: 'usage',
  ucel: 'usage',
  nazov: 'name',
  name: 'name',
  polozka: 'name',
  popis: 'name',
  zavit: 'threadSize',
  rozmer: 'threadSize',
  oznacenie: 'threadSize',
  thread: 'threadSize',
  threadsize: 'threadSize',
  priemer: 'diameterMm',
  priemermm: 'diameterMm',
  diameter: 'diameterMm',
  diametermm: 'diameterMm',
  dlzka: 'lengthMm',
  dlzkamm: 'lengthMm',
  length: 'lengthMm',
  lengthmm: 'lengthMm',
  hlava: 'headType',
  head: 'headType',
  headtype: 'headType',
  drazka: 'driveType',
  kluc: 'driveType',
  drazkakluc: 'driveType',
  drive: 'driveType',
  drivetype: 'driveType',
  material: 'material',
  povrch: 'finish',
  povrchovauprava: 'finish',
  finish: 'finish',
  vyrobca: 'manufacturer',
  znacka: 'manufacturer',
  manufacturer: 'manufacturer',
  brand: 'manufacturer',
  norma: 'standard',
  standard: 'standard',
  din: 'standard',
  ks: 'qty',
  pocet: 'qty',
  mnozstvo: 'qty',
  qty: 'qty',
  minks: 'minQty',
  minimum: 'minQty',
  minqty: 'minQty',
  poznamka: 'notes',
  notes: 'notes',
  note: 'notes'
};

const CATEGORY_MAP = new Map([
  ['skrutka', 'skrutka'],
  ['skrutky', 'skrutka'],
  ['vrut', 'skrutka'],
  ['vruty', 'skrutka'],
  ['screw', 'skrutka'],
  ['bolt', 'skrutka'],
  ['matica', 'matica'],
  ['matice', 'matica'],
  ['nut', 'matica'],
  ['podlozka', 'podlozka'],
  ['podlozky', 'podlozka'],
  ['washer', 'podlozka'],
  ['hmozdinka', 'hmozdinka'],
  ['hmozdinky', 'hmozdinka'],
  ['hmozdenka', 'hmozdinka'],
  ['hmozdenky', 'hmozdinka'],
  ['plug', 'hmozdinka'],
  ['ine', 'ine'],
  ['ostatne', 'ine'],
  ['other', 'ine']
]);

const USAGE_MAP = new Map([
  ['drevo', 'drevo'],
  ['dodreva', 'drevo'],
  ['wood', 'drevo'],
  ['metricke', 'metricke'],
  ['metricky', 'metricke'],
  ['metricka', 'metricke'],
  ['kov', 'metricke'],
  ['dokovu', 'metricke'],
  ['strojove', 'metricke'],
  ['plech', 'plech'],
  ['doplechu', 'plech'],
  ['samorezne', 'plech'],
  ['samorezna', 'plech'],
  ['sadrokarton', 'sadrokarton'],
  ['sdk', 'sadrokarton'],
  ['murivo', 'murivo'],
  ['domuriva', 'murivo'],
  ['beton', 'murivo'],
  ['exterier', 'exterier'],
  ['nerez', 'exterier'],
  ['vonkajsie', 'exterier']
]);

function normalizeKey(value) {
  return stripDiacritics(String(value || '')).replace(/[^a-z0-9]/g, '');
}

function parseLocaleNumber(raw) {
  if (raw == null) return null;
  const cleaned = String(raw).trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function clampStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

/**
 * Detects delimiter from the first non-empty line, respecting quoted segments.
 * Supports Excel (';'), Apple Numbers (',' or ';'), and clipboard paste ('\t').
 */
export function detectDelimiter(text) {
  const sample = text.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  let inQuotes = false;
  const counts = { ';': 0, ',': 0, '\t': 0 };
  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch in counts) {
      counts[ch] += 1;
    }
  }
  if (counts['\t'] >= counts[';'] && counts['\t'] >= counts[','] && counts['\t'] > 0) return '\t';
  if (counts[';'] >= counts[','] && counts[';'] > 0) return ';';
  return ',';
}

/**
 * Full RFC-4180 parser handling BOM, CRLF/LF, quoted newlines, and escaped double quotes.
 */
export function parseCsvMatrix(rawText, forcedDelimiter = null) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const delimiter = forcedDelimiter || detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return {
    delimiter,
    rows: rows.filter((r) => r.some((cell) => cell.length > 0))
  };
}

function buildDuplicateKey(item) {
  const box = normalizeKey(item.boxCode || '');
  const name = normalizeKey(item.name || '');
  const thread = normalizeKey(String(item.threadSize || '').replaceAll('×', 'x').replaceAll(',', '.'));
  const len = item.lengthMm != null ? String(item.lengthMm) : '';
  return `${box}|${name}|${thread}|${len}`;
}

export function buildTemplateCsv(delimiter = ';') {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const sampleRows = [
    ['A1', 'Regál 1', 'Skrutky', 'metricke', 'Metrická skrutka M6×30', 'M6x30', '6', '30', 'Šesťhranná', 'SW10', 'Nerez A2', '', 'Bauhaus', '50', '10', 'Vzorový riadok — vymaž alebo prepíš'],
    ['A2', 'Regál 1', 'Skrutky', 'drevo', 'Vrut do dreva 4×40', '4x40', '4', '40', 'Zápustná', 'TX20', 'Oceľ', 'Zinok biely', 'Fischer', '100', '20', ''],
    ['B1', 'Regál 2', 'Matice', 'metricke', 'Matica šesťhranná M6', 'M6', '6', '', '', 'SW10', 'Nerez A2', '', 'No name', '80', '15', '']
  ];
  return (
    '\uFEFF' +
    [IMPORT_HEADERS.map(esc).join(delimiter), ...sampleRows.map((r) => r.map(esc).join(delimiter))].join('\r\n')
  );
}

/**
 * Parses and validates CSV / TSV rows from Excel, Apple Numbers, or clipboard paste.
 * Marks duplicates both against existing Firestore items and within the imported file itself.
 */
export function parseAndValidateImport(rawText, existingBoxes = [], existingItems = []) {
  const { delimiter, rows } = parseCsvMatrix(rawText);
  if (rows.length === 0) {
    return { delimiter, delimiterLabel: delimiter === '\t' ? 'TAB' : delimiter === ';' ? 'Excel (;)' : 'Numbers/CSV (,)', rows: [], missingBoxes: [], errors: ['Súbor alebo vložený text neobsahuje žiadne riadky.'] };
  }

  const firstRow = rows[0];
  const headerMap = {};
  let matchedHeaderCount = 0;
  firstRow.forEach((cell, idx) => {
    const mapped = HEADER_ALIASES[normalizeKey(cell)];
    if (mapped) {
      headerMap[idx] = mapped;
      matchedHeaderCount += 1;
    }
  });

  // Fallback to positional mapping matching IMPORT_HEADERS if header row wasn't recognized
  const hasHeader = matchedHeaderCount >= 2;
  const positionalFields = [
    'boxCode', 'zone', 'category', 'usage', 'name', 'threadSize',
    'diameterMm', 'lengthMm', 'headType', 'driveType', 'material',
    'finish', 'manufacturer', 'qty', 'minQty', 'notes'
  ];
  if (!hasHeader) {
    positionalFields.forEach((f, idx) => {
      headerMap[idx] = f;
    });
  }

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const boxByCode = new Map(
    existingBoxes.map((b) => [String(b.code || '').trim().toUpperCase(), b])
  );
  const existingByKey = new Map();
  existingItems.forEach((item) => {
    const k = buildDuplicateKey(item);
    if (!existingByKey.has(k)) existingByKey.set(k, item);
  });

  const seenInFile = new Map();
  const missingBoxMap = new Map();
  const parsedRows = [];

  dataRows.forEach((cells, idx) => {
    const lineNo = (hasHeader ? 2 : 1) + idx;
    const raw = {};
    Object.entries(headerMap).forEach(([colIdx, fieldName]) => {
      raw[fieldName] = cells[Number(colIdx)] ?? '';
    });

    const reasons = [];
    const boxCode = clampStr(raw.boxCode, 30).toUpperCase();
    const zone = clampStr(raw.zone, 100);
    const catKey = normalizeKey(raw.category);
    const category = CATEGORY_MAP.get(catKey) || (ITEM_CATEGORIES.some((c) => c.id === catKey) ? catKey : '');
    if (!category) {
      reasons.push(raw.category ? `Neznámy druh „${raw.category}“` : 'Chýba druh (skrutka, matica, podložka, hmoždinka, iné)');
    }

    const usageKey = normalizeKey(raw.usage);
    let usage = '';
    if (usageKey) {
      usage = USAGE_MAP.get(usageKey) || (USAGE_OPTIONS.some((u) => u.id === usageKey) ? usageKey : '');
      if (!usage) {
        reasons.push(`Neznáme použitie „${raw.usage}“`);
      }
    }

    const threadSize = clampStr(raw.threadSize, 40).replaceAll('×', 'x');
    const parsedSpec = threadSize ? parseThreadSpec(threadSize) : null;

    let diameterMm = parseLocaleNumber(raw.diameterMm);
    if (Number.isNaN(diameterMm) || (diameterMm != null && (diameterMm < 0 || diameterMm > 500))) {
      reasons.push(`Neplatný priemer „${raw.diameterMm}“`);
      diameterMm = null;
    } else if (diameterMm == null && parsedSpec?.diameterMm != null) {
      diameterMm = parsedSpec.diameterMm;
    }

    let lengthMm = parseLocaleNumber(raw.lengthMm);
    if (Number.isNaN(lengthMm) || (lengthMm != null && (lengthMm < 0 || lengthMm > 2000))) {
      reasons.push(`Neplatná dĺžka „${raw.lengthMm}“`);
      lengthMm = null;
    } else if (lengthMm == null && parsedSpec?.lengthMm != null) {
      lengthMm = parsedSpec.lengthMm;
    }

    const headType = clampStr(raw.headType, 60);
    let driveType = clampStr(raw.driveType, 40);
    if (!driveType && diameterMm != null && (category === 'skrutka' || category === 'matica')) {
      const suggested = suggestDriveForDiameter(diameterMm, headType, category);
      if (suggested) driveType = suggested;
    }

    const material = clampStr(raw.material, 60);
    const finish = clampStr(raw.finish, 60);
    const manufacturer = clampStr(normalizeManufacturer(raw.manufacturer), 60) || DEFAULT_MANUFACTURER;
    const standard = clampStr(raw.standard, 40);
    const notes = clampStr(raw.notes, 500);

    let name = clampStr(raw.name, 120);
    if (!name && category) {
      name = clampStr(
        buildAutoItemName({
          category,
          usage,
          threadSize,
          diameterMm,
          lengthMm,
          headType,
          material
        }),
        120
      );
    }
    if (!name) {
      reasons.push('Chýba názov položky');
    }

    const qtyRaw = parseLocaleNumber(raw.qty);
    let qty = 0;
    if (qtyRaw == null || Number.isNaN(qtyRaw) || qtyRaw < 0 || qtyRaw > 100000) {
      reasons.push(`Neplatný počet ks „${raw.qty}“ (0–100000)`);
    } else {
      qty = Math.round(qtyRaw);
    }

    const minQtyRaw = parseLocaleNumber(raw.minQty);
    let minQty = 0;
    if (minQtyRaw != null) {
      if (Number.isNaN(minQtyRaw) || minQtyRaw < 0 || minQtyRaw > 100000) {
        reasons.push(`Neplatné min. ks „${raw.minQty}“`);
      } else {
        minQty = Math.round(minQtyRaw);
      }
    }

    const matchedBox = boxCode ? boxByCode.get(boxCode) || null : null;
    const isNewBox = Boolean(boxCode && !matchedBox);
    if (isNewBox && !missingBoxMap.has(boxCode)) {
      missingBoxMap.set(boxCode, {
        code: boxCode,
        zone,
        name: `Box ${boxCode}`
      });
    }

    const itemData = {
      category: category || 'ine',
      usage,
      name,
      threadSize,
      diameterMm,
      lengthMm,
      headType,
      driveType,
      standard,
      material,
      finish,
      manufacturer,
      qty,
      minQty,
      boxId: matchedBox?.id || '',
      boxCode,
      zone,
      notes
    };

    const dupKey = buildDuplicateKey(itemData);
    const existingMatch = reasons.length === 0 ? existingByKey.get(dupKey) || null : null;
    const fileMatchLine = reasons.length === 0 ? seenInFile.get(dupKey) || null : null;
    if (reasons.length === 0 && !seenInFile.has(dupKey)) {
      seenInFile.set(dupKey, lineNo);
    }

    const isDuplicate = Boolean(existingMatch || fileMatchLine);
    let status = 'ok';
    if (reasons.length > 0) status = 'error';
    else if (isDuplicate) status = 'duplicate';
    else if (isNewBox) status = 'new-box';

    parsedRows.push({
      id: `row_${lineNo}`,
      lineNo,
      status,
      isNewBox,
      isDuplicate,
      dupSource: existingMatch ? 'catalog' : fileMatchLine ? 'file' : '',
      dupMatchId: existingMatch?.id || '',
      dupMatchQty: existingMatch?.qty ?? null,
      dupMatchLine: fileMatchLine,
      dupAction: existingMatch ? 'skip' : fileMatchLine ? 'skip' : 'create',
      reasons,
      categoryLabel: category ? getCategoryLabel(category) : raw.category || '—',
      data: itemData
    });
  });

  const delimiterLabel = delimiter === '\t' ? 'TAB (Excel)' : delimiter === ';' ? 'Excel (;)' : 'Numbers / CSV (,)';
  return {
    delimiter,
    delimiterLabel,
    rows: parsedRows,
    missingBoxes: Array.from(missingBoxMap.values()),
    errors: []
  };
}
