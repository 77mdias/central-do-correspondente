-- migrate:up
-- Fase 4 (venda): estado da assinatura, funções de escrita da cobrança e grants mais estreitos em contas.
-- Expansão reversível; em produção nenhuma conta tem Asaas ainda, então nenhum dado é reescrito.
-- Docs: docs/MODELO-DE-DADOS.md (fase 4) e docs/ARQUITETURA.md (assinatura).

-- M-5: estado da assinatura e marcas das rotinas (nenhum dado pessoal)
alter table contas
  add column acesso_ate date,                       -- fim do período pago quando o cancelamento está agendado
  add column cancelamento_pedido_em timestamptz,    -- preenchido = cancelamento agendado (ou desistência)
  add column ultima_conferencia_em timestamptz,     -- "Já paguei": no máximo 1 conferência a cada 30 s
  add column ultimo_lembrete_em date,               -- lembrete diário: no máximo 1 por dia
  add column ultimo_dia_ativo date;                 -- telemetria: primeiro uso do dia (fuso de Brasília)

-- M-1: escrita liberada. em_atraso só até o 7º dia depois do vencimento (RN-16), calculado aqui mesmo que a
-- rotina diária falhe; cancelamento agendado vale até acesso_ate; cortesia (ativa_ate) vale sobre qualquer status.
create or replace function conta_ativa(conta uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select coalesce((select (status_assinatura = 'ativa' and (acesso_ate is null or acesso_ate >= hoje_br()))
                       or (status_assinatura = 'em_atraso' and vencimento_em_aberto >= hoje_br() - 7)
                       or ativa_ate >= hoje_br()
                     from contas where id = conta), false)
$$;

-- M-2: o webhook e a reconciliação acham a conta só pelos ids do Asaas
create unique index contas_asaas_subscription on contas (asaas_subscription_id) where asaas_subscription_id is not null;
create unique index contas_asaas_customer on contas (asaas_customer_id) where asaas_customer_id is not null;

-- M-3: eventos do webhook sem o corpo: só ids e o que a releitura da API achou (nada do pagador)
alter table eventos_asaas
  drop column payload,
  add column pagamento_id text,
  add column assinatura_id text,
  add column status text,
  add column valor_centavos bigint,
  add column vencimento date,
  add column external_reference text,
  add column resultado text;

-- M-4: a cobrança muda só por estas funções (dono postgres, execute só para o app_system).
-- Quem chama já conferiu a sessão e o perfil; aqui fica a integridade da linha.

-- ids do Asaas ao criar a assinatura; assinar de novo tira o cancelamento agendado
create function aplicar_assinatura_asaas(conta uuid, p_customer_id text, p_subscription_id text) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set asaas_customer_id = p_customer_id, asaas_subscription_id = p_subscription_id,
                    acesso_ate = null, cancelamento_pedido_em = null
   where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- resultado de situacaoAssinatura (src/regras/assinatura.ts), lido da API do Asaas
create function aplicar_situacao_assinatura(conta uuid, p_status status_assinatura, p_vencimento_em_aberto date)
returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set status_assinatura = p_status, vencimento_em_aberto = p_vencimento_em_aberto where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- cancelar: acesso até o fim do período pago. Na desistência, p_acesso_ate nulo (só leitura na hora).
create function agendar_cancelamento(conta uuid, p_acesso_ate date) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set cancelamento_pedido_em = now(), acesso_ate = p_acesso_ate where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- voltar a assinar durante o agendamento
create function desfazer_cancelamento(conta uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set cancelamento_pedido_em = null, acesso_ate = null where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- troca de plano (RF-74). Para o Simples, desativa funcionária e corretores e revoga os convites pendentes antes
-- de mudar o plano: o gatilho RN-18 recusaria a ordem inversa. Devolve quantos membros foram desativados.
create function trocar_plano(conta uuid, p_plano plano) returns integer
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_atual plano;
  n integer := 0;
begin
  select c.plano into v_atual from contas c where c.id = conta for update;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  if v_atual = p_plano then return 0; end if;
  if p_plano = 'simples' then
    update membros set status = 'desativado' where conta_id = conta and perfil <> 'gestor' and status = 'ativo';
    get diagnostics n = row_count;
    update convites set revogado_em = now() where conta_id = conta and aceito_em is null and revogado_em is null;
  end if;
  update contas set plano = p_plano where id = conta;
  return n;
end $$;

-- cortesia "ativa até" (RF-68), pelo painel do sistema e pelo pnpm conta:liberar. Confere aqui que quem pede é
-- administrador (não confia no parâmetro), recusa data nova no passado e grava auditoria com antes e depois.
-- p_plano nulo mantém o plano; p_ativa_ate nulo encerra a cortesia; repetir a data atual (mesmo vencida) é aceito,
-- para o painel trocar só o plano.
create function definir_cortesia(conta uuid, p_plano plano, p_ativa_ate date, p_admin_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v_antes contas;
begin
  if not exists (select 1 from "user" where id = p_admin_id and "adminSistema") then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  select * into v_antes from contas where id = conta for update;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
  if p_ativa_ate < hoje_br() and p_ativa_ate is distinct from v_antes.ativa_ate then
    raise exception 'data_no_passado' using errcode = 'P0001';
  end if;
  if p_plano is not null then perform trocar_plano(conta, p_plano); end if;
  update contas set ativa_ate = p_ativa_ate where id = conta;
  insert into auditoria (conta_id, usuario_id, acao, entidade, entidade_id, detalhe)
  values (conta, p_admin_id, 'alterar', 'cortesia', conta, jsonb_build_object(
    'antes', jsonb_build_object('plano', v_antes.plano, 'ativa_ate', v_antes.ativa_ate),
    'depois', jsonb_build_object('plano', coalesce(p_plano, v_antes.plano), 'ativa_ate', p_ativa_ate)));
end $$;

revoke execute on function aplicar_assinatura_asaas(uuid, text, text), aplicar_situacao_assinatura(uuid, status_assinatura, date),
  agendar_cancelamento(uuid, date), desfazer_cancelamento(uuid), trocar_plano(uuid, plano),
  definir_cortesia(uuid, plano, date, uuid) from public;
grant execute on function aplicar_assinatura_asaas(uuid, text, text), aplicar_situacao_assinatura(uuid, status_assinatura, date),
  agendar_cancelamento(uuid, date), desfazer_cancelamento(uuid), trocar_plano(uuid, plano),
  definir_cortesia(uuid, plano, date, uuid) to app_system;

-- M-6: lembrete por e-mail, por membro. Muda só pela função, só na linha de quem está logado e com a conta em
-- qualquer status (o opt-out não pode travar em conta suspensa). Sem grant de coluna: a política membros_status
-- deixaria o gestor mudar a preferência dos outros.
alter table membros add column lembrete_email boolean not null default true;

create function definir_lembrete_email(conta uuid, ligado boolean) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update membros set lembrete_email = ligado where conta_id = conta and usuario_id = meu_usuario_id();
  if not found then raise exception 'sem_permissao' using errcode = '42501'; end if;
end $$;
revoke execute on function definir_lembrete_email(uuid, boolean) from public;
grant execute on function definir_lembrete_email(uuid, boolean) to app_user;

-- M-7: grants de contas.
-- app_system: cadastro só insere e o aceite não toca em contas; sobra update só nas marcas das rotinas
-- (sem cobrança). Plano, status, cortesia, vencimento, cancelamento e ids do Asaas mudam só pelas funções M-4.
revoke update on contas from app_system;
grant update (ultima_conferencia_em, ultimo_lembrete_em, ultimo_dia_ativo) on contas to app_system;
-- app_user: só o que as telas usam; documento_titular e asaas_* saem do alcance da funcionária e do corretor.
revoke select on contas from app_user;
grant select (id, nome_escritorio, plano, status_assinatura, ativa_ate, vencimento_em_aberto, acesso_ate,
              cancelamento_pedido_em) on contas to app_user;

-- migrate:down
revoke select on contas from app_user;
grant select on contas to app_user;
revoke update on contas from app_system;
grant update on contas to app_system;

drop function definir_lembrete_email(uuid, boolean);
alter table membros drop column lembrete_email;

drop function definir_cortesia(uuid, plano, date, uuid), trocar_plano(uuid, plano), desfazer_cancelamento(uuid),
  agendar_cancelamento(uuid, date), aplicar_situacao_assinatura(uuid, status_assinatura, date),
  aplicar_assinatura_asaas(uuid, text, text);

alter table eventos_asaas
  drop column resultado,
  drop column external_reference,
  drop column vencimento,
  drop column valor_centavos,
  drop column status,
  drop column assinatura_id,
  drop column pagamento_id,
  add column payload jsonb not null default '{}';
alter table eventos_asaas alter column payload drop default;

drop index contas_asaas_customer, contas_asaas_subscription;

create or replace function conta_ativa(conta uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select status_assinatura in ('ativa', 'em_atraso') or ativa_ate >= hoje_br()
                     from contas where id = conta), false)
$$;

alter table contas
  drop column ultimo_dia_ativo,
  drop column ultimo_lembrete_em,
  drop column ultima_conferencia_em,
  drop column cancelamento_pedido_em,
  drop column acesso_ate;
