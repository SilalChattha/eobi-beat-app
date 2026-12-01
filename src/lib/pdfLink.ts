/** Link that opens one of the app's PDFs inside the app (see /view). */
export const pdfView = (src: string, name: string, back: string) =>
  `/view?${new URLSearchParams({ src, name, back }).toString()}`;
