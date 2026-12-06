import { HOLIDAY_SCOPES, type Holiday } from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { CALENDAR_MANAGE } from '@/lib/documents-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createHoliday, toggleHoliday } from './actions';

export const metadata = { title: 'Calendário institucional · NexContratos' };

type HolidayList = { year: number; national: { day: string; name: string }[]; items: Holiday[] };

const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });
const weekday = (iso: string) => WEEKDAY.format(new Date(`${iso}T12:00:00Z`));

/**
 * Calendário institucional (fase 10, tela 7): feriados nacionais (fixos e móveis, do sistema) e
 * os estaduais, municipais, pontos facultativos e dias sem expediente do órgão. É o calendário
 * usado na contagem dos prazos em dias úteis.
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ ano?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const me = await getMe();
  const year = /^\d{4}$/.test(sp.ano ?? '') ? Number(sp.ano) : undefined;
  const data = await load(() => api<HolidayList>(`/v1/holidays${year ? `?year=${year}` : ''}`));
  const manage = can(me, CALENDAR_MANAGE);
  if (data.error) return <Problem error={data.error} />;
  const y = data.data.year;
  const all = [
    ...data.data.national.map((n) => ({
      key: `n-${n.day}`,
      day: n.day,
      name: n.name,
      scope: 'Feriado nacional',
      org: null as string | null,
      basis: 'Lei federal',
      holiday: null as Holiday | null,
    })),
    ...data.data.items.map((h) => ({
      key: h.id,
      day: h.day,
      name: h.name,
      scope: HOLIDAY_SCOPES[h.scope],
      org: h.organization?.name ?? null,
      basis: h.legalBasis,
      holiday: h,
    })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  return (
    <>
      <PageHeader
        title="Calendário institucional"
        description="Dias sem expediente usados nos prazos em dias úteis: a contagem exclui o dia do começo, inclui o do vencimento e, vencendo em dia sem expediente, passa para o primeiro dia útil seguinte."
        action={
          <div className="flex gap-2">
            <Link href={`/calendario?ano=${y - 1}`} className={buttonClass('ghost')}>
              ← {y - 1}
            </Link>
            <Link href={`/calendario?ano=${y + 1}`} className={buttonClass('ghost')}>
              {y + 1} →
            </Link>
          </div>
        }
      />
      <Flash message={sp.ok ? 'Calendário atualizado.' : null} />
      <Card className="mb-6">
        <CardHeader title={`Feriados e dias sem expediente de ${y}`} />
        {all.length === 0 ? (
          <EmptyState title="Nenhuma data" />
        ) : (
          <div className="overflow-x-auto">
            <Table data-testid="calendar-list">
              <thead>
                <tr>
                  <Th>Data</Th>
                  <Th>Nome</Th>
                  <Th>Tipo</Th>
                  <Th>Abrangência</Th>
                  <Th>Fundamento</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {all.map((h) => (
                  <tr
                    key={h.key}
                    className={h.holiday && !h.holiday.active ? 'opacity-60' : undefined}
                  >
                    <Td className="tabular-nums">
                      {formatDay(h.day)}
                      <p className="text-xs text-fg-muted">{weekday(h.day)}</p>
                    </Td>
                    <Td>{h.name}</Td>
                    <Td>
                      <Badge tone={h.holiday ? 'info' : 'neutral'}>{h.scope}</Badge>
                    </Td>
                    <Td>{h.holiday ? (h.org ?? 'Todo o órgão') : 'Nacional'}</Td>
                    <Td className="text-sm text-fg-muted">{h.basis ?? '—'}</Td>
                    <Td>
                      {manage && h.holiday ? (
                        <ActionForm
                          action={toggleHoliday}
                          hidden={{
                            id: h.holiday.id,
                            active: h.holiday.active ? 'false' : 'true',
                            year: String(y),
                          }}
                          submitLabel={h.holiday.active ? 'Desativar' : 'Reativar'}
                          variant="ghost"
                        />
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>
      {manage ? (
        <Card>
          <CardHeader title="Incluir data" />
          <ActionForm
            action={createHoliday}
            submitLabel="Incluir no calendário"
            className="space-y-4 p-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Data" htmlFor="day">
                <input id="day" name="day" type="date" className={inputClass} />
              </Field>
              <Field label="Nome" htmlFor="name">
                <input id="name" name="name" className={inputClass} />
              </Field>
              <Field label="Tipo" htmlFor="scope">
                <select id="scope" name="scope" className={inputClass}>
                  {Object.entries(HOLIDAY_SCOPES).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Fundamento (lei, decreto)" htmlFor="legalBasis">
                <input id="legalBasis" name="legalBasis" className={inputClass} />
              </Field>
            </div>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
