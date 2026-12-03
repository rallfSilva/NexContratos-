import type { SupplierDetail } from '@nexmind/contracts';
import { api } from '@/lib/api';

/** Contatos que podem assinar ou responder pelo fornecedor. */
const KINDS: string[] = ['representante_legal', 'procurador', 'preposto'];

/**
 * Representantes do fornecedor para o cadastro do contrato. Repassa a API (que confere a
 * permissão e o órgão) sem expor o token ao navegador.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ items: [] }, { status: 404 });
  try {
    const s = await api<SupplierDetail>(`/v1/suppliers/${id}`);
    return Response.json(
      {
        items: s.contacts
          .filter((c) => KINDS.includes(c.kind))
          .map((c) => ({ id: c.id, name: c.name, jobTitle: c.jobTitle })),
      },
      { headers: { 'cache-control': 'private, no-store' } },
    );
  } catch {
    return Response.json({ items: [] }, { status: 502 });
  }
}
