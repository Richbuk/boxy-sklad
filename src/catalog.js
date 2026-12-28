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
  THREAD_PRESET_GROUPS,
  WALL_PLUG_HEAD_OPTIONS
} from './schema.js?v=1.11.0';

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
