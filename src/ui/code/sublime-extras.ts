/**
 * The parts of Sublime Text's editor that CodeMirror doesn't ship: the minimap (a scaled-down
 * picture of the file at the right edge that you can click or drag to scroll) and indent guides.
 *
 * Both are cheap on large files: the minimap paints only the lines it shows (≈ 2 px each, so a
 * few hundred lines) once per animation frame at most, and the guides decorate only the lines
 * CodeMirror has rendered.
 */
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { colorHighlighter, type Scheme } from './color-schemes';

const LINE_PX = 2;
const CHAR_PX = 1;
const MAX_COLS = 140;
export const MINIMAP_WIDTH = 104;

/** The minimap for one scheme (recreate it through a Compartment when the scheme changes). */
export function minimap(scheme: Scheme): Extension {
  const highlighter = colorHighlighter(scheme);
  const plugin = ViewPlugin.fromClass(
    class {
      canvas: HTMLCanvasElement;
      frame = 0;
      dragging = false;
      /** first document line (0-based) painted at the top of the minimap */
      top = 0;
      constructor(readonly view: EditorView) {
        const c = document.createElement('canvas');
        c.className = 'cm-minimap';
        c.setAttribute('aria-hidden', 'true');
        c.style.background = scheme.bg;
        view.dom.appendChild(c);
        this.canvas = c;
        view.scrollDOM.addEventListener('scroll', this.schedule, { passive: true });
        c.addEventListener('pointerdown', this.onDown);
        c.addEventListener('pointermove', this.onMove);
        c.addEventListener('pointerup', this.onUp);
        c.addEventListener('pointercancel', this.onUp);
        c.addEventListener('wheel', this.onWheel, { passive: false });
        this.schedule();
      }

      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet || syntaxTree(u.state) !== syntaxTree(u.startState)) this.schedule();
      }

      schedule = () => {
        if (!this.frame) this.frame = requestAnimationFrame(this.draw);
      };

      /** lines the minimap can show at once */
      capacity(): number {
        return Math.max(1, Math.floor(this.canvas.clientHeight / LINE_PX));
      }

      draw = () => {
        this.frame = 0;
        const { view, canvas } = this;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (!w || !h) return;
        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const g = canvas.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const { state } = view;
        const doc = state.doc;
        const total = doc.lines;
        const cap = this.capacity();
        const scroller = view.scrollDOM;
        const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
        const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
        this.top = total > cap ? Math.round((total - cap) * ratio) : 0;
        const first = this.top + 1;
        const last = Math.min(total, this.top + cap);
        if (first > last) return;
        const from = doc.line(first).from;
        const to = doc.line(last).to;

        // token colours for the painted range (unparsed text keeps the plain foreground)
        const colors: { from: number; to: number; color: string }[] = [];
        highlightTree(syntaxTree(state), highlighter, (a, b, cls) => colors.push({ from: a, to: b, color: cls.split(' ')[0] }), from, to);
        let ci = 0;
        const tab = state.tabSize;
        g.globalAlpha = 0.72;
        for (let n = first; n <= last; n++) {
          const line = doc.line(n);
          const text = line.text;
          const y = (n - first) * LINE_PX;
          let col = 0;
          let runStart = -1;
          let runColor = scheme.fg;
          const flush = (end: number) => {
            if (runStart < 0) return;
            g.fillStyle = runColor;
            g.fillRect(runStart * CHAR_PX, y, Math.max(1, (end - runStart) * CHAR_PX), LINE_PX - 0.5);
            runStart = -1;
          };
          for (let i = 0; i < text.length && col < MAX_COLS; i++) {
            const ch = text.charCodeAt(i);
            if (ch === 9 || ch === 32) {
              flush(col);
              col = ch === 9 ? col + tab - (col % tab) : col + 1;
              continue;
            }
            const pos = line.from + i;
            while (ci < colors.length && colors[ci].to <= pos) ci++;
            const color = ci < colors.length && colors[ci].from <= pos ? colors[ci].color : scheme.fg;
            if (runStart >= 0 && color !== runColor) flush(col);
            if (runStart < 0) {
              runStart = col;
              runColor = color;
            }
            col++;
          }
          flush(col);
        }
        g.globalAlpha = 1;

        // the part of the file on screen
        const lineH = view.defaultLineHeight || 20;
        const visTop = view.lineBlockAtHeight(scroller.scrollTop).from;
        const firstVisible = doc.lineAt(Math.min(visTop, doc.length)).number;
        const visibleLines = Math.max(1, Math.round(scroller.clientHeight / lineH));
        const vy = (firstVisible - first) * LINE_PX;
        g.fillStyle = scheme.minimapView;
        g.fillRect(0, vy, w, visibleLines * LINE_PX);
      };

      /** scrolls so the line under the pointer is centred on screen */
      scrollToY(clientY: number) {
        const rect = this.canvas.getBoundingClientRect();
        const doc = this.view.state.doc;
        const line = Math.min(doc.lines, Math.max(1, this.top + Math.floor((clientY - rect.top) / LINE_PX) + 1));
        const block = this.view.lineBlockAt(doc.line(line).from);
        const sc = this.view.scrollDOM;
        sc.scrollTop = Math.max(0, block.top - sc.clientHeight / 2);
      }

      onDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.dragging = true;
        this.canvas.setPointerCapture(e.pointerId);
        this.scrollToY(e.clientY);
      };

      onMove = (e: PointerEvent) => {
        if (this.dragging) this.scrollToY(e.clientY);
      };

      onUp = (e: PointerEvent) => {
        this.dragging = false;
        if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      };

      onWheel = (e: WheelEvent) => {
        e.preventDefault();
        this.view.scrollDOM.scrollTop += e.deltaY;
      };

      destroy() {
        cancelAnimationFrame(this.frame);
        this.view.scrollDOM.removeEventListener('scroll', this.schedule);
        this.canvas.remove();
      }
    },
  );
  return [
    plugin,
    EditorView.theme({
      '.cm-scroller': { marginRight: `${MINIMAP_WIDTH}px` },
      '.cm-minimap': {
        position: 'absolute',
        top: '0',
        right: '0',
        bottom: '0',
        width: `${MINIMAP_WIDTH}px`,
        height: '100%',
        cursor: 'pointer',
        borderLeft: `1px solid ${scheme.dark ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.06)'}`,
        zIndex: '3',
      },
    }),
  ];
}

/** The file's indentation step in columns: the most common difference between nested lines (2, 4 or a tab). */
export function detectIndentUnit(text: string, tabSize: number): number {
  const counts = new Map<number, number>();
  let prev = 0;
  let seen = 0;
  let i = 0;
  while (i < text.length && seen < 400) {
    let col = 0;
    let j = i;
    for (; j < text.length; j++) {
      const ch = text.charCodeAt(j);
      if (ch === 32) col++;
      else if (ch === 9) col += tabSize - (col % tabSize);
      else break;
    }
    const nl = text.indexOf('\n', j);
    const end = nl < 0 ? text.length : nl;
    if (end > j) {
      const d = col - prev;
      if (d > 0 && d <= 8) counts.set(d, (counts.get(d) ?? 0) + 1);
      prev = col;
      seen++;
    }
    i = end + 1;
  }
  let best = tabSize;
  let bestN = 0;
  for (const [d, n] of counts) if (n > bestN || (n === bestN && d < best)) [best, bestN] = [d, n];
  return best;
}

const guideMark = Decoration.mark({ class: 'cm-indent-guides' });

function guideDecorations(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      let k = 0;
      const text = line.text;
      while (k < text.length && (text.charCodeAt(k) === 32 || text.charCodeAt(k) === 9)) k++;
      // only lines with content: a whitespace-only line would draw guides past the block
      if (k > 0 && k < text.length) b.add(line.from, line.from + k, guideMark);
      pos = line.to + 1;
    }
  }
  return b.finish();
}

/** Vertical guides at each indentation level (unit in columns). */
export function indentGuides(unit: number): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = guideDecorations(view);
        }
        update(u: ViewUpdate) {
          if (u.docChanged || u.viewportChanged) this.decorations = guideDecorations(u.view);
        }
      },
      { decorations: (v) => v.decorations },
    ),
    EditorView.contentAttributes.of({ style: `--cm-indent-unit: ${unit}` }),
  ];
}
