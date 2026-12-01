/**
 * Validação de CPF e CNPJ com dígitos verificadores.
 *
 * O CNPJ aceita o formato alfanumérico (IN RFB nº 2.229/2024, novas inscrições a
 * partir de julho de 2026): as 12 primeiras posições podem ter letras maiúsculas
 * e os 2 dígitos verificadores continuam numéricos. O valor de cada caractere é
 * o código ASCII menos 48, o que mantém o cálculo antigo para CNPJs numéricos.
 */

const CPF_LENGTH = 11;
const CNPJ_LENGTH = 14;

/** Remove pontuação e espaços; letras do CNPJ alfanumérico viram maiúsculas. */
export function normalizeDocument(value: string): string {
  return value.replace(/[^0-9a-zA-Z]/g, '').toUpperCase();
}

function allSameChar(value: string): boolean {
  return /^(.)\1*$/.test(value);
}

export function isValidCpf(value: string): boolean {
  const cpf = normalizeDocument(value);
  if (!/^\d{11}$/.test(cpf) || allSameChar(cpf)) return false;

  const digits = [...cpf].map(Number);
  const check = (length: number): number => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += digits[i]! * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };

  return check(9) === digits[9] && check(10) === digits[10];
}

function cnpjCharValue(char: string): number {
  return char.charCodeAt(0) - 48;
}

function cnpjCheckDigit(base: string): number {
  const weights =
    base.length === 12
      ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
      : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < base.length; i++) sum += cnpjCharValue(base[i]!) * weights[i]!;
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCnpj(value: string): boolean {
  const cnpj = normalizeDocument(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || allSameChar(cnpj)) return false;

  const first = cnpjCheckDigit(cnpj.slice(0, 12));
  const second = cnpjCheckDigit(cnpj.slice(0, 12) + String(first));
  return cnpj.endsWith(`${first}${second}`);
}

export function formatCpf(value: string): string {
  const cpf = normalizeDocument(value);
  if (cpf.length !== CPF_LENGTH) return value;
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}

export function formatCnpj(value: string): string {
  const cnpj = normalizeDocument(value);
  if (cnpj.length !== CNPJ_LENGTH) return value;
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

/** Mascara o CPF para exibição e auditoria: ***.456.789-** */
export function maskCpf(value: string): string {
  const cpf = normalizeDocument(value);
  if (cpf.length !== CPF_LENGTH) return '***';
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}
