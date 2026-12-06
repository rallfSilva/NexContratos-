/**
 * PNCP simulado para testes automatizados (identificado como simulação no relatório). Atende os
 * caminhos usados pelo NexContratos com o formato do Manual 2.6: login com token no cabeçalho,
 * usuário com entes autorizados, domínios, inclusão com `201` e `Location`, documentos, termos,
 * instrumentos de cobrança, atas, retificação, exclusão com justificativa e consultas.
 *
 * Cada chamada pode ser forçada a falhar (`failNext`): resposta HTTP de erro, conexão recusada
 * (antes do envio) ou tempo esgotado depois de gravar (o registro existe, mas a resposta não
 * chega), que é o caso que não pode duplicar.
 */

export interface FakePncpRecord {
  kind: 'contrato' | 'termo' | 'arquivo' | 'instrumento' | 'ata';
  cnpj: string;
  year: number;
  sequence: number;
  parent?: string;
  body: Record<string, unknown>;
  deleted?: string;
  rectifications: { justificativa?: string; body: unknown }[];
}

type Failure =
  | { type: 'status'; status: number; body?: unknown }
  | { type: 'refused' }
  | { type: 'timeout_after_write' };

export interface FakePncpOptions {
  credentials?: { login: string; password: string };
  entes?: string[];
}

export class FakePncp {
  readonly calls: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body: unknown;
  }[] = [];
  readonly records = new Map<string, FakePncpRecord>();
  readonly purchases = new Map<string, Record<string, unknown>>();
  entes: string[];
  credentials: { login: string; password: string };
  private failures: { match: RegExp; failure: Failure }[] = [];
  private seq = new Map<string, number>();
  private tokenCounter = 0;
  private validTokens = new Set<string>();

  constructor(options: FakePncpOptions = {}) {
    this.credentials = options.credentials ?? {
      login: 'plataforma',
      password: 'senha-de-teste-123456',
    };
    this.entes = options.entes ?? [];
  }

  /** Faz a próxima chamada cujo `MÉTODO caminho` casar falhar do jeito indicado. */
  failNext(match: RegExp, failure: Failure): void {
    this.failures.push({ match, failure });
  }

  /** Contrato publicado por outro sistema (para testar consulta e importação). */
  addContract(cnpj: string, year: number, body: Record<string, unknown>): number {
    const sequence = this.next(`contrato:${cnpj}:${year}`);
    this.records.set(`contrato:${cnpj}/${year}/${sequence}`, {
      kind: 'contrato',
      cnpj,
      year,
      sequence,
      body: { anoContrato: year, ...body },
      rectifications: [],
    });
    return sequence;
  }

  /** Contratação publicada (para vincular contratos e incluir atas). */
  addPurchase(
    cnpj: string,
    year: number,
    sequence: number,
    data: Record<string, unknown> = {},
  ): void {
    this.purchases.set(`${cnpj}/${year}/${sequence}`, {
      numeroControlePNCP: `${cnpj}-1-${String(sequence).padStart(6, '0')}/${year}`,
      anoCompra: year,
      sequencialCompra: sequence,
      orgaoEntidade: { cnpj, razaoSocial: 'Órgão simulado' },
      srp: false,
      modalidadeId: 6,
      modalidadeNome: 'Pregão - Eletrônico',
      objetoCompra: 'Objeto simulado',
      processo: '1/2026',
      ...data,
    });
  }

  private next(key: string): number {
    const n = (this.seq.get(key) ?? 0) + 1;
    this.seq.set(key, n);
    return n;
  }

  readonly fetch = async (input: string, init: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/(pncp|consulta)/, '');
    const headers = Object.fromEntries(
      Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    let body: unknown = null;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    else if (init.body instanceof FormData) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of init.body.entries())
        out[k] = typeof v === 'string' ? v : `<arquivo ${(v as File).name}>`;
      body = out;
    }
    this.calls.push({ method, path: `${path}${url.search}`, headers, body });
    const key = `${method} ${path}`;
    const fi = this.failures.findIndex((f) => f.match.test(key));
    const failure = fi >= 0 ? this.failures.splice(fi, 1)[0]!.failure : null;
    if (failure?.type === 'refused') {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }
    if (failure?.type === 'status') {
      return json(failure.status, failure.body ?? { message: `erro simulado ${failure.status}` });
    }
    const response = this.route(method, path, url, headers, body);
    if (failure?.type === 'timeout_after_write') {
      // O registro foi gravado, mas a resposta nunca chega: espera o cliente desistir.
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return response;
  };

  private authorized(headers: Record<string, string>): boolean {
    const token = (headers['authorization'] ?? '').replace(/^Bearer\s+/i, '');
    return this.validTokens.has(token);
  }

  /** Invalida os tokens emitidos (simula a expiração de 1 hora). */
  expireTokens(): void {
    this.validTokens.clear();
  }

  private route(
    method: string,
    path: string,
    url: URL,
    headers: Record<string, string>,
    body: unknown,
  ): Response {
    if (method === 'POST' && path === '/v1/usuarios/login') {
      const b = body as { login?: string; senha?: string };
      if (b.login !== this.credentials.login || b.senha !== this.credentials.password) {
        return json(401, { message: 'Usuário ou senha inválidos' });
      }
      const token = `tok-${++this.tokenCounter}`;
      this.validTokens.add(token);
      return new Response(null, { status: 200, headers: { authorization: `Bearer ${token}` } });
    }
    if (
      method === 'GET' &&
      /^\/v1\/(modalidades|amparos-legais|tipos-contratos|tipos-documentos|tipos-instrumentos-cobranca)$/.test(
        path,
      )
    ) {
      return json(200, [
        { id: 1, nome: 'Valor 1', statusAtivo: true },
        { id: 2, nome: 'Valor 2', statusAtivo: true },
      ]);
    }
    if (method === 'GET' && path.startsWith('/v1/contratacoes/publicacao')) {
      return json(200, {
        data: [...this.purchases.values()],
        totalRegistros: this.purchases.size,
        totalPaginas: 1,
        numeroPagina: 1,
      });
    }
    if (
      method === 'GET' &&
      path === '/v1/contratos' &&
      url.hostname === 'pncp.gov.br' &&
      url.pathname.startsWith('/api/consulta')
    ) {
      const data = [...this.records.values()]
        .filter((r) => r.kind === 'contrato' && !r.deleted)
        .filter(
          (r) => !url.searchParams.get('cnpjOrgao') || r.cnpj === url.searchParams.get('cnpjOrgao'),
        )
        .map((r) => this.contractView(r));
      return json(200, { data, totalRegistros: data.length, totalPaginas: 1, numeroPagina: 1 });
    }
    const purchase = path.match(/^\/v1\/orgaos\/([0-9A-Z]{14})\/compras\/(\d+)\/(\d+)$/);
    if (method === 'GET' && purchase) {
      const p = this.purchases.get(`${purchase[1]}/${purchase[2]}/${purchase[3]}`);
      return p ? json(200, p) : json(404, { message: 'Contratação não encontrada' });
    }
    const byPurchase = path.match(
      /^\/v1\/orgaos\/([0-9A-Z]{14})\/contratos\/contratacao\/(\d+)\/(\d+)$/,
    );
    if (method === 'GET' && byPurchase) {
      const list = [...this.records.values()].filter(
        (r) =>
          r.kind === 'contrato' &&
          !r.deleted &&
          r.body.cnpjCompra === byPurchase[1] &&
          Number(r.body.anoCompra) === Number(byPurchase[2]) &&
          Number(r.body.sequencialCompra) === Number(byPurchase[3]),
      );
      return json(
        200,
        list.map((r) => this.contractView(r)),
      );
    }

    // Consulta de um contrato: pública, como no portal.
    const single = path.match(/^\/v1\/orgaos\/([0-9A-Z]{14})\/contratos\/(\d+)\/(\d+)$/);
    if (method === 'GET' && single) {
      const rec = this.records.get(
        `contrato:${single[1]}/${Number(single[2])}/${Number(single[3])}`,
      );
      return rec && !rec.deleted
        ? json(200, this.contractView(rec))
        : json(404, { message: 'Contrato não encontrado' });
    }

    if (!this.authorized(headers)) return json(401, { message: 'Token inválido ou expirado' });

    if (method === 'GET' && path === '/v1/usuarios') {
      return json(200, [
        {
          id: 1,
          login: this.credentials.login,
          entesAutorizados: this.entes.map((cnpj) => ({ cnpj, razaoSocial: `Ente ${cnpj}` })),
        },
      ]);
    }

    const orgPath = path.match(/^\/v1\/orgaos\/([0-9A-Z]{14})(\/.*)$/);
    if (!orgPath) return json(404, { message: 'caminho desconhecido no simulador' });
    const cnpj = orgPath[1]!;
    const rest = orgPath[2]!;
    if (!this.entes.includes(cnpj))
      return json(422, { message: `Ente ${cnpj} não autorizado para o usuário` });

    if (method === 'POST' && rest === '/contratos') {
      const b = body as Record<string, unknown>;
      const year = Number(b.anoContrato);
      const p = this.purchases.get(`${b.cnpjCompra}/${b.anoCompra}/${b.sequencialCompra}`);
      if (!p) return json(422, { message: 'Contratação não encontrada no PNCP' });
      const sequence = this.next(`contrato:${cnpj}:${year}`);
      this.records.set(`contrato:${cnpj}/${year}/${sequence}`, {
        kind: 'contrato',
        cnpj,
        year,
        sequence,
        body: b,
        rectifications: [],
      });
      return created(`/v1/orgaos/${cnpj}/contratos/${year}/${sequence}`);
    }
    const contract = rest.match(/^\/contratos\/(\d+)\/(\d+)(\/.*)?$/);
    if (contract) {
      const year = Number(contract[1]);
      const sequence = Number(contract[2]);
      const ckey = `contrato:${cnpj}/${year}/${sequence}`;
      const rec = this.records.get(ckey);
      if (!rec || rec.deleted) return json(404, { message: 'Contrato não encontrado' });
      const sub = contract[3] ?? '';
      if (sub === '' && method === 'GET') return json(200, this.contractView(rec));
      if (sub === '' && (method === 'PUT' || method === 'PATCH')) {
        const b = body as Record<string, unknown>;
        if (!b.justificativa) return json(422, { message: 'justificativa obrigatória' });
        rec.rectifications.push({ justificativa: String(b.justificativa), body: b });
        rec.body = method === 'PUT' ? b : { ...rec.body, ...b };
        return created(`/v1/orgaos/${cnpj}/contratos/${year}/${sequence}`);
      }
      if (sub === '' && method === 'DELETE') {
        const b = body as { justificativa?: string };
        const activeTerms = [...this.records.values()].some(
          (r) => r.kind === 'termo' && r.parent === ckey && !r.deleted,
        );
        if (activeTerms) return json(422, { message: 'Contrato possui termo ativo' });
        if (!b?.justificativa || b.justificativa.length > 255)
          return json(422, { message: 'justificativa inválida' });
        rec.deleted = b.justificativa;
        return json(200, null);
      }
      const childKinds: Record<string, FakePncpRecord['kind']> = {
        termos: 'termo',
        arquivos: 'arquivo',
        instrumentocobranca: 'instrumento',
      };
      const child = sub.match(
        /^\/(termos|arquivos|instrumentocobranca)(?:\/(\d+))?(?:\/arquivos)?$/,
      );
      if (child) {
        const kind = childKinds[child[1]!]!;
        if (method === 'POST' && !child[2]) {
          if (
            kind === 'arquivo' &&
            (!headers['titulo-documento'] || !headers['tipo-documento-id'])
          ) {
            return json(422, { message: 'Titulo-Documento e Tipo-Documento-Id são obrigatórios' });
          }
          const n = this.next(`${kind}:${ckey}`);
          this.records.set(`${kind}:${ckey}/${n}`, {
            kind,
            cnpj,
            year,
            sequence: n,
            parent: ckey,
            body: (body as Record<string, unknown>) ?? {},
            rectifications: [],
          });
          return created(`/v1/orgaos/${cnpj}/contratos/${year}/${sequence}/${child[1]}/${n}`);
        }
        if (method === 'GET' && !child[2]) {
          return json(
            200,
            [...this.records.values()]
              .filter((r) => r.kind === kind && r.parent === ckey && !r.deleted)
              .map((r) => ({ sequencial: r.sequence, ...r.body })),
          );
        }
        const target = this.records.get(`${kind}:${ckey}/${child[2]}`);
        if (!target || target.deleted) return json(404, { message: 'não encontrado' });
        if (method === 'DELETE') {
          target.deleted = String((body as { justificativa?: string })?.justificativa ?? '');
          return json(200, null);
        }
        if (method === 'PUT' || method === 'PATCH') {
          target.rectifications.push({ body });
          target.body = { ...target.body, ...(body as Record<string, unknown>) };
          return created(
            `/v1/orgaos/${cnpj}/contratos/${year}/${sequence}/${child[1]}/${child[2]}`,
          );
        }
        if (method === 'GET') return json(200, { sequencial: target.sequence, ...target.body });
      }
    }
    const ata = rest.match(/^\/compras\/(\d+)\/(\d+)\/atas(?:\/(\d+))?$/);
    if (ata) {
      const pkey = `${cnpj}/${ata[1]}/${ata[2]}`;
      if (!this.purchases.has(pkey)) return json(422, { message: 'Contratação não encontrada' });
      if (method === 'POST' && !ata[3]) {
        const n = this.next(`ata:${pkey}`);
        const meta = (body as { ata?: string })?.ata;
        this.records.set(`ata:${pkey}/${n}`, {
          kind: 'ata',
          cnpj,
          year: Number(ata[1]),
          sequence: Number(ata[2]),
          body: meta ? (JSON.parse(meta) as Record<string, unknown>) : {},
          rectifications: [],
        });
        return created(`/v1/orgaos/${cnpj}/compras/${ata[1]}/${ata[2]}/atas/${n}`);
      }
      if (method === 'GET' && !ata[3]) {
        return json(
          200,
          [...this.records.entries()]
            .filter(([k, r]) => k.startsWith(`ata:${pkey}/`) && !r.deleted)
            .map(([k, r]) => ({ sequencialAta: Number(k.split('/').pop()), ...r.body })),
        );
      }
    }
    return json(404, { message: `caminho desconhecido no simulador: ${method} ${path}` });
  }

  private contractView(r: FakePncpRecord): Record<string, unknown> {
    return {
      ...r.body,
      numeroControlePNCP: `${r.cnpj}-2-${String(r.sequence).padStart(6, '0')}/${r.year}`,
      sequencialContrato: r.sequence,
      anoContrato: r.year,
      orgaoEntidade: { cnpj: r.cnpj },
    };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? {} : { 'content-type': 'application/json' },
  });
}

function created(path: string): Response {
  return new Response(null, {
    status: 201,
    headers: { location: `https://treina.pncp.gov.br/api/pncp${path}` },
  });
}
