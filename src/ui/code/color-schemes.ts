/**
 * Sublime Text–style colour schemes for the code / plain-text editor.
 *
 * Sublime Text 4 follows the system: Mariana when it is dark, a light scheme when it is light.
 * "Auto" does the same with the app's theme (View ▸ Appearance). Monokai, Sublime's classic
 * default, is one click away. Each scheme is plain data; `schemeExtension` turns it into a
 * CodeMirror theme + highlighter, and `tokenColor` lets the minimap paint the same colours
 * without the DOM.
 */
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { tagHighlighter, tags as t, type Highlighter, type Tag } from '@lezer/highlight';

export type SchemeId = 'mariana' | 'monokai' | 'light';
export type SchemeChoice = SchemeId | 'auto';

interface Tokens {
  comment: string;
  string: string;
  number: string;
  constant: string;
  keyword: string;
  storage: string;
  operator: string;
  func: string;
  support: string;
  type: string;
  variable: string;
  self: string;
  property: string;
  tag: string;
  attr: string;
  punctuation: string;
  heading: string;
  link: string;
  regexp: string;
  escape: string;
  meta: string;
  invalid: string;
}

export interface Scheme {
  id: SchemeId;
  label: string;
  dark: boolean;
  /** editor */
  bg: string;
  fg: string;
  caret: string;
  lineHighlight: string;
  selection: string;
  selectionMatch: string;
  findHighlight: string;
  findHighlightFg: string;
  bracket: string;
  gutterFg: string;
  gutterActiveFg: string;
  guide: string;
  /** the toolbar and panels around the editor (Sublime's "Default Dark" chrome is a shade off the scheme) */
  chrome: string;
  chromeBorder: string;
  chromeText: string;
  chromeMuted: string;
  chromeActive: string;
  minimapView: string;
  italicComments: boolean;
  tokens: Tokens;
}

/** Sublime Text 4's default dark scheme. */
const MARIANA: Scheme = {
  id: 'mariana',
  label: 'Mariana',
  dark: true,
  bg: '#303841',
  fg: '#d8dee9',
  caret: '#f9ae58',
  lineHighlight: 'rgba(89, 102, 115, 0.22)',
  selection: 'rgba(89, 102, 115, 0.72)',
  selectionMatch: 'rgba(95, 180, 180, 0.18)',
  findHighlight: '#fac761',
  findHighlightFg: '#333333',
  bracket: '#f9ae58',
  gutterFg: 'rgba(166, 172, 185, 0.5)',
  gutterActiveFg: '#d8dee9',
  guide: 'rgba(166, 172, 185, 0.16)',
  chrome: '#272d34',
  chromeBorder: '#1f242a',
  chromeText: '#d8dee9',
  chromeMuted: '#8f97a3',
  chromeActive: '#3b444f',
  minimapView: 'rgba(216, 222, 233, 0.09)',
  italicComments: false,
  tokens: {
    comment: '#a6acb9',
    string: '#99c794',
    number: '#f9ae58',
    constant: '#ec5f66',
    keyword: '#c695c6',
    storage: '#c695c6',
    operator: '#f97b58',
    func: '#6699cc',
    support: '#5fb4b4',
    type: '#fac761',
    variable: '#d8dee9',
    self: '#ec5f66',
    property: '#5fb4b4',
    tag: '#ec5f66',
    attr: '#c695c6',
    punctuation: '#a6acb9',
    heading: '#6699cc',
    link: '#5fb4b4',
    regexp: '#5fb4b4',
    escape: '#5fb4b4',
    meta: '#a6acb9',
    invalid: '#ec5f66',
  },
};

/** Sublime's classic scheme (its default for a decade). */
const MONOKAI: Scheme = {
  id: 'monokai',
  label: 'Monokai',
  dark: true,
  bg: '#272822',
  fg: '#f8f8f2',
  caret: '#f8f8f0',
  lineHighlight: '#3e3d32',
  selection: '#49483e',
  selectionMatch: 'rgba(230, 219, 116, 0.14)',
  findHighlight: '#ffe792',
  findHighlightFg: '#000000',
  bracket: '#f8f8f2',
  gutterFg: '#90908a',
  gutterActiveFg: '#f8f8f2',
  guide: 'rgba(144, 144, 138, 0.22)',
  chrome: '#1e1f1c',
  chromeBorder: '#151613',
  chromeText: '#f8f8f2',
  chromeMuted: '#90908a',
  chromeActive: '#3e3d32',
  minimapView: 'rgba(248, 248, 242, 0.08)',
  italicComments: false,
  tokens: {
    comment: '#75715e',
    string: '#e6db74',
    number: '#ae81ff',
    constant: '#ae81ff',
    keyword: '#f92672',
    storage: '#66d9ef',
    operator: '#f92672',
    func: '#a6e22e',
    support: '#66d9ef',
    type: '#a6e22e',
    variable: '#f8f8f2',
    self: '#fd971f',
    property: '#66d9ef',
    tag: '#f92672',
    attr: '#a6e22e',
    punctuation: '#f8f8f2',
    heading: '#a6e22e',
    link: '#66d9ef',
    regexp: '#e6db74',
    escape: '#ae81ff',
    meta: '#75715e',
    invalid: '#f92672',
  },
};

/** A light scheme in the spirit of Sublime's Breakers: Mariana's hues, darkened for a white page. */
const LIGHT: Scheme = {
  id: 'light',
  label: 'Light (Breakers-style)',
  dark: false,
  bg: '#fafbfc',
  fg: '#333b44',
  caret: '#e0861f',
  lineHighlight: 'rgba(166, 172, 185, 0.16)',
  selection: '#d6e2ef',
  selectionMatch: 'rgba(62, 154, 154, 0.14)',
  findHighlight: '#fac761',
  findHighlightFg: '#333333',
  bracket: '#e0861f',
  gutterFg: '#a6acb9',
  gutterActiveFg: '#333b44',
  guide: 'rgba(51, 59, 68, 0.12)',
  chrome: '#eef0f3',
  chromeBorder: '#dcdfe5',
  chromeText: '#333b44',
  chromeMuted: '#6c7480',
  chromeActive: '#ffffff',
  minimapView: 'rgba(51, 59, 68, 0.08)',
  italicComments: false,
  tokens: {
    comment: '#98a0ad',
    string: '#4c9a47',
    number: '#d27b17',
    constant: '#d8474f',
    keyword: '#9b55a0',
    storage: '#9b55a0',
    operator: '#df5f3d',
    func: '#3672b8',
    support: '#2f8f8f',
    type: '#b77d07',
    variable: '#333b44',
    self: '#d8474f',
    property: '#2f8f8f',
    tag: '#d8474f',
    attr: '#9b55a0',
    punctuation: '#6c7480',
    heading: '#3672b8',
    link: '#2f8f8f',
    regexp: '#2f8f8f',
    escape: '#2f8f8f',
    meta: '#98a0ad',
    invalid: '#d8474f',
  },
};

export const SCHEMES: Record<SchemeId, Scheme> = { mariana: MARIANA, monokai: MONOKAI, light: LIGHT };

export const SCHEME_CHOICES: { id: SchemeChoice; label: string }[] = [
  { id: 'auto', label: 'Auto (follows the app theme)' },
  { id: 'mariana', label: MARIANA.label },
  { id: 'monokai', label: MONOKAI.label },
  { id: 'light', label: LIGHT.label },
];

export function resolveScheme(choice: SchemeChoice, appDark: boolean): Scheme {
  if (choice === 'auto') return appDark ? MARIANA : LIGHT;
  return SCHEMES[choice] ?? MARIANA;
}

/** Which token role each syntax tag plays; the first match wins (most specific tags first). */
const ROLES: [Tag | readonly Tag[], keyof Tokens][] = [
  [[t.comment, t.lineComment, t.blockComment, t.docComment], 'comment'],
  [[t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], 'func'],
  [[t.standard(t.variableName), t.standard(t.function(t.variableName)), t.standard(t.propertyName)], 'support'],
  [[t.string, t.special(t.string), t.character, t.docString], 'string'],
  [[t.number, t.integer, t.float, t.unit], 'number'],
  [[t.bool, t.null, t.atom, t.color, t.literal], 'constant'],
  [[t.definitionKeyword, t.modifier], 'storage'],
  [[t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], 'keyword'],
  [[t.operator, t.derefOperator, t.arithmeticOperator, t.logicOperator, t.compareOperator, t.updateOperator, t.definitionOperator, t.typeOperator], 'operator'],
  [[t.className, t.typeName, t.namespace, t.definition(t.typeName)], 'type'],
  [[t.self], 'self'],
  [[t.propertyName, t.definition(t.propertyName)], 'property'],
  [[t.tagName], 'tag'],
  [[t.attributeName], 'attr'],
  [[t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], 'heading'],
  [[t.link, t.url], 'link'],
  [[t.regexp], 'regexp'],
  [[t.escape], 'escape'],
  [[t.meta, t.processingInstruction, t.documentMeta, t.annotation], 'meta'],
  [[t.invalid], 'invalid'],
  [[t.variableName, t.definition(t.variableName), t.local(t.variableName), t.labelName], 'variable'],
  [[t.punctuation, t.bracket, t.paren, t.brace, t.squareBracket, t.angleBracket, t.separator], 'punctuation'],
];

function highlightStyle(s: Scheme): HighlightStyle {
  const k = s.tokens;
  return HighlightStyle.define([
    ...ROLES.map(([tag, role]) => ({
      tag: tag as Tag | readonly Tag[],
      color: k[role],
      ...(role === 'comment' && s.italicComments ? { fontStyle: 'italic' } : {}),
      ...(role === 'heading' ? { fontWeight: 'bold' } : {}),
      ...(role === 'self' ? { fontStyle: 'italic' } : {}),
      ...(role === 'link' ? { textDecoration: 'underline' } : {}),
    })),
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strong, fontWeight: 'bold' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
  ]);
}

function editorTheme(s: Scheme): Extension {
  return EditorView.theme(
    {
      '&': { height: '100%', fontSize: '14px', backgroundColor: s.bg, color: s.fg },
      '.cm-scroller': {
        overflow: 'auto',
        // Sublime's defaults: Consolas on Windows, Menlo on macOS
        fontFamily: 'Consolas, Menlo, "Cascadia Mono", "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace',
        lineHeight: '1.6',
      },
      '.cm-content': { padding: '10px 0', caretColor: s.caret },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: s.caret, borderLeftWidth: '2px' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: s.selection },
      '.cm-activeLine': { backgroundColor: s.lineHighlight },
      '.cm-gutters': { backgroundColor: s.bg, color: s.gutterFg, border: 'none', minWidth: '44px' },
      '.cm-activeLineGutter': { backgroundColor: s.lineHighlight, color: s.gutterActiveFg },
      '.cm-lineNumbers .cm-gutterElement': { padding: '0 14px 0 10px', minWidth: '34px' },
      '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', color: s.gutterFg },
      // Sublime underlines the matching pair rather than boxing it
      '.cm-matchingBracket': { backgroundColor: 'transparent', color: `${s.bracket} !important`, borderBottom: `1px solid ${s.bracket}` },
      '.cm-nonmatchingBracket': { backgroundColor: 'transparent', borderBottom: `1px solid ${s.tokens.invalid}` },
      '.cm-searchMatch': { backgroundColor: 'transparent', outline: `1px solid ${s.findHighlight}`, borderRadius: '2px' },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: s.findHighlight, color: s.findHighlightFg },
      '.cm-searchMatch.cm-searchMatch-selected *': { color: `${s.findHighlightFg} !important` },
      '.cm-selectionMatch': { backgroundColor: s.selectionMatch },
      '.cm-foldPlaceholder': { backgroundColor: s.chromeActive, border: 'none', color: s.chromeMuted, padding: '0 6px' },
      '.cm-tooltip': { backgroundColor: s.chrome, border: `1px solid ${s.chromeBorder}`, color: s.chromeText, borderRadius: '6px' },
      '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: s.chromeActive, color: s.chromeText },
      '.cm-panels': { backgroundColor: s.chrome, color: s.chromeText },
      '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${s.chromeBorder}` },
      '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${s.chromeBorder}` },
      '.cm-panel input, .cm-panel button': { color: s.chromeText },
      '.cm-textfield': { backgroundColor: s.bg, border: `1px solid ${s.chromeBorder}`, borderRadius: '4px' },
      '.cm-button': { backgroundImage: 'none', backgroundColor: s.chromeActive, border: `1px solid ${s.chromeBorder}`, borderRadius: '4px' },
      '.cm-indent-guides': {
        backgroundImage: `linear-gradient(to right, ${s.guide} 1px, transparent 1px)`,
        backgroundSize: 'calc(var(--cm-indent-unit, 4) * 1ch) 100%',
      },
    },
    { dark: s.dark },
  );
}

const cache = new Map<SchemeId, Extension>();

/** The CodeMirror theme and syntax colours of a scheme (cached: one instance per scheme). */
export function schemeExtension(s: Scheme): Extension {
  let ext = cache.get(s.id);
  if (!ext) {
    ext = [editorTheme(s), syntaxHighlighting(highlightStyle(s))];
    cache.set(s.id, ext);
  }
  return ext;
}

const minimapHighlighters = new Map<SchemeId, Highlighter>();

/** A highlighter whose "class" is the token's colour, so the minimap can paint without the DOM. */
export function colorHighlighter(s: Scheme): Highlighter {
  let h = minimapHighlighters.get(s.id);
  if (!h) {
    h = tagHighlighter(ROLES.flatMap(([tag, role]) => (Array.isArray(tag) ? tag : [tag]).map((one: Tag) => ({ tag: one, class: s.tokens[role] }))));
    minimapHighlighters.set(s.id, h);
  }
  return h;
}

/** CSS custom properties for the chrome around the editor (toolbar, preview border). */
export function chromeVars(s: Scheme): Record<string, string> {
  return {
    '--ce-bg': s.bg,
    '--ce-fg': s.fg,
    '--ce-chrome': s.chrome,
    '--ce-border': s.chromeBorder,
    '--ce-text': s.chromeText,
    '--ce-muted': s.chromeMuted,
    '--ce-active': s.chromeActive,
    '--ce-accent': s.caret,
    '--ce-pill': s.tokens.support,
  };
}
