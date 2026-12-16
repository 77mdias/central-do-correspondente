-- migrate:up
-- Registros de acesso (Marco Civil da Internet, art. 15; Política de Privacidade v2 §6): uma linha por sessão
-- criada (login), com IP e horário, guardada por 6 meses e apagada pela rotina diária. Sem chave estrangeira de
-- propósito: o registro precisa durar os 6 meses mesmo se a conta do usuário for excluída antes.
create table registros_acesso (
  id bigint generated always as identity primary key,
  usuario_id uuid not null,
  ip text check (length(ip) <= 64),
  criado_em timestamptz not null default now()
);
create index registros_acesso_criado_em on registros_acesso (criado_em);

-- Só o app_system (gancho do login e rotina diária); RLS ligada sem policy e nenhum grant ao app_user.
alter table registros_acesso enable row level security;
revoke all on registros_acesso from public, app_user, app_system;
grant select, insert, delete on registros_acesso to app_system;

-- migrate:down
drop table registros_acesso;
