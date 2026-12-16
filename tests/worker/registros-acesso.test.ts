import { randomUUID } from "node:crypto";
import { poolOwner } from "../db/ajudantes";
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
