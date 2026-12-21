import PDFDocument from "pdfkit";

export type ReportInput = {
  business: { name: string; contact: string; color: string; logo?: Buffer };
  job: { id: string; customerName: string; status: string; createdAt: Date; approvedAt: Date | null; approvedByName: string | null; handedOverAt: Date | null; revokedAt: Date | null; revokedBy: string | null };
  items: { name: string; version: string; scope: string }[];
  results: { sourceId: string; name?: string; state: string; detectedVersion: string | null; evidence: string }[] | null;
};

const fmt = (d: Date | null) => (d ? d.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—");
const safeColor = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#2563eb");

/** Branded job report: what the customer approved, what happened on the PC, and when access ended. */
export function renderJobReport(r: ReportInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Setup report – ${r.job.customerName}`, Author: r.business.name, Creator: "ddotshub" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
    const color = safeColor(r.business.color);
    doc.rect(0, 0, doc.page.width, 70).fill(color);
    let textX = 50;
    if (r.business.logo) {
      // The logo sits on a white tile so it reads on any brand colour. A logo pdfkit can't decode is skipped, never fatal.
      try { doc.rect(44, 9, 132, 52).fill("#ffffff"); doc.image(r.business.logo, 50, 15, { fit: [120, 40], align: "center", valign: "center" }); textX = 190; }
      catch { doc.rect(0, 0, doc.page.width, 70).fill(color); textX = 50; }
    }
    doc.fillColor("#ffffff").fontSize(20).text(r.business.name, textX, 24, { width: doc.page.width - textX - 50 });
    doc.fillColor("#111111").fontSize(10).text(r.business.contact || " ", 50, 84);
    doc.moveDown().fontSize(16).text("Software setup report");
    doc.fontSize(10).fillColor("#444444")
      .text(`Customer: ${r.job.customerName}`).text(`Job: ${r.job.id}`).text(`Created: ${fmt(r.job.createdAt)}`)
      .text(`Approved by customer: ${r.job.approvedByName ?? "—"} at ${fmt(r.job.approvedAt)}`)
      .text(`Handed over: ${fmt(r.job.handedOverAt)}`)
      .text(r.job.revokedAt ? `Access revoked: ${fmt(r.job.revokedAt)} by ${r.job.revokedBy ?? "—"}` : `Technician access: ${r.job.handedOverAt ? "ended at handover" : "active"}`);
    doc.moveDown().fillColor("#111111").fontSize(13).text("Approved software");
    doc.fontSize(10);
    for (const i of r.items) doc.text(`• ${i.name} ${i.version} (${i.scope} scope)`);
    doc.moveDown().fontSize(13).text("Results on the PC");
    doc.fontSize(10);
    if (!r.results?.length) doc.text("No results were uploaded for this job.");
    else for (const x of r.results) doc.text(`• ${x.name ?? x.sourceId}: ${x.state}${x.detectedVersion ? ` (${x.detectedVersion})` : ""}${x.evidence !== "live" ? ` [${x.evidence}]` : ""}`);
    doc.moveDown(2).fontSize(8).fillColor("#666666").text(
      "Apps were installed with Windows Package Manager from the publishers' official sources at the exact versions listed, after the customer's approval. "
      + "ddotshub stores app selections and results only — no passwords, licence keys or personal files. Results marked [simulated] or [live-ci] were not run on this PC.");
    doc.end();
  });
}
