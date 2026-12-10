/**
 * Audio Pro: a workstation for sound — a sample-accurate waveform editor (Edit), a multitrack
 * arranger and mixer (Multitrack) and a two-deck DJ mixer (DJ). All three work on one session of
 * files (the Files list), so audio flows between them: edit a track, arrange it with others,
 * bounce the arrangement, mix it live against another record, record that mix, edit the
 * recording.
 *
 * Desktop (and dev server) only, like the other pro editors: it holds whole files as 32-bit
 * float PCM in memory, which is fine for a desktop with gigabytes but not for a phone browser.
 */
import { forwardRef, lazy, Suspense, useEffect, useImperativeHandle, useMemo, useRef, useState, type DragEvent as RDragEvent } from 'react';
import { AudioLines, Disc3, FilePlus2, Layers, Music2, Pencil, Trash2, Waves } from 'lucide-react';
import { cx } from '../components';
import { mediabunny } from '../../core/media/video-engine';
import { decodeAudio, bufferToData } from '../../core/studio/audio';
import { frames, type AudioData } from '../../core/audio/edit';
import { readWavMarkers } from '../../core/audio/wav';
import { AudioOut, AudioStore, formatClock, useStore, type AudioFile } from './store';
import { WaveEditor } from './WaveEditor';
import './audio.css';

const MultitrackView = lazy(() => import('./MultitrackView').then((m) => ({ default: m.MultitrackView })));
const DjView = lazy(() => import('./DjView').then((m) => ({ default: m.DjView })));

export type AudioView = 'edit' | 'multitrack' | 'dj';

export interface AudioWorkstationHandle {
  stop(): void;
  store: AudioStore;
  /** the file Save writes back to the opened file */
  primary(): AudioFile | null;
}

/**
 * Decodes at the file's own sample rate. (decodeAudioData resamples to its context's rate, which
 * an editor must not do behind the user's back; Mediabunny hands back the stored rate.)
 */
export async function decodeNative(blob: Blob): Promise<AudioData> {
  try {
    const mb = await mediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (track && (await track.canDecode())) {
        const sink = new mb.AudioBufferSink(track);
        const parts: AudioBuffer[] = [];
        for await (const w of sink.buffers()) parts.push(w.buffer);
        if (parts.length) {
          const ch = parts[0].numberOfChannels;
          const len = parts.reduce((a, b) => a + b.length, 0);
          const channels = Array.from({ length: ch }, () => new Float32Array(len));
          let off = 0;
          for (const p of parts) {
            for (let c = 0; c < ch; c++) channels[c].set(p.getChannelData(Math.min(c, p.numberOfChannels - 1)), off);
            off += p.length;
          }
          return { sampleRate: parts[0].sampleRate, channels };
        }
      }
    } finally {
      input.dispose();
    }
  } catch {
    /* fall back to the browser's decoder */
  }
  const buf = await decodeAudio(blob);
  if (!buf) throw new Error('This file has no sound that can be decoded.');
  return bufferToData(buf);
}

export const AudioWorkstation = forwardRef<AudioWorkstationHandle, {
  origin: { name: string; blob: Blob } | null;
  active: boolean;
  onChange: () => void;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
}>(function AudioWorkstation({ origin, active, onChange, onError, onInfo }, ref) {
  const store = useMemo(() => new AudioStore(), []);
  const out = useMemo(() => new AudioOut(), []);
  useStore(store);
  const [view, setView] = useState<AudioView>('edit');
  const [loading, setLoading] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  // a view stays mounted once opened, so an arrangement or a playing deck survives a switch
  const [visited, setVisited] = useState<Set<AudioView>>(() => new Set(['edit']));
  const show = (v: AudioView) => {
    setView(v);
    setVisited((s) => (s.has(v) ? s : new Set([...s, v])));
  };
  const stopFns = useRef(new Set<() => void>());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  store.onEdit = () => onChangeRef.current();

  useImperativeHandle(ref, () => ({
    stop: () => stopFns.current.forEach((f) => f()),
    store,
    primary: () => store.files.find((f) => f.primary) ?? null,
  }), [store]);

  const addBlob = async (name: string, blob: Blob, primary = false) => {
    setLoading(`Decoding ${name}…`);
    try {
      const data = await decodeNative(blob);
      let markers: { frame: number; label: string }[] = [];
      if (/\.wave?$/i.test(name)) {
        try {
          markers = readWavMarkers(new Uint8Array(await blob.arrayBuffer()));
        } catch {
          /* no cue chunk */
        }
      }
      // a soundtrack taken from a video is saved as audio, never back over the video
      const fromVideo = blob.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|avi|ts|mts|ogv)$/i.test(name);
      const finalName = fromVideo ? `${name.replace(/\.[^.]+$/, '')}.wav` : name;
      store.add(finalName, data, { markers, primary: primary && !fromVideo, activate: true, dirty: fromVideo });
      if (fromVideo && primary) onChangeRef.current();
    } catch (err) {
      onError(`${name}: ${err instanceof Error ? err.message : 'could not be decoded.'}`);
    } finally {
      setLoading(null);
    }
  };

  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current || !origin) return;
    loaded.current = true;
    void addBlob(origin.name, origin.blob, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => out.close(), [out]);
  useEffect(() => {
    if (!active) stopFns.current.forEach((f) => f());
  }, [active]);

  const fileInput = useRef<HTMLInputElement>(null);
  const addFiles = async (list: FileList | File[]) => {
    for (const f of Array.from(list)) await addBlob(f.name, f);
  };

  // OS files dropped on the workstation join the session instead of opening as tabs
  const onDragOver = (e: RDragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDropping(true);
  };
  const onDrop = (e: RDragEvent) => {
    setDropping(false);
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    if ((e.target as HTMLElement).closest('[data-file-drop]')) return; // a view takes it itself
    void addFiles(e.dataTransfer.files);
  };

  const removeFile = (f: AudioFile) => {
    if (f.primary) {
      onError('The file this tab opened stays in the session (it is what Save writes). Close the tab to close it.');
      return;
    }
    if (f.dirty && !window.confirm(`Remove ${f.name} from the session? Its edits have not been exported.`)) return;
    store.remove(f.id);
  };

  const registerStop = useMemo(() => (fn: () => void) => {
    stopFns.current.add(fn);
    return () => void stopFns.current.delete(fn);
  }, []);

  const activeFile = store.active;

  return (
    <div className={cx('ap-root', dropping && 'is-dropping')} data-own-drop onDragOver={onDragOver} onDragLeave={() => setDropping(false)} onDrop={onDrop}>
      <header className="ap-head">
        <div className="ap-brand">
          <AudioLines size={18} /> Audio Pro
        </div>
        <div className="ap-views" role="tablist" aria-label="Audio Pro view">
          <button type="button" role="tab" aria-selected={view === 'edit'} className={cx(view === 'edit' && 'is-active')} onClick={() => show('edit')} title="Waveform editor: cut, effects, restoration, analysis, markers">
            <Waves size={15} /> Edit
          </button>
          <button type="button" role="tab" aria-selected={view === 'multitrack'} className={cx(view === 'multitrack' && 'is-active')} onClick={() => show('multitrack')} title="Arrange files on tracks, mix with faders, pan, EQ, sends; bounce to a new file">
            <Layers size={15} /> Multitrack
          </button>
          <button type="button" role="tab" aria-selected={view === 'dj'} className={cx(view === 'dj' && 'is-active')} onClick={() => show('dj')} title="Two decks, sync, key lock, hot cues, loops, EQ, filter, crossfader, FX, record the mix">
            <Disc3 size={15} /> DJ
          </button>
        </div>
        <span className="ap-spacer" />
        {loading && (
          <span className="ap-loading" role="status">
            <span className="spinner" /> {loading}
          </span>
        )}
      </header>

      <div className="ap-main">
        <aside className="ap-files" aria-label="Session files">
          <div className="ap-files-head">
            <span>Files</span>
            <button type="button" className="ap-btn ap-text" onClick={() => fileInput.current?.click()} title="Add audio files (or the sound of video files) to the session. You can also drop files here.">
              <FilePlus2 size={14} /> Add
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="audio/*,video/*,.flac,.opus,.ogg,.m4a,.wav,.aif,.aiff"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) void addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          <ul>
            {store.files.map((f) => (
              <li
                key={f.id}
                className={cx(f.id === activeFile?.id && 'is-active')}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-audio-pro-file', f.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => store.setActive(f.id)}
                title={view === 'edit' ? 'Edit this file' : 'Drag onto a track or deck'}
              >
                <Music2 size={14} className="ap-file-icon" />
                <div className="ap-file-main">
                  {renaming === f.id ? (
                    <input
                      className="ap-rename"
                      defaultValue={f.name}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        store.rename(f, e.target.value);
                        setRenaming(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <span className="ap-file-name">
                      {f.dirty && <span className="ap-dirty" title="Edited since it was opened or exported" />}
                      {f.name}
                    </span>
                  )}
                  <span className="ap-file-meta">
                    {formatClock(frames(f.data) / f.data.sampleRate, 0)} · {f.data.sampleRate / 1000} kHz
                    {f.tempo && <b> · {f.tempo.bpm.toFixed(1)}</b>}
                    {f.key && <b className="ap-camelot"> · {f.key.camelot}</b>}
                  </span>
                </div>
                <div className="ap-file-actions">
                  <button type="button" className="ap-icon" aria-label={`Rename ${f.name}`} onClick={(e) => {
                    e.stopPropagation();
                    setRenaming(f.id);
                  }}>
                    <Pencil size={12} />
                  </button>
                  {!f.primary && (
                    <button type="button" className="ap-icon" aria-label={`Remove ${f.name}`} onClick={(e) => {
                      e.stopPropagation();
                      removeFile(f);
                    }}>
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {!store.files.length && !loading && <p className="ap-hint">Drop audio or video files here, or press Add.</p>}
          <p className="ap-hint ap-files-foot">Session files live in memory until exported (Save as). Recordings and bounces appear here.</p>
        </aside>

        <section className="ap-view">
          <div className="ap-view-pane" hidden={view !== 'edit'}>
            <WaveEditor store={store} out={out} onError={onError} active={active && view === 'edit'} />
          </div>
          {visited.has('multitrack') && (
            <div className="ap-view-pane" hidden={view !== 'multitrack'}>
              <Suspense fallback={<div className="ap-empty"><span className="spinner" /> Loading the multitrack…</div>}>
                <MultitrackView store={store} out={out} onError={onError} onInfo={onInfo} active={active && view === 'multitrack'} registerStop={registerStop} />
              </Suspense>
            </div>
          )}
          {visited.has('dj') && (
            <div className="ap-view-pane" hidden={view !== 'dj'}>
              <Suspense fallback={<div className="ap-empty"><span className="spinner" /> Loading the decks…</div>}>
                <DjView store={store} out={out} onError={onError} onInfo={onInfo} active={active && view === 'dj'} registerStop={registerStop} />
              </Suspense>
            </div>
          )}
        </section>
      </div>
    </div>
  );
});
