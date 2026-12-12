import type { PortalPending } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { ObligationList, RequestList, SentDocumentList } from '@/components/work-items';
import { api } from '@/lib/api';

export const metadata = { title: 'Pendências · Portal do Contratado' };

export default async function PendingPage() {
  const p = await api<PortalPending>('/v1/portal/pending');
  const total = p.requests.length + p.obligations.length + p.returned.length;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Pendências"
        description={
          total === 0
            ? 'Nada aguardando a sua empresa agora.'
            : 'Solicitações do órgão, obrigações a comprovar e documentos devolvidos.'
        }
      />
      <section aria-labelledby="solicitacoes" className="space-y-3">
        <h2 id="solicitacoes" className="text-lg font-semibold text-heading">
          Solicitações do órgão
        </h2>
        <Card>
          <RequestList items={p.requests} empty="Nenhuma solicitação aguardando envio." />
        </Card>
      </section>
      <section aria-labelledby="obrigacoes" className="space-y-3">
        <h2 id="obrigacoes" className="text-lg font-semibold text-heading">
          Obrigações a comprovar
        </h2>
        <Card>
          <ObligationList items={p.obligations} empty="Nenhuma obrigação aguardando comprovação." />
        </Card>
      </section>
      <section aria-labelledby="devolvidos" className="space-y-3">
        <h2 id="devolvidos" className="text-lg font-semibold text-heading">
          Documentos devolvidos
        </h2>
        <Card>
          <SentDocumentList items={p.returned} empty="Nenhum documento devolvido." />
        </Card>
      </section>
      <p className="text-xs text-fg-muted">
        Enviar documento ou comprovação não é aprovação: o órgão analisa e decide. O registro no
        portal não substitui intimação ou notificação formal quando o procedimento exigir outro
        meio.
      </p>
    </div>
  );
}
