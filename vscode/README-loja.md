# Blipflow

Ferramentas para quem desenvolve chatbots no **Builder do Blip** por código: edite os scripts do fluxo no VS Code, simule conversas, rode roteiros de teste, compare versões e bots e grave o rascunho de bots de desenvolvimento e homologação.

> Projeto independente. Não é um produto do Blip nem do WhatsApp, e não tem vínculo com eles.

## Para começar

1. Abra o `.json` de um fluxo do Builder (o do botão **Baixar fluxo**). Não precisa de pasta aberta.
2. Clique no ícone do Blipflow, na barra de atividades. A visão **Fluxo** mostra os blocos, as ações, os scripts, as saídas e os Recursos.
3. Clique num script para abri-lo como `.js`. Ao salvar, o código volta para o fluxo.

Requer VS Code 1.90 ou mais recente, ou um editor compatível, no Windows, Linux ou macOS.

## Sem falar com o Blip

- **Scripts como arquivos `.js`**, com autocompletar para o Executar script (ES5) e o Executar script 2.0, e para as variáveis `{{...}}` do fluxo.
- **Segredo escrito direto no fluxo** (senha, token ou chave) apontado sem mostrar o valor.
- **Achados no painel Problemas**: saídas para blocos que não existem, scripts vazios, variáveis e Recursos que ninguém define, código que o Blip recusa (como `.match()`, com correção rápida).
- **Conversa simulada**: o modo **Conversar** mostra só as falas, e o **Depurar**, cada bloco, com ações e variáveis. Chamadas HTTP não saem da sua máquina.
- **Roteiros de teste** (`*.roteiro.json`) no Test Explorer, um teste por cenário. A conversa simulada vira um cenário com **Salvar como teste…**.
- **Comparar conversas:** os mesmos cenários no fluxo de antes e no de depois da mudança, lado a lado, com o que muda para quem conversa com o bot.
- **Desenho do fluxo** com as posições do Builder, zoom, busca, os blocos com problema marcados e o que os roteiros ainda não testam.
- **Textos do bot numa tabela**: todas as mensagens, menus e botões, para revisar e mudar ali mesmo, com aviso do limite do WhatsApp e de variável perdida. Para o cliente revisar, os textos vão e voltam numa planilha.
- **Variáveis do fluxo**: quem grava e quem lê cada uma, e a troca do nome em todos os usos de uma vez, com o diff antes de gravar.
- **Comparar fluxos** lado a lado, com relatório em Markdown.
- **Juntar o trabalho da equipe** (merge): os conflitos aparecem lado a lado, para escolher o valor de cada um.
- **Subbots** a partir de uma especificação (`*.subbot.json`), num formulário com pré-visualização.
- **Biblioteca de funções** guardada no projeto, conferida enquanto você digita.
- Aplicar operações em lote, gerar menus do WhatsApp e conferir demandas, tudo pela paleta (digite **Blipflow**).

## Com o Blip

A visão **Bots** lista os bots do `bots.json` da pasta, com o ambiente de cada um (`dev`, `hmg` ou `prd`). Dá para criar o arquivo pela extensão ou importar os bots de um `.env`.

- **Roteadores em árvore:** a visão **Abertos** mostra cada roteador do `bots.json` com os bots que ele atende. **Conversar** começa no roteador ou em qualquer bot, baixa o que faltar e segue de um bot para outro no mesmo painel. **Testar** confere o fluxo, os Recursos e os roteiros. Cada item se fecha sozinho, sem apagar arquivo, e a lista volta quando você reabre a IDE.
- **Preparar conversa:** baixa do bot e do roteador só o que o fluxo usa, com senhas e tokens ocultos, e mostra o que falta antes da primeira mensagem simulada. As respostas de API, as variáveis e o contato se preenchem no painel, com valores fictícios, e dá para simular a falha de uma API. Quando a conversa vai para outro bot, ela segue com ele no mesmo painel.
- **Ler:** baixar o rascunho ou o publicado, com os Recursos que o fluxo usa, fazer backup completo, baixar os Recursos e conferir a conexão.
- **Procurar em todos os bots** um Recurso, uma variável, uma URL ou qualquer texto, no fluxo e nas ações globais.
- **Comparar dois bots** (DEV × HMG × PRD): o que falta ou difere no fluxo, nas ações globais e nos nomes dos Recursos.
- **Gravar, só em DEV e HMG:** o fluxo e as ações globais no rascunho, e os Recursos. A extensão simula, mostra o que muda, pede confirmação, guarda um backup, grava e relê para conferir. Um botão desfaz o último envio, se ninguém mexeu no rascunho depois.
- **Acompanhar:** a barra de status avisa se o rascunho mudou no Builder desde o último pull ou push.

Nada é publicado no bot: você confere no Builder e publica por lá. Bots marcados como `prd` não recebem gravação.

## Com o simulador

A barra de status diz se ele está ligado, e o clique liga, para, reinicia ou abre a página. Bots de um Blip local de ensaio, o blipflow-simulador, aparecem como **SIMULADO**, e a chave deles não sai da máquina. **Criar bot no simulador** cria um bot novo ali, com a chave já guardada no cofre. **Levar para o simulador**, na visão Abertos, põe lá um roteador com os bots já baixados.

## Chaves e dados

- As chaves dos bots ficam no cofre de senhas do sistema (no Windows, o Gerenciador de Credenciais). Elas não vão para as configurações nem para o `bots.json`.
- A extensão só se conecta ao endereço da API do Blip que você cadastra com a chave de cada bot. Não há telemetria.
- Numa pasta não confiável (modo restrito), ela não roda os scripts do fluxo nem fala com o Blip.

## Configurações

| Configuração | O que faz |
|---|---|
| `blipflow.diagnosticos.ativos` | liga ou desliga os achados no painel Problemas |
| `blipflow.diagnosticos.atrasoMs` | espera depois da última tecla antes de conferir |
| `blipflow.push.vigiarMinutos` | por quanto tempo vigiar o rascunho depois de gravar; 0 desliga |
| `blipflow.rascunho.conferirMinutos` | intervalo entre as leituras do rascunho na barra de status; 0 desliga |

O que mudou em cada versão está na aba de mudanças desta página.

## Licença

MIT. O texto está no `LICENSE.txt` da extensão.
