export const APP_VERSION = '1.3.0';

export const CATEGORIES = [
  { id: 'all', label: 'Všetko' },
  { id: 'skrutka', label: 'Skrutky' },
  { id: 'matica', label: 'Matice' },
  { id: 'podlozka', label: 'Podložky' },
  { id: 'hmozdinka', label: 'Hmoždinky' },
  { id: 'ine', label: 'Iné' }
];

export const ITEM_CATEGORIES = CATEGORIES.filter((c) => c.id !== 'all');

export const THREAD_PRESETS = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', '3,5×', '4×', '5×', '6×', '8×'];

export const LENGTH_PRESETS = [10, 16, 20, 25, 30, 35, 40, 50, 60, 80, 100, 120];

export const QTY_PRESETS = [10, 25, 50, 100, 200, 500];

export const ITEM_TEMPLATES = {
  skrutka: [
    { label: 'Do dreva PZ', name: 'Skrutka do dreva zápustná PZ', headType: 'Zápustná', driveType: 'PZ2', material: 'Oceľ', finish: 'Zinok žltý' },
    { label: 'Do dreva TX', name: 'Skrutka do dreva zápustná TX', headType: 'Zápustná', driveType: 'TX20', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'DIN 933 (6-hran)', name: 'Skrutka šesťhranná plný závit', headType: 'Šesťhranná', driveType: 'Kľúč 10', standard: 'DIN 933', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'DIN 912 (Imbus)', name: 'Skrutka valcová s vnútorným šesťhranom', headType: 'Valcová', driveType: 'Imbus', standard: 'DIN 912', material: 'Nerez A2', finish: 'Bez úpravy' },
    { label: 'Samorezná', name: 'Skrutka samorezná do kovu', headType: 'Polguľatá', driveType: 'PH2', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Sadrokartón', name: 'Skrutka do sadrokartónu', headType: 'Zápustná', driveType: 'PH2', material: 'Oceľ', finish: 'Fosfátovaná (sadrokartón)' }
  ],
  matica: [
    { label: 'DIN 934 (6-hran)', name: 'Matica šesťhranná', standard: 'DIN 934', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'DIN 985 (Samoisť.)', name: 'Matica samoisťovacia s vložkou', standard: 'DIN 985', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Krídlová', name: 'Matica krídlová', standard: 'DIN 315', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Slepá (DIN 1587)', name: 'Matica slepá (klobúková)', standard: 'DIN 1587', material: 'Nerez A2', finish: 'Bez úpravy' },
    { label: 'Spojovacia / predĺž.', name: 'Matica spojovacia predĺžená', standard: 'DIN 6334', material: 'Oceľ', finish: 'Zinok biely' }
  ],
  podlozka: [
    { label: 'DIN 125 (Plochá)', name: 'Podložka plochá', standard: 'DIN 125', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'DIN 9021 (Široká)', name: 'Podložka karosárska široká', standard: 'DIN 9021', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'DIN 127 (Pérová)', name: 'Podložka pérová', standard: 'DIN 127', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Zúbkovaná', name: 'Podložka vejárová zúbkovaná', standard: 'DIN 6798', material: 'Oceľ', finish: 'Zinok biely' }
  ],
  hmozdinka: [
    { label: 'Univerzálna', name: 'Hmoždinka univerzálna', material: 'Plast / Nylon' },
    { label: 'Sadrokartón', name: 'Hmoždinka do sadrokartónu', material: 'Kov (duté steny)' },
    { label: 'Natĺkacia', name: 'Hmoždinka natĺkacia', material: 'Plast / Nylon' },
    { label: 'Rámová', name: 'Hmoždinka rámová predĺžená', material: 'Plast / Nylon' },
    { label: 'Chemická kotva', name: 'Chemická kotva / sitko', material: 'Oceľ' }
  ],
  ine: [
    { label: 'Závitová tyč', name: 'Závitová tyč DIN 975', standard: 'DIN 975', material: 'Oceľ', finish: 'Zinok biely' },
    { label: 'Kliniec', name: 'Kliniec stavebný', material: 'Oceľ', finish: 'Bez úpravy' },
    { label: 'Trhací nit', name: 'Trhací nit Al/oceľ', material: 'Hliník', finish: 'Bez úpravy' },
    { label: 'Spona / objímka', name: 'Spona hadicová / káblová', material: 'Oceľ', finish: 'Zinok biely' }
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

export const FINISH_SUGGESTIONS = [
  'Zinok biely',
  'Zinok žltý',
  'Čiernená',
  'Bez úpravy',
  'Pozinkovaná žiarovo',
  'Fosfátovaná (sadrokartón)'
];

export const HEAD_SUGGESTIONS = [
  'Šesťhranná',
  'Zápustná',
  'Polguľatá',
  'Valcová',
  'Taniérova',
  'Šošovková',
  'Bez hlavy (červík)'
];

export const DRIVE_SUGGESTIONS = [
  'TX15',
  'TX20',
  'TX25',
  'TX30',
  'PZ1',
  'PZ2',
  'PZ3',
  'PH1',
  'PH2',
  'Imbus',
  'Plochý',
  'Kľúč 7',
  'Kľúč 8',
  'Kľúč 10',
  'Kľúč 13',
  'Kľúč 17'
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
