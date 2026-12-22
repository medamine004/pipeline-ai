// The real nodemailer client against a minimal local SMTP server: proves the envelope and message
// it puts on the wire, without sending anything outside this machine.
import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { smtpMailer } from "./mailer.ts";

interface Session { commands: string[]; data: string }

function fakeSmtp() {
  const sessions: Session[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    const s: Session = { commands: [], data: "" };
    sessions.push(s);
    let buffer = "";
    let inData = false;
    socket.write("220 localhost test SMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          s.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          socket.write("250 2.0.0 queued\r\n");
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        s.commands.push(line);
        const verb = line.split(" ")[0]!.toUpperCase();
        if (verb === "EHLO") socket.write("250-localhost\r\n250 8BITMIME\r\n");
        else if (verb === "DATA") { inData = true; socket.write("354 go ahead\r\n"); }
        else if (verb === "QUIT") { socket.write("221 bye\r\n"); socket.end(); }
        else if (verb === "RCPT" && line.includes("refuse@")) socket.write("550 5.1.1 no such user\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  return {
    sessions,
    start: () => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as AddressInfo).port))),
    stop: () => new Promise<void>((ok) => { for (const s of sockets) s.destroy(); server.close(() => ok()); }),
  };
}

let smtp: ReturnType<typeof fakeSmtp> | null = null;
afterEach(async () => { await smtp?.stop(); smtp = null; });

describe("SMTP mailer (nodemailer)", () => {
  it("delivers the message with the right envelope, headers and body", async () => {
    smtp = fakeSmtp();
    const port = await smtp.start();
    const mailer = smtpMailer({ host: "127.0.0.1", port, secure: false });
    expect(mailer.label).toBe(`SMTP 127.0.0.1:${port}`);
    await mailer.send({ from: "sales@helio.example", to: "jonas@quarry.example", toName: "Jonas Bauer", subject: "Following up", text: "Hello Jonas,\nA short note." });
    const s = smtp.sessions[0]!;
    expect(s.commands).toContain("MAIL FROM:<sales@helio.example>");
    expect(s.commands).toContain("RCPT TO:<jonas@quarry.example>");
    expect(s.data).toMatch(/^Subject: Following up$/m);
    expect(s.data).toMatch(/^To: Jonas Bauer <jonas@quarry\.example>$/m);
    expect(s.data).toContain("A short note.");
  });

  it("rejects when the server refuses the recipient, so the e-mail is marked failed rather than sent", async () => {
    smtp = fakeSmtp();
    const port = await smtp.start();
    const mailer = smtpMailer({ host: "127.0.0.1", port, secure: false });
    await expect(mailer.send({ from: "sales@helio.example", to: "refuse@quarry.example", toName: "", subject: "x", text: "y" })).rejects.toThrow(/550|recipient/i);
  });
});
