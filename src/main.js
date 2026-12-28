import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import {
  auth,
  db,
  handleFirestoreError,
  normalizeLocalhostUrl,
  OperationType,
  signInWithGoogle,
  signOutUser
} from './firebase.js?v=1.14.1';
import {
  buildTemplateCsv,
  parseAndValidateImport
} from './csvImport.js?v=1.14.1';
import {
  CATALOG_SECTIONS,
  detectMissingCatalogTemplates,
  findMatchingTemplateForItem,
  getDefaultList,
  getListSectionMeta,
  getMergedList,
  makeBuiltinTemplateId,
  mergeCatalogTemplates
} from './catalog.js?v=1.14.1';
import {
  ALL_THREAD_SUGGESTIONS,
  APP_VERSION,
  buildAutoItemName,
  CATEGORIES,
  categorySvg,
  DEFAULT_MANUFACTURER,
  DRIVE_SUGGESTIONS,
  escapeHtml,
  FINISH_SUGGESTIONS,
  formatSpec,
  getCategoryLabel,
  getDriveOptionsForDiameter,
  getItemUsages,
  getManufacturerBrand,
  getUsageLabel,
  HEAD_SUGGESTIONS,
  ITEM_CATEGORIES,
  ITEM_TEMPLATES,
  LENGTH_PRESETS,
  MANUFACTURER_SUGGESTIONS,
  matchesMaterialGroup,
  MATERIAL_FILTER_GROUPS,
  MATERIAL_SUGGESTIONS,
  normalizeManufacturer,
  parseThreadSpec,
  preparePhotoForAi,
  QTY_PRESETS,
  renderManufacturerBadge,
  renderManufacturerSvg,
  stripDiacritics,
  suggestDriveForDiameter,
  THREAD_PRESET_GROUPS,
  THREAD_PRESETS,
  USAGE_OPTIONS,
  WALL_PLUG_HEAD_OPTIONS
} from './schema.js?v=1.14.1';

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const DEFAULT_PAGE_SIZE = 25;

function loadSavedPageSize() {
  try {
    const val = Number(localStorage.getItem('boxysklad_page_size'));
    if (PAGE_SIZE_OPTIONS.includes(val)) return val;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PAGE_SIZE;
}

const state = {
  authReady: false,
  user: null,
  storages: [],
  activeStorageId: null,
  boxes: [],
  items: [],
  view: 'table',
  page: 1,
  pageSize: loadSavedPageSize(),
  filtersOpen: false,
  filters: {
    search: '',
    category: 'all',
    usage: 'all',
    materialGroup: 'all',
    thread: 'all',
    boxId: 'all',
    material: 'all',
    sort: 'box'
  },
  activeThreadGroup: 'metricke_dlzky',
  nameAutoMode: true,
  currentPhoto: '',
  currentPhotoFromTemplate: false,
  currentAiImage: null,
  receiptItems: [],
  csvImportPlan: null,
  catalogDocs: [],
  catalogSection: 'templates',
  catalogTplCategory: 'skrutka',
  catalogThreadGroup: 'metricke_dlzky',
  lastError: null
};

let unsubStorages = null;
let unsubBoxes = null;
let unsubItems = null;
let unsubCatalog = null;
let catalogPhotoTarget = null;
let toastTimer = null;
let aiAbortController = null;
let aiElapsedTimer = null;
let templatePhotoReqId = 0;
const templatePhotoCache = new Map();
let boxByIdMap = new Map();
let itemIndexMap = new Map();

const redirected = normalizeLocalhostUrl();

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.borderColor = isError ? 'var(--danger)' : 'var(--border)';
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

function getActiveStorage() {
  return state.storages.find((s) => s.id === state.activeStorageId) || null;
}

function getBoxById(id) {
  return boxByIdMap.get(id) || null;
}

function rebuildSearchIndex() {
  boxByIdMap = new Map(state.boxes.map((b) => [b.id, b]));
  const nextIndex = new Map();

  for (const item of state.items) {
    const box = boxByIdMap.get(item.boxId);
    const usages = getItemUsages(item);
    const usageLabels = usages.map(getUsageLabel).join(' ');
    const matGroups = new Set();
    for (const g of MATERIAL_FILTER_GROUPS) {
      if (matchesMaterialGroup(item, g.id)) matGroups.add(g.id);
    }
    const searchHay = stripDiacritics(
      [
        item.name,
        getCategoryLabel(item.category),
        usageLabels,
        item.threadSize,
        item.diameterMm != null ? `${item.diameterMm}mm` : '',
        item.lengthMm != null ? `${item.lengthMm}mm` : '',
        item.standard,
        item.headType,
        item.driveType,
        item.material,
        item.finish,
        normalizeManufacturer(item.manufacturer),
        item.boxCode,
        box?.code,
        box?.name,
        box?.zone,
        item.notes
      ]
        .filter(Boolean)
        .join(' ')
    )
      .replaceAll('×', 'x')
      .replaceAll(',', '.');

    const threadHay = stripDiacritics(`${item.threadSize || ''} ${item.diameterMm || ''}`)
      .replaceAll('×', 'x')
      .replaceAll(',', '.');

    nextIndex.set(item.id, {
      searchHay,
      threadHay,
      usages: new Set(usages),
      matGroups,
      materialNorm: stripDiacritics(item.material || ''),
      manufacturerNorm: stripDiacritics(normalizeManufacturer(item.manufacturer)),
      isLow: (Number(item.qty) || 0) <= (Number(item.minQty) || 0)
    });
  }

  itemIndexMap = nextIndex;
}

function cleanupSubcollections() {
  if (unsubBoxes) { unsubBoxes(); unsubBoxes = null; }
  if (unsubItems) { unsubItems(); unsubItems = null; }
  if (unsubCatalog) { unsubCatalog(); unsubCatalog = null; }
}

function cleanupAll() {
  if (unsubStorages) { unsubStorages(); unsubStorages = null; }
  cleanupSubcollections();
}

async function ensureDefaultStorage(user) {
  const storageRef = doc(db, 'storages', `personal-${user.uid}`);
  const now = Date.now();
  const payload = {
    name: 'Môj sklad spojovacieho materiálu',
    ownerId: user.uid,
    ownerEmail: (user.email || '').toLowerCase(),
    sharedEmails: [],
    createdAt: now,
    updatedAt: now
  };
  await setDoc(storageRef, payload, { merge: true });
  return storageRef.id;
}

function attachStorageSubcollections(storageId) {
  cleanupSubcollections();
  if (!storageId || !auth.currentUser) return;

  unsubBoxes = onSnapshot(
    query(collection(db, 'storages', storageId, 'boxes'), limit(200)),
    (snap) => {
      state.boxes = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.code || '').localeCompare(b.code || '', 'sk', { numeric: true }));
      rebuildSearchIndex();
      renderAll();
    },
    (err) => {
      try { handleFirestoreError(err, OperationType.LIST, `storages/${storageId}/boxes`); } catch {}
    }
  );

  unsubItems = onSnapshot(
    query(collection(db, 'storages', storageId, 'items'), limit(2000)),
    (snap) => {
      state.items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      state.lastError = null;
      rebuildSearchIndex();
      renderAll();
    },
    (err) => {
      state.lastError = 'Chyba pri načítaní položiek zo skladu.';
      renderBanners();
      try { handleFirestoreError(err, OperationType.LIST, `storages/${storageId}/items`); } catch {}
    }
  );

  unsubCatalog = onSnapshot(
    query(collection(db, 'storages', storageId, 'catalog'), limit(300)),
    (snap) => {
      state.catalogDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      syncCatalogToAddForm();
      if (state.view === 'catalog') {
        renderContent();
      }
    },
    (err) => {
      try { handleFirestoreError(err, OperationType.LIST, `storages/${storageId}/catalog`); } catch {}
    }
  );
}

function startAuthListener() {
  onAuthStateChanged(auth, async (user) => {
    state.authReady = true;
    state.user = user;
    state.lastError = null;

    if (!user) {
      cleanupAll();
      state.storages = [];
      state.activeStorageId = null;
      state.boxes = [];
      state.catalogDocs = [];
      syncCatalogToAddForm();
      state.items = [];
      rebuildSearchIndex();
      renderAll();
      return;
    }

    const email = (user.email || '').toLowerCase();
    const storagesMap = new Map();
    let ownedLoaded = false;
    let sharedLoaded = false;

    const applyStorages = async () => {
      state.storages = Array.from(storagesMap.values()).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'sk'));
      if (state.storages.length === 0 && ownedLoaded && sharedLoaded) {
        try {
          const id = await ensureDefaultStorage(user);
          state.activeStorageId = id;
          attachStorageSubcollections(id);
        } catch (err) {
          state.lastError = 'Nepodarilo sa vytvoriť osobný sklad.';
          renderBanners();
        }
        return;
      }
      if (!state.activeStorageId || !state.storages.some((s) => s.id === state.activeStorageId)) {
        state.activeStorageId = state.storages[0]?.id || null;
        if (state.activeStorageId) attachStorageSubcollections(state.activeStorageId);
      }
      renderAll();
    };

    const u1 = onSnapshot(
      query(collection(db, 'storages'), where('ownerId', '==', user.uid)),
      (snap) => {
        ownedLoaded = true;
        snap.docs.forEach((d) => storagesMap.set(d.id, { id: d.id, ...d.data() }));
        applyStorages();
      },
      (err) => {
        ownedLoaded = true;
        try { handleFirestoreError(err, OperationType.LIST, 'storages'); } catch {}
      }
    );

    const u2 = onSnapshot(
      query(collection(db, 'storages'), where('sharedEmails', 'array-contains', email)),
      (snap) => {
        sharedLoaded = true;
        snap.docs.forEach((d) => storagesMap.set(d.id, { id: d.id, ...d.data() }));
        applyStorages();
      },
      () => {
        sharedLoaded = true;
        applyStorages();
      }
    );

    unsubStorages = () => { u1(); u2(); };
    renderAll();
  });
}

async function requireSignedIn() {
  if (state.user) return state.user;
  try {
    const user = await signInWithGoogle();
    return user || auth.currentUser;
  } catch (err) {
    showToast('Prihlásenie cez Google zlyhalo alebo bolo zrušené.', true);
    return null;
  }
}

function getFilteredItems() {
  const f = state.filters;
  const q = stripDiacritics(f.search.trim()).replaceAll('×', 'x').replaceAll(',', '.');
  const tokens = q ? q.split(/\s+/).filter(Boolean) : null;
  const threadTarget = f.thread !== 'all'
    ? stripDiacritics(f.thread).replaceAll('×', 'x').replaceAll(',', '.')
    : '';
  const materialTarget = f.material !== 'all' ? stripDiacritics(f.material) : '';
  const manufacturerTarget = f.manufacturer !== 'all' ? stripDiacritics(f.manufacturer) : '';

  const list = state.items.filter((item) => {
    if (f.category !== 'all' && item.category !== f.category) return false;
    if (f.boxId === '__unassigned__') {
      if (item.boxId && boxByIdMap.has(item.boxId)) return false;
    } else if (f.boxId !== 'all' && item.boxId !== f.boxId) {
      return false;
    }

    const idx = itemIndexMap.get(item.id);
    if (f.usage === '__low__') {
      if (idx ? !idx.isLow : (Number(item.qty) || 0) > (Number(item.minQty) || 0)) return false;
    } else if (f.usage !== 'all') {
      if (idx ? !idx.usages.has(f.usage) : !getItemUsages(item).includes(f.usage)) return false;
    }

    if (f.materialGroup !== 'all') {
      if (idx ? !idx.matGroups.has(f.materialGroup) : !matchesMaterialGroup(item, f.materialGroup)) return false;
    }

    if (materialTarget) {
      const matNorm = idx ? idx.materialNorm : stripDiacritics(item.material || '');
      if (matNorm !== materialTarget) return false;
    }

    if (manufacturerTarget) {
      const mfgNorm = idx ? idx.manufacturerNorm : stripDiacritics(normalizeManufacturer(item.manufacturer));
      if (mfgNorm !== manufacturerTarget) return false;
    }

    if (threadTarget) {
      const hay = idx
        ? idx.threadHay
        : stripDiacritics(`${item.threadSize || ''} ${item.diameterMm || ''}`).replaceAll('×', 'x').replaceAll(',', '.');
      if (!hay.includes(threadTarget)) return false;
    }

    if (tokens) {
      const hay = idx ? idx.searchHay : stripDiacritics(item.name || '').replaceAll('×', 'x').replaceAll(',', '.');
      for (let i = 0; i < tokens.length; i += 1) {
        if (!hay.includes(tokens[i])) return false;
      }
    }
    return true;
  });

  if (f.sort === 'box') {
    list.sort((a, b) => (a.boxCode || 'zzz').localeCompare(b.boxCode || 'zzz', 'sk', { numeric: true }) || (a.name || '').localeCompare(b.name || '', 'sk'));
  } else if (f.sort === 'name') {
    list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'sk', { numeric: true }));
  } else if (f.sort === 'qty-asc') {
    list.sort((a, b) => (Number(a.qty) || 0) - (Number(b.qty) || 0));
  } else if (f.sort === 'qty-desc') {
    list.sort((a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0));
  } else {
    list.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }

  return list;
}

function renderBanners() {
  const area = document.getElementById('banner-area');
  area.innerHTML = state.lastError ? `<div class="banner">${escapeHtml(state.lastError)}</div>` : '';
}

function renderHeader() {
  const authLabel = document.getElementById('btn-auth-label');
  authLabel.textContent = state.user ? 'Odhlásiť' : 'Prihlásiť cez Google';

  const switcher = document.getElementById('storage-switcher');
  if (state.storages.length > 1) {
    switcher.classList.remove('hidden');
    switcher.innerHTML = state.storages
      .map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === state.activeStorageId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`)
      .join('');
  } else {
    switcher.classList.add('hidden');
  }
}

function renderStats() {
  const totalPieces = state.items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const lowCount = state.items.filter((i) => (Number(i.qty) || 0) <= (Number(i.minQty) || 0)).length;
  document.getElementById('stat-entries').textContent = String(state.items.length);
  document.getElementById('stat-pieces').textContent = `${totalPieces} ks`;
  document.getElementById('stat-boxes').textContent = String(state.boxes.length);
  document.getElementById('stat-low').textContent = String(lowCount);
}

function updateAdvancedFilterButton() {
  const btn = document.getElementById('btn-toggle-filters');
  if (!btn) return;
  const f = state.filters;
  let advCount = 0;
  if (f.boxId !== 'all') advCount += 1;
  if (f.thread !== 'all') advCount += 1;
  if (f.material !== 'all') advCount += 1;
  if (f.manufacturer !== 'all') advCount += 1;
  btn.textContent = advCount > 0 ? `Filtre (${advCount})` : 'Filtre';
}

function renderActiveFiltersBar() {
  const bar = document.getElementById('active-filters-bar');
  if (!bar) return;
  const f = state.filters;
  const chips = [];

  if (f.search.trim()) {
    chips.push({ key: 'search', label: `Hľadanie: "${f.search.trim()}"` });
  }
  if (f.category !== 'all') {
    chips.push({ key: 'category', label: `Druh: ${getCategoryLabel(f.category)}` });
  }
  if (f.usage === '__low__') {
    chips.push({ key: 'usage', label: 'Stav: Dochádza' });
  } else if (f.usage !== 'all') {
    chips.push({ key: 'usage', label: `Použitie: ${getUsageLabel(f.usage)}` });
  }
  if (f.materialGroup !== 'all') {
    const grp = MATERIAL_FILTER_GROUPS.find((g) => g.id === f.materialGroup);
    chips.push({ key: 'materialGroup', label: `Materiál: ${grp?.label || f.materialGroup}` });
  }
  if (f.boxId === '__unassigned__') {
    chips.push({ key: 'boxId', label: 'Box: Bez boxu' });
  } else if (f.boxId !== 'all') {
    const box = getBoxById(f.boxId);
    chips.push({ key: 'boxId', label: `Box: ${box ? `${box.code} — ${box.name}` : f.boxId}` });
  }
  if (f.thread !== 'all') {
    chips.push({ key: 'thread', label: `Závit: ${f.thread}` });
  }
  if (f.material !== 'all') {
    chips.push({ key: 'material', label: `Presný materiál: ${f.material}` });
  }
  if (f.manufacturer !== 'all') {
    chips.push({ key: 'manufacturer', label: `Výrobca: ${f.manufacturer}` });
  }

  if (chips.length === 0) {
    bar.innerHTML = '';
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  bar.innerHTML = [
    ...chips.map(
      (c) => `<button type="button" class="active-filter-chip" data-clear-filter="${escapeHtml(c.key)}"><span>${escapeHtml(c.label)}</span><span aria-hidden="true">×</span></button>`
    ),
    `<button type="button" class="active-filter-clear" id="btn-clear-all-chips">Zrušiť všetko</button>`
  ].join('');

  bar.querySelectorAll('[data-clear-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.clearFilter;
      if (key === 'search') {
        state.filters.search = '';
        const input = document.getElementById('search-input');
        if (input) input.value = '';
      } else {
        state.filters[key] = 'all';
      }
      state.page = 1;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });

  const clearAllBtn = bar.querySelector('#btn-clear-all-chips');
  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', resetFilters);
  }
}

function renderPillsAndSelects() {
  const catCounts = { all: state.items.length };
  const usageCounts = {};
  const matGroupCounts = {};
  let lowCount = 0;
  const activeCat = state.filters.category;

  for (const i of state.items) {
    catCounts[i.category] = (catCounts[i.category] || 0) + 1;
    if (activeCat !== 'all' && i.category !== activeCat) continue;
    const idx = itemIndexMap.get(i.id);
    if (idx) {
      if (idx.isLow) lowCount += 1;
      idx.usages.forEach((u) => {
        usageCounts[u] = (usageCounts[u] || 0) + 1;
      });
      idx.matGroups.forEach((g) => {
        matGroupCounts[g] = (matGroupCounts[g] || 0) + 1;
      });
    } else {
      if ((Number(i.qty) || 0) <= (Number(i.minQty) || 0)) lowCount += 1;
      getItemUsages(i).forEach((u) => {
        usageCounts[u] = (usageCounts[u] || 0) + 1;
      });
      MATERIAL_FILTER_GROUPS.forEach((g) => {
        if (matchesMaterialGroup(i, g.id)) {
          matGroupCounts[g.id] = (matGroupCounts[g.id] || 0) + 1;
        }
      });
    }
  }

  document.getElementById('category-pills').innerHTML = CATEGORIES.map(
    (c) => `<button type="button" data-cat="${c.id}" class="pill ${state.filters.category === c.id ? 'active' : ''}">${escapeHtml(c.label)} <span class="pill-count dim-num">(${catCounts[c.id] || 0})</span></button>`
  ).join('');

  document.getElementById('usage-pills').innerHTML = [
    `<button type="button" data-usage="all" class="pill ${state.filters.usage === 'all' ? 'active' : ''}">Všetky použitia</button>`,
    ...USAGE_OPTIONS.map(
      (u) => `<button type="button" data-usage="${escapeHtml(u.id)}" class="pill ${state.filters.usage === u.id ? 'active' : ''}">${escapeHtml(u.shortLabel)} <span class="pill-count dim-num">(${usageCounts[u.id] || 0})</span></button>`
    ),
    `<button type="button" data-usage="__low__" class="pill pill-warn ${state.filters.usage === '__low__' ? 'active' : ''}">Dochádza (${lowCount})</button>`
  ].join('');

  document.getElementById('material-pills').innerHTML = [
    `<button type="button" data-mat-group="all" class="pill ${state.filters.materialGroup === 'all' ? 'active' : ''}">Všetky materiály</button>`,
    ...MATERIAL_FILTER_GROUPS.map(
      (g) => `<button type="button" data-mat-group="${escapeHtml(g.id)}" class="pill ${state.filters.materialGroup === g.id ? 'active' : ''}">${escapeHtml(g.label)} <span class="pill-count dim-num">(${matGroupCounts[g.id] || 0})</span></button>`
    )
  ].join('');

  const boxCounts = new Map();
  let unassignedCount = 0;
  for (const i of state.items) {
    if (i.boxId && boxByIdMap.has(i.boxId)) {
      boxCounts.set(i.boxId, (boxCounts.get(i.boxId) || 0) + 1);
    } else {
      unassignedCount += 1;
    }
  }

  document.getElementById('filter-box').innerHTML = [
    `<option value="all">Všetky boxy</option>`,
    ...state.boxes.map((b) => `<option value="${escapeHtml(b.id)}" ${state.filters.boxId === b.id ? 'selected' : ''}>${escapeHtml(b.code)} — ${escapeHtml(b.name)} (${boxCounts.get(b.id) || 0})</option>`),
    ...(unassignedCount > 0
      ? [`<option value="__unassigned__" ${state.filters.boxId === '__unassigned__' ? 'selected' : ''}>Bez boxu (${unassignedCount})</option>`]
      : [])
  ].join('');

  const boxPillsEl = document.getElementById('box-pills');
  if (boxPillsEl) {
    const showBoxPills = state.view === 'boxes' || state.filters.boxId !== 'all';
    boxPillsEl.classList.toggle('hidden', !showBoxPills);
    if (showBoxPills) {
      boxPillsEl.innerHTML = [
        `<button type="button" data-box-pill="all" class="pill ${state.filters.boxId === 'all' ? 'active' : ''}">Všetky boxy <span class="pill-count dim-num">(${state.items.length})</span></button>`,
        ...state.boxes.map((b) => {
          const count = boxCounts.get(b.id) || 0;
          const label = [b.code, b.name].filter(Boolean).join(' — ');
          const zonePart = b.zone ? ` · ${b.zone}` : '';
          return `<button type="button" data-box-pill="${escapeHtml(b.id)}" class="pill ${state.filters.boxId === b.id ? 'active' : ''}" title="${escapeHtml(`${label}${zonePart}`)}"><span class="box-pill-dot" style="background:${escapeHtml(b.color || '#1d4ed8')}"></span><span class="mono">${escapeHtml(b.code)}</span> ${escapeHtml(b.name)}${b.zone ? ` <span class="pill-count">${escapeHtml(b.zone)}</span>` : ''} <span class="pill-count dim-num">(${count})</span></button>`;
        }),
        ...(unassignedCount > 0
          ? [`<button type="button" data-box-pill="__unassigned__" class="pill ${state.filters.boxId === '__unassigned__' ? 'active' : ''}">Bez boxu <span class="pill-count dim-num">(${unassignedCount})</span></button>`]
          : [])
      ].join('');
    } else {
      boxPillsEl.innerHTML = '';
    }
  }

  const threadSelect = document.getElementById('filter-thread');
  if (threadSelect) {
    threadSelect.innerHTML = [
      `<option value="all">Všetky závity / rozmery</option>`,
      ...THREAD_PRESETS.map(
        (t) => `<option value="${escapeHtml(t)}" ${state.filters.thread === t ? 'selected' : ''}>${escapeHtml(t)}</option>`
      )
    ].join('');
  }

  const materials = Array.from(new Set(state.items.map((i) => i.material).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'sk'));
  document.getElementById('filter-material').innerHTML = [
    `<option value="all">Všetky materiály</option>`,
    ...materials.map((m) => `<option value="${escapeHtml(m)}" ${state.filters.material === m ? 'selected' : ''}>${escapeHtml(m)}</option>`)
  ].join('');

  ['table', 'boxes', 'cards', 'catalog'].forEach((v) => {
    const btn = document.getElementById(`view-${v}`);
    if (!btn) return;
    const active = state.view === v;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  updateAdvancedFilterButton();
  renderActiveFiltersBar();
}

function buildPageList(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('…');
  for (let p = left; p <= right; p += 1) pages.push(p);
  if (right < total - 1) pages.push('…');
  pages.push(total);
  return pages;
}

function renderPaginationBar(totalItems, totalPages, startIdx, endIdx) {
  const pageList = buildPageList(state.page, totalPages);
  const navButtons = totalPages > 1
    ? `
      <div class="pagination-controls" role="navigation" aria-label="Stránkovanie">
        <button type="button" class="page-btn" data-page="1" ${state.page <= 1 ? 'disabled' : ''} title="Prvá strana" aria-label="Prvá strana">«</button>
        <button type="button" class="page-btn" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''} title="Predchádzajúca strana" aria-label="Predchádzajúca strana">‹</button>
        ${pageList
          .map((p) =>
            p === '…'
              ? `<span class="page-ellipsis" aria-hidden="true">…</span>`
              : `<button type="button" class="page-btn ${p === state.page ? 'active' : ''}" data-page="${p}" ${p === state.page ? 'aria-current="page"' : ''}>${p}</button>`
          )
          .join('')}
        <button type="button" class="page-btn" data-page="${state.page + 1}" ${state.page >= totalPages ? 'disabled' : ''} title="Ďalšia strana" aria-label="Ďalšia strana">›</button>
        <button type="button" class="page-btn" data-page="${totalPages}" ${state.page >= totalPages ? 'disabled' : ''} title="Posledná strana" aria-label="Posledná strana">»</button>
      </div>
    `
    : '';

  return `
    <div class="pagination-bar no-print">
      <div class="pagination-info dim-num">Zobrazené ${startIdx + 1}–${endIdx} z ${totalItems}</div>
      ${navButtons}
      <label class="page-size-wrap">
        <span>Na stranu:</span>
        <select id="page-size-select" class="input page-size-select" aria-label="Počet položiek na stranu">
          ${PAGE_SIZE_OPTIONS.map((n) => `<option value="${n}" ${state.pageSize === n ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
      </label>
    </div>
  `;
}

function renderItemCard(item) {
  const box = getBoxById(item.boxId);
  const boxColor = box?.color || '#475569';
  const boxLabel = box ? box.code : item.boxCode || 'Bez boxu';
  const isLow = (Number(item.qty) || 0) <= (Number(item.minQty) || 0);

  return `
    <article class="item-card ${isLow ? 'low-stock' : ''}" data-edit-item="${escapeHtml(item.id)}">
      <div class="card-top">
        <div class="item-thumb">
          ${item.photo ? `<img src="${escapeHtml(item.photo)}" alt="${escapeHtml(item.name)}" class="photo-zoomable" data-zoom-item="${escapeHtml(item.id)}" title="Klikni pre zväčšenie" loading="lazy" decoding="async" />` : categorySvg(item.category, 24)}
        </div>
        <div class="card-title-wrap">
          <h3 class="card-title">${escapeHtml(item.name)}</h3>
          <div class="card-sub">${escapeHtml(getCategoryLabel(item.category))} · <span class="mono">${escapeHtml(formatSpec(item))}</span></div>
        </div>
        <span class="box-badge mono" style="background:${escapeHtml(boxColor)}">${escapeHtml(boxLabel)}</span>
      </div>
      <div class="spec-row">
        ${item.headType ? `<span class="chip">${escapeHtml(item.headType)}</span>` : ''}
        ${item.driveType ? `<span class="chip mono">${escapeHtml(item.driveType)}</span>` : ''}
        ${item.material ? `<span class="chip">${escapeHtml(item.material)}</span>` : ''}
        ${item.finish ? `<span class="chip">${escapeHtml(item.finish)}</span>` : ''}
        ${renderManufacturerBadge(item.manufacturer)}
        ${isLow ? `<span class="chip chip-warn">Dochádza</span>` : ''}
      </div>
      <div class="card-footer" data-stop-prop="1">
        <div class="qty-group">
          <button type="button" class="qty-btn" data-qty-delta="-1" data-item-id="${escapeHtml(item.id)}">−</button>
          <span class="qty-val dim-num">${item.qty} ks</span>
          <button type="button" class="qty-btn" data-qty-delta="1" data-item-id="${escapeHtml(item.id)}">+</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-edit-item="${escapeHtml(item.id)}">Upraviť</button>
      </div>
    </article>
  `;
}

function renderContent() {
  const container = document.getElementById('content-area');
  const summary = document.getElementById('results-summary');
  const syncStatus = document.getElementById('sync-status');

  if (!state.authReady) {
    summary.textContent = 'Načítavam…';
    container.innerHTML = '';
    return;
  }

  if (!state.user) {
    summary.textContent = 'Pre ukladanie do označených boxov a rozpoznávanie z fotky sa prihlás';
    syncStatus.innerHTML = '<span class="status-dot warn"></span><span>Neprihlásený</span>';
    container.innerHTML = `
      <div class="empty-state">
        <h2>Evidencia skrutiek, matíc, podložiek a hmoždiniek</h2>
        <p>Udržuj stovky položiek prehľadne v označených boxoch, vyhľadávaj podľa závitu, normy DIN či drážky a pridávaj nové kusy priamo z fotografie.</p>
        <div class="empty-actions">
          <button type="button" id="welcome-signin" class="btn btn-primary">Prihlásiť cez Google</button>
          <button type="button" id="welcome-add" class="btn btn-secondary">+ Pridať prvú položku</button>
        </div>
      </div>
    `;
    document.getElementById('welcome-signin').addEventListener('click', () => requireSignedIn());
    document.getElementById('welcome-add').addEventListener('click', () => openItemModal(null));
    return;
  }

  syncStatus.innerHTML = `<span class="status-dot online"></span><span>Synchronizované · ${escapeHtml(state.user.email || '')}</span>`;

  if (state.view === 'catalog') {
    renderCatalogView(container, summary);
    return;
  }

  const allFiltered = getFilteredItems();
  const totalItems = allFiltered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  if (state.page < 1) state.page = 1;
  const startIdx = (state.page - 1) * state.pageSize;
  const endIdx = Math.min(totalItems, startIdx + state.pageSize);
  const visible = allFiltered.slice(startIdx, endIdx);
  const totalPieces = allFiltered.reduce((s, i) => s + (Number(i.qty) || 0), 0);

  if (totalItems === 0) {
    summary.textContent = '0 položiek';
  } else {
    summary.textContent = `Zobrazené ${startIdx + 1}–${endIdx} z ${totalItems} položiek · ${totalPieces} ks${totalPages > 1 ? ` · Strana ${state.page}/${totalPages}` : ''}`;
  }

  if (state.items.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Sklad je zatiaľ prázdny</h2>
        <p>Vytvor si prvé označené boxy (napr. A1, A2, B1) a pridaj skrutky, matice, podložky alebo hmoždinky — ručne alebo odfotením.</p>
        <div class="empty-actions">
          <button type="button" id="empty-boxes" class="btn btn-secondary">Vytvoriť boxy</button>
          <button type="button" id="empty-scan" class="btn btn-secondary">Odfotiť a rozpoznať</button>
          <button type="button" id="empty-add" class="btn btn-primary">+ Pridať položku</button>
        </div>
      </div>
    `;
    document.getElementById('empty-boxes').addEventListener('click', openBoxesModal);
    document.getElementById('empty-scan').addEventListener('click', () => openItemModal(null, true));
    document.getElementById('empty-add').addEventListener('click', () => openItemModal(null));
    return;
  }

  if (totalItems === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Žiadna položka nevyhovuje filtrom</h2>
        <p>Skús zmeniť hľadaný výraz alebo zrušiť aktívne filtre.</p>
        <button type="button" id="empty-reset" class="btn btn-secondary">Vynulovať filtre</button>
      </div>
    `;
    document.getElementById('empty-reset').addEventListener('click', resetFilters);
    return;
  }

  let html = '';
  if (state.view === 'table') {
    html = `
      <div class="table-toolbar no-print">
        <span class="subtitle dim-num">${totalItems} pol. · ${totalPieces} ks</span>
        <button id="btn-print-table" type="button" class="btn btn-secondary btn-sm">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/></svg>
          <span>Vytlačiť tabuľku</span>
        </button>
      </div>
      <div class="table-wrap">
        <table class="inv-table">
          <thead>
            <tr>
              <th>Box</th>
              <th>Názov / druh</th>
              <th>Rozmer / norma</th>
              <th>Hlava / drážka</th>
              <th>Materiál</th>
              <th>Ks</th>
              <th class="no-print">Akcie</th>
            </tr>
          </thead>
          <tbody>
            ${visible
              .map((item) => {
                const box = getBoxById(item.boxId);
                const boxColor = box?.color || '#475569';
                const boxLabel = box ? box.code : item.boxCode || '—';
                const isLow = (Number(item.qty) || 0) <= (Number(item.minQty) || 0);
                return `
                  <tr data-edit-item="${escapeHtml(item.id)}">
                    <td><span class="box-badge mono" style="background:${escapeHtml(boxColor)}">${escapeHtml(boxLabel)}</span></td>
                    <td>
                      <strong>${escapeHtml(item.name)}</strong>
                      <div class="subtitle">${escapeHtml(getCategoryLabel(item.category))} · ${renderManufacturerBadge(item.manufacturer, { compact: true })}${box?.zone ? ` · ${escapeHtml(box.zone)}` : ''}</div>
                    </td>
                    <td class="mono">${escapeHtml(formatSpec(item))}</td>
                    <td>${escapeHtml([item.headType, item.driveType].filter(Boolean).join(' · ') || '—')}</td>
                    <td>${escapeHtml([item.material, item.finish].filter(Boolean).join(' / ') || '—')}</td>
                    <td class="dim-num" style="white-space:nowrap">
                      <strong style="color:${isLow ? 'var(--warning)' : 'inherit'}">${item.qty} ks</strong>
                    </td>
                    <td class="no-print" data-stop-prop="1" style="white-space:nowrap">
                      <button type="button" class="qty-btn" data-qty-delta="-1" data-item-id="${escapeHtml(item.id)}">−</button>
                      <button type="button" class="qty-btn" data-qty-delta="1" data-item-id="${escapeHtml(item.id)}">+</button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.view === 'boxes') {
    const grouped = new Map();
    visible.forEach((item) => {
      const key = item.boxId || '__unassigned__';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(item);
    });
    html = `<div class="box-groups">${Array.from(grouped.entries())
      .map(([boxId, boxItems]) => {
        const box = getBoxById(boxId);
        const pcs = boxItems.reduce((s, i) => s + (Number(i.qty) || 0), 0);
        return `
          <section class="box-section">
            <div class="box-header">
              <div class="box-header-left">
                <span class="box-badge mono" style="background:${escapeHtml(box?.color || '#475569')}">${escapeHtml(box?.code || 'Bez boxu')}</span>
                <h2>${escapeHtml(box?.name || 'Nezaradené položky')}</h2>
                ${box?.zone ? `<span class="subtitle">${escapeHtml(box.zone)}</span>` : ''}
              </div>
              <span class="subtitle dim-num">${boxItems.length} pol. · ${pcs} ks</span>
            </div>
            <div class="cards-grid">${boxItems.map(renderItemCard).join('')}</div>
          </section>
        `;
      })
      .join('')}</div>`;
  } else {
    html = `<div class="cards-grid">${visible.map(renderItemCard).join('')}</div>`;
  }

  html += renderPaginationBar(totalItems, totalPages, startIdx, endIdx);

  container.innerHTML = html;
  bindContentEvents(container);
}

function bindContentEvents(container) {
  container.querySelectorAll('[data-stop-prop]').forEach((el) => {
    el.addEventListener('click', (e) => e.stopPropagation());
  });
  container.querySelectorAll('[data-zoom-item]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = state.items.find((i) => i.id === el.dataset.zoomItem);
      if (item?.photo) openPhotoViewer(item.photo, item.name || 'Náhľad fotky');
    });
  });
  container.querySelectorAll('[data-edit-item]').forEach((el) => {
    el.addEventListener('click', () => {
      const item = state.items.find((i) => i.id === el.dataset.editItem);
      if (item) openItemModal(item);
    });
  });
  container.querySelectorAll('[data-qty-delta]').forEach((el) => {
    el.addEventListener('click', async () => {
      const item = state.items.find((i) => i.id === el.dataset.itemId);
      if (!item || !state.activeStorageId) return;
      const nextQty = Math.max(0, (Number(item.qty) || 0) + Number(el.dataset.qtyDelta));
      try {
        await updateDoc(doc(db, 'storages', state.activeStorageId, 'items', item.id), {
          qty: nextQty,
          updatedByEmail: state.user?.email || '',
          updatedAt: Date.now()
        });
      } catch (err) {
        showToast('Nepodarilo sa upraviť počet kusov.', true);
      }
    });
  });
  const printBtn = container.querySelector('#btn-print-table');
  if (printBtn) printBtn.addEventListener('click', printTable);

  container.querySelectorAll('[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number(btn.dataset.page);
      if (!Number.isFinite(target) || target === state.page) return;
      state.page = target;
      renderContent();
      const summaryEl = document.getElementById('results-summary');
      if (summaryEl) {
        summaryEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  });

  const pageSizeSelect = container.querySelector('#page-size-select');
  if (pageSizeSelect) {
    pageSizeSelect.addEventListener('change', (e) => {
      const val = Number(e.target.value);
      if (!PAGE_SIZE_OPTIONS.includes(val)) return;
      state.pageSize = val;
      state.page = 1;
      try {
        localStorage.setItem('boxysklad_page_size', String(val));
      } catch {
        // ignore storage errors
      }
      renderContent();
    });
  }
}

function renderAll() {
  renderBanners();
  renderHeader();
  renderStats();
  renderPillsAndSelects();
  renderContent();
  bindPillEvents();
}

function bindPillEvents() {
  document.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.cat;
      state.filters.category = state.filters.category === val && val !== 'all' ? 'all' : val;
      state.page = 1;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
  document.querySelectorAll('[data-usage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.usage;
      state.filters.usage = state.filters.usage === val && val !== 'all' ? 'all' : val;
      state.page = 1;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
  document.querySelectorAll('[data-mat-group]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.matGroup;
      state.filters.materialGroup = state.filters.materialGroup === val && val !== 'all' ? 'all' : val;
      state.page = 1;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
  document.querySelectorAll('[data-box-pill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.boxPill;
      state.filters.boxId = state.filters.boxId === val && val !== 'all' ? 'all' : val;
      state.page = 1;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
}

function resetFilters() {
  state.filters = {
    search: '',
    category: 'all',
    usage: 'all',
    materialGroup: 'all',
    thread: 'all',
    boxId: 'all',
    material: 'all',
    sort: 'box'
  };
  state.page = 1;
  document.getElementById('search-input').value = '';
  document.getElementById('filter-sort').value = 'box';
  renderAll();
}

function cancelActiveAiRequest() {
  if (aiAbortController) {
    aiAbortController.abort();
    aiAbortController = null;
  }
  if (aiElapsedTimer) {
    clearInterval(aiElapsedTimer);
    aiElapsedTimer = null;
  }
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) {
  if (id === 'modal-item') cancelActiveAiRequest();
  document.getElementById(id).classList.add('hidden');
}

function setAiBadge(text = '', level = '') {
  const el = document.getElementById('ai-status');
  if (!el) return;
  el.className = 'ai-badge';
  if (!text) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  if (level) el.classList.add(`conf-${level}`);
  el.textContent = text;
}

function clearAiCatalogMatch() {
  const el = document.getElementById('ai-catalog-match');
  if (!el) return;
  el.innerHTML = '';
  el.classList.add('hidden');
}

function clearAiManufacturerHint() {
  const el = document.getElementById('ai-manufacturer-hint');
  if (!el) return;
  el.innerHTML = '';
  el.className = 'ai-mfg-hint hidden';
}

function syncManufacturerPreview({ showHint = false } = {}) {
  const mfgInput = document.getElementById('field-manufacturer');
  const preview = document.getElementById('mfg-live-preview');
  const hintEl = document.getElementById('ai-manufacturer-hint');
  const chipsContainer = document.getElementById('manufacturer-quick-chips');
  const current = normalizeManufacturer(mfgInput?.value);
  const brand = getManufacturerBrand(current);

  if (preview) {
    preview.innerHTML = renderManufacturerSvg(current, 22);
    preview.title = brand.hint ? `${brand.label}: ${brand.hint}` : brand.label;
  }

  if (chipsContainer) {
    const curNorm = stripDiacritics(current);
    chipsContainer.querySelectorAll('[data-mfg-chip]').forEach((btn) => {
      const active = stripDiacritics(btn.dataset.mfgChip) === curNorm;
      btn.classList.toggle('active', active);
    });
  }

  if (showHint && hintEl) {
    if (brand.isKnown && brand.hint) {
      hintEl.className = 'ai-mfg-hint ai-mfg-hint-info';
      hintEl.innerHTML = `<span class="mfg-badge">${renderManufacturerSvg(brand.label, 14)}<span><strong>${escapeHtml(brand.label)}</strong> · ${escapeHtml(brand.hint)}</span></span>`;
    } else if (current === DEFAULT_MANUFACTURER) {
      clearAiManufacturerHint();
    }
  }
}

function renderManufacturerQuickChips() {
  const container = document.getElementById('manufacturer-quick-chips');
  const input = document.getElementById('field-manufacturer');
  if (!container || !input) return;

  container.innerHTML = MANUFACTURER_SUGGESTIONS.map((name) => {
    const brand = getManufacturerBrand(name);
    const titleAttr = brand.hint ? ` title="${escapeHtml(`${brand.label}: ${brand.hint}`)}"` : '';
    return `<button type="button" class="mfg-chip" data-mfg-chip="${escapeHtml(name)}" style="--mfg-bg:${brand.bg}"${titleAttr}>${renderManufacturerSvg(name, 14)}<span>${escapeHtml(name)}</span></button>`;
  }).join('');

  container.querySelectorAll('[data-mfg-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      input.value = btn.dataset.mfgChip;
      syncManufacturerPreview({ showHint: true });
      dismissMobileKeyboard();
    });
  });

  syncManufacturerPreview();
}

function renderAiManufacturerHint(data) {
  const el = document.getElementById('ai-manufacturer-hint');
  const mfgInput = document.getElementById('field-manufacturer');
  if (!el || !mfgInput) return;

  const detected = normalizeManufacturer(data?.manufacturer);
  const conf = data?.manufacturerConfidence || 'low';
  const reason = String(data?.manufacturerHint || '').trim();

  if (!detected || detected === DEFAULT_MANUFACTURER) {
    clearAiManufacturerHint();
    syncManufacturerPreview();
    return;
  }

  if (conf === 'high') {
    mfgInput.value = detected;
    syncManufacturerPreview();
    el.className = 'ai-mfg-hint ai-mfg-hint-ok';
    el.innerHTML = `<span class="mfg-badge">${renderManufacturerSvg(detected, 14)}<span>AI rozpoznalo výrobcu: <strong>${escapeHtml(detected)}</strong>${reason ? ` · ${escapeHtml(reason)}` : ''}</span></span>`;
    return;
  }

  el.className = 'ai-mfg-hint ai-mfg-hint-guess';
  el.innerHTML = `
    <span class="mfg-badge">${renderManufacturerSvg(detected, 14)}<span>Možný výrobca: <strong>${escapeHtml(detected)}</strong>${reason ? ` (${escapeHtml(reason)})` : ''}</span></span>
    <button type="button" class="ai-mfg-apply" data-apply-mfg="${escapeHtml(detected)}">Použiť „${escapeHtml(detected)}“</button>
  `;
  const btn = el.querySelector('[data-apply-mfg]');
  if (btn) {
    btn.addEventListener('click', () => {
      mfgInput.value = btn.dataset.applyMfg;
      syncManufacturerPreview();
      el.className = 'ai-mfg-hint ai-mfg-hint-ok';
      el.innerHTML = `<span class="mfg-badge">${renderManufacturerSvg(detected, 14)}<span>Nastavený výrobca: <strong>${escapeHtml(detected)}</strong></span></span>`;
    });
  }
}

function populateBoxSelect(selectedId = '') {
  const sel = document.getElementById('field-box');
  sel.innerHTML = [
    `<option value="">— Bez boxu —</option>`,
    ...state.boxes.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${escapeHtml(b.code)} — ${escapeHtml(b.name)}</option>`)
  ].join('');
}

function readItemFormSnapshot() {
  const diamVal = document.getElementById('field-diameter')?.value ?? '';
  const lenVal = document.getElementById('field-length')?.value ?? '';
  return {
    category: document.getElementById('field-category')?.value || 'skrutka',
    usage: document.getElementById('field-usage')?.value || '',
    threadSize: document.getElementById('field-thread')?.value.trim() || '',
    diameterMm: diamVal !== '' && Number.isFinite(Number(diamVal)) ? Number(diamVal) : null,
    lengthMm: lenVal !== '' && Number.isFinite(Number(lenVal)) ? Number(lenVal) : null,
    headType: document.getElementById('field-head')?.value.trim() || '',
    driveType: document.getElementById('field-drive')?.value.trim() || '',
    material: document.getElementById('field-material')?.value.trim() || '',
    finish: document.getElementById('field-finish')?.value.trim() || ''
  };
}

function syncAutoItemName(force = false) {
  if (!force && !state.nameAutoMode) return;
  const nameInput = document.getElementById('field-name');
  if (!nameInput) return;
  nameInput.value = buildAutoItemName(readItemFormSnapshot());
}

function setNameAutoMode(enabled) {
  state.nameAutoMode = enabled;
  document.getElementById('btn-auto-name')?.classList.toggle('hidden', enabled);
}

function refreshDriveChipsForDiameter(diameterMm) {
  const options = getDriveOptionsForDiameter(diameterMm);
  fillQuickChips('drive-quick-chips', 'field-drive', options, (v) => String(v), () => {
    syncAutoItemName();
  });
}

function syncFromThreadInput({ updateDrive = true } = {}) {
  const raw = document.getElementById('field-thread')?.value || '';
  const parsed = parseThreadSpec(raw);
  const diamInput = document.getElementById('field-diameter');
  const lenInput = document.getElementById('field-length');
  const driveInput = document.getElementById('field-drive');
  const usageSelect = document.getElementById('field-usage');
  const category = document.getElementById('field-category')?.value || 'skrutka';
  const headType = document.getElementById('field-head')?.value || '';

  if (parsed.diameterMm != null && diamInput) {
    diamInput.value = parsed.diameterMm;
  }
  if (parsed.lengthMm != null && lenInput) {
    lenInput.value = parsed.lengthMm;
  }
  if (parsed.isMetric && usageSelect && !usageSelect.value && category === 'skrutka') {
    usageSelect.value = 'metricke';
  }

  const effDiameter = parsed.diameterMm ?? (diamInput?.value !== '' ? Number(diamInput.value) : null);
  refreshDriveChipsForDiameter(effDiameter);

  if (updateDrive && effDiameter && driveInput) {
    const suggested = suggestDriveForDiameter(effDiameter, {
      headType,
      currentDrive: driveInput.value,
      usage: usageSelect?.value || '',
      category,
      isMetric: parsed.isMetric
    });
    if (suggested) driveInput.value = suggested;
  }

  syncAutoItemName();
}

function pickDefaultThreadGroup(category, usage = '') {
  if (category === 'matica' || category === 'podlozka') return 'metricke';
  if (category === 'hmozdinka') return usage === 'sadrokarton' ? 'sadrokarton' : 'murivo';
  if (usage === 'metricke') return 'metricke_dlzky';
  if (usage === 'drevo' || usage === 'exterier') return 'drevo';
  if (usage === 'plech') return 'plech';
  if (usage === 'sadrokarton') return 'sadrokarton';
  if (usage === 'murivo') return 'murivo';
  return 'metricke_dlzky';
}

function prepareItemModalForm(item = null) {
  cancelActiveAiRequest();
  document.getElementById('item-form').reset();
  document.getElementById('modal-item-title').textContent = item ? 'Upraviť položku' : 'Pridať položku';
  document.getElementById('field-id').value = item?.id || '';
  const cat = item?.category || 'skrutka';
  const inferredUsage = item?.usage || (item ? getItemUsages(item)[0] || '' : '');
  document.getElementById('field-category').value = cat;
  document.getElementById('field-usage').value = inferredUsage;
  document.getElementById('field-name').value = item?.name || '';
  document.getElementById('field-thread').value = item?.threadSize || '';
  document.getElementById('field-diameter').value = item?.diameterMm ?? '';
  document.getElementById('field-length').value = item?.lengthMm ?? '';
  document.getElementById('field-head').value = item?.headType || '';
  document.getElementById('field-drive').value = item?.driveType || '';
  document.getElementById('field-material').value = item?.material || '';
  document.getElementById('field-finish').value = item?.finish || '';
  document.getElementById('field-manufacturer').value = normalizeManufacturer(item?.manufacturer);
  syncManufacturerPreview();
  document.getElementById('field-qty').value = item?.qty ?? 0;
  document.getElementById('field-min-qty').value = item?.minQty ?? 10;
  document.getElementById('field-notes').value = item?.notes || '';
  document.getElementById('ai-hint-input').value = '';
  populateBoxSelect(item?.boxId || '');

  state.activeThreadGroup = pickDefaultThreadGroup(cat, inferredUsage);
  renderThreadPresetSelector();
  refreshDriveChipsForDiameter(item?.diameterMm ?? null);
  refreshHeadChipsForCategory(cat);

  if (!item) {
    setNameAutoMode(true);
    syncAutoItemName(true);
  } else {
    const autoName = buildAutoItemName(readItemFormSnapshot());
    setNameAutoMode(!item.name || item.name.trim() === autoName);
  }

  templatePhotoReqId += 1;
  state.currentPhoto = item?.photo || '';
  state.currentPhotoFromTemplate = false;
  state.currentAiImage = item?.photo
    ? {
        base64: item.photo.includes(',') ? item.photo.split(',')[1] : item.photo,
        mimeType: item.photo.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/webp'
      }
    : null;
  updatePhotoPreview(state.currentPhoto, '');
  setAiBadge('', '');
  clearAiCatalogMatch();
  clearAiManufacturerHint();
  document.getElementById('btn-delete-item').classList.toggle('hidden', !item);
  document.getElementById('btn-duplicate-item').classList.toggle('hidden', !item);
  renderTemplatePresets(cat);
  syncQuickChipActive('length-quick-chips', 'field-length');
  syncQuickChipActive('material-quick-chips', 'field-material');
  syncQuickChipActive('finish-quick-chips', 'field-finish');
  syncQuickChipActive('qty-quick-chips', 'field-qty');
  syncQuickChipActive('thread-quick-chips', 'field-thread');
  dismissMobileKeyboard();
  openModal('modal-item');
}

async function openItemModal(item = null, triggerCamera = false) {
  // Trigger camera synchronously within the user gesture when already signed in (prevents mobile Chrome/Safari gesture block)
  if (state.user) {
    prepareItemModalForm(item);
    if (triggerCamera && !item) {
      document.getElementById('field-photo-camera').click();
    }
    return;
  }

  const user = await requireSignedIn();
  if (!user) return;
  prepareItemModalForm(item);
  if (triggerCamera && !item) {
    document.getElementById('field-photo-camera').click();
  }
}

function updatePhotoPreview(dataUrl, note) {
  const wrap = document.getElementById('photo-preview-wrap');
  const clearBtn = document.getElementById('btn-clear-photo');
  const retryBtn = document.getElementById('btn-retry-ai');
  if (dataUrl) {
    document.getElementById('photo-preview-img').src = dataUrl;
    document.getElementById('ai-result-note').textContent = note || 'Fotografia priložená k položke.';
    wrap.classList.remove('hidden');
    clearBtn.classList.remove('hidden');
    retryBtn.classList.remove('hidden');
  } else {
    wrap.classList.add('hidden');
    clearBtn.classList.add('hidden');
    retryBtn.classList.add('hidden');
  }
}

function buildWebImageQuery() {
  const name = document.getElementById('field-name')?.value.trim() || '';
  const mfg = normalizeManufacturer(document.getElementById('field-manufacturer')?.value);
  const thread = document.getElementById('field-thread')?.value.trim() || '';
  const parts = [];
  if (mfg && mfg !== DEFAULT_MANUFACTURER && !stripDiacritics(name).includes(stripDiacritics(mfg))) {
    parts.push(mfg);
  }
  if (name) {
    parts.push(name);
  }
  if (thread && !stripDiacritics(name).includes(stripDiacritics(thread))) {
    parts.push(thread);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function closeWebImagePicker() {
  const picker = document.getElementById('web-image-picker');
  const results = document.getElementById('web-image-results');
  const status = document.getElementById('web-image-status');
  if (picker) picker.classList.add('hidden');
  if (results) results.innerHTML = '';
  if (status) status.textContent = '';
}

function updateWebImageGoogleLink(query) {
  const link = document.getElementById('web-image-google-link');
  if (!link) return;
  link.href = query
    ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`
    : 'https://www.google.com/search?tbm=isch';
}

function compressImageDataUrl(dataUrl, maxSide = 720, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        reject(new Error('Neplatný obrázok.'));
        return;
      }
      const scale = Math.min(1, maxSide / Math.max(w, h));
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);
      const webp = canvas.toDataURL('image/webp', quality);
      if (webp.startsWith('data:image/webp')) {
        resolve({ dataUrl: webp, mimeType: 'image/webp' });
      } else {
        resolve({ dataUrl: canvas.toDataURL('image/jpeg', quality), mimeType: 'image/jpeg' });
      }
    };
    img.onerror = () => reject(new Error('Obrázok sa nepodarilo načítať.'));
    img.src = dataUrl;
  });
}

async function selectWebImage(candidate, cardEl) {
  const statusEl = document.getElementById('web-image-status');
  const user = await requireSignedIn();
  if (!user) return;
  if (cardEl) cardEl.classList.add('loading');
  if (statusEl) statusEl.textContent = 'Sťahujem obrázok…';

  const idToken = await user.getIdToken();
  const urlsToTry = [candidate.imageUrl];
  if (candidate.thumbUrl && candidate.thumbUrl !== candidate.imageUrl) {
    urlsToTry.push(candidate.thumbUrl);
  }

  let fetched = null;
  let lastErr = '';
  for (const url of urlsToTry) {
    try {
      const resp = await fetch('/api/fetch-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ url })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.dataUrl) {
        fetched = data;
        break;
      }
      lastErr = data?.error || `HTTP ${resp.status}`;
    } catch {
      lastErr = 'Chyba pripojenia pri sťahovaní.';
    }
  }

  if (cardEl) cardEl.classList.remove('loading');
  if (!fetched) {
    if (statusEl) statusEl.textContent = lastErr || 'Obrázok sa nepodarilo použiť — skús iný.';
    showToast(lastErr || 'Obrázok sa nepodarilo stiahnuť, vyber iný.', true);
    return;
  }

  try {
    const compressed = await compressImageDataUrl(fetched.dataUrl, 720, 0.78);
    templatePhotoReqId += 1;
    state.currentPhoto = compressed.dataUrl;
    state.currentPhotoFromTemplate = false;
    state.currentAiImage = {
      base64: compressed.dataUrl.split(',')[1] || '',
      mimeType: compressed.mimeType
    };
    updatePhotoPreview(compressed.dataUrl, `Obrázok z webu: ${candidate.title || 'nájdený produkt'}`);
    closeWebImagePicker();
    showToast('Obrázok z webu bol priložený k položke.');
  } catch {
    if (statusEl) statusEl.textContent = 'Obrázok sa nepodarilo spracovať — skús iný.';
    showToast('Obrázok sa nepodarilo spracovať.', true);
  }
}

async function runWebImageSearch() {
  const queryInput = document.getElementById('web-image-query');
  const statusEl = document.getElementById('web-image-status');
  const resultsEl = document.getElementById('web-image-results');
  const searchBtn = document.getElementById('btn-run-web-image-search');
  if (!queryInput || !statusEl || !resultsEl) return;

  const query = queryInput.value.trim();
  updateWebImageGoogleLink(query);
  if (query.length < 2) {
    statusEl.textContent = 'Zadaj názov položky (min. 2 znaky).';
    resultsEl.innerHTML = '';
    return;
  }

  const user = await requireSignedIn();
  if (!user) return;

  if (searchBtn) searchBtn.disabled = true;
  statusEl.textContent = `Hľadám „${query}“…`;
  resultsEl.innerHTML = '';

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch(`/api/image-search?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      statusEl.textContent = data?.error || 'Vyhľadávanie obrázkov zlyhalo.';
      return;
    }
    const items = Array.isArray(data?.results) ? data.results : [];
    if (items.length === 0) {
      statusEl.textContent = 'Nenašli sa žiadne obrázky. Skús upraviť názov alebo Google Obrázky ↗';
      return;
    }
    statusEl.textContent = `Nájdené (${items.length}) — klikni na obrázok pre použitie:`;
    resultsEl.innerHTML = items
      .map(
        (item, idx) => `
          <button type="button" class="web-img-card" data-web-img-idx="${idx}" title="${escapeHtml(item.title || query)}">
            <img src="${escapeHtml(item.thumbUrl || item.imageUrl)}" alt="${escapeHtml(item.title || query)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
            <span class="web-img-card-title">${escapeHtml(item.title || query)}</span>
          </button>
        `
      )
      .join('');
    resultsEl.querySelectorAll('[data-web-img-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.webImgIdx);
      const img = btn.querySelector('img');
      if (img) {
        img.addEventListener('error', () => {
          btn.style.display = 'none';
        });
      }
      btn.addEventListener('click', () => {
        const candidate = items[idx];
        if (candidate) void selectWebImage(candidate, btn);
      });
    });
  } catch {
    statusEl.textContent = 'Chyba pripojenia pri vyhľadávaní.';
  } finally {
    if (searchBtn) searchBtn.disabled = false;
  }
}

async function openWebImagePicker() {
  const picker = document.getElementById('web-image-picker');
  const queryInput = document.getElementById('web-image-query');
  if (!picker || !queryInput) return;

  const autoQuery = buildWebImageQuery();
  queryInput.value = autoQuery;
  updateWebImageGoogleLink(autoQuery);
  picker.classList.remove('hidden');
  dismissMobileKeyboard();
  picker.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (autoQuery.length >= 2) {
    await runWebImageSearch();
  } else {
    const statusEl = document.getElementById('web-image-status');
    if (statusEl) statusEl.textContent = 'Najprv vyplň názov položky alebo ho zadaj vyššie.';
  }
}

async function assignTemplatePhoto(tpl) {
  if (!tpl) return;
  if (state.currentPhoto && !state.currentPhotoFromTemplate) return;
  if (!state.user) return;

  const query = String(tpl.photoQuery || `${tpl.manufacturer || ''} ${tpl.name || tpl.label || ''}`).replace(/\s+/g, ' ').trim();
  if (query.length < 2) return;

  const reqId = ++templatePhotoReqId;
  const cached = templatePhotoCache.get(query);
  if (cached) {
    state.currentPhoto = cached.dataUrl;
    state.currentPhotoFromTemplate = true;
    state.currentAiImage = {
      base64: cached.dataUrl.split(',')[1] || '',
      mimeType: cached.mimeType
    };
    updatePhotoPreview(cached.dataUrl, `Foto zo šablóny „${tpl.label}“ (klikni Nájsť obrázok na webe pre výber iného).`);
    return;
  }

  try {
    setAiBadge('Hľadám foto šablóny…', 'busy');
    const idToken = await state.user.getIdToken();
    const resp = await fetch(`/api/image-search?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (reqId !== templatePhotoReqId) return;
    const data = await resp.json().catch(() => ({}));
    const candidates = Array.isArray(data?.results) ? data.results.slice(0, 3) : [];
    if (!resp.ok || candidates.length === 0) {
      setAiBadge('', '');
      return;
    }

    for (const candidate of candidates) {
      if (reqId !== templatePhotoReqId) return;
      const urlsToTry = [candidate.imageUrl];
      if (candidate.thumbUrl && candidate.thumbUrl !== candidate.imageUrl) {
        urlsToTry.push(candidate.thumbUrl);
      }
      for (const url of urlsToTry) {
        if (reqId !== templatePhotoReqId) return;
        try {
          const imgResp = await fetch('/api/fetch-image', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({ url })
          });
          if (!imgResp.ok) continue;
          const imgData = await imgResp.json().catch(() => ({}));
          if (!imgData?.dataUrl) continue;
          const compressed = await compressImageDataUrl(imgData.dataUrl, 720, 0.78);
          if (reqId !== templatePhotoReqId) return;
          templatePhotoCache.set(query, compressed);
          state.currentPhoto = compressed.dataUrl;
          state.currentPhotoFromTemplate = true;
          state.currentAiImage = {
            base64: compressed.dataUrl.split(',')[1] || '',
            mimeType: compressed.mimeType
          };
          setAiBadge('Foto zo šablóny', 'ok');
          updatePhotoPreview(
            compressed.dataUrl,
            `Foto zo šablóny „${tpl.label}“ (klikni Nájsť obrázok na webe pre výber iného).`
          );
          return;
        } catch {
          // try next candidate
        }
      }
    }
    if (reqId === templatePhotoReqId) setAiBadge('', '');
  } catch {
    if (reqId === templatePhotoReqId) setAiBadge('', '');
  }
}

function suggestBestBoxId(aiData, matchedItem = null) {
  if (matchedItem?.boxId && getBoxById(matchedItem.boxId)) {
    return matchedItem.boxId;
  }
  if (aiData.suggestedBoxCode) {
    const codeNorm = aiData.suggestedBoxCode.trim().toLowerCase();
    const byCode = state.boxes.find((b) => (b.code || '').trim().toLowerCase() === codeNorm);
    if (byCode) return byCode.id;
  }
  const threadNorm = normalizeKey(aiData.threadSize);
  const catLabel = getCategoryLabel(aiData.category).toLowerCase();
  let bestBox = null;
  let bestScore = 0;
  for (const b of state.boxes) {
    let score = 0;
    const hay = `${b.code || ''} ${b.name || ''} ${b.zone || ''}`.toLowerCase();
    const hayNorm = normalizeKey(hay);
    if (threadNorm && hayNorm.includes(threadNorm)) score += 5;
    if (aiData.diameterMm && hay.includes(`m${aiData.diameterMm}`)) score += 4;
    if (catLabel && hay.includes(catLabel.slice(0, 5))) score += 2;
    if (score > bestScore) {
      bestScore = score;
      bestBox = b;
    }
  }
  return bestScore >= 2 && bestBox ? bestBox.id : '';
}

function renderAiCatalogMatch(matched, estimatedCount = 1) {
  const wrap = document.getElementById('ai-catalog-match');
  if (!wrap) return;
  if (!matched || document.getElementById('field-id').value) {
    clearAiCatalogMatch();
    return;
  }
  const box = getBoxById(matched.boxId);
  const boxLabel = box ? `Box ${box.code}` : matched.boxCode ? `Box ${matched.boxCode}` : 'Bez boxu';
  const addQty = Math.max(1, Number(estimatedCount) || 1);

  wrap.innerHTML = `
    <div class="ai-match-title">Už máš v sklade: ${escapeHtml(matched.name)} (${escapeHtml(formatSpec(matched))})</div>
    <div class="subtitle">${escapeHtml(boxLabel)} · aktuálne <strong>${matched.qty ?? 0} ks</strong></div>
    <div class="ai-match-actions">
      <button type="button" id="btn-ai-add-existing-qty" class="btn btn-primary btn-sm">+ Pripočítať ${addQty} ks (spolu ${(matched.qty ?? 0) + addQty} ks)</button>
      <button type="button" id="btn-ai-load-existing" class="btn btn-secondary btn-sm">Upraviť existujúcu</button>
    </div>
  `;
  wrap.classList.remove('hidden');

  wrap.querySelector('#btn-ai-add-existing-qty')?.addEventListener('click', async () => {
    if (!state.activeStorageId || !state.user) return;
    try {
      const nextQty = Math.min(100000, Math.max(0, (Number(matched.qty) || 0) + addQty));
      const updatePayload = {
        qty: nextQty,
        updatedByEmail: state.user.email || '',
        updatedAt: Date.now()
      };
      if (!matched.photo && state.currentPhoto) {
        updatePayload.photo = state.currentPhoto;
      }
      await updateDoc(doc(db, 'storages', state.activeStorageId, 'items', matched.id), updatePayload);
      closeModal('modal-item');
      showToast(`Pripočítané +${addQty} ks do ${boxLabel} (spolu ${nextQty} ks).`);
    } catch {
      showToast('Nepodarilo sa navýšiť počet kusov.', true);
    }
  });

  wrap.querySelector('#btn-ai-load-existing')?.addEventListener('click', () => {
    const snappedPhoto = state.currentPhoto;
    const snappedAi = state.currentAiImage;
    prepareItemModalForm(matched);
    if (!matched.photo && snappedPhoto) {
      state.currentPhoto = snappedPhoto;
      state.currentAiImage = snappedAi;
      updatePhotoPreview(snappedPhoto, 'Priložená nová fotografia k existujúcej položke.');
    }
    showToast('Načítaná existujúca položka zo skladu.');
  });
}

async function runAiIdentify() {
  if (!state.currentAiImage?.base64) return;
  cancelActiveAiRequest();
  clearAiCatalogMatch();

  const controller = new AbortController();
  aiAbortController = controller;
  const startedAt = Date.now();
  setAiBadge('Rozpoznávam… 0,0 s', 'busy');
  updatePhotoPreview(state.currentPhoto, 'AI analyzuje závit, hlavu, drážku a porovnáva so skladom…');

  aiElapsedTimer = setInterval(() => {
    const sec = ((Date.now() - startedAt) / 1000).toFixed(1).replace('.', ',');
    setAiBadge(`Rozpoznávam… ${sec} s`, 'busy');
  }, 200);

  const hint = document.getElementById('ai-hint-input')?.value.trim() || '';
  const boxesPayload = state.boxes.slice(0, 60).map((b) => ({ code: b.code, name: b.name }));

  try {
    const idToken = await auth.currentUser?.getIdToken();
    const res = await fetch('/api/identify', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
      },
      body: JSON.stringify({
        imageBase64: state.currentAiImage.base64,
        mimeType: state.currentAiImage.mimeType,
        hint,
        boxes: boxesPayload
      })
    });
    const data = await res.json();
    if (controller.signal.aborted) return;

    if (!res.ok) {
      setAiBadge('Fotka uložená (bez AI)', 'low');
      updatePhotoPreview(state.currentPhoto, data.error || 'AI rozpoznávanie nie je dostupné.');
      return;
    }

    if (data.category) {
      document.getElementById('field-category').value = data.category;
      renderTemplatePresets(data.category);
    }
    if (data.usage !== undefined) {
      document.getElementById('field-usage').value = data.usage || '';
    }
    if (data.threadSize) document.getElementById('field-thread').value = data.threadSize;
    if (data.diameterMm) document.getElementById('field-diameter').value = data.diameterMm;
    if (data.lengthMm) document.getElementById('field-length').value = data.lengthMm;
    if (data.headType) document.getElementById('field-head').value = data.headType;
    if (data.driveType) document.getElementById('field-drive').value = data.driveType;
    if (data.material) document.getElementById('field-material').value = data.material;
    if (data.finish) document.getElementById('field-finish').value = data.finish;
    if (data.estimatedCount && Number(document.getElementById('field-qty').value) === 0) {
      document.getElementById('field-qty').value = data.estimatedCount;
    }

    state.activeThreadGroup = pickDefaultThreadGroup(
      document.getElementById('field-category').value,
      document.getElementById('field-usage').value
    );
    renderThreadPresetSelector();
    syncFromThreadInput({ updateDrive: !data.driveType });
    if (data.name) {
      document.getElementById('field-name').value = data.name;
      setNameAutoMode(true);
    } else {
      syncAutoItemName(true);
    }

    const matched = findBestCatalogMatch(data);
    const boxSelect = document.getElementById('field-box');
    if (boxSelect && !boxSelect.value) {
      const suggestedBoxId = suggestBestBoxId(data, matched);
      if (suggestedBoxId) boxSelect.value = suggestedBoxId;
    }
    renderAiCatalogMatch(matched, data.estimatedCount);

    const secText = (((data.elapsedMs || (Date.now() - startedAt)) / 1000).toFixed(1)).replace('.', ',');
    const confLevel = data.confidence === 'high' ? 'high' : data.confidence === 'low' ? 'low' : 'medium';
    const confLabel =
      confLevel === 'high'
        ? `Vysoká istota · ${secText} s`
        : confLevel === 'low'
          ? `Nízka istota (over rozmer) · ${secText} s`
          : `Stredná istota · ${secText} s`;

    setAiBadge(confLabel, confLevel);
    updatePhotoPreview(
      state.currentPhoto,
      data.notes || 'Polia boli automaticky predvyplnené. Skontroluj údaje pred uložením.'
    );
    showToast('Položka bola rozpoznaná z fotografie.');
  } catch (err) {
    if (err?.name === 'AbortError' || controller.signal.aborted) return;
    setAiBadge('Fotka uložená (offline)', 'low');
    updatePhotoPreview(state.currentPhoto, 'Rozpoznávanie zlyhalo (skontroluj pripojenie alebo skús Rozpoznať znova).');
  } finally {
    if (aiElapsedTimer) {
      clearInterval(aiElapsedTimer);
      aiElapsedTimer = null;
    }
    if (aiAbortController === controller) {
      aiAbortController = null;
    }
  }
}

async function handlePhotoAndIdentify(file) {
  if (!file) return;
  cancelActiveAiRequest();
  setAiBadge('Spracovávam fotku…', 'busy');

  try {
    const { ai, thumb } = await preparePhotoForAi(file, { aiMaxSide: 1440, includeThumb: true });
    templatePhotoReqId += 1;
    state.currentPhoto = thumb.dataUrl;
    state.currentPhotoFromTemplate = false;
    state.currentAiImage = ai;
    updatePhotoPreview(thumb.dataUrl, 'Odosielam ostrý náhľad na AI rozpoznávanie…');
  } catch (err) {
    setAiBadge('', '');
    showToast(err.message || 'Chyba pri spracovaní fotky.', true);
    return;
  }

  await runAiIdentify();
}

function openPhotoViewer(dataUrl, title = 'Náhľad fotky') {
  if (!dataUrl) return;
  const img = document.getElementById('photo-viewer-img');
  const titleEl = document.getElementById('photo-viewer-title');
  if (img) img.src = dataUrl;
  if (titleEl) titleEl.textContent = title || 'Náhľad fotky';
  openModal('modal-photo-viewer');
}

async function handlePhotoOnly(file) {
  if (!file) return;
  cancelActiveAiRequest();
  setAiBadge('Spracovávam fotku…', 'busy');
  clearAiCatalogMatch();

  try {
    const { ai, thumb } = await preparePhotoForAi(file, { aiMaxSide: 1440, includeThumb: true });
    templatePhotoReqId += 1;
    state.currentPhoto = thumb.dataUrl;
    state.currentPhotoFromTemplate = false;
    state.currentAiImage = ai;
    setAiBadge('Fotka priložená', 'ok');
    updatePhotoPreview(thumb.dataUrl, 'Fotografia priložená bez AI rozpoznania (môžeš kliknúť Rozpoznať znova).');
  } catch (err) {
    setAiBadge('', '');
    showToast(err.message || 'Chyba pri spracovaní fotky.', true);
  }
}

function resetBoxForm() {
  const form = document.getElementById('box-form');
  const editId = document.getElementById('box-edit-id');
  const submitBtn = document.getElementById('btn-box-submit');
  const cancelBtn = document.getElementById('btn-cancel-box-edit');
  const colorInput = document.getElementById('box-color');
  const lastColor = colorInput?.value || '#1d4ed8';
  if (form) form.reset();
  if (editId) editId.value = '';
  if (colorInput) colorInput.value = lastColor;
  if (submitBtn) submitBtn.textContent = 'Pridať nový box';
  if (cancelBtn) cancelBtn.classList.add('hidden');
}

function startEditBox(box) {
  if (!box) return;
  document.getElementById('box-edit-id').value = box.id;
  document.getElementById('box-code').value = box.code || '';
  document.getElementById('box-name').value = box.name || '';
  document.getElementById('box-zone').value = box.zone || '';
  document.getElementById('box-color').value = box.color || '#1d4ed8';
  document.getElementById('btn-box-submit').textContent = 'Uložiť zmeny';
  document.getElementById('btn-cancel-box-edit').classList.remove('hidden');
  document.getElementById('box-code').focus();
  document.getElementById('box-form').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function openBoxesModal() {
  if (!(await requireSignedIn())) return;
  resetBoxForm();
  renderBoxesList();
  openModal('modal-boxes');
}

function renderBoxesList() {
  const el = document.getElementById('boxes-list');
  if (state.boxes.length === 0) {
    el.innerHTML = '<p class="helper-text">Zatiaľ nemáš žiadny označený box.</p>';
    return;
  }
  el.innerHTML = state.boxes
    .map((b) => {
      const count = state.items.filter((i) => i.boxId === b.id).length;
      return `
        <div class="list-row">
          <div style="display:flex;align-items:center;gap:8px;min-width:0">
            <span class="box-badge mono" style="background:${escapeHtml(b.color || '#1d4ed8')}">${escapeHtml(b.code)}</span>
            <div style="min-width:0">
              <strong>${escapeHtml(b.name)}</strong>
              <div class="subtitle">${escapeHtml(b.zone || 'Bez zóny')} · ${count} pol.</div>
            </div>
          </div>
          <div class="box-row-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-box="${escapeHtml(b.id)}">Upraviť</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-box="${escapeHtml(b.id)}">Zmazať</button>
          </div>
        </div>
      `;
    })
    .join('');

  el.querySelectorAll('[data-edit-box]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = getBoxById(btn.dataset.editBox);
      if (box) startEditBox(box);
    });
  });

  el.querySelectorAll('[data-delete-box]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Zmazať tento box? Položky zostanú v sklade bez boxu.')) return;
      try {
        await deleteDoc(doc(db, 'storages', state.activeStorageId, 'boxes', btn.dataset.deleteBox));
        if (document.getElementById('box-edit-id').value === btn.dataset.deleteBox) {
          resetBoxForm();
        }
        showToast('Box zmazaný.');
      } catch {
        showToast('Nepodarilo sa zmazať box.', true);
      }
    });
  });
}

async function openShareModal() {
  const user = await requireSignedIn();
  if (!user || !state.activeStorageId) return;
  const storage = getActiveStorage();
  const isOwner = storage?.ownerId === user.uid;
  const emails = Array.isArray(storage?.sharedEmails) ? storage.sharedEmails : [];
  const body = document.getElementById('share-body');

  body.innerHTML = `
    <p class="helper-text">Sklad: <strong>${escapeHtml(storage?.name || '')}</strong></p>
    ${isOwner ? `
      <form id="share-add-form" class="inline-action">
        <input id="share-email-input" type="email" required placeholder="napr. meno@gmail.com" class="input" />
        <button type="submit" class="btn btn-primary">Pridať</button>
      </form>
    ` : '<p class="helper-text">Prístup spravuje vlastník skladu.</p>'}
    <div class="list-stack">
      <div class="list-row"><span>${escapeHtml(storage?.ownerEmail || 'Vlastník')}</span><span class="subtitle">Vlastník</span></div>
      ${emails.map((e) => `<div class="list-row"><span>${escapeHtml(e)}</span>${isOwner ? `<button type="button" class="btn btn-danger btn-sm" data-rm-email="${escapeHtml(e)}">Odstrániť</button>` : '<span class="subtitle">Prístup</span>'}</div>`).join('')}
    </div>
  `;

  const form = document.getElementById('share-add-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('share-email-input').value.trim().toLowerCase();
      if (!email) return;
      const next = Array.from(new Set([...emails, email])).slice(0, 20);
      await updateDoc(doc(db, 'storages', state.activeStorageId), { sharedEmails: next, updatedAt: Date.now() });
      showToast(`Zdieľané s ${email}.`);
      openShareModal();
    });
  }
  body.querySelectorAll('[data-rm-email]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = emails.filter((e) => e !== btn.dataset.rmEmail);
      await updateDoc(doc(db, 'storages', state.activeStorageId), { sharedEmails: next, updatedAt: Date.now() });
      openShareModal();
    });
  });

  openModal('modal-share');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const payload = {
    schemaVersion: 1,
    appVersion: APP_VERSION,
    storage: getActiveStorage()?.name || 'BoxySklad',
    exportedAt: new Date().toISOString(),
    boxes: state.boxes,
    items: state.items
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    `boxy-sklad-${new Date().toISOString().slice(0, 10)}.json`
  );
  showToast('Záloha JSON bola stiahnutá.');
}

async function importJson(file) {
  const user = await requireSignedIn();
  if (!user || !state.activeStorageId) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    showToast('Súbor nie je platný JSON.', true);
    return;
  }
  if (!Array.isArray(parsed?.items)) {
    showToast('Neplatný formát zálohy (chýba items).', true);
    return;
  }

  const now = Date.now();
  const sid = state.activeStorageId;
  const ops = [];

  if (Array.isArray(parsed.boxes)) {
    for (const b of parsed.boxes) {
      if (!b?.code || !b?.name) continue;
      const boxId = b.id ? String(b.id) : null;
      const existing = boxId ? state.boxes.find((x) => x.id === boxId) : null;
      const ref = boxId ? doc(db, 'storages', sid, 'boxes', boxId) : doc(collection(db, 'storages', sid, 'boxes'));
      const { id: _i, ...rest } = b;
      ops.push({
        ref,
        data: {
          ...rest,
          createdByUid: existing ? existing.createdByUid : user.uid,
          createdAt: existing ? existing.createdAt : now
        }
      });
    }
  }
  for (const item of parsed.items) {
    if (!item?.name) continue;
    const itemId = item.id ? String(item.id) : null;
    const existing = itemId ? state.items.find((x) => x.id === itemId) : null;
    const ref = itemId ? doc(db, 'storages', sid, 'items', itemId) : doc(collection(db, 'storages', sid, 'items'));
    const { id: _i, ...rest } = item;
    ops.push({
      ref,
      data: {
        ...rest,
        createdByUid: existing ? existing.createdByUid : user.uid,
        updatedByEmail: (user.email || '').toLowerCase(),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
      }
    });
  }

  try {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => batch.set(op.ref, op.data, { merge: true }));
      await batch.commit();
    }
    closeModal('modal-export');
    showToast(`Obnovené: ${parsed.boxes?.length || 0} boxov, ${parsed.items.length} položiek.`);
  } catch (err) {
    showToast('Obnova zo zálohy zlyhala.', true);
  }
}

function exportCsv() {
  const headers = ['Box', 'Zóna', 'Druh', 'Názov', 'Závit', 'Priemer (mm)', 'Dĺžka (mm)', 'Hlava', 'Drážka', 'Norma', 'Materiál', 'Povrch', 'Výrobca', 'Ks', 'Min. ks', 'Poznámka'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = state.items.map((i) => {
    const box = getBoxById(i.boxId);
    return [
      box?.code || i.boxCode || '',
      box?.zone || '',
      getCategoryLabel(i.category),
      i.name,
      i.threadSize || '',
      i.diameterMm ?? '',
      i.lengthMm ?? '',
      i.headType || '',
      i.driveType || '',
      i.standard || '',
      i.material || '',
      i.finish || '',
      normalizeManufacturer(i.manufacturer),
      i.qty ?? 0,
      i.minQty ?? 0,
      i.notes || ''
    ].map(esc).join(';');
  });
  const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `boxy-sklad-${new Date().toISOString().slice(0, 10)}.csv`);
  showToast('Tabuľka CSV bola exportovaná.');
}

function downloadCsvTemplate() {
  const csv = buildTemplateCsv(';');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'boxy-sklad-sablona.csv');
  showToast('Šablóna .csv (Excel / Numbers) bola stiahnutá.');
}

function resetCsvImportModal() {
  state.csvImportPlan = null;
  const textarea = document.getElementById('csv-paste-input');
  const badge = document.getElementById('csv-delimiter-badge');
  const preview = document.getElementById('csv-preview-section');
  const clearBtn = document.getElementById('btn-csv-clear');
  const progress = document.getElementById('csv-import-progress');
  const errBtn = document.getElementById('btn-csv-export-errors');
  if (textarea) textarea.value = '';
  if (badge) badge.textContent = '';
  if (preview) preview.classList.add('hidden');
  if (clearBtn) clearBtn.classList.add('hidden');
  if (progress) {
    progress.textContent = '';
    progress.classList.add('hidden');
  }
  if (errBtn) errBtn.classList.add('hidden');
}

async function openCsvImportModal() {
  if (!(await requireSignedIn())) return;
  closeModal('modal-export');
  resetCsvImportModal();
  openModal('modal-csv-import');
}

function analyzeCsvInput(rawText) {
  const text = (rawText ?? document.getElementById('csv-paste-input').value).trim();
  if (!text) {
    showToast('Nahraj .csv súbor alebo vlož riadky z Excelu / Numbers.', true);
    return;
  }
  const plan = parseAndValidateImport(text, state.boxes, state.items);
  if (plan.errors.length > 0) {
    showToast(plan.errors[0], true);
    return;
  }
  state.csvImportPlan = plan;
  document.getElementById('csv-delimiter-badge').textContent = `Detegovaný formát: ${plan.delimiterLabel} · ${plan.rows.length} riadkov`;
  document.getElementById('btn-csv-clear').classList.remove('hidden');
  document.getElementById('csv-preview-section').classList.remove('hidden');
  renderCsvImportPreview();
}

function renderCsvImportPreview() {
  const plan = state.csvImportPlan;
  if (!plan) return;
  const rows = plan.rows;
  const errRows = rows.filter((r) => r.status === 'error');
  const dupRows = rows.filter((r) => r.isDuplicate && r.status !== 'error');
  const toCreate = rows.filter((r) => r.status !== 'error' && (!r.isDuplicate || r.dupAction === 'create'));
  const toMerge = rows.filter((r) => r.status !== 'error' && r.isDuplicate && r.dupAction === 'merge' && r.dupMatchId);
  const toSkip = rows.filter((r) => r.status !== 'error' && r.isDuplicate && r.dupAction === 'skip');
  const totalQty = [...toCreate, ...toMerge].reduce((s, r) => s + (Number(r.data.qty) || 0), 0);

  document.getElementById('csv-summary-bar').innerHTML = [
    `<span class="imp-badge imp-badge-ok">Nových: ${toCreate.length}</span>`,
    toMerge.length > 0 ? `<span class="imp-badge imp-badge-new-box">Pripočítať ks: ${toMerge.length}</span>` : '',
    dupRows.length > 0 ? `<span class="imp-badge imp-badge-dup">Duplicít na kontrolu: ${dupRows.length}</span>` : '',
    toSkip.length > 0 ? `<span class="subtitle">Preskočiť: ${toSkip.length}</span>` : '',
    plan.missingBoxes.length > 0 ? `<span class="imp-badge imp-badge-new-box">Nových boxov: ${plan.missingBoxes.length}</span>` : '',
    errRows.length > 0 ? `<span class="imp-badge imp-badge-err">Chýb: ${errRows.length}</span>` : '',
    `<span class="subtitle dim-num" style="margin-left:auto">Spolu na zápis: <strong>${totalQty} ks</strong></span>`
  ].filter(Boolean).join('');

  document.getElementById('csv-dup-bulk-bar').classList.toggle('hidden', dupRows.length === 0);
  document.getElementById('btn-csv-export-errors').classList.toggle('hidden', errRows.length === 0);

  const execBtn = document.getElementById('btn-csv-execute');
  const totalOps = toCreate.length + toMerge.length;
  execBtn.disabled = totalOps === 0;
  execBtn.textContent = totalOps > 0 ? `Importovať (${totalOps} pol. · ${totalQty} ks)` : 'Žiadne položky na import';

  const body = document.getElementById('csv-preview-body');
  const visibleRows = rows.slice(0, 250);
  body.innerHTML = visibleRows.map((r) => {
    const rowCls = r.status === 'error'
      ? 'imp-error'
      : r.isDuplicate
        ? 'imp-duplicate'
        : r.isNewBox
          ? 'imp-new-box'
          : 'imp-ok';

    let badgeHtml = '<span class="imp-badge imp-badge-ok">OK</span>';
    if (r.status === 'error') {
      badgeHtml = '<span class="imp-badge imp-badge-err">Chyba</span>';
    } else if (r.isDuplicate) {
      badgeHtml = r.dupSource === 'catalog'
        ? `<span class="imp-badge imp-badge-dup" title="Zhoda s položkou v sklade">Duplicita (sklad)</span>`
        : `<span class="imp-badge imp-badge-dup" title="Duplicitný riadok v súbore (r. ${r.dupMatchLine})">Duplicita (r. ${r.dupMatchLine})</span>`;
    } else if (r.isNewBox) {
      badgeHtml = '<span class="imp-badge imp-badge-new-box">Nový box</span>';
    }

    let actionHtml = '—';
    if (r.status === 'error') {
      actionHtml = `<span style="color:#991b1b">${escapeHtml(r.reasons.join('; '))}</span>`;
    } else if (r.isDuplicate) {
      const canMerge = Boolean(r.dupMatchId);
      const matchHint = r.dupMatchQty != null ? ` (v sklade: ${r.dupMatchQty} ks)` : '';
      actionHtml = `
        <select class="dup-action-select" data-dup-row="${escapeHtml(r.id)}" aria-label="Akcia pre duplicitu na riadku ${r.lineNo}">
          <option value="skip" ${r.dupAction === 'skip' ? 'selected' : ''}>Preskočiť</option>
          ${canMerge ? `<option value="merge" ${r.dupAction === 'merge' ? 'selected' : ''}>Pripočítať +${r.data.qty} ks${matchHint}</option>` : ''}
          <option value="create" ${r.dupAction === 'create' ? 'selected' : ''}>Vytvoriť ako novú</option>
        </select>
      `;
    } else if (r.isNewBox) {
      actionHtml = `<span class="subtitle">Box „${escapeHtml(r.data.boxCode)}“</span>`;
    }

    return `
      <tr class="${rowCls}">
        <td class="dim-num">${r.lineNo}</td>
        <td>${badgeHtml}</td>
        <td class="mono">${escapeHtml(r.data.boxCode || '—')}</td>
        <td>
          <strong>${escapeHtml(r.data.name || '—')}</strong>
          <div class="subtitle">${escapeHtml(r.categoryLabel)}${r.data.material ? ` · ${escapeHtml(r.data.material)}` : ''}</div>
        </td>
        <td class="mono">${escapeHtml(r.data.threadSize || (r.data.diameterMm ? `Ø${r.data.diameterMm}` : '—'))}</td>
        <td class="dim-num"><strong>${r.data.qty} ks</strong></td>
        <td>${actionHtml}</td>
      </tr>
    `;
  }).join('') + (rows.length > visibleRows.length
    ? `<tr><td colspan="7" class="subtitle" style="text-align:center">Zobrazených prvých ${visibleRows.length} z ${rows.length} riadkov (importujú sa všetky).</td></tr>`
    : '');

  body.querySelectorAll('[data-dup-row]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const target = plan.rows.find((r) => r.id === sel.dataset.dupRow);
      if (target) {
        target.dupAction = sel.value;
        renderCsvImportPreview();
      }
    });
  });
}

function exportCsvErrors() {
  const plan = state.csvImportPlan;
  if (!plan) return;
  const errRows = plan.rows.filter((r) => r.status === 'error');
  if (errRows.length === 0) return;
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Riadok', 'Box', 'Druh', 'Názov', 'Závit', 'Ks', 'Dôvod chyby'];
  const lines = errRows.map((r) => [
    r.lineNo, r.data.boxCode, r.categoryLabel, r.data.name, r.data.threadSize, r.data.qty, r.reasons.join('; ')
  ].map(esc).join(';'));
  const csv = '\uFEFF' + [headers.map(esc).join(';'), ...lines].join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `boxy-sklad-chyby-importu.csv`);
}

async function executeCsvImport() {
  const plan = state.csvImportPlan;
  const user = await requireSignedIn();
  if (!plan || !user || !state.activeStorageId) return;

  const autoCreateBoxes = document.getElementById('csv-auto-create-boxes').checked;
  const progressEl = document.getElementById('csv-import-progress');
  const execBtn = document.getElementById('btn-csv-execute');
  execBtn.disabled = true;
  progressEl.classList.remove('hidden');

  const toCreate = plan.rows.filter((r) => r.status !== 'error' && (!r.isDuplicate || r.dupAction === 'create'));
  const toMerge = plan.rows.filter((r) => r.status !== 'error' && r.isDuplicate && r.dupAction === 'merge' && r.dupMatchId);
  const now = Date.now();
  const boxIdByCode = new Map(state.boxes.map((b) => [String(b.code || '').trim().toUpperCase(), b.id]));
  const palette = ['#1d4ed8', '#0f766e', '#b45309', '#6d28d9', '#be123c', '#334155', '#047857'];

  try {
    // 1. Create missing boxes if enabled
    let createdBoxes = 0;
    if (autoCreateBoxes && plan.missingBoxes.length > 0) {
      progressEl.textContent = `Vytváram ${plan.missingBoxes.length} nových boxov…`;
      for (let i = 0; i < plan.missingBoxes.length; i += 400) {
        const batch = writeBatch(db);
        const slice = plan.missingBoxes.slice(i, i + 400);
        slice.forEach((b, idx) => {
          const ref = doc(collection(db, 'storages', state.activeStorageId, 'boxes'));
          batch.set(ref, {
            code: b.code,
            name: b.name,
            zone: b.zone || '',
            color: palette[(state.boxes.length + i + idx) % palette.length],
            notes: '',
            createdByUid: user.uid,
            createdAt: now
          });
          boxIdByCode.set(b.code, ref.id);
          createdBoxes += 1;
        });
        await batch.commit();
      }
    }

    // 2. Build item write operations (new + merged quantities)
    const ops = [];
    const mergeQtyTotals = new Map();
    for (const r of toMerge) {
      mergeQtyTotals.set(r.dupMatchId, (mergeQtyTotals.get(r.dupMatchId) || 0) + (Number(r.data.qty) || 0));
    }
    for (const [itemId, addQty] of mergeQtyTotals.entries()) {
      const existing = state.items.find((i) => i.id === itemId);
      if (!existing) continue;
      const nextQty = Math.min(100000, Math.max(0, (Number(existing.qty) || 0) + addQty));
      ops.push({
        type: 'update',
        ref: doc(db, 'storages', state.activeStorageId, 'items', itemId),
        data: { qty: nextQty, updatedByEmail: user.email || '', updatedAt: now }
      });
    }

    for (const r of toCreate) {
      const d = r.data;
      const resolvedBoxId = d.boxId || (d.boxCode ? boxIdByCode.get(d.boxCode) || '' : '');
      const ref = doc(collection(db, 'storages', state.activeStorageId, 'items'));
      ops.push({
        type: 'set',
        ref,
        data: {
          category: d.category,
          usage: d.usage || '',
          name: d.name,
          threadSize: d.threadSize || '',
          diameterMm: d.diameterMm ?? null,
          lengthMm: d.lengthMm ?? null,
          headType: d.headType || '',
          driveType: d.driveType || '',
          standard: d.standard || '',
          material: d.material || '',
          finish: d.finish || '',
          boxId: resolvedBoxId,
          boxCode: d.boxCode || '',
          qty: Math.min(100000, Math.max(0, Number(d.qty) || 0)),
          minQty: Math.min(100000, Math.max(0, Number(d.minQty) || 0)),
          notes: d.notes || '',
          photo: '',
          createdByUid: user.uid,
          updatedByEmail: user.email || '',
          createdAt: now,
          updatedAt: now
        }
      });
    }

    // 3. Commit in batches of 400 (Firestore limit is 500)
    let done = 0;
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      const slice = ops.slice(i, i + 400);
      slice.forEach((op) => {
        if (op.type === 'update') batch.update(op.ref, op.data);
        else batch.set(op.ref, op.data);
      });
      await batch.commit();
      done += slice.length;
      progressEl.textContent = `Uložené ${done} / ${ops.length} operácií…`;
    }

    closeModal('modal-csv-import');
    showToast(
      `Import dokončený: ${toCreate.length} nových, ${mergeQtyTotals.size} aktualizovaných${createdBoxes > 0 ? `, ${createdBoxes} boxov` : ''}.`
    );
  } catch (err) {
    progressEl.textContent = 'Import zlyhal. Skontroluj pripojenie a skús znova.';
    showToast('Hromadný import zlyhal.', true);
    execBtn.disabled = false;
  }
}

function printTable() {
  const items = getFilteredItems();
  if (items.length === 0) {
    showToast('Nie sú žiadne položky na tlač.', true);
    return;
  }
  const sheet = document.getElementById('print-sheet');
  const totalPcs = items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const dt = new Date().toLocaleString('sk-SK', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  sheet.innerHTML = `
    <div class="print-table-header">
      <h2>${escapeHtml(getActiveStorage()?.name || 'BoxySklad')}</h2>
      <div class="print-table-meta">Vytlačené: ${escapeHtml(dt)} · ${items.length} položiek · ${totalPcs} ks</div>
    </div>
    <table class="print-sheet-table">
      <thead><tr><th>Box</th><th>Názov</th><th>Rozmer / norma</th><th>Hlava / drážka</th><th>Materiál</th><th class="num">Ks</th><th>Poznámka</th></tr></thead>
      <tbody>
        ${items.map((i) => {
          const box = getBoxById(i.boxId);
          const boxLabel = [box?.code || i.boxCode || '—', box?.zone].filter(Boolean).join(' · ');
          const catLabel = getCategoryLabel(i.category);
          const mfgLabel = normalizeManufacturer(i.manufacturer);
          return `<tr>
            <td class="mono"><strong>${escapeHtml(boxLabel)}</strong></td>
            <td><strong>${escapeHtml(i.name)}</strong>${catLabel ? ` <span class="sub">· ${escapeHtml(catLabel)} · ${escapeHtml(mfgLabel)}</span>` : ''}</td>
            <td class="mono">${escapeHtml(formatSpec(i))}</td>
            <td class="nowrap">${escapeHtml([i.headType, i.driveType].filter(Boolean).join(' · '))}</td>
            <td class="nowrap">${escapeHtml([i.material, i.finish].filter(Boolean).join(' / '))}</td>
            <td class="mono num"><strong>${i.qty} ks</strong></td>
            <td>${escapeHtml(i.notes || '')}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('afterprint', cleanup);
    document.body.classList.remove('printing-table');
    sheet.innerHTML = '';
  };
  window.addEventListener('afterprint', cleanup);
  document.body.classList.add('printing-table');
  window.print();
}

function renderThreadPresetSelector() {
  const tabsEl = document.getElementById('thread-group-tabs');
  const chipsEl = document.getElementById('thread-quick-chips');
  if (!tabsEl || !chipsEl) return;

  const activeGroup =
    THREAD_PRESET_GROUPS.find((g) => g.id === state.activeThreadGroup) || THREAD_PRESET_GROUPS[0];

  tabsEl.innerHTML = THREAD_PRESET_GROUPS.map(
    (g) => `<button type="button" class="preset-chip ${g.id === activeGroup.id ? 'active' : ''}" data-thread-grp="${escapeHtml(g.id)}">${escapeHtml(g.label)}</button>`
  ).join('');

  tabsEl.querySelectorAll('[data-thread-grp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeThreadGroup = btn.dataset.threadGrp;
      renderThreadPresetSelector();
    });
  });

  const mergedThreads = getMergedList(`threads_${activeGroup.id}`, state.catalogDocs).values;
  fillQuickChips('thread-quick-chips', 'field-thread', mergedThreads, (v) => String(v), () => {
    syncFromThreadInput({ updateDrive: true });
  });
}

function renderTemplatePresets(category) {
  const container = document.getElementById('template-presets');
  if (!container) return;
  const templates = mergeCatalogTemplates(category, state.catalogDocs);
  container.innerHTML = templates
    .map((t, idx) => {
      const thumbHtml = t.photo
        ? `<img src="${escapeHtml(t.photo)}" alt="" class="tpl-chip-thumb" loading="lazy" />`
        : '';
      return `<button type="button" class="preset-chip preset-chip-accent${t.photo ? ' tpl-chip-with-photo' : ''}" data-tpl-idx="${idx}">${thumbHtml}<span>${escapeHtml(t.label)}</span></button>`;
    })
    .join('');

  container.querySelectorAll('[data-tpl-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = templates[Number(btn.dataset.tplIdx)];
      if (!tpl) return;
      if (tpl.usage !== undefined) document.getElementById('field-usage').value = tpl.usage;
      if (tpl.headType !== undefined) document.getElementById('field-head').value = tpl.headType;
      if (tpl.driveType !== undefined) document.getElementById('field-drive').value = tpl.driveType;
      if (tpl.material !== undefined) document.getElementById('field-material').value = tpl.material;
      if (tpl.finish !== undefined) document.getElementById('field-finish').value = tpl.finish;
      if (tpl.manufacturer !== undefined) {
        document.getElementById('field-manufacturer').value = tpl.manufacturer;
        syncManufacturerPreview({ showHint: true });
      }
      if (tpl.plugCode) {
        const threadEl = document.getElementById('field-thread');
        if (threadEl) {
          const stripped = threadEl.value.trim().replace(/^(?:DuoPower|SXR|SX|UX|GKM|GK|FUR|GB|HM|S|N|L|K|R)\s+/i, '');
          threadEl.value = stripped ? `${tpl.plugCode} ${stripped}` : `${tpl.plugCode} `;
        }
      }
      if (tpl.notes !== undefined) {
        const notesEl = document.getElementById('field-notes');
        const currentNote = notesEl?.value.trim() || '';
        const isTemplateNote = templates.some((t) => t.notes && t.notes === currentNote);
        if (notesEl && (!currentNote || isTemplateNote)) {
          notesEl.value = tpl.notes;
        }
      }
      if (tpl.threadGroup) {
        state.activeThreadGroup = tpl.threadGroup;
        renderThreadPresetSelector();
      }
      setNameAutoMode(true);
      const diam = document.getElementById('field-diameter')?.value;
      if (diam !== '' && Number(diam) > 0) {
        syncFromThreadInput({ updateDrive: true });
      } else {
        syncAutoItemName(true);
      }
      syncQuickChipActive('head-quick-chips', 'field-head');
      syncQuickChipActive('drive-quick-chips', 'field-drive');
      syncQuickChipActive('material-quick-chips', 'field-material');
      syncQuickChipActive('finish-quick-chips', 'field-finish');
      dismissMobileKeyboard();
      showToast(`Šablóna „${tpl.label}“ aplikovaná.`);
      if ((!state.currentPhoto || state.currentPhotoFromTemplate) && tpl.photo) {
        templatePhotoReqId += 1;
        state.currentPhoto = tpl.photo;
        state.currentPhotoFromTemplate = true;
        state.currentAiImage = {
          base64: tpl.photo.includes(',') ? tpl.photo.split(',')[1] : tpl.photo,
          mimeType: tpl.photo.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/webp'
        };
        setAiBadge('Foto zo šablóny', 'ok');
        updatePhotoPreview(tpl.photo, `Uložené foto zo šablóny „${tpl.label}“.`);
      }
    });
  });
}

function dismissMobileKeyboard() {
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
    active.blur();
  }
}

function syncQuickChipActive(containerId, targetInputId) {
  const container = document.getElementById(containerId);
  const input = document.getElementById(targetInputId);
  if (!container || !input) return;
  const curNorm = stripDiacritics(input.value.trim());
  container.querySelectorAll('[data-chip-val]').forEach((btn) => {
    const valNorm = stripDiacritics(String(btn.dataset.chipVal ?? '').trim());
    btn.classList.toggle('active', curNorm !== '' && valNorm === curNorm);
  });
}

function fillQuickChips(containerId, targetInputId, values, formatLabel = (v) => String(v), onSelect = null) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = values
    .map(
      (v) => `<button type="button" class="preset-chip" data-chip-val="${escapeHtml(v)}">${escapeHtml(formatLabel(v))}</button>`
    )
    .join('');
  container.querySelectorAll('[data-chip-val]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(targetInputId);
      if (input) {
        input.value = btn.dataset.chipVal;
        if (typeof onSelect === 'function') onSelect(btn.dataset.chipVal);
        syncQuickChipActive(containerId, targetInputId);
      }
      dismissMobileKeyboard();
    });
  });
  syncQuickChipActive(containerId, targetInputId);
}

function refreshHeadChipsForCategory(category) {
  const isPlug = category === 'hmozdinka';
  const labelEl = document.querySelector('label[for="field-head"]');
  const inputEl = document.getElementById('field-head');
  if (labelEl) {
    labelEl.textContent = isPlug ? 'Typ goliera / hlava hmoždinky' : 'Typ hlavy / tvar';
  }
  if (inputEl) {
    inputEl.placeholder = isPlug ? 'napr. S golierom, Bez goliera' : 'napr. Zápustná';
  }
  const options = isPlug
    ? getMergedList('plugHeads', state.catalogDocs).values
    : getMergedList('heads', state.catalogDocs).values.slice(0, 7);
  fillQuickChips('head-quick-chips', 'field-head', options, (v) => String(v), () => {
    syncFromThreadInput({ updateDrive: true });
  });
}

function syncCatalogToAddForm() {
  const docs = state.catalogDocs || [];
  const materials = getMergedList('materials', docs).values;
  const finishes = getMergedList('finishes', docs).values;
  const heads = getMergedList('heads', docs).values;
  const plugHeads = getMergedList('plugHeads', docs).values;
  const drives = getMergedList('drives', docs).values;
  const manufacturers = getMergedList('manufacturers', docs).values;
  const lengths = getMergedList('lengths', docs).values;
  const qtys = getMergedList('qtys', docs).values;
  const allThreads = Array.from(
    new Set(THREAD_PRESET_GROUPS.flatMap((g) => getMergedList(`threads_${g.id}`, docs).values))
  );

  const setList = (id, arr) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = arr.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  };
  setList('thread-list', allThreads);
  setList('head-list', [...heads, ...plugHeads]);
  setList('drive-list', drives);
  setList('material-list', materials);
  setList('finish-list', finishes);
  setList('manufacturer-list', manufacturers);

  const cat = document.getElementById('field-category')?.value || 'skrutka';
  renderTemplatePresets(cat);
  renderThreadPresetSelector();
  refreshHeadChipsForCategory(cat);
  fillQuickChips('length-quick-chips', 'field-length', lengths, (v) => String(v), (lenVal) => {
    const threadInput = document.getElementById('field-thread');
    if (threadInput && threadInput.value.trim()) {
      const cur = threadInput.value.trim();
      if (cur.endsWith('×') || cur.endsWith('x')) {
        threadInput.value = `${cur.slice(0, -1)}×${lenVal}`;
      } else if (/^M?\d+(?:[.,]\d+)?$/i.test(cur)) {
        threadInput.value = `${cur}×${lenVal}`;
      }
    }
    syncAutoItemName();
  });
  fillQuickChips('material-quick-chips', 'field-material', materials, (v) => String(v), () => syncAutoItemName());
  fillQuickChips(
    'finish-quick-chips',
    'field-finish',
    finishes,
    (v) => v.replace(' (sadrokartón)', ''),
    () => syncAutoItemName()
  );
  fillQuickChips('qty-quick-chips', 'field-qty', qtys);

  const mfgContainer = document.getElementById('manufacturer-quick-chips');
  const mfgInput = document.getElementById('field-manufacturer');
  if (mfgContainer && mfgInput) {
    mfgContainer.innerHTML = manufacturers.map((name) => {
      const brand = getManufacturerBrand(name);
      const titleAttr = brand.hint ? ` title="${escapeHtml(`${brand.label}: ${brand.hint}`)}"` : '';
      return `<button type="button" class="mfg-chip" data-mfg-chip="${escapeHtml(name)}" style="--mfg-bg:${brand.bg}"${titleAttr}>${renderManufacturerSvg(name, 14)}<span>${escapeHtml(name)}</span></button>`;
    }).join('');
    mfgContainer.querySelectorAll('[data-mfg-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mfgInput.value = btn.dataset.mfgChip;
        syncManufacturerPreview({ showHint: true });
        dismissMobileKeyboard();
      });
    });
    syncManufacturerPreview();
  }
}

async function saveCatalogList(sectionKey, values) {
  if (!state.activeStorageId || !state.user) return;
  const clean = Array.from(new Set(values.map((v) => String(v).trim()).filter(Boolean))).slice(0, 120);
  const docId = `list_${sectionKey}`;
  const ref = doc(db, 'storages', state.activeStorageId, 'catalog', docId);
  const existing = state.catalogDocs.find((d) => d.id === docId);
  await setDoc(ref, {
    type: 'list',
    section: sectionKey,
    values: clean,
    createdByUid: existing?.createdByUid || state.user.uid,
    updatedAt: Date.now()
  });
}

async function resetCatalogList(sectionKey) {
  if (!state.activeStorageId || !state.user) return;
  const docId = `list_${sectionKey}`;
  await deleteDoc(doc(db, 'storages', state.activeStorageId, 'catalog', docId));
  showToast('Sekcia bola obnovená na predvolené hodnoty.');
}

async function saveCatalogTemplateDoc(tplData, docId = null) {
  if (!state.activeStorageId || !state.user) return;
  const targetId = docId || `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const existing = state.catalogDocs.find((d) => d.id === targetId);
  const payload = {
    type: 'template',
    category: tplData.category || 'skrutka',
    label: String(tplData.label || '').trim().slice(0, 80),
    name: String(tplData.name || '').trim().slice(0, 120),
    photoQuery: String(tplData.photoQuery || '').trim().slice(0, 120),
    usage: String(tplData.usage || ''),
    plugCode: String(tplData.plugCode || '').trim().slice(0, 20),
    manufacturer: String(tplData.manufacturer || '').trim().slice(0, 60),
    headType: String(tplData.headType || '').trim().slice(0, 60),
    driveType: String(tplData.driveType || '').trim().slice(0, 40),
    material: String(tplData.material || '').trim().slice(0, 60),
    finish: String(tplData.finish || '').trim().slice(0, 60),
    threadGroup: String(tplData.threadGroup || '').trim().slice(0, 40),
    notes: String(tplData.notes || '').trim().slice(0, 500),
    photo: typeof tplData.photo === 'string' ? tplData.photo : '',
    deleted: Boolean(tplData.deleted),
    sortOrder: Number.isFinite(Number(tplData.sortOrder)) ? Number(tplData.sortOrder) : 50,
    createdByUid: existing?.createdByUid || state.user.uid,
    updatedAt: Date.now()
  };
  await setDoc(doc(db, 'storages', state.activeStorageId, 'catalog', targetId), payload);
}

function updateTplModalPhotoPreview(dataUrl) {
  const wrap = document.getElementById('tpl-photo-preview-wrap');
  const img = document.getElementById('tpl-photo-preview-img');
  const clearBtn = document.getElementById('btn-tpl-clear-photo');
  const hidden = document.getElementById('tpl-field-photo');
  if (hidden) hidden.value = dataUrl || '';
  if (dataUrl) {
    if (img) img.src = dataUrl;
    if (wrap) wrap.classList.remove('hidden');
    if (clearBtn) clearBtn.classList.remove('hidden');
  } else {
    if (img) img.src = '';
    if (wrap) wrap.classList.add('hidden');
    if (clearBtn) clearBtn.classList.add('hidden');
  }
}

function openCatalogTemplateModal(tpl = null, defaultCategory = 'skrutka') {
  const catSel = document.getElementById('tpl-field-category');
  const usageSel = document.getElementById('tpl-field-usage');
  const grpSel = document.getElementById('tpl-field-thread-group');
  if (catSel) {
    catSel.innerHTML = ITEM_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
  }
  if (usageSel) {
    usageSel.innerHTML = [
      `<option value="">— Nešpecifikované —</option>`,
      ...USAGE_OPTIONS.map((u) => `<option value="${u.id}">${escapeHtml(u.label)}</option>`)
    ].join('');
  }
  if (grpSel) {
    grpSel.innerHTML = [
      `<option value="">— Predvolená —</option>`,
      ...THREAD_PRESET_GROUPS.map((g) => `<option value="${g.id}">${escapeHtml(g.label)}</option>`)
    ].join('');
  }

  document.getElementById('modal-tpl-title').textContent = tpl ? 'Upraviť šablónu' : 'Nová šablóna';
  document.getElementById('tpl-field-id').value = tpl?.id || '';
  document.getElementById('tpl-field-is-builtin').value = tpl?.isBuiltin ? '1' : '';
  document.getElementById('tpl-field-category').value = tpl?.category || defaultCategory;
  document.getElementById('tpl-field-usage').value = tpl?.usage || '';
  document.getElementById('tpl-field-label').value = tpl?.label || '';
  document.getElementById('tpl-field-name').value = tpl?.name || '';
  document.getElementById('tpl-field-head').value = tpl?.headType || '';
  document.getElementById('tpl-field-drive').value = tpl?.driveType || '';
  document.getElementById('tpl-field-plug-code').value = tpl?.plugCode || '';
  document.getElementById('tpl-field-material').value = tpl?.material || '';
  document.getElementById('tpl-field-finish').value = tpl?.finish || '';
  document.getElementById('tpl-field-manufacturer').value = tpl?.manufacturer || '';
  document.getElementById('tpl-field-thread-group').value = tpl?.threadGroup || '';
  document.getElementById('tpl-field-photo-query').value = tpl?.photoQuery || '';
  document.getElementById('tpl-field-notes').value = tpl?.notes || '';
  updateTplModalPhotoPreview(tpl?.photo || '');
  const badge = document.getElementById('tpl-photo-status');
  if (badge) badge.classList.add('hidden');
  document.getElementById('btn-tpl-duplicate')?.classList.toggle('hidden', !tpl);
  dismissMobileKeyboard();
  openModal('modal-catalog-template');
}

async function handleCatalogPhotoFile(file) {
  if (!file || !catalogPhotoTarget) return;
  try {
    const { thumb } = await preparePhotoForAi(file, { aiMaxSide: 1024, includeThumb: true });
    const compressed = await compressImageDataUrl(thumb.dataUrl, 640, 0.78);
    if (catalogPhotoTarget.mode === 'modal') {
      updateTplModalPhotoPreview(compressed.dataUrl);
      const badge = document.getElementById('tpl-photo-status');
      if (badge) {
        badge.textContent = 'Nová fotka pripravená (klikni Uložiť)';
        badge.className = 'ai-badge ok';
      }
      showToast('Fotka šablóny nahradená — klikni Uložiť šablónu.');
    } else if (catalogPhotoTarget.mode === 'card' && catalogPhotoTarget.tpl) {
      const tpl = catalogPhotoTarget.tpl;
      await saveCatalogTemplateDoc({ ...tpl, photo: compressed.dataUrl }, tpl.id);
      showToast(`Fotka pre šablónu „${tpl.label}“ bola uložená.`);
    }
  } catch (err) {
    showToast(err?.message || 'Nepodarilo sa spracovať fotografiu.', true);
  } finally {
    catalogPhotoTarget = null;
  }
}

let catWebCtx = null;

function setCatWebStatus(msg, variant = 'info') {
  const el = document.getElementById('cat-web-status');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = `ai-mfg-hint ${variant === 'ok' ? 'ai-mfg-hint-ok' : variant === 'warn' ? 'ai-mfg-hint-guess' : 'ai-mfg-hint-info'}`;
  el.textContent = msg;
}

async function applyCatalogWebCandidate(candidate, cardEl = null) {
  if (!catWebCtx || !candidate) return;
  const user = await requireSignedIn();
  if (!user) return;
  if (cardEl) cardEl.classList.add('loading');
  setCatWebStatus('Sťahujem a optimalizujem vybraný obrázok…', 'info');

  const idToken = await user.getIdToken();
  const urlsToTry = [candidate.imageUrl];
  if (candidate.thumbUrl && candidate.thumbUrl !== candidate.imageUrl) {
    urlsToTry.push(candidate.thumbUrl);
  }

  let fetched = null;
  for (const url of urlsToTry) {
    try {
      const resp = await fetch('/api/fetch-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ url })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.dataUrl) {
        fetched = data;
        break;
      }
    } catch {
      // try fallback url
    }
  }
  if (cardEl) cardEl.classList.remove('loading');
  if (!fetched) {
    setCatWebStatus('Tento obrázok sa nepodarilo stiahnuť (blokovaný zdroj). Vyber iný.', 'warn');
    showToast('Obrázok sa nepodarilo stiahnuť, vyber iný.', true);
    return;
  }

  try {
    const compressed = await compressImageDataUrl(fetched.dataUrl, 640, 0.78);
    const saveQuery = Boolean(document.getElementById('cat-web-save-query')?.checked);
    const nextQuery = saveQuery && catWebCtx.recommendedQuery ? catWebCtx.recommendedQuery : catWebCtx.tpl.photoQuery;

    if (catWebCtx.applyToModal) {
      updateTplModalPhotoPreview(compressed.dataUrl);
      if (saveQuery && nextQuery) {
        const qInput = document.getElementById('tpl-field-photo-query');
        if (qInput) qInput.value = nextQuery;
      }
      closeModal('modal-catalog-web-photo');
      showToast('Obrázok vybraný z webu — klikni Uložiť šablónu.');
    } else {
      await saveCatalogTemplateDoc(
        { ...catWebCtx.tpl, photo: compressed.dataUrl, photoQuery: nextQuery || '' },
        catWebCtx.tpl.id
      );
      closeModal('modal-catalog-web-photo');
      showToast(`Obrázok priradený k šablóne „${catWebCtx.tpl.label}“.`);
    }
  } catch {
    setCatWebStatus('Obrázok sa nepodarilo spracovať — skús iný.', 'warn');
    showToast('Obrázok sa nepodarilo spracovať.', true);
  }
}

async function runCatalogAiImageSearch({ skipAiQuery = false } = {}) {
  if (!catWebCtx) return;
  const user = await requireSignedIn();
  if (!user) return;

  const queryInput = document.getElementById('cat-web-query');
  const resultsEl = document.getElementById('cat-web-results');
  const applyBestBtn = document.getElementById('btn-cat-web-apply-best');
  const searchBtn = document.getElementById('btn-cat-web-search');
  if (!resultsEl) return;

  const manualQuery = queryInput?.value.trim() || '';
  if (searchBtn) searchBtn.disabled = true;
  if (applyBestBtn) applyBestBtn.classList.add('hidden');
  resultsEl.innerHTML = '';
  setCatWebStatus(
    skipAiQuery
      ? `Hľadám „${manualQuery}“ a nechávam AI vybrať najlepší obrázok…`
      : 'AI optimalizuje hľadaný výraz, sťahuje náhľady a vyhodnocuje zhodu…',
    'info'
  );

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/catalog-image-find', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        ...catWebCtx.tpl,
        photoQuery: manualQuery || catWebCtx.tpl.photoQuery || '',
        skipAiQuery
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setCatWebStatus(data?.error || 'Vyhľadávanie obrázkov zlyhalo.', 'warn');
      return;
    }

    const items = Array.isArray(data?.results) ? data.results : [];
    const recQuery = String(data?.recommendedQuery || data?.query || manualQuery).trim();
    catWebCtx.recommendedQuery = recQuery;
    catWebCtx.results = items;
    if (queryInput && recQuery && !skipAiQuery) queryInput.value = recQuery;

    if (items.length === 0) {
      setCatWebStatus('Nenašli sa žiadne obrázky. Uprav hľadaný výraz vyššie a skús znova.', 'warn');
      return;
    }

    const bestIdx = typeof data?.recommendedIndex === 'number' ? data.recommendedIndex : -1;
    const best = bestIdx >= 0 ? items[bestIdx] : null;
    if (best) {
      const scoreTxt = best.aiScore != null ? ` (${best.aiScore} %)` : '';
      setCatWebStatus(
        `AI odporúča 1. obrázok${scoreTxt}${best.aiReason ? `: ${best.aiReason}` : ''}. Model: ${data.modelUsed || 'Gemini'}.`,
        'ok'
      );
      if (applyBestBtn) {
        applyBestBtn.classList.remove('hidden');
        applyBestBtn.onclick = () => void applyCatalogWebCandidate(best);
      }
    } else if (data?.aiUsed) {
      setCatWebStatus('AI nenašlo jednoznačnú zhodu — vyber obrázok ručne alebo uprav výraz.', 'warn');
    } else {
      setCatWebStatus(`Nájdených ${items.length} obrázkov (bez AI vyhodnotenia) — klikni na najvhodnejší.`, 'info');
    }

    resultsEl.innerHTML = items
      .map((item, idx) => {
        const rec = Boolean(item.aiRecommended);
        const badgeHtml = rec ? `<span class="cat-web-badge">★ AI odporúča</span>` : '';
        const scoreHtml = item.aiScore != null ? `<div class="cat-web-score">Zhoda: ${item.aiScore} %</div>` : '';
        const reasonText = item.aiReason || item.title || '';
        return `
          <button type="button" class="cat-web-card${rec ? ' recommended' : ''}" data-cat-web-idx="${idx}" title="${escapeHtml(item.title || '')}">
            ${badgeHtml}
            <img src="${escapeHtml(item.thumbUrl || item.imageUrl)}" alt="${escapeHtml(item.title || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
            ${scoreHtml}
            <div class="cat-web-reason">${escapeHtml(reasonText)}</div>
          </button>
        `;
      })
      .join('');

    resultsEl.querySelectorAll('[data-cat-web-idx]').forEach((card) => {
      const idx = Number(card.dataset.catWebIdx);
      const img = card.querySelector('img');
      if (img) {
        img.addEventListener('error', () => {
          card.style.display = 'none';
        });
      }
      card.addEventListener('click', () => {
        void applyCatalogWebCandidate(items[idx], card);
      });
    });
  } catch {
    setCatWebStatus('Chyba pripojenia pri AI vyhľadávaní.', 'warn');
  } finally {
    if (searchBtn) searchBtn.disabled = false;
  }
}

async function fetchWebPhotoForTemplate(tpl, { applyToModal = false } = {}) {
  const user = await requireSignedIn();
  if (!user) return;
  catWebCtx = {
    tpl: { ...tpl },
    applyToModal,
    recommendedQuery: '',
    results: []
  };
  const titleEl = document.getElementById('modal-cat-web-title');
  if (titleEl) titleEl.textContent = `AI výber obrázka — ${tpl.label || tpl.name || 'Šablóna'}`;
  const queryInput = document.getElementById('cat-web-query');
  if (queryInput) {
    queryInput.value = String(
      tpl.photoQuery || [tpl.manufacturer !== 'No name' ? tpl.manufacturer : '', tpl.name || tpl.label || ''].filter(Boolean).join(' ')
    ).trim();
  }
  dismissMobileKeyboard();
  openModal('modal-catalog-web-photo');
  await runCatalogAiImageSearch({ skipAiQuery: false });
}

async function syncCatalogPhotosToItems(btnEl = null) {
  const user = await requireSignedIn();
  if (!user || !state.activeStorageId) return;

  const allTemplates = ITEM_CATEGORIES.flatMap((c) => mergeCatalogTemplates(c.id, state.catalogDocs));
  const withPhotos = allTemplates.filter((t) => t.photo);
  if (withPhotos.length === 0) {
    showToast('Najprv priraď fotku aspoň jednej šablóne v Katalógu.', true);
    return;
  }

  const photoless = state.items.filter((i) => !i.photo);
  if (photoless.length === 0) {
    showToast('Všetky zaregistrované položky už majú priradenú fotku.');
    return;
  }

  const matches = [];
  for (const item of photoless) {
    const matchedTpl = findMatchingTemplateForItem(item, withPhotos);
    if (matchedTpl?.photo) {
      matches.push({ itemId: item.id, photo: matchedTpl.photo });
    }
  }

  if (matches.length === 0) {
    showToast(`Nenašla sa zhoda medzi šablónami s fotkou a ${photoless.length} položkami bez fotky.`, true);
    return;
  }

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Synchronizujem…';
  }

  try {
    const now = Date.now();
    const updatedByEmail = (user.email || '').toLowerCase();
    const BATCH_SIZE = 400;
    for (let i = 0; i < matches.length; i += BATCH_SIZE) {
      const batch = writeBatch(db);
      const chunk = matches.slice(i, i + BATCH_SIZE);
      for (const m of chunk) {
        batch.update(doc(db, 'storages', state.activeStorageId, 'items', m.itemId), {
          photo: m.photo,
          updatedByEmail,
          updatedAt: now
        });
      }
      await batch.commit();
    }
    const skipped = photoless.length - matches.length;
    showToast(
      `Synchronizácia hotová: priradené foto k ${matches.length} ${matches.length === 1 ? 'položke' : 'položkám'}${skipped > 0 ? ` (${skipped} bez zhody)` : ''}.`
    );
  } catch (err) {
    showToast(err?.message || 'Synchronizácia fotiek zlyhala.', true);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Synchronizovať fotky do položiek';
    }
  }
}

let catSuggestItems = [];

function setCatSuggestStatus(text, tone = 'info') {
  const el = document.getElementById('cat-suggest-status');
  if (!el) return;
  if (!text) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = text;
  el.className = `ai-mfg-hint ai-mfg-hint-${tone}`;
}

function updateCatSuggestButtons() {
  const toggleBtn = document.getElementById('btn-cat-suggest-toggle-all');
  const saveBtn = document.getElementById('btn-cat-suggest-save');
  const selectedCount = catSuggestItems.filter((c) => c.selected).length;
  const allSelected = catSuggestItems.length > 0 && selectedCount === catSuggestItems.length;
  if (toggleBtn) toggleBtn.textContent = allSelected ? 'Zrušiť výber' : 'Vybrať všetky';
  if (saveBtn) {
    saveBtn.disabled = selectedCount === 0;
    saveBtn.textContent = selectedCount > 0 ? `Uložiť vybrané (${selectedCount})` : 'Uložiť vybrané';
  }
}

function renderCatalogSuggestList() {
  const listEl = document.getElementById('cat-suggest-list');
  const summaryEl = document.getElementById('cat-suggest-summary');
  if (!listEl) return;

  if (summaryEl) {
    summaryEl.textContent =
      catSuggestItems.length > 0
        ? `Nájdených ${catSuggestItems.length} ${catSuggestItems.length === 1 ? 'návrh' : catSuggestItems.length < 5 ? 'návrhy' : 'návrhov'} bez zhody v katalógu`
        : 'Všetky typy položiek zo skladu už majú v katalógu svoju šablónu.';
  }

  if (catSuggestItems.length === 0) {
    listEl.innerHTML = '<p class="helper-text">Žiadne chýbajúce šablóny — katalóg je aktuálny.</p>';
    updateCatSuggestButtons();
    return;
  }

  listEl.innerHTML = catSuggestItems
    .map((c, idx) => {
      const catLabel = getCategoryLabel(c.category);
      const countTxt = `${c.count} ${c.count === 1 ? 'položka' : c.count < 5 ? 'položky' : 'položiek'}`;
      const specs = [c.manufacturer, c.plugCode, c.headType, c.driveType, c.material, c.finish]
        .filter(Boolean)
        .join(' · ');
      const samples = (c.sampleNames || []).join(', ');
      return `
        <div class="cat-suggest-card${c.selected ? '' : ' skipped'}" data-suggest-idx="${idx}">
          <div class="cat-suggest-head">
            <label>
              <input type="checkbox" data-suggest-check="${idx}" ${c.selected ? 'checked' : ''} />
              <span>${escapeHtml(catLabel)}</span>
            </label>
            <span class="cat-suggest-badge count">${escapeHtml(countTxt)}</span>
            ${c.aiRefined ? '<span class="cat-suggest-badge ai">AI upravené</span>' : ''}
          </div>
          <div class="cat-suggest-grid">
            <label class="cat-suggest-field">
              <span>Názov tlačidla (katalóg)</span>
              <input type="text" class="input" maxlength="80" data-suggest-label="${idx}" value="${escapeHtml(c.label)}" />
            </label>
            <label class="cat-suggest-field">
              <span>Celý názov položky</span>
              <input type="text" class="input" maxlength="120" data-suggest-name="${idx}" value="${escapeHtml(c.name)}" />
            </label>
            <label class="cat-suggest-field">
              <span>Výraz pre hľadanie fotky</span>
              <input type="text" class="input" maxlength="120" data-suggest-query="${idx}" value="${escapeHtml(c.photoQuery)}" />
            </label>
          </div>
          <div class="cat-suggest-meta">
            ${specs ? `<div><strong>Parametre:</strong> ${escapeHtml(specs)}</div>` : ''}
            ${samples ? `<div><strong>Ukážky:</strong> ${escapeHtml(samples)}</div>` : ''}
          </div>
          ${c.aiReason ? `<div class="cat-suggest-reason">AI: ${escapeHtml(c.aiReason)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-suggest-check]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const idx = Number(cb.dataset.suggestCheck);
      if (!catSuggestItems[idx]) return;
      catSuggestItems[idx].selected = cb.checked;
      cb.closest('.cat-suggest-card')?.classList.toggle('skipped', !cb.checked);
      updateCatSuggestButtons();
    });
  });
  listEl.querySelectorAll('[data-suggest-label]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.suggestLabel);
      if (catSuggestItems[idx]) catSuggestItems[idx].label = inp.value;
    });
  });
  listEl.querySelectorAll('[data-suggest-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.suggestName);
      if (catSuggestItems[idx]) catSuggestItems[idx].name = inp.value;
    });
  });
  listEl.querySelectorAll('[data-suggest-query]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.suggestQuery);
      if (catSuggestItems[idx]) catSuggestItems[idx].photoQuery = inp.value;
    });
  });

  updateCatSuggestButtons();
}

function openCatalogSuggestModal() {
  if (!state.items || state.items.length === 0) {
    showToast('V sklade zatiaľ nie sú žiadne položky na analýzu.', true);
    return;
  }
  const allTemplates = ITEM_CATEGORIES.flatMap((c) => mergeCatalogTemplates(c.id, state.catalogDocs));
  catSuggestItems = detectMissingCatalogTemplates(state.items, allTemplates);
  const autoPhotoEl = document.getElementById('cat-suggest-auto-photo');
  if (autoPhotoEl) autoPhotoEl.checked = false;
  setCatSuggestStatus(
    catSuggestItems.length > 0
      ? 'Skontroluj alebo uprav navrhované šablóny. Voliteľne môžeš názvy a výrazy pre fotky zjednotiť cez AI.'
      : '',
    'info'
  );
  const aiBtn = document.getElementById('btn-cat-suggest-ai');
  if (aiBtn) aiBtn.disabled = catSuggestItems.length === 0;
  renderCatalogSuggestList();
  dismissMobileKeyboard();
  openModal('modal-catalog-suggest');
}

async function runCatalogSuggestAiRefine() {
  if (catSuggestItems.length === 0) return;
  const user = await requireSignedIn();
  if (!user) return;
  const aiBtn = document.getElementById('btn-cat-suggest-ai');
  if (aiBtn) aiBtn.disabled = true;
  setCatSuggestStatus('AI zjednocuje názvy šablón a výrazy pre vyhľadávanie fotiek…', 'info');

  try {
    const idToken = await user.getIdToken();
    const existingLabels = ITEM_CATEGORIES.flatMap((c) =>
      mergeCatalogTemplates(c.id, state.catalogDocs).map((t) => t.label || t.name || '')
    ).filter(Boolean);

    const resp = await fetch('/api/catalog-suggest-templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        candidates: catSuggestItems.slice(0, 30).map((c) => ({
          category: c.category,
          usage: c.usage,
          plugCode: c.plugCode,
          headType: c.headType,
          driveType: c.driveType,
          material: c.material,
          finish: c.finish,
          manufacturer: c.manufacturer,
          count: c.count,
          sampleNames: c.sampleNames
        })),
        existingLabels
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setCatSuggestStatus(data?.error || 'AI vylepšenie návrhov zlyhalo.', 'warn');
      return;
    }

    const list = Array.isArray(data?.suggestions) ? data.suggestions : [];
    let updatedCount = 0;
    let skippedCount = 0;
    for (const s of list) {
      const target = catSuggestItems[s.index];
      if (!target) continue;
      if (s.label) target.label = s.label;
      if (s.name) target.name = s.name;
      if (s.photoQuery) target.photoQuery = s.photoQuery;
      if (s.reason) target.aiReason = s.reason;
      target.aiRefined = true;
      if (s.skip) {
        target.selected = false;
        skippedCount += 1;
      }
      updatedCount += 1;
    }
    renderCatalogSuggestList();
    setCatSuggestStatus(
      `AI vylepšilo ${updatedCount} ${updatedCount === 1 ? 'návrh' : updatedCount < 5 ? 'návrhy' : 'návrhov'}${skippedCount > 0 ? ` (${skippedCount} odporúča preskočiť)` : ''}. Model: ${data.modelUsed || 'Gemini'}.`,
      'ok'
    );
  } catch {
    setCatSuggestStatus('Chyba pripojenia pri AI vylepšení návrhov.', 'warn');
  } finally {
    if (aiBtn) aiBtn.disabled = catSuggestItems.length === 0;
  }
}

async function fetchBestAiPhotoDataUrl(tplData, idToken) {
  const resp = await fetch('/api/catalog-image-find', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ ...tplData, skipAiQuery: false })
  });
  if (!resp.ok) return null;
  const data = await resp.json().catch(() => ({}));
  const items = Array.isArray(data?.results) ? data.results : [];
  if (items.length === 0) return null;

  const bestIdx = typeof data?.recommendedIndex === 'number' ? data.recommendedIndex : -1;
  const ordered = [];
  if (bestIdx >= 0 && items[bestIdx]) ordered.push(items[bestIdx]);
  for (const cand of items) {
    if (!ordered.includes(cand)) ordered.push(cand);
    if (ordered.length >= 2) break;
  }

  for (const cand of ordered) {
    const urlsToTry = [cand.imageUrl];
    if (cand.thumbUrl && cand.thumbUrl !== cand.imageUrl) {
      urlsToTry.push(cand.thumbUrl);
    }
    for (const url of urlsToTry) {
      if (!url) continue;
      try {
        const fetchResp = await fetch('/api/fetch-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ url })
        });
        if (!fetchResp.ok) continue;
        const imgData = await fetchResp.json().catch(() => ({}));
        if (!imgData?.dataUrl) continue;
        const compressed = await compressImageDataUrl(imgData.dataUrl, 640, 0.78);
        if (!compressed?.dataUrl) continue;
        return {
          dataUrl: compressed.dataUrl,
          recommendedQuery: String(data?.recommendedQuery || tplData.photoQuery || '').trim()
        };
      } catch {
        // try fallback URL or next candidate
      }
    }
  }
  return null;
}

async function saveSelectedCatalogSuggestions() {
  const selected = catSuggestItems.filter((c) => c.selected && String(c.label || '').trim());
  if (selected.length === 0) {
    showToast('Vyber aspoň jednu šablónu s názvom.', true);
    return;
  }
  const user = await requireSignedIn();
  if (!user || !state.activeStorageId) return;

  const autoPhoto = Boolean(document.getElementById('cat-suggest-auto-photo')?.checked);
  const saveBtn = document.getElementById('btn-cat-suggest-save');
  const aiBtn = document.getElementById('btn-cat-suggest-ai');
  if (saveBtn) saveBtn.disabled = true;
  if (aiBtn) aiBtn.disabled = true;

  let savedCount = 0;
  let photoCount = 0;
  let idToken = '';
  if (autoPhoto) {
    try {
      idToken = await user.getIdToken();
    } catch {
      idToken = '';
    }
  }

  try {
    for (let i = 0; i < selected.length; i++) {
      const c = selected[i];
      setCatSuggestStatus(
        autoPhoto
          ? `Ukladám a hľadám fotku (${i + 1}/${selected.length}): ${c.label}…`
          : `Ukladám šablónu (${i + 1}/${selected.length}): ${c.label}…`,
        'info'
      );

      let photo = '';
      let photoQuery = String(c.photoQuery || '').trim();
      const tplPayload = {
        category: c.category,
        label: String(c.label || '').trim(),
        name: String(c.name || c.label || '').trim(),
        photoQuery,
        usage: c.usage || '',
        plugCode: c.plugCode || '',
        manufacturer: c.manufacturer || '',
        headType: c.headType || '',
        driveType: c.driveType || '',
        material: c.material || '',
        finish: c.finish || '',
        threadGroup: c.threadGroup || '',
        notes: c.aiReason ? `Vytvorené zo skladu (AI: ${c.aiReason})` : 'Vytvorené z analýzy skladu',
        photo: '',
        sortOrder: 60 + i
      };

      if (autoPhoto && idToken) {
        try {
          const found = await fetchBestAiPhotoDataUrl(tplPayload, idToken);
          if (found?.dataUrl) {
            photo = found.dataUrl;
            if (found.recommendedQuery) photoQuery = found.recommendedQuery;
            photoCount += 1;
          }
        } catch {
          // continue saving template without photo
        }
      }

      tplPayload.photo = photo;
      tplPayload.photoQuery = photoQuery;
      await saveCatalogTemplateDoc(tplPayload);
      savedCount += 1;
    }

    closeModal('modal-catalog-suggest');
    const photoMsg = autoPhoto ? `, fotky priradené k ${photoCount}` : '';
    showToast(`Pridaných ${savedCount} ${savedCount === 1 ? 'šablóna' : savedCount < 5 ? 'šablóny' : 'šablón'} do katalógu${photoMsg}.`);
  } catch (err) {
    setCatSuggestStatus(err?.message || 'Ukladanie šablón zlyhalo.', 'warn');
    showToast('Ukladanie šablón zlyhalo.', true);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
    if (aiBtn) aiBtn.disabled = false;
    updateCatSuggestButtons();
  }
}

function renderCatalogView(container, summary) {
  summary.textContent = 'Katalóg — úprava šablón a predvolieb pre záložku Pridať';
  const section = state.catalogSection || 'templates';

  const tabsHtml = CATALOG_SECTIONS.map(
    (s) => `<button type="button" class="catalog-tab-btn${section === s.id ? ' active' : ''}" data-cat-sec="${s.id}">${escapeHtml(s.label)}</button>`
  ).join('');

  let bodyHtml = '';
  if (section === 'templates') {
    const cat = state.catalogTplCategory || 'skrutka';
    const templates = mergeCatalogTemplates(cat, state.catalogDocs);
    const catPills = ITEM_CATEGORIES.map(
      (c) => `<button type="button" class="preset-chip${cat === c.id ? ' active' : ''}" data-cat-tpl-filter="${c.id}">${escapeHtml(c.label)}</button>`
    ).join('');

    const cardsHtml = templates.map((t) => {
      const specs = [t.manufacturer, t.headType, t.driveType, t.material, t.finish].filter(Boolean).join(' · ');
      const thumbInner = t.photo
        ? `<img src="${escapeHtml(t.photo)}" alt="${escapeHtml(t.label)}" class="photo-zoomable" data-tpl-zoom="${escapeHtml(t.id)}" loading="lazy" />`
        : categorySvg(t.category, 26);
      return `
        <article class="catalog-tpl-card">
          <div class="catalog-tpl-top">
            <div class="catalog-tpl-thumb">${thumbInner}</div>
            <div class="catalog-tpl-meta">
              <div class="catalog-tpl-title">${escapeHtml(t.label)}</div>
              <div class="catalog-tpl-sub">${escapeHtml(specs || t.name || '—')}</div>
              ${t.photoQuery ? `<div class="catalog-tpl-sub">Web: ${escapeHtml(t.photoQuery)}</div>` : ''}
            </div>
          </div>
          <div class="catalog-tpl-actions">
            <button type="button" class="btn btn-primary btn-sm" data-tpl-camera="${escapeHtml(t.id)}">Odfotiť</button>
            <button type="button" class="btn btn-secondary btn-sm" data-tpl-gallery="${escapeHtml(t.id)}">Galéria</button>
            <button type="button" class="btn btn-secondary btn-sm" data-tpl-web="${escapeHtml(t.id)}">Z webu</button>
            <button type="button" class="btn btn-secondary btn-sm" data-tpl-edit="${escapeHtml(t.id)}">Upraviť</button>
            ${t.photo ? `<button type="button" class="btn btn-secondary btn-sm" data-tpl-rm-photo="${escapeHtml(t.id)}" title="Odstrániť fotku">✕ foto</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" data-tpl-del="${escapeHtml(t.id)}" title="Odstrániť šablónu">Zmazať</button>
          </div>
        </article>
      `;
    }).join('');

    bodyHtml = `
      <div class="catalog-panel">
        <div class="catalog-toolbar">
          <div class="preset-row">${catPills}</div>
          <button type="button" id="btn-catalog-new-tpl" class="btn btn-primary btn-sm">+ Nová šablóna</button>
        </div>
        <div class="catalog-tpl-grid">${cardsHtml || '<p class="helper-text">Žiadne šablóny v tejto kategórii.</p>'}</div>
      </div>
    `;
  } else {
    const isThread = section === 'threads';
    const sectionKey = isThread ? `threads_${state.catalogThreadGroup || 'metricke_dlzky'}` : section;
    const meta = getListSectionMeta(sectionKey);
    const { values, isOverridden } = getMergedList(sectionKey, state.catalogDocs);

    const threadTabsHtml = isThread
      ? `<div class="preset-row">${THREAD_PRESET_GROUPS.map(
          (g) => `<button type="button" class="preset-chip${state.catalogThreadGroup === g.id ? ' active' : ''}" data-cat-thread-grp="${g.id}">${escapeHtml(g.label)}</button>`
        ).join('')}</div>`
      : '';

    const pillsHtml = values
      .map(
        (v, idx) => `
          <span class="catalog-value-pill">
            <span>${escapeHtml(v)}</span>
            <button type="button" class="catalog-value-del" data-cat-del-idx="${idx}" title="Odstrániť">✕</button>
          </span>
        `
      )
      .join('');

    bodyHtml = `
      <div class="catalog-panel">
        <div class="catalog-toolbar">
          <strong>${escapeHtml(meta.label)} (${values.length})</strong>
          ${isOverridden ? `<button type="button" id="btn-catalog-reset-list" class="btn btn-secondary btn-sm">Obnoviť predvolené</button>` : '<span class="helper-text">Predvolené hodnoty</span>'}
        </div>
        ${threadTabsHtml}
        <form id="catalog-list-add-form" class="catalog-list-add">
          <input id="catalog-list-new-val" type="text" maxlength="80" class="input" placeholder="${escapeHtml(meta.placeholder)}" />
          <button type="submit" class="btn btn-primary">Pridať</button>
        </form>
        <div class="catalog-values-grid">${pillsHtml || '<p class="helper-text">Zoznam je prázdny.</p>'}</div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="catalog-wrap">
      <div class="catalog-header">
        <div>
          <h2>Katalóg predvolieb a šablón</h2>
          <span class="helper-text">Zmeny sa okamžite prejavia na záložke Pridať</span>
        </div>
        <div class="catalog-header-actions">
          <button type="button" id="btn-catalog-suggest-tpl" class="btn btn-primary btn-sm">Navrhnúť šablóny zo skladu</button>
          <button type="button" id="btn-catalog-sync-photos" class="btn btn-secondary btn-sm">Synchronizovať fotky do položiek</button>
        </div>
      </div>
      <div class="catalog-section-tabs">${tabsHtml}</div>
      ${bodyHtml}
    </div>
  `;

  container.querySelector('#btn-catalog-suggest-tpl')?.addEventListener('click', () => {
    openCatalogSuggestModal();
  });

  container.querySelector('#btn-catalog-sync-photos')?.addEventListener('click', (e) => {
    void syncCatalogPhotosToItems(e.currentTarget);
  });

  container.querySelectorAll('[data-cat-sec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.catalogSection = btn.dataset.catSec;
      renderCatalogView(container, summary);
    });
  });

  if (section === 'templates') {
    const cat = state.catalogTplCategory || 'skrutka';
    const templates = mergeCatalogTemplates(cat, state.catalogDocs);
    const findTpl = (id) => templates.find((t) => t.id === id);

    container.querySelectorAll('[data-cat-tpl-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catalogTplCategory = btn.dataset.catTplFilter;
        renderCatalogView(container, summary);
      });
    });
    container.querySelector('#btn-catalog-new-tpl')?.addEventListener('click', () => {
      openCatalogTemplateModal(null, cat);
    });
    container.querySelectorAll('[data-tpl-zoom]').forEach((img) => {
      img.addEventListener('click', () => {
        const tpl = findTpl(img.dataset.tplZoom);
        if (tpl?.photo) openPhotoViewer(tpl.photo, tpl.label);
      });
    });
    container.querySelectorAll('[data-tpl-camera]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = findTpl(btn.dataset.tplCamera);
        if (!tpl) return;
        catalogPhotoTarget = { mode: 'card', tpl };
        document.getElementById('catalog-photo-camera').click();
      });
    });
    container.querySelectorAll('[data-tpl-gallery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = findTpl(btn.dataset.tplGallery);
        if (!tpl) return;
        catalogPhotoTarget = { mode: 'card', tpl };
        document.getElementById('catalog-photo-gallery').click();
      });
    });
    container.querySelectorAll('[data-tpl-web]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = findTpl(btn.dataset.tplWeb);
        if (tpl) void fetchWebPhotoForTemplate(tpl, { applyToModal: false });
      });
    });
    container.querySelectorAll('[data-tpl-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = findTpl(btn.dataset.tplEdit);
        if (tpl) openCatalogTemplateModal(tpl, cat);
      });
    });
    container.querySelectorAll('[data-tpl-rm-photo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tpl = findTpl(btn.dataset.tplRmPhoto);
        if (!tpl) return;
        await saveCatalogTemplateDoc({ ...tpl, photo: '' }, tpl.id);
        showToast('Fotka šablóny odstránená.');
      });
    });
    container.querySelectorAll('[data-tpl-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tpl = findTpl(btn.dataset.tplDel);
        if (!tpl || !state.activeStorageId) return;
        const ok = confirm(`Naozaj chceš zmazať šablónu „${tpl.label}“?`);
        if (!ok) return;
        if (tpl.isBuiltin) {
          await saveCatalogTemplateDoc({ ...tpl, deleted: true }, tpl.id);
        } else {
          await deleteDoc(doc(db, 'storages', state.activeStorageId, 'catalog', tpl.id));
        }
        showToast(`Šablóna „${tpl.label}“ odstránená.`);
      });
    });
  } else {
    const isThread = section === 'threads';
    const sectionKey = isThread ? `threads_${state.catalogThreadGroup || 'metricke_dlzky'}` : section;
    const { values } = getMergedList(sectionKey, state.catalogDocs);

    container.querySelectorAll('[data-cat-thread-grp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catalogThreadGroup = btn.dataset.catThreadGrp;
        renderCatalogView(container, summary);
      });
    });
    container.querySelector('#btn-catalog-reset-list')?.addEventListener('click', () => {
      void resetCatalogList(sectionKey);
    });
    container.querySelector('#catalog-list-add-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = container.querySelector('#catalog-list-new-val');
      const val = input?.value.trim() || '';
      if (!val) return;
      if (values.some((x) => stripDiacritics(x) === stripDiacritics(val))) {
        showToast('Táto hodnota už v zozname existuje.', true);
        return;
      }
      await saveCatalogList(sectionKey, [...values, val]);
      showToast(`Pridané: „${val}“.`);
    });
    container.querySelectorAll('[data-cat-del-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.catDelIdx);
        const next = values.filter((_, i) => i !== idx);
        await saveCatalogList(sectionKey, next);
      });
    });
  }
}

function populateDatalists() {
  document.getElementById('field-category').innerHTML = ITEM_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
  document.getElementById('field-usage').innerHTML = [
    `<option value="">— Automaticky / nešpecifikované —</option>`,
    ...USAGE_OPTIONS.map((u) => `<option value="${u.id}">${escapeHtml(u.label)}</option>`)
  ].join('');
  document.getElementById('thread-list').innerHTML = ALL_THREAD_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('head-list').innerHTML = HEAD_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('drive-list').innerHTML = DRIVE_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('material-list').innerHTML = MATERIAL_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('finish-list').innerHTML = FINISH_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('manufacturer-list').innerHTML = MANUFACTURER_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');

  renderThreadPresetSelector();
  fillQuickChips('length-quick-chips', 'field-length', LENGTH_PRESETS, (v) => String(v), (lenVal) => {
    const threadInput = document.getElementById('field-thread');
    if (threadInput && threadInput.value.trim()) {
      const cur = threadInput.value.trim();
      if (cur.endsWith('×') || cur.endsWith('x')) {
        threadInput.value = `${cur.slice(0, -1)}×${lenVal}`;
      } else if (/^M?\d+(?:[.,]\d+)?$/i.test(cur)) {
        threadInput.value = `${cur}×${lenVal}`;
      }
    }
    syncAutoItemName();
  });
  refreshHeadChipsForCategory('skrutka');
  refreshDriveChipsForDiameter(null);
  fillQuickChips('material-quick-chips', 'field-material', MATERIAL_SUGGESTIONS.slice(0, 5), (v) => String(v), () => {
    syncAutoItemName();
  });
  fillQuickChips(
    'finish-quick-chips',
    'field-finish',
    ['Zinok biely', 'Zinok žltý', 'Čiernená', 'Bez úpravy', 'Fosfátovaná (sadrokartón)'],
    (v) => v.replace(' (sadrokartón)', ''),
    () => syncAutoItemName()
  );
  renderManufacturerQuickChips();
  document.getElementById('field-manufacturer')?.addEventListener('input', () => {
    syncManufacturerPreview({ showHint: true });
  });
  fillQuickChips('qty-quick-chips', 'field-qty', QTY_PRESETS);

  document.getElementById('field-category').addEventListener('change', (e) => {
    const cat = e.target.value;
    renderTemplatePresets(cat);
    refreshHeadChipsForCategory(cat);
    state.activeThreadGroup = pickDefaultThreadGroup(cat, document.getElementById('field-usage').value);
    renderThreadPresetSelector();
    syncFromThreadInput({ updateDrive: true });
  });
  document.getElementById('field-usage').addEventListener('change', (e) => {
    state.activeThreadGroup = pickDefaultThreadGroup(document.getElementById('field-category').value, e.target.value);
    renderThreadPresetSelector();
    syncFromThreadInput({ updateDrive: true });
  });
  document.getElementById('field-thread').addEventListener('input', () => {
    syncFromThreadInput({ updateDrive: true });
  });
  document.getElementById('field-diameter').addEventListener('input', () => {
    const d = Number(document.getElementById('field-diameter').value);
    refreshDriveChipsForDiameter(Number.isFinite(d) && d > 0 ? d : null);
    if (Number.isFinite(d) && d > 0) {
      const suggested = suggestDriveForDiameter(d, {
        headType: document.getElementById('field-head').value,
        currentDrive: document.getElementById('field-drive').value,
        usage: document.getElementById('field-usage').value,
        category: document.getElementById('field-category').value,
        isMetric: /^m\d/i.test(document.getElementById('field-thread').value.trim())
      });
      if (suggested) document.getElementById('field-drive').value = suggested;
    }
    syncAutoItemName();
  });
  document.getElementById('field-length').addEventListener('input', () => syncAutoItemName());
  document.getElementById('field-head').addEventListener('input', () => syncFromThreadInput({ updateDrive: true }));
  document.getElementById('field-drive').addEventListener('input', () => syncAutoItemName());
  document.getElementById('field-material').addEventListener('input', () => syncAutoItemName());
  document.getElementById('field-finish').addEventListener('input', () => syncAutoItemName());
  document.getElementById('field-name').addEventListener('input', (e) => {
    const val = e.target.value.trim();
    if (!val) setNameAutoMode(true);
    else setNameAutoMode(false);
  });
  document.getElementById('btn-auto-name').addEventListener('click', () => {
    setNameAutoMode(true);
    syncAutoItemName(true);
  });
}

function normalizeKey(str) {
  return stripDiacritics(str)
    .replaceAll('×', 'x')
    .replaceAll(',', '.')
    .replace(/\s+/g, '');
}

function findBestCatalogMatch(rItem) {
  const rThread = normalizeKey(rItem.threadSize);
  const rStd = normalizeKey(rItem.standard);
  const rDrive = normalizeKey(rItem.driveType);
  const rTokens = stripDiacritics(`${rItem.name || ''} ${rItem.rawText || ''}`)
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 2);

  let bestItem = null;
  let bestScore = 0;

  for (const cat of state.items) {
    let score = 0;
    if (cat.category === rItem.category) score += 3;
    const cThread = normalizeKey(cat.threadSize);
    if (rThread && cThread && (rThread === cThread || cThread.includes(rThread) || rThread.includes(cThread))) {
      score += 5;
    }
    if (rItem.diameterMm && cat.diameterMm && Number(rItem.diameterMm) === Number(cat.diameterMm)) {
      score += 2;
    }
    if (rItem.lengthMm && cat.lengthMm && Number(rItem.lengthMm) === Number(cat.lengthMm)) {
      score += 3;
    }
    const cStd = normalizeKey(cat.standard);
    if (rStd && cStd && rStd === cStd) score += 4;
    const cDrive = normalizeKey(cat.driveType);
    if (rDrive && cDrive && rDrive === cDrive) score += 2;

    const cText = stripDiacritics(`${cat.name || ''} ${cat.material || ''} ${cat.finish || ''}`);
    let tokenHits = 0;
    for (const tok of rTokens) {
      if (cText.includes(tok)) tokenHits += 1;
    }
    score += Math.min(tokenHits, 3);

    if (score > bestScore) {
      bestScore = score;
      bestItem = cat;
    }
  }

  return bestScore >= 6 ? bestItem : null;
}

async function openReceiptModal() {
  if (!(await requireSignedIn())) return;
  state.receiptItems = [];
  document.getElementById('receipt-status').textContent = '';
  document.getElementById('receipt-meta').classList.add('hidden');
  document.getElementById('receipt-items-list').innerHTML = '';
  document.getElementById('btn-apply-receipt').disabled = true;
  openModal('modal-receipt');
}

async function handleReceiptFile(file) {
  if (!file) return;
  const statusEl = document.getElementById('receipt-status');
  const metaEl = document.getElementById('receipt-meta');
  const listEl = document.getElementById('receipt-items-list');
  const applyBtn = document.getElementById('btn-apply-receipt');

  statusEl.textContent = 'Spracovávam bloček…';
  listEl.innerHTML = '';
  metaEl.classList.add('hidden');
  applyBtn.disabled = true;

  let aiReceipt;
  try {
    const prepared = await preparePhotoForAi(file, { aiMaxSide: 1680, includeThumb: false });
    aiReceipt = prepared.ai;
  } catch (err) {
    statusEl.textContent = '';
    showToast(err.message || 'Chyba pri spracovaní fotky bločku.', true);
    return;
  }

  statusEl.textContent = 'Čítam položky a porovnávam s boxami…';
  try {
    const idToken = await auth.currentUser?.getIdToken();
    const res = await fetch('/api/scan-receipt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
      },
      body: JSON.stringify({
        imageBase64: aiReceipt.base64,
        mimeType: aiReceipt.mimeType
      })
    });
    const data = await res.json();
    if (!res.ok) {
      statusEl.textContent = 'Chyba';
      showToast(data.error || 'Skenovanie bločku zlyhalo.', true);
      return;
    }

    const found = Array.isArray(data.items) ? data.items : [];
    state.receiptItems = found.map((it) => {
      const matched = findBestCatalogMatch(it);
      return {
        ...it,
        checked: true,
        matchedItemId: matched?.id || '',
        mode: matched ? 'add_qty' : 'create_new',
        boxId: matched?.boxId || state.boxes[0]?.id || ''
      };
    });

    const storeParts = [data.store, data.date].filter(Boolean);
    if (storeParts.length > 0 || found.length > 0) {
      metaEl.textContent = `${storeParts.length ? storeParts.join(' · ') + ' — ' : ''}Nájdených položiek spojovacieho materiálu: ${found.length}`;
      metaEl.classList.remove('hidden');
    }

    if (found.length === 0) {
      statusEl.textContent = 'Žiadne zhody';
      listEl.innerHTML = '<p class="helper-text">Na bločku sa nenašli žiadne skrutky, matice, podložky ani hmoždinky.</p>';
      return;
    }

    statusEl.textContent = `Hotovo (${found.length})`;
    renderReceiptItems();
  } catch {
    statusEl.textContent = 'Chyba';
    showToast('Nepodarilo sa spojiť so serverom.', true);
  }
}

function renderReceiptItems() {
  const listEl = document.getElementById('receipt-items-list');
  const applyBtn = document.getElementById('btn-apply-receipt');

  const checkedCount = state.receiptItems.filter((i) => i.checked).length;
  applyBtn.disabled = checkedCount === 0;
  applyBtn.textContent = checkedCount > 0 ? `Použiť vybrané položky (${checkedCount})` : 'Použiť vybrané položky';

  const boxOptions = (selectedId) =>
    [
      `<option value="">— Bez boxu —</option>`,
      ...state.boxes.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${escapeHtml(b.code)} — ${escapeHtml(b.name)}</option>`)
    ].join('');

  const itemMatchOptions = (selectedId) =>
    [
      `<option value="">+ Vytvoriť ako novú položku</option>`,
      ...state.items.map((cat) => {
        const b = getBoxById(cat.boxId);
        return `<option value="${escapeHtml(cat.id)}" ${cat.id === selectedId ? 'selected' : ''}>+Pripočítať: ${escapeHtml(cat.name)} ${escapeHtml(cat.threadSize || '')} [${escapeHtml(b?.code || cat.boxCode || '—')}, ${cat.qty} ks]</option>`;
      })
    ].join('');

  listEl.innerHTML = state.receiptItems
    .map((it, idx) => {
      const matched = it.matchedItemId ? state.items.find((c) => c.id === it.matchedItemId) : null;
      const box = matched ? getBoxById(matched.boxId) : null;
      return `
        <div class="receipt-item-card ${it.checked ? '' : 'unchecked'}">
          <div class="receipt-item-head">
            <label class="receipt-check-wrap">
              <input type="checkbox" data-rc-check="${idx}" ${it.checked ? 'checked' : ''} />
              <div style="min-width:0">
                <strong>${escapeHtml(it.name)}</strong>
                <span class="subtitle mono"> ${escapeHtml(formatSpec(it))}</span>
                ${it.rawText ? `<div class="receipt-raw">${escapeHtml(it.rawText)}</div>` : ''}
              </div>
            </label>
            <span class="receipt-match-badge ${matched ? '' : 'receipt-match-new'}">
              ${matched ? `Zhoda: ${escapeHtml(box?.code || matched.boxCode || 'Sklad')}` : 'Nová položka'}
            </span>
          </div>
          <div class="receipt-controls">
            <select class="input" data-rc-match="${idx}" aria-label="Akcia">${itemMatchOptions(it.mode === 'add_qty' ? it.matchedItemId : '')}</select>
            <input class="input dim-num" type="number" min="1" max="100000" step="1" data-rc-qty="${idx}" value="${it.qty}" aria-label="Počet kusov" placeholder="ks" />
            <select class="input" data-rc-box="${idx}" aria-label="Box" ${it.mode === 'add_qty' && it.matchedItemId ? 'disabled' : ''}>${boxOptions(it.boxId)}</select>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-rc-check]').forEach((el) => {
    el.addEventListener('change', () => {
      state.receiptItems[Number(el.dataset.rcCheck)].checked = el.checked;
      renderReceiptItems();
    });
  });
  listEl.querySelectorAll('[data-rc-qty]').forEach((el) => {
    el.addEventListener('change', () => {
      state.receiptItems[Number(el.dataset.rcQty)].qty = Math.max(1, Math.round(Number(el.value) || 1));
    });
  });
  listEl.querySelectorAll('[data-rc-match]').forEach((el) => {
    el.addEventListener('change', () => {
      const idx = Number(el.dataset.rcMatch);
      if (el.value) {
        state.receiptItems[idx].mode = 'add_qty';
        state.receiptItems[idx].matchedItemId = el.value;
      } else {
        state.receiptItems[idx].mode = 'create_new';
        state.receiptItems[idx].matchedItemId = '';
      }
      renderReceiptItems();
    });
  });
  listEl.querySelectorAll('[data-rc-box]').forEach((el) => {
    el.addEventListener('change', () => {
      state.receiptItems[Number(el.dataset.rcBox)].boxId = el.value;
    });
  });
}

async function applyReceiptItems() {
  const user = await requireSignedIn();
  if (!user || !state.activeStorageId) return;
  const selected = state.receiptItems.filter((i) => i.checked);
  if (selected.length === 0) return;

  const sid = state.activeStorageId;
  const now = Date.now();
  const email = (user.email || '').toLowerCase();
  const ops = [];
  let updatedCount = 0;
  let createdCount = 0;

  for (const it of selected) {
    const addQty = Math.max(1, Math.round(Number(it.qty) || 1));
    if (it.mode === 'add_qty' && it.matchedItemId) {
      const existing = state.items.find((c) => c.id === it.matchedItemId);
      if (existing) {
        ops.push({
          ref: doc(db, 'storages', sid, 'items', existing.id),
          data: {
            qty: Math.min(100000, (Number(existing.qty) || 0) + addQty),
            updatedByEmail: email,
            updatedAt: now
          },
          merge: true
        });
        updatedCount += 1;
        continue;
      }
    }

    const box = getBoxById(it.boxId);
    ops.push({
      ref: doc(collection(db, 'storages', sid, 'items')),
      data: {
        category: it.category || 'ine',
        name: String(it.name || 'Spojovací materiál').slice(0, 120),
        threadSize: String(it.threadSize || '').slice(0, 40),
        diameterMm: it.diameterMm ?? null,
        lengthMm: it.lengthMm ?? null,
        headType: String(it.headType || '').slice(0, 60),
        driveType: String(it.driveType || '').slice(0, 40),
        material: String(it.material || '').slice(0, 60),
        finish: String(it.finish || '').slice(0, 60),
        standard: String(it.standard || '').slice(0, 40),
        qty: addQty,
        minQty: 10,
        boxId: it.boxId || '',
        boxCode: box?.code || '',
        notes: it.rawText ? `Z bločku: ${it.rawText}`.slice(0, 500) : '',
        photo: '',
        createdByUid: user.uid,
        updatedByEmail: email,
        createdAt: now,
        updatedAt: now
      },
      merge: false
    });
    createdCount += 1;
  }

  try {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 400)) {
        if (op.merge) batch.update(op.ref, op.data);
        else batch.set(op.ref, op.data);
      }
      await batch.commit();
    }
    closeModal('modal-receipt');
    showToast(`Hotovo: aktualizovaných ${updatedCount}, nových ${createdCount}.`);
  } catch (err) {
    showToast('Nepodarilo sa uložiť položky z bločku.', true);
  }
}

function bindEvents() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => { if (e.target === bd) closeModal(bd.id); });
  });

  document.getElementById('btn-auth').addEventListener('click', async () => {
    if (state.user) await signOutUser();
    else await requireSignedIn();
  });
  document.getElementById('storage-switcher').addEventListener('change', (e) => {
    state.activeStorageId = e.target.value;
    attachStorageSubcollections(state.activeStorageId);
  });
  document.getElementById('btn-boxes').addEventListener('click', openBoxesModal);
  document.getElementById('btn-share').addEventListener('click', openShareModal);
  document.getElementById('btn-export').addEventListener('click', () => openModal('modal-export'));
  document.getElementById('btn-scan-receipt').addEventListener('click', openReceiptModal);
  document.getElementById('btn-scan-add').addEventListener('click', () => openItemModal(null, true));
  document.getElementById('btn-add-item').addEventListener('click', () => openItemModal(null));
  document.getElementById('receipt-photo-camera').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handleReceiptFile(f);
  });
  document.getElementById('receipt-photo-gallery').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handleReceiptFile(f);
  });
  document.getElementById('btn-apply-receipt').addEventListener('click', () => void applyReceiptItems());

  ['table', 'boxes', 'cards', 'catalog'].forEach((v) => {
    const btn = document.getElementById(`view-${v}`);
    if (!btn) return;
    btn.addEventListener('click', () => {
      state.view = v;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });

  document.getElementById('catalog-photo-camera')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handleCatalogPhotoFile(f);
  });
  document.getElementById('catalog-photo-gallery')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handleCatalogPhotoFile(f);
  });
  document.getElementById('btn-tpl-camera')?.addEventListener('click', () => {
    catalogPhotoTarget = { mode: 'modal' };
    document.getElementById('catalog-photo-camera').click();
  });
  document.getElementById('btn-tpl-gallery')?.addEventListener('click', () => {
    catalogPhotoTarget = { mode: 'modal' };
    document.getElementById('catalog-photo-gallery').click();
  });
  document.getElementById('btn-tpl-web-photo')?.addEventListener('click', () => {
    void fetchWebPhotoForTemplate(
      {
        label: document.getElementById('tpl-field-label').value.trim(),
        name: document.getElementById('tpl-field-name').value.trim(),
        manufacturer: document.getElementById('tpl-field-manufacturer').value.trim(),
        photoQuery: document.getElementById('tpl-field-photo-query').value.trim()
      },
      { applyToModal: true }
    );
  });
  document.getElementById('btn-tpl-clear-photo')?.addEventListener('click', () => {
    updateTplModalPhotoPreview('');
  });
  document.getElementById('btn-tpl-duplicate')?.addEventListener('click', () => {
    document.getElementById('tpl-field-id').value = '';
    document.getElementById('tpl-field-is-builtin').value = '';
    document.getElementById('modal-tpl-title').textContent = 'Nová šablóna (kópia)';
    const labelEl = document.getElementById('tpl-field-label');
    if (labelEl && labelEl.value.trim() && !labelEl.value.trim().endsWith('(kópia)')) {
      labelEl.value = `${labelEl.value.trim()} (kópia)`;
    }
    document.getElementById('btn-tpl-duplicate').classList.add('hidden');
    dismissMobileKeyboard();
    showToast('Kópia šablóny pripravená — uprav parametre a klikni Uložiť šablónu.');
  });
  document.getElementById('btn-cat-web-search')?.addEventListener('click', () => {
    dismissMobileKeyboard();
    void runCatalogAiImageSearch({ skipAiQuery: false });
  });
  document.getElementById('cat-web-query')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dismissMobileKeyboard();
      void runCatalogAiImageSearch({ skipAiQuery: true });
    }
  });
  document.getElementById('btn-cat-suggest-ai')?.addEventListener('click', () => {
    dismissMobileKeyboard();
    void runCatalogSuggestAiRefine();
  });
  document.getElementById('btn-cat-suggest-toggle-all')?.addEventListener('click', () => {
    const allSelected = catSuggestItems.length > 0 && catSuggestItems.every((c) => c.selected);
    catSuggestItems.forEach((c) => {
      c.selected = !allSelected;
    });
    renderCatalogSuggestList();
  });
  document.getElementById('btn-cat-suggest-save')?.addEventListener('click', () => {
    dismissMobileKeyboard();
    void saveSelectedCatalogSuggestions();
  });
  document.getElementById('tpl-photo-preview-img')?.addEventListener('click', () => {
    const src = document.getElementById('tpl-field-photo')?.value || '';
    if (src) openPhotoViewer(src, document.getElementById('tpl-field-label')?.value || 'Fotografia šablóny');
  });
  document.getElementById('catalog-tpl-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = document.getElementById('tpl-field-label').value.trim();
    if (!label) return;
    const id = document.getElementById('tpl-field-id').value.trim() || null;
    await saveCatalogTemplateDoc(
      {
        category: document.getElementById('tpl-field-category').value,
        usage: document.getElementById('tpl-field-usage').value,
        label,
        name: document.getElementById('tpl-field-name').value.trim(),
        headType: document.getElementById('tpl-field-head').value.trim(),
        driveType: document.getElementById('tpl-field-drive').value.trim(),
        plugCode: document.getElementById('tpl-field-plug-code').value.trim(),
        material: document.getElementById('tpl-field-material').value.trim(),
        finish: document.getElementById('tpl-field-finish').value.trim(),
        manufacturer: document.getElementById('tpl-field-manufacturer').value.trim(),
        threadGroup: document.getElementById('tpl-field-thread-group').value,
        photoQuery: document.getElementById('tpl-field-photo-query').value.trim(),
        notes: document.getElementById('tpl-field-notes').value.trim(),
        photo: document.getElementById('tpl-field-photo').value || '',
        deleted: false
      },
      id
    );
    closeModal('modal-catalog-template');
    showToast(`Šablóna „${label}“ uložená.`);
  });

  document.getElementById('btn-toggle-filters').addEventListener('click', () => {
    state.filtersOpen = !state.filtersOpen;
    document.getElementById('advanced-filters').classList.toggle('hidden', !state.filtersOpen);
  });
  document.getElementById('btn-reset-filters').addEventListener('click', resetFilters);

  let searchTimer;
  const searchInput = document.getElementById('search-input');
  searchInput.addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    state.page = 1;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      renderActiveFiltersBar();
      renderContent();
    }, 120);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) {
      e.preventDefault();
      clearTimeout(searchTimer);
      searchInput.value = '';
      state.filters.search = '';
      state.page = 1;
      renderActiveFiltersBar();
      renderContent();
    }
  });
  document.getElementById('filter-box').addEventListener('change', (e) => {
    state.filters.boxId = e.target.value;
    state.page = 1;
    updateAdvancedFilterButton();
    renderActiveFiltersBar();
    renderContent();
  });
  document.getElementById('filter-thread')?.addEventListener('change', (e) => {
    state.filters.thread = e.target.value;
    state.page = 1;
    updateAdvancedFilterButton();
    renderActiveFiltersBar();
    renderContent();
  });
  document.getElementById('filter-material').addEventListener('change', (e) => {
    state.filters.material = e.target.value;
    state.page = 1;
    updateAdvancedFilterButton();
    renderActiveFiltersBar();
    renderContent();
  });
  document.getElementById('filter-manufacturer')?.addEventListener('change', (e) => {
    state.filters.manufacturer = e.target.value;
    state.page = 1;
    updateAdvancedFilterButton();
    renderActiveFiltersBar();
    renderContent();
  });
  document.getElementById('filter-sort').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    state.page = 1;
    renderContent();
  });

  // Photo & AI
  document.getElementById('field-photo-camera').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handlePhotoAndIdentify(f);
  });
  document.getElementById('field-photo-only-camera').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handlePhotoOnly(f);
  });
  document.getElementById('field-photo-gallery').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handlePhotoAndIdentify(f);
  });
  const zoomCurrentPhoto = () => {
    if (!state.currentPhoto) return;
    const title = document.getElementById('field-name').value.trim() || 'Náhľad fotky';
    openPhotoViewer(state.currentPhoto, title);
  };
  document.getElementById('photo-preview-img').addEventListener('click', zoomCurrentPhoto);
  document.getElementById('btn-zoom-photo').addEventListener('click', zoomCurrentPhoto);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const viewer = document.getElementById('modal-photo-viewer');
      if (viewer && !viewer.classList.contains('hidden')) {
        closeModal('modal-photo-viewer');
      }
    }
  });
  document.getElementById('btn-retry-ai').addEventListener('click', () => {
    void runAiIdentify();
  });
  document.getElementById('ai-hint-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.currentAiImage?.base64) void runAiIdentify();
    }
  });
  document.getElementById('btn-clear-photo').addEventListener('click', () => {
    cancelActiveAiRequest();
    templatePhotoReqId += 1;
    state.currentPhoto = '';
    state.currentPhotoFromTemplate = false;
    state.currentAiImage = null;
    setAiBadge('', '');
    clearAiCatalogMatch();
    clearAiManufacturerHint();
    updatePhotoPreview('', '');
  });

  // Save item
  document.getElementById('item-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = await requireSignedIn();
    if (!user || !state.activeStorageId) return;

    const id = document.getElementById('field-id').value.trim();
    const existing = id ? state.items.find((i) => i.id === id) : null;
    const boxId = document.getElementById('field-box').value;
    const box = getBoxById(boxId);
    const now = Date.now();
    const diam = document.getElementById('field-diameter').value;
    const len = document.getElementById('field-length').value;

    const payload = {
      category: document.getElementById('field-category').value,
      usage: document.getElementById('field-usage')?.value || '',
      name: document.getElementById('field-name').value.trim(),
      threadSize: document.getElementById('field-thread').value.trim(),
      diameterMm: diam !== '' ? Number(diam) : null,
      lengthMm: len !== '' ? Number(len) : null,
      headType: document.getElementById('field-head').value.trim(),
      driveType: document.getElementById('field-drive').value.trim(),
      standard: existing?.standard || '',
      material: document.getElementById('field-material').value.trim(),
      finish: document.getElementById('field-finish').value.trim(),
      manufacturer: normalizeManufacturer(document.getElementById('field-manufacturer').value),
      boxId: boxId || '',
      boxCode: box?.code || '',
      qty: Math.max(0, Math.round(Number(document.getElementById('field-qty').value) || 0)),
      minQty: Math.max(0, Math.round(Number(document.getElementById('field-min-qty').value) || 0)),
      notes: document.getElementById('field-notes').value.trim(),
      photo: state.currentPhoto || '',
      updatedByEmail: user.email || '',
      updatedAt: now
    };

    try {
      if (id) {
        payload.createdByUid = existing?.createdByUid || user.uid;
        payload.createdAt = existing?.createdAt || now;
        await updateDoc(doc(db, 'storages', state.activeStorageId, 'items', id), payload);
        showToast('Položka aktualizovaná.');
      } else {
        payload.createdByUid = user.uid;
        payload.createdAt = now;
        await addDoc(collection(db, 'storages', state.activeStorageId, 'items'), payload);
        showToast('Položka pridaná do skladu.');
      }
      closeModal('modal-item');
    } catch (err) {
      showToast('Nepodarilo sa uložiť položku.', true);
    }
  });

  document.getElementById('btn-delete-item').addEventListener('click', async () => {
    const id = document.getElementById('field-id').value.trim();
    if (!id || !state.activeStorageId || !confirm('Naozaj zmazať túto položku?')) return;
    try {
      await deleteDoc(doc(db, 'storages', state.activeStorageId, 'items', id));
      closeModal('modal-item');
      showToast('Položka zmazaná.');
    } catch {
      showToast('Nepodarilo sa zmazať položku.', true);
    }
  });

  document.getElementById('btn-duplicate-item').addEventListener('click', () => {
    document.getElementById('field-id').value = '';
    document.getElementById('modal-item-title').textContent = 'Nová položka (kópia)';
    document.getElementById('btn-delete-item').classList.add('hidden');
    document.getElementById('btn-duplicate-item').classList.add('hidden');
    dismissMobileKeyboard();
    const threadInput = document.getElementById('field-thread');
    if (threadInput) {
      threadInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    showToast('Kópia pripravená — uprav zmeny a klikni Uložiť.');
  });

  // Add / Edit box
  document.getElementById('btn-cancel-box-edit').addEventListener('click', resetBoxForm);
  document.getElementById('box-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = await requireSignedIn();
    if (!user || !state.activeStorageId) return;
    const editId = document.getElementById('box-edit-id').value.trim();
    const code = document.getElementById('box-code').value.trim().toUpperCase();
    const name = document.getElementById('box-name').value.trim();
    const zone = document.getElementById('box-zone').value.trim();
    const color = document.getElementById('box-color').value || '#1d4ed8';
    try {
      if (editId) {
        const existingBox = getBoxById(editId);
        const boxRef = doc(db, 'storages', state.activeStorageId, 'boxes', editId);
        await updateDoc(boxRef, { code, name, zone, color });
        if (existingBox && existingBox.code !== code) {
          const affected = state.items.filter((i) => i.boxId === editId);
          for (let idx = 0; idx < affected.length; idx += 400) {
            const batch = writeBatch(db);
            affected.slice(idx, idx + 400).forEach((item) => {
              batch.update(doc(db, 'storages', state.activeStorageId, 'items', item.id), {
                boxCode: code,
                updatedByEmail: user.email || '',
                updatedAt: Date.now()
              });
            });
            await batch.commit();
          }
        }
        resetBoxForm();
        showToast(`Box ${code} aktualizovaný.`);
      } else {
        await addDoc(collection(db, 'storages', state.activeStorageId, 'boxes'), {
          code, name, zone, color, notes: '', createdByUid: user.uid, createdAt: Date.now()
        });
        resetBoxForm();
        showToast(`Box ${code} pridaný.`);
      }
      setTimeout(renderBoxesList, 120);
    } catch {
      showToast(editId ? 'Nepodarilo sa aktualizovať box.' : 'Nepodarilo sa pridať box.', true);
    }
  });

  // Backup / Export
  document.getElementById('btn-export-json').addEventListener('click', exportJson);
  document.getElementById('input-import-json').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await importJson(f);
  });
  document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
  document.getElementById('btn-download-csv-template').addEventListener('click', downloadCsvTemplate);
  document.getElementById('btn-open-csv-import').addEventListener('click', () => void openCsvImportModal());
  document.getElementById('btn-csv-template-inline').addEventListener('click', downloadCsvTemplate);
  document.getElementById('btn-csv-clear').addEventListener('click', resetCsvImportModal);
  document.getElementById('input-csv-import-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      document.getElementById('csv-paste-input').value = text;
      analyzeCsvInput(text);
    } catch {
      showToast('Nepodarilo sa prečítať CSV súbor.', true);
    }
  });
  document.getElementById('btn-csv-parse').addEventListener('click', () => analyzeCsvInput());
  document.querySelectorAll('[data-dup-bulk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const plan = state.csvImportPlan;
      if (!plan) return;
      const action = btn.dataset.dupBulk;
      plan.rows.forEach((r) => {
        if (!r.isDuplicate || r.status === 'error') return;
        if (action === 'merge' && !r.dupMatchId) return;
        r.dupAction = action;
      });
      renderCsvImportPreview();
    });
  });
  document.getElementById('btn-csv-export-errors').addEventListener('click', exportCsvErrors);
  document.getElementById('btn-csv-execute').addEventListener('click', () => void executeCsvImport());
}

if (!redirected) {
  populateDatalists();
  bindEvents();
  startAuthListener();
}
