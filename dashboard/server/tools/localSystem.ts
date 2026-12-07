import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FileMoveOperationInput {
  sourcePath: string;
  targetSubfolder?: string;
  targetPath?: string;
  newName?: string;
  reason?: string;
}

export interface OrganizeFilesArgs {
  baseFolder?: string;
  mode?: 'organize' | 'review_trash';
  sendToRecycleBin?: boolean;
  operations: FileMoveOperationInput[];
}

export interface ValidatedMovePlanItem {
  sourcePath: string;
  destinationPath: string;
  sendToRecycleBin: boolean;
  fileName: string;
  targetLabel: string;
  reason?: string;
}

const INSTALLER_AND_ARCHIVE_EXTS = new Set([
  '.exe',
  '.msi',
  '.msix',
  '.dmg',
  '.pkg',
  '.deb',
  '.AppImage',
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.iso',
]);

const CATEGORY_BY_EXT: Record<string, string> = {
  '.pdf': 'Documentos y PDFs',
  '.doc': 'Documentos y PDFs',
  '.docx': 'Documentos y PDFs',
  '.txt': 'Documentos y PDFs',
  '.md': 'Documentos y PDFs',
  '.rtf': 'Documentos y PDFs',
  '.ppt': 'Presentaciones',
  '.pptx': 'Presentaciones',
  '.xls': 'Planillas y Datos',
  '.xlsx': 'Planillas y Datos',
  '.csv': 'Planillas y Datos',
  '.json': 'Planillas y Datos',
  '.png': 'Imágenes',
  '.jpg': 'Imágenes',
  '.jpeg': 'Imágenes',
  '.webp': 'Imágenes',
  '.gif': 'Imágenes',
  '.svg': 'Imágenes',
  '.bmp': 'Imágenes',
  '.heic': 'Imágenes',
  '.mp4': 'Videos',
  '.mov': 'Videos',
  '.mkv': 'Videos',
  '.webm': 'Videos',
  '.avi': 'Videos',
  '.mp3': 'Audio',
  '.wav': 'Audio',
  '.ogg': 'Audio',
  '.flac': 'Audio',
  '.m4a': 'Audio',
  '.exe': 'Instaladores y Ejecutables',
  '.msi': 'Instaladores y Ejecutables',
  '.msix': 'Instaladores y Ejecutables',
  '.zip': 'Comprimidos',
  '.rar': 'Comprimidos',
  '.7z': 'Comprimidos',
  '.tar': 'Comprimidos',
  '.gz': 'Comprimidos',
  '.iso': 'Imágenes de Disco',
};

function roundGb(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.round((bytes / (1024 ** 3)) * 100) / 100;
}

function roundMb(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.round((bytes / (1024 ** 2)) * 100) / 100;
}

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInside(parentDir: string, candidatePath: string): boolean {
  const p = normalizeForCompare(parentDir);
  const c = normalizeForCompare(candidatePath);
  if (p === c) return true;
  const rel = path.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Valida estrictamente que una ruta de archivo o carpeta sea segura para mover/crear
 * y NO pertenezca a directorios críticos del sistema operativo ni al código fuente de Kubi.
 */
export function assertSafeUserPath(rawPath: string, repoRoot: string): string {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed) {
    throw new Error('Se recibió una ruta vacía.');
  }
  const resolved = path.resolve(trimmed);
  const norm = normalizeForCompare(resolved);

  // Bloquear raíces de disco (ej. C:\ o /)
  const parsed = path.parse(resolved);
  if (normalizeForCompare(parsed.root) === norm) {
    throw new Error(`Ruta bloqueada por seguridad (raíz de unidad): ${resolved}`);
  }

  // Bloquear rutas del sistema en Windows, macOS y Linux
  const winDrive = process.env.SystemDrive || 'C:';
  const blockedPrefixes = [
    process.env.SystemRoot || `${winDrive}\\Windows`,
    `${winDrive}\\Windows`,
    `${winDrive}\\Windows\\System32`,
    process.env.ProgramFiles || `${winDrive}\\Program Files`,
    process.env['ProgramFiles(x86)'] || `${winDrive}\\Program Files (x86)`,
    process.env.ProgramData || `${winDrive}\\ProgramData`,
    `${winDrive}\\$Recycle.Bin`,
    `${winDrive}\\Recovery`,
    path.join(os.homedir(), 'AppData'),
    path.join(os.homedir(), '.ssh'),
    path.join(os.homedir(), '.gnupg'),
    path.join(os.homedir(), '.aws'),
    '/System',
    '/Library',
    '/Applications',
    '/usr',
    '/bin',
    '/sbin',
    '/etc',
    '/var',
    '/proc',
    '/sys',
    '/dev',
    // Proteger el propio motor de Kubi (solo se permite bots/*/workspace si se tocara el repo)
    path.join(repoRoot, 'dashboard'),
    path.join(repoRoot, '.git'),
    path.join(repoRoot, '.agents'),
    path.join(repoRoot, 'node_modules'),
  ].filter(Boolean);

  for (const blocked of blockedPrefixes) {
    if (isSameOrInside(blocked, resolved)) {
      throw new Error(
        `Ruta protegida bloqueada por seguridad (${path.basename(blocked) || blocked}): ${resolved}`
      );
    }
  }

  const baseNameLower = path.basename(resolved).toLowerCase();
  if (
    baseNameLower === '.env' ||
    baseNameLower === 'connectors.local.json' ||
    baseNameLower === 'ntuser.dat'
  ) {
    throw new Error(`Archivo protegido bloqueado por seguridad: ${resolved}`);
  }

  // Exigir que esté dentro de la carpeta del usuario (o que sea una unidad secundaria fuera de carpetas de sistema)
  const home = os.homedir();
  const inHome = isSameOrInside(home, resolved);
  const isSecondaryDriveOnWin =
    process.platform === 'win32' &&
    parsed.root.toLowerCase() !== `${winDrive.toLowerCase()}\\`;

  if (!inHome && !isSecondaryDriveOnWin) {
    throw new Error(
      `Por seguridad, Kubi solo opera dentro de tu carpeta de usuario (${home}) o unidades de datos secundarias.`
    );
  }

  return resolved;
}

/**
 * Resuelve alias cotidianos en español/inglés ("Descargas", "Escritorio", "Documentos", etc.)
 * contemplando redirecciones habituales de OneDrive en Windows.
 */
export function resolveUserFolderAlias(inputFolder: string, repoRoot?: string): string {
  const raw = String(inputFolder ?? '').trim();
  const home = os.homedir();
  const oneDrive =
    process.env.OneDriveConsumer || process.env.OneDrive || path.join(home, 'OneDrive');

  const pickExisting = (candidates: string[]): string => {
    for (const c of candidates) {
      try {
        if (fsSync.existsSync(c) && fsSync.statSync(c).isDirectory()) {
          return c;
        }
      } catch {
        // Ignorar candidato inaccesible
      }
    }
    return candidates[0];
  };

  const key = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^~[\\/]/, '')
    .trim();

  if (!key || key === 'descargas' || key === 'downloads' || key === 'mis descargas') {
    return pickExisting([
      path.join(home, 'Downloads'),
      path.join(home, 'Descargas'),
      path.join(oneDrive, 'Downloads'),
      path.join(oneDrive, 'Descargas'),
    ]);
  }
  if (key === 'escritorio' || key === 'desktop' || key === 'mi escritorio') {
    return pickExisting([
      path.join(oneDrive, 'Desktop'),
      path.join(oneDrive, 'Escritorio'),
      path.join(home, 'Desktop'),
      path.join(home, 'Escritorio'),
    ]);
  }
  if (key === 'documentos' || key === 'documents' || key === 'mis documentos') {
    return pickExisting([
      path.join(oneDrive, 'Documents'),
      path.join(oneDrive, 'Documentos'),
      path.join(home, 'Documents'),
      path.join(home, 'Documentos'),
    ]);
  }
  if (key === 'imagenes' || key === 'pictures' || key === 'fotos' || key === 'mis imagenes') {
    return pickExisting([
      path.join(oneDrive, 'Pictures'),
      path.join(oneDrive, 'Imágenes'),
      path.join(home, 'Pictures'),
      path.join(home, 'Imágenes'),
    ]);
  }
  if (key === 'videos' || key === 'mis videos') {
    return pickExisting([path.join(home, 'Videos'), path.join(oneDrive, 'Videos')]);
  }
  if (key === 'musica' || key === 'music') {
    return pickExisting([path.join(home, 'Music'), path.join(home, 'Música')]);
  }

  const expanded = raw.startsWith('~')
    ? path.join(home, raw.slice(1).replace(/^[\\/]+/, ''))
    : path.isAbsolute(raw)
      ? raw
      : path.join(home, raw);

  if (repoRoot) {
    return assertSafeUserPath(expanded, repoRoot);
  }
  return path.resolve(expanded);
}

// ============================================================================
// 1. get_pc_specs (Solo lectura)
// ============================================================================

export async function getPcSpecs(): Promise<Record<string, unknown>> {
  const cpus = os.cpus();
  const fallbackCpuModel = cpus[0]?.model?.trim() || 'CPU desconocida';
  const logicalCores = cpus.length;
  const totalRamGb = roundGb(os.totalmem());
  const freeRamGb = roundGb(os.freemem());
  const usedRamGb = Math.round((totalRamGb - freeRamGb) * 100) / 100;

  if (process.platform === 'win32') {
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$ErrorActionPreference = "SilentlyContinue"',
      '$cpu = Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed',
      '$gpu = Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, DriverVersion, VideoProcessor',
      '$osInfo = Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, OSArchitecture, TotalVisibleMemorySize, FreePhysicalMemory',
      '$disks = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, VolumeName, Size, FreeSpace',
      '[PSCustomObject]@{ cpu = $cpu; gpu = $gpu; os = $osInfo; disks = $disks } | ConvertTo-Json -Depth 4 -Compress',
    ].join('; ');

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { timeout: 12000, maxBuffer: 2 * 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
      const toArr = (v: unknown): Array<Record<string, unknown>> =>
        Array.isArray(v)
          ? (v as Array<Record<string, unknown>>)
          : v && typeof v === 'object'
            ? [v as Record<string, unknown>]
            : [];

      const cpuList = toArr(parsed.cpu).map((c) => ({
        name: String(c.Name ?? fallbackCpuModel).trim(),
        physicalCores: Number(c.NumberOfCores ?? logicalCores),
        logicalThreads: Number(c.NumberOfLogicalProcessors ?? logicalCores),
        maxClockMhz: Number(c.MaxClockSpeed ?? 0),
      }));

      const gpuList = toArr(parsed.gpu).map((g) => {
        const rawVram = Number(g.AdapterRAM ?? 0);
        // Nota: Win32_VideoController AdapterRAM es uint32 (tope reportado ~4 GB en algunas GPUs modernas)
        const vramGb = rawVram > 0 ? roundGb(rawVram) : null;
        return {
          name: String(g.Name ?? 'GPU integrada').trim(),
          reportedVramGb: vramGb,
          vramNote:
            vramGb && vramGb >= 3.9 && vramGb <= 4.1
              ? 'WMI limita el entero de 32 bits a ~4 GB; inferir VRAM real por el modelo exacto de la GPU si es superior.'
              : undefined,
          driverVersion: String(g.DriverVersion ?? '').trim() || undefined,
        };
      });

      const osRec = (parsed.os ?? {}) as Record<string, unknown>;
      const disks = toArr(parsed.disks).map((d) => {
        const sizeBytes = Number(d.Size ?? 0);
        const freeBytes = Number(d.FreeSpace ?? 0);
        const totalGb = roundGb(sizeBytes);
        const freeGb = roundGb(freeBytes);
        const usedPercent =
          sizeBytes > 0 ? Math.round(((sizeBytes - freeBytes) / sizeBytes) * 100) : 0;
        return {
          drive: String(d.DeviceID ?? ''),
          label: String(d.VolumeName ?? '').trim() || 'Disco Local',
          totalGb,
          freeGb,
          usedPercent,
        };
      });

      return {
        ok: true,
        platform: 'Windows',
        os: {
          name: String(osRec.Caption ?? `Windows ${os.release()}`).trim(),
          version: String(osRec.Version ?? os.release()),
          architecture: String(osRec.OSArchitecture ?? os.arch()),
        },
        cpu: cpuList.length > 0 ? cpuList : [{ name: fallbackCpuModel, logicalThreads: logicalCores }],
        gpus: gpuList,
        ram: {
          totalGb: totalRamGb,
          freeGb: freeRamGb,
          usedGb: usedRamGb,
          usedPercent: totalRamGb > 0 ? Math.round((usedRamGb / totalRamGb) * 100) : 0,
        },
        disks,
      };
    } catch {
      // Fallback limpio si PowerShell está restringido
    }
  }

  // Fallback macOS / Linux / genérico
  let disks: Array<Record<string, unknown>> = [];
  if (process.platform !== 'win32') {
    try {
      const { stdout } = await execFileAsync('df', ['-k'], { timeout: 6000 });
      disks = stdout
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.trim().split(/\s+/))
        .filter((cols) => cols.length >= 6 && cols[0].startsWith('/dev/'))
        .map((cols) => {
          const totalBytes = Number(cols[1]) * 1024;
          const availBytes = Number(cols[3]) * 1024;
          return {
            drive: cols[5],
            totalGb: roundGb(totalBytes),
            freeGb: roundGb(availBytes),
            usedPercent: cols[4],
          };
        });
    } catch {
      disks = [];
    }
  }

  return {
    ok: true,
    platform: process.platform,
    os: {
      name: `${os.type()} ${os.release()}`,
      architecture: os.arch(),
    },
    cpu: [{ name: fallbackCpuModel, logicalThreads: logicalCores }],
    gpus: [{ name: 'No detectada en modo fallback sin WMI' }],
    ram: {
      totalGb: totalRamGb,
      freeGb: freeRamGb,
      usedGb: usedRamGb,
    },
    disks,
  };
}

// ============================================================================
// 2. inspect_folder (Solo lectura)
// ============================================================================

async function quickPartialHash(filePath: string, size: number): Promise<string> {
  const CHUNK = 64 * 1024;
  const fh = await fs.open(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    hash.update(String(size));
    const headBuf = Buffer.alloc(Math.min(CHUNK, size));
    const { bytesRead: headRead } = await fh.read(headBuf, 0, headBuf.length, 0);
    hash.update(headBuf.subarray(0, headRead));

    if (size > CHUNK * 2) {
      const tailBuf = Buffer.alloc(CHUNK);
      const { bytesRead: tailRead } = await fh.read(tailBuf, 0, CHUNK, size - CHUNK);
      hash.update(tailBuf.subarray(0, tailRead));
    }
    return hash.digest('hex').slice(0, 24);
  } finally {
    await fh.close();
  }
}

export async function inspectFolder(
  args: Record<string, unknown>,
  repoRoot: string
): Promise<Record<string, unknown>> {
  const rawFolder = typeof args.folder === 'string' ? args.folder : 'Descargas';
  const includeSubfolders = Boolean(args.include_subfolders);
  const resolvedFolder = resolveUserFolderAlias(rawFolder, repoRoot);

  let dirStat;
  try {
    dirStat = await fs.stat(resolvedFolder);
  } catch {
    return {
      ok: false,
      error: `No se encontró la carpeta "${rawFolder}" (${resolvedFolder}). Verificá la ruta.`,
    };
  }
  if (!dirStat.isDirectory()) {
    return { ok: false, error: `La ruta "${resolvedFolder}" no es una carpeta.` };
  }

  interface ScannedFile {
    name: string;
    fullPath: string;
    relativePath: string;
    ext: string;
    category: string;
    sizeBytes: number;
    sizeMb: number;
    modifiedAt: string;
    ageDays: number;
  }

  const files: ScannedFile[] = [];
  const subfolders: string[] = [];
  const MAX_FILES = 1400;
  const nowMs = Date.now();

  const scanDir = async (dirPath: string, depth: number) => {
    if (files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= MAX_FILES) break;
      if (entry.name.startsWith('.') || entry.name === 'desktop.ini' || entry.name === 'Thumbs.db') {
        continue;
      }
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (depth === 0) subfolders.push(entry.name);
        if (includeSubfolders && depth < 1 && entry.name !== '_Para_Revisar_Kubi') {
          await scanDir(full, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;

      try {
        const st = await fs.stat(full);
        const ext = path.extname(entry.name).toLowerCase();
        const category = CATEGORY_BY_EXT[ext] ?? 'Otros';
        const ageDays = Math.max(0, Math.floor((nowMs - st.mtimeMs) / (1000 * 60 * 60 * 24)));
        files.push({
          name: entry.name,
          fullPath: full,
          relativePath: path.relative(resolvedFolder, full).replace(/\\/g, '/'),
          ext: ext || '(sin extensión)',
          category,
          sizeBytes: st.size,
          sizeMb: roundMb(st.size),
          modifiedAt: st.mtime.toISOString().slice(0, 10),
          ageDays,
        });
      } catch {
        // Ignorar archivo bloqueado
      }
    }
  };

  await scanDir(resolvedFolder, 0);

  const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
  const byCategory: Record<string, { count: number; totalMb: number }> = {};
  for (const f of files) {
    const bucket = byCategory[f.category] ?? { count: 0, totalMb: 0 };
    bucket.count += 1;
    bucket.totalMb = Math.round((bucket.totalMb + f.sizeMb) * 100) / 100;
    byCategory[f.category] = bucket;
  }

  const largestFiles = [...files]
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 15)
    .map((f) => ({
      name: f.name,
      fullPath: f.fullPath,
      sizeMb: f.sizeMb,
      category: f.category,
      modifiedAt: f.modifiedAt,
    }));

  const oldInstallersAndArchives = files
    .filter((f) => INSTALLER_AND_ARCHIVE_EXTS.has(f.ext) && f.ageDays >= 14)
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 20)
    .map((f) => ({
      name: f.name,
      fullPath: f.fullPath,
      sizeMb: f.sizeMb,
      ageDays: f.ageDays,
      modifiedAt: f.modifiedAt,
    }));

  // Detectar duplicados exactos por tamaño + hash parcial rápido (archivos >= 4 KB)
  const sizeGroups = new Map<number, ScannedFile[]>();
  for (const f of files) {
    if (f.sizeBytes < 4096) continue;
    const list = sizeGroups.get(f.sizeBytes) ?? [];
    list.push(f);
    sizeGroups.set(f.sizeBytes, list);
  }

  const duplicateGroups: Array<{
    sizeMb: number;
    wastedMb: number;
    files: Array<{ name: string; fullPath: string; modifiedAt: string }>;
  }> = [];

  let hashedChecks = 0;
  for (const [, sameSizeFiles] of sizeGroups) {
    if (sameSizeFiles.length < 2 || hashedChecks > 160) continue;
    const byHash = new Map<string, ScannedFile[]>();
    for (const candidate of sameSizeFiles) {
      if (hashedChecks > 160) break;
      try {
        hashedChecks += 1;
        const h = await quickPartialHash(candidate.fullPath, candidate.sizeBytes);
        const arr = byHash.get(h) ?? [];
        arr.push(candidate);
        byHash.set(h, arr);
      } catch {
        // Ignorar si no se pudo leer
      }
    }
    for (const [, dupes] of byHash) {
      if (dupes.length >= 2) {
        const sorted = [...dupes].sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt));
        duplicateGroups.push({
          sizeMb: sorted[0].sizeMb,
          wastedMb: roundMb(sorted[0].sizeBytes * (sorted.length - 1)),
          files: sorted.map((d) => ({
            name: d.name,
            fullPath: d.fullPath,
            modifiedAt: d.modifiedAt,
          })),
        });
      }
    }
  }

  duplicateGroups.sort((a, b) => b.wastedMb - a.wastedMb);

  // Muestra de archivos sueltos para que el Kubi pueda armar un plan de ordenamiento real
  const sampleFiles = files.slice(0, 60).map((f) => ({
    name: f.name,
    fullPath: f.fullPath,
    category: f.category,
    sizeMb: f.sizeMb,
    modifiedAt: f.modifiedAt,
  }));

  return {
    ok: true,
    folderPath: resolvedFolder,
    totalFilesScanned: files.length,
    truncatedAtLimit: files.length >= MAX_FILES,
    existingSubfolders: subfolders.slice(0, 30),
    totalSizeMb: roundMb(totalBytes),
    totalSizeGb: roundGb(totalBytes),
    byCategory,
    largestFiles,
    oldInstallersAndArchives,
    duplicateGroups: duplicateGroups.slice(0, 15),
    sampleFiles,
  };
}

// ============================================================================
// 3. organize_or_move_files (Escritura — SIEMPRE requiere Confirmación Visual)
// ============================================================================

function sanitizeRelativeSubfolder(raw: string): string {
  const parts = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) =>
      segment
        .replace(/[\u0000-\u001f<>:"|?*]/g, '')
        .replace(/^\.+$/, '')
        .trim()
    )
    .filter(Boolean);
  return parts.join(path.sep) || '_Ordenado_Kubi';
}

function sanitizeDestFileName(raw: string, fallbackName: string): string {
  const cleaned = path
    .basename(String(raw ?? '').replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallbackName;
  // Conservar la extensión original si el nuevo nombre omitió extensión
  const origExt = path.extname(fallbackName);
  const newExt = path.extname(cleaned);
  return !newExt && origExt ? `${cleaned}${origExt}` : cleaned;
}

export function validateAndBuildMovePlan(
  rawArgs: Record<string, unknown>,
  repoRoot: string
): {
  baseFolder: string;
  mode: 'organize' | 'review_trash';
  sendToRecycleBin: boolean;
  items: ValidatedMovePlanItem[];
  summaryLines: string[];
} {
  const mode: 'organize' | 'review_trash' =
    rawArgs.mode === 'review_trash' ? 'review_trash' : 'organize';
  const sendToRecycleBin =
    mode === 'review_trash' && Boolean(rawArgs.sendToRecycleBin) && process.platform === 'win32';

  const rawBase = typeof rawArgs.baseFolder === 'string' ? rawArgs.baseFolder : 'Descargas';
  const baseFolder = assertSafeUserPath(resolveUserFolderAlias(rawBase, repoRoot), repoRoot);

  const rawOps = Array.isArray(rawArgs.operations) ? rawArgs.operations : [];
  if (rawOps.length === 0) {
    throw new Error('No se indicaron archivos para mover u organizar.');
  }
  if (rawOps.length > 300) {
    throw new Error('Por seguridad, se pueden mover hasta 300 archivos por lote.');
  }

  const todayFolder = new Date().toISOString().slice(0, 10);
  const items: ValidatedMovePlanItem[] = [];

  for (const op of rawOps) {
    const rec = (op ?? {}) as Record<string, unknown>;
    const rawSrc = typeof rec.sourcePath === 'string' ? rec.sourcePath.trim() : '';
    if (!rawSrc) continue;

    const fullSrc = path.isAbsolute(rawSrc) ? rawSrc : path.join(baseFolder, rawSrc);
    const safeSrc = assertSafeUserPath(fullSrc, repoRoot);
    const origName = path.basename(safeSrc);
    const finalName =
      typeof rec.newName === 'string' && rec.newName.trim()
        ? sanitizeDestFileName(rec.newName, origName)
        : origName;

    if (sendToRecycleBin) {
      items.push({
        sourcePath: safeSrc,
        destinationPath: 'RECYCLE_BIN',
        sendToRecycleBin: true,
        fileName: origName,
        targetLabel: 'Papelera de reciclaje',
        reason: typeof rec.reason === 'string' ? rec.reason.trim() : undefined,
      });
      continue;
    }

    let destDir: string;
    let targetLabel: string;
    if (mode === 'review_trash') {
      const reviewRel = path.join('_Para_Revisar_Kubi', todayFolder);
      destDir = assertSafeUserPath(path.join(baseFolder, reviewRel), repoRoot);
      targetLabel = `_Para_Revisar_Kubi/${todayFolder}/`;
    } else if (typeof rec.targetPath === 'string' && rec.targetPath.trim()) {
      const candidateTarget = path.isAbsolute(rec.targetPath)
        ? rec.targetPath
        : path.join(baseFolder, rec.targetPath);
      destDir = assertSafeUserPath(candidateTarget, repoRoot);
      targetLabel = path.relative(baseFolder, destDir).replace(/\\/g, '/') || destDir;
    } else {
      const sub = sanitizeRelativeSubfolder(
        typeof rec.targetSubfolder === 'string' ? rec.targetSubfolder : 'Ordenados'
      );
      destDir = assertSafeUserPath(path.join(baseFolder, sub), repoRoot);
      targetLabel = `${sub.replace(/\\/g, '/')}/`;
    }

    const fullDest = assertSafeUserPath(path.join(destDir, finalName), repoRoot);
    if (normalizeForCompare(safeSrc) === normalizeForCompare(fullDest)) continue;

    items.push({
      sourcePath: safeSrc,
      destinationPath: fullDest,
      sendToRecycleBin: false,
      fileName: origName,
      targetLabel: finalName !== origName ? `${targetLabel}${finalName}` : targetLabel,
      reason: typeof rec.reason === 'string' ? rec.reason.trim() : undefined,
    });
  }

  if (items.length === 0) {
    throw new Error('Ninguno de los archivos indicados requiere moverse.');
  }

  const previewSlice = items.slice(0, 8).map((it) => `• ${it.fileName} → ${it.targetLabel}`);
  if (items.length > 8) {
    previewSlice.push(`• ...y ${items.length - 8} archivo(s) más.`);
  }

  return {
    baseFolder,
    mode,
    sendToRecycleBin,
    items,
    summaryLines: [
      `Carpeta base: ${baseFolder}`,
      `Total a mover: ${items.length} archivo(s) (${
        sendToRecycleBin
          ? 'enviar a la Papelera de reciclaje'
          : mode === 'review_trash'
            ? 'aislar en _Para_Revisar_Kubi sin borrar nada'
            : 'organizar en subcarpetas sin borrar nada'
      })`,
      ...previewSlice,
    ],
  };
}

async function resolveNonCollidingPath(destPath: string): Promise<string> {
  const dir = path.dirname(destPath);
  const ext = path.extname(destPath);
  const stem = path.basename(destPath, ext);
  let candidate = destPath;
  for (let n = 2; n < 500; n += 1) {
    try {
      await fs.access(candidate);
      candidate = path.join(dir, `${stem} (${n})${ext}`);
    } catch {
      return candidate;
    }
  }
  return path.join(dir, `${stem} (${Date.now()})${ext}`);
}

async function moveToWindowsRecycleBin(filePath: string): Promise<void> {
  const ps = [
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    '[Microsoft.VisualBasic.FileIO.FileSystem]::MoveFile($env:KUBI_TARGET_FILE, "OnlyErrorDialogs", "SendToRecycleBin")',
  ].join('; ');
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    {
      timeout: 15000,
      env: { ...process.env, KUBI_TARGET_FILE: filePath },
    }
  );
}

export async function executeValidatedMovePlan(
  rawArgs: Record<string, unknown>,
  repoRoot: string
): Promise<Record<string, unknown>> {
  const plan = validateAndBuildMovePlan(rawArgs, repoRoot);
  const moved: Array<{ from: string; to: string }> = [];
  const skipped: Array<{ file: string; error: string }> = [];

  for (const item of plan.items) {
    try {
      const st = await fs.stat(item.sourcePath);
      if (!st.isFile()) {
        skipped.push({ file: item.fileName, error: 'No es un archivo regular.' });
        continue;
      }

      if (item.sendToRecycleBin) {
        await moveToWindowsRecycleBin(item.sourcePath);
        moved.push({ from: item.sourcePath, to: 'Papelera de reciclaje' });
        continue;
      }

      await fs.mkdir(path.dirname(item.destinationPath), { recursive: true });
      const finalDest = await resolveNonCollidingPath(item.destinationPath);
      await fs.rename(item.sourcePath, finalDest);
      moved.push({ from: item.sourcePath, to: finalDest });
    } catch (err) {
      skipped.push({
        file: item.fileName,
        error: err instanceof Error ? err.message : 'No se pudo mover',
      });
    }
  }

  // Guardar manifiesto de deshacer local
  if (moved.some((m) => m.to !== 'Papelera de reciclaje')) {
    const undoPath = path.join(plan.baseFolder, '.kubi_move_undo.json');
    await fs
      .writeFile(
        undoPath,
        JSON.stringify(
          {
            executedAt: new Date().toISOString(),
            baseFolder: plan.baseFolder,
            moved,
          },
          null,
          2
        ),
        'utf-8'
      )
      .catch(() => undefined);
  }

  return {
    ok: true,
    baseFolder: plan.baseFolder,
    movedCount: moved.length,
    skippedCount: skipped.length,
    moved: moved.slice(0, 40),
    skipped: skipped.slice(0, 20),
    safetyNote: 'Ningún archivo fue eliminado de forma permanente.',
  };
}

// ============================================================================
// 4. web_fetch y youtube_research (Solo lectura)
// ============================================================================

function assertSafePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`URL inválida: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs con http:// o https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Bloqueado por seguridad: no se permite consultar direcciones locales/privadas.');
  }
  return parsed;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function htmlToCleanText(html: string, maxChars = 18000): {
  title: string;
  description: string;
  text: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ??
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1].trim()) : '';

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    title,
    description,
    text: decoded.length > maxChars ? `${decoded.slice(0, maxChars)}\n[...texto truncado...]` : decoded,
  };
}

export async function webFetchClean(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawUrl = typeof args.url === 'string' ? args.url : '';
  const parsed = assertSafePublicUrl(rawUrl);

  const res = await fetch(parsed.toString(), {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
      'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: `El sitio devolvió HTTP ${res.status}` };
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const rawText = (await res.text()).slice(0, 1_500_000);

  if (contentType.includes('application/json')) {
    return {
      ok: true,
      url: res.url || parsed.toString(),
      contentType,
      text: rawText.slice(0, 18000),
    };
  }

  if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
    return {
      ok: true,
      url: res.url || parsed.toString(),
      contentType,
      text: rawText.slice(0, 18000),
    };
  }

  const extracted = htmlToCleanText(rawText, 18000);
  return {
    ok: true,
    url: res.url || parsed.toString(),
    title: extracted.title,
    description: extracted.description,
    text: extracted.text,
  };
}

function extractBalancedJsonObject(source: string, marker: string): unknown | null {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;
  const startBrace = source.indexOf('{', idx + marker.length);
  if (startBrace === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(startBrace, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractYoutubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const shortsMatch = u.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
      if (shortsMatch) return shortsMatch[1];
    }
  } catch {
    // No es URL
  }
  return null;
}

function readYtText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const rec = node as Record<string, unknown>;
  if (typeof rec.simpleText === 'string') return rec.simpleText;
  if (Array.isArray(rec.runs)) {
    return rec.runs
      .map((r) => (r && typeof r === 'object' ? String((r as Record<string, unknown>).text ?? '') : ''))
      .join('');
  }
  return '';
}

function collectVideoRenderers(node: unknown, out: Array<Record<string, unknown>>, limit: number) {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectVideoRenderers(item, out, limit);
    }
    return;
  }
  const rec = node as Record<string, unknown>;
  if (rec.videoRenderer && typeof rec.videoRenderer === 'object') {
    out.push(rec.videoRenderer as Record<string, unknown>);
    if (out.length >= limit) return;
  }
  for (const val of Object.values(rec)) {
    if (out.length >= limit) break;
    if (val && typeof val === 'object') {
      collectVideoRenderers(val, out, limit);
    }
  }
}

async function fetchYoutubeVideoDetailsAndTranscript(videoId: string): Promise<Record<string, unknown>> {
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=es`;
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
  };

  const res = await fetch(watchUrl, {
    headers,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    return { videoId, url: watchUrl, error: `HTTP ${res.status} al leer video de YouTube.` };
  }
  const html = await res.text();
  const playerResp =
    (extractBalancedJsonObject(html, 'var ytInitialPlayerResponse =') as Record<string, unknown> | null) ??
    (extractBalancedJsonObject(html, 'ytInitialPlayerResponse =') as Record<string, unknown> | null);

  const details = ((playerResp?.videoDetails ?? {}) as Record<string, unknown>);
  const title =
    String(details.title ?? '').trim() ||
    htmlToCleanText(html, 500).title.replace(/\s*-\s*YouTube$/i, '');
  const channel = String(details.author ?? '').trim();
  const viewCount = Number(details.viewCount ?? 0) || undefined;
  const durationSeconds = Number(details.lengthSeconds ?? 0) || undefined;
  const shortDescription = String(details.shortDescription ?? '').trim().slice(0, 2800);
  const keywords = Array.isArray(details.keywords) ? details.keywords.slice(0, 20) : [];

  // Intentar extraer transcripción limpia desde captionTracks
  let transcript = '';
  let transcriptLanguage = '';
  try {
    const captionsRoot = (playerResp?.captions ?? {}) as Record<string, unknown>;
    const tracklist = (captionsRoot.playerCaptionsTracklistRenderer ?? {}) as Record<string, unknown>;
    const tracks = Array.isArray(tracklist.captionTracks)
      ? (tracklist.captionTracks as Array<Record<string, unknown>>)
      : [];

    if (tracks.length > 0) {
      const picked =
        tracks.find((t) => /^es/i.test(String(t.languageCode ?? ''))) ??
        tracks.find((t) => /^en/i.test(String(t.languageCode ?? ''))) ??
        tracks[0];

      const baseUrl = typeof picked?.baseUrl === 'string' ? picked.baseUrl : '';
      transcriptLanguage = String(picked?.languageCode ?? '');
      if (baseUrl) {
        const json3Url = baseUrl.includes('fmt=') ? baseUrl : `${baseUrl}&fmt=json3`;
        const capRes = await fetch(json3Url, {
          headers,
          signal: AbortSignal.timeout(9000),
        });
        if (capRes.ok) {
          const capRaw = await capRes.text();
          if (capRaw.trim().startsWith('{')) {
            const capJson = JSON.parse(capRaw) as {
              events?: Array<{ segs?: Array<{ utf8?: string }> }>;
            };
            const lines: string[] = [];
            for (const ev of capJson.events ?? []) {
              const segText = (ev.segs ?? [])
                .map((s) => s.utf8 ?? '')
                .join('')
                .replace(/\s+/g, ' ')
                .trim();
              if (segText) lines.push(segText);
            }
            transcript = lines.join(' ').slice(0, 14000);
          } else {
            // Fallback XML (<text start="..." dur="...">...</text>)
            const matches = [...capRaw.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)];
            transcript = matches
              .map((m) => decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim())
              .filter(Boolean)
              .join(' ')
              .slice(0, 14000);
          }
        }
      }
    }
  } catch {
    // Subtítulos no disponibles o deshabilitados por el autor
  }

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title,
    channel,
    viewCount,
    durationSeconds,
    keywords,
    description: shortDescription,
    transcriptAvailable: Boolean(transcript),
    transcriptLanguage: transcript ? transcriptLanguage : undefined,
    transcript: transcript || undefined,
  };
}

export async function youtubeResearch(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const videoInput =
    typeof args.video_url_or_id === 'string' ? args.video_url_or_id.trim() : '';
  const maxResults = Math.max(
    1,
    Math.min(15, Number(args.max_results ?? 8) || 8)
  );
  const fetchTopTranscripts = Math.max(
    0,
    Math.min(3, Number(args.include_transcripts_count ?? (videoInput ? 1 : 1)) || 0)
  );

  // Si se pasó un link o ID directo de YouTube
  if (videoInput) {
    const directId = extractYoutubeVideoId(videoInput);
    if (!directId) {
      return { ok: false, error: `No se pudo extraer un ID de video válido de "${videoInput}".` };
    }
    const detail = await fetchYoutubeVideoDetailsAndTranscript(directId);
    return { ok: true, mode: 'video_detail', video: detail };
  }

  if (!query) {
    return {
      ok: false,
      error: 'Indicá un término de búsqueda (query) o una URL/ID de video (video_url_or_id).',
    };
  }

  // Si el usuario puso un link en query por error
  const idInQuery = extractYoutubeVideoId(query);
  if (idInQuery) {
    const detail = await fetchYoutubeVideoDetailsAndTranscript(idInQuery);
    return { ok: true, mode: 'video_detail', video: detail };
  }

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=es`;
  const res = await fetch(searchUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    return { ok: false, error: `YouTube devolvió HTTP ${res.status}.` };
  }

  const html = await res.text();
  const initialData =
    extractBalancedJsonObject(html, 'var ytInitialData =') ??
    extractBalancedJsonObject(html, 'ytInitialData =');

  const rawRenderers: Array<Record<string, unknown>> = [];
  collectVideoRenderers(initialData, rawRenderers, maxResults);

  const videos = rawRenderers.map((vr) => {
    const videoId = String(vr.videoId ?? '');
    const snippetArr = Array.isArray(
      (vr.detailedMetadataSnippets as Array<Record<string, unknown>> | undefined)
    )
      ? (vr.detailedMetadataSnippets as Array<Record<string, unknown>>)
      : [];
    const snippet = snippetArr.length > 0 ? readYtText(snippetArr[0].snippetText) : '';

    return {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: readYtText(vr.title),
      channel: readYtText(vr.ownerText) || readYtText(vr.longBylineText),
      viewsText: readYtText(vr.viewCountText) || readYtText(vr.shortViewCountText),
      publishedTime: readYtText(vr.publishedTimeText),
      duration: readYtText(vr.lengthText),
      snippet,
    };
  });

  const transcripts: Array<Record<string, unknown>> = [];
  if (fetchTopTranscripts > 0 && videos.length > 0) {
    const topSlice = videos.slice(0, fetchTopTranscripts);
    for (const v of topSlice) {
      if (!v.videoId) continue;
      try {
        const det = await fetchYoutubeVideoDetailsAndTranscript(v.videoId);
        transcripts.push(det);
      } catch {
        // Ignorar fallo individual de subtítulo
      }
    }
  }

  return {
    ok: true,
    mode: 'search',
    query,
    totalFound: videos.length,
    videos,
    analyzedTopVideos: transcripts.length > 0 ? transcripts : undefined,
  };
}
