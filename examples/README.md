# Exemplos

Tudo nesta pasta é **sintético**: a "Loja Exemplo" é uma loja inventada, com um assistente de WhatsApp inventado. Nenhum arquivo aqui veio de um bot, de um cliente ou de um fluxo real. Os exemplos existem para os tutoriais rodarem **sem acesso ao Blip**.

> O fluxo foi montado com os construtores de `src/blocos.js`, no formato observado em fluxos reais, e serviu de fluxo do bot `[DEV]` nos testes de 22/12/2026. Use-o para aprender e testar a ferramenta, ou num bot `[DEV]` vazio; nunca num bot em uso.

## Arquivos

| Arquivo | O que é | Usado em |
|---|---|---|
| `fluxo-loja.json` | Fluxo da Loja Exemplo (10 blocos, 2 scripts, 2 Recursos), no formato que o `pull` grava | tutoriais 01 a 06 |
| `fluxo-com-problemas.json` | O mesmo fluxo com 3 defeitos de propósito: sem bloco inicial, uma saída solta e um script recusado pelo Blip | tutorial 02 |
| `acoes-globais-loja.json` | Ações globais da Loja Exemplo (uma ação de entrada "Guardar canal"), na forma de um bloco do Builder, como num bot real. Semente do simulador (`--acoes-globais`) | tutoriais 01 e 05 |
| `menu-loja.json` | Especificação do menu principal (3 opções) | tutorial 07 |
| `menu-com-problemas.json` | Menu que estoura os limites do WhatsApp de propósito | tutorial 07 |
| `recursos/` | Os Recursos que os scripts do fluxo leem (`lojaOpcoesMenu`, `lojaFormatoPedido`); também serve de semente para o simulador (`--recursos`) | tutorial 06 |
| `scripts/` | Os scripts do fluxo como arquivos `.js`, uma versão nova de um deles e um script com problemas de propósito | tutorial 06 |
| `conversas/loja.roteiro.json` | Seis cenários de conversa da Loja Exemplo, com o que se espera de cada um (blocos, mensagens, variáveis) | [`conversa --roteiro`](../docs/referencia/comandos.md#conversa---roteiro), tutorial 02, `test/conversa.test.js` |
| `subbot/` | Uma especificação de subbot da Loja Exemplo (`loja.subbot.json`, 12 blocos (13 no fluxo, com o "Exceções"), usa `menu-loja.json`, com uma chamada HTTP e scripts em `scripts/`, um deles com a leitura protegida) e o roteiro de conversa que o `subbot gerar` roda no fluxo montado; e `destinos.subbot.json`, com saídas para outro serviço do roteador (retenção), para o atendimento humano por fila e de volta ao roteador, e o roteiro `destinos.roteiro.json` | [`subbot gerar`](../docs/referencia/comandos.md#subbot-gerar), [referência do subbot.json](../docs/referencia/subbot-json.md), `test/subbot.test.js`, `test/subbot-destinos.test.js` |
| `testar-scripts.js` | Roda os scripts no sandbox local com os Recursos e confere cada caso | tutorial 06 |
| `ops/alteracao-loja.ops.json` | Uma alteração completa com 5 operações | tutorial 03 |
| `ops/expect-falha.ops.json` | Uma operação cujo `expect` para a execução | tutorial 03 |
| `ops/referencia/` | Um arquivo por operação de `apply` | [referência de operações](../docs/referencia/operacoes.md) |
| `ops/equipe/` | Alterações de três pessoas sobre a mesma base (uma gera conflito) | tutorial 04 |
| `simulador/` | Um simulador mínimo da API de comandos, com bots e `.env` **fictícios**; `--acoes-globais` e `--configuracao` semeiam as outras partes com qualquer JSON e `--recursos <pasta>` semeia os Recursos (um `.txt` ou `.json` por Recurso) | tutoriais 01, 05 e 06, testes do `doctor`, do `backup`, do `recursos` e do `push --parte acoes-globais` |
| `biblioteca/` | Uma Biblioteca de funções guardada no projeto: `biblioteca.json` com duas funções (`formatarCpf`, com a função de entrada `run`, e `primeiroNome`) e o `.js` de cada uma | [`biblioteca`](../docs/referencia/comandos.md#biblioteca), `test/biblioteca.test.js` |
| `teste-dev/` | Arquivos do roteiro de teste num bot `[DEV]`: um modelo de operação que renomeia um bloco (troque o título antes de usar), dois Recursos de teste, uma ação global de teste `script-v2.js`, que lista os scripts `ExecuteScriptV2` de um fluxo e prepara um `setScript` que só acrescenta uma linha de comentário no fim do código, e `subbot-teste.subbot.json` com o roteiro dele, para o teste opcional F (subbot com menu em lista e em texto num bot vazio) | [roteiro de teste no DEV](../docs/teste-no-dev.md), `test/teste-no-dev.test.js` |
| `demanda-modelo/` | Esqueleto de pasta para um chamado novo, com um `demanda.json` de exemplo; é o que o `demanda novo` copia | tutorial 08 |

## O fluxo da Loja Exemplo

```text
Início ──► [INPUT] Menu principal ──(opcaoMenu = horarios)──► Horários ──────────────► Despedida ──► Início
                │  script "Normalizar opção"                                              ▲
                ├──(opcaoMenu = pedido)────► [INPUT] Número do pedido ──(valido)──► Status do pedido
                │                               │  script "Validar pedido"                 │
                │                               └──(padrão)──► Pedido não encontrado ──► volta ao número
                ├──(opcaoMenu = atendente)──► Falar com atendente ──────────────────────► Despedida
                └──(padrão)──► Opção inválida ──► volta ao menu

Promoção de inverno (desativado): nenhum bloco leva a ele (o "validar" avisa).
```

## Como os arquivos foram gerados

- `recursos/lojaOpcoesMenu.json` é a parte "Regex" da saída de `node bin/blipflow.js menu examples/menu-loja.json`.
- Os scripts dentro de `fluxo-loja.json` são cópias de `scripts/normalizarOpcao.js` e `scripts/validarPedido.js`.
- `fluxo-com-problemas.json` é `fluxo-loja.json` sem o bloco "Horários", com `root` desligado em "Início" e com `scripts/com-problemas.js` no lugar de "Validar pedido".
