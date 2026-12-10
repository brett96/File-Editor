/**
 * The GitHub account (main process): sign-in, the stored token, API calls and archive downloads.
 *
 * - Sign in with GitHub uses the OAuth device flow (the way GitHub's own CLI signs in): the app
 *   asks github.com for a one-time code, the user enters it on github.com in their browser and
 *   approves, and the app receives a token. No password or client secret passes through the
 *   app. It needs the client ID of a GitHub OAuth App with "Enable Device Flow" ticked, set at
 *   build time (GITHUB_CLIENT_ID, or "githubOAuthClientId" in package.json; see
 *   scripts/build-electron.mjs) or, for development, in FILE_EDITOR_GITHUB_CLIENT_ID. Without
 *   one, only a personal access token can be connected.
 * - The token is checked against api.github.com, encrypted with the OS keychain (safeStorage)
 *   and kept in the settings folder. git gets it only for github.com remotes (electron/git.ts).
 * - Requests go through their own session that can reach only the GitHub API, the two
 *   device-flow endpoints and codeload.github.com (where archive downloads are redirected).
 */
import { app, clipboard, safeStorage, session, shell, type Session } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GitError } from './git-runner';

declare const __GITHUB_CLIENT_ID__: string | undefined;

export const GITHUB_API = 'https://api.github.com';
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const CODELOAD = 'https://codeload.github.com/';
/** repo: private repositories; workflow: pushing .github/workflows; read:org: listing your organizations */
const SCOPES = 'repo workflow read:org';
/** Archives bigger than this are better cloned. */
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;

export function oauthClientId(): string {
  const id = process.env.FILE_EDITOR_GITHUB_CLIENT_ID || (typeof __GITHUB_CLIENT_ID__ === 'string' ? __GITHUB_CLIENT_ID__ : '');
  return /^[A-Za-z0-9._-]{8,64}$/.test(id) ? id : '';
}

export interface GithubUser {
  login: string;
  id: number;
  name: string | null;
}

const githubFile = () => join(app.getPath('userData'), 'github.json');
let token: string | null | undefined;
let user: GithubUser | null = null;
let method: 'oauth' | 'token' | null = null;
let apiSessionCache: Session | null = null;

function apiSession(): Session {
  if (!apiSessionCache) {
    apiSessionCache = session.fromPartition('file-editor-github');
    apiSessionCache.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    apiSessionCache.webRequest.onBeforeRequest((d, cb) => {
      const ok = d.url.startsWith(`${GITHUB_API}/`) || d.url.startsWith(CODELOAD) || d.url === DEVICE_CODE_URL || d.url === TOKEN_URL;
      cb({ cancel: !ok });
    });
  }
  return apiSessionCache;
}

export async function loadToken(): Promise<string | null> {
  if (token !== undefined) return token;
  token = null;
  try {
    const saved = JSON.parse(await readFile(githubFile(), 'utf8')) as {
      token?: string;
      login?: string;
      id?: number;
      name?: string | null;
      method?: 'oauth' | 'token';
    };
    if (saved.token && safeStorage.isEncryptionAvailable()) {
      token = safeStorage.decryptString(Buffer.from(saved.token, 'base64'));
      user = saved.login ? { login: saved.login, id: Number(saved.id) || 0, name: saved.name ?? null } : null;
      method = saved.method ?? 'token';
    }
  } catch {
    /* not connected */
  }
  return token;
}

export async function githubStatus() {
  const t = await loadToken();
  return {
    connected: !!t,
    login: user?.login ?? null,
    method,
    secure: safeStorage.isEncryptionAvailable(),
    oauth: !!oauthClientId(),
    clientId: oauthClientId() || null,
  };
}

export function connectedUser(): GithubUser | null {
  return token ? user : null;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string | null; optional?: boolean } = {}): Promise<T> {
  const t = init.token !== undefined ? init.token : await loadToken();
  if (!t && !init.optional) throw new GitError('Sign in to GitHub first.', 'auth');
  const res = await apiSession().fetch(`${GITHUB_API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': `Editor/${app.getVersion()}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as { message?: string; errors?: { message?: string; field?: string; code?: string }[] } | null;
  if (!res.ok) throw apiError(res.status, json);
  return json as T;
}

function apiError(status: number, json: { message?: string; errors?: { message?: string; field?: string; code?: string }[] } | null): GitError {
  if (status === 401) return new GitError('GitHub didn’t accept the sign-in. It may have expired or been revoked: sign in again.', 'auth');
  const first = json?.errors?.[0];
  if (status === 422 && first?.field === 'name' && /exist/i.test(`${first.message ?? ''} ${first.code ?? ''}`)) {
    return new GitError('A repository with that name already exists there. Pick another name.', 'invalid');
  }
  if (status === 403 && /rate limit/i.test(json?.message ?? ''))
    return new GitError('GitHub’s limit for requests without signing in was reached. Sign in to GitHub, or try again in an hour.', 'failed');
  if (status === 404) return new GitError('GitHub couldn’t find that. If it’s a private repository, sign in with an account that can see it.', 'failed');
  return new GitError(`GitHub: ${first?.message ?? json?.message ?? `HTTP ${status}`}`, 'failed');
}

async function save(newToken: string, how: 'oauth' | 'token'): Promise<GithubUser> {
  if (!safeStorage.isEncryptionAvailable()) throw new GitError('This computer can’t store the sign-in securely, so it wasn’t saved.', 'failed');
  const me = await api<{ login: string; id: number; name: string | null }>('/user', { token: newToken });
  await mkdir(dirname(githubFile()), { recursive: true });
  await writeFile(
    githubFile(),
    JSON.stringify({ token: safeStorage.encryptString(newToken).toString('base64'), login: me.login, id: me.id, name: me.name, method: how }),
    { mode: 0o600 },
  );
  token = newToken;
  user = { login: me.login, id: me.id, name: me.name };
  method = how;
  return user;
}

/** A personal access token pasted by the user. */
export async function connectWithToken(raw: unknown): Promise<GithubUser> {
  const t = typeof raw === 'string' ? raw.trim() : '';
  if (!/^(gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})$/.test(t)) {
    throw new GitError('That doesn’t look like a GitHub token. It starts with ghp_ or github_pat_.', 'invalid');
  }
  return save(t, 'token');
}

export async function disconnect(): Promise<void> {
  await writeFile(githubFile(), '{}', { mode: 0o600 }).catch(() => undefined);
  token = null;
  user = null;
  method = null;
}

// ── Sign in with GitHub (device flow) ───────────────────────────────────────
let pending: { deviceCode: string; interval: number; expiresAt: number } | null = null;

async function postForm<T>(url: string, form: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const res = await apiSession().fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': `Editor/${app.getVersion()}` },
    body: new URLSearchParams(form).toString(),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as T | null;
  if (!json) throw new GitError(`GitHub sign-in failed (HTTP ${res.status}).`, 'failed');
  return json;
}

/**
 * Step 1: gets a one-time code, copies it to the clipboard and opens github.com/login/device in
 * the browser, where the user enters it.
 */
export async function signInStart(): Promise<{ userCode: string; verificationUri: string; expiresIn: number }> {
  const clientId = oauthClientId();
  if (!clientId) throw new GitError('Sign in with GitHub isn’t set up in this copy of Editor. Connect with a personal access token instead.', 'invalid');
  const r = await postForm<{
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  }>(DEVICE_CODE_URL, {
    client_id: clientId,
    scope: SCOPES,
  });
  if (!r.device_code || !r.user_code || !r.verification_uri) {
    throw new GitError(
      r.error === 'device_flow_disabled'
        ? 'Sign in with GitHub isn’t enabled for this app’s GitHub OAuth App (Enable Device Flow).'
        : `GitHub sign-in failed: ${r.error_description ?? r.error ?? 'no code was given'}`,
      'failed',
    );
  }
  const verificationUri = /^https:\/\/github\.com\//.test(r.verification_uri) ? r.verification_uri : 'https://github.com/login/device';
  pending = { deviceCode: r.device_code, interval: Math.max(5, r.interval ?? 5), expiresAt: Date.now() + (r.expires_in ?? 900) * 1000 };
  clipboard.writeText(r.user_code);
  await shell.openExternal(verificationUri);
  return { userCode: r.user_code, verificationUri, expiresIn: r.expires_in ?? 900 };
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new GitError('Cancelled.', 'cancelled'));
    const t = setTimeout(() => (signal.removeEventListener('abort', onAbort), resolve()), ms);
    const onAbort = () => (clearTimeout(t), reject(new GitError('Cancelled.', 'cancelled')));
    signal.addEventListener('abort', onAbort, { once: true });
  });

/** Step 2: waits until the user approves on github.com (or declines, or the code expires). */
export async function signInWait(signal: AbortSignal): Promise<GithubUser> {
  const p = pending;
  if (!p) throw new GitError('Start signing in first.', 'invalid');
  const clientId = oauthClientId();
  let interval = p.interval;
  try {
    while (Date.now() < p.expiresAt) {
      await wait(interval * 1000, signal);
      if (pending !== p) throw new GitError('Cancelled.', 'cancelled');
      type TokenReply = { access_token?: string; error?: string; interval?: number; error_description?: string };
      const r: TokenReply = await postForm<TokenReply>(
        TOKEN_URL,
        { client_id: clientId, device_code: p.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
        signal,
      ).catch((err) => {
        if (signal.aborted) throw new GitError('Cancelled.', 'cancelled');
        // a network hiccup while waiting: keep waiting
        if (err instanceof GitError) throw err;
        return { error: 'authorization_pending' };
      });
      if (r.access_token) return await save(r.access_token, 'oauth');
      if (r.error === 'authorization_pending') continue;
      if (r.error === 'slow_down') {
        interval = Math.max(interval + 5, r.interval ?? 0);
        continue;
      }
      if (r.error === 'access_denied') throw new GitError('Sign-in was declined on GitHub.', 'cancelled');
      if (r.error === 'expired_token') break;
      throw new GitError(`GitHub sign-in failed: ${r.error_description ?? r.error ?? 'unknown error'}`, 'failed');
    }
    throw new GitError('The sign-in code expired. Start again.', 'failed');
  } finally {
    if (pending === p) pending = null;
  }
}

// ── repositories ───────────────────────────────────────────────────────────
interface ApiRepo {
  full_name: string;
  clone_url: string;
  html_url: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  description: string | null;
  updated_at: string;
  pushed_at: string | null;
  default_branch: string;
}

/** The user's repositories (owned, collaborating, through organizations), most recently updated first. */
export async function listRepos() {
  const out: ApiRepo[] = [];
  for (let page = 1; page <= 5; page++) {
    const list = await api<ApiRepo[]>(`/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
    out.push(...list);
    if (list.length < 100) break;
  }
  return out.map((r) => ({
    fullName: r.full_name,
    cloneUrl: r.clone_url,
    htmlUrl: r.html_url,
    private: r.private,
    fork: r.fork,
    archived: r.archived,
    description: r.description ?? '',
    updatedAt: r.pushed_at ?? r.updated_at,
    defaultBranch: r.default_branch,
  }));
}

/** Where a new repository can go: the user, then their organizations. */
export async function listOwners(): Promise<{ login: string; kind: 'user' | 'org' }[]> {
  const me = await api<{ login: string }>('/user');
  const orgs = await api<{ login: string }[]>('/user/orgs?per_page=100').catch(() => []);
  return [{ login: me.login, kind: 'user' as const }, ...orgs.map((o) => ({ login: o.login, kind: 'org' as const }))];
}

export async function createRepo(a: {
  owner: string | null;
  name: string;
  description: string;
  private: boolean;
}): Promise<{ fullName: string; cloneUrl: string; htmlUrl: string }> {
  const me = connectedUser();
  const path = a.owner && a.owner.toLowerCase() !== me?.login.toLowerCase() ? `/orgs/${encodeURIComponent(a.owner)}/repos` : '/user/repos';
  const r = await api<ApiRepo>(path, { method: 'POST', body: { name: a.name, description: a.description || undefined, private: a.private, auto_init: false } });
  return { fullName: r.full_name, cloneUrl: r.clone_url, htmlUrl: r.html_url };
}

/** Whether a branch, tag or commit exists in a GitHub repository (signed in or not). */
export async function refExists(owner: string, repo: string, ref: string): Promise<boolean> {
  const t = await loadToken();
  const res = await apiSession()
    .fetch(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${ref.split('/').map(encodeURIComponent).join('/')}`, {
      headers: {
        Accept: 'application/vnd.github.sha',
        ...(t ? { Authorization: `Bearer ${t}` } : {}),
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': `Editor/${app.getVersion()}`,
      },
      signal: AbortSignal.timeout(15_000),
    })
    .catch(() => null);
  return !!res?.ok;
}

/**
 * A repository's files as a zip (GitHub's zipball, at `ref` or the default branch). Works for
 * public repositories without signing in; private ones need the connected account.
 */
export async function downloadArchive(
  owner: string,
  repo: string,
  ref: string | null,
  opts: { signal: AbortSignal; onProgress?: (line: string) => void },
): Promise<Uint8Array> {
  const t = await loadToken();
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zipball${ref ? `/${ref.split('/').map(encodeURIComponent).join('/')}` : ''}`;
  const res = await apiSession().fetch(`${GITHUB_API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': `Editor/${app.getVersion()}`,
    },
    signal: opts.signal,
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    if (res.status === 404 && ref)
      throw new GitError(`GitHub couldn’t find ${owner}/${repo} at “${ref}”. Check the branch, or sign in if it’s private.`, 'failed');
    throw apiError(res.status, json);
  }
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body?.getReader();
  if (!reader) throw new GitError('GitHub sent nothing.', 'failed');
  const chunks: Uint8Array[] = [];
  let size = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read().catch((err) => {
      if (opts.signal.aborted) throw new GitError('Cancelled.', 'cancelled');
      throw err;
    });
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > MAX_DOWNLOAD_BYTES) {
      void reader.cancel();
      throw new GitError('The repository is too large to download as a zip (over 2 GB). Clone it with git instead.', 'failed');
    }
    if (size - last > 512 * 1024) {
      last = size;
      opts.onProgress?.(`Downloading… ${mb(size)}${total ? ` of ${mb(total)}` : ''}`);
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
