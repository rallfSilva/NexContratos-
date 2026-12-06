import { describe, expect, it } from 'vitest';
import { HttpClient, HttpFailure, latin1Header, maskCpf, summarize } from '../integrations/http.js';
import {
  PncpAuthError,
  PncpClient,
  PncpCredentialMissing,
  parseDomain,
  parseUser,
  pncpErrorMessage,
} from './client.js';
import {
  parsePncpLocation,
  pncpAtaControlNumber,
  pncpContractControlNumber,
} from './environments.js';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
const fake = (handler: Handler) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetch, calls };
};

describe('cliente HTTP das integrações', () => {
  it('só fala com os hosts permitidos e por https', async () => {
    const { fetch, calls } = fake(() => new Response('ok'));
    const http = new HttpClient({ allowedHosts: ['pncp.gov.br'], timeoutMs: 1000, fetch });
    await expect(
      http.request({ method: 'GET', url: 'https://evil.example/x' }),
    ).rejects.toMatchObject({
      kind: 'blocked_host',
      phase: 'before_send',
    });
    await expect(
      http.request({ method: 'GET', url: 'http://pncp.gov.br/x' }),
    ).rejects.toBeInstanceOf(HttpFailure);
    await expect(
      http.request({ method: 'GET', url: 'https://user:pw@pncp.gov.br/x' }),
    ).rejects.toBeInstanceOf(HttpFailure);
    expect(calls).toHaveLength(0);
    const ok = await http.request({ method: 'GET', url: 'https://pncp.gov.br/x' });
    expect(ok.status).toBe(200);
  });

  it('classifica a falha: recusa de conexão é antes do envio; tempo esgotado é incerto', async () => {
    const refused = new HttpClient({
      allowedHosts: ['pncp.gov.br'],
      timeoutMs: 1000,
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      },
    });
    await expect(
      refused.request({ method: 'POST', url: 'https://pncp.gov.br/a' }),
    ).rejects.toMatchObject({
      phase: 'before_send',
      kind: 'network',
    });
    const reset = new HttpClient({
      allowedHosts: ['pncp.gov.br'],
      timeoutMs: 1000,
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      },
    });
    await expect(
      reset.request({ method: 'POST', url: 'https://pncp.gov.br/a' }),
    ).rejects.toMatchObject({
      phase: 'after_send',
    });
    const slow = new HttpClient({
      allowedHosts: ['pncp.gov.br'],
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    await expect(
      slow.request({ method: 'POST', url: 'https://pncp.gov.br/a' }),
    ).rejects.toMatchObject({
      phase: 'after_send',
      kind: 'timeout',
    });
  });

  it('respeita o limite de taxa por host', async () => {
    let clock = 0;
    const waits: number[] = [];
    const { fetch } = fake(() => new Response(''));
    const http = new HttpClient({
      allowedHosts: ['pncp.gov.br'],
      timeoutMs: 1000,
      ratePerSecond: 2,
      fetch,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    for (let i = 0; i < 3; i++) await http.request({ method: 'GET', url: 'https://pncp.gov.br/x' });
    expect(waits).toEqual([500, 500]);
  });

  it('resume sem segredos e com CPF mascarado', () => {
    expect(maskCpf('fornecedor 123.456.789-09 e CNPJ 00.000.000/0001-91')).toBe(
      'fornecedor ***.***.***-09 e CNPJ 00.000.000/0001-91',
    );
    expect(
      summarize({
        senha: 'x',
        login: 'plataforma',
        niFornecedor: '12345678909',
        objeto: 'a'.repeat(600),
      }),
    ).toMatchObject({ senha: '***', login: 'plataforma', niFornecedor: '***.***.***-09' });
  });

  it('cabeçalho em ISO-8859-1 mantém acentos e troca o que não cabe', () => {
    expect(latin1Header('Contrato nº 10 — Manutenção “predial”')).toBe(
      'Contrato nº 10 - Manutenção "predial"',
    );
    expect(latin1Header('Ofício\nção 🚀 ok', 10)).toBe('Ofício ção');
  });
});

describe('cliente do PNCP', () => {
  const cred = { login: 'plataforma', password: 'senha-de-teste-123456' };

  it('faz login, guarda o token e renova depois de um 401', async () => {
    let logins = 0;
    let first = true;
    const { fetch, calls } = fake((url) => {
      if (url.endsWith('/v1/usuarios/login')) {
        logins += 1;
        return new Response(null, {
          status: 200,
          headers: { Authorization: `Bearer tok-${logins}` },
        });
      }
      if (first) {
        first = false;
        return new Response('expirado', { status: 401 });
      }
      return new Response('', {
        status: 201,
        headers: {
          location: 'https://treina.pncp.gov.br/api/pncp/v1/orgaos/00000000000191/contratos/2026/7',
        },
      });
    });
    const client = new PncpClient({ credentials: () => cred, fetch });
    const { response } = await client.call(
      'treinamento',
      'POST',
      '/v1/orgaos/00000000000191/contratos',
      { json: {} },
    );
    expect(response.status).toBe(201);
    expect(logins).toBe(2);
    const auth = calls
      .filter((c) => !c.url.endsWith('/login'))
      .map((c) => (c.init.headers as Record<string, string>).authorization);
    expect(auth).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    await client.call('treinamento', 'GET', '/v1/x');
    expect(logins).toBe(2);
    // O corpo do login leva a senha, que nunca vai para o resumo do histórico.
    const loginBody = JSON.parse(String(calls[0]!.init.body));
    expect(loginBody).toEqual({ login: 'plataforma', senha: cred.password });
  });

  it('sem credencial não chama a API; login recusado vira erro de autenticação', async () => {
    const { fetch, calls } = fake(() => new Response('', { status: 401 }));
    const none = new PncpClient({ credentials: () => null, fetch });
    await expect(none.login('producao')).rejects.toBeInstanceOf(PncpCredentialMissing);
    expect(calls).toHaveLength(0);
    const bad = new PncpClient({ credentials: () => cred, fetch });
    await expect(bad.login('treinamento')).rejects.toBeInstanceOf(PncpAuthError);
  });

  it('lê o endereço do registro criado', () => {
    expect(
      parsePncpLocation('https://pncp.gov.br/api/pncp/v1/orgaos/12ABC34501DE35/contratos/2026/15'),
    ).toEqual({ cnpj: '12ABC34501DE35', year: 2026, sequence: 15, child: null });
    expect(
      parsePncpLocation('/api/pncp/v1/orgaos/00000000000191/contratos/2026/15/termos/2'),
    ).toMatchObject({ sequence: 15, child: { kind: 'termos', sequence: 2 } });
    expect(
      parsePncpLocation(
        'https://pncp.gov.br/api/pncp/v1/orgaos/00000000000191/compras/2026/3/atas/1',
      ),
    ).toMatchObject({ year: 2026, sequence: 3, child: { kind: 'atas', sequence: 1 } });
    expect(parsePncpLocation('https://pncp.gov.br/outra/coisa')).toBeNull();
    expect(pncpContractControlNumber('00000000000191', 2026, 15)).toBe(
      '00000000000191-2-000015/2026',
    );
    expect(pncpAtaControlNumber('00000000000191', 2026, 3, 1)).toBe(
      '00000000000191-1-000003/2026-000001',
    );
  });

  it('interpreta usuário, domínio e mensagens de erro', () => {
    const user = parseUser(
      JSON.stringify({
        id: 9,
        login: 'plataforma',
        entesAutorizados: [{ cnpj: '00000000000191', razaoSocial: 'Órgão' }],
      }),
      'plataforma',
    );
    expect(user.entesAutorizados.map((e) => e.cnpj)).toEqual(['00000000000191']);
    expect(
      parseDomain(
        JSON.stringify([
          { id: 1, nome: 'Contrato', statusAtivo: true },
          { id: 2, nome: 'Velho', statusAtivo: false },
        ]),
      ),
    ).toEqual([
      { code: '1', name: 'Contrato', active: true },
      { code: '2', name: 'Velho', active: false },
    ]);
    const res = {
      status: 422,
      headers: {},
      text: JSON.stringify({ message: 'Unidade não encontrada', errors: ['campo x'] }),
      durationMs: 1,
    };
    expect(pncpErrorMessage(res)).toBe('Unidade não encontrada; campo x');
    expect(pncpErrorMessage({ ...res, text: '' })).toBe('HTTP 422');
  });
});

describe('leitura das consultas do PNCP', () => {
  it('lê o contrato no formato da API de Consultas e no da inclusão', async () => {
    const { parsePncpContract, procurementFromModality } = await import('./parse.js');
    const consulta = parsePncpContract({
      numeroControlePNCP: '1234567800019A-2-000012/2026',
      numeroControlePncpCompra: '12345678000190-1-000045/2026',
      orgaoEntidade: { cnpj: '1234567800019a' },
      anoContrato: 2026,
      sequencialContrato: 12,
      numeroContratoEmpenho: '12/2026',
      tipoContrato: { id: 1, nome: 'Contrato (termo inicial)' },
      categoriaProcesso: { id: 8, nome: 'Serviços' },
      niFornecedor: '11.222.333/0001-81',
      tipoPessoa: 'PJ',
      objetoContrato: 'Serviço de limpeza',
      valorGlobal: 1000.5,
      dataVigenciaInicio: '2026-01-02',
      dataVigenciaFim: '2026-12-31T00:00:00',
    });
    expect(consulta).toMatchObject({
      cnpj: '1234567800019A',
      year: 2026,
      sequence: 12,
      purchase: { cnpj: '12345678000190', year: 2026, sequence: 45 },
      typeId: '1',
      categoryId: '8',
      supplierDocument: '11222333000181',
      globalValue: '1000.50',
      endsOn: '2026-12-31',
    });
    const inclusao = parsePncpContract({
      orgaoEntidade: { cnpj: '12345678000190' },
      anoContrato: 2026,
      sequencialContrato: 3,
      cnpjCompra: '12345678000190',
      anoCompra: 2025,
      sequencialCompra: 7,
      tipoContratoId: 2,
    });
    expect(inclusao).toMatchObject({
      controlNumber: '12345678000190-2-000003/2026',
      purchase: { year: 2025, sequence: 7 },
      typeId: '2',
    });
    expect(parsePncpContract({ objetoContrato: 'sem chave' })).toBeNull();
    expect(procurementFromModality(6)).toEqual({ origin: 'licitacao', modality: 'pregao' });
    expect(procurementFromModality(12).origin).toBe('outra');
  });
});
