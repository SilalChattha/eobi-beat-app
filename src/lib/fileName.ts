/**
 * A file name phones accept when sharing. Android refuses ("Permission denied") odd names such as
 * "Pvt. Ltd..pdf", so only letters, digits, spaces, - _ ( ) are kept, and it ends in exactly one ".pdf".
 */
export function safePdfName(base: string, max = 100) {
  const clean = base.replace(/\.pdf$/i, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "") // é → e
    .replace(/[./]/g, "").replace(/&/g, " and ")                                                      // "Pvt. Ltd." → "Pvt Ltd", "M/S" → "MS"
    .replace(/[^A-Za-z0-9 \-_()]+/g, " ").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return `${clean || "EOBI notice"}.pdf`;
}
