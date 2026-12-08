import type { PortalCommunication } from '@nexmind/contracts';
import { Badge } from '@nexmind/ui';
import { communicationStatus } from '@/lib/format';

export function CommunicationBadges({ c }: { c: PortalCommunication }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={c.pending ? 'warn' : 'neutral'}>{communicationStatus(c.status)}</Badge>
      {c.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
      {c.pending && !c.acknowledgedAt ? <Badge tone="info">Aguardando sua ciência</Badge> : null}
    </span>
  );
}
