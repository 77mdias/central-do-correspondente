// Eventos de servidor do TELEMETRIA_EVENTOS.md (fase 4). Sem usuario_id, IP, nome, e-mail, documento ou texto livre:
// só conta_id, enums, contagens e durações. Até a tabela eventos_produto existir (M-9, PR 6), vão para o log;
// o PR 6 troca o destino por um insert na mesma transação da ação.

export type EventoServidor =
  | "assinatura_ativada"
  | "plano_trocado"
  | "gravacao_recusada_leitura"
  | "asaas_erro"
  | "assinatura_cancelada"
  | "desistencia_pedida"
  | "status_conta_mudou"
  | "conta_dia_ativo";

type Valor = string | number | boolean | null;

export function registrarEvento(evento: EventoServidor, conta: string | null, props: Record<string, Valor> = {}): void {
  console.log({ onde: "telemetria", evento, conta, ...props });
}
