import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let APP_VERSION = process.env.APP_VERSION || '1.0.0';
try {
  const pkg = JSON.parse(await fs.readFile(path.join(__dirname, 'package.json'), 'utf8'));
  if (pkg.version) APP_VERSION = pkg.version;
} catch {
  // keep default
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);

const ALLOWED_STATIC_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/manifest.webmanifest', 'public/manifest.webmanifest'],
  ['/icon.svg', 'public/icon.svg'],
  ['/firebase-applet-config.json', 'firebase-applet-config.json'],
  ['/src/style.css', 'src/style.css'],
  ['/src/firebase.js', 'src/firebase.js'],
  ['/src/schema.js', 'src/schema.js'],
  ['/src/main.js', 'src/main.js']
]);

let cachedProjectId = process.env.FIREBASE_PROJECT_ID || '';
async function getProjectId() {
  if (cachedProjectId) return cachedProjectId;
  try {
    const cfg = JSON.parse(
      await fs.readFile(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
    );
    if (cfg.projectId) cachedProjectId = cfg.projectId;
  } catch {
    // config may not exist yet in local scaffolding
  }
  return cachedProjectId;
}

// Cached Google public X.509 certs for Firebase Auth ID token verification
let certCache = null;
async function getGooglePublicCerts() {
  const now = Date.now();
  if (certCache && now < certCache.expiresAt) return certCache.certs;
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) throw new Error('Failed to fetch auth certificates.');
  const certs = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/i);
  const ttlMs = (m ? Number(m[1]) : 3600) * 1000;
  certCache = { certs, expiresAt: now + Math.max(60_000, ttlMs) };
  return certs;
}

function b64urlToBuf(input) {
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

async function verifyFirebaseIdToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const projectId = await getProjectId();
  if (!projectId) return null;

  try {
    const [hB64, pB64, sB64] = parts;
    const header = JSON.parse(b64urlToBuf(hB64).toString('utf8'));
    if (header.alg !== 'RS256' || !header.kid) return null;
    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hB64}.${pB64}`);
    verifier.end();
    if (!verifier.verify(cert, b64urlToBuf(sB64))) return null;

    const payload = JSON.parse(b64urlToBuf(pB64).toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      (typeof payload.iat === 'number' && payload.iat > nowSec + 300)
    ) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

// Per-user rate limit: 20 identifications / minute
const idBuckets = new Map();
function checkRateLimit(uid) {
  const now = Date.now();
  const recent = (idBuckets.get(uid) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) {
    idBuckets.set(uid, recent);
    return false;
  }
  recent.push(now);
  idBuckets.set(uid, recent);
  return true;
}

function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

const IDENTIFY_PROMPT = `Si expert na spojovací materiál (skrutky, matice, podložky, hmoždinky, kotvy, klince, závitové tyče, nity).
Analyzuj fotografiu a vráť VÝHRADNE platný JSON podľa schémy:
{
  "category": "skrutka" | "matica" | "podlozka" | "hmozdinka" | "ine",
  "name": "stručný slovenský názov (napr. Skrutka do dreva zápustná PZ, Matica samoisťovacia, Hmoždinka univerzálna)",
  "threadSize": "napr. M6, M8, 4x40, 6x30, 8x50 alebo prázdny reťazec",
  "diameterMm": číslo alebo null,
  "lengthMm": číslo alebo null,
  "headType": "napr. Šesťhranná, Zápustná, Polguľatá, Valcová, alebo prázdny reťazec",
  "driveType": "napr. TX20, PZ2, PH2, Imbus, Plochý, Kľúč 10, alebo prázdny reťazec",
  "material": "napr. Oceľ, Nerez A2, Mosadz, Plast/Nylon, alebo prázdny reťazec",
  "finish": "napr. Zinok biely, Zinok žltý, Čiernená, Bez úpravy, alebo prázdny reťazec",
  "standard": "napr. DIN 933, DIN 934, DIN 125, DIN 985, alebo prázdny reťazec",
  "estimatedCount": celé číslo (odhad počtu kusov na fotke, min 1),
  "confidence": "high" | "medium" | "low",
  "notes": "krátka praktická poznámka po slovensky (tip na overenie rozmeru, použitie)"
}
Nevymýšľaj si presný rozmer, ak na fotke nie je vidieť mierka/obal — vtedy daj confidence "low" alebo "medium" a uveď to v notes.`;

async function handleIdentify(req, res) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre rozpoznávanie z fotky sa najprv prihlás.' });
    return;
  }
  if (!checkRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(res, 503, {
      error: 'AI rozpoznávanie ešte nie je nakonfigurované (chýba GEMINI_API_KEY).'
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
      error: err.message === 'PAYLOAD_TOO_LARGE' ? 'Fotka je príliš veľká.' : 'Neplatná požiadavka.'
    });
    return;
  }

  const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const mimeType =
    typeof body?.mimeType === 'string' && /^image\/(jpeg|jpg|png|webp)$/i.test(body.mimeType)
      ? body.mimeType.toLowerCase().replace('image/jpg', 'image/jpeg')
      : 'image/webp';

  if (imageBase64.length < 100) {
    sendJson(res, 400, { error: 'Chýba platná fotografia.' });
    return;
  }

  const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  try {
    const apiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: IDENTIFY_PROMPT },
                { inline_data: { mime_type: mimeType, data: rawBase64 } }
              ]
            }
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2
          }
        })
      }
    );

    const apiJson = await apiRes.json();
    if (!apiRes.ok) {
      const msg = apiJson?.error?.message || 'Chyba AI služby.';
      sendJson(res, 502, { error: `Rozpoznávanie zlyhalo: ${msg}` });
      return;
    }

    const text = apiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      sendJson(res, 502, { error: 'AI nevrátila rozpoznaný výsledok. Skús ostrejšiu fotku.' });
      return;
    }

    const parsed = JSON.parse(text);
    const allowedCats = new Set(['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']);
    const result = {
      category: allowedCats.has(parsed.category) ? parsed.category : 'ine',
      name: String(parsed.name || '').slice(0, 120),
      threadSize: String(parsed.threadSize || '').slice(0, 40),
      diameterMm: Number.isFinite(Number(parsed.diameterMm)) && Number(parsed.diameterMm) > 0 ? Number(parsed.diameterMm) : null,
      lengthMm: Number.isFinite(Number(parsed.lengthMm)) && Number(parsed.lengthMm) > 0 ? Number(parsed.lengthMm) : null,
      headType: String(parsed.headType || '').slice(0, 60),
      driveType: String(parsed.driveType || '').slice(0, 40),
      material: String(parsed.material || '').slice(0, 60),
      finish: String(parsed.finish || '').slice(0, 60),
      standard: String(parsed.standard || '').slice(0, 40),
      estimatedCount: Math.max(1, Math.min(10000, Math.round(Number(parsed.estimatedCount) || 1))),
      confidence: ['high', 'medium', 'low'].includes(parsed.confidence) ? parsed.confidence : 'medium',
      notes: String(parsed.notes || '').slice(0, 300)
    };
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, 502, {
      error: `Nepodarilo sa spracovať fotografiu: ${err instanceof Error ? err.message : 'neznáma chyba'}`
    });
  }
}

const RECEIPT_PROMPT = `Si expert na čítanie pokladničných bločkov a faktúr zo železiarstva / hobby marketov (Hornbach, OBI, Bauhaus, Merkury Market, atď.).
Extrahuj z fotografie VŠETKY položky, ktoré súvisia so spojovacím materiálom (skrutky, vruty, matice, podložky, hmoždinky, kotvy, závitové tyče, klince, nity, spony).
Nesúvisiace položky (napr. farba, štetec, lepidlo, taška, nápoje) preskoč.
Vráť VÝHRADNE platný JSON podľa schémy:
{
  "store": "názov obchodu alebo prázdny reťazec",
  "date": "YYYY-MM-DD alebo prázdny reťazec",
  "items": [
    {
      "rawText": "presný riadok z bločku",
      "category": "skrutka" | "matica" | "podlozka" | "hmozdinka" | "ine",
      "name": "čistý slovenský názov položky",
      "threadSize": "napr. M6, M8, 4x40, 6x30, 8x50 alebo prázdny reťazec",
      "diameterMm": číslo alebo null,
      "lengthMm": číslo alebo null,
      "headType": "napr. Zápustná, Šesťhranná alebo prázdny reťazec",
      "driveType": "napr. TX20, PZ2, PH2, Imbus alebo prázdny reťazec",
      "material": "napr. Oceľ, Nerez A2, Mosadz, Plast / Nylon alebo prázdny reťazec",
      "finish": "napr. Zinok biely, Zinok žltý alebo prázdny reťazec",
      "standard": "napr. DIN 933, DIN 934, DIN 125 alebo prázdny reťazec",
      "qty": celé číslo kusov (ak je balenie po 100 ks a kúpené 2 balenia, vráť 200; ak nevieš počet kusov v balení, vráť počet balení ako qty),
      "totalPriceEur": číslo alebo null
    }
  ]
}
Ak na bločku nie je žiadny spojovací materiál, vráť prázdne pole "items": [].`;

async function handleScanReceipt(req, res) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre skenovanie bločku sa najprv prihlás.' });
    return;
  }
  if (!checkRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(res, 503, { error: 'AI skenovanie nie je nakonfigurované (chýba GEMINI_API_KEY).' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
      error: err.message === 'PAYLOAD_TOO_LARGE' ? 'Fotka je príliš veľká.' : 'Neplatná požiadavka.'
    });
    return;
  }

  const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const mimeType =
    typeof body?.mimeType === 'string' && /^image\/(jpeg|jpg|png|webp)$/i.test(body.mimeType)
      ? body.mimeType.toLowerCase().replace('image/jpg', 'image/jpeg')
      : 'image/webp';

  if (imageBase64.length < 100) {
    sendJson(res, 400, { error: 'Chýba platná fotografia bločku.' });
    return;
  }

  const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  try {
    const apiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: RECEIPT_PROMPT },
                { inline_data: { mime_type: mimeType, data: rawBase64 } }
              ]
            }
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1
          }
        })
      }
    );

    const apiJson = await apiRes.json();
    if (!apiRes.ok) {
      sendJson(res, 502, { error: `Skenovanie bločku zlyhalo: ${apiJson?.error?.message || 'Chyba AI služby.'}` });
      return;
    }

    const text = apiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      sendJson(res, 502, { error: 'AI nevrátila žiadne dáta z bločku. Skús ostrejšiu fotku.' });
      return;
    }

    const parsed = JSON.parse(text);
    const allowedCats = new Set(['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']);
    const items = Array.isArray(parsed.items)
      ? parsed.items.slice(0, 50).map((it) => ({
          rawText: String(it.rawText || '').slice(0, 160),
          category: allowedCats.has(it.category) ? it.category : 'ine',
          name: String(it.name || 'Spojovací materiál').slice(0, 120),
          threadSize: String(it.threadSize || '').slice(0, 40),
          diameterMm: Number.isFinite(Number(it.diameterMm)) && Number(it.diameterMm) > 0 ? Number(it.diameterMm) : null,
          lengthMm: Number.isFinite(Number(it.lengthMm)) && Number(it.lengthMm) > 0 ? Number(it.lengthMm) : null,
          headType: String(it.headType || '').slice(0, 60),
          driveType: String(it.driveType || '').slice(0, 40),
          material: String(it.material || '').slice(0, 60),
          finish: String(it.finish || '').slice(0, 60),
          standard: String(it.standard || '').slice(0, 40),
          qty: Math.max(1, Math.min(100000, Math.round(Number(it.qty) || 1))),
          totalPriceEur: Number.isFinite(Number(it.totalPriceEur)) && Number(it.totalPriceEur) >= 0 ? Number(it.totalPriceEur) : null
        }))
      : [];

    sendJson(res, 200, {
      store: String(parsed.store || '').slice(0, 80),
      date: String(parsed.date || '').slice(0, 20),
      items
    });
  } catch (err) {
    sendJson(res, 502, {
      error: `Nepodarilo sa spracovať bloček: ${err instanceof Error ? err.message : 'neznáma chyba'}`
    });
  }
}

function setCommonHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
}

const server = http.createServer(async (req, res) => {
  setCommonHeaders(res);
  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = reqUrl.pathname;

  if (pathname === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
    sendJson(res, 200, { status: 'ok', version: APP_VERSION });
    return;
  }

  if (pathname === '/api/identify' && req.method === 'POST') {
    await handleIdentify(req, res);
    return;
  }

  if (pathname === '/api/scan-receipt' && req.method === 'POST') {
    await handleScanReceipt(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const relFile = ALLOWED_STATIC_FILES.get(pathname);
  if (!relFile && path.extname(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const targetRel = relFile || 'index.html';
  const fullPath = path.join(__dirname, targetRel);
  const ext = path.extname(fullPath);

  try {
    const content = await fs.readFile(fullPath);
    const etag = `"${crypto.createHash('sha1').update(content).digest('hex').slice(0, 16)}"`;
    const isMutable = ext === '.html' || ext === '.webmanifest' || ext === '.json';
    const hasVersion = reqUrl.searchParams.has('v');
    const cacheControl = isMutable
      ? 'no-cache'
      : hasVersion
        ? 'public, max-age=86400'
        : 'public, max-age=300, must-revalidate';

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
      res.end();
      return;
    }

    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      ETag: etag,
      Vary: 'Accept-Encoding'
    };

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const shouldGzip =
      COMPRESSIBLE_EXTS.has(ext) && content.length > 512 && acceptEncoding.includes('gzip');

    if (shouldGzip) {
      const zipped = gzipSync(content, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(zipped.length);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : zipped);
    } else {
      headers['Content-Length'] = String(content.length);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : content);
    }
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
server.listen(port, host, () => {
  console.log(`BoxySklad server listening on http://localhost:${port}`);
});
