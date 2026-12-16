/**
 * Quem vende a assinatura: aparece antes do pagamento, na página de venda e nos termos. Muda junto com
 * TERMOS_VERSAO (planos.ts), por isso é constante e não configuração do Worker.
 * MEI dos sócios (P-10, Jean, 2026-12-15; atividade conferida pelo contador). Com `preenchido` true a venda abre
 * na tela Assinatura e a API de produção do Asaas deixa cobrar (worker/asaas.ts, recusaCobranca).
 */
export const FORNECEDOR = {
  preenchido: true,
  razaoSocial: "61.750.284 WILLIAM HENRIQUE MOREIRA DIAS",
  cnpj: "61.750.284/0001-28",
  endereco: "Rua Maria Aparecida Cuissi Cesco, 1500, Parque Residencial Jardins, Presidente Prudente/SP, CEP 19025-812",
  emailContato: "jean.77mdiasdev@gmail.com",
} as const;
