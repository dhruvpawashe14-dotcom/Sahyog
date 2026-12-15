// Normalizes a name to Proper Case regardless of how it was typed/stored —
// "hiren" -> "Hiren", "PRANAV SHAH" -> "Pranav Shah".
export function capitalizeWords(str) {
  if (!str) return str;
  return str.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}


// Storage-safe file name: keeps letters/digits/. _ - and replaces the rest.
// Raw names with brackets, '#', unicode etc. make Supabase Storage reject the upload.
export function safeFileName(name) {
  const cleaned = String(name || 'file').normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_');
  return cleaned.slice(-120) || 'file';
}
