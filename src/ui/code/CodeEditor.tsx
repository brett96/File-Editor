import { Suspense, forwardRef, lazy, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { lintKeymap } from '@codemirror/lint';
import { AlertTriangle, Map as MapIcon, RefreshCw, WrapText } from 'lucide-react';
import type { CodeFormat } from '../../core/types';
import { languageLabel } from '../../core/code/languages';
import { WARNING_TEXT, bundleHtml, nearestPage, type BundleWarning } from '../../core/web/bundle';
import { referenceKind, resolveReference } from '../../core/web/paths';
import { bufferChanged, liveBuffer, onBufferChange } from '../workspace/buffers';
import { minimalChange } from '../../core/agent/edits';
import { cx } from '../components';
import { disposePreview, publishPreview, type PreviewTarget } from './preview-host';
import { isWorkflowXaml } from '../../core/workflow/xaml';
import { isDarkTheme, onThemeChange } from '../theme';
import { SCHEME_CHOICES, chromeVars, resolveScheme, schemeExtension, type SchemeChoice } from './color-schemes';
import { detectIndentUnit, indentGuides, minimap } from './sublime-extras';

// the workflow designer (UiPath / Windows Workflow .xaml) loads the first time one is opened
const WorkflowDesigner = lazy(() => import('../workflow/WorkflowDesigner').then((m) => ({ default: m.WorkflowDesigner })));

export interface CodeEditorHandle {
  getText(): string;
  /** the selected text and the lines it spans (the coding agent's context) */
  getSelection(): { text: string; fromLine: number; toLine: number; empty: boolean; cursorLine: number } | null;
  /** Replaces the whole text as the smallest single change (one undo step). */
  setText(text: string): void;
  /** Replaces the selection, or inserts at the cursor. */
  insert(text: string): void;
}

type ViewMode = 'edit' | 'preview' | 'split';

/** HTML, CSS and JavaScript are part of the editor; every other grammar is loaded when a file needs it. */
function builtInLanguage(format: CodeFormat): Extension | null {
  if (format === 'html') return html();
  if (format === 'css') return css();
  if (format === 'js') return javascript();
  return null;
}

/** File names the language list does not know by themselves, mapped to a name it does. */
function grammarName(fileName: string): string {
  const leaf = fileName.replace(/^.*[\\/]/, '');
  const lower = leaf.toLowerCase();
  if (/^(dockerfile|containerfile)(\..+)?$/.test(lower)) return 'Dockerfile';
  if (/^(makefile|gnumakefile|justfile)(\..+)?$/.test(lower) || /\.(mk|mak)$/.test(lower)) return 'x.cmake';
  if (/^\.env(\..+)?$/.test(lower) || /\.(env|conf|cfg|editorconfig|npmrc|gitignore|gitattributes|dockerignore|npmignore|tf|tfvars|hcl|nix)$/.test(lower)) return 'x.properties';
  if (/\.(jsonc|json5|jsonl|webmanifest|geojson|ipynb|babelrc|eslintrc|prettierrc|map)$/.test(lower)) return 'x.json';
  if (/\.(mts|cts)$/.test(lower)) return 'x.ts';
  if (/\.cjs$/.test(lower)) return 'x.js';
  if (/\.(svelte|astro|njk|ejs|hbs|handlebars|mustache|twig|liquid)$/.test(lower)) return 'x.html';
  if (/\.(plist|csproj|vbproj|fsproj|props|targets|resx|xaml|wsdl|rss|atom|xsd|xsl|xslt)$/.test(lower)) return 'x.xml';
  if (/\.(zsh|fish|ksh)$/.test(lower)) return 'x.sh';
  if (/\.lock$/.test(lower)) return lower === 'cargo.lock' || lower === 'poetry.lock' ? 'x.toml' : lower === 'yarn.lock' ? 'x.yaml' : 'x.json';
  return leaf;
}

/** The grammar for a file, by its name; null when there is none (the file is shown as plain text). */
async function loadLanguage(fileName: string): Promise<Extension | null> {
  const [{ languages }, { LanguageDescription }] = await Promise.all([import('@codemirror/language-data'), import('@codemirror/language')]);
  const desc = LanguageDescription.matchFilename(languages, grammarName(fileName));
  return desc ? desc.load() : null;
}

function sampleSrcDoc(format: CodeFormat, text: string): string {
  if (format === 'css') {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${text}</style></head><body>
<main style="font-family:system-ui,sans-serif;padding:24px;max-width:40rem;margin:0 auto">
  <h1>Heading</h1>
  <p>Sample paragraph for your stylesheet. <a href="#">A link</a> and <code>code</code>.</p>
  <button type="button">Button</button>
  <ul><li>List item</li><li>Another</li></ul>
</main>
</body></html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Preview</title></head><body>
<pre id="out" style="font:14px/1.4 ui-monospace,monospace;padding:16px;white-space:pre-wrap"></pre>
<script>
try {
${text.replace(/<\/(script)/gi, '<\\/$1')}
} catch (err) {
  document.getElementById('out').textContent = String(err);
}
</script>
</body></html>`;
}

/** Where a tab's file lives, for a preview that takes in the files around it. */
export interface PreviewSource {
  /** identifies the folder (or, for a file opened on its own, that file) */
  id: string;
  /** this file's path inside it */
  path: string;
  /** another file of the folder as it is on disk; null when it does not exist */
  read(path: string): Promise<Blob | null>;
  /** the folder's web pages, for previewing a stylesheet or script in one of them */
  pages?(): Promise<string[]>;
}

let previewSeq = 1;

/** Where the caret is, for the status bar ("Line 12, Column 5" as Sublime shows it). */
export interface CursorInfo {
  line: number;
  column: number;
  /** characters selected (0 for a caret) and the lines the selection spans */
  selected: number;
  selectedLines: number;
  /** cursors in a multi-selection */
  cursors: number;
}

interface EditorPrefs {
  scheme: SchemeChoice;
  wrap: boolean;
  minimap: boolean;
}

const PREFS_KEY = 'fe.codeEditor.prefs';

function cursorInfo(state: EditorState): CursorInfo {
  const main = state.selection.main;
  const line = state.doc.lineAt(main.head);
  // columns count a tab as reaching the next tab stop, as Sublime does
  let column = 1;
  const tab = state.tabSize;
  for (let i = line.from; i < main.head; i++) column = state.sliceDoc(i, i + 1) === '\t' ? column + tab - ((column - 1) % tab) : column + 1;
  let selected = 0;
  let selectedLines = 0;
  for (const r of state.selection.ranges) {
    if (r.empty) continue;
    selected += r.to - r.from;
    selectedLines += state.doc.lineAt(r.to).number - state.doc.lineAt(r.from).number + 1;
  }
  return { line: line.number, column, selected, selectedLines, cursors: state.selection.ranges.length };
}

function readPrefs(): EditorPrefs {
  const fallback: EditorPrefs = { scheme: 'auto', wrap: true, minimap: true };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<EditorPrefs> | null;
    if (!raw || typeof raw !== 'object') return fallback;
    return {
      scheme: SCHEME_CHOICES.some((c) => c.id === raw.scheme) ? (raw.scheme as SchemeChoice) : fallback.scheme,
      wrap: typeof raw.wrap === 'boolean' ? raw.wrap : fallback.wrap,
      minimap: typeof raw.minimap === 'boolean' ? raw.minimap : fallback.minimap,
    };
  } catch {
    return fallback;
  }
}

function writePrefs(p: EditorPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode: the choice lasts until the tab closes */
  }
}

/** Every open editor follows a preference change made in any of them. */
const prefListeners = new Set<(p: EditorPrefs) => void>();

export const CodeEditor = forwardRef<CodeEditorHandle, {
  initialText: string;
  format: CodeFormat;
  /** the file's name: picks the grammar and the language shown */
  fileName: string;
  /** the folder the file was opened from (or its siblings), when there is one */
  source?: PreviewSource | null;
  onChange?: () => void;
  /** the caret moved or the selection changed (at most once per frame) */
  onCursor?: (info: CursorInfo) => void;
}>(function CodeEditor({ initialText, format, fileName, source = null, onChange, onCursor }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;
  const [prefs, setPrefsState] = useState<EditorPrefs>(readPrefs);
  const [appDark, setAppDark] = useState(isDarkTheme);
  useEffect(() => onThemeChange(setAppDark), []);
  useEffect(() => {
    const on = (p: EditorPrefs) => setPrefsState(p);
    prefListeners.add(on);
    return () => void prefListeners.delete(on);
  }, []);
  const setPrefs = (patch: Partial<EditorPrefs>) => {
    const next = { ...prefs, ...patch };
    writePrefs(next);
    for (const l of prefListeners) l(next);
  };
  const scheme = resolveScheme(prefs.scheme, appDark);
  const toggleWrapRef = useRef(() => undefined as void);
  toggleWrapRef.current = () => setPrefs({ wrap: !prefs.wrap });
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const [mode, setMode] = useState<ViewMode>('edit');
  const [tick, setTick] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const [warnings, setWarnings] = useState<BundleWarning[]>([]);
  const [showWarnings, setShowWarnings] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  /** the page shown in the preview: this file, or (for a stylesheet / script) a page of the folder */
  const [page, setPage] = useState<string | null>(format === 'html' ? (source?.path ?? null) : null);
  const [error, setError] = useState<string | null>(null);
  const previewId = useMemo(() => `p${Date.now().toString(36)}-${previewSeq++}`, []);
  // plain text and source code in other languages have nothing to preview
  const canPreview = format !== 'code' && format !== 'txt';
  /** a UiPath / Windows Workflow .xaml: shown in the designer, with its XAML a click away */
  const isWorkflow = useMemo(() => /\.xaml$/i.test(fileName) && isWorkflowXaml(initialText), [fileName, initialText]);
  const [workflowView, setWorkflowView] = useState<'designer' | 'xaml'>('designer');
  const designer = isWorkflow && workflowView === 'designer';
  /**
   * Re-rendering on every keystroke is only needed while something shows the text live (the
   * preview, the workflow designer); otherwise typing stays inside CodeMirror.
   */
  const liveTextRef = useRef(false);
  const sourceId = source?.id ?? null;
  const ownPath = source?.path ?? fileName;

  const getText = () => viewRef.current?.state.doc.toString() ?? initialText;
  useImperativeHandle(ref, () => ({
    getText,
    getSelection() {
      const view = viewRef.current;
      if (!view) return null;
      const { state } = view;
      const sel = state.selection.main;
      return {
        text: state.sliceDoc(sel.from, sel.to),
        fromLine: state.doc.lineAt(sel.from).number,
        toLine: state.doc.lineAt(sel.to).number,
        empty: sel.empty,
        cursorLine: state.doc.lineAt(sel.head).number,
      };
    },
    setText(text: string) {
      const view = viewRef.current;
      if (!view) return;
      const change = minimalChange(view.state.doc.toString(), text);
      if (change) view.dispatch({ changes: change, userEvent: 'input.agent' });
    },
    insert(text: string) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.agent', scrollIntoView: true });
      view.focus();
    },
  }));

  const language = useMemo(() => new Compartment(), []);
  const look = useMemo(() => new Compartment(), []);
  const wrapping = useMemo(() => new Compartment(), []);
  const map = useMemo(() => new Compartment(), []);
  const lookExt = (p: EditorPrefs, dark: boolean) => schemeExtension(resolveScheme(p.scheme, dark));
  const mapExt = (p: EditorPrefs, dark: boolean) => (p.minimap ? minimap(resolveScheme(p.scheme, dark)) : []);
  const extensions = useMemo(
    () => {
      const tabSize = 4;
      const unit = detectIndentUnit(initialText.length > 400_000 ? initialText.slice(0, 400_000) : initialText, tabSize);
      let cursorFrame = 0;
      return [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        crosshairCursor(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        highlightSelectionMatches(),
        EditorState.tabSize.of(tabSize),
        indentUnit.of(unit === tabSize && /^\t/m.test(initialText.slice(0, 20_000)) ? '\t' : ' '.repeat(unit)),
        indentGuides(unit),
        look.of(lookExt(prefs, appDark)),
        map.of(mapExt(prefs, appDark)),
        wrapping.of(prefs.wrap ? EditorView.lineWrapping : []),
        language.of(builtInLanguage(format) ?? []),
        keymap.of([
          { key: 'Alt-z', run: () => (toggleWrapRef.current(), true) },
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          ...lintKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current?.();
            if (liveTextRef.current) setTick((n) => n + 1);
            const s = sourceRef.current;
            if (s) bufferChanged(s.id, s.path);
          }
          if ((update.docChanged || update.selectionSet) && onCursorRef.current && !cursorFrame) {
            cursorFrame = requestAnimationFrame(() => {
              cursorFrame = 0;
              const v = viewRef.current;
              if (v) onCursorRef.current?.(cursorInfo(v.state));
            });
          }
        }),
      ];
    },
    // the look, wrapping and minimap change through their compartments (below), not a new editor
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [format, language],
  );

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({ doc: initialText, extensions });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    onCursorRef.current?.(cursorInfo(state));
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Parent remounts this component via key when the document changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extensions]);

  // colour scheme, minimap and word wrap switch in place (undo history and scroll position stay)
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [
        look.reconfigure(lookExt(prefs, appDark)),
        map.reconfigure(mapExt(prefs, appDark)),
        wrapping.reconfigure(prefs.wrap ? EditorView.lineWrapping : []),
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, appDark, extensions]);

  // every grammar but HTML / CSS / JS is its own chunk, fetched the first time a file needs it
  useEffect(() => {
    if (builtInLanguage(format)) return;
    let live = true;
    void loadLanguage(fileName).then(
      (support) => {
        if (live && support) viewRef.current?.dispatch({ effects: language.reconfigure(support) });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [format, fileName, language, extensions]);

  // the folder's pages, for previewing a stylesheet or script where it is used
  const showPreview = canPreview && (mode === 'preview' || mode === 'split');
  liveTextRef.current = showPreview || designer;
  useEffect(() => {
    if (!showPreview || !source?.pages) return;
    let live = true;
    void source.pages().then(
      (list) => {
        if (!live) return;
        setPages(list);
        setPage((cur) => (cur && (list.includes(cur) || cur === source.path) ? cur : format === 'html' ? source.path : nearestPage(source.path, list)));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreview, sourceId, refresh]);

  // edits in other tabs of the same folder show up in this preview too
  useEffect(() => {
    if (!showPreview || !sourceId) return;
    return onBufferChange((id, path) => {
      if (id === sourceId && path !== sourceRef.current?.path) setTick((n) => n + 1);
    });
  }, [showPreview, sourceId]);

  // build the preview a moment after the last change
  useEffect(() => {
    if (!showPreview) return;
    let live = true;
    const id = window.setTimeout(async () => {
      const text = getText();
      const s = sourceRef.current;
      const entry = format === 'html' ? (page ?? ownPath) : page;
      try {
        let html: string;
        let found: BundleWarning[] = [];
        if (entry) {
          const read = async (path: string): Promise<Uint8Array | string | null> => {
            if (path === ownPath) return text;
            if (!s) return null;
            const open = liveBuffer(s.id, path);
            if (open !== null) return open;
            const blob = await s.read(path);
            return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
          };
          ({ html, warnings: found } = await bundleHtml(entry, read));
        } else {
          html = sampleSrcDoc(format, text);
        }
        const next = await publishPreview(previewId, html);
        if (!live) return;
        setTarget(next);
        setWarnings(found);
        setError(null);
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : 'The preview could not be built.');
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreview, format, tick, refresh, page, ownPath, previewId]);

  useEffect(() => () => disposePreview(previewId), [previewId]);

  // a click on a link to another page of the folder shows that page
  useEffect(() => {
    if (!showPreview) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { __fePreview?: string; href?: string; from?: string } | null;
      if (!data || data.__fePreview !== 'navigate' || e.source !== frameRef.current?.contentWindow || typeof data.href !== 'string') return;
      const href = data.href;
      const s = sourceRef.current;
      const from = typeof data.from === 'string' ? data.from : ownPath;
      if (referenceKind(href) !== 'relative') {
        setError(`${href} is an online link. The preview is offline, so it was not opened.`);
        return;
      }
      const to = resolveReference(from, href);
      if (!to || !s) {
        setError(s ? `${href} is outside the folder, so it was not opened.` : `${href} was not opened: open the folder to follow links between its pages.`);
        return;
      }
      void (async () => {
        const candidates = /\.[A-Za-z0-9]+$/.test(to) ? [to] : [`${to}/index.html`, `${to}.html`];
        for (const c of candidates) {
          if (c === s.path || liveBuffer(s.id, c) !== null || (await s.read(c))) {
            if (!/\.(html?|xhtml)$/i.test(c)) return setError(`${href} is not a web page, so the preview stayed where it was.`);
            setError(null);
            return setPage(c);
          }
        }
        setError(`${href} was not found in the folder.`);
      })();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [showPreview, ownPath]);

  const showEdit = !canPreview || mode === 'edit' || mode === 'split';
  const label = languageLabel(fileName);
  const entryPage = format === 'html' ? (page ?? ownPath) : page;
  const pageChoices = [...new Set([...(format === 'html' && source ? [source.path] : []), ...(page ? [page] : []), ...pages])];
  let note: string;
  if (!canPreview) note = '';
  else if (source?.pages) note = entryPage ? 'Preview uses the folder’s files, with unsaved changes' : 'No web page in this folder: showing a sample page';
  else if (source) note = 'Preview uses the files beside this one';
  else if (format === 'html') note = 'Preview shows this file only. Open its folder to preview it with its other files';
  else note = 'Preview uses a sample page. Open the folder to preview this file in its own page';

  return (
    <div className={cx('code-editor', scheme.dark ? 'is-dark' : 'is-light')} style={chromeVars(scheme) as CSSProperties}>
      <div className="code-toolbar" role="toolbar" aria-label="Code view">
        {isWorkflow && (
          <div className="code-mode-toggle" role="tablist" aria-label="Workflow view">
            {([
              ['designer', 'Designer'],
              ['xaml', 'XAML'],
            ] as const).map(([id, text]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className={cx('code-mode-btn', workflowView === id && 'is-active')}
                aria-selected={workflowView === id}
                onClick={() => setWorkflowView(id)}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        {canPreview && (
          <div className="code-mode-toggle" role="tablist">
            {([
              ['edit', 'Edit'],
              ['preview', 'Preview'],
              ['split', 'Split'],
            ] as const).map(([id, text]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className={cx('code-mode-btn', mode === id && 'is-active')}
                aria-selected={mode === id}
                onClick={() => setMode(id)}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        <span className="code-lang-pill">{isWorkflow ? 'Workflow (XAML)' : label}</span>
        <span className="code-view-tools">
          <button
            type="button"
            className={cx('code-tool-btn', 'code-toggle', prefs.wrap && 'is-active')}
            aria-pressed={prefs.wrap}
            title="Word wrap: long lines continue on the next row (Alt+Z)"
            onClick={() => setPrefs({ wrap: !prefs.wrap })}
          >
            <WrapText size={14} /> Wrap
          </button>
          <button
            type="button"
            className={cx('code-tool-btn', 'code-toggle', prefs.minimap && 'is-active')}
            aria-pressed={prefs.minimap}
            title="Minimap: an overview of the file at the right edge; click or drag it to scroll"
            onClick={() => setPrefs({ minimap: !prefs.minimap })}
          >
            <MapIcon size={14} /> Minimap
          </button>
          <select className="code-scheme-pick" value={prefs.scheme} aria-label="Colour scheme" title="Colour scheme" onChange={(e) => setPrefs({ scheme: e.target.value as SchemeChoice })}>
            {SCHEME_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </span>
        {showPreview && source?.pages && pageChoices.length > 0 && (
          <label className="code-page-pick">
            <span>Page</span>
            <select value={entryPage ?? ''} onChange={(e) => setPage(e.target.value || null)} aria-label="Page to preview">
              {format !== 'html' && <option value="">Sample page</option>}
              {pageChoices.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        )}
        {showPreview && (
          <button type="button" className="code-tool-btn" title="Rebuild the preview from the folder’s files" onClick={() => setRefresh((n) => n + 1)}>
            <RefreshCw size={14} /> Refresh
          </button>
        )}
        {showPreview && warnings.length > 0 && (
          <button
            type="button"
            className={cx('code-tool-btn', 'code-warn-btn', showWarnings && 'is-active')}
            aria-expanded={showWarnings}
            onClick={() => setShowWarnings((v) => !v)}
            title="References the preview could not load"
          >
            <AlertTriangle size={14} /> {warnings.length} not loaded
          </button>
        )}
        {note && <span className="code-preview-note">{note}</span>}
      </div>
      {showPreview && (error || (showWarnings && warnings.length > 0)) && (
        <div className="code-warnings" role="status">
          {error && <p className="code-warning-error">{error}</p>}
          {showWarnings && warnings.length > 0 && (
            <ul>
              {warnings.map((w, i) => (
                <li key={i}>
                  <code>{w.ref.length > 80 ? `${w.ref.slice(0, 77)}…` : w.ref}</code>
                  <span>{WARNING_TEXT[w.reason]}</span>
                  <em>in {w.from}</em>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className={cx('code-panes', canPreview && mode === 'split' && 'is-split')}>
        <div className={cx('code-pane', 'code-source', (!showEdit || designer) && 'is-hidden')} ref={hostRef} />
        {designer && (
          <Suspense fallback={<div className="code-pane code-preview-wait">Loading the workflow designer…</div>}>
            <WorkflowDesigner
              // the text as it is now: the designer reads it again when it changed elsewhere
              text={tick >= 0 ? getText() : initialText}
              onEdit={(next) => {
                const view = viewRef.current;
                if (!view) return;
                const change = minimalChange(view.state.doc.toString(), next);
                if (change) view.dispatch({ changes: change, userEvent: 'input.designer' });
              }}
              onUndo={() => viewRef.current && undo(viewRef.current)}
              onRedo={() => viewRef.current && redo(viewRef.current)}
            />
          </Suspense>
        )}
        {showPreview && target && ('url' in target ? (
          // served with its own sandboxing policy (see preview-host.ts)
          <iframe ref={frameRef} key="url" className="code-pane code-preview" title="Preview" sandbox={window.desktop ? 'allow-scripts allow-forms allow-modals' : undefined} src={target.url} />
        ) : (
          <iframe ref={frameRef} key="srcdoc" className="code-pane code-preview" title="Preview" sandbox="allow-scripts allow-forms allow-modals" srcDoc={target.srcDoc} />
        ))}
        {showPreview && !target && <div className="code-pane code-preview code-preview-wait">Building the preview…</div>}
      </div>
    </div>
  );
});
