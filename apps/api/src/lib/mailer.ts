import { appendFileSync } from "node:fs";
import nodemailer, { type Transporter } from "nodemailer";

export type Mail = { to: string; subject: string; text: string };
export type OutboxEntry = Mail & { at: string };

/**
 * Pluggable mailer. With SMTP_URL set (e.g. smtps://user:pass@smtp.example.com:465) mail goes out over SMTP from MAIL_FROM.
 * Without it, mail goes to a dev outbox: kept in memory (last 200) and, if MAIL_OUTBOX_FILE is set, appended there as JSON lines.
 * Mail bodies carry one-time links, so they are never written to the application log.
 */
let transport: Transporter | null | undefined;
const outbox: OutboxEntry[] = [];

export const smtpConfigured = () => !!process.env.SMTP_URL;
/** The dev outbox can be read over HTTP only when explicitly enabled and never in production. */
export const devOutboxReadable = () => process.env.MAIL_DEV_OUTBOX === "true" && process.env.NODE_ENV !== "production";

export async function sendMail(m: Mail): Promise<void> {
  if (transport === undefined) transport = smtpConfigured() ? nodemailer.createTransport(process.env.SMTP_URL!) : null;
  if (transport) {
    await transport.sendMail({ from: process.env.MAIL_FROM ?? "ddotshub <no-reply@ddotshub.com>", to: m.to, subject: m.subject, text: m.text });
    return;
  }
  const e = { ...m, at: new Date().toISOString() };
  outbox.push(e);
  if (outbox.length > 200) outbox.shift();
  if (process.env.MAIL_OUTBOX_FILE) appendFileSync(process.env.MAIL_OUTBOX_FILE, JSON.stringify(e) + "\n", { mode: 0o600 });
}

export const readOutbox = (to?: string) => outbox.filter((e) => !to || e.to === to.toLowerCase()).slice(-20).reverse();
/** For tests. */
export const resetMailer = () => { transport = undefined; outbox.length = 0; };
