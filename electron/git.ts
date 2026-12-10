/**
 * The Git panel's bridge (main process): resolves which repository a request is about, runs
 * git through git-runner.ts, and keeps the optional GitHub connection.
 *
 * - The renderer names a repository only by the opened folder's id or an opened file's token
 *   (the same grants as every other file call); the repository is the one that folder or file
 *   is in. Paths the renderer never sees (clone destinations, worktree folders) are picked in
 *   native dialogs here.
 * - "Run git command" shows the exact command in a native confirmation dialog before it runs,
 *   so nothing but the user can run an arbitrary git command.
 * - GitHub (electron/github.ts): the connected account's token is given to git only for
 *   github.com remotes, through a credential helper that reads it from the environment.
 * - Clone / Copy files / Download .zip take any repository link (parseRepoLink). Copying a
 *   GitHub repository downloads its archive, so it works without git; elsewhere it is a
 *   shallow clone with the .git folder removed.
 * - Create on GitHub turns a folder into a repository when it isn't one (git init, a first
 *   commit of everything not ignored), creates the repository on GitHub and pushes.
 */
import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  isGithubOwner,
  isGithubRepoName,
  isRefName,
  isRepoPath,
  linkFolderName,
  parseGithubRemote,
  parseRemotes,
  parseRepoLink,
  parseWorktrees,
  safeFolderName,
  splitCommandLine,
} from '../src/core/git/parse';
import * as gh from './github';
import { ExtractError, extractRepoZip } from './zip-extract';
import {
  CHANGES_WORKTREE,
  GitError,
  NETWORK_OPS,
  OPS,
  addWorktree,
  cloneRepo,
  findRepo,
  initRepo,
  removeWorktree,
  runCustom,
  runGit,
  type Repo,
  type RunOptions,
} from './git-runner';

export interface GitDeps {
  window: () => BrowserWindow | null;
  assertSender: (e: IpcMainInvokeEvent | Electron.IpcMainEvent) => void;
  folderRoot: (id: string) => string | undefined;
  filePath: (token: string) => string | undefined;
  /** opens a folder as the app's working folder (same as Open folder); returns what the renderer gets */
  addFolder: (path: string) => { id: string; name: string };
  /** reads a file and grants it, as File ▸ Open does */
  openFile: (path: string) => Promise<{ name: string; bytes: Uint8Array; token: string }>;
}

type Ctx = { folder?: unknown; file?: unknown };

const running = new Map<string, AbortController>();

/** git settings that make it sign in to github.com with the connected account (token from the environment). */
async function githubCredentials(): Promise<Pick<RunOptions, 'config' | 'env'>> {
  const token = await gh.loadToken();
  if (!token) return {};
  return {
    // the empty value drops any other helper for github.com, then ours answers "get" only
    config: [
      '-c', 'credential.https://github.com.helper=',
      '-c', 'credential.https://github.com.helper=!f() { test "$1" = get && echo username=x-access-token && echo "password=$FE_GITHUB_TOKEN"; }; f',
    ],
    env: { FE_GITHUB_TOKEN: token },
  };
}

// ── resolving the repository ───────────────────────────────────────────────
async function contextDir(deps: GitDeps, ctx: Ctx): Promise<string> {
  if (typeof ctx?.folder === 'string') {
    const root = deps.folderRoot(ctx.folder);
    if (root) return root;
    throw new GitError('This folder is no longer open.', 'invalid');
  }
  if (typeof ctx?.file === 'string') {
    const path = deps.filePath(ctx.file);
    if (path) return realpath(dirname(path));
    throw new GitError('This file can no longer be read. Open it again.', 'invalid');
  }
  throw new GitError('Open a folder or a file first.', 'invalid');
}

async function repoFor(deps: GitDeps, ctx: Ctx): Promise<Repo> {
  const repo = await findRepo(await contextDir(deps, ctx));
  if (!repo) throw new GitError('This folder isn’t in a Git repository.', 'not-repo');
  return repo;
}

/** worktree folders listed to the renderer by an id, so their paths stay here */
const worktreeIds = new Map<string, string>();
const idForPath = (path: string) => {
  for (const [id, p] of worktreeIds) if (p === path) return id;
  const id = randomUUID();
  worktreeIds.set(id, path);
  return id;
};

function progressTarget(deps: GitDeps, opId: string | null) {
  return (line: string) => {
    const w = deps.window();
    if (opId && w && !w.isDestroyed()) w.webContents.send('git-progress', opId, line.slice(0, 300));
  };
}

// ── clone, copy, download ──────────────────────────────────────────────────
const exists = (p: string) => lstat(p).then(() => true, () => false);
const isHash = (s: string) => /^[0-9a-f]{7,64}$/i.test(s);
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The name, email and first commit a brand-new repository needs: when git has no name or email
 * yet, the connected GitHub account's are set for this repository (with GitHub's private
 * no-reply address). Returns whether it set them.
 */
async function ensureIdentity(root: string): Promise<boolean> {
  const get = async (key: string) => (await runGit(root, ['config', '--get', key], { okCodes: [1] })).stdout.trim();
  const [name, email] = [await get('user.name'), await get('user.email')];
  if (name && email) return false;
  const user = gh.connectedUser();
  if (!user) throw new GitError('Set your name and email for commits first (Git ⋯ menu ▸ Your name & email…).', 'invalid');
  if (!name) await runGit(root, ['config', '--local', 'user.name', user.name || user.login]);
  if (!email) await runGit(root, ['config', '--local', 'user.email', user.id ? `${user.id}+${user.login}@users.noreply.github.com` : `${user.login}@users.noreply.github.com`]);
  return true;
}

/** Commits everything in a repository that has no commits yet (an empty folder gets a README). */
async function firstCommit(root: string, message: string, readme: { title: string; text: string }): Promise<void> {
  await runGit(root, ['add', '-A']);
  const staged = (await runGit(root, ['diff', '--cached', '--name-only', '-z'])).stdout;
  if (!staged) {
    const file = join(root, 'README.md');
    if (!(await exists(file))) await writeFile(file, `# ${readme.title}\n${readme.text ? `\n${readme.text}\n` : ''}`);
    await runGit(root, ['add', '--', 'README.md']);
  }
  await runGit(root, ['commit', '-m', message]);
}

/**
 * GitHub links put the branch and a folder in one path (…/tree/feature/login/src), so for a
 * branch with "/" in it, the split parseRepoLink guessed may be wrong: try the longer names.
 */
async function resolveGithubRef(owner: string, repo: string, ref: string, path: string | null): Promise<{ ref: string; path: string | null }> {
  if (!path) return { ref, path };
  const parts = [...ref.split('/'), ...path.split('/')];
  const first = ref.split('/').length;
  if (await gh.refExists(owner, repo, ref)) return { ref, path };
  for (let n = first + 1; n <= Math.min(parts.length, first + 4); n++) {
    const candidate = parts.slice(0, n).join('/');
    if (isRefName(candidate) && (await gh.refExists(owner, repo, candidate))) return { ref: candidate, path: parts.slice(n).join('/') || null };
  }
  return { ref, path };
}

async function cloneOrCopy(deps: GitDeps, a: Record<string, unknown>, network: RunOptions, signal: AbortSignal, progress: (line: string) => void) {
  const link = parseRepoLink(a.url);
  if (!link) throw new GitError('That isn’t a repository link. Paste one such as https://github.com/owner/repo, git@host:owner/repo.git or owner/repo.', 'invalid');
  const mode = a.mode === 'copy' || a.mode === 'zip' ? a.mode : 'clone';
  const typed = typeof a.branch === 'string' ? a.branch.trim() : '';
  if (typed && !isRefName(typed) && !isHash(typed)) throw new GitError('That isn’t a valid branch, tag or commit name.', 'invalid');
  let ref = typed || link.ref;
  let path = link.path;
  const refIsCommit = !!ref && (ref === link.ref ? link.refIsCommit : /^[0-9a-f]{40}$/i.test(ref));
  if (link.github && ref && !typed && path && !refIsCommit) ({ ref, path } = await resolveGithubRef(link.github.owner, link.github.repo, ref, path));
  // only "Copy files" can take a single folder
  if (mode !== 'copy' || a.onlyPath === false) path = null;
  const w = deps.window();

  if (mode === 'zip') {
    if (!link.github) throw new GitError('Download .zip works for GitHub repositories. Use Clone or Copy files for this one.', 'invalid');
    const { owner, repo } = link.github;
    const defaultName = `${repo}${ref ? `-${ref.replace(/[^A-Za-z0-9._-]+/g, '-')}` : ''}.zip`;
    const pick = await (w
      ? dialog.showSaveDialog(w, { title: 'Save the repository as', defaultPath: join(app.getPath('downloads'), defaultName), filters: [{ name: 'Zip archive', extensions: ['zip'] }] })
      : null);
    if (!pick || pick.canceled || !pick.filePath) return { cancelled: true };
    const bytes = await gh.downloadArchive(owner, repo, ref, { signal, onProgress: progress });
    await writeFile(pick.filePath, bytes);
    shell.showItemInFolder(pick.filePath);
    return { saved: basename(pick.filePath) };
  }

  const name = typeof a.folderName === 'string' && a.folderName.trim() ? a.folderName.trim() : linkFolderName({ ...link, path }, mode === 'copy');
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === '.' || name === '..') throw new GitError('Use letters, numbers, ".", "-" and "_" for the folder name.', 'invalid');
  const pick = await (w
    ? dialog.showOpenDialog(w, {
        title: mode === 'clone' ? 'Clone into which folder?' : 'Copy the files into which folder?',
        buttonLabel: mode === 'clone' ? 'Clone here' : 'Copy here',
        properties: ['openDirectory', 'createDirectory'],
      })
    : null);
  if (!pick || pick.canceled || !pick.filePaths[0]) return { cancelled: true };
  const parent = await realpath(pick.filePaths[0]);
  const dest = join(parent, name);
  if (await exists(dest)) throw new GitError(`${name} already exists in that folder. Pick another place or folder name.`, 'invalid');

  if (mode === 'clone') {
    const shallow = a.shallow === true && !refIsCommit;
    const out = await cloneRepo(parent, link.cloneUrl, name, { ...network, branch: ref && !refIsCommit ? ref : undefined, depth: shallow ? 1 : undefined });
    if (ref && refIsCommit) await runGit(out, ['checkout', '--detach', ref]);
    return { folder: deps.addFolder(await realpath(out)), mode };
  }

  // copy: the files only, no history
  let skipped = 0;
  if (link.github) {
    const bytes = await gh.downloadArchive(link.github.owner, link.github.repo, ref, { signal, onProgress: progress });
    progress('Unpacking…');
    try {
      ({ skipped } = await extractRepoZip(bytes, dest, { subpath: path, signal, onProgress: (n, total) => progress(`Unpacking… ${n} of ${total} files`) }));
    } catch (err) {
      await rm(dest, { recursive: true, force: true }).catch(() => undefined);
      if (err instanceof ExtractError) throw new GitError(err.message, signal.aborted ? 'cancelled' : 'failed');
      throw err;
    }
  } else {
    // a shallow clone next to the destination, then only its files are kept
    const tmp = await cloneRepo(parent, link.cloneUrl, `.partial-${randomUUID().slice(0, 8)}`, { ...network, branch: ref && !refIsCommit ? ref : undefined, depth: refIsCommit ? undefined : 1 });
    try {
      if (ref && refIsCommit) await runGit(tmp, ['checkout', '--detach', ref]);
      if (path) {
        const src = resolve(tmp, ...path.split('/'));
        if (!src.startsWith(`${tmp}${sep}`) || !(await exists(src))) throw new GitError(`${path} isn’t in the repository (at that branch).`, 'invalid');
        if ((await lstat(src)).isDirectory()) await rename(src, dest);
        else {
          await mkdir(dest);
          await rename(src, join(dest, basename(src)));
        }
      } else {
        await rm(join(tmp, '.git'), { recursive: true, force: true });
        await rename(tmp, dest);
      }
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // optionally start a new repository with the copied files
  let committed: boolean | null = null;
  if (a.newRepo === true) {
    await initRepo(dest, 'main');
    committed = false;
    try {
      await ensureIdentity(dest);
      await firstCommit(dest, `Copy of ${link.github ? `${link.github.owner}/${link.github.repo}` : link.cloneUrl}${path ? ` (${path})` : ''}`, { title: name, text: '' });
      committed = true;
    } catch {
      /* no name and email for commits yet: the files stay uncommitted */
    }
  }
  return { folder: deps.addFolder(await realpath(dest)), mode, skipped, committed };
}

// ── Create on GitHub ───────────────────────────────────────────────────────
async function publishToGithub(deps: GitDeps, ctx: Ctx, a: Record<string, unknown>, network: RunOptions) {
  const typedName = typeof a.name === 'string' ? a.name.trim() : '';
  const badName = () => new GitError('Use letters, numbers, ".", "-" and "_" for the repository name (up to 100 characters).', 'invalid');
  // with a folder picked here, an empty name means the folder's name
  if (!(typedName === '' && a.pick === true) && !isGithubRepoName(typedName)) throw badName();
  const owner = typeof a.owner === 'string' && a.owner ? a.owner : null;
  if (owner !== null && !isGithubOwner(owner)) throw new GitError('That isn’t a GitHub account or organization.', 'invalid');
  const description = typeof a.description === 'string' ? a.description.replace(/[\r\n]+/g, ' ').trim().slice(0, 350) : '';
  if (!(await gh.loadToken())) throw new GitError('Sign in to GitHub first.', 'auth');

  let dir: string;
  const picked = a.pick === true;
  if (picked) {
    const w = deps.window();
    const pick = await (w ? dialog.showOpenDialog(w, { title: 'Which folder should go on GitHub?', buttonLabel: 'Choose folder', properties: ['openDirectory', 'createDirectory'] }) : null);
    if (!pick || pick.canceled || !pick.filePaths[0]) return { cancelled: true };
    dir = await realpath(pick.filePaths[0]);
  } else dir = await contextDir(deps, ctx);

  const name = typedName || safeFolderName(basename(dir), '');
  if (!isGithubRepoName(name)) throw badName();

  let repo = await findRepo(dir);
  if (repo && picked && repo.prefix) {
    throw new GitError(`${basename(dir)} is inside the Git repository ${basename(repo.root)}. Choose that repository’s top folder, or a folder that isn’t in a repository.`, 'invalid');
  }
  let initialized = false;
  if (!repo) {
    await initRepo(dir, 'main');
    repo = await findRepo(dir);
    if (!repo) throw new GitError('The folder couldn’t be made into a Git repository.', 'failed');
    initialized = true;
  }
  const root = repo.root;

  const remotes = parseRemotes((await runGit(root, ['remote', '-v'])).stdout);
  const remoteName = ['origin', 'github'].find((n) => !remotes.some((r) => r.name === n));
  if (!remoteName) throw new GitError('This repository already has remotes called origin and github. Remove one under Remotes first.', 'invalid');

  // a first commit, when there is none yet
  let identitySet = false;
  let committed = false;
  const head = await runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { okCodes: [1, 128] });
  if (head.code !== 0) {
    identitySet = await ensureIdentity(root);
    const message = typeof a.message === 'string' && a.message.trim() ? a.message.trim().slice(0, 5000) : 'Initial commit';
    await firstCommit(root, message, { title: name, text: description });
    committed = true;
  }

  const created = await gh.createRepo({ owner, name, description, private: a.private !== false });
  await runGit(root, ['remote', 'add', '--', remoteName, created.cloneUrl]);
  try {
    await OPS.push({ repo, network }, { remote: remoteName });
  } catch (err) {
    throw new GitError(`${created.fullName} was created on GitHub and added as the remote “${remoteName}”, but pushing to it failed:\n${errText(err)}`, err instanceof GitError ? err.code : 'failed');
  }
  const uncommitted = (await runGit(root, ['status', '--porcelain', '--untracked-files=normal'])).stdout.trim() !== '';
  return {
    url: created.htmlUrl,
    fullName: created.fullName,
    remote: remoteName,
    initialized,
    committed,
    identitySet,
    uncommitted,
    folder: picked ? deps.addFolder(root) : null,
    changed: true,
  };
}

// ── requests ───────────────────────────────────────────────────────────────
async function handle(deps: GitDeps, ctx: Ctx, op: string, a: Record<string, unknown>, opId: string | null) {
  const ctrl = new AbortController();
  if (opId) running.set(opId, ctrl);
  const network = async (): Promise<RunOptions> => ({ ...(await githubCredentials()), onProgress: progressTarget(deps, opId), signal: ctrl.signal });
  try {
    switch (op) {
      case 'info': {
        const dir = await contextDir(deps, ctx);
        const repo = await findRepo(dir);
        if (!repo) return { isRepo: false, folderName: basename(dir) };
        return { isRepo: true, name: basename(repo.root), prefix: repo.prefix, folderName: basename(dir) };
      }
      case 'init': {
        const dir = await contextDir(deps, ctx);
        await initRepo(dir, typeof a.branch === 'string' ? a.branch : 'main');
        return { changed: false };
      }
      case 'clone':
        return await cloneOrCopy(deps, a, await network(), ctrl.signal, progressTarget(deps, opId));
      case 'openFile': {
        const repo = await repoFor(deps, ctx);
        if (!isRepoPath(a.path)) throw new GitError('That isn’t a file in the repository.', 'invalid');
        const full = join(repo.root, ...a.path.split('/'));
        const real = await realpath(full);
        const back = relative(await realpath(repo.root), real);
        if (!back || back.startsWith('..') || isAbsolute(back)) throw new GitError('That file is outside the repository.', 'invalid');
        return deps.openFile(real);
      }
      case 'worktrees': {
        const repo = await repoFor(deps, ctx);
        const list = parseWorktrees((await runGit(repo.root, ['worktree', 'list', '--porcelain'])).stdout);
        return list.map((w) => ({ id: idForPath(w.path), name: basename(w.path), branch: w.branch, head: w.head.slice(0, 8), bare: w.bare, locked: w.locked, prunable: w.prunable, current: w.path === repo.root }));
      }
      case 'addWorktree': {
        const repo = await repoFor(deps, ctx);
        const w = deps.window();
        const label = String(a.newBranch || a.branch || 'worktree');
        if (!isRefName(label)) throw new GitError('That isn’t a valid branch name.', 'invalid');
        const pick = await (w ? dialog.showOpenDialog(w, { title: 'Create the worktree in which folder?', buttonLabel: 'Create here', defaultPath: dirname(repo.root), properties: ['openDirectory', 'createDirectory'] }) : null);
        if (!pick || pick.canceled || !pick.filePaths[0]) return { cancelled: true };
        const dest = join(await realpath(pick.filePaths[0]), `${basename(repo.root)}-${label.replace(/[^A-Za-z0-9._-]+/g, '-')}`);
        await addWorktree(repo, dest, a);
        return { folder: a.open ? deps.addFolder(dest) : null, name: basename(dest) };
      }
      case 'removeWorktree': {
        const repo = await repoFor(deps, ctx);
        const path = worktreeIds.get(String(a.id));
        if (!path) throw new GitError('That worktree is no longer listed. Refresh.', 'invalid');
        await removeWorktree(repo, path, a.force === true);
        return null;
      }
      case 'openWorktree': {
        const path = worktreeIds.get(String(a.id));
        if (!path || !(await stat(path).then((s) => s.isDirectory(), () => false))) throw new GitError('That worktree folder is gone.', 'invalid');
        return { folder: deps.addFolder(await realpath(path)) };
      }
      case 'custom': {
        const repo = await repoFor(deps, ctx);
        let args: string[];
        try {
          args = splitCommandLine(String(a.command ?? '').slice(0, 4000));
        } catch (err) {
          throw new GitError(err instanceof Error ? err.message : 'That command can’t be read.', 'invalid');
        }
        if (!args.length) throw new GitError('Type a git command, for example: log --oneline -5', 'invalid');
        const shown = `git ${args.map((x) => (/[\s"']/.test(x) || !x ? JSON.stringify(x) : x)).join(' ')}`;
        const w = deps.window();
        const answer = w
          ? await dialog.showMessageBox(w, { type: 'question', title: 'Run git command', message: `Run this command in ${basename(repo.root)}?`, detail: shown, buttons: ['Run', 'Cancel'], defaultId: 0, cancelId: 1 })
          : { response: 1 };
        if (answer.response !== 0) return { cancelled: true };
        return { output: await runCustom(repo.root, args, await network()), changed: true };
      }
      // ── GitHub ──
      case 'githubStatus':
        return await gh.githubStatus();
      case 'githubConnect': {
        const user = await gh.connectWithToken(a.token);
        return { connected: true, login: user.login };
      }
      case 'githubSignInStart':
        return await gh.signInStart();
      case 'githubSignInWait': {
        const user = await gh.signInWait(ctrl.signal);
        return { connected: true, login: user.login };
      }
      case 'githubDisconnect':
        await gh.disconnect();
        return { connected: false };
      case 'githubRepos':
        return await gh.listRepos();
      case 'githubOwners':
        return await gh.listOwners();
      case 'githubCreate':
        return await publishToGithub(deps, ctx, a, await network());
      case 'githubOpen': {
        // the repository's page, its compare page (pull request) or a commit, in the browser
        const repo = await repoFor(deps, ctx);
        const remotes = parseRemotes((await runGit(repo.root, ['remote', '-v'])).stdout);
        const remote = remotes.map((r) => parseGithubRemote(r.fetchUrl)).find(Boolean);
        if (!remote) throw new GitError('This repository has no GitHub remote.', 'invalid');
        let target = `https://github.com/${remote.owner}/${remote.repo}`;
        if (a.page === 'pull' && isRefName(a.branch)) target += `/compare/${encodeURIComponent(a.branch).replace(/%2F/g, '/')}?expand=1`;
        else if (a.page === 'commit' && typeof a.commit === 'string' && /^[0-9a-f]{7,64}$/i.test(a.commit)) target += `/commit/${a.commit}`;
        await shell.openExternal(target);
        return null;
      }
    }
    const fn = OPS[op];
    if (!fn) throw new GitError(`Unknown git action: ${op}`, 'invalid');
    const repo = await repoFor(deps, ctx);
    const data = await fn({ repo, network: NETWORK_OPS.has(op) ? await network() : {} }, a);
    return CHANGES_WORKTREE.has(op) ? { ...(typeof data === 'object' && data ? data : { value: data }), changed: true } : data;
  } finally {
    if (opId) running.delete(opId);
  }
}

export function registerGitIpc(deps: GitDeps) {
  ipcMain.handle('git', async (e, ctx: Ctx, op: unknown, args: unknown, opId: unknown) => {
    deps.assertSender(e);
    const id = typeof opId === 'string' && /^[\w-]{1,64}$/.test(opId) ? opId : null;
    try {
      const data = await handle(deps, ctx ?? {}, String(op), args && typeof args === 'object' ? (args as Record<string, unknown>) : {}, id);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof GitError) return { ok: false, code: err.code, error: err.message };
      return { ok: false, code: 'failed', error: err instanceof Error ? err.message : 'Git failed.' };
    }
  });
  ipcMain.on('git-cancel', (e, opId: unknown) => {
    try {
      deps.assertSender(e);
      running.get(String(opId))?.abort();
    } catch {
      /* ignore */
    }
  });
}
