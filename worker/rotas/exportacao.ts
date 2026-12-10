import { Hono } from "hono";
import { emSistema } from "../assinatura";
import { type AppTipos, exigirUsuario } from "../contexto";
import { withUser } from "../db";
import { registrarEvento } from "../telemetria";
import { ErroRota, ids, naoEncontrado, responderErro, semPermissao } from "./comum";

export const rotasExportacao = new Hono<AppTipos>();
rotasExportacao.use("/contas/:contaId/*", exigirUsuario);

// Uma consulta só, como app_user: a RLS limita ao que o gestor lê, e o `conta_id = $1` à conta da URL. O Postgres monta
// o JSON (formato `esquemaExportacao`) e o Worker só repassa o texto, sem objetos por linha: memória e CPU mínimas.
// Anexos (`arquivos`) não entram. `json_agg(x)` usa os nomes das colunas como chaves.
const DADOS = `
select json_build_object(
  'geradoEm', now(),
  'escritorio', (select json_build_object('nome', nome_escritorio, 'statusAssinatura', status_assinatura, 'exclusaoEm', exclusao_em(id))
                   from contas where id = $1),
  'clientes', (select coalesce(json_agg(x order by x."criadoEm", x.id), '[]') from (
      select c.id, c.corretor_id as "corretorId", c.nome, c.cpf, c.whatsapp, c.email, c.modalidade, c.etapa,
             c.valor_imovel_centavos as "valorImovelCentavos", c.valor_financiado_centavos as "valorFinanciadoCentavos",
             c.valor_avaliacao_centavos as "valorAvaliacaoCentavos", c.entrada_centavos as "entradaCentavos",
             c.fgts_centavos as "fgtsCentavos", c.subsidio_centavos as "subsidioCentavos", c.numero_contrato as "numeroContrato",
             c.data_assinatura as "dataAssinatura", c.proxima_cobranca as "proximaCobranca", c.intervalo_cobranca as "intervaloCobranca",
             c.qtd_cobrancas as "qtdCobrancas", c.ultima_cobranca as "ultimaCobranca", c.observacoes, c.finalizado_em as "finalizadoEm",
             r.pct_contrato as "pctContrato", r.pct_proprio as "pctProprio", r.remuneracao_recebida_em as "remuneracaoRecebidaEm",
             c.criado_em as "criadoEm", c.atualizado_em as "atualizadoEm"
        from clientes c left join clientes_remuneracao r on r.cliente_id = c.id
       where c.conta_id = $1) x),
  'corretores', (select coalesce(json_agg(x order by x.nome, x.id), '[]') from (
      select id, nome, imobiliaria, whatsapp, creci, email, criado_em as "criadoEm", atualizado_em as "atualizadoEm"
        from corretores where conta_id = $1) x),
  'documentos', (select coalesce(json_agg(x order by x."clienteId", x.tipo), '[]') from (
      select d.cliente_id as "clienteId", d.tipo, t.nome, d.recebido_em as "recebidoEm"
        from documentos d join tipos_documento t on t.codigo = d.tipo
       where d.conta_id = $1 and d.recebido_em is not null) x),
  'historico', (select coalesce(json_agg(x order by x."clienteId", x."criadoEm", x.id), '[]') from (
      select id, cliente_id as "clienteId", tipo, texto, criado_em as "criadoEm"
        from historico where conta_id = $1) x)
)::text as dados`;

/**
 * H7 (ARQUITETURA §11): todos os dados do escritório, só para o gestor, com a conta em qualquer status (é GET: fica
 * fora do `conta_somente_leitura`). Cancelada depois do dia da exclusão: 410. Auditoria `exportar` e T-24 como
 * app_system; falha depois de conferido o gestor: T-25 com a etapa.
 */
rotasExportacao.get("/contas/:contaId/exportacao", async (c) => {
  const conta = c.req.param("contaId");
  let etapa: "leitura" | "auditoria" | null = null;
  try {
    ids(c, "contaId");
    const dados = await withUser(c.var.pools.app, c.var.usuario!.id, async (db) => {
      const r = await db.query<{ perfil: string | null; exclusaoEm: string | null; hoje: string }>(
        `select meu_perfil($1)::text as perfil, exclusao_em($1)::text as "exclusaoEm", hoje_br()::text as hoje`,
        [conta],
      );
      const { perfil, exclusaoEm, hoje } = r.rows[0]!;
      if (!perfil) throw naoEncontrado();
      if (perfil !== "gestor") throw semPermissao();
      // a rotina diária apaga no dia seguinte ao da exclusão; até ela rodar, a conta não exporta mais
      if (exclusaoEm && exclusaoEm < hoje) throw new ErroRota(410, { erro: "retencao_encerrada", exclusaoEm });
      etapa = "leitura";
      return (await db.query<{ dados: string }>(DADOS, [conta])).rows[0]!.dados;
    });
    etapa = "auditoria";
    await emSistema(c.var.pools.system, async (db) => {
      await db.query(`insert into auditoria (conta_id, usuario_id, acao, entidade, entidade_id) values ($1, $2, 'exportar', 'conta', $1)`, [
        conta,
        c.var.usuario!.id,
      ]);
      await registrarEvento(db, "dados_escritorio_exportados", conta, {}, "gestor");
    });
    return c.body(dados, 200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  } catch (e) {
    if (etapa) await registrarEvento(c.var.pools.system, "dados_escritorio_erro", conta, { etapa }, "gestor");
    return responderErro(c, e);
  }
});
