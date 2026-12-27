/**
 * Transactional OTP Email delivery for Cloudflare Workers.
 * Supports:
 * 1. Resend HTTP API (RESEND_API_KEY)
 * 2. Brevo HTTP API (BREVO_API_KEY)
 * 3. Direct SMTPS over TLS via cloudflare:sockets (port 465, MAIL_USERNAME + MAIL_PASSWORD)
 * 4. Cloudflare Email Service binding (env.EMAIL)
 */

import { connect } from 'cloudflare:sockets';
import type { WorkerEnv } from './types';

export class MailNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailNotConfiguredError';
  }
}

export class MailDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailDeliveryError';
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOtpEmailContent(
  recipientName: string,
  otpCode: string,
  purpose: 'signup_verify' | 'password_reset',
  expiryMinutes: number,
  brandName: string,
) {
  const safeName = escapeHtml((recipientName || 'there').trim());
  const safeOtp = escapeHtml(otpCode);
  const safeBrand = escapeHtml(brandName);

  const isSignup = purpose === 'signup_verify';
  const subject = isSignup
    ? `${otpCode} is your ${brandName} verification code`
    : `${otpCode} is your ${brandName} password reset code`;

  const headline = isSignup ? 'Verify your email address' : 'Reset your password';
  const intro = isSignup
    ? `Welcome to ${safeBrand}. Enter the 6-digit verification code below to activate your account.`
    : `We received a request to reset your ${safeBrand} password. Enter the 6-digit code below to continue.`;
  const plainIntro = isSignup
    ? `Hi ${recipientName || 'there'},\n\nWelcome to ${brandName}! Use the 6-digit verification code below to activate your account:\n\n`
    : `Hi ${recipientName || 'there'},\n\nWe received a request to reset your ${brandName} password. Use the 6-digit code below to continue:\n\n`;
  const footerNote = isSignup
    ? `If you did not create a ${safeBrand} account, you can safely ignore this email.`
    : 'If you did not request a password reset, someone may have entered your email by mistake. Your account remains secure and no changes have been made.';

  const textBody = `${plainIntro}OTP Code: ${otpCode}\n\nThis code expires in ${expiryMinutes} minutes and can only be used once.\n\n${footerNote}\n\n— ${brandName} Security`;

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background:#090b10;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f8fafc;">
  <div style="max-width:480px;margin:0 auto;background:#141924;border:1px solid #222b3d;border-radius:12px;padding:32px;">
    <div style="display:inline-block;background:#f1f5f9;color:#0c0e12;font-weight:700;font-size:16px;padding:6px 12px;border-radius:8px;margin-bottom:20px;">
      ₹ ${safeBrand}
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#f8fafc;">${headline}</h1>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#94a3b8;">
      Hi ${safeName},<br><br>${intro}
    </p>
    <div style="background:#0c0f16;border:1px solid #2e3b52;border-radius:10px;padding:20px;text-align:center;margin-bottom:24px;">
      <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
        One-Time Passcode
      </div>
      <div style="font-family:'Courier New',monospace;font-size:34px;font-weight:700;letter-spacing:8px;color:#f8fafc;">
        ${safeOtp}
      </div>
    </div>
    <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#94a3b8;">
      This code expires in <strong style="color:#f8fafc;">${expiryMinutes} minutes</strong> and works only once. Never share it with anyone.
    </p>
    <hr style="border:none;border-top:1px solid #222b3d;margin:20px 0;">
    <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
      ${footerNote}
    </p>
  </div>
</body>
</html>`;

  return { subject, textBody, htmlBody };
}

async function sendViaSmtps(
  host: string,
  port: number,
  username: string,
  password: string,
  fromEmail: string,
  fromName: string,
  toEmail: string,
  subject: string,
  textBody: string,
  htmlBody: string,
): Promise<void> {
  const socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let buffer = '';

  async function readResponse(): Promise<{ code: number; text: string }> {
    while (true) {
      const lines = buffer.split(/\r?\n/);
      // Keep incomplete trailing line in buffer
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (/^\d{3} /.test(line)) {
          return { code: Number.parseInt(line.slice(0, 3), 10), text: line };
        }
      }
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error('SMTP connection closed unexpectedly');
      }
      buffer += dec.decode(chunk.value, { stream: true });
    }
  }

  async function sendCmd(cmd: string, expectedPrefix: number): Promise<void> {
    await writer.write(enc.encode(cmd + '\r\n'));
    const res = await readResponse();
    if (Math.floor(res.code / 100) !== expectedPrefix) {
      throw new Error(`SMTP error (${res.code}): ${res.text}`);
    }
  }

  try {
    const greeting = await readResponse();
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting failed (${greeting.code}): ${greeting.text}`);
    }
    await sendCmd('EHLO sanga-expenses.workers.dev', 2);
    await sendCmd('AUTH LOGIN', 3);
    await sendCmd(btoa(username), 3);
    await sendCmd(btoa(password), 2);
    await sendCmd(`MAIL FROM:<${fromEmail}>`, 2);
    await sendCmd(`RCPT TO:<${toEmail}>`, 2);
    await sendCmd('DATA', 3);

    const boundary = `----=_Part_${crypto.randomUUID().replace(/-/g, '')}`;
    const mimeMessage = [
      `From: "${fromName.replace(/"/g, '')}" <${fromEmail}>`,
      `To: <${toEmail}>`,
      `Subject: ${subject}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      `Content-Transfer-Encoding: 8bit`,
      '',
      textBody,
      '',
      `--${boundary}`,
      `Content-Type: text/html; charset="UTF-8"`,
      `Content-Transfer-Encoding: 8bit`,
      '',
      htmlBody,
      '',
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    await sendCmd(mimeMessage, 2);
    await writer.write(enc.encode('QUIT\r\n'));
  } finally {
    try {
      await writer.close();
    } catch {
      // ignore close errors
    }
    try {
      await socket.close();
    } catch {
      // ignore close errors
    }
  }
}

export async function sendOtpEmail(
  env: WorkerEnv,
  toEmail: string,
  recipientName: string,
  otpCode: string,
  purpose: 'signup_verify' | 'password_reset',
  expiryMinutes = 10,
): Promise<void> {
  const brandName = env.APP_NAME || "Sanga Expense's";
  const senderName = env.MAIL_SENDER_NAME || brandName;
  const { subject, textBody, htmlBody } = buildOtpEmailContent(
    recipientName,
    otpCode,
    purpose,
    expiryMinutes,
    brandName,
  );

  // 1. Resend HTTP API
  if (env.RESEND_API_KEY?.trim()) {
    const fromAddr = env.MAIL_DEFAULT_SENDER?.trim() || 'no-reply@gamehours.app';
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${senderName} <${fromAddr}>`,
        to: [toEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });
    if (!resp.ok) {
      const detail = await resp.text();
      throw new MailDeliveryError(`Resend email delivery failed (${resp.status}): ${detail.slice(0, 200)}`);
    }
    return;
  }

  // 2. Brevo HTTP API
  if (env.BREVO_API_KEY?.trim()) {
    const fromAddr = env.MAIL_DEFAULT_SENDER?.trim() || env.MAIL_USERNAME?.trim() || 'no-reply@gamehours.app';
    const resp = await fetch('https://api.brevoapi.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: fromAddr },
        to: [{ email: toEmail, name: recipientName }],
        subject,
        textContent: textBody,
        htmlContent: htmlBody,
      }),
    });
    if (!resp.ok) {
      const detail = await resp.text();
      throw new MailDeliveryError(`Brevo email delivery failed (${resp.status}): ${detail.slice(0, 200)}`);
    }
    return;
  }

  // 3. Direct SMTPS via cloudflare:sockets (port 465 implicit TLS)
  if (env.MAIL_USERNAME?.trim() && env.MAIL_PASSWORD?.trim()) {
    const host = env.MAIL_SERVER?.trim() || 'smtp.gmail.com';
    const port = Number.parseInt(env.MAIL_PORT || '465', 10) || 465;
    const username = env.MAIL_USERNAME.trim();
    const fromAddr = env.MAIL_DEFAULT_SENDER?.trim() || username;
    try {
      await sendViaSmtps(
        host,
        port,
        username,
        env.MAIL_PASSWORD.trim(),
        fromAddr,
        senderName,
        toEmail,
        subject,
        textBody,
        htmlBody,
      );
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new MailDeliveryError(`Unable to send email via ${host}:${port}: ${msg}`);
    }
  }

  // 4. Cloudflare Email Sending binding (note: Free plan restricts to verified destination addresses)
  if (env.EMAIL) {
    const fromAddr = env.MAIL_DEFAULT_SENDER?.trim() || 'no-reply@gamehours.app';
    try {
      await env.EMAIL.send({
        from: { email: fromAddr, name: senderName },
        to: toEmail,
        subject,
        text: textBody,
        html: htmlBody,
      });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new MailDeliveryError(`Cloudflare Email Sending failed: ${msg}`);
    }
  }

  throw new MailNotConfiguredError(
    'Email service is not configured. Set RESEND_API_KEY, BREVO_API_KEY, or MAIL_USERNAME/MAIL_PASSWORD secrets via wrangler secret put.',
  );
}
