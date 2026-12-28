import {
  DRIVE_SUGGESTIONS,
  FINISH_SUGGESTIONS,
  HEAD_SUGGESTIONS,
  ITEM_CATEGORIES,
  ITEM_TEMPLATES,
  LENGTH_PRESETS,
  MANUFACTURER_SUGGESTIONS,
  MATERIAL_SUGGESTIONS,
  QTY_PRESETS,
  stripDiacritics,
  THREAD_PRESET_GROUPS,
  WALL_PLUG_HEAD_OPTIONS
} from './schema.js?v=1.14.1';

export const CATALOG_SECTIONS = [
  { id: 'templates', label: 'Šablóny' },
  { id: 'threads', label: 'Predvoľby závitu' },
  { id: 'lengths', label: 'Dĺžky (mm)' },
  { id: 'heads', label: 'Hlavy / tvary' },
  { id: 'plugHeads', label: 'Goliere hmoždiniek' },
  { id: 'drives', label: 'Drážky / kľúče' },
  { id: 'materials', label: 'Materiály' },
  { id: 'finishes', label: 'Povrchové úpravy' },
  { id: 'manufacturers', label: 'Výrobcovia' },
  { id: 'qtys', label: 'Množstvá (ks)' }
];

export function makeBuiltinTemplateId(category, index) {
  return `builtin_${category}_${index}`;
}

export function getDefaultList(sectionKey) {
  switch (sectionKey) {
    case 'materials':
      return [...MATERIAL_SUGGESTIONS];
    case 'finishes':
      return [...FINISH_SUGGESTIONS];
    case 'heads':
      return HEAD_SUGGESTIONS.filter((h) => !WALL_PLUG_HEAD_OPTIONS.includes(h));
    case 'plugHeads':
      return [...WALL_PLUG_HEAD_OPTIONS];
    case 'drives':
      return [...DRIVE_SUGGESTIONS];
    case 'manufacturers':
      return [...MANUFACTURER_SUGGESTIONS];
    case 'lengths':
      return LENGTH_PRESETS.map(String);
    case 'qtys':
      return QTY_PRESETS.map(String);
    default: {
      if (sectionKey.startsWith('threads_')) {
        const groupId = sectionKey.slice('threads_'.length);
        const grp = THREAD_PRESET_GROUPS.find((g) => g.id === groupId);
        return grp ? [...grp.presets] : [];
      }
      return [];
    }
  }
}

export function getListSectionMeta(sectionKey) {
  const map = {
    materials: { label: 'Materiály', placeholder: 'napr. Nerez A4, Mosadz' },
    finishes: { label: 'Povrchové úpravy', placeholder: 'napr. Elox, Zinok čierny' },
    heads: { label: 'Hlavy / tvary (skrutky a pod.)', placeholder: 'napr. Taniérova široká' },
    plugHeads: { label: 'Typy goliera / hlavy hmoždiniek', placeholder: 'napr. S okom / háčikom' },
    drives: { label: 'Drážky / kľúče', placeholder: 'napr. TX30, Kľúč 13' },
    manufacturers: { label: 'Výrobcovia', placeholder: 'napr. Rapi-Tec, Fischer' },
    lengths: { label: 'Dĺžky (mm)', placeholder: 'napr. 45, 70, 140' },
    qtys: { label: 'Množstvá (ks)', placeholder: 'napr. 15, 30, 250' }
  };
  if (map[sectionKey]) return map[sectionKey];
  if (sectionKey.startsWith('threads_')) {
    const groupId = sectionKey.slice('threads_'.length);
    const grp = THREAD_PRESET_GROUPS.find((g) => g.id === groupId);
    return {
      label: grp ? `Závity: ${grp.label}` : 'Predvoľby závitu',
      placeholder: 'napr. M6×35, 5×70, 8×60'
    };
  }
  return { label: sectionKey, placeholder: 'Nová položka…' };
}

export function mergeCatalogTemplates(category, catalogDocs = []) {
  const overrides = new Map();
  const customs = [];

  for (const d of catalogDocs) {
    if (d.type !== 'template' || d.category !== category) continue;
    if (String(d.id).startsWith('builtin_')) {
      overrides.set(d.id, d);
    } else if (!d.deleted) {
      customs.push({ ...d, isBuiltin: false });
    }
  }

  const builtins = (ITEM_TEMPLATES[category] || []).map((tpl, idx) => {
    const id = makeBuiltinTemplateId(category, idx);
    const ov = overrides.get(id);
    if (ov?.deleted) return null;
    if (ov) {
      return {
        ...tpl,
        ...ov,
        id,
        category,
        isBuiltin: true,
        isOverridden: true,
        sortOrder: ov.sortOrder ?? idx
      };
    }
    return {
      ...tpl,
      id,
      category,
      photo: '',
      isBuiltin: true,
      isOverridden: false,
      sortOrder: idx
    };
  }).filter(Boolean);

  customs.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  return [...builtins, ...customs];
}

export function getMergedList(sectionKey, catalogDocs = []) {
  const docId = `list_${sectionKey}`;
  const found = catalogDocs.find((d) => d.id === docId && d.type === 'list' && d.section === sectionKey);
  if (found && Array.isArray(found.values)) {
    return {
      values: found.values.map((v) => String(v).trim()).filter(Boolean),
      isOverridden: true
    };
  }
  return {
    values: getDefaultList(sectionKey),
    isOverridden: false
  };
}

export function getCategoryLabelSafe(id) {
  return ITEM_CATEGORIES.find((c) => c.id === id)?.label || id;
}

export function findMatchingTemplateForItem(item, templatesWithPhotos = []) {
  if (!item || !Array.isArray(templatesWithPhotos) || templatesWithPhotos.length === 0) {
    return null;
  }
  const cat = item.category || '';
  const candidates = templatesWithPhotos.filter((t) => t.category === cat && t.photo);
  if (candidates.length === 0) return null;

  const itemName = stripDiacritics(item.name || '');
  const itemThread = stripDiacritics(item.threadSize || '');
  const itemUsage = stripDiacritics(item.usage || '');
  const itemHead = stripDiacritics(item.headType || '');
  const itemDrive = stripDiacritics(item.driveType || '');
  const itemMat = stripDiacritics(item.material || '');
  const itemFinish = stripDiacritics(item.finish || '');
  const itemMfg = stripDiacritics(item.manufacturer || '');

  let best = null;
  let bestScore = 0;

  for (const tpl of candidates) {
    let score = 0;
    const plugCode = stripDiacritics(tpl.plugCode || '');
    if (plugCode) {
      const re = new RegExp(`(^|[^a-z0-9])${plugCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
      if (re.test(itemThread) || re.test(itemName)) {
        score += 10;
      }
    }

    const tplName = stripDiacritics(tpl.name || '');
    const tplLabel = stripDiacritics(tpl.label || '');
    if (tplName && (itemName === tplName || itemName.startsWith(tplName))) {
      score += 6;
    } else if (tplLabel && tplLabel.length >= 3 && itemName.includes(tplLabel)) {
      score += 4;
    }

    const tplMfg = stripDiacritics(tpl.manufacturer || '');
    if (tplMfg && tplMfg !== 'no name' && itemMfg === tplMfg) score += 3;

    const tplUsage = stripDiacritics(tpl.usage || '');
    if (tplUsage && itemUsage === tplUsage) score += 2;

    const tplHead = stripDiacritics(tpl.headType || '');
    if (tplHead && itemHead && (itemHead === tplHead || itemHead.includes(tplHead) || tplHead.includes(itemHead))) {
      score += 2;
    }

    const tplDrive = stripDiacritics(tpl.driveType || '');
    if (tplDrive && itemDrive) {
      if (itemDrive === tplDrive) score += 2;
      else if (itemDrive.slice(0, 2) === tplDrive.slice(0, 2)) score += 1;
    }

    const tplMat = stripDiacritics(tpl.material || '');
    if (tplMat && itemMat && itemMat === tplMat) score += 1;

    const tplFinish = stripDiacritics(tpl.finish || '');
    if (tplFinish && itemFinish && itemFinish === tplFinish) score += 1;

    if (score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  if (!best) return null;
  if (bestScore >= 3 || (candidates.length === 1 && bestScore >= 2)) {
    return best;
  }
  return null;
}

function extractDriveFamily(driveType) {
  const d = stripDiacritics(driveType || '').toUpperCase();
  if (!d) return '';
  if (d.startsWith('TX') || d.includes('TORX')) return 'TX';
  if (d.startsWith('PZ') || d.includes('POZI')) return 'PZ';
  if (d.startsWith('PH')) return 'PH';
  if (d.includes('IMBUS')) return 'Imbus';
  if (d.includes('KLUC') || d.includes('HEX')) return 'Kľúč';
  if (d.includes('PLOCH')) return 'Plochá';
  return String(driveType || '').trim();
}

function extractPlugCode(item) {
  if (!item || item.category !== 'hmozdinka') return '';
  const hay = `${item.threadSize || ''} ${item.name || ''}`;
  const m = hay.match(/(?:^|[^a-zA-Z0-9])(DuoPower|SXR|SX|UX|GKM|GK|FUR|GB|HM)(?:$|[^a-zA-Z0-9])/i);
  if (!m) return '';
  const raw = m[1];
  return raw.toLowerCase() === 'duopower' ? 'DuoPower' : raw.toUpperCase();
}

function inferThreadGroup(item) {
  const cat = item.category || 'skrutka';
  const usage = item.usage || '';
  if (cat === 'hmozdinka') return 'murivo';
  if (cat === 'matica' || cat === 'podlozka') return 'metricke';
  if (usage === 'drevo') return 'drevo';
  if (usage === 'plech') return 'plech';
  if (usage === 'sadrokarton') return 'sadrokarton';
  if (usage === 'murivo') return 'murivo';
  if (usage === 'metricke') return 'metricke_dlzky';
  if (cat === 'skrutka' && /^M\d/i.test(String(item.threadSize || '').trim())) return 'metricke_dlzky';
  return 'drevo';
}

function isCoveredByTemplate(item, templates) {
  const cat = item.category || '';
  const sameCat = templates.filter((t) => t.category === cat);
  if (sameCat.length === 0) return false;

  const itemUsage = stripDiacritics(item.usage || '');
  const itemHead = stripDiacritics(item.headType || '');
  const itemDriveFam = stripDiacritics(extractDriveFamily(item.driveType));
  const itemMat = stripDiacritics(item.material || '');
  const itemFinish = stripDiacritics(item.finish || '');
  const itemPlug = stripDiacritics(extractPlugCode(item));
  const itemMfg = stripDiacritics(item.manufacturer || '');

  for (const tpl of sameCat) {
    const tplUsage = stripDiacritics(tpl.usage || '');
    const tplHead = stripDiacritics(tpl.headType || '');
    const tplDriveFam = stripDiacritics(extractDriveFamily(tpl.driveType));
    const tplMat = stripDiacritics(tpl.material || '');
    const tplFinish = stripDiacritics(tpl.finish || '');
    const tplPlug = stripDiacritics(tpl.plugCode || '');
    const tplMfg = stripDiacritics(tpl.manufacturer || '');

    if (cat === 'hmozdinka') {
      if (itemPlug && tplPlug && itemPlug === tplPlug) {
        if (tplHead && itemHead && tplHead !== itemHead) continue;
        return true;
      }
      if (!itemPlug && tplHead && itemHead && tplHead === itemHead && (!tplPlug)) {
        return true;
      }
      continue;
    }

    // For screws, nuts, washers, other: compare key technical signature
    if (tplUsage && itemUsage && tplUsage !== itemUsage) continue;
    if (itemHead && tplHead !== itemHead) continue;
    if (itemDriveFam && tplDriveFam !== itemDriveFam) continue;
    if (itemMat && tplMat && tplMat !== itemMat) continue;
    if (itemFinish && tplFinish && tplFinish !== itemFinish) continue;
    if (itemMfg && itemMfg !== 'no name' && tplMfg && tplMfg !== 'no name' && tplMfg !== itemMfg) continue;

    // Require at least 2 concrete matching attributes (or category + head/drive/finish)
    let matchedFields = 0;
    if (itemUsage && tplUsage === itemUsage) matchedFields += 1;
    if (itemHead && tplHead === itemHead) matchedFields += 1;
    if (itemDriveFam && tplDriveFam === itemDriveFam) matchedFields += 1;
    if (itemMat && tplMat === itemMat) matchedFields += 1;
    if (itemFinish && tplFinish === itemFinish) matchedFields += 1;
    if (matchedFields >= 2) return true;
  }

  return false;
}

function buildDefaultCandidateText(group) {
  const catLabelMap = {
    skrutka: 'Skrutka',
    matica: 'Matica',
    podlozka: 'Podložka',
    hmozdinka: 'Hmoždinka',
    ine: 'Položka'
  };
  const usageShortMap = {
    drevo: 'do dreva',
    metricke: 'metrická',
    plech: 'do plechu',
    sadrokarton: 'sadrokartón',
    murivo: 'do muriva',
    exterier: 'exteriér'
  };

  const catWord = catLabelMap[group.category] || 'Položka';
  const partsLabel = [];
  if (group.category === 'hmozdinka' && group.plugCode) {
    partsLabel.push(group.plugCode);
    if (group.headType) partsLabel.push(group.headType.toLowerCase());
  } else {
    if (group.usage && usageShortMap[group.usage]) partsLabel.push(usageShortMap[group.usage]);
    if (group.headType) partsLabel.push(group.headType.toLowerCase());
    if (group.driveFamily) partsLabel.push(group.driveFamily);
    if (group.finish && group.finish !== 'Bez úpravy') {
      const fShort = group.finish.replace('Zinok ', '').toLowerCase();
      partsLabel.push(fShort);
    }
  }

  let label = partsLabel.join(' ').trim();
  if (!label) label = group.sampleNames[0] || catWord;
  label = label.charAt(0).toUpperCase() + label.slice(1);
  if (label.length > 48) label = label.slice(0, 48).trim();

  const nameParts = [catWord];
  if (group.plugCode) nameParts.push(group.plugCode);
  else if (group.usage && usageShortMap[group.usage]) nameParts.push(usageShortMap[group.usage]);
  if (group.headType) nameParts.push(group.headType.toLowerCase());
  if (group.driveType) nameParts.push(group.driveType);
  if (group.finish && group.finish !== 'Bez úpravy') nameParts.push(group.finish.toLowerCase());
  const name = nameParts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);

  const queryParts = [
    group.manufacturer && group.manufacturer !== 'No name' ? group.manufacturer : '',
    catWord.toLowerCase(),
    group.plugCode,
    group.usage && usageShortMap[group.usage] ? usageShortMap[group.usage] : '',
    group.headType,
    group.driveFamily,
    group.finish && group.finish !== 'Bez úpravy' ? group.finish : group.material
  ].filter(Boolean);
  const photoQuery = queryParts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);

  return { label, name, photoQuery };
}

export function detectMissingCatalogTemplates(items = [], existingTemplates = []) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const groups = new Map();

  for (const item of items) {
    if (!item || !item.category) continue;
    if (isCoveredByTemplate(item, existingTemplates)) continue;

    const category = item.category;
    const usage = String(item.usage || '').trim();
    const plugCode = extractPlugCode(item);
    const headType = String(item.headType || '').trim();
    const driveType = String(item.driveType || '').trim();
    const driveFamily = extractDriveFamily(driveType);
    const material = String(item.material || '').trim();
    const finish = String(item.finish || '').trim();
    const rawMfg = String(item.manufacturer || '').trim();
    const mfgKey = rawMfg && stripDiacritics(rawMfg) !== 'no name' ? rawMfg : '';

    const sig = [
      category,
      stripDiacritics(usage),
      stripDiacritics(plugCode),
      stripDiacritics(headType),
      stripDiacritics(driveFamily),
      stripDiacritics(material),
      stripDiacritics(finish),
      stripDiacritics(mfgKey)
    ].join('|');

    if (!groups.has(sig)) {
      groups.set(sig, {
        signature: sig,
        category,
        usage,
        plugCode,
        headType,
        driveType: driveType || driveFamily,
        driveFamily,
        material,
        finish,
        manufacturer: mfgKey || '',
        threadGroup: inferThreadGroup(item),
        count: 0,
        itemIds: [],
        sampleNames: [],
        selected: true,
        aiReason: '',
        aiRefined: false
      });
    }

    const g = groups.get(sig);
    g.count += 1;
    if (item.id) g.itemIds.push(item.id);
    const sample = [item.name, item.threadSize].filter(Boolean).join(' ').trim();
    if (sample && g.sampleNames.length < 3 && !g.sampleNames.includes(sample)) {
      g.sampleNames.push(sample);
    }
    if (!g.driveType && driveType) g.driveType = driveType;
  }

  const list = Array.from(groups.values()).map((g) => {
    const defaults = buildDefaultCandidateText(g);
    return {
      ...g,
      label: defaults.label,
      name: defaults.name,
      photoQuery: defaults.photoQuery
    };
  });

  list.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.category.localeCompare(b.category);
  });

  return list;
}

