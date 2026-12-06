import { createTransport, type Transporter } from 'nodemailer';
import { z } from 'zod';

export const emailJobSchema = z.object({
  to: z.email(),
  subject: z.string().min(1).max(200),
  text: z.string().min(1).max(20_000),
});

export type EmailJob = z.infer<typeof emailJobSchema>;

export function createMailer(smtp: { host: string; port: number }): Transporter {
  // Mailpit em desenvolvimento aceita SMTP sem TLS e sem autenticação.
  return createTransport({ host: smtp.host, port: smtp.port, secure: false, ignoreTLS: true });
}

/**
 * Transporte para os avisos de relatório agendado: só com TLS (direto ou STARTTLS obrigatório)
 * e autenticação. Sem isso, devolve `null` e o aviso fica só no sistema.
 */
export function createSecureMailer(smtp: {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  tls: 'off' | 'starttls' | 'tls';
}): Transporter | null {
  if (smtp.tls === 'off' || !smtp.user || !smtp.pass) return null;
  return createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.tls === 'tls',
    requireTLS: smtp.tls === 'starttls',
    auth: { user: smtp.user, pass: smtp.pass },
  });
}

/** Valida o payload e envia. Payload inválido não adianta repetir: erro definitivo. */
export async function sendEmail(
  mailer: Pick<Transporter, 'sendMail'>,
  from: string,
  payload: unknown,
  meta: { tenantId: string; correlationId?: string | null },
): Promise<{ messageId: string }> {
  const job = emailJobSchema.parse(payload);
  const info = (await mailer.sendMail({
    from,
    to: job.to,
    subject: job.subject,
    text: job.text,
    headers: {
      'X-Tenant-Id': meta.tenantId,
      ...(meta.correlationId ? { 'X-Correlation-Id': meta.correlationId } : {}),
    },
  })) as { messageId: string };
  return { messageId: info.messageId };
}
