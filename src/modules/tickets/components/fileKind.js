// Decide how an attachment should be previewed, from its name/path extension.
const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic'];
const VIDEO = ['mp4', 'webm', 'mov', 'm4v'];
const AUDIO = ['mp3', 'wav', 'ogg', 'm4a', 'webm'];

export function fileExt(name = '') {
  const m = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

export function fileKind(name = '') {
  const ext = fileExt(name);
  if (IMAGE.includes(ext)) return 'image';
  if (VIDEO.includes(ext)) return 'video';
  if (ext === 'pdf') return 'pdf';
  if (AUDIO.includes(ext) && ext !== 'webm') return 'audio';
  return 'file';
}
