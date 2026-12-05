'use server';

import type {
  ChangeLineInput,
  ChangeReportSummary,
  ChangeWriteResult,
  ContractDocumentKind,
} from '@nexmind/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { checked, orNull, text } from '@/lib/form-data';
import { type FormState, formValues, stateFromError } from '@/lib/form-state';
import { toDecimal, withWarnings } from '@/lib/finance-ui';

const enc = encodeURIComponent;

/** Valor em reais digitado com vírgula; vazio vira nulo. */
const money = (fd: FormData, key: string): string | null => {
  const v = text(fd, key).trim();
  return v ? toDecimal(v) : null;
};

/** Quantidade ou preço digitado com vírgula ("1.234,5" → "1234.5"); vazio vira nulo. */
const decimal = (v: string | undefined | null): string | null => {
  const s = (v ?? '').trim();
  return s ? toDecimal(s) : null;
};

const withoutFile = (fd: FormData) => {
  const values = formValues(fd);
  delete values.arquivo;
  return values;
};

const goChange = (id: string, ok: string, warnings?: string[]): never => {
  revalidatePath(`/contratos/alteracoes/${id}`);
  revalidatePath('/contratos/alteracoes');
  redirect(withWarnings(`/contratos/alteracoes/${id}?ok=${ok}`, warnings));
};

const goInstrument = (id: string, ok: string, warnings?: string[]): never => {
  revalidatePath(`/contratos/instrumentos/${id}`);
  revalidatePath('/contratos/alteracoes');
  redirect(withWarnings(`/contratos/instrumentos/${id}?ok=${ok}`, warnings));
};

/** Envia o arquivo como documento do contrato e devolve o id (o mesmo cadastro da aba Documentos). */
async function uploadDocument(
  contractId: string,
  file: File,
  meta: {
    kind: ContractDocumentKind;
    title: string;
    documentDate?: string | null;
    changeId?: string | null;
    stage?: string | null;
  },
): Promise<string> {
  const multipart = new FormData();
  multipart.set('dados', JSON.stringify(meta));
  multipart.set('arquivo', file, file.name);
  const r = await api<{ id: string }>(`/v1/contracts/${enc(contractId)}/documents`, {
    method: 'POST',
    body: multipart,
  });
  return r.id;
}

const fileOf = (fd: FormData, key = 'arquivo'): File | null => {
  const f = fd.get(key);
  return f instanceof File && f.size > 0 ? f : null;
};

// ------------------------------------------------------------------------- pedido

interface LineDraft {
  nature?: string;
  direction?: string;
  contractItemId?: string;
  newItemDescription?: string;
  newItemUnit?: string;
  quantityDelta?: string;
  unitPriceAfter?: string;
  termEndsAfter?: string;
  clauseReference?: string;
  textBefore?: string;
  textAfter?: string;
  description?: string;
  effectsOn?: string;
  requestedAmount?: string;
  cadastralField?: string;
  commitmentId?: string;
}

const blank = (v: string | undefined) => (v ?? '').trim() || null;

/** Linhas do editor (JSON) no formato da API; o sinal da quantidade segue o sentido escolhido. */
function linesFromJson(raw: string): ChangeLineInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return (parsed as LineDraft[])
    .filter((l) => l.nature)
    .map((l) => {
      let qty = decimal(l.quantityDelta);
      if (qty && l.direction) {
        const abs = qty.replace(/^-/, '');
        qty = l.direction === 'supressao' ? `-${abs}` : abs;
      }
      return {
        nature: l.nature as ChangeLineInput['nature'],
        direction: (blank(l.direction) as ChangeLineInput['direction']) ?? null,
        contractItemId: blank(l.contractItemId),
        newItemDescription: blank(l.newItemDescription),
        newItemUnit: blank(l.newItemUnit),
        quantityDelta: qty,
        unitPriceAfter: decimal(l.unitPriceAfter),
        termEndsAfter: blank(l.termEndsAfter),
        clauseReference: blank(l.clauseReference),
        textBefore: blank(l.textBefore),
        textAfter: blank(l.textAfter),
        description: blank(l.description),
        effectsOn: blank(l.effectsOn),
        requestedAmount: decimal(l.requestedAmount),
        cadastralField:
          l.nature === 'cadastral'
            ? ((blank(l.cadastralField) as ChangeLineInput['cadastralField']) ?? null)
            : null,
        commitmentId:
          l.nature === 'cadastral' && l.cadastralField === 'empenho' ? blank(l.commitmentId) : null,
      };
    });
}

/** Erros das linhas chegam como `lines.0.campo`; o formulário mostra no editor. */
function lineErrors(error: unknown, fd: FormData): FormState {
  const s = stateFromError(error, formValues(fd));
  const p = (error as { problem?: { errors?: { field: string; message: string }[] } }).problem;
  const byLine: Record<string, string> = {};
  for (const e of p?.errors ?? []) {
    const m = /^lines\.(\d+)\.?(.*)$/.exec(e.field);
    if (m) byLine[`line.${m[1]}${m[2] ? `.${m[2]}` : ''}`] ??= e.message;
  }
  return { ...s, fieldErrors: { ...s.fieldErrors, ...byLine } };
}

/** Registro do pedido de alteração, com as alterações identificadas. */
export async function createChange(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  let r: ChangeWriteResult;
  try {
    r = await api<ChangeWriteResult>(`/v1/contracts/${enc(contractId)}/changes`, {
      method: 'POST',
      body: JSON.stringify({
        changeTypeId: text(fd, 'changeTypeId'),
        origin: orNull(fd, 'origin'),
        initiative: text(fd, 'initiative') || undefined,
        legalBasis: orNull(fd, 'legalBasis'),
        description: text(fd, 'description'),
        justification: text(fd, 'justification'),
        facts: orNull(fd, 'facts'),
        eventsStartOn: orNull(fd, 'eventsStartOn'),
        eventsEndOn: orNull(fd, 'eventsEndOn'),
        requestedOn: text(fd, 'requestedOn'),
        orgUnitId: orNull(fd, 'orgUnitId'),
        plannedInstrument: text(fd, 'plannedInstrument') || undefined,
        instrumentChoiceReason: orNull(fd, 'instrumentChoiceReason'),
        limitScope: text(fd, 'limitScope') || undefined,
        requestedAmount: money(fd, 'requestedAmount'),
        lines: linesFromJson(text(fd, 'lines')),
      }),
    });
  } catch (error) {
    return lineErrors(error, fd);
  }
  revalidatePath(`/contratos/${contractId}`);
  return goChange(r.id, 'criado', r.warnings);
}

/** Edição do pedido aberto (dados e alterações identificadas). */
export async function updateChange(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  let r: ChangeWriteResult;
  try {
    r = await api<ChangeWriteResult>(`/v1/contract-changes/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        origin: orNull(fd, 'origin'),
        initiative: text(fd, 'initiative') || undefined,
        legalBasis: orNull(fd, 'legalBasis'),
        description: text(fd, 'description'),
        justification: text(fd, 'justification'),
        facts: orNull(fd, 'facts'),
        eventsStartOn: orNull(fd, 'eventsStartOn'),
        eventsEndOn: orNull(fd, 'eventsEndOn'),
        requestedOn: text(fd, 'requestedOn'),
        orgUnitId: orNull(fd, 'orgUnitId'),
        plannedInstrument: text(fd, 'plannedInstrument') || undefined,
        instrumentChoiceReason: orNull(fd, 'instrumentChoiceReason'),
        limitScope: text(fd, 'limitScope') || undefined,
        requestedAmount: money(fd, 'requestedAmount'),
        lines: linesFromJson(text(fd, 'lines')),
      }),
    });
  } catch (error) {
    return lineErrors(error, fd);
  }
  return goChange(id, 'salvo', r.warnings);
}

const OPINION_DOCUMENT: Record<string, ContractDocumentKind> = {
  documental: 'outro',
  gestor: 'justificativa',
  tecnica: 'parecer_tecnico',
  financeira: 'manifestacao_financeira',
  juridica: 'parecer_juridico',
};

/** Tramitação do pedido: instrução, encaminhamento, manifestação, decisão, cancelamento. */
export async function changeStep(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const action = text(fd, 'action');
  const body: Record<string, unknown> = { action, text: text(fd, 'text') };
  let r: ChangeWriteResult;
  try {
    if (action === 'encaminhar' || action === 'devolver') body.stepCode = text(fd, 'stepCode');
    if (action === 'encaminhar' || action === 'solicitar_documentos') {
      body.dueOn = orNull(fd, 'dueOn');
    }
    if (action === 'manifestar') {
      body.opinionKind = text(fd, 'opinionKind');
      const file = fileOf(fd);
      if (file) {
        body.documentId = await uploadDocument(text(fd, 'contractId'), file, {
          kind: OPINION_DOCUMENT[text(fd, 'opinionKind')] ?? 'outro',
          title: text(fd, 'documentTitle').trim() || `Manifestação do pedido ${text(fd, 'label')}`,
          changeId: id,
        });
      }
    }
    if (action === 'decidir') {
      body.decision = text(fd, 'decision');
      body.authorizedOn = orNull(fd, 'authorizedOn');
      body.analyzedAmount = money(fd, 'analyzedAmount');
      body.approvedAmount = money(fd, 'approvedAmount');
      body.lines = fd
        .getAll('lineId')
        .filter((v): v is string => typeof v === 'string')
        .map((lineId) => ({
          id: lineId,
          approvedAmount: money(fd, `approvedAmount.${lineId}`),
          approvedQuantityDelta: decimal(text(fd, `approvedQuantityDelta.${lineId}`)),
          approvedUnitPrice: decimal(text(fd, `approvedUnitPrice.${lineId}`)),
          approvedTermEnds: orNull(fd, `approvedTermEnds.${lineId}`),
        }));
    }
    r = await api<ChangeWriteResult>(`/v1/contract-changes/${enc(id)}/actions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    return stateFromError(error, withoutFile(fd));
  }
  return goChange(id, action, r.warnings);
}

/** Documento anexado ao pedido (fica também na aba Documentos do contrato). */
export async function attachChangeDocument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const file = fileOf(fd);
  if (!file) {
    return {
      message: 'Revise os campos destacados.',
      fieldErrors: { arquivo: 'escolha o arquivo' },
      values: withoutFile(fd),
    };
  }
  try {
    await uploadDocument(text(fd, 'contractId'), file, {
      kind: text(fd, 'kind') as ContractDocumentKind,
      title: text(fd, 'title'),
      documentDate: orNull(fd, 'documentDate'),
      changeId: id,
    });
  } catch (error) {
    return stateFromError(error, withoutFile(fd));
  }
  return goChange(id, 'documento');
}

// ------------------------------------------------------------------------ minutas

/** Pede o PDF da minuta (pedido ou instrumento) e volta para a tela da minuta. */
export async function requestDraft(_prev: FormState, fd: FormData): Promise<FormState> {
  const target = text(fd, 'target');
  const id = text(fd, 'id');
  const kind = orNull(fd, 'kind');
  const templateId = orNull(fd, 'templateId');
  const path = target === 'instrumento' ? 'instruments' : 'contract-changes';
  let r: ChangeReportSummary;
  try {
    r = await api<ChangeReportSummary>(`/v1/${path}/${enc(id)}/draft`, {
      method: 'POST',
      body: JSON.stringify({ templateId, ...(target === 'pedido' ? { kind } : {}) }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  const q = new URLSearchParams({ [target]: id, ok: 'pedida', relatorio: r.id });
  if (kind) q.set('tipo', kind);
  if (templateId) q.set('modelo', templateId);
  redirect(`/contratos/alteracoes/minuta?${q}`);
}

// -------------------------------------------------------------------- instrumento

/** Termo aditivo, apostila ou registro reunindo pedidos deferidos do mesmo contrato. */
export async function createInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  let r: { id: string; warnings: string[] };
  try {
    r = await api<{ id: string; warnings: string[] }>(
      `/v1/contracts/${enc(contractId)}/instruments`,
      {
        method: 'POST',
        body: JSON.stringify({
          kind: text(fd, 'kind'),
          summary: orNull(fd, 'summary'),
          legalBasis: orNull(fd, 'legalBasis'),
          effectsStartOn: text(fd, 'effectsStartOn'),
          publicationRequired: checked(fd, 'publicationRequired'),
          changeIds: fd.getAll('changeIds').filter((v): v is string => typeof v === 'string'),
        }),
      },
    );
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  return goInstrument(r.id, 'criado', r.warnings);
}

/** Dados do instrumento em preparação. */
export async function updateInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/instruments/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        summary: orNull(fd, 'summary'),
        legalBasis: orNull(fd, 'legalBasis'),
        effectsStartOn: text(fd, 'effectsStartOn') || undefined,
        publicationRequired: checked(fd, 'publicationRequired'),
      }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInstrument(id, 'salvo');
}

/** Data de assinatura e, se enviado, o arquivo assinado (vira documento do contrato). */
export async function signInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const file = fileOf(fd);
  try {
    const signedDocumentId = file
      ? await uploadDocument(text(fd, 'contractId'), file, {
          kind: (text(fd, 'documentKind') || 'outro') as ContractDocumentKind,
          title: text(fd, 'label') || 'Instrumento assinado',
          documentDate: orNull(fd, 'signedOn'),
          stage: 'assinado',
        })
      : undefined;
    await api(`/v1/instruments/${enc(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        signedOn: orNull(fd, 'signedOn'),
        ...(signedDocumentId ? { signedDocumentId } : {}),
      }),
    });
  } catch (error) {
    return stateFromError(error, withoutFile(fd));
  }
  return goInstrument(id, 'assinado');
}

/** Formalização: grava os livros de vigência, itens e valores do contrato. */
export async function formalizeInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const reason = text(fd, 'limitOverrideReason').trim();
  let r: { warnings?: string[] };
  try {
    r = await api<{ warnings?: string[] }>(`/v1/instruments/${enc(id)}/formalize`, {
      method: 'POST',
      body: JSON.stringify(reason ? { limitOverrideReason: reason } : {}),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${text(fd, 'contractId')}`);
  return goInstrument(id, 'formalizado', r?.warnings);
}

/** Publicação (art. 94), com o comprovante opcional. */
export async function publishInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  const file = fileOf(fd);
  try {
    const publicationDocumentId = file
      ? await uploadDocument(text(fd, 'contractId'), file, {
          kind: 'publicacao',
          title: `Publicação do ${text(fd, 'label') || 'instrumento'}`,
          documentDate: orNull(fd, 'publishedOn'),
          stage: 'publicado',
        })
      : null;
    await api(`/v1/instruments/${enc(id)}/publication`, {
      method: 'POST',
      body: JSON.stringify({
        publishedOn: text(fd, 'publishedOn'),
        publicationReference: text(fd, 'publicationReference'),
        publicationDocumentId,
      }),
    });
  } catch (error) {
    return stateFromError(error, withoutFile(fd));
  }
  return goInstrument(id, 'publicado');
}

export async function cancelInstrument(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = text(fd, 'id');
  try {
    await api(`/v1/instruments/${enc(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  return goInstrument(id, 'cancelado');
}

// ------------------------------------------------------------------------ contrato

/** Correção do último lançamento de vigência (erro de registro). */
export async function correctTerm(_prev: FormState, fd: FormData): Promise<FormState> {
  const contractId = text(fd, 'contractId');
  try {
    await api(`/v1/contracts/${enc(contractId)}/terms/corrections`, {
      method: 'POST',
      body: JSON.stringify({ endsOn: text(fd, 'endsOn'), reason: text(fd, 'reason') }),
    });
  } catch (error) {
    return stateFromError(error, formValues(fd));
  }
  revalidatePath(`/contratos/${contractId}`);
  redirect(`/contratos/${contractId}?aba=alteracoes&ok=vigencia_corrigida`);
}
