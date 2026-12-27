"""
Mail delivery utilities for Sanga Expense's.
Sends transactional OTP emails over real SMTP (TLS/SSL) configured via .env.
"""

from email.message import EmailMessage
from email.utils import formataddr
import html
import smtplib
import ssl

from flask import current_app


class MailNotConfiguredError(RuntimeError):
    """Raised when SMTP credentials are missing from configuration."""


class MailDeliveryError(RuntimeError):
    """Raised when sending an email fails at the SMTP layer."""


def is_mail_configured(app=None):
    """Return True if minimum SMTP server and credentials are configured."""
    cfg = (app or current_app).config
    return bool(
        (cfg.get('MAIL_SERVER') or '').strip()
        and cfg.get('MAIL_PORT')
        and (cfg.get('MAIL_USERNAME') or '').strip()
        and (cfg.get('MAIL_PASSWORD') or '').strip()
    )


def send_email(to_email, subject, text_body, html_body=None):
    """
    Send a transactional email via configured SMTP server.

    Supports `MAIL_SUPPRESS_SEND=True` in tests to capture outbound messages
    in `current_app.extensions['mail_outbox']` without network calls.
    """
    cfg = current_app.config

    if cfg.get('MAIL_SUPPRESS_SEND'):
        outbox = current_app.extensions.setdefault('mail_outbox', [])
        outbox.append({
            'to': to_email,
            'subject': subject,
            'text': text_body,
            'html': html_body,
        })
        return True

    if not is_mail_configured():
        raise MailNotConfiguredError(
            "Email service is not configured. Add MAIL_USERNAME and MAIL_PASSWORD "
            "(e.g., a Gmail App Password) to your .env file to send OTP emails."
        )

    server_host = cfg['MAIL_SERVER'].strip()
    port = int(cfg['MAIL_PORT'])
    use_ssl = bool(cfg.get('MAIL_USE_SSL', False))
    use_tls = bool(cfg.get('MAIL_USE_TLS', True))
    username = cfg['MAIL_USERNAME'].strip()
    password = cfg['MAIL_PASSWORD'].strip()
    sender_email = (cfg.get('MAIL_DEFAULT_SENDER') or username).strip()
    sender_name = (cfg.get('MAIL_SENDER_NAME') or "Sanga Expense's").strip()
    timeout = int(cfg.get('MAIL_TIMEOUT_SECONDS', 15))

    msg = EmailMessage()
    msg['Subject'] = subject
    msg['From'] = formataddr((sender_name, sender_email))
    msg['To'] = to_email
    msg.set_content(text_body)
    if html_body:
        msg.add_alternative(html_body, subtype='html')

    context = ssl.create_default_context()

    try:
        if use_ssl:
            with smtplib.SMTP_SSL(server_host, port, timeout=timeout, context=context) as smtp:
                smtp.login(username, password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(server_host, port, timeout=timeout) as smtp:
                smtp.ehlo()
                if use_tls:
                    smtp.starttls(context=context)
                    smtp.ehlo()
                smtp.login(username, password)
                smtp.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailDeliveryError(
            "SMTP authentication failed. Check MAIL_USERNAME and MAIL_PASSWORD "
            "(Gmail requires a 16-character App Password)."
        ) from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise MailDeliveryError(
            f"Unable to send email via {server_host}:{port}. Please verify your SMTP settings."
        ) from exc

    return True


def send_otp_email(to_email, recipient_name, otp_code, purpose, expiry_minutes=10):
    """Compose and deliver a 6-digit OTP email for signup verification or password reset."""
    safe_name = html.escape((recipient_name or 'there').strip())
    safe_otp = html.escape(str(otp_code))

    if purpose == 'signup_verify':
        subject = f"{otp_code} is your Sanga Expense's verification code"
        headline = "Verify your email address"
        intro = (
            "Welcome to Sanga Expense's. Enter the 6-digit verification code below "
            "to activate your account."
        )
        plain_intro = (
            f"Hi {recipient_name or 'there'},\n\n"
            f"Welcome to Sanga Expense's! Use the 6-digit verification code below to activate your account:\n\n"
        )
        footer_note = "If you did not create a Sanga Expense's account, you can safely ignore this email."
    elif purpose == 'password_reset':
        subject = f"{otp_code} is your Sanga Expense's password reset code"
        headline = "Reset your password"
        intro = (
            "We received a request to reset your Sanga Expense's password. "
            "Enter the 6-digit code below to continue."
        )
        plain_intro = (
            f"Hi {recipient_name or 'there'},\n\n"
            f"We received a request to reset your Sanga Expense's password. "
            f"Use the 6-digit code below to continue:\n\n"
        )
        footer_note = (
            "If you did not request a password reset, someone may have entered your email by mistake. "
            "Your account remains secure and no changes have been made."
        )
    else:
        raise ValueError(f"Unsupported OTP purpose: {purpose}")

    text_body = (
        f"{plain_intro}"
        f"OTP Code: {otp_code}\n\n"
        f"This code expires in {expiry_minutes} minutes and can only be used once.\n\n"
        f"{footer_note}\n\n"
        f"— Sanga Expense's Security"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>{html.escape(subject)}</title>
</head>
<body style="margin:0;padding:24px;background:#090b10;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f8fafc;">
  <div style="max-width:480px;margin:0 auto;background:#141924;border:1px solid #222b3d;border-radius:12px;padding:32px;">
    <div style="display:inline-block;background:#f1f5f9;color:#0c0e12;font-weight:700;font-size:16px;padding:6px 12px;border-radius:8px;margin-bottom:20px;">
      ₹ Sanga Expense's
    </div>
    <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#f8fafc;">{headline}</h1>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#94a3b8;">
      Hi {safe_name},<br><br>{intro}
    </p>
    <div style="background:#0c0f16;border:1px solid #2e3b52;border-radius:10px;padding:20px;text-align:center;margin-bottom:24px;">
      <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
        One-Time Passcode
      </div>
      <div style="font-family:'Courier New',monospace;font-size:34px;font-weight:700;letter-spacing:8px;color:#f8fafc;">
        {safe_otp}
      </div>
    </div>
    <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#94a3b8;">
      This code expires in <strong style="color:#f8fafc;">{expiry_minutes} minutes</strong> and works only once. Never share it with anyone.
    </p>
    <hr style="border:none;border-top:1px solid #222b3d;margin:20px 0;">
    <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
      {footer_note}
    </p>
  </div>
</body>
</html>"""

    return send_email(to_email=to_email, subject=subject, text_body=text_body, html_body=html_body)
