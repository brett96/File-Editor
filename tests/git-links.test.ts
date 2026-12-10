import JSZip from 'jszip';
import { mkdtempSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isGithubOwner, isGithubRepoName, linkFolderName, parseRepoLink, safeFolderName } from '../src/core/git/parse';
import { extractRepoZip } from '../electron/zip-extract';

describe('repository links', () => {
  const gh = (input: string) => {
    const l = parseRepoLink(input);
    return l && { url: l.cloneUrl, gh: l.github && `${l.github.owner}/${l.github.repo}`, ref: l.ref, commit: l.refIsCommit, path: l.path, folder: l.folderName };
  };

  it('reads GitHub pages, shorthand and pasted commands', () => {
    const plain = { url: 'https://github.com/acme/app.git', gh: 'acme/app', ref: null, commit: false, path: null, folder: 'app' };
    for (const s of [
      'acme/app',
      'github.com/acme/app',
      'https://github.com/acme/app',
      'https://github.com/acme/app.git',
      'https://www.github.com/acme/app/',
      'https://github.com/acme/app?tab=readme',
      'https://github.com/acme/app/issues/12',
      '  <https://github.com/acme/app>  ',
      'git clone https://github.com/acme/app.git',
      'gh repo clone acme/app',
      'git clone --depth 1 https://github.com/acme/app',
    ]) {
      expect(gh(s), s).toEqual(plain);
    }
    expect(gh('https://github.com/acme/app/tree/dev')).toMatchObject({ ref: 'dev', path: null });
    expect(gh('https://github.com/acme/app/tree/main/packages/ui')).toMatchObject({ ref: 'main', path: 'packages/ui', folder: 'app' });
    expect(gh('https://github.com/acme/app/blob/v1.2/src/a%20b.ts')).toMatchObject({ ref: 'v1.2', path: 'src/a b.ts' });
    expect(gh('https://github.com/acme/app/commit/0123456789abcdef0123456789abcdef01234567')).toMatchObject({ ref: '0123456789abcdef0123456789abcdef01234567', commit: true });
    expect(gh('https://github.com/acme/app/releases/tag/v2.0.0')).toMatchObject({ ref: 'v2.0.0', commit: false });
    expect(gh('https://github.com/acme/app/archive/refs/heads/main.zip')).toMatchObject({ ref: 'main' });
    expect(gh('https://github.com/acme/app/archive/refs/tags/v1.zip')).toMatchObject({ ref: 'v1' });
  });

  it('keeps SSH URLs as they are, and reads other hosts', () => {
    expect(gh('git@github.com:acme/app.git')).toMatchObject({ url: 'git@github.com:acme/app.git', gh: 'acme/app' });
    expect(gh('https://gitlab.com/group/sub/proj/-/tree/main/docs')).toEqual({ url: 'https://gitlab.com/group/sub/proj.git', gh: null, ref: 'main', commit: false, path: 'docs', folder: 'proj' });
    expect(gh('https://bitbucket.org/team/repo/src/develop/lib')).toMatchObject({ url: 'https://bitbucket.org/team/repo.git', ref: 'develop', path: 'lib' });
    expect(gh('https://git.example.com/x/y.git')).toMatchObject({ url: 'https://git.example.com/x/y.git', gh: null, folder: 'y' });
    expect(gh('ssh://git@host:22/x/y.git')).toMatchObject({ gh: null, folder: 'y' });
  });

  it('refuses things that aren’t repositories or are unsafe', () => {
    for (const bad of ['', 'hello', 'a b/c', '--upload-pack=x', 'ext::sh -c x', 'https://github.com/acme', 'https://github.com/-x/app', 'https://github.com/acme/..', 'javascript:alert(1)']) {
      expect(parseRepoLink(bad), bad).toBeNull();
    }
    // a bad path inside a good link is dropped, not trusted
    expect(parseRepoLink('https://github.com/acme/app/tree/main/../../etc')?.path).toBeNull();
    expect(parseRepoLink('https://github.com/acme/app/tree/..%2F..%2Fx/a')?.ref).toBeNull();
  });

  it('names folders and checks GitHub names', () => {
    const l = parseRepoLink('https://github.com/acme/app/tree/main/packages/ui-kit')!;
    expect(linkFolderName(l, false)).toBe('app');
    expect(linkFolderName(l, true)).toBe('ui-kit');
    expect(safeFolderName('My App!')).toBe('My-App');
    expect(safeFolderName('...', 'x')).toBe('x');
    expect(isGithubRepoName('my-app.v2')).toBe(true);
    for (const bad of ['', 'a b', 'x.git', '..', 'a/b']) expect(isGithubRepoName(bad)).toBe(false);
    expect(isGithubOwner('acme-inc')).toBe(true);
    expect(isGithubOwner('-acme')).toBe(false);
  });
});

describe('repository archives', () => {
  const base = mkdtempSync(join(tmpdir(), 'fe-zip-'));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  async function archive(files: Record<string, string | { text: string; mode: number }>) {
    const zip = new JSZip();
    for (const [name, v] of Object.entries(files)) {
      if (typeof v === 'string') zip.file(name, v);
      else zip.file(name, v.text, { unixPermissions: v.mode });
    }
    return zip.generateAsync({ type: 'uint8array', platform: 'UNIX' });
  }

  it('unpacks without the top folder, keeps exec bits, skips links', async () => {
    const bytes = await archive({
      'acme-app-1a2b3c/README.md': '# app',
      'acme-app-1a2b3c/src/index.ts': 'export {};',
      'acme-app-1a2b3c/run.sh': { text: 'echo hi', mode: 0o100755 },
      'acme-app-1a2b3c/link': { text: 'README.md', mode: 0o120777 },
    });
    const dest = join(base, 'all');
    const r = await extractRepoZip(bytes, dest);
    expect(r).toEqual({ files: 3, skipped: 1 });
    expect(readFileSync(join(dest, 'src/index.ts'), 'utf8')).toBe('export {};');
    expect(existsSync(join(dest, 'link'))).toBe(false);
    if (process.platform !== 'win32') expect(statSync(join(dest, 'run.sh')).mode & 0o111).not.toBe(0);
  });

  it('unpacks only a folder or a file', async () => {
    const bytes = await archive({ 'r-1/packages/ui/a.ts': 'a', 'r-1/packages/ui/b/c.ts': 'c', 'r-1/packages/other/x.ts': 'x' });
    const dir = join(base, 'ui');
    await extractRepoZip(bytes, dir, { subpath: 'packages/ui' });
    expect(readFileSync(join(dir, 'b/c.ts'), 'utf8')).toBe('c');
    expect(existsSync(join(dir, 'x.ts'))).toBe(false);
    const one = join(base, 'one');
    await extractRepoZip(bytes, one, { subpath: 'packages/other/x.ts' });
    expect(readFileSync(join(one, 'x.ts'), 'utf8')).toBe('x');
    await expect(extractRepoZip(bytes, join(base, 'none'), { subpath: 'nope' })).rejects.toThrow(/isn’t in the repository/);
  });

  it('refuses entries that would land outside the folder', async () => {
    const zip = new JSZip();
    zip.file('top/ok.txt', 'ok');
    zip.file('top/../../evil.txt', 'x');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const dest = join(base, 'evil');
    await expect(extractRepoZip(bytes, dest)).rejects.toThrow(/unsafe/);
    expect(existsSync(join(base, 'evil.txt'))).toBe(false);
    expect(existsSync(dest)).toBe(false);
  });

  it('refuses to unpack into a folder that exists', async () => {
    const bytes = await archive({ 'a/b.txt': 'b' });
    await expect(extractRepoZip(bytes, base)).rejects.toThrow();
  });
});
