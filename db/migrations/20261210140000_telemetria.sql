-- migrate:up
-- M-9 (ARQUITETURA fase 4 §10, parecer do Guardião): eventos de produto para os KPIs, sem usuario_id, IP, user agent,
-- e-mail, nome, documento nem texto livre. conta_id + perfil + horário ainda identificam o gestor no plano Simples
-- (dado pseudonimizado, legítimo interesse, aviso na Política de Privacidade). Os nomes e as props de cada evento são
-- validados por Zod no Worker (src/regras/telemetria.ts); aqui ficam só as travas de formato e tamanho.
create table eventos_produto (
  id bigint generated always as identity primary key,
  nome text not null check (nome ~ '^[a-z][a-z_]{2,62}$'),
  -- da sessão e da participação conferida no servidor, nunca do corpo do pedido; nulo para o visitante sem conta
  conta_id uuid references contas (id) on delete cascade,
  perfil text check (perfil in ('gestor', 'funcionaria', 'corretor', 'admin_sistema', 'visitante')),
  -- da linha da conta no momento do evento ("cortesia" = pendente com ativa_ate em vigor)
  status_conta text check (status_conta in ('pendente', 'ativa', 'cortesia', 'em_atraso', 'suspensa', 'cancelada')),
  origem text check (origem in ('web', 'pwa')),
  props jsonb not null default '{}' check (jsonb_typeof(props) = 'object' and octet_length(props::text) <= 1024),
  criado_em timestamptz not null default now()
);
create index eventos_produto_conta_idx on eventos_produto (conta_id, nome, criado_em);
create index eventos_produto_criado_idx on eventos_produto (criado_em);

-- Só o app_system grava (Worker, como sistema), lê (KPIs) e apaga (retenção de 13 meses na rotina diária).
-- RLS ligada sem policy e nenhum grant ao app_user: nenhuma rota de domínio lê ou grava eventos.
alter table eventos_produto enable row level security;
revoke all on eventos_produto from public, app_user, app_system;
grant select, insert, delete on eventos_produto to app_system;

-- migrate:down
drop table eventos_produto;
