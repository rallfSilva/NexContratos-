'use client';

import {
  AI_SOURCE_TYPE_LABELS,
  type AiMessageView,
  type AiSource,
  type AiStreamEvent,
} from '@nexmind/contracts';
import { Badge, Button, inputClass } from '@nexmind/ui';
import Link from 'next/link';
import { type FormEvent, Fragment, useRef, useState } from 'react';

const TOOL_LABELS: Record<string, string> = {
  buscar_contratos: 'contratos',
  resumo_contrato: 'dados do contrato',
  ocorrencias_abertas: 'ocorrências',
  notas_em_analise: 'notas fiscais',
  certidoes_a_vencer: 'certidões',
  alteracoes_contrato: 'alterações',
  saldo_atas: 'atas',
  minhas_tarefas: 'suas tarefas',
  buscar_documentos: 'documentos',
};

const page = (s: AiSource) =>
  s.pageStart
    ? s.pageEnd && s.pageEnd !== s.pageStart
      ? `, pp. ${s.pageStart}–${s.pageEnd}`
      : `, p. ${s.pageStart}`
    : '';

/** Texto da resposta, sem HTML: as citações [F1] viram marcas que apontam para as fontes. */
function AnswerText({
  text,
  sources,
  idPrefix,
}: {
  text: string;
  sources: AiSource[];
  idPrefix: string;
}) {
  const known = new Set(sources.map((s) => s.ref));
  const parts = text.split(/(\[F\d+(?:\s*,\s*F\d+)*\])/g);
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed">
      {parts.map((part, i) => {
        const m = part.match(/^\[(F\d+(?:\s*,\s*F\d+)*)\]$/);
        if (!m) return <Fragment key={i}>{part}</Fragment>;
        return (
          <sup key={i} className="ml-0.5 text-xs">
            {m[1]!.split(',').map((ref, j) => {
              const r = ref.trim();
              return known.has(r) ? (
                <a
                  key={j}
                  href={`#${idPrefix}-${r}`}
                  className="mr-0.5 text-primary hover:underline"
                >
                  {r}
                </a>
              ) : null;
            })}
          </sup>
        );
      })}
    </p>
  );
}

function Message({
  m,
  onFeedback,
}: {
  m: AiMessageView;
  onFeedback?: (m: AiMessageView, value: 'ajudou' | 'nao_ajudou', reason?: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  if (m.role === 'pessoa') {
    return (
      <div className="ml-auto max-w-[85%] rounded-lg bg-primary-soft px-4 py-2 text-sm">
        <p className="whitespace-pre-wrap">{m.content}</p>
      </div>
    );
  }
  return (
    <article className="max-w-[95%] space-y-3 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">Gerado com IA</Badge>
        {m.status !== 'ok' ? <Badge tone="warn">Sem resposta</Badge> : null}
        {m.flags.removedCitations ? <Badge tone="warn">Citação sem fonte removida</Badge> : null}
        {m.flags.noSources ? <Badge tone="warn">Resposta sem fonte citada: confira</Badge> : null}
      </div>
      <AnswerText text={m.content} sources={m.sources} idPrefix={m.id} />
      {m.sources.length ? (
        <div>
          <p className="text-xs font-medium text-fg-muted">Fontes</p>
          <ol className="mt-1 space-y-1 text-xs">
            {m.sources.map((s) => (
              <li key={s.ref} id={`${m.id}-${s.ref}`}>
                <span className="font-medium">{s.ref}</span> · {AI_SOURCE_TYPE_LABELS[s.type]}:{' '}
                {s.href ? (
                  <Link href={s.href} className="text-primary hover:underline">
                    {s.label}
                    {page(s)}
                  </Link>
                ) : (
                  `${s.label}${page(s)}`
                )}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {m.tools.length ? (
        <p className="text-xs text-fg-subtle">
          Consultou: {[...new Set(m.tools.map((t) => TOOL_LABELS[t.name] ?? t.name))].join(', ')}.
        </p>
      ) : null}
      {m.status === 'ok' && onFeedback ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            className="text-fg-muted hover:text-fg"
            onClick={() => void navigator.clipboard.writeText(m.content)}
          >
            Copiar
          </button>
          {m.feedback ? (
            <span className="text-fg-muted">
              {m.feedback === 'ajudou' ? 'Obrigado pela avaliação.' : 'Avaliação registrada.'}
            </span>
          ) : asking ? (
            <span className="flex flex-wrap items-center gap-2">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                placeholder="O que faltou ou estava errado?"
                className={`${inputClass} h-8 w-64`}
                aria-label="Motivo"
              />
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => onFeedback(m, 'nao_ajudou', reason)}
              >
                Enviar
              </button>
            </span>
          ) : (
            <>
              <button
                type="button"
                className="text-fg-muted hover:text-fg"
                onClick={() => onFeedback(m, 'ajudou')}
              >
                Ajudou
              </button>
              <button
                type="button"
                className="text-fg-muted hover:text-fg"
                onClick={() => setAsking(true)}
              >
                Não ajudou
              </button>
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}

/**
 * Conversa com o assistente: envia a pergunta, mostra a resposta chegando e troca pelo texto
 * conferido no fim (com as fontes). Nada de HTML vindo do modelo é renderizado.
 */
export function AssistantChat({
  conversationId,
  initial,
  feedback,
}: {
  conversationId: string;
  initial: AiMessageView[];
  feedback: (
    conversationId: string,
    messageId: string,
    value: 'ajudou' | 'nao_ajudou',
    reason?: string,
  ) => Promise<boolean>;
}) {
  const [messages, setMessages] = useState(initial);
  const [question, setQuestion] = useState('');
  const [partial, setPartial] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2 || busy) return;
    setBusy(true);
    setError(null);
    setPartial('');
    setStatus('Pensando…');
    const mine: AiMessageView = {
      id: `local-${Date.now()}`,
      role: 'pessoa',
      content: q,
      status: 'ok',
      sources: [],
      tools: [],
      flags: {},
      feedback: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, mine]);
    setQuestion('');
    try {
      const res = await fetch(`/inteligencia/nexmind-ai/${conversationId}/perguntar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: q }),
      });
      if (!res.ok || !res.body) {
        const p = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(p?.detail ?? 'Não foi possível enviar a pergunta.');
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as AiStreamEvent;
          if (ev.type === 'texto') {
            setStatus(null);
            setPartial((p) => p + ev.delta);
          } else if (ev.type === 'consulta') {
            setPartial('');
            setStatus(`Consultando ${TOOL_LABELS[ev.tool] ?? 'os registros'}…`);
          } else if (ev.type === 'fim') {
            setMessages((m) => [...m, ev.message]);
            setPartial('');
          } else if (ev.type === 'erro') {
            if (ev.message) setMessages((m) => [...m, ev.message!]);
            else setError(ev.detail);
            setPartial('');
          }
          bottom.current?.scrollIntoView({ block: 'end' });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar a pergunta.');
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  async function onFeedback(m: AiMessageView, value: 'ajudou' | 'nao_ajudou', reason?: string) {
    if (await feedback(conversationId, m.id, value, reason)) {
      setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, feedback: value } : x)));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3" aria-live="polite">
        {messages.map((m) => (
          <Message key={m.id} m={m} onFeedback={onFeedback} />
        ))}
        {partial ? (
          <article className="max-w-[95%] rounded-lg border border-line bg-surface px-4 py-3">
            <p className="whitespace-pre-wrap text-sm text-fg-muted">{partial}</p>
          </article>
        ) : null}
        {status ? <p className="text-sm text-fg-muted">{status}</p> : null}
        {error ? (
          <p role="alert" className="text-sm text-critical-fg">
            {error}
          </p>
        ) : null}
        <div ref={bottom} />
      </div>
      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-line pt-4">
        <label htmlFor="pergunta" className="text-sm font-medium">
          Pergunta
        </label>
        <textarea
          id="pergunta"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={2_000}
          rows={3}
          className={inputClass}
          placeholder="Ex.: quais contratos vencem nos próximos 60 dias e têm ocorrência aberta?"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(e);
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-fg-subtle">
            A IA consulta só o que você pode ver e cita as fontes. Confira antes de usar.
          </p>
          <Button type="submit" disabled={busy || question.trim().length < 2}>
            {busy ? 'Respondendo…' : 'Perguntar'}
          </Button>
        </div>
      </form>
    </div>
  );
}
