import { useEffect, useState } from 'react';
import { fileKind } from './fileKind';

// Inline preview for a ticket attachment. Images show as thumbnails that open
// full-size in a lightbox; video plays inline; PDFs/other files stay a link.
export default function AttachmentPreview({ name, url }) {
  const [open, setOpen] = useState(false);
  const kind = fileKind(name || url);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!url) return <span className="dim"><i className="ti ti-paperclip" /> {name} (unavailable)</span>;

  if (kind === 'image') {
    return (
      <>
        <img className="att-thumb" src={url} alt={name} loading="lazy" onClick={() => setOpen(true)} />
        <div className="att-name">{name}</div>
        {open && (
          <div className="att-lightbox" onClick={() => setOpen(false)}>
            <img src={url} alt={name} onClick={(e) => e.stopPropagation()} />
            <div className="att-lightbox-bar" onClick={(e) => e.stopPropagation()}>
              <a href={url} target="_blank" rel="noreferrer" download={name}><i className="ti ti-download" /> Download</a>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close preview"><i className="ti ti-x" /></button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (kind === 'video') {
    return (<><video className="att-video" src={url} controls preload="metadata" /><div className="att-name">{name}</div></>);
  }

  if (kind === 'pdf') {
    return (
      <div>
        <iframe className="att-pdf" src={url} title={name} />
        <a href={url} target="_blank" rel="noreferrer" className="att-link"><i className="ti ti-file-type-pdf" /> {name} — open</a>
      </div>
    );
  }

  return (
    <a href={url} target="_blank" rel="noreferrer" className="att-link">
      <i className="ti ti-paperclip" /> {name}
    </a>
  );
}
