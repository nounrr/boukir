// One transparent logo for browser printing and server-generated PDFs.
export const BOUKIR_DOCUMENT_LOGO_URL = new URL('./assets/boukir-diamond-print.png', import.meta.url).href;

export function documentLogoHtml() {
  return `<img src="${BOUKIR_DOCUMENT_LOGO_URL}" alt="Boukir Diamond Construction" width="96" height="80" style="display:block;width:96px;height:80px;object-fit:contain;margin:0 auto 12px;" />`;
}

export async function printWhenImagesReady(popup) {
  await Promise.all(Array.from(popup.document.images).map(image => new Promise(resolve => {
    if (image.complete) return resolve();
    const finish = () => {
      clearTimeout(timer);
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, 5000);
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
    if (image.complete) finish();
  })));
  if (!popup.closed) { popup.focus(); popup.print(); }
}
