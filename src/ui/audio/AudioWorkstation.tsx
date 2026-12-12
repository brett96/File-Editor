/**
 * Audio Pro: a workstation for sound — a sample-accurate waveform editor (Edit), a multitrack
 * arranger and mixer (Multitrack), a two-deck DJ mixer with a beat player and sample pads (DJ),
 * and a library of beats and sounds made in any tempo and key (Sounds). All of them work on one
 * session of files (the Files list), so audio flows between them: make a beat, edit a track,
 * arrange them, bounce the arrangement, mix it live against another record, record that mix,
 * edit the recording.
 *
 * Desktop (and dev server) only, like the other pro editors: it holds whole files as 32-bit
 * float PCM in memory, which is fine for a desktop with gigabytes but not for a phone browser.
 */
import { forwardRef, lazy, Suspense, useEffect, useImperativeHandle, useMemo, useRef, useState, type DragEvent as RDragEvent } from 'react';
import { AudioLines, CircleHelp, Disc3, Drum, FilePlus2, Layers, Music2, Pencil, Trash2, Waves } from 'lucide-react';
import { cx } from '../components';
import { openGuide } from '../help/open';
import { mediabunny } from '../../core/media/video-engine';
import { decodeAudio, bufferToData } from '../../core/studio/audio';
import { frames, type AudioData } from '../../core/audio/edit';
import { readWavMarkers } from '../../core/audio/wav';
import { AudioOut, AudioStore, formatClock, useStore, type AudioFile } from './store';
import { WaveEditor } from './WaveEditor';
import './audio.css';

const MultitrackView = lazy(() => import('./MultitrackView').then((m) => ({ default: m.MultitrackView })));
const DjView = lazy(() => import('./DjView').then((m) => ({ default: m.DjView })));
const SoundsView = lazy(() => import('./SoundsView').then((m) => ({ default: m.SoundsView })));

export type AudioView = 'edit' | 'multitrack' | 'dj' | 'sounds';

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

/** the help guide's section for each view */
const GUIDE: Record<AudioView, string> = { edit: 'audio-pro-edit', multitrack: 'audio-pro-multitrack', dj: 'audio-pro-dj', sounds: 'audio-pro-sounds' };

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

  const addBlob = async (name: string, blob: Blob, primary = false): Promise<AudioFile | null> => {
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
      const added = store.add(finalName, data, { markers, primary: primary && !fromVideo, activate: true, dirty: fromVideo, source: fromVideo ? undefined : blob });
      if (fromVideo && primary) onChangeRef.current();
      return added;
    } catch (err) {
      onError(`${name}: ${err instanceof Error ? err.message : 'could not be decoded.'}`);
      return null;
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

  /** a file dropped from the desktop onto a view (a Multitrack track, a DJ deck): it joins Files, and the view places it */
  const addDropped = (f: File) => addBlob(f.name, f);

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

  /** Removes a file from the session; asks first when that loses work or takes it off a deck or the multitrack. */
  const removeFile = (f: AudioFile) => {
    if (f.primary) {
      onError('The file this tab opened stays in the session (it is what Save writes). Close the tab to close it.');
      return;
    }
    const notes = store.usage(f.id);
    if (f.dirty && !f.generated) notes.push('Its edits have not been exported (Save as).');
    if (notes.length && !window.confirm(`Remove ${f.name} from the session?\n\n${notes.map((n) => `• ${n}`).join('\n')}`)) return;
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
          <button type="button" role="tab" aria-selected={view === 'edit'} className={cx(view === 'edit' && 'is-active')} onClick={() => show('edit')} title="Edit: work on one file at a time. Select part of the waveform to cut, copy, fade or add effects to it; clean up noise and clicks; check loudness, tempo and key; add markers.">
            <Waves size={15} /> Edit
          </button>
          <button type="button" role="tab" aria-selected={view === 'multitrack'} className={cx(view === 'multitrack' && 'is-active')} onClick={() => show('multitrack')} title="Multitrack: put several files on tracks side by side and in time, arrange them, set each track's level, EQ and effects in the mixer, then bounce the mix to one new file.">
            <Layers size={15} /> Multitrack
          </button>
          <button type="button" role="tab" aria-selected={view === 'dj'} className={cx(view === 'dj' && 'is-active')} onClick={() => show('dj')} title="DJ: up to four decks to play and blend tracks live. Sync their tempo (even on live-band recordings), take out vocals, drums or bass with stems, play hot cues, rolls and slices on the pads, mix with channel faders and the crossfader, fire sample pads, keep your tracks in a library and record your mix. Works with the keyboard, MIDI controllers and touch screens.">
            <Disc3 size={15} /> DJ
          </button>
          <button type="button" role="tab" aria-selected={view === 'sounds'} className={cx(view === 'sounds' && 'is-active')} onClick={() => show('sounds')} title="Sounds: ready-made beats (house, hip-hop, trap, dubstep, drum & bass …), wubs and basslines, DJ effects, computer sounds and backgrounds. Set the tempo and key, then add them to your session.">
            <Drum size={15} /> Sounds
          </button>
        </div>
        <span className="ap-spacer" />
        <button
          type="button"
          className="ap-btn ap-text ap-help-btn"
          onClick={() => openGuide(GUIDE[view])}
          title="Help: opens a step-by-step guide to this view, what each control does and how to use it. Hover over any control to see what it does."
        >
          <CircleHelp size={14} /> Guide
        </button>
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
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Delete' || e.key === 'Backspace') {
                    e.preventDefault();
                    removeFile(f);
                  } else if (e.key === 'F2') {
                    e.preventDefault();
                    setRenaming(f.id);
                  } else if (e.key === 'Enter') store.setActive(f.id);
                }}
                title={`${view === 'edit' ? 'Click to edit this file. Drag it onto a Multitrack track or a DJ deck to use it there.' : 'Drag it onto a Multitrack track or a DJ deck to use it there. Clicking it picks the file the Edit view shows.'}\nF2 renames it; Delete removes it from the session (not from your disk). The numbers: length · sample rate · tempo (BPM) · key, once they are measured.`}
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
                      {f.dirty && <span className="ap-dirty" title="Changed since it was opened or last saved: use Save as / Convert to keep the changes" />}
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
                  <button type="button" className="ap-icon" aria-label={`Rename ${f.name}`} title="Rename (F2)" onClick={(e) => {
                    e.stopPropagation();
                    setRenaming(f.id);
                  }}>
                    <Pencil size={12} />
                  </button>
                  {!f.primary && (
                    <button type="button" className="ap-icon ap-file-remove" aria-label={`Remove ${f.name}`} title="Remove from the session (Delete). The file on your disk is not touched." onClick={(e) => {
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
          <p className="ap-hint ap-files-foot">Session files live in memory until exported (Save as). Recordings, bounces and sounds made in Sounds appear here; the bin (or Delete) removes one.</p>
        </aside>

        <section className="ap-view">
          <div className="ap-view-pane" hidden={view !== 'edit'}>
            <WaveEditor store={store} out={out} onError={onError} active={active && view === 'edit'} />
          </div>
          {visited.has('multitrack') && (
            <div className="ap-view-pane" hidden={view !== 'multitrack'}>
              <Suspense fallback={<div className="ap-empty"><span className="spinner" /> Loading the multitrack…</div>}>
                <MultitrackView store={store} out={out} onError={onError} onInfo={onInfo} active={active && view === 'multitrack'} registerStop={registerStop} addFile={addDropped} />
              </Suspense>
            </div>
          )}
          {visited.has('dj') && (
            <div className="ap-view-pane" hidden={view !== 'dj'}>
              <Suspense fallback={<div className="ap-empty"><span className="spinner" /> Loading the decks…</div>}>
                <DjView store={store} out={out} onError={onError} onInfo={onInfo} active={active && view === 'dj'} registerStop={registerStop} showView={show} addFile={addDropped} />
              </Suspense>
            </div>
          )}
          {visited.has('sounds') && (
            <div className="ap-view-pane" hidden={view !== 'sounds'}>
              <Suspense fallback={<div className="ap-empty"><span className="spinner" /> Loading the sound library…</div>}>
                <SoundsView store={store} out={out} onError={onError} onInfo={onInfo} active={active && view === 'sounds'} registerStop={registerStop} showView={show} />
              </Suspense>
            </div>
          )}
        </section>
      </div>
    </div>
  );
});
