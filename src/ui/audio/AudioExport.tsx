/** Export dialog for Audio Pro: which file, format, bit depth / bitrate, sample rate, dither, markers. */
import { useState } from 'react';
import { CONTAINERS, type ContainerFormat } from '../../core/media/media-formats';
import { AUDIO_EXPORT_FORMATS, type AudioExportOptions } from '../../core/audio/encode';
import type { WavDepth } from '../../core/audio/wav';
import { Field, Modal } from '../components';
import type { AudioFile } from './store';

export interface AudioExportChoice extends AudioExportOptions {
  fileId: string;
  fileName: string;
}

const LOSSY: ContainerFormat[] = ['mp3', 'm4a', 'aac', 'ogg', 'opus'];
const KBPS = [96, 128, 160, 192, 256, 320];
const RATES = [22050, 32000, 44100, 48000, 88200, 96000, 192000];

export function AudioExportModal({ files, initialFileId, initialContainer, onSubmit, onClose }: {
  files: AudioFile[];
  initialFileId: string | null;
  initialContainer?: ContainerFormat;
  onSubmit: (c: AudioExportChoice) => void;
  onClose: () => void;
}) {
  const [fileId, setFileId] = useState(initialFileId ?? files[0]?.id ?? '');
  const file = files.find((f) => f.id === fileId) ?? files[0];
  const [container, setContainer] = useState<ContainerFormat>(initialContainer && AUDIO_EXPORT_FORMATS.includes(initialContainer) ? initialContainer : 'wav');
  const [name, setName] = useState(() => (file?.name ?? 'audio').replace(/\.[A-Za-z0-9]+$/, ''));
  const [depth, setDepth] = useState<WavDepth>(24);
  const [dither, setDither] = useState(true);
  const [kbps, setKbps] = useState(container === 'opus' ? 160 : 320);
  const [rate, setRate] = useState<number | null>(null);
  const [markers, setMarkers] = useState(true);
  const lossy = LOSSY.includes(container);
  const info = CONTAINERS[container];
  const srcRate = file?.data.sampleRate ?? 48000;
  const fixedRate = container === 'ogg' || container === 'opus';

  const submit = () => {
    if (!file) return;
    const base = name.trim().replace(/\.[A-Za-z0-9]+$/, '') || 'audio';
    onSubmit({
      fileId: file.id,
      fileName: `${base}.${info.ext}`,
      container,
      depth,
      dither: container === 'wav' && depth !== 32 && dither,
      kbps,
      sampleRate: rate,
      markers: container === 'wav' && markers ? file.markers : undefined,
    });
  };

  return (
    <Modal
      title="Export audio"
      width={520}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn btn-text" onClick={onClose}>Cancel</button>
          <button type="submit" form="audio-export" className="btn btn-primary" disabled={!file}>Export</button>
        </>
      }
    >
      <form id="audio-export" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {files.length > 1 && (
          <Field label="File">
            <select className="input" value={fileId} onChange={(e) => {
              setFileId(e.target.value);
              const f = files.find((x) => x.id === e.target.value);
              if (f) setName(f.name.replace(/\.[A-Za-z0-9]+$/, ''));
            }}>
              {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </Field>
        )}
        <div className="grid-2">
          <Field label="File name">
            <div className="input-suffix">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
              <span>.{info.ext}</span>
            </div>
          </Field>
          <Field label="Format">
            <select className="input" value={container} onChange={(e) => {
              const c = e.target.value as ContainerFormat;
              setContainer(c);
              if (c === 'opus' && kbps > 256) setKbps(160);
            }}>
              <optgroup label="Lossless">
                <option value="wav">WAV (PCM, markers as cue points)</option>
                <option value="flac">FLAC (lossless, ~50–60 % of WAV)</option>
              </optgroup>
              <optgroup label="Compressed">
                {LOSSY.map((f) => <option key={f} value={f}>{CONTAINERS[f].label}</option>)}
              </optgroup>
            </select>
          </Field>
        </div>
        <div className="grid-2">
          {container === 'wav' ? (
            <Field label="Bit depth">
              <select className="input" value={depth} onChange={(e) => setDepth(Number(e.target.value) as WavDepth)}>
                <option value={16}>16-bit (CD)</option>
                <option value={24}>24-bit (studio master)</option>
                <option value={32}>32-bit float (no clipping, for further editing)</option>
              </select>
            </Field>
          ) : lossy ? (
            <Field label="Bitrate">
              <select className="input" value={kbps} onChange={(e) => setKbps(Number(e.target.value))}>
                {KBPS.filter((k) => container !== 'opus' || k <= 256).map((k) => <option key={k} value={k}>{k} kbit/s{k === 320 ? ' (highest)' : k === 128 ? ' (voice / preview)' : ''}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Bit depth">
              <input className="input" value="16 / 24-bit (encoder's choice)" readOnly />
            </Field>
          )}
          <Field label="Sample rate" hint={fixedRate ? `${info.label} is always 48 kHz.` : undefined}>
            <select className="input" value={rate ?? ''} disabled={fixedRate} onChange={(e) => setRate(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Keep ({srcRate / 1000} kHz)</option>
              {RATES.filter((r) => r !== srcRate).map((r) => <option key={r} value={r}>{r / 1000} kHz</option>)}
            </select>
          </Field>
        </div>
        {container === 'wav' && (
          <div className="grid-2">
            <label className="check">
              <input type="checkbox" checked={dither && depth !== 32} disabled={depth === 32} onChange={(e) => setDither(e.target.checked)} />
              <span>Dither (TPDF): hides quantization distortion in fades and quiet passages</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={markers} onChange={(e) => setMarkers(e.target.checked)} />
              <span>Include {file?.markers.length ?? 0} markers</span>
            </label>
          </div>
        )}
        <p className="dialog-hint">
          {container === 'wav'
            ? 'Masters: 24-bit WAV. CD and most DJ software: 16-bit / 44.1 kHz. Edits are kept in 32-bit float until this export, so nothing is lost before it.'
            : lossy
              ? 'Compressed formats drop detail you may hear on later re-encoding: keep a WAV or FLAC master and export compressed copies from it. Markers are not stored in compressed formats.'
              : 'FLAC is bit-exact and smaller than WAV. Markers are not stored.'}
          {(file?.data.channels.length ?? 0) > 2 && container !== 'wav' ? ' Only the first two channels are written.' : ''}
        </p>
      </form>
    </Modal>
  );
}
