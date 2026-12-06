'use client';

import {
  BIDDING_MODALITIES,
  LEGAL_REGIMES,
  PR_PROCUREMENT_ORIGINS,
  PR_ROLES,
  type PrRole,
} from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { DatePicker, Input, Select, Textarea } from '@nexmind/ui/next';
import {
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

export interface OrgOption {
  id: string;
  name: string;
  units: { id: string; name: string }[];
}

export interface AgencyOption {
  id: string;
  name: string;
  detail: string;
}

/** Valores iniciais (edição) com os nomes dos campos da API. */
export type RegistrationInitial = Record<string, string | boolean | number | null | undefined> & {
  id?: string;
  status?: string;
  role?: PrRole;
};

const LOCKED = new Set([
  'role',
  'number',
  'year',
  'organizationId',
  'managerAgencyId',
  'legalRegime',
  'procurementOrigin',
  'startsOn',
  'endsOn',
]);

const STEPS = [
  {
    key: 'identificacao',
    title: 'Identificação',
    fields: ['role', 'number', 'year', 'processNumber', 'object'],
  },
  {
    key: 'orgaos',
    title: 'Órgãos',
    fields: ['organizationId', 'managingUnitId', 'managerAgencyId'],
  },
  {
    key: 'origem',
    title: 'Licitação e fundamento',
    fields: [
      'procurementOrigin',
      'biddingModality',
      'biddingNumber',
      'biddingYear',
      'judgmentCriterion',
      'legalRegime',
      'regulation',
      'irpNumber',
      'irpStartsOn',
      'irpEndsOn',
    ],
  },
  {
    key: 'vigencia',
    title: 'Vigência e publicação',
    fields: [
      'signedOn',
      'pncpPublishedOn',
      'startsOn',
      'endsOn',
      'allowsAccession',
      'pncpControlNumber',
      'pncpUrl',
      'pncpPurchaseCnpj',
      'pncpPurchaseYear',
      'pncpPurchaseSequence',
    ],
  },
  { key: 'revisao', title: 'Revisão', fields: ['notes', 'reason'] },
] as const;

const options = (o: Record<string, string>) =>
  Object.entries(o).map(([k, label]) => (
    <option key={k} value={k}>
      {label}
    </option>
  ));

/**
 * Cadastro e edição dos dados gerais da ata em etapas. Todas as etapas ficam no mesmo
 * formulário; a API valida no envio e a tela abre a etapa do primeiro erro. Participantes,
 * fornecedores e itens entram depois, na página da ata, até ela entrar em vigor.
 */
export function RegistrationForm({
  action,
  initial,
  orgs,
  agencies,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  initial: RegistrationInitial;
  orgs: OrgOption[];
  agencies: AgencyOption[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = (k: string): string => {
    const raw = state.values?.[k] ?? initial[k];
    return raw === null || raw === undefined || typeof raw === 'boolean' ? '' : String(raw);
  };
  const err = (k: string) => state.fieldErrors?.[k];
  const locked = initial.status !== undefined && initial.status !== 'rascunho';
  const isLocked = (k: string) => locked && LOCKED.has(k);

  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [seenState, setSeenState] = useState(state);
  if (seenState !== state) {
    setSeenState(state);
    const fields = Object.keys(state.fieldErrors ?? {});
    const idx = STEPS.findIndex((s) => s.fields.some((f) => fields.includes(f)));
    if (idx >= 0) setStep(idx);
  }
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) heading.current?.focus();
    mounted.current = true;
  }, [step]);

  const [role, setRole] = useState<string>(v('role') || initial.role || 'gerenciador');
  const [orgId, setOrgId] = useState(v('organizationId') || orgs[0]?.id || '');
  const units = useMemo(() => orgs.find((o) => o.id === orgId)?.units ?? [], [orgs, orgId]);
  const [origin, setOrigin] = useState(v('procurementOrigin') || 'licitacao');
  const accessionInitial =
    state.values !== undefined
      ? state.values.allowsAccession === 'on'
      : initial.allowsAccession !== false;

  const field = (
    name: string,
    label: string,
    control: 'text' | 'date' | 'textarea' | 'number',
    opts: { required?: boolean; hint?: string; wide?: boolean } = {},
  ) => {
    const common = {
      id: name,
      name,
      defaultValue: v(name),
      disabled: isLocked(name),
      ...invalid(name, err(name)),
    };
    let input: ReactNode;
    if (control === 'date') input = <DatePicker {...common} />;
    else if (control === 'textarea') input = <Textarea {...common} />;
    else input = <Input {...common} inputMode={control === 'number' ? 'numeric' : undefined} />;
    return (
      <FormField
        label={label}
        name={name}
        required={opts.required}
        error={err(name)}
        {...(opts.hint ? { hint: opts.hint } : {})}
        className={opts.wide ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}
      >
        {input}
      </FormField>
    );
  };

  const current = STEPS[step]!;
  const last = step === STEPS.length - 1;
  const hasError = (s: (typeof STEPS)[number]) =>
    s.fields.some((f) => Boolean(state.fieldErrors?.[f]));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="space-y-6"
      noValidate
    >
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
      {initial.status ? <input type="hidden" name="status" value={initial.status} /> : null}
      {locked ? <input type="hidden" name="role" value={role} /> : null}

      <nav aria-label="Etapas do cadastro">
        <ol className="flex flex-wrap gap-2">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setStep(i)}
                aria-current={i === step ? 'step' : undefined}
                className={`rounded-full border px-3 py-1 text-sm ${
                  i === step
                    ? 'border-primary bg-primary text-primary-fg'
                    : hasError(s)
                      ? 'border-critical-line bg-critical-soft text-critical-fg'
                      : 'border-line text-fg-muted hover:text-fg'
                }`}
              >
                {i + 1}. {s.title}
                {hasError(s) ? <span className="sr-only"> (com erros)</span> : null}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <FormMessage message={state.message} />
      {locked ? (
        <p className="rounded-lg border border-info-line bg-info-soft px-3 py-2 text-sm text-info-fg">
          Ata em vigor: número, entidade, gerenciador, regime e vigência não mudam por edição (a
          vigência muda por prorrogação). Aqui você ajusta os demais dados, informando o motivo.
        </p>
      ) : null}

      <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-heading outline-none">
        Etapa {step + 1} de {STEPS.length}: {current.title}
      </h2>

      <fieldset hidden={current.key !== 'identificacao'} disabled={pending}>
        <legend className="sr-only">Identificação</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Papel do órgão na ata"
            name="role"
            required
            error={err('role')}
            hint="Gerenciador conduz a ata; participante entrou na IRP; aderente pede carona."
            className="space-y-1.5 sm:col-span-2"
          >
            <Select
              id="role"
              name={locked ? 'role-view' : 'role'}
              value={role}
              disabled={locked}
              onChange={(e) => setRole(e.target.value)}
            >
              {options(PR_ROLES)}
            </Select>
          </FormField>
          {field('number', 'Número da ata', 'text', { required: true, hint: 'Ex.: 012/2026' })}
          {field('year', 'Ano', 'number', { hint: 'Se vazio, o ano do início da vigência' })}
          {field('processNumber', 'Número do processo', 'text')}
          {field('object', 'Objeto', 'textarea', { required: true, wide: true })}
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'orgaos'} disabled={pending}>
        <legend className="sr-only">Órgãos</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Entidade do órgão"
            name="organizationId"
            required
            error={err('organizationId')}
          >
            <Select
              id="organizationId"
              name="organizationId"
              value={orgId}
              disabled={isLocked('organizationId')}
              onChange={(e) => setOrgId(e.target.value)}
              {...invalid('organizationId', err('organizationId'))}
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </FormField>
          {isLocked('organizationId') ? (
            <input type="hidden" name="organizationId" value={orgId} />
          ) : null}
          <FormField
            label="Unidade gestora"
            name="managingUnitId"
            error={err('managingUnitId')}
            hint="Opcional; restringe quem da unidade mantém a ata"
          >
            <Select id="managingUnitId" name="managingUnitId" defaultValue={v('managingUnitId')}>
              <option value="">Não informada</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </FormField>
          {role !== 'gerenciador' ? (
            <FormField
              label="Órgão gerenciador (externo)"
              name="managerAgencyId"
              required
              error={err('managerAgencyId')}
              hint={
                agencies.length === 0
                  ? 'Nenhum órgão externo cadastrado: cadastre em Configurações das atas.'
                  : 'Órgão que conduziu a licitação e gerencia a ata'
              }
              className="space-y-1.5 sm:col-span-2"
            >
              <Select
                id="managerAgencyId"
                name="managerAgencyId"
                defaultValue={v('managerAgencyId')}
                disabled={isLocked('managerAgencyId')}
                {...invalid('managerAgencyId', err('managerAgencyId'))}
              >
                <option value="">Selecione</option>
                {agencies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.detail})
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            <p className="text-sm text-fg-muted sm:col-span-2">
              O órgão é o gerenciador: a entidade escolhida entra como gerenciadora da ata.
            </p>
          )}
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'origem'} disabled={pending}>
        <legend className="sr-only">Licitação e fundamento</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Origem" name="procurementOrigin" error={err('procurementOrigin')}>
            <Select
              id="procurementOrigin"
              name="procurementOrigin"
              value={origin}
              disabled={isLocked('procurementOrigin')}
              onChange={(e) => setOrigin(e.target.value)}
            >
              {options(PR_PROCUREMENT_ORIGINS)}
            </Select>
          </FormField>
          {origin === 'licitacao' ? (
            <FormField label="Modalidade" name="biddingModality" error={err('biddingModality')}>
              <Select
                id="biddingModality"
                name="biddingModality"
                defaultValue={v('biddingModality') || 'pregao'}
              >
                {options(BIDDING_MODALITIES)}
              </Select>
            </FormField>
          ) : (
            <input type="hidden" name="biddingModality" value="" />
          )}
          {field('biddingNumber', 'Número da licitação ou contratação', 'text')}
          {field('biddingYear', 'Ano da licitação', 'number')}
          {field('judgmentCriterion', 'Critério de julgamento', 'text', {
            hint: 'Ex.: menor preço por item',
          })}
          <FormField label="Regime jurídico" name="legalRegime" error={err('legalRegime')}>
            <Select
              id="legalRegime"
              name="legalRegime"
              defaultValue={v('legalRegime') || 'lei_14133'}
              disabled={isLocked('legalRegime')}
            >
              {options(LEGAL_REGIMES)}
            </Select>
          </FormField>
          {field('regulation', 'Regulamento', 'text', {
            hint: 'Ex.: Decreto 11.462/2023 ou decreto municipal',
          })}
          {field('irpNumber', 'Intenção de registro de preços (IRP)', 'text')}
          {field('irpStartsOn', 'Início da IRP', 'date')}
          {field('irpEndsOn', 'Fim da IRP', 'date')}
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'vigencia'} disabled={pending}>
        <legend className="sr-only">Vigência e publicação</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('signedOn', 'Assinatura', 'date')}
          {field('pncpPublishedOn', 'Publicação no PNCP', 'date')}
          {field('startsOn', 'Início da vigência', 'date', { required: true })}
          {field('endsOn', 'Fim da vigência', 'date', {
            required: true,
            hint: 'Pela Lei 14.133, até 1 ano, prorrogável por igual período',
          })}
          {field('pncpControlNumber', 'Número de controle no PNCP', 'text')}
          {field('pncpUrl', 'Endereço no PNCP', 'text')}
          {field('pncpPurchaseCnpj', 'Contratação no PNCP: CNPJ do órgão', 'text', {
            hint: 'Necessário para publicar a ata pelo NexContratos',
          })}
          {field('pncpPurchaseYear', 'Contratação no PNCP: ano', 'number')}
          {field('pncpPurchaseSequence', 'Contratação no PNCP: sequencial', 'number')}
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="allowsAccession" defaultChecked={accessionInitial} />
            Admite adesão de órgãos não participantes
          </label>
        </div>
      </fieldset>

      <fieldset hidden={current.key !== 'revisao'} className="grid gap-4" disabled={pending}>
        <legend className="sr-only">Revisão</legend>
        <p className="text-sm text-fg-muted">
          A ata nasce como rascunho. Depois de salvar, inclua participantes, fornecedores e itens e
          ponha a ata em vigor.
        </p>
        {field('notes', 'Observações', 'textarea')}
        {locked ? (
          <FormField label="Motivo da alteração" name="reason" required error={err('reason')}>
            <Textarea
              id="reason"
              name="reason"
              defaultValue={state.values?.reason ?? ''}
              {...invalid('reason', err('reason'))}
            />
          </FormField>
        ) : null}
      </fieldset>

      <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
        <Button
          type="button"
          variant="secondary"
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          Voltar
        </Button>
        <div className="flex gap-2">
          {!last ? (
            <Button type="button" onClick={() => setStep((s) => s + 1)}>
              Próxima etapa
            </Button>
          ) : null}
          <Button type="submit" variant={last ? 'primary' : 'secondary'} disabled={pending}>
            {pending ? 'Salvando…' : initial.id ? 'Salvar alterações' : 'Registrar rascunho'}
          </Button>
        </div>
      </div>
    </form>
  );
}
