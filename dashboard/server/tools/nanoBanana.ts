import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

export interface InlineImageInput {
  fileName: string;
  mimeType: string;
  base64Data: string;
}

export interface NanoBananaResult {
  ok: boolean;
  fileName?: string;
  relativePath?: string;
  downloadUrl?: string;
  mimeType?: string;
  modelUsed?: string;
  engine?: 'nano-banana' | 'fallback';
  engineLabel?: string;
  caption?: string;
  error?: string;
}

const PRIMARY_IMAGE_MODEL = 'gemini-nano-banana-2.1';
const FALLBACK_IMAGE_MODELS = ['gemini-3.1-flash-lite-image'];

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function aspectRatioToDimensions(aspectRatio?: string): { width: number; height: number } {
  switch ((aspectRatio ?? '').trim()) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '4:3':
      return { width: 1152, height: 864 };
    case '3:4':
      return { width: 864, height: 1152 };
    case '21:9':
      return { width: 1344, height: 576 };
    default:
      return { width: 1024, height: 1024 };
  }
}

async function generateImageWithFreeFallback(params: {
  prompt: string;
  aspectRatio?: string;
}): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const { width, height } = aspectRatioToDimensions(params.aspectRatio);
  const compactPrompt = params.prompt.replace(/\s+/g, ' ').trim().slice(0, 600);
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(
    compactPrompt
  )}?width=${width}&height=${height}&nologo=true&seed=${seed}`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const targetUrl =
        attempt === 0
          ? url
          : `https://image.pollinations.ai/prompt/${encodeURIComponent(
              compactPrompt.slice(0, 280)
            )}?width=1024&height=1024&nologo=true`;
      const res = await fetch(targetUrl, {
        headers: {
          Accept: 'image/png,image/jpeg,image/webp,image/*;q=0.8',
          'User-Agent': 'Kubi-Visual-Fallback/1.0',
        },
        signal: AbortSignal.timeout(35_000),
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.startsWith('image/')) continue;
      const arr = await res.arrayBuffer();
      const bytes = Buffer.from(arr);
      if (bytes.length < 512) continue;
      const mimeType = contentType.includes('png')
        ? 'image/png'
        : contentType.includes('webp')
          ? 'image/webp'
          : 'image/jpeg';
      return { bytes, mimeType };
    } catch {
      // Reintentar una vez y si falla devolver null de forma aislada
    }
  }
  return null;
}

function extFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  if (lower.includes('webp')) return '.webp';
  return '.png';
}

function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    default:
      return 'image/png';
  }
}

function sanitizeImageStem(raw: string): string {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/'));
  const withoutExt = base.replace(/\.[a-z0-9]{2,5}$/i, '');
  const clean = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return clean || `imagen_kubi_${Date.now().toString(36)}`;
}

/**
 * Busca la imagen adjunta más reciente en el turno actual o en workspace/_adjuntos o workspace/
 * para permitir retoques conversacionales ("cambiá el fondo", "quitá ese objeto", "pasalo a neón").
 */
async function findLatestReferenceImage(
  botDir: string,
  currentTurnImages: InlineImageInput[],
  requestedFileName?: string
): Promise<InlineImageInput | null> {
  if (requestedFileName) {
    const cleanTarget = path.basename(requestedFileName.replace(/\\/g, '/')).toLowerCase();
    const matchTurn = currentTurnImages.find((img) => img.fileName.toLowerCase() === cleanTarget);
    if (matchTurn) return matchTurn;

    for (const sub of ['workspace', path.join('workspace', '_adjuntos')]) {
      const folder = path.join(botDir, sub);
      try {
        const entries = await fs.readdir(folder);
        const found = entries.find(
          (e) =>
            e.toLowerCase() === cleanTarget ||
            e.toLowerCase().endsWith(`-${cleanTarget.replace(/\s+/g, '_')}`)
        );
        if (found) {
          const full = path.join(folder, found);
          const bytes = await fs.readFile(full);
          const ext = path.extname(found).toLowerCase();
          return {
            fileName: found,
            mimeType: mimeFromExt(ext),
            base64Data: bytes.toString('base64'),
          };
        }
      } catch {
        // Carpeta inexistente
      }
    }
  }

  if (currentTurnImages.length > 0) {
    return currentTurnImages[currentTurnImages.length - 1];
  }

  // Buscar la imagen más reciente en workspace/_adjuntos o workspace/ (últimos 30 minutos)
  const candidates: Array<{ fullPath: string; name: string; mtimeMs: number }> = [];
  for (const sub of [path.join('workspace', '_adjuntos'), 'workspace']) {
    const folder = path.join(botDir, sub);
    try {
      const entries = await fs.readdir(folder, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isFile()) continue;
        const ext = path.extname(e.name).toLowerCase();
        if (!IMAGE_EXTENSIONS.has(ext)) continue;
        const fullPath = path.join(folder, e.name);
        const st = await fs.stat(fullPath);
        candidates.push({ fullPath, name: e.name, mtimeMs: st.mtimeMs });
      }
    } catch {
      // Ignorar
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const newest = candidates[0];
  // Solo reutilizar automáticamente si fue subida/creada recientemente (2 horas)
  if (Date.now() - newest.mtimeMs > 2 * 60 * 60 * 1000) return null;

  const bytes = await fs.readFile(newest.fullPath);
  return {
    fileName: newest.name,
    mimeType: mimeFromExt(path.extname(newest.name)),
    base64Data: bytes.toString('base64'),
  };
}

export async function editOrGenerateImageWithNanoBanana(params: {
  apiKey: string;
  botsDir: string;
  botSlug: string;
  prompt: string;
  useAttachedImage?: boolean;
  sourceImageName?: string;
  aspectRatio?: string;
  filenameHint?: string;
  currentTurnImages?: InlineImageInput[];
}): Promise<NanoBananaResult> {
  const {
    apiKey,
    botsDir,
    botSlug,
    prompt,
    useAttachedImage = true,
    sourceImageName,
    aspectRatio,
    filenameHint,
    currentTurnImages = [],
  } = params;

  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    return { ok: false, error: 'Se requiere una descripción visual (prompt) para crear o editar la imagen.' };
  }

  const botDir = path.join(botsDir, botSlug);
  const referenceImage = useAttachedImage
    ? await findLatestReferenceImage(botDir, currentTurnImages, sourceImageName)
    : null;

  const validRatios = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '21:9']);
  const ratioNote =
    aspectRatio && validRatios.has(aspectRatio.trim())
      ? ` Aspect ratio: ${aspectRatio.trim()}.`
      : '';
  const asksExplicitText = /\b(?:texto|t[ií]tulo|logo|cartel|letrero|frase|tipograf[ií]a|diga|escrib[ií])\b/i.test(
    cleanPrompt
  );
  const qualityDirection = referenceImage
    ? ' Maintain high visual coherence, natural lighting, crisp edges, and faithful preservation of untouched areas.'
    : ` Professional visual composition, cohesive studio-grade lighting, sharp focus, rich texture and clean aesthetic.${
        asksExplicitText
          ? ' Render any requested text cleanly and legibly.'
          : ' Do not add random, garbled, or unrequested text/watermarks.'
      }`;
  const effectivePrompt = `${cleanPrompt}.${ratioNote}${qualityDirection}`;

  let generatedBytes: Buffer | null = null;
  let generatedMime = 'image/png';
  let generatedCaption = '';
  let usedModel = PRIMARY_IMAGE_MODEL;
  let usedEngine: 'nano-banana' | 'fallback' = 'nano-banana';
  let lastError: unknown = null;

  if (apiKey.trim()) {
    const ai = new GoogleGenAI({ apiKey });
    const modelsToTry = [PRIMARY_IMAGE_MODEL, ...FALLBACK_IMAGE_MODELS];

    for (const candidateModel of modelsToTry) {
      let generatedBase64 = '';
      // 1. Intentar primero mediante Interactions API (estándar actual de Nano Banana 2.1)
      try {
        const interactionInput = referenceImage
          ? [
              { type: 'text' as const, text: effectivePrompt },
              {
                type: 'image' as const,
                data: referenceImage.base64Data,
                mime_type: referenceImage.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
              },
            ]
          : effectivePrompt;

        const interaction = await ai.interactions.create({
          model: candidateModel,
          input: interactionInput,
          store: false,
        });

        const outImg = interaction.output_image as
          | { data?: string; mime_type?: string }
          | null
          | undefined;
        if (outImg?.data) {
          generatedBase64 = outImg.data;
          generatedMime = outImg.mime_type || 'image/png';
          generatedCaption = interaction.output_text?.trim() || '';
          usedModel = candidateModel;
        }

        // Buscar en interaction.steps si vino intercalada con texto
        if (!generatedBase64) {
          for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output' && Array.isArray(step.content)) {
              for (const block of step.content) {
                const b = block as unknown as Record<string, unknown>;
                if (b.type === 'image' && typeof b.data === 'string' && b.data) {
                  generatedBase64 = b.data;
                  generatedMime = typeof b.mime_type === 'string' ? b.mime_type : 'image/png';
                  usedModel = candidateModel;
                } else if (b.type === 'text' && typeof b.text === 'string' && !generatedCaption) {
                  generatedCaption = b.text.trim();
                }
              }
            }
          }
        }
        if (generatedBase64) {
          generatedBytes = Buffer.from(generatedBase64, 'base64');
          usedEngine = 'nano-banana';
          break;
        }
      } catch (err) {
        lastError = err;
      }

      // 2. Fallback compatible vía generateContent con responseModalities: ['TEXT', 'IMAGE']
      try {
        const parts = referenceImage
          ? [
              { text: effectivePrompt },
              {
                inlineData: {
                  mimeType: referenceImage.mimeType,
                  data: referenceImage.base64Data,
                },
              },
            ]
          : [{ text: effectivePrompt }];

        const resp = await ai.models.generateContent({
          model: candidateModel,
          contents: [{ role: 'user', parts }],
          config: {
            responseModalities: ['TEXT', 'IMAGE'],
            ...(aspectRatio && validRatios.has(aspectRatio.trim())
              ? { imageConfig: { aspectRatio: aspectRatio.trim() } }
              : {}),
          },
        });

        for (const p of resp.candidates?.[0]?.content?.parts ?? []) {
          if (p.inlineData?.data) {
            generatedBase64 = p.inlineData.data;
            generatedMime = p.inlineData.mimeType || 'image/png';
            usedModel = candidateModel;
          } else if (p.text && !generatedCaption) {
            generatedCaption = p.text.trim();
          }
        }
        if (generatedBase64) {
          generatedBytes = Buffer.from(generatedBase64, 'base64');
          usedEngine = 'nano-banana';
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }
  }

  // 3. Respaldo visual gratuito automático (sin API Key) si Nano Banana falló por cuota (429), permisos (403), demanda (503) o error
  if (!generatedBytes) {
    const fallbackPrompt = `${cleanPrompt}. High quality, crisp lighting, clean composition${
      asksExplicitText ? '' : ', no watermark, no random text'
    }`;
    const freeRes = await generateImageWithFreeFallback({
      prompt: fallbackPrompt,
      aspectRatio,
    });
    if (freeRes) {
      generatedBytes = freeRes.bytes;
      generatedMime = freeRes.mimeType;
      usedModel = 'pollinations-fallback';
      usedEngine = 'fallback';
      generatedCaption = 'Imagen generada con Motor Visual Respaldo';
    }
  }

  if (!generatedBytes) {
    const rawMsg =
      lastError instanceof Error ? lastError.message : '';
    const isQuota = /\b(?:429|403|503)\b|quota|resource_exhausted|billing|permission_denied|unavailable/i.test(
      rawMsg
    );
    return {
      ok: false,
      error: isQuota
        ? 'No se pudo generar la imagen en este intento (el motor principal y el respaldo gratuito no respondieron). Podés seguir conversando con normalidad o reintentar en unos segundos.'
        : 'No se pudo generar la imagen en este momento. Podés reintentar en unos segundos o seguir conversando normalmente.',
    };
  }

  try {
    const wsDir = path.join(botsDir, botSlug, 'workspace');
    await fs.mkdir(wsDir, { recursive: true });

    const ext = extFromMime(generatedMime);
    const stem = sanitizeImageStem(
      filenameHint ||
        (referenceImage
          ? `editada_${referenceImage.fileName}`
          : usedEngine === 'fallback'
            ? 'imagen_kubi'
            : 'imagen_nano_banana')
    );
    let fileName = `${stem}${ext}`;
    for (let n = 2; n < 200; n += 1) {
      try {
        await fs.access(path.join(wsDir, fileName));
        fileName = `${stem}-${n}${ext}`;
      } catch {
        break;
      }
    }

    await fs.writeFile(path.join(wsDir, fileName), generatedBytes);

    const engineLabel =
      usedEngine === 'fallback' ? 'Motor Visual Respaldo' : 'Nano Banana';

    return {
      ok: true,
      fileName,
      relativePath: `bots/${botSlug}/workspace/${fileName}`,
      downloadUrl: `/api/files/${encodeURIComponent(botSlug)}/${encodeURIComponent(fileName)}`,
      mimeType: generatedMime,
      modelUsed: usedModel,
      engine: usedEngine,
      engineLabel,
      caption:
        generatedCaption ||
        (usedEngine === 'fallback'
          ? 'Imagen generada con Motor Visual Respaldo'
          : referenceImage
            ? `Imagen editada a partir de ${referenceImage.fileName} con Nano Banana`
            : 'Imagen generada con Nano Banana'),
    };
  } catch {
    return {
      ok: false,
      error: 'No se pudo guardar la imagen generada en el workspace.',
    };
  }
}
