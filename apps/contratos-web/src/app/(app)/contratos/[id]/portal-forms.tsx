'use client';

import { PORTAL_PROFILE_LABELS } from '@nexmind/contracts';
import { DatePicker, Select, Textarea } from '@nexmind/ui/next';
import { type DialogFieldKit, FormDialog } from '@/components/form-dialog';
import { FormField, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { grantPortalAccess, invitePortalContact, updatePortalGrant } from './portal-actions';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

function ReasonField({ kit }: { kit: DialogFieldKit }) {
  const id = kit.id('reason');
  return (
    <FormField
      label="Motivo"
      name={id}
      required
      error={kit.err('reason')}
      hint="Fica registrado na auditoria."
    >
      <Textarea
        id={id}
        name="reason"
        defaultValue={kit.v('reason')}
        {...invalid(id, kit.err('reason'))}
      />
    </FormField>
  );
}

/** Convida um contato do fornecedor (precisa de e-mail no cadastro). */
export function InviteDialog({
  contractId,
  contacts,
}: {
  contractId: string;
  contacts: { id: string; label: string }[];
}) {
  return (
    <FormDialog
      action={invitePortalContact as Action}
      title="Convidar representante da contratada"
      description="A pessoa recebe por e-mail o convite para criar a senha e o segundo fator. O convite sozinho não dá acesso a nenhum contrato: depois, conceda o acesso a este contrato."
      triggerLabel="Convidar contato"
      submitLabel="Enviar convite"
      hidden={{ contractId }}
    >
      {(kit) => (
        <FormField
          label="Contato do fornecedor"
          name={kit.id('contactId')}
          required
          error={kit.err('contactId')}
        >
          <Select id={kit.id('contactId')} name="contactId" defaultValue={kit.v('contactId')}>
            <option value="">Selecione</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </FormDialog>
  );
}

/** Concede o acesso deste contrato a uma conta do fornecedor. */
export function GrantDialog({
  contractId,
  accounts,
}: {
  contractId: string;
  accounts: { id: string; label: string }[];
}) {
  return (
    <FormDialog
      action={grantPortalAccess as Action}
      title="Conceder acesso a este contrato"
      description="Consulta vê o que for disponibilizado. Atuação também envia documentos, responde e se manifesta, sem aprovar nada."
      triggerLabel="Conceder acesso"
      triggerVariant="primary"
      submitLabel="Conceder"
      hidden={{ contractId }}
    >
      {(kit) => (
        <>
          <FormField
            label="Pessoa"
            name={kit.id('accountId')}
            required
            error={kit.err('accountId')}
          >
            <Select id={kit.id('accountId')} name="accountId" defaultValue={kit.v('accountId')}>
              <option value="">Selecione</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Perfil" name={kit.id('profile')} required error={kit.err('profile')}>
            <Select
              id={kit.id('profile')}
              name="profile"
              defaultValue={kit.v('profile', 'consulta')}
            >
              {Object.entries(PORTAL_PROFILE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            label="Válido até"
            name={kit.id('validUntil')}
            error={kit.err('validUntil')}
            hint="Em branco: enquanto o contrato der acesso (vigência mais os dias configurados)."
          >
            <DatePicker
              id={kit.id('validUntil')}
              name="validUntil"
              defaultValue={kit.v('validUntil')}
            />
          </FormField>
          <ReasonField kit={kit} />
        </>
      )}
    </FormDialog>
  );
}

export function UpdateGrantDialog({
  contractId,
  grant,
}: {
  contractId: string;
  grant: { id: string; profile: string; validUntil: string | null; accountName: string };
}) {
  return (
    <FormDialog
      action={updatePortalGrant as Action}
      title={`Alterar o acesso de ${grant.accountName}`}
      triggerLabel="Alterar"
      submitLabel="Salvar"
      hidden={{ contractId, id: grant.id }}
    >
      {(kit) => (
        <>
          <FormField label="Perfil" name={kit.id('profile')} required error={kit.err('profile')}>
            <Select
              id={kit.id('profile')}
              name="profile"
              defaultValue={kit.v('profile', grant.profile)}
            >
              {Object.entries(PORTAL_PROFILE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Válido até" name={kit.id('validUntil')} error={kit.err('validUntil')}>
            <DatePicker
              id={kit.id('validUntil')}
              name="validUntil"
              defaultValue={kit.v('validUntil', grant.validUntil)}
            />
          </FormField>
          <ReasonField kit={kit} />
        </>
      )}
    </FormDialog>
  );
}
