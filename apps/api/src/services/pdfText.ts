/** Server-side digital PDF text extraction. Scanned/password-protected/corrupt PDFs are reported, not guessed. */

export type PdfTextResult =
  | { ok: true; text: string; pages: number }
  | { ok: false; reason: "password_protected" | "corrupt" | "scanned_pdf" };

const MAX_PAGES = 40;
const MAX_CHARS = 250_000;

export async function extractPdfText(buf: Buffer): Promise<PdfTextResult> {
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({
      data: new Uint8Array(buf),
      useWorkerFetch: false,
      useSystemFonts: false,
      verbosity: 0,
    });
    const pdf = await task.promise;
    try {
      const pages = Math.min(pdf.numPages, MAX_PAGES);
      let text = "";
      for (let i = 1; i <= pages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const line = (content.items as Array<{ str?: string }>)
          .map((item) => (typeof item.str === "string" ? item.str : ""))
          .join(" ");
        text += line + "\n";
        if (text.length >= MAX_CHARS) break;
      }
      const trimmed = text.trim();
      if (trimmed.length < 80) return { ok: false, reason: "scanned_pdf" };
      return { ok: true, text: trimmed.slice(0, MAX_CHARS), pages };
    } finally {
      await task.destroy();
    }
  } catch (error) {
    const name = (error as { name?: string } | null)?.name || "";
    const message = String((error as { message?: string } | null)?.message || "").toLowerCase();
    if (name === "PasswordException" || /password/.test(message)) return { ok: false, reason: "password_protected" };
    return { ok: false, reason: "corrupt" };
  }
}
