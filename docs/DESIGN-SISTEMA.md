# Sistema visual da Central do Correspondente

Referência de cores, tipografia, espaçamento e componentes base do app. Os tokens moram em `src/index.css`; as telas usam só tokens (RNF-02), nunca cor fixa. O contraste de cada par abaixo é conferido pelo teste `src/contraste.test.ts`, que lê os valores do próprio `src/index.css`.

## 1. Princípios

1. Fundo quase preto; a página nunca é preto puro.
2. As superfícies se separam por tom (três níveis), não por sombra.
3. Borda fina de 1px: decorativa em cartão e divisória, mais clara em campo e controle.
4. Um acento azul, só funcional: link, foco, item ativo, ícone de destaque.
5. Densidade compacta: tela de trabalho cabe na tela, sem respiro de página de marketing.

## 2. Cores

Só tema escuro no app (`color-scheme: dark`). A exceção temporária é a classe `.tema-claro`, usada apenas pela `Landing.tsx` até ela migrar para este sistema; quando migrar, o bloco sai.

| Token | Valor | Uso | Contraste (sobre `--fundo` / `--superficie` / `--superficie-sutil`) |
|---|---|---|---|
| `--fundo` | `#0a0a0a` | Fundo da página (nível 0) e fundo de campo | — |
| `--superficie` | `#141414` | Menu lateral, painéis, seções (nível 1) | — |
| `--superficie-sutil` | `#1e1e1e` | Cartão, linha em foco/hover, hover do botão secundário, osso do esqueleto (nível 2) | — |
| `--borda` | `#313131` | Divisória e contorno de cartão (decorativo) | não precisa de 3:1 (não é controle) |
| `--borda-campo` | `#6b6b6b` | Contorno de campo, checkbox, rádio, botão secundário | 3,72 / 3,46 / 3,13 :1 (mínimo 3:1) |
| `--texto` | `#ffffff` | Texto principal | 19,80 / 18,42 / 16,67 :1 |
| `--texto-2` | `#a7a7a7` | Texto secundário, rótulos, legendas | 8,23 / 7,66 / 6,93 :1 |
| `--texto-3` | `#8c8c8c` | Placeholder, texto desabilitado, metadado | 5,89 / 5,48 / 4,96 :1 |
| `--marca` | `#ffffff` | Fundo do botão primário | — |
| `--marca-texto` | `#0a0a0a` | Texto do botão primário | 19,80:1 sobre `--marca` |
| `--marca-forte` | `#e5e5e5` | Hover do botão primário | — |
| `--acento` | `#6798ff` | Ícone de destaque, item ativo do menu, link, traço de gráfico | 7,08 / 6,59 / 5,96 :1 |
| `--acento-suave` | `#1e1e1e` | Fundo do item ativo do menu | — |
| `--foco` | `#6798ff` | Anel de foco (2px, afastado 2px) | 7,08 / 6,59 / 5,96 :1 |
| `--faixa` / `--faixa-texto` | `#6798ff` / `#0a0a0a` | Faixa de anúncio (só página pública) | 7,08:1 (texto branco daria 2,80:1) |
| `--perigo` | `#fca5a5` | Texto de erro, borda de campo inválido, botão destrutivo | 10,43 / 9,71 / 8,78 :1 |
| `--perigo-fundo` | `#2a1214` | Fundo do aviso de erro, de conta suspensa e do erro de tela | `--perigo` sobre ele: 9,26:1 |
| `--aviso-fundo` / `--aviso-texto` | `#2b180c` / `#fdba74` | "Em atraso", "aguardando pagamento" | 10,05:1 |
| `--ok-fundo` / `--ok-texto` | `#0f291a` / `#6ee7a8` | "Ativa", "pago", "salvo" | 10,10:1 |
| `--logo-azul` | `#6798ff` | Parte azul do logo | — |

Mínimos: 4,5:1 para texto (WCAG 2.1 AA, 1.4.3) e 3:1 para contorno de controle e foco (1.4.11).

## 3. Tipografia

Host Grotesk no texto e JetBrains Mono em rótulos, códigos e números.

| Papel | Tamanho / altura | Peso | Tracking | Onde |
|---|---|---|---|---|
| rótulo mono | 12 / 1.4 | 400 mono, maiúsculas | +0.85px | Rótulo de seção, selo de status, código |
| corpo-p | 14 / 1.5 | 400 | -0.17px | Tabela, legenda, ajuda |
| corpo | 16 / 1.5 | 400 | -0.19px | Texto corrido e campos de formulário (16px evita o zoom do iOS) |
| subtítulo | 20 / 1.4 | 500 | -0.42px | Título de cartão |
| título-p | 24 / 1.33 | 600 | -0.5px | Título de tela no celular |
| título | 32 / 1.2 | 600 | -0.7px | Título de tela no desktop |
| número grande | 40 / 1.2 | 600 mono tabular | -0.84px | Indicador (VGV, total de cobranças) |
| display | 56–64 | 600 | -2.0 a -2.3px | Só na página pública |

- Nada abaixo de 14px, exceto o rótulo mono de 12px, sempre curto e em maiúsculas (nunca frase).
- Dinheiro e datas em tabela usam `.font-mono-tabular`, para os dígitos alinharem.

### Como as fontes são servidas

- O app serve as próprias fontes, sem CDN de terceiros: o visitante não tem o IP enviado a outro serviço.
- Arquivos em `public/fonts/`: `HostGrotesk-latin.woff2`, `HostGrotesk-latin-ext.woff2` (variável, 400–700), `JetBrainsMono-latin.woff2`, `JetBrainsMono-latin-ext.woff2` (variável, 400–500). São os subsets oficiais latin e latin-ext publicados pelo Google Fonts a partir do repositório `google/fonts`, sem renomear a família nem editar o arquivo. Os dois subsets cobrem o português.
- Licença: SIL Open Font License 1.1, que permite hospedar e distribuir. Um arquivo por fonte, com o copyright original: `public/fonts/HostGrotesk-OFL.txt` e `public/fonts/JetBrainsMono-OFL.txt`.
- `@font-face` em `src/index.css`, um bloco por subset, com `font-display: swap` e o `unicode-range` do subset (o navegador só baixa o latin-ext se a página tiver um caractere dele).
- `index.html` faz `preload` só da Host Grotesk latin, a fonte do primeiro quadro.
- Para trocar a versão de uma fonte: baixar os dois subsets novos da mesma origem, substituir os arquivos com o mesmo nome e conferir o `unicode-range`.

## 4. Espaçamento, raio, borda, layout e movimento

- **Espaçamento**, base 8px: `8, 16, 24, 32, 40, 64, 96`. Dentro de componente, 8–16; entre blocos de uma tela, 24–32; seções de página pública, 64–96.
- **Raio:** 8px (`--raio`, `rounded-lg`) em botão, campo, cartão, diálogo e painel; 4px em selo e etiqueta. Sem `rounded-xl` e sem botão ou cartão em pílula (avatar redondo pode).
- **Borda:** 1px sempre. Campo e controle com `--borda-campo`; cartão e divisória com `--borda`.
- **Toque:** área mínima de 44×44px (`min-h-11`).
- **Layout:** menu lateral de 240px a partir de 900px; conteúdo com largura máxima de 1200px; margem lateral de 16px no celular.
- **Movimento:** 120ms em hover e foco, 200ms ao abrir diálogo ou painel, 300ms no máximo, curva `cubic-bezier(0.2, 0, 0, 1)`. Só `opacity` e `transform`. Com `prefers-reduced-motion: reduce`, sem deslocamento: só troca de opacidade em até 120ms (o esqueleto para de pulsar).
- **Grade de fundo** (`.blueprint-grid`): só em tela pública (login, cadastro, página de venda), nunca atrás de lista ou formulário de trabalho.

## 5. Componentes base

Em `src/componentes/ui.tsx`, `campos.tsx`, `Esqueleto.tsx`, `PainelLateral.tsx` e `FaixaConta.tsx`.

| Componente | Visual | Estados |
|---|---|---|
| `Botao` | 14px peso 500, raio 8, `min-h-11`, padding 16×10. `primario`: fundo `--marca`, texto `--marca-texto`. `secundario`: transparente, borda `--borda-campo`, hover `--superficie-sutil`. `perigo`: borda e texto `--perigo`. `fantasma`: sem borda. | normal, hover, foco (anel), pressionado (desce 1px), desabilitado (opacidade 0,6), carregando (`aria-busy`, o rótulo diz o que está fazendo: "Salvando…") |
| `Campo`, `CampoTexto`, `CampoDinheiro`, `CampoEscolha` | Fundo `--fundo`, borda `--borda-campo`, raio 8, 16px, placeholder `--texto-3`. Rótulo sempre visível acima; dica abaixo em `--texto-2`; erro abaixo em `--perigo`, ligado por `aria-describedby`. | vazio, foco, preenchido, inválido (`aria-invalid`, borda `--perigo`), desabilitado |
| `Cartao` | Fundo `--superficie-sutil`, borda `--borda`, raio 8, padding 24. Sem sombra, sem levantar no hover. | — |
| `Aviso` | Tons `info` (superfície e borda), `atencao` (`--aviso-*`), `ok` (`--ok-*`), `erro` (`--perigo-fundo` com texto e borda `--perigo`). `erro` usa `role="alert"`; os outros, `role="status"`. | — |
| `TelaSimples` | Formulário centralizado (entrar, cadastro, convite) num painel `--superficie` com borda `--borda` e raio 8. | — |
| `PainelLateral` | `<dialog>` à direita no desktop (640px), tela cheia no celular; fundo `--fundo`, cabeçalho `--superficie`, fundo de trás preto a 60%. | aberto, fechado (Esc, clique fora, botão Fechar) |
| `FaixaConta` | Faixa de largura total abaixo do cabeçalho do escritório, com o texto do status da conta por perfil e um botão (só o gestor). Não fecha. Tons `info`, `atencao` e `erro`; região viva desde o começo, então só uma mudança durante o uso é anunciada. | por status × perfil (`faixaDaConta`) |
| `Selo` | 12px mono em maiúsculas, raio 4, padding 2×8, fundo e texto do tom (`ok`, `atencao`, `erro`, `neutro`). Sempre com texto. | por tom |
| `Rotulo` | Eyebrow 12px mono em maiúsculas, `--texto-2`, acima do título. | — |
| `Dialogo` | `<dialog>` nativo com `showModal()`: fundo `--superficie`, borda `--borda`, raio 8, fundo de trás preto a 60%; título por `aria-labelledby`; ações no rodapé (primária à direita no desktop, em cima no celular). Foco inicial no controle com `data-foco-inicial` (o "Cancelar" dos destrutivos) ou no primeiro; Esc e clique fora fecham, menos enquanto envia; ao fechar, o foco volta a quem abriu. No celular vira folha de baixo para cima (`max-height: 90dvh`). | aberto, enviando, erro dentro do diálogo |
| `EstadoVazio` | Cartão com título 20px, uma frase e uma ação. Sem ilustração. | — |
| `ErroTela` | "Não conseguimos carregar esta tela." + "Tentar de novo" (refaz a consulta), no tom `erro`. | — |
| Esqueleto (`.osso`) | Osso `--superficie-sutil` com o formato do conteúdo que vai chegar; nunca spinner de tela inteira. | pulsando; parado com movimento reduzido |

## 6. Faça / não faça

**Faça**
- Use só tokens; cor nova entra como token, com o contraste conferido no teste.
- Separe níveis por tom de superfície e borda de 1px.
- Use cor de status (perigo, aviso, ok) só em selo, aviso e texto de erro, e sempre junto de texto (nunca só cor, WCAG 1.4.1).
- Mantenha o rótulo do campo visível e o erro ligado ao campo.
- Deixe o anel de foco aparecer em todo controle.

**Não faça**
- Sombra ou gradiente para separar camadas.
- Azul como fundo de botão ou de bloco de conteúdo.
- Texto branco sobre azul.
- `#000000` como fundo de página.
- Raio maior que 8px ou botão em pílula.
- Animar largura, altura ou posição (força layout).
