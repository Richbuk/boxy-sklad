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
} from './firebase.js?v=1.3.0';
import {
  APP_VERSION,
  CATEGORIES,
  categorySvg,
  DRIVE_SUGGESTIONS,
  escapeHtml,
  FINISH_SUGGESTIONS,
  formatSpec,
  getCategoryLabel,
  HEAD_SUGGESTIONS,
  ITEM_CATEGORIES,
  ITEM_TEMPLATES,
  LENGTH_PRESETS,
  MATERIAL_SUGGESTIONS,
  preparePhotoForAi,
  QTY_PRESETS,
  THREAD_PRESETS
} from './schema.js?v=1.3.0';

const PAGE_SIZE = 60;

const state = {
  authReady: false,
  user: null,
  storages: [],
  activeStorageId: null,
  boxes: [],
  items: [],
  view: 'table',
  visibleCount: PAGE_SIZE,
  filtersOpen: false,
  filters: {
    search: '',
    category: 'all',
    thread: 'all',
    boxId: 'all',
    material: 'all',
    sort: 'box'
  },
  currentPhoto: '',
  currentAiImage: null,
  receiptItems: [],
  lastError: null
};

let unsubStorages = null;
let unsubBoxes = null;
let unsubItems = null;
let toastTimer = null;
let aiAbortController = null;
let aiElapsedTimer = null;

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
  return state.boxes.find((b) => b.id === id) || null;
}

function cleanupSubcollections() {
  if (unsubBoxes) { unsubBoxes(); unsubBoxes = null; }
  if (unsubItems) { unsubItems(); unsubItems = null; }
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
      renderAll();
    },
    (err) => {
      state.lastError = 'Chyba pri načítaní položiek zo skladu.';
      renderBanners();
      try { handleFirestoreError(err, OperationType.LIST, `storages/${storageId}/items`); } catch {}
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
      state.items = [];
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
  const q = f.search.trim().toLowerCase();

  let list = state.items.filter((item) => {
    if (f.category !== 'all' && item.category !== f.category) return false;
    if (f.boxId !== 'all' && item.boxId !== f.boxId) return false;
    if (f.material !== 'all' && (item.material || '') !== f.material) return false;
    if (f.thread === '__low__') {
      if ((Number(item.qty) || 0) > (Number(item.minQty) || 0)) return false;
    } else if (f.thread !== 'all') {
      const target = f.thread.toLowerCase().replace(',', '.');
      const hay = `${item.threadSize || ''} ${item.diameterMm || ''}`.toLowerCase().replace(',', '.');
      if (!hay.includes(target)) return false;
    }
    if (q) {
      const box = getBoxById(item.boxId);
      const hay = [
        item.name,
        item.threadSize,
        item.standard,
        item.headType,
        item.driveType,
        item.material,
        item.finish,
        item.boxCode,
        box?.code,
        box?.name,
        box?.zone,
        item.notes
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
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

function renderPillsAndSelects() {
  const catCounts = { all: state.items.length };
  state.items.forEach((i) => { catCounts[i.category] = (catCounts[i.category] || 0) + 1; });

  document.getElementById('category-pills').innerHTML = CATEGORIES.map(
    (c) => `<button type="button" data-cat="${c.id}" class="pill ${state.filters.category === c.id ? 'active' : ''}">${escapeHtml(c.label)} <span class="pill-count dim-num">(${catCounts[c.id] || 0})</span></button>`
  ).join('');

  const lowCount = state.items.filter((i) => (Number(i.qty) || 0) <= (Number(i.minQty) || 0)).length;
  document.getElementById('thread-pills').innerHTML = [
    `<button type="button" data-thread="all" class="pill ${state.filters.thread === 'all' ? 'active' : ''}">Všetky rozmery</button>`,
    `<button type="button" data-thread="__low__" class="pill pill-warn ${state.filters.thread === '__low__' ? 'active' : ''}">Dochádza (${lowCount})</button>`,
    ...THREAD_PRESETS.map(
      (t) => `<button type="button" data-thread="${escapeHtml(t)}" class="pill mono ${state.filters.thread === t ? 'active' : ''}">${escapeHtml(t)}</button>`
    )
  ].join('');

  document.getElementById('filter-box').innerHTML = [
    `<option value="all">Všetky boxy</option>`,
    ...state.boxes.map((b) => `<option value="${escapeHtml(b.id)}" ${state.filters.boxId === b.id ? 'selected' : ''}>${escapeHtml(b.code)} — ${escapeHtml(b.name)}</option>`)
  ].join('');

  const materials = Array.from(new Set(state.items.map((i) => i.material).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'sk'));
  document.getElementById('filter-material').innerHTML = [
    `<option value="all">Všetky materiály</option>`,
    ...materials.map((m) => `<option value="${escapeHtml(m)}" ${state.filters.material === m ? 'selected' : ''}>${escapeHtml(m)}</option>`)
  ].join('');

  ['table', 'boxes', 'cards'].forEach((v) => {
    const btn = document.getElementById(`view-${v}`);
    const active = state.view === v;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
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
          ${item.photo ? `<img src="${escapeHtml(item.photo)}" alt="" loading="lazy" decoding="async" />` : categorySvg(item.category, 24)}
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

  const allFiltered = getFilteredItems();
  const visible = allFiltered.slice(0, state.visibleCount);
  const totalPieces = allFiltered.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  summary.textContent = `Zobrazených ${visible.length} z ${allFiltered.length} položiek · ${totalPieces} ks`;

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

  if (allFiltered.length === 0) {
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
        <span class="subtitle dim-num">${allFiltered.length} pol. · ${totalPieces} ks</span>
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
                      <div class="subtitle">${escapeHtml(getCategoryLabel(item.category))}${box?.zone ? ` · ${escapeHtml(box.zone)}` : ''}</div>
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

  if (allFiltered.length > visible.length) {
    const remaining = allFiltered.length - visible.length;
    html += `
      <div class="load-more-wrap">
        <button id="btn-load-more" type="button" class="btn btn-secondary">
          Načítať ďalšie (${Math.min(PAGE_SIZE, remaining)} z ${remaining})
        </button>
      </div>
    `;
  }

  container.innerHTML = html;
  bindContentEvents(container);
}

function bindContentEvents(container) {
  container.querySelectorAll('[data-stop-prop]').forEach((el) => {
    el.addEventListener('click', (e) => e.stopPropagation());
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
  const moreBtn = container.querySelector('#btn-load-more');
  if (moreBtn) {
    moreBtn.addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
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
      state.filters.category = btn.dataset.cat;
      state.visibleCount = PAGE_SIZE;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
  document.querySelectorAll('[data-thread]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filters.thread = btn.dataset.thread;
      state.visibleCount = PAGE_SIZE;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });
}

function resetFilters() {
  state.filters = { search: '', category: 'all', thread: 'all', boxId: 'all', material: 'all', sort: 'box' };
  state.visibleCount = PAGE_SIZE;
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

function populateBoxSelect(selectedId = '') {
  const sel = document.getElementById('field-box');
  sel.innerHTML = [
    `<option value="">— Bez boxu —</option>`,
    ...state.boxes.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${escapeHtml(b.code)} — ${escapeHtml(b.name)}</option>`)
  ].join('');
}

function prepareItemModalForm(item = null) {
  cancelActiveAiRequest();
  document.getElementById('item-form').reset();
  document.getElementById('modal-item-title').textContent = item ? 'Upraviť položku' : 'Pridať položku';
  document.getElementById('field-id').value = item?.id || '';
  document.getElementById('field-category').value = item?.category || 'skrutka';
  document.getElementById('field-name').value = item?.name || '';
  document.getElementById('field-thread').value = item?.threadSize || '';
  document.getElementById('field-diameter').value = item?.diameterMm ?? '';
  document.getElementById('field-length').value = item?.lengthMm ?? '';
  document.getElementById('field-head').value = item?.headType || '';
  document.getElementById('field-drive').value = item?.driveType || '';
  document.getElementById('field-standard').value = item?.standard || '';
  document.getElementById('field-material').value = item?.material || '';
  document.getElementById('field-finish').value = item?.finish || '';
  document.getElementById('field-qty').value = item?.qty ?? 0;
  document.getElementById('field-min-qty').value = item?.minQty ?? 10;
  document.getElementById('field-notes').value = item?.notes || '';
  document.getElementById('ai-hint-input').value = '';
  populateBoxSelect(item?.boxId || '');

  state.currentPhoto = item?.photo || '';
  state.currentAiImage = item?.photo
    ? {
        base64: item.photo.includes(',') ? item.photo.split(',')[1] : item.photo,
        mimeType: item.photo.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/webp'
      }
    : null;
  updatePhotoPreview(state.currentPhoto, '');
  setAiBadge('', '');
  clearAiCatalogMatch();
  document.getElementById('btn-delete-item').classList.toggle('hidden', !item);
  renderTemplatePresets(document.getElementById('field-category').value);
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
    if (data.name) document.getElementById('field-name').value = data.name;
    if (data.threadSize) document.getElementById('field-thread').value = data.threadSize;
    if (data.diameterMm) document.getElementById('field-diameter').value = data.diameterMm;
    if (data.lengthMm) document.getElementById('field-length').value = data.lengthMm;
    if (data.headType) document.getElementById('field-head').value = data.headType;
    if (data.driveType) document.getElementById('field-drive').value = data.driveType;
    if (data.material) document.getElementById('field-material').value = data.material;
    if (data.finish) document.getElementById('field-finish').value = data.finish;
    if (data.standard) document.getElementById('field-standard').value = data.standard;
    if (data.estimatedCount && Number(document.getElementById('field-qty').value) === 0) {
      document.getElementById('field-qty').value = data.estimatedCount;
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
    state.currentPhoto = thumb.dataUrl;
    state.currentAiImage = ai;
    updatePhotoPreview(thumb.dataUrl, 'Odosielam ostrý náhľad na AI rozpoznávanie…');
  } catch (err) {
    setAiBadge('', '');
    showToast(err.message || 'Chyba pri spracovaní fotky.', true);
    return;
  }

  await runAiIdentify();
}

async function openBoxesModal() {
  if (!(await requireSignedIn())) return;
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
          <button type="button" class="btn btn-danger btn-sm" data-delete-box="${escapeHtml(b.id)}">Zmazať</button>
        </div>
      `;
    })
    .join('');

  el.querySelectorAll('[data-delete-box]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Zmazať tento box? Položky zostanú v sklade bez boxu.')) return;
      try {
        await deleteDoc(doc(db, 'storages', state.activeStorageId, 'boxes', btn.dataset.deleteBox));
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
  const headers = ['Box', 'Zóna', 'Druh', 'Názov', 'Závit', 'Priemer (mm)', 'Dĺžka (mm)', 'Hlava', 'Drážka', 'Norma', 'Materiál', 'Povrch', 'Ks', 'Min. ks', 'Poznámka'];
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
      i.qty ?? 0,
      i.minQty ?? 0,
      i.notes || ''
    ].map(esc).join(';');
  });
  const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `boxy-sklad-${new Date().toISOString().slice(0, 10)}.csv`);
  showToast('Tabuľka CSV bola exportovaná.');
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
      <thead><tr><th>Box</th><th>Názov</th><th>Rozmer / norma</th><th>Hlava / drážka</th><th>Materiál</th><th>Ks</th><th>Poznámka</th></tr></thead>
      <tbody>
        ${items.map((i) => {
          const box = getBoxById(i.boxId);
          return `<tr>
            <td class="mono"><strong>${escapeHtml(box?.code || i.boxCode || '—')}</strong>${box?.zone ? `<div class="sub">${escapeHtml(box.zone)}</div>` : ''}</td>
            <td><strong>${escapeHtml(i.name)}</strong><div class="sub">${escapeHtml(getCategoryLabel(i.category))}</div></td>
            <td class="mono">${escapeHtml(formatSpec(i))}</td>
            <td>${escapeHtml([i.headType, i.driveType].filter(Boolean).join(' · '))}</td>
            <td>${escapeHtml([i.material, i.finish].filter(Boolean).join(' / '))}</td>
            <td class="mono"><strong>${i.qty} ks</strong></td>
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

function renderTemplatePresets(category) {
  const container = document.getElementById('template-presets');
  if (!container) return;
  const templates = ITEM_TEMPLATES[category] || [];
  container.innerHTML = templates
    .map(
      (t, idx) => `<button type="button" class="preset-chip preset-chip-accent" data-tpl-idx="${idx}">${escapeHtml(t.label)}</button>`
    )
    .join('');

  container.querySelectorAll('[data-tpl-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = templates[Number(btn.dataset.tplIdx)];
      if (!tpl) return;
      if (tpl.name) document.getElementById('field-name').value = tpl.name;
      if (tpl.headType !== undefined) document.getElementById('field-head').value = tpl.headType;
      if (tpl.driveType !== undefined) document.getElementById('field-drive').value = tpl.driveType;
      if (tpl.standard !== undefined) document.getElementById('field-standard').value = tpl.standard;
      if (tpl.material !== undefined) document.getElementById('field-material').value = tpl.material;
      if (tpl.finish !== undefined) document.getElementById('field-finish').value = tpl.finish;
      showToast(`Šablóna „${tpl.label}“ aplikovaná.`);
    });
  });
}

function fillQuickChips(containerId, targetInputId, values, formatLabel = (v) => String(v)) {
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
        input.focus();
      }
    });
  });
}

function populateDatalists() {
  document.getElementById('field-category').innerHTML = ITEM_CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');
  document.getElementById('head-list').innerHTML = HEAD_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('drive-list').innerHTML = DRIVE_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('material-list').innerHTML = MATERIAL_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');
  document.getElementById('finish-list').innerHTML = FINISH_SUGGESTIONS.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');

  fillQuickChips('thread-quick-chips', 'field-thread', THREAD_PRESETS);
  fillQuickChips('length-quick-chips', 'field-length', LENGTH_PRESETS);
  fillQuickChips('head-quick-chips', 'field-head', HEAD_SUGGESTIONS.slice(0, 5));
  fillQuickChips('drive-quick-chips', 'field-drive', ['TX20', 'TX25', 'PZ2', 'PH2', 'Imbus', 'Kľúč 8', 'Kľúč 10', 'Kľúč 13', 'Kľúč 17']);
  fillQuickChips('material-quick-chips', 'field-material', MATERIAL_SUGGESTIONS.slice(0, 5));
  fillQuickChips('finish-quick-chips', 'field-finish', ['Zinok biely', 'Zinok žltý', 'Čiernená', 'Bez úpravy', 'Fosfátovaná (sadrokartón)'], (v) => v.replace(' (sadrokartón)', ''));
  fillQuickChips('qty-quick-chips', 'field-qty', QTY_PRESETS);

  document.getElementById('field-category').addEventListener('change', (e) => {
    renderTemplatePresets(e.target.value);
  });
}

function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replaceAll('×', 'x')
    .replaceAll(',', '.')
    .replace(/\s+/g, '');
}

function findBestCatalogMatch(rItem) {
  const rThread = normalizeKey(rItem.threadSize);
  const rStd = normalizeKey(rItem.standard);
  const rDrive = normalizeKey(rItem.driveType);
  const rTokens = String(`${rItem.name || ''} ${rItem.rawText || ''}`)
    .toLowerCase()
    .split(/[^a-z0-9áäčďéíĺľňóôŕšťúýž]+/i)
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

    const cText = `${cat.name || ''} ${cat.material || ''} ${cat.finish || ''}`.toLowerCase();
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

  ['table', 'boxes', 'cards'].forEach((v) => {
    document.getElementById(`view-${v}`).addEventListener('click', () => {
      state.view = v;
      renderPillsAndSelects();
      renderContent();
      bindPillEvents();
    });
  });

  document.getElementById('btn-toggle-filters').addEventListener('click', () => {
    state.filtersOpen = !state.filtersOpen;
    document.getElementById('advanced-filters').classList.toggle('hidden', !state.filtersOpen);
  });
  document.getElementById('btn-reset-filters').addEventListener('click', resetFilters);

  let searchTimer;
  document.getElementById('search-input').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    state.visibleCount = PAGE_SIZE;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderContent, 120);
  });
  document.getElementById('filter-box').addEventListener('change', (e) => { state.filters.boxId = e.target.value; state.visibleCount = PAGE_SIZE; renderContent(); });
  document.getElementById('filter-material').addEventListener('change', (e) => { state.filters.material = e.target.value; state.visibleCount = PAGE_SIZE; renderContent(); });
  document.getElementById('filter-sort').addEventListener('change', (e) => { state.filters.sort = e.target.value; renderContent(); });

  // Photo & AI
  document.getElementById('field-photo-camera').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handlePhotoAndIdentify(f);
  });
  document.getElementById('field-photo-gallery').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handlePhotoAndIdentify(f);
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
    state.currentPhoto = '';
    state.currentAiImage = null;
    setAiBadge('', '');
    clearAiCatalogMatch();
    updatePhotoPreview('', '');
  });

  // Save item
  document.getElementById('item-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = await requireSignedIn();
    if (!user || !state.activeStorageId) return;

    const id = document.getElementById('field-id').value.trim();
    const boxId = document.getElementById('field-box').value;
    const box = getBoxById(boxId);
    const now = Date.now();
    const diam = document.getElementById('field-diameter').value;
    const len = document.getElementById('field-length').value;

    const payload = {
      category: document.getElementById('field-category').value,
      name: document.getElementById('field-name').value.trim(),
      threadSize: document.getElementById('field-thread').value.trim(),
      diameterMm: diam !== '' ? Number(diam) : null,
      lengthMm: len !== '' ? Number(len) : null,
      headType: document.getElementById('field-head').value.trim(),
      driveType: document.getElementById('field-drive').value.trim(),
      standard: document.getElementById('field-standard').value.trim(),
      material: document.getElementById('field-material').value.trim(),
      finish: document.getElementById('field-finish').value.trim(),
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
        const existing = state.items.find((i) => i.id === id);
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

  // Add box
  document.getElementById('box-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = await requireSignedIn();
    if (!user || !state.activeStorageId) return;
    const code = document.getElementById('box-code').value.trim().toUpperCase();
    const name = document.getElementById('box-name').value.trim();
    const zone = document.getElementById('box-zone').value.trim();
    const color = document.getElementById('box-color').value || '#1d4ed8';
    try {
      await addDoc(collection(db, 'storages', state.activeStorageId, 'boxes'), {
        code, name, zone, color, notes: '', createdByUid: user.uid, createdAt: Date.now()
      });
      document.getElementById('box-form').reset();
      document.getElementById('box-color').value = color;
      showToast(`Box ${code} pridaný.`);
      setTimeout(renderBoxesList, 120);
    } catch {
      showToast('Nepodarilo sa pridať box.', true);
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
}

if (!redirected) {
  populateDatalists();
  bindEvents();
  startAuthListener();
}
