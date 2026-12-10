/**
 * GitHub pieces shared by the Git window, the Git panel and the Open menu:
 * - GitHubSignIn: Sign in with GitHub (a one-time code entered on github.com), or a personal
 *   access token.
 * - CreateRepoForm / PublishDialog: create a public or private repository on GitHub (for you
 *   or one of your organizations) from a folder, which becomes a Git repository first if it
 *   isn't one, and push it.
 * - CloneDialog: clone, copy the files of, or download a repository from any link.
 *
 * The work happens in the desktop main process (electron/git.ts, electron/github.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, CloudDownload, Copy, ExternalLink, FolderGit2, GitBranch, Globe, Lock, LogIn } from 'lucide-react';
import { linkFolderName, parseRepoLink, safeFolderName } from '../../core/git/parse';
import { Field, Modal, cx } from '../components';
import { GitCallError, git, type GitContext } from './git-client';

export interface GhStatus {
  connected: boolean;
  login: string | null;
  method?: 'oauth' | 'token' | null;
  secure?: boolean;
  /** Sign in with GitHub is set up in this build */
  oauth?: boolean;
  clientId?: string | null;
}

type Toast = (text: string, kind?: 'error' | 'info') => void;

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const isCancel = (err: unknown) => err instanceof GitCallError && err.code === 'cancelled';

/** The connected GitHub account (reload after signing in or out). */
export function useGithubStatus(): [GhStatus | null, () => void] {
  const [state, setState] = useState<GhStatus | null>(null);
  const load = useCallback(() => {
    git<GhStatus>(null, 'githubStatus').then(setState, () => setState({ connected: false, login: null }));
  }, []);
  useEffect(load, [load]);
  return [state, load];
}

/** A Modal's onClose that keeps one identity, so the dialog doesn't refocus on every parent render. */
function useStable<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: never[]) => ref.current(...args)) as T, []);
}

// ── signing in ─────────────────────────────────────────────────────────────
export function GitHubSignIn({ status, toast, onConnected, intro }: { status: GhStatus; toast: Toast; onConnected: () => void; intro?: ReactNode }) {
  const [code, setCode] = useState<{ userCode: string; verificationUri: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [withToken, setWithToken] = useState(!status.oauth);
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  // stop waiting when the dialog closes
  useEffect(() => () => cancelRef.current?.(), []);

  const signIn = async () => {
    setBusy('Asking GitHub for a code…');
    try {
      const start = await git<{ userCode: string; verificationUri: string }>(null, 'githubSignInStart');
      setCode(start);
      setBusy('Waiting for you to approve on GitHub…');
      const res = await git<{ login: string }>(null, 'githubSignInWait', {}, { onStart: (c) => (cancelRef.current = c) });
      toast(`Signed in to GitHub as ${res.login}.`, 'info');
      onConnected();
    } catch (err) {
      if (!isCancel(err)) toast(errorText(err, 'Signing in to GitHub failed.'));
      else if (err instanceof Error && err.message !== 'Cancelled.') toast(err.message, 'info');
    } finally {
      cancelRef.current = null;
      setBusy(null);
      setCode(null);
      setCopied(false);
    }
  };

  const connectToken = async () => {
    setBusy('Connecting…');
    try {
      const res = await git<{ login: string }>(null, 'githubConnect', { token });
      setToken('');
      toast(`Connected to GitHub as ${res.login}.`, 'info');
      onConnected();
    } catch (err) {
      toast(errorText(err, 'The token couldn’t be connected.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="git-github gh-signin">
      {intro ?? (
        <p>
          Sign in to GitHub to see your repositories, clone private ones, push and pull without typing a password, create repositories from your folders and
          open pull requests.
        </p>
      )}
      {code ? (
        <div className="gh-device" role="status">
          <p>
            Enter this code on the GitHub page that just opened in your browser (it’s already on your clipboard), then approve <strong>Editor</strong>:
          </p>
          <div className="gh-code">
            <span className="git-mono">{code.userCode}</span>
            <button
              type="button"
              className="btn btn-sm git-outline"
              onClick={() =>
                void navigator.clipboard.writeText(code.userCode).then(
                  () => setCopied(true),
                  () => undefined,
                )
              }
            >
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="git-busy">
            <span className="spinner" /> {busy}{' '}
            <a href={code.verificationUri} target="_blank" rel="noopener noreferrer">
              Open the page again <ExternalLink size={11} />
            </a>
          </p>
          <button type="button" className="btn btn-sm git-outline" onClick={() => cancelRef.current?.()}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          {status.oauth && (
            <button type="button" className="btn btn-primary gh-signin-btn" disabled={!!busy} onClick={() => void signIn()}>
              <LogIn size={16} /> Sign in with GitHub
            </button>
          )}
          {status.oauth && !withToken && (
            <p className="git-note">
              <button type="button" className="btn-link" onClick={() => setWithToken(true)}>
                Use a personal access token instead
              </button>
            </p>
          )}
          {withToken && (
            <>
              <p className={cx(status.oauth && 'gh-or')}>
                {status.oauth ? 'Or paste' : 'Paste'} a <strong>personal access token</strong> with the <code>repo</code> scope (or a fine-grained token with{' '}
                <em>Contents</em> and <em>Administration</em> read & write, to create repositories).{' '}
                <a href="https://github.com/settings/tokens/new?scopes=repo,workflow,read:org&description=Editor" target="_blank" rel="noopener noreferrer">
                  Create a token <ExternalLink size={12} />
                </a>
              </p>
              <form
                className="git-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void connectToken();
                }}
              >
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder="ghp_… or github_pat_…"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={!!busy || !token.trim()}>
                  Connect
                </button>
              </form>
            </>
          )}
          {busy && (
            <p className="git-busy" role="status">
              <span className="spinner" /> {busy}
            </p>
          )}
        </>
      )}
      <p className="git-note">
        The sign-in is encrypted with your system’s keychain and used only to talk to github.com. Without it, git uses your usual sign-in (Git Credential
        Manager, SSH keys).
      </p>
    </div>
  );
}

// ── creating a repository on GitHub ────────────────────────────────────────
export interface CreateResult {
  url: string;
  fullName: string;
  remote: string;
  initialized: boolean;
  committed: boolean;
  identitySet: boolean;
  uncommitted: boolean;
  folder: { id: string; name: string } | null;
  cancelled?: boolean;
}

/** What happened, in one toast. */
export function createdMessage(r: CreateResult): string {
  const parts = [`Created ${r.fullName} on GitHub and uploaded ${r.committed ? 'the folder' : 'the current branch'}.`];
  if (r.initialized) parts.push('The folder is now a Git repository.');
  if (r.identitySet) parts.push('Its commits use your GitHub name and private no-reply email.');
  if (r.uncommitted) parts.push('Changes that weren’t committed yet stay on this computer: commit and push them from the Git panel.');
  return parts.join(' ');
}

export function CreateRepoForm({
  ctx,
  source,
  defaultName,
  isRepo,
  toast,
  onDone,
}: {
  /** the folder or file whose folder goes on GitHub; null: the user picks a folder */
  ctx: GitContext | null;
  /** what is published, for the heading ("the folder my-app") */
  source: ReactNode;
  defaultName: string;
  /** it's already a Git repository (else it is initialized with a first commit) */
  isRepo: boolean | null;
  toast: Toast;
  onDone: (r: CreateResult) => void;
}) {
  const [owners, setOwners] = useState<{ login: string; kind: 'user' | 'org' }[] | null>(null);
  const [owner, setOwner] = useState('');
  const [name, setName] = useState(() => (defaultName ? safeFolderName(defaultName, '') : ''));
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  useEffect(() => {
    git<{ login: string; kind: 'user' | 'org' }[]>(null, 'githubOwners').then(
      (o) => {
        setOwners(o);
        setOwner((cur) => cur || o[0]?.login || '');
      },
      () => setOwners([]),
    );
  }, []);
  // when the folder is picked afterwards, an empty name means "the folder's name"
  const nameOk = (!ctx && !name) || (/^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== '.' && name !== '..' && !/\.git$/i.test(name));

  const submit = async () => {
    setBusy(ctx ? 'Creating the repository and uploading…' : 'Choose the folder…');
    setProgress(null);
    try {
      const res = await git<CreateResult>(
        ctx,
        'githubCreate',
        { owner, name, description, private: visibility === 'private', pick: !ctx },
        { onProgress: (line) => (setBusy('Creating the repository and uploading…'), setProgress(line)) },
      );
      if (res.cancelled) return;
      toast(createdMessage(res), 'info');
      onDone(res);
    } catch (err) {
      if (!isCancel(err)) toast(errorText(err, 'The repository couldn’t be created.'));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  return (
    <form
      className="gh-create"
      onSubmit={(e) => {
        e.preventDefault();
        if (nameOk && !busy) void submit();
      }}
    >
      <p className="git-form-label">
        <FolderGit2 size={14} /> Create a repository on GitHub from {source}
      </p>
      <div className="gh-create-grid">
        <Field label="Owner">
          <select className="input" value={owner} onChange={(e) => setOwner(e.target.value)} disabled={!owners?.length}>
            {!owners && <option value="">Loading…</option>}
            {owners?.map((o) => (
              <option key={o.login} value={o.login}>
                {o.login}
                {o.kind === 'org' ? ' (organization)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Repository name" hint={name && !nameOk ? 'Use letters, numbers, “.”, “-” and “_” (no spaces).' : undefined}>
          <input className="input" value={name} placeholder={ctx ? 'my-project' : 'The folder’s name'} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        </Field>
      </div>
      <Field label="Description (optional)">
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={350} />
      </Field>
      <div className="gh-visibility" role="radiogroup" aria-label="Visibility">
        <label className={cx('gh-choice', visibility === 'private' && 'is-active')}>
          <input type="radio" name="gh-visibility" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
          <Lock size={15} />
          <span>
            <strong>Private</strong>
            <small>Only you and the people you choose can see it.</small>
          </span>
        </label>
        <label className={cx('gh-choice', visibility === 'public' && 'is-active')}>
          <input type="radio" name="gh-visibility" checked={visibility === 'public'} onChange={() => setVisibility('public')} />
          <Globe size={15} />
          <span>
            <strong>Public</strong>
            <small>Anyone on the internet can see it.</small>
          </span>
        </label>
      </div>
      <p className="git-note">
        {isRepo === false
          ? 'The folder becomes a Git repository and everything in it (except what a .gitignore file lists) is committed and uploaded.'
          : isRepo
            ? 'The repository’s commits on the current branch are uploaded, and the new repository becomes its remote (origin).'
            : 'If the folder isn’t a Git repository yet, it becomes one and everything in it (except what a .gitignore file lists) is committed and uploaded.'}
      </p>
      <div className="git-form">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!!busy || !nameOk || !owner}>
          {ctx ? 'Create and upload' : 'Choose folder and create…'}
        </button>
        {busy && (
          <span className="git-busy" role="status">
            <span className="spinner" /> {busy} {progress && <span className="git-progress">{progress}</span>}
          </span>
        )}
      </div>
    </form>
  );
}

/** Open ▸ Publish folder to GitHub…: sign in if needed, then pick a folder and create. */
export function PublishDialog({
  onClose,
  toast,
  onOpenFolder,
}: {
  onClose: () => void;
  toast: Toast;
  onOpenFolder: (f: { id: string; name: string }) => void;
}) {
  const [status, reload] = useGithubStatus();
  const close = useStable(onClose);
  return (
    <Modal title="Publish a folder to GitHub" width={560} onClose={close}>
      {!status ? (
        <p className="git-note">
          <span className="spinner" />
        </p>
      ) : !status.connected ? (
        <GitHubSignIn
          status={status}
          toast={toast}
          onConnected={reload}
          intro={<p>Sign in to GitHub first. The repository is created in your account or one of your organizations.</p>}
        />
      ) : (
        <>
          <p className="git-note">
            <Check size={13} /> Signed in as <strong>{status.login}</strong>
          </p>
          <CreateRepoForm
            ctx={null}
            source="a folder"
            defaultName=""
            isRepo={null}
            toast={toast}
            onDone={(r) => {
              if (r.folder) onOpenFolder(r.folder);
              close();
            }}
          />
        </>
      )}
    </Modal>
  );
}

// ── clone, copy, download ──────────────────────────────────────────────────
type CloneMode = 'clone' | 'copy' | 'zip';

export function CloneDialog({
  initialUrl = '',
  initialMode = 'clone',
  onClose,
  toast,
  onOpenFolder,
}: {
  initialUrl?: string;
  initialMode?: CloneMode;
  onClose: () => void;
  toast: Toast;
  onOpenFolder: (f: { id: string; name: string }) => void;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [mode, setMode] = useState<CloneMode>(initialMode);
  const [branch, setBranch] = useState('');
  const [folderName, setFolderName] = useState('');
  const [shallow, setShallow] = useState(false);
  const [onlyPath, setOnlyPath] = useState(true);
  const [newRepo, setNewRepo] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [status, reloadStatus] = useGithubStatus();
  const [signIn, setSignIn] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  const link = useMemo(() => parseRepoLink(url), [url]);
  const effectiveMode: CloneMode = mode === 'zip' && link && !link.github ? 'clone' : mode;
  const suggestedFolder = link ? linkFolderName(link, effectiveMode === 'copy' && onlyPath) : '';
  const close = useStable(() => {
    cancelRef.current?.();
    onClose();
  });

  const submit = async () => {
    if (!link) return;
    setBusy(effectiveMode === 'clone' ? 'Cloning…' : effectiveMode === 'copy' ? 'Copying the files…' : 'Downloading…');
    setProgress(null);
    try {
      const res = await git<{ folder?: { id: string; name: string }; saved?: string; cancelled?: boolean; skipped?: number; committed?: boolean | null }>(
        null,
        'clone',
        { url, mode: effectiveMode, branch: branch.trim(), folderName: folderName.trim(), shallow, onlyPath, newRepo },
        { onProgress: setProgress, onStart: (c) => (cancelRef.current = c) },
      );
      if (res.cancelled) return;
      const what = link.github ? `${link.github.owner}/${link.github.repo}` : (res.folder?.name ?? 'the repository');
      if (res.saved) toast(`Saved ${res.saved}.`, 'info');
      else if (res.folder) {
        const notes = [effectiveMode === 'clone' ? `Cloned ${what}.` : `Copied the files of ${what}.`];
        if (res.skipped) notes.push(`${res.skipped} symbolic link${res.skipped === 1 ? ' was' : 's were'} left out.`);
        if (res.committed === false) notes.push('A new repository was started; set your name and email to commit the files.');
        toast(notes.join(' '), 'info');
        onOpenFolder(res.folder);
      }
      cancelRef.current = null;
      onClose();
    } catch (err) {
      if (!isCancel(err)) toast(errorText(err, 'That didn’t work.'));
    } finally {
      cancelRef.current = null;
      setBusy(null);
      setProgress(null);
    }
  };

  const modeCard = (id: CloneMode, title: string, text: ReactNode, disabled?: boolean) => (
    <label className={cx('gh-choice', effectiveMode === id && 'is-active', disabled && 'is-disabled')}>
      <input type="radio" name="clone-mode" checked={effectiveMode === id} disabled={disabled || !!busy} onChange={() => setMode(id)} />
      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
    </label>
  );

  return (
    <Modal
      title="Clone or download a repository"
      width={560}
      onClose={close}
      footer={
        <>
          {busy ? (
            <span className="git-busy" role="status">
              <span className="spinner" /> {busy} {progress && <span className="git-progress">{progress}</span>}
            </span>
          ) : null}
          <span className="spacer" />
          <button type="button" className="btn btn-text" onClick={busy ? () => cancelRef.current?.() : close}>
            {busy ? 'Stop' : 'Cancel'}
          </button>
          <button type="submit" form="clone-form" className="btn btn-primary" disabled={!link || !!busy}>
            {effectiveMode === 'zip' ? 'Save .zip as…' : 'Choose where…'}
          </button>
        </>
      }
    >
      <form
        id="clone-form"
        className="gh-clone"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <Field
          label="Repository link"
          hint={
            !url.trim() ? (
              'A GitHub page or any clone URL: github.com/owner/repo, owner/repo, a …/tree/branch/folder link, git@host:owner/repo.git'
            ) : !link ? (
              <span className="gh-bad">That isn’t a repository link.</span>
            ) : (
              <span className="gh-link-info">
                {link.github ? <GitBranch size={12} /> : <CloudDownload size={12} />}{' '}
                {link.github ? `${link.github.owner}/${link.github.repo} on GitHub` : link.cloneUrl}
                {link.ref && (
                  <>
                    {' '}
                    · {link.refIsCommit ? 'commit' : 'branch/tag'} <code>{link.ref}</code>
                  </>
                )}
                {link.path && (
                  <>
                    {' '}
                    · folder <code>{link.path}</code>
                  </>
                )}
              </span>
            )
          }
        >
          <input
            className="input"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/owner/repo"
            spellCheck={false}
            autoComplete="off"
            data-autofocus
          />
        </Field>

        <div className="gh-modes" role="radiogroup" aria-label="What to get">
          {modeCard('clone', 'Clone', 'A Git repository with its history, to commit, pull and push.')}
          {modeCard(
            'copy',
            'Copy files',
            <>
              Just the files, without history{link?.path ? ` (or only ${link.path})` : ''}.{link?.github ? ' No git needed.' : ''}
            </>,
          )}
          {modeCard(
            'zip',
            'Download .zip',
            link && !link.github ? 'GitHub repositories only.' : 'Save the repository as a zip archive.',
            !!link && !link.github,
          )}
        </div>

        <div className="gh-create-grid">
          <Field label="Branch, tag or commit" hint={link?.ref ? undefined : 'Empty: the default branch'}>
            <input className="input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder={link?.ref ?? 'main'} spellCheck={false} />
          </Field>
          {effectiveMode !== 'zip' && (
            <Field label="Folder name">
              <input
                className="input"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder={suggestedFolder || 'repository'}
                spellCheck={false}
              />
            </Field>
          )}
        </div>
        {effectiveMode === 'clone' && (
          <label className="git-check">
            <input type="checkbox" checked={shallow} onChange={(e) => setShallow(e.target.checked)} /> Latest commit only (faster for large repositories)
          </label>
        )}
        {effectiveMode === 'copy' && link?.path && (
          <label className="git-check">
            <input type="checkbox" checked={onlyPath} onChange={(e) => setOnlyPath(e.target.checked)} /> Only <code>{link.path}</code>
          </label>
        )}
        {effectiveMode === 'copy' && (
          <label className="git-check">
            <input type="checkbox" checked={newRepo} onChange={(e) => setNewRepo(e.target.checked)} /> Start a new Git repository with the files
          </label>
        )}
      </form>

      {status && !status.connected && link?.github && (
        <div className="gh-clone-signin">
          {signIn ? (
            <GitHubSignIn
              status={status}
              toast={toast}
              onConnected={() => {
                setSignIn(false);
                reloadStatus();
              }}
              intro={<p>Sign in to get private repositories.</p>}
            />
          ) : (
            <p className="git-note">
              Private repository?{' '}
              <button type="button" className="btn-link" onClick={() => setSignIn(true)}>
                Sign in to GitHub
              </button>
            </p>
          )}
        </div>
      )}
      {status?.connected && link?.github && (
        <p className="git-note">
          <Check size={12} /> Signed in to GitHub as <strong>{status.login}</strong>
        </p>
      )}
    </Modal>
  );
}
