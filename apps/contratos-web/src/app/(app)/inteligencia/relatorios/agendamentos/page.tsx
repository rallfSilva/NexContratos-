import {
  REPORT_SCHEDULE_FREQUENCIES,
  type ReportSchedule,
  type ReportScheduleRun,
  type ReportTemplate,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { assigneeOptions } from '@/lib/assignees';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { archiveTemplate, createSchedule, scheduleOp } from '../actions';

export const metadata = { title: 'Modelos e agendamentos · NexContratos' };

const WEEKDAYS = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];

const OK: Record<string, string> = {
  modelo: 'Modelo salvo.',
  arquivado: 'Modelo arquivado. Os agendamentos dele foram desativados.',
  agendado: 'Agendamento criado.',
  activate: 'Agendamento ativado.',
  deactivate: 'Agendamento desativado.',
  'run-now': 'Execução pedida. O relatório chega aos destinatários em alguns minutos.',
};

const RUN_STATUS = {
  executando: ['Executando', 'info'],
  concluida: ['Concluída', 'ok'],
  concluida_falhas: ['Concluída com falhas', 'warn'],
  falhou: ['Falhou', 'critical'],
} as const;

function when(s: ReportSchedule): string {
  const hour = `${String(s.hour).padStart(2, '0')}h`;
  if (s.frequency === 'semanal') return `Toda ${WEEKDAYS[s.weekday ?? 1]}, às ${hour}`;
  if (s.frequency === 'mensal') return `Todo dia ${s.monthDay} do mês, às ${hour}`;
  if (s.frequency === 'personalizado') return `A cada ${s.intervalDays} dia(s), às ${hour}`;
  return `Todos os dias, às ${hour}`;
}

type Params = { ok?: string; historico?: string };

/** Modelos de relatório salvos e agendamentos com entrega aos destinatários. */
export default async function SchedulesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:report:read')) return <Denied />;
  const canSchedule = can(me, 'contracts:report:schedule');
  const [templates, schedules, options] = await Promise.all([
    load(() => api<ReportTemplate[]>('/v1/report-templates')),
    load(() => api<ReportSchedule[]>('/v1/report-schedules')),
    canSchedule ? assigneeOptions() : Promise.resolve(null),
  ]);
  const history = sp.historico
    ? await load(() =>
        api<ReportScheduleRun[]>(`/v1/report-schedules/${encodeURIComponent(sp.historico!)}/runs`),
      )
    : null;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Central de relatórios', href: '/inteligencia/relatorios' },
          { label: 'Modelos e agendamentos' },
        ]}
      />
      <PageHeader
        title="Modelos e agendamentos"
        description="Modelos salvos na central ou no construtor e a geração periódica para destinatários. Cada destinatário recebe o relatório com o alcance do próprio perfil."
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />

      <Card className="mb-6">
        <CardHeader title="Modelos salvos" />
        {templates.error ? (
          <div className="p-4">
            <Problem error={templates.error} />
          </div>
        ) : templates.data.length === 0 ? (
          <EmptyState
            title="Nenhum modelo salvo"
            description="Salve um modelo pela central de relatórios ou pelo construtor."
          />
        ) : (
          <ul className="divide-y divide-line" data-testid="report-templates">
            {templates.data.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
              >
                <div>
                  <p className="font-medium">{t.name}</p>
                  <p className="text-fg-muted">
                    {t.kind === 'construtor' ? 'Construtor' : 'Central'} ·{' '}
                    {t.mine ? 'meu' : `de ${t.owner.name}`}
                    {t.shared ? ' · compartilhado' : ''}
                    {t.description ? ` · ${t.description}` : ''}
                  </p>
                </div>
                {t.mine ? (
                  <ActionForm
                    action={archiveTemplate}
                    hidden={{ id: t.id }}
                    submitLabel="Arquivar"
                    variant="secondary"
                    className="flex items-center gap-2"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mb-6">
        <CardHeader title="Agendamentos" />
        {schedules.error ? (
          <div className="p-4">
            <Problem error={schedules.error} />
          </div>
        ) : schedules.data.length === 0 ? (
          <EmptyState title="Nenhum agendamento" />
        ) : (
          <ul className="divide-y divide-line" data-testid="report-schedules">
            {schedules.data.map((s) => (
              <li key={s.id} className="space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {s.name}{' '}
                      <Badge tone={s.active ? 'ok' : 'neutral'}>
                        {s.active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </p>
                    <p className="text-fg-muted">
                      {s.template.name} · {when(s)} · {s.format.toUpperCase()}
                      {s.emailLink ? ' · aviso por e-mail' : ''}
                    </p>
                    <p className="text-fg-muted">
                      Destinatários: {s.recipients.map((r) => r.name).join(', ') || 'nenhum'} ·
                      Responsável: {s.responsible.name}
                    </p>
                    <p className="text-fg-muted">
                      Última: {s.lastRunAt ? formatDateTime(s.lastRunAt) : 'nunca'}
                      {s.nextRunAt && s.active ? ` · Próxima: ${formatDateTime(s.nextRunAt)}` : ''}
                      {s.lastError ? ` · ${s.lastError}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/inteligencia/relatorios/agendamentos?historico=${s.id}`}
                      className="text-primary hover:underline"
                    >
                      Execuções
                    </Link>
                    {canSchedule ? (
                      <>
                        <ActionForm
                          action={scheduleOp}
                          hidden={{ id: s.id, op: s.active ? 'deactivate' : 'activate' }}
                          submitLabel={s.active ? 'Desativar' : 'Ativar'}
                          variant="secondary"
                          className="flex items-center"
                        />
                        {s.active ? (
                          <ActionForm
                            action={scheduleOp}
                            hidden={{ id: s.id, op: 'run-now' }}
                            submitLabel="Gerar agora"
                            variant="secondary"
                            className="flex items-center"
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
                {sp.historico === s.id && history ? (
                  history.error ? (
                    <Problem error={history.error} />
                  ) : history.data.length === 0 ? (
                    <p className="text-fg-muted">Ainda não houve execução.</p>
                  ) : (
                    <ul
                      className="space-y-2 rounded-md border border-line p-3"
                      data-testid="schedule-runs"
                    >
                      {history.data.map((r) => (
                        <li key={r.id}>
                          <p>
                            {formatDateTime(r.startedAt)}{' '}
                            <Badge tone={RUN_STATUS[r.status][1]}>{RUN_STATUS[r.status][0]}</Badge>{' '}
                            · {r.delivered} entregue(s), {r.failed} falha(s), {r.removed}{' '}
                            removido(s) por falta de permissão
                            {r.error ? ` · ${r.error}` : ''}
                          </p>
                          {r.deliveries.length ? (
                            <p className="text-fg-muted">
                              {r.deliveries
                                .map(
                                  (d) =>
                                    `${d.recipient}: ${d.status}${d.reason ? ` (${d.reason})` : ''}`,
                                )
                                .join(' · ')}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canSchedule && options && templates.data ? (
        <Card>
          <CardHeader title="Novo agendamento" />
          <div className="p-5">
            {templates.data.length === 0 ? (
              <p className="text-sm text-fg-muted">Salve um modelo antes de agendar.</p>
            ) : (
              <ActionForm action={createSchedule} submitLabel="Agendar">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Nome" htmlFor="name">
                    <input id="name" name="name" className={inputClass} />
                  </Field>
                  <Field label="Modelo" htmlFor="templateId">
                    <select id="templateId" name="templateId" className={inputClass}>
                      {templates.data.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Frequência" htmlFor="frequency">
                    <select id="frequency" name="frequency" className={inputClass}>
                      {Object.entries(REPORT_SCHEDULE_FREQUENCIES).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Hora" htmlFor="hour" hint="No fuso do órgão.">
                    <input
                      id="hour"
                      name="hour"
                      type="number"
                      min={0}
                      max={23}
                      defaultValue={7}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Dia da semana" htmlFor="weekday" hint="Para a frequência semanal.">
                    <select id="weekday" name="weekday" className={inputClass} defaultValue="1">
                      {WEEKDAYS.map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label="Dia do mês"
                    htmlFor="monthDay"
                    hint="Para a frequência mensal (1 a 28)."
                  >
                    <input
                      id="monthDay"
                      name="monthDay"
                      type="number"
                      min={1}
                      max={28}
                      className={inputClass}
                    />
                  </Field>
                  <Field
                    label="A cada quantos dias"
                    htmlFor="intervalDays"
                    hint="Para a frequência personalizada."
                  >
                    <input
                      id="intervalDays"
                      name="intervalDays"
                      type="number"
                      min={1}
                      max={366}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Formato" htmlFor="format">
                    <select id="format" name="format" className={inputClass}>
                      <option value="pdf">PDF</option>
                      <option value="xlsx">Planilha (XLSX)</option>
                      <option value="csv">CSV</option>
                    </select>
                  </Field>
                </div>
                <fieldset>
                  <legend className="mb-2 text-sm font-medium">Destinatários</legend>
                  {options.people.length === 0 ? (
                    <p className="text-sm text-fg-muted">
                      Seu perfil não lista as pessoas do órgão.
                    </p>
                  ) : (
                    <div className="grid max-h-64 gap-1 overflow-y-auto rounded-md border border-line p-3 sm:grid-cols-2">
                      {options.people.map((p) => (
                        <label key={p.id} className="flex items-center gap-2 text-sm">
                          <input type="checkbox" name="recipients" value={p.id} />
                          {p.label}
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="emailLink" />
                  Avisar também por e-mail (só o link; o arquivo fica no sistema)
                </label>
              </ActionForm>
            )}
          </div>
        </Card>
      ) : null}
    </>
  );
}
