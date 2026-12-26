export const APP_VERSION = '1.0.0';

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

export function compressPhotoForFirestore(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Chyba pri čítaní súboru'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Neplatný obrázok'));
      img.onload = () => {
        const MAX_SIDE = 960;
        let { width, height } = img;
        if (width > MAX_SIDE || height > MAX_SIDE) {
          if (width >= height) {
            height = Math.round((height * MAX_SIDE) / width);
            width = MAX_SIDE;
          } else {
            width = Math.round((width * MAX_SIDE) / height);
            height = MAX_SIDE;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        let quality = 0.76;
        let mime = 'image/webp';
        let dataUrl = canvas.toDataURL(mime, quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          mime = 'image/jpeg';
          quality = 0.74;
          dataUrl = canvas.toDataURL(mime, quality);
        }
        while (dataUrl.length > 220000 && quality > 0.35) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL(mime, quality);
        }
        if (dataUrl.length > 240000) {
          reject(new Error('Fotka je príliš veľká aj po zmenšení.'));
          return;
        }
        resolve({ dataUrl, mimeType: mime, base64: dataUrl.split(',')[1] || '' });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
