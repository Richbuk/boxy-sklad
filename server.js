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
  ['/src/csvImport.js', 'src/csvImport.js'],
  ['/src/catalog.js', 'src/catalog.js'],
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

// Per-user rate limit for image proxy fetches (higher limit for batch catalog photo sync)
const imgProxyBuckets = new Map();
function checkImageProxyRateLimit(uid) {
  const now = Date.now();
  const recent = (imgProxyBuckets.get(uid) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 60) {
    imgProxyBuckets.set(uid, recent);
    return false;
  }
  recent.push(now);
  imgProxyBuckets.set(uid, recent);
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

// Adaptive 90s cooldown for temporarily congested models (503 / timeout / 429)
const modelCooldownUntil = new Map();
const COOLDOWN_MS = 90_000;

function buildModelChain() {
  const primary = (process.env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
  const chain = [primary, 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
  return Array.from(new Set(chain.filter(Boolean)));
}

function supportsZeroThinking(model) {
  if (/lite|omni|gemma/i.test(model)) return false;
  return /^gemini-(2\.5|3|flash)/i.test(model);
}

function cleanJsonText(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

async function callGeminiParts({
  apiKey,
  parts,
  responseSchema,
  temperature = 0.1,
  timeoutMs = 7000,
  maxOutputTokens = 1024
}) {
  const now = Date.now();
  const fullChain = buildModelChain();
  const healthy = fullChain.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  const candidates = healthy.length > 0 ? healthy : ['gemini-3.5-flash-lite', fullChain[0]];
  let lastError = 'AI služba je dočasne vyťažená.';

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const isLast = i === candidates.length - 1;
    const attemptTimeout = isLast ? Math.max(timeoutMs, 10_000) : timeoutMs;
    const useZeroThinking = supportsZeroThinking(model);

    const makeBody = (withThinking) =>
      JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(responseSchema ? { responseSchema } : {}),
          temperature,
          maxOutputTokens,
          ...(withThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
        }
      });

    const t0 = Date.now();
    try {
      let apiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(attemptTimeout),
          body: makeBody(useZeroThinking)
        }
      );

      if (apiRes.status === 400 && useZeroThinking) {
        apiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(attemptTimeout),
            body: makeBody(false)
          }
        );
      }

      const apiJson = await apiRes.json();
      if (!apiRes.ok) {
        const msg = apiJson?.error?.message || `HTTP ${apiRes.status}`;
        lastError = msg;
        if (apiRes.status === 503 || apiRes.status === 429 || apiRes.status >= 500) {
          modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
          continue;
        }
        if (!isLast) continue;
        throw new Error(msg);
      }

      const respParts = apiJson?.candidates?.[0]?.content?.parts || [];
      const textPart = respParts.find((p) => typeof p?.text === 'string' && !p.thought) || respParts[0];
      const rawText = textPart?.text || '';
      if (!rawText) {
        lastError = 'Model nevrátil žiadny text.';
        continue;
      }
      const parsed = JSON.parse(cleanJsonText(rawText));
      return { parsed, modelUsed: model, elapsedMs: Date.now() - t0 };
    } catch (err) {
      lastError = err?.message || lastError;
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
      }
      if (!isLast) continue;
    }
  }
  throw new Error(lastError);
}

async function callGeminiVision({
  apiKey,
  prompt,
  mimeType,
  rawBase64,
  responseSchema,
  temperature = 0.1,
  timeoutMs = 6500
}) {
  const now = Date.now();
  const fullChain = buildModelChain();
  const healthy = fullChain.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  const candidates = healthy.length > 0 ? healthy : ['gemini-3.5-flash-lite', fullChain[0]];
  let lastError = 'AI služba je dočasne vyťažená.';

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const isLast = i === candidates.length - 1;
    const attemptTimeout = isLast ? Math.max(timeoutMs, 10_000) : timeoutMs;
    const useZeroThinking = supportsZeroThinking(model);

    const makeBody = (withThinking) =>
      JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: rawBase64 } }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          ...(responseSchema ? { responseSchema } : {}),
          temperature,
          maxOutputTokens: 1024,
          ...(withThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
        }
      });

    const t0 = Date.now();
    try {
      let apiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(attemptTimeout),
          body: makeBody(useZeroThinking)
        }
      );

      // If a model rejects thinkingConfig with 400, immediately retry without thinkingConfig
      if (apiRes.status === 400 && useZeroThinking) {
        apiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(attemptTimeout),
            body: makeBody(false)
          }
        );
      }

      const apiJson = await apiRes.json();
      if (!apiRes.ok) {
        const msg = apiJson?.error?.message || `HTTP ${apiRes.status}`;
        lastError = msg;
        if (apiRes.status === 503 || apiRes.status === 429 || apiRes.status >= 500) {
          modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
          continue;
        }
        if (!isLast) continue;
        throw new Error(msg);
      }

      const parts = apiJson?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => typeof p?.text === 'string' && !p.thought) || parts[0];
      const text = cleanJsonText(textPart?.text || '');
      if (!text) {
        lastError = 'AI nevrátila rozpoznaný výsledok.';
        continue;
      }

      const parsed = JSON.parse(text);
      return {
        parsed,
        modelUsed: model,
        elapsedMs: Date.now() - t0
      };
    } catch (err) {
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timeout|aborted/i.test(err?.message || '');
      if (isTimeout) {
        modelCooldownUntil.set(model, Date.now() + COOLDOWN_MS);
        lastError = `Model ${model} neodpovedal včas`;
        continue;
      }
      lastError = err instanceof Error ? err.message : 'neznáma chyba';
      if (!isLast) continue;
    }
  }

  throw new Error(lastError);
}

const IDENTIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    category: {
      type: 'STRING',
      enum: ['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']
    },
    usage: {
      type: 'STRING',
      nullable: true,
      enum: ['drevo', 'metricke', 'plech', 'sadrokarton', 'murivo', 'exterier']
    },
    name: { type: 'STRING' },
    threadSize: { type: 'STRING' },
    diameterMm: { type: 'NUMBER' },
    lengthMm: { type: 'NUMBER' },
    headType: { type: 'STRING' },
    driveType: { type: 'STRING' },
    material: { type: 'STRING' },
    finish: { type: 'STRING' },
    standard: { type: 'STRING' },
    manufacturer: { type: 'STRING', nullable: true },
    manufacturerConfidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
    manufacturerHint: { type: 'STRING' },
    estimatedCount: { type: 'INTEGER' },
    confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
    suggestedBoxCode: { type: 'STRING' },
    notes: { type: 'STRING' }
  },
  required: [
    'category',
    'name',
    'threadSize',
    'diameterMm',
    'lengthMm',
    'headType',
    'driveType',
    'material',
    'finish',
    'standard',
    'manufacturerConfidence',
    'manufacturerHint',
    'estimatedCount',
    'confidence',
    'suggestedBoxCode',
    'notes'
  ]
};

const IDENTIFY_PROMPT = `Si špecialista na spojovací materiál (skrutky, vruty, matice, podložky, hmoždinky, kotvy, klince, závitové tyče, nity).
Analyzuj fotografiu a urč presné parametre položky pre dielenský katalóg.

PRAVIDLÁ PRESNÉHO ROZPOZNÁVANIA:
1. ŠTÍTKY A RAZBA MAJÚ PREDNOSŤ: Ak je na fotke krabička, sáčok, štítok alebo razba na hlave (napr. "8.8", "10.9", "A2-70", "A4", "SPAX", "Fischer", "Mungo", "4,5x50", "M8x30", "TX20", "PZ2", "DIN 933", počet kusov "100 ks"), prečítaj presné hodnoty zo štítku/razby a daj confidence="high".
2. ROZLÍŠENIE DRÁŽKY A HLAVY:
   - Kríž s 4 malými pomocnými ryskami medzi ramenami = "PZ2" (alebo PZ1/PZ3), čistý kríž bez rysiek = "PH2".
   - 6-cípa hviezda = "TX15" / "TX20" / "TX25" / "TX30".
   - Vnútorný 6-hran = "Imbus". Vonkajšia 6-hranná hlava/matica = "Kľúč 8" / "Kľúč 10" / "Kľúč 13" / "Kľúč 17" (pre M5=Kľúč 8, M6=Kľúč 10, M8=Kľúč 13, M10=Kľúč 17).
   - Tvar hlavy používaj z názvov: "Zápustná", "Šesťhranná", "Polguľatá", "Valcová", "Taniérova", "Šošovková", "Bez hlavy (červík)" alebo pre hmoždinky: "S golierom", "Bez goliera (prievlačná)", "Pre sťahovaciu pásku", alebo "".
3. ZÁVIT, MATERIÁL A POVRCH:
   - Jemný rovnomerný závit s plochým koncom = metrický ("M3", "M4", "M5", "M6", "M8", "M10", "M12").
   - Hrubý ostrý závit so špicou = vrut/skrutka do dreva alebo univerzálna ("3,5×35", "4×40", "5×60" — použi znak ×).
   - Matná strieborno-sivá alebo razba A2/A4 -> material="Nerez A2" (alebo "Nerez A4"), finish="Bez úpravy".
   - Lesklá modrasto-strieborná -> material="Oceľ", finish="Zinok biely". Zlatistá -> material="Oceľ", finish="Zinok žltý".
   - Matná čierna trúbková hlava s ostrým závitom -> skrutka do sadrokartónu, material="Oceľ", finish="Fosfátovaná (sadrokartón)".
   - Plastová hmoždinka (sivá/červená/čierno-červená/žltá/modrá) -> category="hmozdinka", material="Plast / Nylon".
4. MIERKA V ZÁBERE: Ak je v zábere pravítko, posuvné meradlo, 5 mm štvorčekový papier alebo eurová minca (1 € = 23,25 mm, 2 € = 25,75 mm, 50c = 24,25 mm, 10c = 19,75 mm), prepočítaj podľa nej diameterMm a lengthMm. Ak mierka ani štítok chýba a rozmer len odhaduješ, nastav confidence="medium" alebo "low" (ak rozmer vôbec nevieš, daj diameterMm=0 a lengthMm=0) a spomeň to v notes.
5. POČET KUSOV: Spočítaj viditeľné kusy na fotke (alebo číslo z balenia na štítku) do estimatedCount (min 1).
6. VÝROBCA PODĽA LOGA, RAZBY ALEBO FARBY (manufacturer, manufacturerConfidence, manufacturerHint):
   - Fischer: dvojzložková červeno-sivá hmoždinka (DuoPower / DuoTec), logo "fischer", lisované "f" / "SX" / "UX" / "SXR".
   - Mungo: čierno-červené alebo žlto-čierne balenie, modrá alebo sivá hmoždinka s lisovaným "M" / "mungo" / "MB" / "MU".
   - Spax: zelená krabička, žlto-čierne logo "SPAX", hlava T-STAR plus, vlnitý závit.
   - Bauhaus: červeno-biely štítok "BAUHAUS" / "PROBAU" / "WISENT" / "STABILIT".
   - Rapi-Tec: modro-žlté balenie, logo "RAPI-TEC", razba "RT" / "Rapi-Tec" na hlave vrutu.
   - Ak je logo/razba čitateľná alebo ide o jednoznačnú červeno-sivú DuoPower: nastav manufacturerConfidence="high".
   - Ak ide len o odhad podľa farby bez loga: nastav manufacturerConfidence="medium" alebo "low" a v manufacturerHint uveď krátky dôvod (napr. "modro-žlté balenie pripomína Rapi-Tec").
   - Ak výrobcu nevieš určiť vôbec alebo nejde o žiadnu z uvedených značiek: nastav manufacturer="No name", manufacturerConfidence="low" a manufacturerHint="".`;

function normalizeDimensions(threadSizeRaw, diameterRaw, lengthRaw) {
  const trimmed = String(threadSizeRaw || '').trim();
  const plugMatch = trimmed.match(/^(DuoPower|SXR|SX|UX|GKM|GK|FUR|GB|HM|S|N|L|K|R)\s+(.+)$/i);
  const plugPrefix = plugMatch
    ? (plugMatch[1].toLowerCase() === 'duopower' ? 'DuoPower' : plugMatch[1].toUpperCase())
    : '';
  const body = plugMatch ? plugMatch[2] : trimmed;
  const cleanBody = body
    .replace(/\s*[xX*×]\s*/g, '×')
    .replace(/^m(\d)/, 'M$1');
  let threadSize = (plugPrefix ? `${plugPrefix} ${cleanBody}` : cleanBody).slice(0, 40);

  let diameterMm = Number(diameterRaw);
  diameterMm = Number.isFinite(diameterMm) && diameterMm > 0 && diameterMm <= 500 ? Math.round(diameterMm * 100) / 100 : null;

  let lengthMm = Number(lengthRaw);
  lengthMm = Number.isFinite(lengthMm) && lengthMm > 0 && lengthMm <= 2000 ? Math.round(lengthMm * 10) / 10 : null;

  if (cleanBody) {
    const m = cleanBody.match(/^M?(\d+(?:[.,]\d+)?)(?:×(\d+(?:[.,]\d+)?))?(?:\s*(?:L|K|R))?$/i);
    if (m) {
      const d = Number(m[1].replace(',', '.'));
      const l = m[2] ? Number(m[2].replace(',', '.')) : null;
      if (!diameterMm && Number.isFinite(d) && d > 0) diameterMm = d;
      if (!lengthMm && l && Number.isFinite(l) && l > 0) lengthMm = l;
    }
  } else if (diameterMm && lengthMm) {
    threadSize = `${plugPrefix ? `${plugPrefix} ` : ''}${String(diameterMm).replace('.', ',')}×${lengthMm}`;
  }

  return { threadSize, diameterMm, lengthMm };
}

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

  const hint = typeof body?.hint === 'string' ? body.hint.trim().slice(0, 140) : '';
  const boxes = Array.isArray(body?.boxes)
    ? body.boxes
        .slice(0, 60)
        .map((b) => ({
          code: String(b?.code || '').trim().slice(0, 30),
          name: String(b?.name || '').trim().slice(0, 80)
        }))
        .filter((b) => b.code)
    : [];

  let dynamicPrompt = IDENTIFY_PROMPT;
  if (boxes.length > 0) {
    const boxesLine = boxes.map((b) => `${b.code} (${b.name})`).join(', ');
    dynamicPrompt += `\n\nEXISTUJÚCE BOXY V SKLADE: ${boxesLine}.\nAk sa položka hodí do niektorého z týchto boxov (alebo je kód boxu viditeľný na fotke), vyplň jeho presný kód do suggestedBoxCode, inak daj "".`;
  } else {
    dynamicPrompt += `\nPole suggestedBoxCode nechaj "".`;
  }
  if (hint) {
    dynamicPrompt += `\nDOPLŇUJÚCA NÁPOVEDA OD POUŽÍVATEĽA: "${hint}". Zohľadni ju pri určení rozmeru alebo typu.`;
  }

  const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;

  try {
    const { parsed, modelUsed, elapsedMs } = await callGeminiVision({
      apiKey,
      prompt: dynamicPrompt,
      mimeType,
      rawBase64,
      responseSchema: IDENTIFY_SCHEMA,
      temperature: 0.1,
      timeoutMs: 6500
    });

    const allowedCats = new Set(['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']);
    const allowedUsages = new Set(['', 'drevo', 'metricke', 'plech', 'sadrokarton', 'murivo', 'exterier']);
    const dims = normalizeDimensions(parsed.threadSize, parsed.diameterMm, parsed.lengthMm);
    const result = {
      category: allowedCats.has(parsed.category) ? parsed.category : 'ine',
      usage: allowedUsages.has(parsed.usage) ? parsed.usage : '',
      name: String(parsed.name || '').trim().slice(0, 120),
      threadSize: dims.threadSize,
      diameterMm: dims.diameterMm,
      lengthMm: dims.lengthMm,
      headType: String(parsed.headType || '').trim().slice(0, 60),
      driveType: String(parsed.driveType || '').trim().slice(0, 40),
      material: String(parsed.material || '').trim().slice(0, 60),
      finish: String(parsed.finish || '').trim().slice(0, 60),
      standard: String(parsed.standard || '').trim().slice(0, 40),
      manufacturer: String(parsed.manufacturer || 'No name').trim().slice(0, 60) || 'No name',
      manufacturerConfidence: ['high', 'medium', 'low'].includes(parsed.manufacturerConfidence)
        ? parsed.manufacturerConfidence
        : 'low',
      manufacturerHint: String(parsed.manufacturerHint || '').trim().slice(0, 160),
      estimatedCount: Math.max(1, Math.min(10000, Math.round(Number(parsed.estimatedCount) || 1))),
      confidence: ['high', 'medium', 'low'].includes(parsed.confidence) ? parsed.confidence : 'medium',
      suggestedBoxCode: String(parsed.suggestedBoxCode || '').trim().slice(0, 30),
      notes: String(parsed.notes || '').trim().slice(0, 300),
      modelUsed,
      elapsedMs
    };
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, 502, {
      error: `Nepodarilo sa spracovať fotografiu: ${err instanceof Error ? err.message : 'neznáma chyba'}`
    });
  }
}

const RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    store: { type: 'STRING' },
    date: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          rawText: { type: 'STRING' },
          category: {
            type: 'STRING',
            enum: ['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']
          },
          name: { type: 'STRING' },
          threadSize: { type: 'STRING' },
          diameterMm: { type: 'NUMBER' },
          lengthMm: { type: 'NUMBER' },
          headType: { type: 'STRING' },
          driveType: { type: 'STRING' },
          material: { type: 'STRING' },
          finish: { type: 'STRING' },
          standard: { type: 'STRING' },
          qty: { type: 'INTEGER' },
          totalPriceEur: { type: 'NUMBER' }
        },
        required: [
          'rawText',
          'category',
          'name',
          'threadSize',
          'diameterMm',
          'lengthMm',
          'headType',
          'driveType',
          'material',
          'finish',
          'standard',
          'qty',
          'totalPriceEur'
        ]
      }
    }
  },
  required: ['store', 'date', 'items']
};

const RECEIPT_PROMPT = `Si expert na čítanie pokladničných bločkov a faktúr zo železiarstva / hobby marketov (Hornbach, OBI, Bauhaus, Merkury Market, Ptáček, Würth, Fabory, atď.).
Extrahuj z fotografie VŠETKY položky, ktoré súvisia so spojovacím materiálom (skrutky, vruty, matice, podložky, hmoždinky, kotvy, závitové tyče, klince, nity, spony).
Nesúvisiace položky (napr. farba, štetec, lepidlo, taška, nápoje) preskoč.
Ak rozmer alebo cena nie je uvedená, pre číselné polia diameterMm, lengthMm, totalPriceEur vráť 0.
Pri kusoch (qty): ak je balenie po 100 ks a kúpené 2 balenia, vráť 200; ak je vážený tovar alebo len počet balení, vráť zistený počet kusov/balení (min 1).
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

  try {
    const { parsed, modelUsed, elapsedMs } = await callGeminiVision({
      apiKey,
      prompt: RECEIPT_PROMPT,
      mimeType,
      rawBase64,
      responseSchema: RECEIPT_SCHEMA,
      temperature: 0.1,
      timeoutMs: 8500
    });

    const allowedCats = new Set(['skrutka', 'matica', 'podlozka', 'hmozdinka', 'ine']);
    const items = Array.isArray(parsed.items)
      ? parsed.items.slice(0, 50).map((it) => {
          const dims = normalizeDimensions(it.threadSize, it.diameterMm, it.lengthMm);
          return {
            rawText: String(it.rawText || '').trim().slice(0, 160),
            category: allowedCats.has(it.category) ? it.category : 'ine',
            name: String(it.name || 'Spojovací materiál').trim().slice(0, 120),
            threadSize: dims.threadSize,
            diameterMm: dims.diameterMm,
            lengthMm: dims.lengthMm,
            headType: String(it.headType || '').trim().slice(0, 60),
            driveType: String(it.driveType || '').trim().slice(0, 40),
            material: String(it.material || '').trim().slice(0, 60),
            finish: String(it.finish || '').trim().slice(0, 60),
            standard: String(it.standard || '').trim().slice(0, 40),
            qty: Math.max(1, Math.min(100000, Math.round(Number(it.qty) || 1))),
            totalPriceEur:
              Number.isFinite(Number(it.totalPriceEur)) && Number(it.totalPriceEur) > 0
                ? Math.round(Number(it.totalPriceEur) * 100) / 100
                : null
          };
        })
      : [];

    sendJson(res, 200, {
      store: String(parsed.store || '').trim().slice(0, 80),
      date: String(parsed.date || '').trim().slice(0, 20),
      items,
      modelUsed,
      elapsedMs
    });
  } catch (err) {
    sendJson(res, 502, {
      error: `Nepodarilo sa spracovať bloček: ${err instanceof Error ? err.message : 'neznáma chyba'}`
    });
  }
}

function isSafePublicHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return null;
  }
  // Reject IPv6 literals and private/loopback/link-local IPv4 addresses
  if (host.includes(':') || host.startsWith('[')) return null;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return null;
    }
  }
  return parsed;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
}

async function searchBingImages(query, limit = 8) {
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1&safeSearch=Strict`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'sk-SK,sk;q=0.9,cs;q=0.8,en;q=0.7'
      }
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const results = [];
    const seen = new Set();
    const metaRegex = /class="iusc"[^>]*\sm="([^"]+)"/g;
    let m;
    while ((m = metaRegex.exec(html)) !== null && results.length < limit) {
      try {
        const meta = JSON.parse(decodeHtmlEntities(m[1]));
        const imageUrl = String(meta?.murl || '').trim();
        const thumbUrl = String(meta?.turl || imageUrl).trim();
        if (!imageUrl || seen.has(imageUrl)) continue;
        if (!isSafePublicHttpUrl(imageUrl) || !isSafePublicHttpUrl(thumbUrl)) continue;
        if (/\.svg(\?|$)/i.test(imageUrl)) continue;
        seen.add(imageUrl);
        results.push({
          title: String(meta?.t || query).replace(/\s+/g, ' ').trim().slice(0, 100),
          imageUrl,
          thumbUrl,
          source: 'bing'
        });
      } catch {
        // skip malformed entry
      }
    }
    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function searchWikimediaImages(query, limit = 8) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${limit}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=640&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': `BoxySklad/${APP_VERSION} (https://skrutky-boxy.cloud.run)`
      }
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const pages = Object.values(data?.query?.pages || {});
    const results = [];
    for (const page of pages) {
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      if (!/^image\/(jpeg|jpg|png|webp)$/i.test(String(info.mime || ''))) continue;
      const imageUrl = String(info.thumburl || info.url || '').trim();
      if (!isSafePublicHttpUrl(imageUrl)) continue;
      results.push({
        title: String(page.title || query).replace(/^File:/i, '').replace(/\.[^.]+$/, '').slice(0, 100),
        imageUrl,
        thumbUrl: imageUrl,
        source: 'wikimedia'
      });
      if (results.length >= limit) break;
    }
    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function handleImageSearch(req, res, reqUrl) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre vyhľadávanie obrázkov sa najprv prihlás.' });
    return;
  }
  if (!checkRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }
  const query = String(reqUrl.searchParams.get('q') || '').trim().slice(0, 120);
  if (query.length < 2) {
    sendJson(res, 400, { error: 'Zadaj aspoň 2 znaky názvu položky.' });
    return;
  }
  let results = [];
  let source = 'bing';
  try {
    results = await searchBingImages(query, 8);
  } catch {
    results = [];
  }
  if (results.length === 0) {
    source = 'wikimedia';
    try {
      results = await searchWikimediaImages(query, 8);
    } catch {
      results = [];
    }
  }
  sendJson(res, 200, { query, source, results });
}

async function handleFetchImage(req, res) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre stiahnutie obrázka sa najprv prihlás.' });
    return;
  }
  if (!checkImageProxyRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Neplatná požiadavka.' });
    return;
  }
  const targetUrl = isSafePublicHttpUrl(body?.url);
  if (!targetUrl) {
    sendJson(res, 400, { error: 'Neplatná alebo nepovolená adresa obrázka.' });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const resp = await fetch(targetUrl.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8'
      }
    });
    if (!resp.ok) {
      sendJson(res, 502, { error: `Obrázok sa nepodarilo stiahnuť (HTTP ${resp.status}).` });
      return;
    }
    if (resp.url && !isSafePublicHttpUrl(resp.url)) {
      sendJson(res, 400, { error: 'Presmerovanie obrázka nie je povolené.' });
      return;
    }
    const rawType = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!rawType.startsWith('image/') || rawType.includes('svg')) {
      sendJson(res, 415, { error: 'Odkaz nevracia podporovaný formát obrázka.' });
      return;
    }
    const lenHeader = Number(resp.headers.get('content-length') || 0);
    if (lenHeader > 3 * 1024 * 1024) {
      sendJson(res, 413, { error: 'Obrázok je príliš veľký (max 3 MB).' });
      return;
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0 || buf.length > 3 * 1024 * 1024) {
      sendJson(res, 413, { error: 'Obrázok je prázdny alebo príliš veľký.' });
      return;
    }
    sendJson(res, 200, {
      mimeType: rawType,
      dataUrl: `data:${rawType};base64,${buf.toString('base64')}`
    });
  } catch (err) {
    sendJson(res, 502, {
      error: err?.name === 'AbortError' ? 'Vypršal čas pri sťahovaní obrázka.' : 'Nepodarilo sa stiahnuť obrázok.'
    });
  } finally {
    clearTimeout(timer);
  }
}

async function downloadThumbnailInlineData(rawUrl, timeoutMs = 3500) {
  const safe = isSafePublicHttpUrl(rawUrl);
  if (!safe) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(safe.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8'
      }
    });
    if (!resp.ok) return null;
    if (resp.url && !isSafePublicHttpUrl(resp.url)) return null;
    const mimeType = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(mimeType)) return null;
    const lenHeader = Number(resp.headers.get('content-length') || 0);
    if (lenHeader > 1.5 * 1024 * 1024) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 500 || buf.length > 1.5 * 1024 * 1024) return null;
    return {
      mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
      rawBase64: buf.toString('base64')
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const CATALOG_QUERY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    primaryQuery: { type: 'STRING' },
    fallbackQuery: { type: 'STRING' }
  },
  required: ['primaryQuery', 'fallbackQuery']
};

const CATALOG_RANK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    bestIndex: { type: 'INTEGER' },
    scores: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          score: { type: 'INTEGER' },
          matches: { type: 'BOOLEAN' },
          reason: { type: 'STRING' }
        },
        required: ['index', 'score', 'matches', 'reason']
      }
    },
    suggestedPhotoQuery: { type: 'STRING' }
  },
  required: ['bestIndex', 'scores']
};

async function handleCatalogImageFind(req, res) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre AI hľadanie obrázkov sa najprv prihlás.' });
    return;
  }
  if (!checkRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Neplatná požiadavka.' });
    return;
  }

  const tplLabel = String(body?.label || '').trim().slice(0, 80);
  const tplName = String(body?.name || '').trim().slice(0, 120);
  const category = String(body?.category || '').trim().slice(0, 40);
  const manufacturer = String(body?.manufacturer || '').trim().slice(0, 60);
  const headType = String(body?.headType || '').trim().slice(0, 60);
  const driveType = String(body?.driveType || '').trim().slice(0, 40);
  const material = String(body?.material || '').trim().slice(0, 60);
  const finish = String(body?.finish || '').trim().slice(0, 60);
  const plugCode = String(body?.plugCode || '').trim().slice(0, 20);
  const userQuery = String(body?.photoQuery || '').trim().slice(0, 120);
  const notes = String(body?.notes || '').trim().slice(0, 200);
  const skipAiQuery = Boolean(body?.skipAiQuery);

  const fallbackBase = [
    userQuery,
    !userQuery && manufacturer && manufacturer.toLowerCase() !== 'no name' ? manufacturer : '',
    !userQuery ? (tplName || tplLabel) : '',
    !userQuery && plugCode && !(tplName || tplLabel).toLowerCase().includes(plugCode.toLowerCase()) ? plugCode : ''
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);

  if (fallbackBase.length < 2) {
    sendJson(res, 400, { error: 'Zadaj názov šablóny alebo hľadaný výraz (min. 2 znaky).' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const queries = [fallbackBase];
  let modelUsed = '';
  let aiUsed = false;

  // Step 1: AI query optimization for clean product photos
  if (apiKey && !skipAiQuery) {
    const queryPrompt = `Si expert na spojovací materiál (skrutky, matice, podložky, hmoždinky).
Zostav 2 veľmi presné vyhľadávacie výrazy pre vyhľadávač obrázkov produktov (ideálne čistá produktová fotka na bielom pozadí, bez textu, bez reklám).
Údaje o šablóne:
- Druh: ${category || 'neuvedené'}
- Názov: ${tplName || tplLabel}
- Značka: ${manufacturer || 'No name'}
- Kód hmoždinky: ${plugCode || '—'}
- Hlava/golier: ${headType || '—'}
- Drážka/kľúč: ${driveType || '—'}
- Materiál/povrch: ${[material, finish].filter(Boolean).join(', ') || '—'}
- Poznámka: ${notes || '—'}
- Pôvodný výraz: ${userQuery || '—'}

Pravidlá:
- primaryQuery: najpresnejší krátky produktový dopyt (3–6 slov, kľudne po nemecky alebo anglicky s DIN kódom ak je to presnejšie, napr. "Fischer DuoPower wall plug" alebo "DIN 933 hex bolt zinc").
- fallbackQuery: alternatívny krátky dopyt po slovensky/česky alebo všeobecnejší výraz.
- Nepoužívaj úvodzovky.`;
    try {
      const qr = await callGeminiParts({
        apiKey,
        parts: [{ text: queryPrompt }],
        responseSchema: CATALOG_QUERY_SCHEMA,
        temperature: 0.1,
        timeoutMs: 4500
      });
      modelUsed = qr.modelUsed || '';
      const pq = String(qr.parsed?.primaryQuery || '').trim().slice(0, 120);
      const fq = String(qr.parsed?.fallbackQuery || '').trim().slice(0, 120);
      if (pq.length >= 2) {
        queries.unshift(pq);
        aiUsed = true;
      }
      if (fq.length >= 2 && !queries.includes(fq)) {
        queries.push(fq);
      }
    } catch {
      // fallback gracefully to base query
    }
  }

  // Step 2: Search Bing (multi-query deduplicated), fallback to Wikimedia
  const uniqueQueries = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))).slice(0, 2);
  const seenUrls = new Set();
  let candidates = [];
  for (const q of uniqueQueries) {
    try {
      const found = await searchBingImages(q, 8);
      for (const item of found) {
        if (seenUrls.has(item.imageUrl)) continue;
        seenUrls.add(item.imageUrl);
        candidates.push(item);
        if (candidates.length >= 10) break;
      }
      if (candidates.length >= 8) break;
    } catch {
      // continue to next query
    }
  }
  if (candidates.length === 0) {
    try {
      candidates = await searchWikimediaImages(uniqueQueries[0] || fallbackBase, 8);
    } catch {
      candidates = [];
    }
  }

  // Step 3: AI visual verification & ranking of top 4 thumbnails
  let recommendedIndex = -1;
  let recommendedQuery = uniqueQueries[0] || fallbackBase;

  if (apiKey && candidates.length > 0) {
    const toCheck = candidates.slice(0, 4);
    const downloads = await Promise.allSettled(
      toCheck.map((c) => downloadThumbnailInlineData(c.thumbUrl || c.imageUrl, 3500))
    );
    const validEntries = [];
    downloads.forEach((d, idx) => {
      if (d.status === 'fulfilled' && d.value) {
        validEntries.push({ idx, inline: d.value, title: toCheck[idx].title });
      }
    });

    if (validEntries.length > 0) {
      const parts = [
        {
          text: `Porovnaj priložené náhľady obrázkov pre šablónu v katalógu spojovacieho materiálu:
- Druh: ${category || '—'}
- Názov: ${tplName || tplLabel}
- Značka: ${manufacturer || 'No name'}
- Kód hmoždinky: ${plugCode || '—'}
- Hlava/golier: ${headType || '—'}
- Drážka/kľúč: ${driveType || '—'}
- Materiál/povrch: ${[material, finish].filter(Boolean).join(', ') || '—'}

Obrázky sú očíslované v poradí indexov: ${validEntries.map((e, pos) => `pozícia ${pos} = index ${e.idx} ("${e.title}")`).join('; ')}.

Vyber najlepší čistý produktový obrázok (ideálne samotná skrutka/matica/podložka/hmoždinka na svetlom alebo bielom pozadí, bez veľkého reklamného textu, bez vodoznaku a bez nesúvisiaceho náradia).
Vráť JSON podľa schémy:
- bestIndex: index najlepšieho obrázka (použi presne pôvodný index z vyššie uvedeného zoznamu, alebo -1 ak žiadny nesedí)
- scores: pole pre každý poskytnutý obrázok (index, score 0..100, matches true/false, reason krátko po slovensky max 12 slov)
- suggestedPhotoQuery: najlepší krátky hľadaný výraz do budúcna (bez úvodzoviek)`
        }
      ];
      for (const e of validEntries) {
        parts.push({ inline_data: { mime_type: e.inline.mimeType, data: e.inline.rawBase64 } });
      }

      try {
        const ranked = await callGeminiParts({
          apiKey,
          parts,
          responseSchema: CATALOG_RANK_SCHEMA,
          temperature: 0.1,
          timeoutMs: 8500
        });
        aiUsed = true;
        if (ranked.modelUsed) modelUsed = ranked.modelUsed;
        const scoreList = Array.isArray(ranked.parsed?.scores) ? ranked.parsed.scores : [];
        const scoreMap = new Map();
        for (const s of scoreList) {
          scoreMap.set(Number(s.index), {
            aiScore: Math.max(0, Math.min(100, Number(s.score) || 0)),
            aiMatches: Boolean(s.matches),
            aiReason: String(s.reason || '').trim().slice(0, 120)
          });
        }
        candidates = candidates.map((c, idx) => {
          const info = scoreMap.get(idx);
          return {
            ...c,
            aiScore: info ? info.aiScore : null,
            aiMatches: info ? info.aiMatches : false,
            aiReason: info ? info.aiReason : '',
            aiRecommended: false
          };
        });

        const bestOrigIdx = Number(ranked.parsed?.bestIndex);
        if (Number.isInteger(bestOrigIdx) && bestOrigIdx >= 0 && bestOrigIdx < candidates.length) {
          candidates[bestOrigIdx].aiRecommended = true;
        }
        if (typeof ranked.parsed?.suggestedPhotoQuery === 'string' && ranked.parsed.suggestedPhotoQuery.trim().length >= 2) {
          recommendedQuery = ranked.parsed.suggestedPhotoQuery.trim().slice(0, 120);
        }

        // Re-order so AI-recommended item is #0, then descending aiScore, then unranked
        candidates.sort((a, b) => {
          if (a.aiRecommended !== b.aiRecommended) return a.aiRecommended ? -1 : 1;
          const sa = a.aiScore ?? -1;
          const sb = b.aiScore ?? -1;
          return sb - sa;
        });
        recommendedIndex = candidates.findIndex((c) => c.aiRecommended);
      } catch {
        // return unranked candidates gracefully
      }
    }
  }

  sendJson(res, 200, {
    query: uniqueQueries[0] || fallbackBase,
    queries: uniqueQueries,
    recommendedQuery,
    recommendedIndex,
    aiUsed,
    modelUsed,
    results: candidates
  });
}

const CATALOG_SUGGEST_SCHEMA = {
  type: 'OBJECT',
  properties: {
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          label: { type: 'STRING' },
          name: { type: 'STRING' },
          photoQuery: { type: 'STRING' },
          skip: { type: 'BOOLEAN' },
          reason: { type: 'STRING' }
        },
        required: ['index', 'label', 'name', 'photoQuery', 'skip', 'reason']
      }
    }
  },
  required: ['suggestions']
};

async function handleCatalogSuggestTemplates(req, res) {
  const uid = await verifyFirebaseIdToken(req.headers.authorization);
  if (!uid) {
    sendJson(res, 401, { error: 'Pre AI vylepšenie návrhov sa najprv prihlás.' });
    return;
  }
  if (!checkRateLimit(uid)) {
    sendJson(res, 429, { error: 'Príliš veľa požiadaviek. Skús o minútu.' });
    return;
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    sendJson(res, 503, { error: 'AI služba nie je nakonfigurovaná (chýba GEMINI_API_KEY).' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, 512 * 1024);
  } catch (err) {
    sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Neplatná požiadavka.' });
    return;
  }

  const rawCandidates = Array.isArray(body?.candidates) ? body.candidates.slice(0, 30) : [];
  if (rawCandidates.length === 0) {
    sendJson(res, 400, { error: 'Chýbajú návrhy šablón na vylepšenie.' });
    return;
  }

  const existingLabels = Array.isArray(body?.existingLabels)
    ? body.existingLabels.slice(0, 80).map((s) => String(s || '').trim().slice(0, 60)).filter(Boolean)
    : [];

  const summaryLines = rawCandidates.map((c, idx) => {
    const specs = [
      `kategória=${String(c.category || '').slice(0, 20)}`,
      c.usage ? `použitie=${String(c.usage).slice(0, 20)}` : '',
      c.plugCode ? `kód=${String(c.plugCode).slice(0, 20)}` : '',
      c.headType ? `hlava=${String(c.headType).slice(0, 40)}` : '',
      c.driveType ? `drážka=${String(c.driveType).slice(0, 30)}` : '',
      c.material ? `materiál=${String(c.material).slice(0, 40)}` : '',
      c.finish ? `povrch=${String(c.finish).slice(0, 40)}` : '',
      c.manufacturer ? `výrobca=${String(c.manufacturer).slice(0, 40)}` : '',
      `počet=${Number(c.count) || 1}`
    ].filter(Boolean).join(', ');
    const samples = Array.isArray(c.sampleNames)
      ? c.sampleNames.slice(0, 3).map((s) => `"${String(s || '').slice(0, 80)}"`).join('; ')
      : '';
    return `#${idx}: ${specs} | ukážky: ${samples}`;
  }).join('\n');

  const prompt = `Si špecialista na katalóg spojovacieho materiálu (skrutky, vruty, matice, podložky, hmoždinky).
Máš zoznam návrhov nových katalógových šablón vytvorených z existujúcich záznamov v sklade.
Vylepši ich tak, aby boli stručné, jednotné a použiteľné ako tlačidlá/šablóny v slovenskej aplikácii.

EXISTUJÚCE ŠABLÓNY V KATALÓGU (vyhni sa duplicitným názvom):
${existingLabels.join(', ') || '—'}

KANDIDÁTI NA VYLEPŠENIE:
${summaryLines}

PRAVIDLÁ:
- Pre každý riadok #index vráť presne jednu položku so zhodným "index".
- label: veľmi krátky slovenský názov tlačidla (2–4 slová, bez rozmerov ako M6 alebo 4×40 a bez počtu kusov).
- name: čistý slovenský názov položky (bez konkrétnej dĺžky/priemeru, ale môže obsahovať typ hlavy, drážku alebo DIN kód).
- photoQuery: krátky výraz (3–6 slov) pre vyhľadanie čistej produktovej fotky na webe (môže byť po slovensky/nemecky/anglicky s DIN alebo značkou).
- skip: true iba ak ide očividne o duplicitu existujúcej šablóny alebo nezmyselný záznam; inak false.
- reason: veľmi krátka poznámka po slovensky (max 10 slov), prečo bol názov upravený alebo preskočený.`;

  try {
    const result = await callGeminiParts({
      apiKey,
      parts: [{ text: prompt }],
      responseSchema: CATALOG_SUGGEST_SCHEMA,
      temperature: 0.15,
      timeoutMs: 12000,
      maxOutputTokens: 4096
    });

    const suggestions = Array.isArray(result.parsed?.suggestions)
      ? result.parsed.suggestions
          .map((s) => ({
            index: Number(s.index),
            label: String(s.label || '').trim().slice(0, 80),
            name: String(s.name || '').trim().slice(0, 120),
            photoQuery: String(s.photoQuery || '').trim().slice(0, 120),
            skip: Boolean(s.skip),
            reason: String(s.reason || '').trim().slice(0, 120)
          }))
          .filter((s) => Number.isInteger(s.index) && s.index >= 0 && s.index < rawCandidates.length)
      : [];

    sendJson(res, 200, {
      suggestions,
      modelUsed: result.modelUsed || '',
      elapsedMs: result.elapsedMs || 0
    });
  } catch (err) {
    sendJson(res, 502, {
      error: `AI vylepšenie návrhov zlyhalo: ${err instanceof Error ? err.message : 'neznáma chyba'}`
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

  if (pathname === '/api/image-search' && req.method === 'GET') {
    await handleImageSearch(req, res, reqUrl);
    return;
  }

  if (pathname === '/api/catalog-image-find' && req.method === 'POST') {
    await handleCatalogImageFind(req, res);
    return;
  }

  if (pathname === '/api/catalog-suggest-templates' && req.method === 'POST') {
    await handleCatalogSuggestTemplates(req, res);
    return;
  }

  if (pathname === '/api/fetch-image' && req.method === 'POST') {
    await handleFetchImage(req, res);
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
