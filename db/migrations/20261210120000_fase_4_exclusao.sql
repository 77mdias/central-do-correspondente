-- migrate:up
-- Fase 4, PR 2 (M-10): retenção de 90 dias depois do cancelamento e exclusão da conta, com aviso 7 dias antes.
-- Docs: docs/MODELO-DE-DADOS.md (fase 4, M-10) e docs/ARQUITETURA.md (assinatura, rotina diária).

-- Aviso de exclusão (7 dias antes), coluna própria: ultimo_lembrete_em já vem preenchida pelo lembrete diário.
-- assinatura_criada_em: "data da assinatura" que vai para contas_encerradas (primeira assinatura no Asaas).
alter table contas
  add column exclusao_aviso_em date,
  add column assinatura_criada_em timestamptz;

-- Prova do aceite dos termos e da cobrança, guardada 5 anos depois da exclusão (LGPD art. 7º II e VI; art. 16 I).
-- Só o app_system (BYPASSRLS) lê e apaga; a linha nasce dentro de excluir_conta_cancelada.
create table contas_encerradas (
  conta_id uuid primary key,
  nome_escritorio text not null,
  documento_titular text not null,
  asaas_customer_id text,
  termos_versao text,
  termos_aceitos_em timestamptz,
  assinatura_criada_em timestamptz,
  cancelada_em date,
  excluida_em date not null
);
alter table contas_encerradas enable row level security;
revoke all on contas_encerradas from app_system;
grant select, delete on contas_encerradas to app_system;

-- A conta só sai por excluir_conta_cancelada (o grant inicial dava delete em todas as tabelas ao app_system).
revoke delete on contas from app_system;

-- Assinar de novo também limpa o aviso de exclusão e guarda a data da primeira assinatura.
create or replace function aplicar_assinatura_asaas(conta uuid, p_customer_id text, p_subscription_id text) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set asaas_customer_id = p_customer_id, asaas_subscription_id = p_subscription_id,
                    acesso_ate = null, cancelamento_pedido_em = null, exclusao_aviso_em = null,
                    assinatura_criada_em = coalesce(assinatura_criada_em, now())
   where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- Voltar a assinar durante o agendamento também tira a conta da fila de exclusão.
create or replace function desfazer_cancelamento(conta uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set cancelamento_pedido_em = null, acesso_ate = null, exclusao_aviso_em = null where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- Dia em que os dados da conta cancelada serão apagados (retenção de 90 dias). Nulo: não cancelada ou sem datas.
-- Sem security definer: o app_user (/api/eu) só lê as colunas que já tem, sob a RLS.
create function exclusao_em(conta uuid) returns date
language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select case when status_assinatura = 'cancelada' then coalesce(acesso_ate, cancelamento_pedido_em::date) + 90 end
    from contas where id = conta
$$;

-- Aviso de 7 dias enviado (a rotina manda o e-mail e grava aqui, na mesma transação).
create function marcar_aviso_exclusao(conta uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set exclusao_aviso_em = hoje_br() where id = conta and status_assinatura = 'cancelada';
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

-- Exclusão definitiva (rotina diária, depois de apagar os arquivos do Storage e a assinatura no Asaas).
-- Confere a regra aqui dentro: cancelada, 91º dia da retenção e aviso enviado há 7 dias ou mais.
-- Devolve false (sem apagar nada) se a regra não vale mais (ex.: assinou de novo no mesmo minuto).
create function excluir_conta_cancelada(conta uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  v contas;
  v_usuarios uuid[];
begin
  select * into v from contas where id = conta for update;
  if not found or v.status_assinatura <> 'cancelada' or v.exclusao_aviso_em is null
     or v.exclusao_aviso_em > hoje_br() - 7
     or coalesce(exclusao_em(conta) >= hoje_br(), true) then
    return false;
  end if;
  if exists (select 1 from arquivos where conta_id = conta and apagado_em is null) then
    raise exception 'arquivos_no_storage' using errcode = 'P0001'; -- o banco nunca sai antes dos arquivos
  end if;

  select coalesce(array_agg(usuario_id), '{}') into v_usuarios from membros where conta_id = conta;

  insert into contas_encerradas (conta_id, nome_escritorio, documento_titular, asaas_customer_id, termos_versao,
                                 termos_aceitos_em, assinatura_criada_em, cancelada_em, excluida_em)
  select v.id, v.nome_escritorio, v.documento_titular, v.asaas_customer_id, u."termosVersao", u."termosAceitosEm",
         v.assinatura_criada_em, coalesce(v.cancelamento_pedido_em::date, v.acesso_ate), hoje_br()
    from (select 1) x
    left join lateral (select uu."termosVersao", uu."termosAceitosEm" from membros m join "user" uu on uu.id = m.usuario_id
                        where m.conta_id = conta and m.perfil = 'gestor' order by m.criado_em limit 1) u on true;

  -- os gatilhos de regra e de auditoria não agem na exclusão: a auditoria apontaria para a conta que está saindo
  perform set_config('app.importando', 'on', true);
  delete from arquivos where conta_id = conta;
  delete from membros where conta_id = conta;
  delete from contas where id = conta; -- cascade no resto; eventos_asaas fica com conta_id nulo (5 anos)

  -- só quem era desta conta e ficou sem participação; nunca uma varredura global
  delete from "user" u where u.id = any(v_usuarios) and not u."adminSistema"
     and not exists (select 1 from membros m where m.usuario_id = u.id);
  return true;
end $$;

revoke execute on function exclusao_em(uuid), marcar_aviso_exclusao(uuid), excluir_conta_cancelada(uuid) from public;
grant execute on function marcar_aviso_exclusao(uuid), excluir_conta_cancelada(uuid) to app_system;
grant execute on function exclusao_em(uuid) to app_user, app_system;

-- migrate:down
drop function excluir_conta_cancelada(uuid), marcar_aviso_exclusao(uuid), exclusao_em(uuid);

create or replace function desfazer_cancelamento(conta uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set cancelamento_pedido_em = null, acesso_ate = null where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

create or replace function aplicar_assinatura_asaas(conta uuid, p_customer_id text, p_subscription_id text) returns void
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  update contas set asaas_customer_id = p_customer_id, asaas_subscription_id = p_subscription_id,
                    acesso_ate = null, cancelamento_pedido_em = null
   where id = conta;
  if not found then raise exception 'nao_encontrado' using errcode = 'P0002'; end if;
end $$;

grant delete on contas to app_system;
drop table contas_encerradas;
alter table contas drop column assinatura_criada_em, drop column exclusao_aviso_em;
