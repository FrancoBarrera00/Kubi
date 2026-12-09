export class ServerDisconnectedError extends Error {
  readonly isServerDisconnected = true;
  constructor(
    message = 'Servidor local desconectado — revisá la ventana de Kubi e intentá de nuevo.'
  ) {
    super(message);
    this.name = 'ServerDisconnectedError';
  }
}

type ServerStatusListener = (online: boolean) => void;
const statusListeners = new Set<ServerStatusListener>();
let lastKnownOnline = true;

export function notifyServerStatus(online: boolean): void {
  if (lastKnownOnline === online) return;
  lastKnownOnline = online;
  for (const listener of statusListeners) {
    try {
      listener(online);
    } catch {
      // Ignorar errores de listeners
    }
  }
}

export function subscribeServerStatus(listener: ServerStatusListener): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function isNetworkDisconnectError(err: unknown): boolean {
  if (err instanceof ServerDisconnectedError) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return false;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch|networkerror|load failed|err_connection_refused|fetch failed/i.test(
    msg
  );
}

/**
 * Wrapper centralizado para llamadas al servidor local de Kubi.
 * Detecta cortes del servidor local (`Failed to fetch`) y actualiza el estado global
 * para mostrar el banner discreto de reconexión en lugar de errores crudos.
 */
export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  try {
    const res = await fetch(input, init);
    notifyServerStatus(true);
    return res;
  } catch (err) {
    if (isNetworkDisconnectError(err)) {
      notifyServerStatus(false);
      throw new ServerDisconnectedError();
    }
    throw err;
  }
}

export async function checkServerHealth(): Promise<boolean> {
  try {
    const res = await fetch('/api/bots', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    const ok = res.ok;
    notifyServerStatus(ok);
    return ok;
  } catch {
    notifyServerStatus(false);
    return false;
  }
}

/**
 * Descarga validada: verifica `res.ok` antes de disparar el blob en el navegador,
 * evitando bajar un `.xlsx` o `.pdf` corrupto con un JSON de error adentro.
 */
export async function safeDownloadFile(
  downloadUrl: string,
  fileName: string
): Promise<void> {
  const res = await apiFetch(downloadUrl, { cache: 'no-store' });
  if (!res.ok) {
    let errMsg = `No se pudo descargar "${fileName}" (HTTP ${res.status}).`;
    try {
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as { error?: string };
        if (data.error) errMsg = data.error;
      }
    } catch {
      // Usar mensaje por defecto
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error(`El archivo "${fileName}" está vacío o no pudo leerse.`);
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

/**
 * Convierte una imagen del servidor local a PNG mediante `<canvas>` y la copia al
 * portapapeles para pegarla directo con `Ctrl + V`.
 */
export async function copyImageUrlToClipboard(imageUrl: string): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error(
      'Tu navegador no permite copiar imágenes directo al portapapeles. Usá "Descargar".'
    );
  }

  const res = await apiFetch(imageUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('No se pudo leer la imagen para copiarla.');
  }
  const sourceBlob = await res.blob();
  const objectUrl = URL.createObjectURL(sourceBlob);

  try {
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width || 1024;
          canvas.height = img.naturalHeight || img.height || 1024;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('No se pudo preparar el lienzo para copiar la imagen.'));
            return;
          }
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((outBlob) => {
            if (outBlob) resolve(outBlob);
            else reject(new Error('No se pudo convertir la imagen a PNG.'));
          }, 'image/png');
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('No se pudo cargar la imagen para copiarla.'));
      img.src = objectUrl;
    });

    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
