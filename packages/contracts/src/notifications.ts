import { z } from 'zod';

/**
 * Notificações internas (central de notificações).
 * O tipo segue `categoria.evento`; a categoria é o primeiro segmento.
 * O mesmo formato serve para a futura entrega em tempo real (SSE/WebSocket).
 */
export const NOTIFICATION_CATEGORIES = {
  sistema: 'Sistema',
  seguranca: 'Segurança',
  acesso: 'Acesso e perfis',
  contratos: 'Contratos',
} as const;

export type NotificationCategory = keyof typeof NOTIFICATION_CATEGORIES;

export const notificationCategorySchema = z.enum(
  Object.keys(NOTIFICATION_CATEGORIES) as [NotificationCategory, ...NotificationCategory[]],
);

export const notificationSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  category: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  /** Caminho interno do registro relacionado (sempre relativo, começando com "/"). */
  href: z.string().nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export type Notification = z.infer<typeof notificationSchema>;

export const notificationListQuerySchema = z.object({
  status: z.enum(['all', 'unread', 'read']).default('all'),
  category: notificationCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** Cursor: devolve notificações criadas antes deste instante. */
  before: z.iso.datetime().optional(),
});

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  nextCursor: z.iso.datetime().nullable(),
});

export type NotificationList = z.infer<typeof notificationListSchema>;

export const unreadCountSchema = z.object({ unread: z.number().int().min(0) });

/** Evento futuro de tempo real: o cliente só precisa do contador e da notificação nova. */
export const notificationRealtimeEventSchema = z.object({
  kind: z.literal('notification.created'),
  notification: notificationSchema,
  unread: z.number().int().min(0),
});

/** Aceita apenas caminhos internos; qualquer outra coisa vira null. */
export function safeInternalHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (value.length > 300) return null;
  return value;
}

// --- Preferências de e-mail (fase 13, entrega 6) ------------------------------------------

export interface NotificationPreference {
  category: string;
  label: string;
  email: boolean;
}

export interface NotificationPreferences {
  /**
   * O e-mail pode sair neste órgão e ambiente. Falso quando o órgão desligou os e-mails ou o
   * servidor de e-mail não está configurado: os avisos ficam só no sistema.
   */
  emailAvailable: boolean;
  items: NotificationPreference[];
}

export const notificationPreferencesUpdateSchema = z.object({
  items: z
    .array(z.object({ category: z.string().regex(/^[a-z_]{2,40}$/), email: z.boolean() }))
    .min(1)
    .max(20),
});

/** Avisos à contratada no portal. */
export const PORTAL_NOTIFICATION_CATEGORY_LABELS = {
  comunicacao: 'Comunicações do órgão',
  solicitacao: 'Solicitações do órgão',
  prazo: 'Prazos próximos',
  documento: 'Análise dos documentos enviados',
  medicao: 'Medições disponibilizadas',
  obrigacao: 'Obrigações do contrato',
  acesso: 'Acesso aos contratos',
} as const;

export type PortalNotificationCategory = keyof typeof PORTAL_NOTIFICATION_CATEGORY_LABELS;

export interface PortalNotification {
  id: string;
  category: PortalNotificationCategory;
  title: string;
  href: string;
  contractId: string | null;
  readAt: string | null;
  createdAt: string;
}
