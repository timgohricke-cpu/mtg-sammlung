// Datei teilen (Android: z. B. WhatsApp) oder – falls nicht möglich – herunterladen.
export async function shareOrDownload(text, filename, mime = 'application/json', nav = globalThis.navigator) {
  const safeName = String(filename).replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, 80) || 'datei.txt';
  try {
    const file = new File([text], safeName, { type: mime });
    if (nav && nav.canShare && nav.canShare({ files: [file] })) {
      await nav.share({ files: [file], title: safeName });
      return 'shared';
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return 'cancelled';
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'downloaded';
}
