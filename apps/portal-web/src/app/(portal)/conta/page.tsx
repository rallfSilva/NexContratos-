import {
  type NotificationPreferences,
  PORTAL_ACCOUNT_STATUS_LABELS,
  PORTAL_PROFILE_LABELS,
  type PortalContractSummary,
  type PortalMe,
} from '@nexmind/contracts';
import { buttonClass, Card, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { PreferencesForm } from '@/components/action-forms';
import { api } from '@/lib/api';
import { savePreferences } from '../avisos/actions';
import { formatDate } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Minha conta · Portal do Contratado' };

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const [me, { items }, prefs] = await Promise.all([
    api<PortalMe>('/v1/portal/me', {}, { noTenant: true }),
    api<{ items: PortalContractSummary[] }>('/v1/portal/contracts'),
    api<NotificationPreferences>('/v1/portal/notification-preferences'),
  ]);
  const issuer = process.env.OIDC_ISSUER_URL;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Minha conta"
        description="Seus dados de acesso ao portal."
        action={
          <Link href="/instalar" className="text-sm underline">
            Instalar no celular
          </Link>
        }
      />
      <Card className="space-y-2 p-5">
        <p className="text-lg font-semibold text-heading">{me.fullName}</p>
        <p className="text-sm text-fg-muted">{me.email}</p>
        <p className="text-xs text-fg-subtle">
          Nome e e-mail vêm do cadastro do contato no órgão. Para corrigir, procure o gestor do
          contrato.
        </p>
      </Card>

      <section aria-labelledby="orgaos" className="space-y-3">
        <h2 id="orgaos" className="text-lg font-semibold text-heading">
          Órgãos
        </h2>
        <Card>
          <ul className="divide-y divide-line">
            {me.accounts.map((a) => (
              <li key={a.tenantSlug} className="flex justify-between gap-2 p-4 text-sm">
                <span>{a.tenantName}</span>
                <span className="text-fg-muted">{PORTAL_ACCOUNT_STATUS_LABELS[a.status]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section aria-labelledby="concedidos" className="space-y-3">
        <h2 id="concedidos" className="text-lg font-semibold text-heading">
          Contratos liberados neste órgão
        </h2>
        <Card>
          {items.length === 0 ? (
            <p className="p-4 text-sm text-fg-muted">Nenhum contrato liberado.</p>
          ) : (
            <ul className="divide-y divide-line">
              {items.map((c) => (
                <li key={c.id} className="flex flex-wrap justify-between gap-2 p-4 text-sm">
                  <Link href={`/contratos/${c.id}`} className="underline">
                    Contrato {c.number}
                  </Link>
                  <span className="text-fg-muted">
                    {PORTAL_PROFILE_LABELS[c.profile]}
                    {c.grantValidUntil ? ` até ${formatDate(c.grantValidUntil)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <section aria-labelledby="avisos-email" className="space-y-3">
        <h2 id="avisos-email" className="text-lg font-semibold text-heading">
          Avisos por e-mail
        </h2>
        {ok === 'preferencias' ? (
          <p
            role="status"
            className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
          >
            Preferências salvas.
          </p>
        ) : null}
        <Card className="p-5">
          <PreferencesForm
            action={savePreferences}
            items={prefs.items}
            emailAvailable={prefs.emailAvailable}
          />
          <p className="mt-3 text-xs text-fg-muted">
            O e-mail traz só o aviso e o link, nunca o conteúdo nem anexos. Os avisos sempre
            aparecem em Avisos, aqui no portal.
          </p>
        </Card>
      </section>

      <section aria-labelledby="seguranca" className="space-y-3">
        <h2 id="seguranca" className="text-lg font-semibold text-heading">
          Segurança
        </h2>
        <Card className="space-y-3 p-5 text-sm">
          <p className="text-fg-muted">
            Senha, verificação em duas etapas e sessões abertas ficam na sua conta de acesso.
          </p>
          {issuer ? (
            <a
              href={`${issuer}/account`}
              target="_blank"
              rel="noreferrer"
              className={buttonClass('secondary')}
            >
              Abrir minha conta de acesso
            </a>
          ) : null}
        </Card>
      </section>
    </div>
  );
}
