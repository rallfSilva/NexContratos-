'use client';

import { EVIDENCE_FORMATS } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { Textarea } from '@nexmind/ui/next';
import { useActionState, useId, useState } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/**
 * Envio de evidência: no celular abre a câmera. A localização só vai junto se a pessoa marcar
 * o consentimento; sem ele, a API retira a localização embutida na foto.
 */
export function EvidenceUpload({
  action,
  target,
  targetId,
  back,
  items = [],
}: {
  action: Action;
  /** Registro na API: inspections, occurrences, corrective-actions, communications, measurements. */
  target: string;
  targetId: string;
  /** Tela para onde voltar depois do envio. */
  back: string;
  /** Perguntas respondidas do roteiro (só em inspeções). */
  items?: { id: string; label: string }[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  const [consent, setConsent] = useState(false);
  const [point, setPoint] = useState<{ lat: number; lon: number; acc: number } | null>(null);
  const [geoMsg, setGeoMsg] = useState('');
  const toggle = (on: boolean) => {
    setConsent(on);
    setPoint(null);
    setGeoMsg('');
    if (!on) return;
    if (!('geolocation' in navigator)) {
      setGeoMsg('Este aparelho não informa a localização.');
      return;
    }
    setGeoMsg('Obtendo a localização…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy });
        setGeoMsg(`Localização obtida (precisão de ${Math.round(pos.coords.accuracy)} m).`);
      },
      () => setGeoMsg('Não foi possível obter a localização; a evidência vai sem ela.'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="targetId" value={targetId} />
      <input type="hidden" name="back" value={back} />
      {point ? (
        <>
          <input type="hidden" name="latitude" value={point.lat} />
          <input type="hidden" name="longitude" value={point.lon} />
          <input type="hidden" name="accuracyM" value={point.acc} />
        </>
      ) : null}
      <FormMessage message={state.message} />
      <FormField
        label="Foto ou arquivo"
        name={`${uid}-arquivo`}
        required
        error={err('arquivo')}
        hint={`${EVIDENCE_FORMATS}, até 25 MB.`}
      >
        <input
          id={`${uid}-arquivo`}
          name="arquivo"
          type="file"
          accept="image/*,application/pdf,.docx,.xlsx,.odt,.ods"
          className="block min-h-11 w-full text-sm"
          {...invalid(`${uid}-arquivo`, err('arquivo'))}
        />
      </FormField>
      <FormField label="Descrição" name={`${uid}-description`} error={err('description')}>
        <Textarea id={`${uid}-description`} name="description" rows={2} />
      </FormField>
      {items.length ? (
        <FormField
          label="Pergunta do roteiro"
          name={`${uid}-item`}
          error={err('checklistItemId')}
          hint="Opcional. A pergunta precisa já ter resposta."
        >
          <select
            id={`${uid}-item`}
            name="checklistItemId"
            className="block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
          >
            <option value="">Evidência geral da inspeção</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </select>
        </FormField>
      ) : null}
      <div className="rounded-lg border border-line p-3">
        <label className="flex min-h-11 items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="locationConsent"
            checked={consent}
            onChange={(e) => toggle(e.target.checked)}
            className="mt-1"
          />
          <span>
            Registrar a localização desta evidência.
            <span className="block text-xs text-fg-muted">
              Sem marcar, nenhuma localização é guardada, nem a que vem dentro da foto.
            </span>
          </span>
        </label>
        {geoMsg ? (
          <p role="status" className="mt-1 text-xs text-fg-muted">
            {geoMsg}
          </p>
        ) : null}
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Enviar evidência'}
        </Button>
      </div>
    </form>
  );
}
