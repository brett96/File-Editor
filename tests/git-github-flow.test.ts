/**
 * electron/git.ts's Clone dialog and Create on GitHub flows against real git repositories, with
 * Electron's dialogs and the GitHub API replaced (the "GitHub" repository is a local bare one).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pickDir: '', handler: null as null | ((...a: unknown[]) => Promise<unknown>), bare: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => state.pickDir, getVersion: () => '0.0.0' },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [state.pickDir] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 1 }) },
  ipcMain: { handle: (_c: string, fn: (...a: unknown[]) => Promise<unknown>) => (state.handler = fn), on: () => undefined },
  shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
}));

vi.mock('../electron/github', () => ({
  loadToken: async () => 'gho_test',
  connectedUser: () => ({ login: 'octo', id: 42, name: 'Octo Cat' }),
  createRepo: async (a: { name: string }) => {
    execFileSync('git', ['init', '--bare', '-q', state.bare]);
    return { fullName: `octo/${a.name}`, cloneUrl: state.bare, htmlUrl: `https://github.com/octo/${a.name}` };
  },
  refExists: async () => false,
  downloadArchive: async () => {
    throw new Error('not used');
  },
}));

const hasGit = (() => {
  try {
    execFileSync('git', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasGit)('Clone dialog and Create on GitHub (main process)', () => {
  const base = mkdtempSync(join(tmpdir(), 'fe-ghflow-'));
  const folders = new Map<string, string>();
  const env = { ...process.env };
  let call: (ctx: unknown, op: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; data?: any; error?: string }>;

  beforeAll(async () => {
    // no user-wide identity: the GitHub account's is used for first commits
    process.env.GIT_CONFIG_GLOBAL = join(base, 'gitconfig');
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[init]\n\tdefaultBranch = main\n');
    const { registerGitIpc } = await import('../electron/git');
    registerGitIpc({
      window: () => ({}) as never,
      assertSender: () => undefined,
      folderRoot: (id) => folders.get(id),
      filePath: () => undefined,
      addFolder: (path) => {
        const id = `f${folders.size}`;
        folders.set(id, path);
        return { id, name: path.split(/[/\\]/).pop()! };
      },
      openFile: async () => {
        throw new Error('not used');
      },
    });
    call = (ctx, op, args = {}) => state.handler!({}, ctx, op, args, null) as never;
  });
  afterAll(() => {
    process.env = env;
    rmSync(base, { recursive: true, force: true });
  });

  it('publishes a plain folder: init, first commit as the GitHub user, push', async () => {
    const dir = join(base, 'My Project');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.txt'), 'hello');
    writeFileSync(join(dir, '.gitignore'), 'secret.txt\n');
    writeFileSync(join(dir, 'secret.txt'), 'shh');
    folders.set('proj', dir);
    state.bare = join(base, 'remote1.git');

    const res = await call({ folder: 'proj' }, 'githubCreate', { name: 'my-project', private: true, description: 'Demo' });
    expect(res.ok, res.error).toBe(true);
    expect(res.data).toMatchObject({ fullName: 'octo/my-project', remote: 'origin', initialized: true, committed: true, identitySet: true, uncommitted: false });

    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', 'main'], { cwd: state.bare, encoding: 'utf8' });
    expect(files.split('\n')).toEqual(expect.arrayContaining(['.gitignore', 'src/a.txt']));
    expect(files).not.toContain('secret.txt');
    const author = execFileSync('git', ['log', '-1', '--format=%an <%ae>', 'main'], { cwd: state.bare, encoding: 'utf8' }).trim();
    expect(author).toBe('Octo Cat <42+octo@users.noreply.github.com>');
    // the branch tracks the new remote
    expect(execFileSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('origin/main');
  });

  it('publishes an empty folder with a README, and refuses bad names', async () => {
    const dir = join(base, 'empty');
    mkdirSync(dir);
    folders.set('empty', dir);
    state.bare = join(base, 'remote2.git');
    expect((await call({ folder: 'empty' }, 'githubCreate', { name: 'bad name' })).ok).toBe(false);
    const res = await call({ folder: 'empty' }, 'githubCreate', { name: 'empty', description: 'Nothing yet' });
    expect(res.ok, res.error).toBe(true);
    expect(execFileSync('git', ['show', 'main:README.md'], { cwd: state.bare, encoding: 'utf8' })).toBe('# empty\n\nNothing yet\n');
  });

  it('publishes a folder picked in a dialog, named after it', async () => {
    state.pickDir = join(base, 'Picked Folder!');
    mkdirSync(state.pickDir);
    writeFileSync(join(state.pickDir, 'x.txt'), 'x');
    state.bare = join(base, 'remote-picked.git');
    const res = await call(null, 'githubCreate', { name: '', pick: true });
    expect(res.ok, res.error).toBe(true);
    expect(res.data).toMatchObject({ fullName: 'octo/Picked-Folder', folder: { name: 'Picked Folder!' } });
  });

  it('uses a "github" remote when origin is taken, and leaves uncommitted changes alone', async () => {
    const dir = join(base, 'existing');
    mkdirSync(dir);
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Me'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'me@example.test'], { cwd: dir });
    writeFileSync(join(dir, 'a.txt'), '1');
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'one'], { cwd: dir });
    execFileSync('git', ['remote', 'add', 'origin', join(base, 'elsewhere.git')], { cwd: dir });
    writeFileSync(join(dir, 'b.txt'), 'draft');
    folders.set('existing', dir);
    state.bare = join(base, 'remote3.git');
    const res = await call({ folder: 'existing' }, 'githubCreate', { name: 'existing', private: false });
    expect(res.ok, res.error).toBe(true);
    expect(res.data).toMatchObject({ remote: 'github', initialized: false, committed: false, identitySet: false, uncommitted: true });
    expect(execFileSync('git', ['log', '--format=%s', 'main'], { cwd: state.bare, encoding: 'utf8' }).trim()).toBe('one');
  });

  it('clones, and copies files without history (optionally as a new repository), from a link', async () => {
    const src = state.bare; // remote3: one commit with a.txt
    state.pickDir = join(base, 'downloads');
    mkdirSync(state.pickDir);

    const cloned = await call(null, 'clone', { url: src, mode: 'clone', folderName: 'cloned' });
    expect(cloned.ok, cloned.error).toBe(true);
    expect(existsSync(join(state.pickDir, 'cloned', '.git'))).toBe(true);

    const again = await call(null, 'clone', { url: src, mode: 'clone', folderName: 'cloned' });
    expect(again).toMatchObject({ ok: false });
    expect(again.error).toMatch(/already exists/);

    const copied = await call(null, 'clone', { url: src, mode: 'copy', folderName: 'copied' });
    expect(copied.ok, copied.error).toBe(true);
    expect(readFileSync(join(state.pickDir, 'copied', 'a.txt'), 'utf8')).toBe('1');
    expect(existsSync(join(state.pickDir, 'copied', '.git'))).toBe(false);
    // the temporary clone is gone
    expect(readdirSync(state.pickDir).some((n) => n.startsWith('.partial-'))).toBe(false);

    const fresh = await call(null, 'clone', { url: src, mode: 'copy', folderName: 'fresh', newRepo: true });
    expect(fresh.ok, fresh.error).toBe(true);
    expect(fresh.data.committed).toBe(true);
    expect(execFileSync('git', ['log', '--format=%s'], { cwd: join(state.pickDir, 'fresh'), encoding: 'utf8' }).trim()).toMatch(/^Copy of /);

    expect((await call(null, 'clone', { url: 'not a link' })).ok).toBe(false);
    expect((await call(null, 'clone', { url: src, mode: 'zip' })).error).toMatch(/GitHub repositories/);
  });
});
