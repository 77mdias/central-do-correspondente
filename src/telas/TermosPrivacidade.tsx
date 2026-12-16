import type { ReactNode } from "react";
import { Link } from "react-router";
import { Marca } from "@/componentes/ui";
import { formatarReaisCurto } from "@/regras/dinheiro";
import { FORNECEDOR } from "@/regras/fornecedor";
import { PLANOS, TERMOS_VERSAO, TERMOS_VIGENTES_DESDE } from "@/regras/planos";

// Texto v2 dos Termos de Uso e da Política de Privacidade (RF-67, fase 4), aprovado pelos sócios em 2026-12-15
// (P-12). Fornecedor e preços vêm de FORNECEDOR e PLANOS: mudar um deles pede nova TERMOS_VERSAO e novo aceite.

function CabecalhoLegal({ titulo }: { titulo: string }) {
  return (
    <header className="border-b border-borda bg-superficie">
      <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="inline-flex items-center gap-2.5 text-sm font-medium text-texto">
          <Marca />
          <span>Central do Correspondente</span>
        </Link>
        <nav aria-label={titulo} className="flex items-center gap-4 text-sm">
          <Link to="/" className="text-texto-2 hover:text-texto">Voltar</Link>
          <Link to="/criar-escritorio" className="font-medium text-acento hover:underline">Assinar plano</Link>
        </nav>
      </div>
    </header>
  );
}

function Pagina({ titulo, rotuloNav, children }: { titulo: string; rotuloNav: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-fundo text-texto">
      <CabecalhoLegal titulo={rotuloNav} />
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-12 sm:px-6">
        <p className="font-mono-tabular text-xs uppercase tracking-wider text-texto-2">
          Versão {TERMOS_VERSAO} · vigente desde {TERMOS_VIGENTES_DESDE}
        </p>
        <h1 className="text-3xl font-medium tracking-[-0.03em]">{titulo}</h1>
        <div className="flex flex-col gap-3 text-base leading-relaxed text-texto-2">{children}</div>
      </main>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="mt-2 text-lg font-medium text-texto">{titulo}</h2>
      {children}
    </section>
  );
}

const Lista = ({ children }: { children: ReactNode }) => <ul className="flex list-disc flex-col gap-1.5 pl-5">{children}</ul>;

/** Tabela legal: rola na horizontal no celular em vez de estourar a página. */
function Tabela({ cabecalho, linhas }: { cabecalho: string[]; linhas: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-borda">
      <table className="w-full min-w-[32rem] border-collapse text-left text-sm [&_tbody_tr:last-child_td]:border-b-0">
        <thead className="bg-superficie text-texto">
          <tr>
            {cabecalho.map((c) => (
              <th key={c} scope="col" className="border-b border-borda px-3 py-2 font-medium">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className="align-top">
              {l.map((c, j) => (
                <td key={j} className="border-b border-borda px-3 py-2">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LinkPrivacidade = () => <Link to="/privacidade" className="text-acento hover:underline">Política de Privacidade</Link>;
const preco = (p: keyof typeof PLANOS) => `${formatarReaisCurto(PLANOS[p].precoCentavos)} por mês`;
const Email = () => <a href={`mailto:${FORNECEDOR.emailContato}`} className="text-acento hover:underline">{FORNECEDOR.emailContato}</a>;

export function Termos() {
  return (
    <Pagina titulo="Termos de Uso" rotuloNav="Navegação de Termos de Uso">
      <Secao titulo="1. Quem oferece o serviço">
        <p>
          <strong className="text-texto">{FORNECEDOR.razaoSocial}</strong>, CNPJ <strong className="text-texto">{FORNECEDOR.cnpj}</strong>,{" "}
          {FORNECEDOR.endereco}, e-mail <Email /> (“nós”). Ao criar um escritório ou aceitar um convite, você concorda com estes termos e com a{" "}
          <LinkPrivacidade />.
        </p>
      </Secao>

      <Secao titulo="2. O que o serviço faz e o que não faz">
        <p>
          A Central do Correspondente é uma ferramenta para correspondentes bancários acompanharem processos de financiamento habitacional: ficha
          do cliente, checklist de documentos, etapas, cobrança pelo WhatsApp (link enviado por você), corretores parceiros e cálculo interno de
          VGV e comissões.
        </p>
        <p>
          <strong className="text-texto">Não</strong> é integrada aos sistemas da Caixa Econômica Federal, <strong className="text-texto">não</strong>{" "}
          simula nem aprova crédito e <strong className="text-texto">não</strong> envia mensagens automáticas pelo WhatsApp. Os números de VGV e
          comissão são uma ajuda de controle, calculados com os dados que você informa; a conferência é sua.
        </p>
      </Secao>

      <Secao titulo="3. Contas e acessos">
        <Lista>
          <li>O acesso é pessoal e intransferível, ligado ao e-mail de cada usuário.</li>
          <li>O gestor é o responsável pelo escritório: convida e desativa funcionária e corretores e responde pelo uso que a equipe faz.</li>
          <li><strong className="text-texto">Plano Simples:</strong> só o gestor tem acesso; corretores entram só como cadastro.</li>
          <li><strong className="text-texto">Plano Com corretores:</strong> 1 gestor, 1 funcionária e corretores parceiros ilimitados no portal.</li>
        </Lista>
      </Secao>

      <Secao titulo="4. Planos, preço e pagamento">
        <Tabela
          cabecalho={["Plano", "Preço"]}
          linhas={[
            [PLANOS.simples.nome, preco("simples")],
            [PLANOS.com_corretores.nome, preco("com_corretores")],
          ]}
        />
        <Lista>
          <li>A assinatura é <strong className="text-texto">mensal e se renova automaticamente</strong> até você cancelar. Não há fidelidade nem multa.</li>
          <li>
            A cobrança é feita pelo <strong className="text-texto">Asaas</strong>, por cartão de crédito, Pix ou boleto. No cartão, a cobrança mensal é
            automática no mesmo cartão. Não guardamos dados de cartão.
          </li>
          <li>
            A primeira fatura vence no dia da contratação (se houver cortesia em vigor, no dia seguinte ao fim dela); as seguintes, no mesmo dia dos
            meses seguintes.
          </li>
          <li>A conta só é liberada depois que o Asaas confirma o pagamento.</li>
          <li>
            <strong className="text-texto">Reajuste:</strong> no máximo uma vez a cada 12 meses, limitado ao IPCA acumulado no período ou a um valor
            menor, sempre com aviso por e-mail e no app pelo menos 30 dias antes. Se não concordar, você pode cancelar sem multa antes de o novo valor
            valer.
          </li>
          <li>Não é emitida nota fiscal automática nesta versão; se precisar de nota fiscal, peça pelo e-mail <Email />.</li>
        </Lista>
      </Secao>

      <Secao titulo="5. Atraso e suspensão">
        <Lista>
          <li>Com uma fatura vencida, a conta continua funcionando por <strong className="text-texto">7 dias</strong>, com aviso no topo.</li>
          <li>Depois de 7 dias, a conta fica <strong className="text-texto">somente leitura</strong>: dá para ver e exportar, mas não gravar. Nada é apagado nessa fase.</li>
          <li>
            Se a conta ficar <strong className="text-texto">90 dias</strong> em somente leitura sem pagamento, a assinatura é cancelada, avisamos o gestor
            por e-mail e vale a regra do cancelamento da seção 7 (mais 90 dias para exportar e então a exclusão).
          </li>
          <li>Quando o Asaas confirma o pagamento, a gravação volta na hora.</li>
        </Lista>
      </Secao>

      <Secao titulo="6. Troca de plano">
        <Lista>
          <li>A troca vale <strong className="text-texto">na hora</strong>, nos dois sentidos.</li>
          <li>O valor novo entra <strong className="text-texto">a partir da próxima fatura</strong>, sem cobrar nem devolver diferença do mês em curso.</li>
          <li>Ao voltar para o Simples, a funcionária e os corretores perdem o acesso na hora; o histórico deles fica guardado.</li>
        </Lista>
      </Secao>

      <Secao titulo="7. Cancelamento">
        <Lista>
          <li>O gestor cancela a qualquer momento na tela <strong className="text-texto">Assinatura</strong>, sem precisar falar com ninguém.</li>
          <li>O Asaas para de gerar faturas. A conta continua ativa <strong className="text-texto">até o fim do período já pago</strong> e depois fica somente leitura.</li>
          <li>Não há devolução proporcional do mês em curso, salvo o arrependimento da seção 8.</li>
          <li>
            Depois do cancelamento, o gestor tem <strong className="text-texto">90 dias</strong> para exportar os dados; avisamos por e-mail 7 dias antes
            da exclusão. Depois disso a conta e os dados são apagados de vez, salvo o que a lei manda guardar (veja a <LinkPrivacidade />).
          </li>
        </Lista>
      </Secao>

      <Secao titulo="8. Direito de arrependimento">
        <p>
          Você pode desistir em até <strong className="text-texto">7 dias</strong> contados da confirmação do primeiro pagamento, pela tela{" "}
          <strong className="text-texto">Assinatura</strong> ou pelo e-mail de suporte; vale a data do pedido. A assinatura é cancelada e o valor pago é{" "}
          <strong className="text-texto">devolvido integralmente</strong> pelo Asaas: no cartão, por estorno na fatura; no Pix, para a conta que pagou;
          no boleto, por um link do Asaas em que você informa a conta que recebe a devolução (Código de Defesa do Consumidor, art. 49; Decreto
          7.962/2013). Confirmamos o recebimento do pedido por e-mail na hora.
        </p>
      </Secao>

      <Secao titulo="9. Cortesia">
        <p>
          Podemos liberar uma conta sem cobrança até uma data informada. No dia seguinte, a conta volta a exigir assinatura e fica somente leitura
          até ela ser feita. A cortesia não se renova sozinha. Se passarem <strong className="text-texto">90 dias</strong> do fim da cortesia sem
          assinatura, a conta é tratada como cancelada, com aviso por e-mail, e segue a regra da seção 7.
        </p>
      </Secao>

      <Secao titulo="10. Uso permitido">
        <p>Você se compromete a:</p>
        <Lista>
          <li>cadastrar só dados de clientes que você atende de fato e com base legal para tratar (você é o controlador desses dados; veja a seção 11);</li>
          <li>não compartilhar senhas nem tentar acessar dados de outro escritório;</li>
          <li>não usar o app para spam, para enviar mensagens a quem não pediu, nem para nada ilegal;</li>
          <li>usar o WhatsApp de acordo com as regras do próprio WhatsApp.</li>
        </Lista>
        <p>Podemos suspender uma conta que viole estas regras, com aviso, salvo quando houver risco imediato a terceiros.</p>
      </Secao>

      <Secao titulo="11. Dados dos seus clientes">
        <p>
          O escritório é o <strong className="text-texto">controlador</strong> dos dados dos clientes que cadastra; nós somos{" "}
          <strong className="text-texto">operadores</strong> e tratamos esses dados só para prestar o serviço, conforme a <LinkPrivacidade />. Cabe ao
          escritório informar os clientes e atender aos pedidos deles; nós ajudamos com o que o app permite (correção, exclusão, exportação). Os
          dados e documentos de um cliente ficam visíveis ao corretor parceiro que o indicou.
        </p>
      </Secao>

      <Secao titulo="12. Disponibilidade e responsabilidade">
        <Lista>
          <li>Trabalhamos para manter o app no ar, mas pode haver interrupções para manutenção ou por falhas de terceiros (hospedagem, Asaas, e-mail).</li>
          <li>Fazemos backup diário. Recomendamos exportar seus dados de tempos em tempos.</li>
          <li>Não respondemos por decisões de crédito, pelo resultado dos processos junto à Caixa nem por mensagens que você envia pelo WhatsApp.</li>
        </Lista>
      </Secao>

      <Secao titulo="13. Mudanças nestes termos">
        <p>
          Avisamos no app e por e-mail pelo menos 15 dias antes (30 dias para mudança de preço). Se não concordar, você pode cancelar antes de a
          mudança valer.
        </p>
      </Secao>

      <Secao titulo="14. Lei e foro">
        <p>
          Vale a lei brasileira. Fica eleito o foro da comarca da sede do fornecedor, Presidente Prudente/SP, ressalvado o direito do consumidor de
          propor ação no foro do próprio domicílio (CDC, art. 101, I).
        </p>
      </Secao>
    </Pagina>
  );
}

export function Privacidade() {
  return (
    <Pagina titulo="Política de Privacidade" rotuloNav="Navegação da Política de Privacidade">
      <Secao titulo="1. Quem somos">
        <p>
          A Central do Correspondente é um aplicativo para correspondentes bancários acompanharem processos de financiamento habitacional. É
          oferecida por <strong className="text-texto">{FORNECEDOR.razaoSocial}</strong>, CNPJ <strong className="text-texto">{FORNECEDOR.cnpj}</strong>,
          com sede em {FORNECEDOR.endereco} (“nós”).
        </p>
        <p>
          Contato para assuntos de privacidade e para exercer os seus direitos: <Email />. Respondemos em até 15 dias.
        </p>
      </Secao>

      <Secao titulo="2. Dois papéis diferentes">
        <Tabela
          cabecalho={["Dados", "Quem decide sobre eles (controlador)", "Nosso papel"]}
          linhas={[
            ["Dados de quem assina e usa o app (gestor, funcionária, corretor parceiro)", "Nós", "Controlador"],
            [
              "Dados dos clientes do escritório (compradores, documentos, processos)",
              "O escritório correspondente que os cadastra",
              <><strong className="text-texto">Operador</strong>: tratamos só para prestar o serviço, conforme as instruções do escritório</>,
            ],
          ]}
        />
        <p>
          Se você é cliente de um escritório e quer acessar, corrigir ou apagar seus dados, fale primeiro com o escritório que atende você. Se nos
          procurar, encaminhamos o pedido a ele.
        </p>
      </Secao>

      <Secao titulo="3. Quais dados tratamos, para quê e com qual base legal">
        <Tabela
          cabecalho={["Dados", "Para quê", "Base legal (LGPD)"]}
          linhas={[
            ["Nome, e-mail e senha (guardada só como hash) de cada usuário", "Criar a conta, entrar, convidar a equipe, recuperar a senha", "Execução de contrato (art. 7º, V)"],
            ["Nome do escritório e CPF ou CNPJ do titular da assinatura", "Emitir a cobrança e identificar o assinante", "Execução de contrato (art. 7º, V) e obrigação legal (art. 7º, II)"],
            ["Status da assinatura, plano, faturas e identificadores do Asaas", "Cobrar, controlar atraso, suspensão, cancelamento e arrependimento", "Execução de contrato e obrigação legal"],
            ["Versão dos termos aceita e data do aceite", "Provar o aceite", "Execução de contrato e exercício regular de direitos (art. 7º, VI)"],
            [
              "Registro de acesso (IP e horário de cada entrada no app) e de alterações (quem abriu, alterou ou baixou um cliente, quando)",
              "Segurança e prova de quem fez o quê",
              "Obrigação legal (art. 7º, II; Marco Civil da Internet, art. 15) para o registro de acesso; legítimo interesse (art. 7º, IX) para o de alterações",
            ],
            ["Endereço de inscrição de notificação do aparelho (push), quando o lembrete estiver disponível", "Enviar o lembrete diário das cobranças, se você ativar", "Execução de contrato; só com a sua permissão no navegador"],
            [
              "Uso do app por escritório (telas abertas, passos do cadastro e da assinatura, sem nome, e-mail, IP ou texto digitado)",
              "Medir e melhorar o produto",
              "Legítimo interesse (art. 7º, IX); guardado por 13 meses",
            ],
            ["Dados dos clientes do escritório (nome, CPF, contato, renda, etapa do processo, documentos)", "Prestar o serviço ao escritório", "Definida pelo escritório controlador; nós seguimos as instruções dele"],
          ]}
        />
        <p>
          <strong className="text-texto">Não coletamos</strong> dados de cartão: o pagamento é feito na página do Asaas. Não usamos cookies de
          rastreamento nem de publicidade; só o cookie de sessão necessário para manter você conectado. O navegador também guarda, só no seu
          aparelho: o último escritório aberto e um sinal de que há sessão, para abrir o app mais rápido; enquanto a aba estiver aberta, um
          identificador anônimo de uso (sem nome nem e-mail) e o nome do cliente da última cobrança aberta no WhatsApp, para perguntar se ela foi
          enviada.
        </p>
      </Secao>

      <Secao titulo="4. Com quem compartilhamos">
        <p>Só com empresas necessárias para o serviço funcionar (suboperadores), cada uma limitada à sua função:</p>
        <Tabela
          cabecalho={["Empresa", "Função", "Dados", "Onde"]}
          linhas={[
            ["Asaas Gestão Financeira", "Cobrança (cartão, Pix, boleto)", "Nome, CPF/CNPJ e e-mail do titular da assinatura", "Brasil"],
            ["Supabase", "Banco de dados e arquivos", "Todos os dados do app", "São Paulo, Brasil"],
            ["Cloudflare", "Hospedagem do app e rede", "Dados em trânsito", "Rede global"],
            ["Resend", "Envio de e-mails do serviço", "E-mail e conteúdo da mensagem (sem dados de clientes do escritório)", "Envio em São Paulo; empresa nos EUA"],
            ["Serviços de notificação do navegador (Google, Apple, Mozilla)", "Entregar o lembrete push", "Mensagem cifrada, sem nome nem CPF", "Conforme o navegador"],
          ]}
        />
        <p>
          O Asaas também trata dados como controlador para as próprias obrigações legais de instituição de pagamento (por exemplo, prevenção à
          lavagem de dinheiro), conforme a política de privacidade dele.
        </p>
        <p>
          <strong className="text-texto">Dentro do escritório:</strong> no plano Com corretores, os dados e documentos de um cliente ficam visíveis ao
          corretor parceiro que o indicou e à equipe do escritório. Funcionárias e corretores não veem comissões nem receita.
        </p>
        <p>Não vendemos dados. Só entregamos dados a autoridades quando a lei ou uma ordem judicial exigir.</p>
      </Secao>

      <Secao titulo="5. Transferência internacional">
        <p>
          Alguns suboperadores ficam ou têm sede fora do Brasil (Cloudflare, Resend e os serviços de push). O banco e os arquivos ficam no Brasil.
          Essas transferências seguem o art. 33 da LGPD, com as garantias contratuais de proteção de dados desses fornecedores.
        </p>
      </Secao>

      <Secao titulo="6. Por quanto tempo guardamos">
        <Tabela
          cabecalho={["Dados", "Prazo"]}
          linhas={[
            ["Documentos anexados aos clientes", "Apagados 30 dias depois da assinatura do contrato ou do cancelamento do processo, com aviso 5 dias antes"],
            [
              "Conta, equipe e clientes do escritório",
              <>
                Enquanto a assinatura existir. Conta 90 dias em modo leitura sem pagamento, ou 90 dias depois do fim de uma cortesia sem assinatura,
                passa a cancelada, com aviso por e-mail. Depois do cancelamento: <strong className="text-texto">90 dias</strong> para o gestor exportar,
                com aviso por e-mail 7 dias antes, e então exclusão definitiva (inclui os anexos e os usuários que não participam de outro escritório)
              </>,
            ],
            [
              "Registros de cobrança e de aceite dos termos",
              "5 anos depois do fim da assinatura (prazo legal de cobrança e obrigações fiscais); depois da exclusão da conta, só o registro mínimo: escritório, CPF/CNPJ do titular, versão e data do aceite, datas da assinatura",
            ],
            ["Cadastro e faturas no Asaas", "Ficam com o Asaas, pelo prazo das obrigações legais dele como instituição de pagamento"],
            ["Registros de acesso ao app (IP e horário de cada entrada)", "6 meses (Marco Civil da Internet, art. 15), mesmo depois da exclusão da conta"],
            ["Inscrição de notificação push", "Até você desativar, sair da conta, ser desativado do escritório ou o aparelho deixar de aceitar"],
            ["Cópias de segurança", "Somem no ciclo do backup do provedor, em até 7 dias depois da exclusão"],
          ]}
        />
      </Secao>

      <Secao titulo="7. Notificações">
        <p>O lembrete diário (push e e-mail) ainda está chegando ao app. Quando estiver disponível, funciona assim:</p>
        <Lista>
          <li><strong className="text-texto">Push:</strong> só se você ativar no app. Você desativa no mesmo lugar ou nas configurações do navegador.</li>
          <li>
            <strong className="text-texto">E-mail diário de cobranças:</strong> vai para gestor e funcionária quando há cobranças no dia. Dá para desligar
            no app ou pelo link no fim de cada e-mail.
          </li>
          <li>Os lembretes trazem <strong className="text-texto">só a quantidade</strong> de cobranças e um link para o app. Nunca o nome, o CPF ou valores dos clientes.</li>
          <li>
            E-mails necessários ao serviço (confirmação de cadastro, senha, convite, fatura, aviso de exclusão de anexos, atraso) não podem ser
            desligados enquanto a conta existir.
          </li>
        </Lista>
      </Secao>

      <Secao titulo="8. Seus direitos (LGPD, art. 18)">
        <p>
          Você pode pedir: confirmação de que tratamos seus dados; acesso; correção; anonimização, bloqueio ou eliminação do que for desnecessário;
          portabilidade; informação sobre com quem compartilhamos; e revisão de consentimento, quando houver. O gestor também pode exportar os dados
          do escritório pelo próprio app.
        </p>
        <p>
          Peça pelo e-mail da seção 1. Podemos pedir uma confirmação de identidade antes de atender. Você também pode reclamar à Autoridade Nacional
          de Proteção de Dados (ANPD).
        </p>
      </Secao>

      <Secao titulo="9. Segurança">
        <Lista>
          <li>Cada escritório fica isolado no banco por regras de segurança por linha (RLS); um escritório não lê os dados de outro.</li>
          <li>Documentos em armazenamento privado, baixados só por links temporários de até 5 minutos, depois de conferir a permissão.</li>
          <li>Senhas guardadas só como hash; conexões cifradas (HTTPS).</li>
          <li>Registro de quem abriu, alterou ou baixou cada cliente.</li>
          <li>
            Se houver um incidente de segurança que possa causar risco ou dano relevante, avisamos os escritórios afetados e a ANPD nos prazos da
            Resolução CD/ANPD nº 15/2024.
          </li>
        </Lista>
      </Secao>

      <Secao titulo="10. Mudanças nesta política">
        <p>Avisamos no app e por e-mail pelo menos 15 dias antes de qualquer mudança relevante. A versão e a data ficam no topo desta página.</p>
      </Secao>
    </Pagina>
  );
}
