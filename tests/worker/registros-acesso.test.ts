import { randomUUID } from "node:crypto";
import { poolOwner } from "../db/ajudantes";
import { TEST_ENV } from "../test-env";
import { appDeTeste, criarUsuarioVerificado, entrar } from "./ajudantes";

test("cada login grava IP (cf-connecting-ip) e horário em registros_acesso (Marco Civil, art. 15)", async () => {
  const { req } = appDeTeste();
  const email = `${randomUUID()}@acesso.test`;
  const id = await criarUsuarioVerificado(email, "senha-forte-123", "Acesso");
  await entrar(req, email, "senha-forte-123");
  await entrar(req, email, "senha-forte-123");
  const r = await poolOwner.query<{ ip: string; recente: boolean }>(
    "select ip, criado_em > now() - interval '1 minute' as recente from registros_acesso where usuario_id = $1",
    [id],
  );
  expect(r.rows).toHaveLength(2);
  for (const l of r.rows) {
    expect(l.ip).toMatch(/^198\.(18|19)\.\d+\.\d+$/); // o IP que o appDeTeste manda no cf-connecting-ip
    expect(l.recente).toBe(true);
  }
});

test("IPv6 fica inteiro no registro (o Better Auth corta em /64 só para o limite de tentativas)", async () => {
  const { bruto } = appDeTeste();
  const email = `${randomUUID()}@acesso6.test`;
  const id = await criarUsuarioVerificado(email, "senha-forte-123", "Acesso 6");
  const ip = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:1:2:3:4:5`;
  const r = await bruto("/api/auth/sign-in/email", {
    method: "POST",
    headers: { origin: TEST_ENV.APP_URL, "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ email, password: "senha-forte-123" }),
  });
  expect(r.status).toBe(200);
  expect((await poolOwner.query("select ip from registros_acesso where usuario_id = $1", [id])).rows).toEqual([{ ip }]);
});
