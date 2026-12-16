-- migrate:up
-- O `cancelamento_pedido_em::date` de exclusao_em e de excluir_conta_cancelada usava o fuso da sessão (UTC no
-- Supabase): um pedido feito entre 21h e 0h de Brasília contava como do dia seguinte, e a exclusão saía 1 dia
-- depois (e contas_encerradas.cancelada_em ficava com a data errada). Com o fuso fixo na função, a data é a de Brasília.
alter function exclusao_em(uuid) set timezone = 'America/Sao_Paulo';
alter function excluir_conta_cancelada(uuid) set timezone = 'America/Sao_Paulo';

-- migrate:down
alter function exclusao_em(uuid) reset timezone;
alter function excluir_conta_cancelada(uuid) reset timezone;
