-- migrate:up
-- M-8 (ARQUITETURA fase 4 §4): segundo fator (TOTP) do plugin twoFactor do Better Auth 1.7.16, obrigatório para o
-- administrador do sistema. O segredo TOTP e os códigos de recuperação chegam cifrados pelo próprio plugin
-- (BETTER_AUTH_SECRET); trocar esse segredo invalida os dois e os administradores cadastram o segundo fator de novo.
alter table "user" add column "twoFactorEnabled" boolean default false not null;

create table "twoFactor" ("id" uuid default pg_catalog.gen_random_uuid() not null primary key, "secret" text not null,
  "backupCodes" text not null, "userId" uuid not null references "user" ("id") on delete cascade,
  "verified" boolean default true not null, "failedVerificationCount" integer default 0 not null, "lockedUntil" timestamptz);
create index "twoFactor_userId_idx" on "twoFactor" ("userId");

-- Só o app_system (o Better Auth). RLS ligada sem policy, como as outras tabelas dele; nenhum grant ao app_user.
alter table "twoFactor" enable row level security;
revoke all on "twoFactor" from public, app_user;
grant select, insert, update, delete on "twoFactor" to app_system;

-- Quem deixa de ser administrador perde o segundo fator: a linha sai e o login volta a ser só com senha (sem a linha,
-- twoFactorEnabled = true travaria o login sem nenhum método).
create function tirar_segundo_fator_do_ex_admin() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  delete from "twoFactor" where "userId" = new.id;
  new."twoFactorEnabled" := false;
  return new;
end $$;
revoke execute on function tirar_segundo_fator_do_ex_admin() from public;

create trigger user_sai_do_admin before update of "adminSistema" on "user"
  for each row when (old."adminSistema" and not new."adminSistema") execute function tirar_segundo_fator_do_ex_admin();

-- migrate:down
drop trigger user_sai_do_admin on "user";
drop function tirar_segundo_fator_do_ex_admin();
drop table "twoFactor";
alter table "user" drop column "twoFactorEnabled";
