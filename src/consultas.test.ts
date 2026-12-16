import { ErroApi } from "./api";
import { chaves, clienteConsultas } from "./consultas";

afterEach(() => vi.restoreAllMocks());

const falhar = (erro: Error) =>
  clienteConsultas
    .getMutationCache()
    .build(clienteConsultas, { mutationFn: () => Promise.reject(erro) })
    .execute(undefined)
    .catch(() => undefined);

test("mutação recusada com termos_pendentes relê /api/eu (abre a tela de novo aceite); outro erro não", async () => {
  const reler = vi.spyOn(clienteConsultas, "invalidateQueries").mockResolvedValue();
  await falhar(new ErroApi(409, "termos_pendentes"));
  expect(reler).toHaveBeenCalledWith({ queryKey: chaves.eu });
  reler.mockClear();
  await falhar(new ErroApi(502, "asaas_indisponivel"));
  expect(reler).not.toHaveBeenCalled();
});
