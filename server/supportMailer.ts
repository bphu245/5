import nodemailer, { type Transporter } from 'nodemailer';
import { db } from './db.ts';
import type { UserRole } from './auth.ts';

type SupportedLang = 'vi' | 'en' | 'es';

interface MailerConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

let cachedTransporter: Transporter | null = null;
let cachedKey = '';

function getMailerConfig(): MailerConfig | null {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  if (!host || !user || !pass) {
    return null;
  }
  const portRaw = Number(process.env.SMTP_PORT || 587);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const from = (process.env.SMTP_FROM || user).trim();
  return { host, port, secure, user, pass, from };
}

function getTransporter(): { transporter: Transporter; from: string } | null {
  const cfg = getMailerConfig();
  if (!cfg) return null;
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${cfg.from}`;
  if (!cachedTransporter || cachedKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: {
        user: cfg.user,
        pass: cfg.pass,
      },
    });
    cachedKey = key;
  }
  return { transporter: cachedTransporter, from: cfg.from };
}

export function isValidEmailAddress(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 160;
}

export function extractUserLanguage(preferencesJson: unknown): SupportedLang {
  if (typeof preferencesJson !== 'string' || !preferencesJson.trim()) return 'vi';
  try {
    const parsed = JSON.parse(preferencesJson) as { language?: unknown };
    if (parsed.language === 'en' || parsed.language === 'es' || parsed.language === 'vi') {
      return parsed.language;
    }
  } catch {
    // ignore invalid json
  }
  return 'vi';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function roleLabelForLang(role: UserRole, lang: SupportedLang): string {
  const map: Record<SupportedLang, Record<UserRole, string>> = {
    vi: { admin: 'Quản trị viên', teacher: 'Giáo viên', student: 'Học sinh' },
    en: { admin: 'Administrator', teacher: 'Teacher', student: 'Student' },
    es: { admin: 'Administrador', teacher: 'Docente', student: 'Estudiante' },
  };
  return map[lang][role] || role;
}

export async function notifyAdminsNewTicket(params: {
  ticketId: number;
  subject: string;
  senderName: string;
  senderUsername: string;
  senderRole: UserRole;
  preview: string;
}): Promise<void> {
  const client = getTransporter();
  if (!client) return;

  try {
    const admins = db
      .prepare(
        "SELECT id, full_name, email, preferences_json FROM users WHERE role = 'admin' AND status = 'active' AND email != ''"
      )
      .all() as Array<{ id: number; full_name: string; email: string; preferences_json: string }>;

    const appUrl = (process.env.APP_URL || '').trim();
    const recipients = admins.filter((a) => isValidEmailAddress(a.email));
    if (recipients.length === 0) return;

    await Promise.allSettled(
      recipients.map(async (admin) => {
        const lang = extractUserLanguage(admin.preferences_json);
        const roleLabel = roleLabelForLang(params.senderRole, lang);
        const mailContent =
          lang === 'en'
            ? {
                subject: `[NTPEXION Support] New ticket #${params.ticketId}: ${params.subject}`,
                heading: `New support ticket #${params.ticketId}`,
                intro: `${params.senderName} (${params.senderUsername} · ${roleLabel}) submitted a new support request.`,
                subjectLabel: 'Subject',
                messageLabel: 'Message',
                cta: 'Open Support Inbox in NTPEXION to reply.',
              }
            : lang === 'es'
              ? {
                  subject: `[Soporte NTPEXION] Nueva solicitud #${params.ticketId}: ${params.subject}`,
                  heading: `Nueva solicitud de soporte #${params.ticketId}`,
                  intro: `${params.senderName} (${params.senderUsername} · ${roleLabel}) envió una nueva solicitud de soporte.`,
                  subjectLabel: 'Asunto',
                  messageLabel: 'Mensaje',
                  cta: 'Abre la Bandeja de soporte en NTPEXION para responder.',
                }
              : {
                  subject: `[Hỗ trợ NTPEXION] Yêu cầu mới #${params.ticketId}: ${params.subject}`,
                  heading: `Yêu cầu hỗ trợ mới #${params.ticketId}`,
                  intro: `${params.senderName} (${params.senderUsername} · ${roleLabel}) vừa gửi một yêu cầu hỗ trợ mới.`,
                  subjectLabel: 'Tiêu đề',
                  messageLabel: 'Nội dung',
                  cta: 'Mở mục Hộp thư hỗ trợ trên NTPEXION để xem và phản hồi.',
                };

        const text = [
          mailContent.heading,
          mailContent.intro,
          '',
          `${mailContent.subjectLabel}: ${params.subject}`,
          `${mailContent.messageLabel}:`,
          params.preview,
          '',
          mailContent.cta,
          appUrl ? appUrl : '',
        ]
          .filter(Boolean)
          .join('\n');

        const html = `
          <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#1f2937;">
            <h2 style="margin:0 0 8px;color:#1e3a5f;font-size:18px;">${escapeHtml(mailContent.heading)}</h2>
            <p style="margin:0 0 16px;font-size:14px;color:#4b5563;">${escapeHtml(mailContent.intro)}</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-bottom:16px;">
              <p style="margin:0 0 8px;font-size:13px;"><strong>${escapeHtml(mailContent.subjectLabel)}:</strong> ${escapeHtml(params.subject)}</p>
              <p style="margin:0;font-size:13px;white-space:pre-wrap;"><strong>${escapeHtml(mailContent.messageLabel)}:</strong>\n${escapeHtml(params.preview)}</p>
            </div>
            <p style="margin:0;font-size:13px;color:#2563eb;">${escapeHtml(mailContent.cta)}${appUrl ? ` <a href="${escapeHtml(appUrl)}">${escapeHtml(appUrl)}</a>` : ''}</p>
          </div>
        `;

        await client.transporter.sendMail({
          from: client.from,
          to: admin.email.trim(),
          subject: mailContent.subject,
          text,
          html,
        });
      })
    );
  } catch {
    // Ignore mail transport errors so ticket creation never fails
  }
}

export async function notifyUserAdminReply(params: {
  ticketId: number;
  subject: string;
  recipientEmail: string;
  recipientName: string;
  recipientPreferencesJson: string;
  replyContent: string;
}): Promise<void> {
  const client = getTransporter();
  if (!client || !isValidEmailAddress(params.recipientEmail)) return;

  try {
    const lang = extractUserLanguage(params.recipientPreferencesJson);
    const appUrl = (process.env.APP_URL || '').trim();
    const mailContent =
      lang === 'en'
        ? {
            subject: `[NTPEXION Support] New reply to ticket #${params.ticketId}`,
            heading: `Support ticket #${params.ticketId} has a new reply`,
            greeting: `Hello ${params.recipientName},`,
            intro: `An administrator replied to your support request "${params.subject}".`,
            replyLabel: 'Admin reply',
            cta: 'Open Support Center → My tickets in NTPEXION to continue the conversation.',
          }
        : lang === 'es'
          ? {
              subject: `[Soporte NTPEXION] Nueva respuesta a tu solicitud #${params.ticketId}`,
              heading: `Tu solicitud de soporte #${params.ticketId} tiene una respuesta`,
              greeting: `Hola ${params.recipientName},`,
              intro: `El administrador respondió a tu solicitud "${params.subject}".`,
              replyLabel: 'Respuesta del administrador',
              cta: 'Abre Centro de soporte → Mis solicitudes en NTPEXION para continuar la conversación.',
            }
          : {
              subject: `[Hỗ trợ NTPEXION] Phản hồi mới cho yêu cầu #${params.ticketId}`,
              heading: `Yêu cầu hỗ trợ #${params.ticketId} đã có phản hồi`,
              greeting: `Xin chào ${params.recipientName},`,
              intro: `Quản trị viên vừa phản hồi yêu cầu "${params.subject}" của bạn.`,
              replyLabel: 'Nội dung phản hồi',
              cta: 'Mở Trung tâm Hỗ trợ → Yêu cầu của tôi trên NTPEXION để xem chi tiết và nhắn tiếp.',
            };

    const text = [
      mailContent.greeting,
      mailContent.intro,
      '',
      `${mailContent.replyLabel}:`,
      params.replyContent,
      '',
      mailContent.cta,
      appUrl ? appUrl : '',
    ]
      .filter(Boolean)
      .join('\n');

    const html = `
      <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#1f2937;">
        <h2 style="margin:0 0 8px;color:#1e3a5f;font-size:18px;">${escapeHtml(mailContent.heading)}</h2>
        <p style="margin:0 0 6px;font-size:14px;">${escapeHtml(mailContent.greeting)}</p>
        <p style="margin:0 0 16px;font-size:14px;color:#4b5563;">${escapeHtml(mailContent.intro)}</p>
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px 16px;margin-bottom:16px;">
          <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#1e3a5f;">${escapeHtml(mailContent.replyLabel)}</p>
          <p style="margin:0;font-size:13px;white-space:pre-wrap;color:#1f2937;">${escapeHtml(params.replyContent)}</p>
        </div>
        <p style="margin:0;font-size:13px;color:#2563eb;">${escapeHtml(mailContent.cta)}${appUrl ? ` <a href="${escapeHtml(appUrl)}">${escapeHtml(appUrl)}</a>` : ''}</p>
      </div>
    `;

    await client.transporter.sendMail({
      from: client.from,
      to: params.recipientEmail.trim(),
      subject: mailContent.subject,
      text,
      html,
    });
  } catch {
    // Ignore mail transport errors
  }
}
