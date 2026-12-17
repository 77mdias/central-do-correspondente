-- migrate:up
-- Lembrete diário (D-45, condição do Guardião na ARQUITETURA §8): desativar o membro apaga as inscrições de push
-- dele, se não sobrar outra participação ativa que receba o lembrete (gestor ou funcionária). O envio já filtrava
-- membros ativos; isto tira o dado guardado sem finalidade, como diz a Política de Privacidade (§6).
create function apagar_push_do_desativado() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.status = 'desativado' and old.status is distinct from 'desativado'
     and not exists (select 1 from membros m where m.usuario_id = new.usuario_id and m.status = 'ativo' and m.perfil in ('gestor', 'funcionaria')) then
    delete from push_inscricoes where usuario_id = new.usuario_id;
  end if;
  return new;
end $$;
revoke execute on function apagar_push_do_desativado() from public;

create trigger membros_push_desativado after update of status on membros
  for each row execute function apagar_push_do_desativado();

-- migrate:down
drop trigger membros_push_desativado on membros;
drop function apagar_push_do_desativado();
