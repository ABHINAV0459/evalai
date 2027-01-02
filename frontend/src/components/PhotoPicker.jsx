import { useRef, useState } from 'react';
import { shrinkPhoto } from '../lib/photo';
import { Button } from './ui';

/* A photo that opens in full size when you click it. */
export function ZoomPhoto({ src, alt, className = '' }) {
  const dialog = useRef(null);
  return (
    <>
      <button type="button" onClick={() => dialog.current.showModal()} aria-label={`${alt}. Show larger`} className="block w-full cursor-zoom-in rounded-md border border-line bg-paper">
        <img src={src} alt={alt} className={`mx-auto object-contain ${className}`} />
      </button>
      <dialog ref={dialog} onClick={() => dialog.current.close()} className="m-auto max-h-[95dvh] max-w-[95vw] overflow-auto rounded-lg bg-white p-2 backdrop:bg-ink/70">
        <img src={src} alt={alt} className="max-w-none sm:max-w-full" />
        <p className="py-2 text-center text-sm text-muted">Click anywhere to close</p>
      </dialog>
    </>
  );
}

/* Choose, check, retake or remove one photo. Works with a phone camera, files, drag and drop, and paste. */
export function PhotoPicker({ photo, onChange, label, hint, alt, limit }) {
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState('');

  const takePhoto = async (file) => {
    if (!file) return;
    setBusy(true);
    setProblem('');
    try {
      const smaller = await shrinkPhoto(file, limit);
      if (!smaller) throw new Error('This photo is too big to send, even after making it smaller. Please take it again, closer to the paper.');
      onChange(smaller);
    } catch (err) {
      setProblem(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onPaste={(e) => takePhoto([...e.clipboardData.files][0])}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); takePhoto(e.dataTransfer.files[0]); }}
    >
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        aria-label={label}
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => { takePhoto(e.target.files[0]); e.target.value = ''; }}
      />
      {photo ? (
        <>
          <ZoomPhoto src={photo} alt={alt} className="max-h-96" />
          <div className="mt-2 flex flex-wrap gap-x-5">
            <Button look="link" onClick={() => fileInput.current.click()}>Retake or change photo</Button>
            <Button look="link" onClick={() => onChange(null)}>Remove photo</Button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => fileInput.current.click()}
          className={`w-full rounded-md border border-dashed px-4 py-5 text-center transition-colors hover:border-brand hover:bg-brand-soft ${dragging ? 'border-brand bg-brand-soft' : 'border-line-strong'}`}
        >
          <span className="block font-semibold text-brand">{busy ? 'Preparing the photo…' : label}</span>
          {hint && <span className="mt-0.5 block text-sm text-muted">{hint}</span>}
        </button>
      )}
      {problem && <p role="alert" className="mt-2 text-red-ink">{problem}</p>}
    </div>
  );
}
