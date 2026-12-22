// SMTP delivery through nodemailer, used only when SMTP_HOST is configured.
import nodemailer from "nodemailer";
import type { Mailer } from "../src/core/context.ts";

export function smtpMailer(opts: { host: string; port: number; secure: boolean; user?: string; pass?: string }): Mailer {
  const transport = nodemailer.createTransport({ host: opts.host, port: opts.port, secure: opts.secure, ...(opts.user ? { auth: { user: opts.user, pass: opts.pass ?? "" } } : {}) });
  return {
    label: `SMTP ${opts.host}:${opts.port}`,
    async send(m) {
      await transport.sendMail({ from: m.from, to: m.toName ? { name: m.toName, address: m.to } : m.to, subject: m.subject, text: m.text });
    },
  };
}
