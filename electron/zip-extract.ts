/**
 * Unpacks a repository archive (GitHub's zipball) into a new folder, for "Copy files" in the
 * Clone dialog (main process; no Electron APIs, so it is tested in tests/git.test.ts).
 *
 * - The archive's single top folder ("owner-repo-1a2b3c4/") is dropped.
 * - `subpath` keeps only that folder (or file) of the repository, unpacked at the top.
 * - Every entry must stay inside the destination: absolute paths, "..", backslashes and drive
 *   letters are refused. Symbolic links are skipped (counted), never created.
 * - Limits guard against archives that unpack to far more than they weigh.
 */
import JSZip from 'jszip';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';

export const MAX_EXTRACT_BYTES = 8 * 1024 * 1024 * 1024;
export const MAX_EXTRACT_FILES = 500_000;

export class ExtractError extends Error {}

export interface ExtractResult {
  files: number;
  /** symbolic links left out */
  skipped: number;
}

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/** "a/b" if `name` is a safe relative path in the archive, else null. */
function cleanEntry(name: string): string | null {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return null;
  const parts = name.split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) return null;
  return parts.join('/');
}

export async function extractRepoZip(
  bytes: Uint8Array,
  dest: string,
  opts: { subpath?: string | null; onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<ExtractResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new ExtractError('The download isn’t a readable zip archive.');
  }
  const entries: { path: string; file: JSZip.JSZipObject }[] = [];
  zip.forEach((name, file) => {
    const path = cleanEntry(name);
    if (path === null) throw new ExtractError(`The archive has an unsafe entry (${name.slice(0, 200)}), so nothing was unpacked.`);
    entries.push({ path, file });
  });

  // drop the one top folder every entry shares
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  const strip = tops.size === 1 && entries.some((e) => e.path.includes('/')) ? `${[...tops][0]}/` : '';
  let list = entries.map((e) => ({ ...e, path: strip && e.path.startsWith(strip) ? e.path.slice(strip.length) : strip ? '' : e.path })).filter((e) => e.path);

  const sub = opts.subpath ? cleanEntry(opts.subpath) : null;
  if (opts.subpath && !sub) throw new ExtractError('That folder can’t be used.');
  if (sub) {
    const exact = list.find((e) => e.path === sub && !e.file.dir);
    if (exact) {
      // a single file: unpacked under its own name
      list = [{ ...exact, path: sub.split('/').pop()! }];
    } else {
      list = list
        .filter((e) => e.path.startsWith(`${sub}/`))
        .map((e) => ({ ...e, path: e.path.slice(sub.length + 1) }))
        .filter((e) => e.path);
    }
    if (!list.length) throw new ExtractError(`${sub} isn’t in the repository (at that branch).`);
  }

  const files = list.filter((e) => !e.file.dir);
  if (files.length > MAX_EXTRACT_FILES)
    throw new ExtractError(`The archive has more than ${MAX_EXTRACT_FILES.toLocaleString('en-US')} files. Clone it with git instead.`);

  const root = resolve(dest);
  await mkdir(root, { recursive: false });
  const inside = (p: string) => {
    const full = resolve(root, ...p.split('/'));
    const back = relative(root, full);
    if (!back || back.startsWith(`..${sep}`) || back === '..' || resolve(root, back) !== full)
      throw new ExtractError(`The archive has an unsafe entry (${p.slice(0, 200)}).`);
    return full;
  };

  let written = 0;
  let skipped = 0;
  let total = 0;
  for (const e of list) {
    if (opts.signal?.aborted) throw new ExtractError('Cancelled.');
    const full = inside(e.path);
    if (e.file.dir) {
      await mkdir(full, { recursive: true });
      continue;
    }
    const mode = typeof e.file.unixPermissions === 'number' ? e.file.unixPermissions : null;
    if (mode !== null && (mode & S_IFMT) === S_IFLNK) {
      skipped++;
      continue;
    }
    const data = await e.file.async('uint8array');
    total += data.length;
    if (total > MAX_EXTRACT_BYTES) throw new ExtractError('The archive unpacks to more than 8 GB. Clone it with git instead.');
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data, { mode: mode !== null && mode & 0o111 ? 0o755 : 0o644 });
    written++;
    if (written % 50 === 0) opts.onProgress?.(written, files.length);
  }
  opts.onProgress?.(written, files.length);
  return { files: written, skipped };
}
