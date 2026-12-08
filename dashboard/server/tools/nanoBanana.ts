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
  caption?: string;
  error?: string;
}

const PRIMARY_IMAGE_MODEL = 'gemini-nano-banana-2.1';
const FALLBACK_IMAGE_MODELS = ['gemini-3.1-flash-lite-image'];

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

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

  const ai = new GoogleGenAI({ apiKey });
  const modelsToTry = [PRIMARY_IMAGE_MODEL, ...FALLBACK_IMAGE_MODELS];

  let generatedBase64 = '';
  let generatedMime = 'image/png';
  let generatedCaption = '';
  let usedModel = PRIMARY_IMAGE_MODEL;
  let lastError: unknown = null;

  for (const candidateModel of modelsToTry) {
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
        break;
      }

      // Buscar en interaction.steps si vino intercalada con texto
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
      if (generatedBase64) break;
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
      if (generatedBase64) break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!generatedBase64) {
    const errMsg =
      lastError instanceof Error
        ? lastError.message
        : 'Nano Banana no devolvió una imagen para este pedido.';
    return { ok: false, error: errMsg };
  }

  const wsDir = path.join(botsDir, botSlug, 'workspace');
  await fs.mkdir(wsDir, { recursive: true });

  const ext = extFromMime(generatedMime);
  const stem = sanitizeImageStem(
    filenameHint || (referenceImage ? `editada_${referenceImage.fileName}` : 'imagen_nano_banana')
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

  const bytes = Buffer.from(generatedBase64, 'base64');
  await fs.writeFile(path.join(wsDir, fileName), bytes);

  return {
    ok: true,
    fileName,
    relativePath: `bots/${botSlug}/workspace/${fileName}`,
    downloadUrl: `/api/files/${encodeURIComponent(botSlug)}/${encodeURIComponent(fileName)}`,
    mimeType: generatedMime,
    modelUsed: usedModel,
    caption:
      generatedCaption ||
      (referenceImage
        ? `Imagen editada a partir de ${referenceImage.fileName} con Nano Banana`
        : 'Imagen generada con Nano Banana'),
  };
}
