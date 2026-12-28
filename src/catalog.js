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
} from './schema.js?v=1.13.1';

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
