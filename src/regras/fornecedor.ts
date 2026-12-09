/**
 * Quem vende a assinatura: aparece antes do pagamento, na página de venda e nos termos. Muda junto com
 * TERMOS_VERSAO (planos.ts), por isso é constante e não configuração do Worker.
 * A PREENCHER: os dados dependem da pendência P-10 (CNPJ e conta Asaas do fornecedor). Enquanto
 * `preenchido` for false, as telas não podem mostrar estes valores como se fossem reais.
 */
export const FORNECEDOR = {
  preenchido: false,
  razaoSocial: "A PREENCHER (P-10)",
  cnpj: "A PREENCHER (P-10)",
  emailContato: "A PREENCHER (P-10)",
} as const;
