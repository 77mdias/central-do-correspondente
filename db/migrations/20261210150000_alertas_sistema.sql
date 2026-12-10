-- migrate:up
-- Alertas da rotina diária aos administradores do sistema (T-1 do Guardião no #39): uma linha por alerta e dia,
-- para o e-mail sair no máximo uma vez por dia mesmo se a rotina rodar duas vezes. Sem dado pessoal.
create table alertas_sistema (
  alerta text not null check (alerta ~ '^[a-z][a-z_]{2,62}$'),
  dia date not null,
  enviado_em timestamptz not null default now(),
  primary key (alerta, dia)
);

-- Só o app_system (rotina diária); RLS ligada sem policy e nenhum grant ao app_user.
alter table alertas_sistema enable row level security;
revoke all on alertas_sistema from public, app_user, app_system;
grant select, insert on alertas_sistema to app_system;

-- migrate:down
drop table alertas_sistema;
