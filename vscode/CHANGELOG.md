# Mudanças

## 0.19.0 (02/01/2027)

- **Simulador ligado ou desligado, na barra de status:** aparece quando a pasta dele está aberta. O clique abre a página, reinicia, para ou liga.
- **Parar o simulador** e **Reiniciar o simulador**, no menu `…` das visões Abertos e Bots e na paleta. Valem mesmo para um simulador ligado fora da IDE. Os bots e as conversas ficam guardados, e a página que estava numa aba é reaberta com o endereço novo.

## 0.18.0 (02/01/2027)

- **Roteadores em árvore, sozinhos:** a visão **Abertos** já mostra os roteadores do `bots.json`, com os bots de cada um embaixo e o bot em que a conversa começa. Só lista; o fluxo é baixado quando você usar. O que você fecha não volta sozinho.
- **Conversar** a partir do roteador ou de qualquer bot: a conversa passa de um bot para outro **no mesmo painel**, e volta, com as variáveis e o contato. O bot que falta é baixado na hora.
- **Conversar ou Depurar:** o painel abre só com as falas, como o cliente vê, e diz o que o bot espera, com botões para responder. **Depurar** mostra os blocos, as ações e as variáveis, com as ações que não rodaram e as observações recolhidas.
- **Testar** num fluxo ou num roteador: confere o fluxo, os Recursos e as ações globais, começa a conversa e roda os roteiros dele. O resultado fica na árvore.
- **Recursos que faltam:** vêm do bot e do roteador sozinhos ao conversar; o que não existe em nenhum dos dois aparece com o nome, na árvore e no painel.
- **Levar para o simulador:** põe o roteador e os bots já baixados na pasta do blipflow-simulador e abre a página nele. Levar de novo atualiza o que veio do projeto.
- **A sessão continua:** ao reabrir a IDE, voltam os roteadores, as pastas, o fluxo da árvore e os painéis de conversa, desenho e textos, menos os que você fechou. Resposta com cara de senha ou token não é guardada.

## 0.17.0 (02/01/2027)

- **Abrir pelo roteador** (visão Abertos, menu do bot ou paleta): lê do Blip os serviços do roteador e baixa de uma vez o fluxo de cada bot que ele atende, com os Recursos. Dá também para só listar e baixar cada um com um clique. Só DEV e HMG, e só leitura.
- **Visão Abertos:** mostra os roteadores, as pastas de fluxos e os fluxos em uso, vários ao mesmo tempo. Cada um tem **Fechar**, que tira da lista e fecha as abas e os painéis dele, sem apagar arquivo, e **Baixar de novo do bot**. **Fechar todos** limpa tudo, e **Abrir pasta de fluxos** mostra os que já estão no computador.
- **Fechar fluxo**, na visão Fluxo, fecha o que está na árvore.
- **Roteador na visão Bots:** aparece como roteador e não oferece mais comandos de fluxo, que ele não tem. Quem tentar **Preparar conversa** ou **Baixar do bot** nele lê o motivo e quais bots usar, no lugar de "The requested resource was not found".
- **Conversar com o destino:** com o roteador aberto, a extensão sabe de que bot é cada serviço sem precisar do `servicos-roteador.json` escrito à mão.

## 0.16.1 (01/01/2027)

- **Conversa simulada: o conteúdo dinâmico aparece.** Um menu montado por script (`{{menu@type}}` e `{{contentMenu}}`) ou escrito como JSON do WhatsApp era pulado como "conteúdo não simulado", e o bot parecia não responder. Agora o texto aparece, com as opções para tocar.
- **Simulador num workspace com várias pastas:** **Ligar o simulador** e **Abrir a página do simulador** acham a pasta dele em qualquer posição. Antes, só valia a primeira pasta com `bots.json`, e a extensão pedia para abrir uma pasta que já estava aberta.

## 0.16.0 (01/01/2027)

- **Planilha dos textos do bot** (em Revisar textos do bot): **Exportar planilha** grava um CSV para quem revisa fora do editor, e **Importar planilha** mostra o antes e o depois e aplica só as linhas marcadas. Texto que mudou no fluxo depois da exportação vira conflito, e um desfazer volta a planilha inteira.
- **Conversa simulada: `const` e `let` como no Blip.** Um script do Executar script que declara de novo o nome de um parâmetro (`function run(hora) { const hora = … }`) ou muda um `const` parava a conversa com "Identifier … has already been declared". O interpretador do Blip aceita os dois, e agora o simulador também. No Script 2.0, continuam sendo erro, como lá.

## 0.15.0 (01/01/2027)

- **Revisar textos do bot** (visão Fluxo, editor do fluxo e menu do arquivo): todas as mensagens, menus e botões numa tabela, na ordem da conversa. Dá para mudar o texto ali mesmo, com aviso de limite do WhatsApp, de variável que sumiu e de opção usada numa condição. A troca fica no editor: Ctrl+Z desfaz, e nada é salvo sozinho.

## 0.14.0 (01/01/2027)

- **Baixar o fluxo traz os Recursos:** num bot DEV ou HMG, o **Baixar do bot** baixa junto os Recursos e as ações globais que o fluxo usa, prontos para a conversa simulada. Para baixar só o fluxo, desligue `blipflow.pull.recursos`.
- **Roteador achado sozinho:** quando o `bots.json` não diz qual é o roteador, a extensão o acha pelos Recursos que faltam e oferece gravá-lo no `bots.json`. Antes, um roteador escolhido errado ficava lembrado, e a lista dizia só "não existe no bot nem no roteador".

## 0.13.0 (31/12/2026)

- **Ligar o simulador** e **Abrir a página do simulador** (menu `…` da visão Bots): ligam o blipflow-simulador da pasta aberta num terminal e abrem a página numa aba da IDE. Clicar em **na IDE**, num bloco do passo a passo, mostra o bloco no fluxo e na árvore.
- **Roteiros de conversa:** tempo de espera, data escolhida, anexos, intenção informada, comandos e conteúdos com resposta informada e respostas em sequência também valem nos roteiros.
- **Regras da conversa simulada:** o campo `"regras"` de um roteiro troca regras não conferidas no Blip pelas do código de 2020 do Builder, e a validação avisa do "diferente de" com mais de um valor.

## 0.12.0 (29/12/2026)

- **Criar bot no simulador** (menu `…` da visão Bots): pede o nome e o ambiente, cria o bot no blipflow-simulador, guarda a chave no cofre e o põe no `bots.json`. Só com chave simulada e endereço desta máquina.
- A conversa simulada roda o **Script 2.0** que usa `context`, `time` e `request` (este, com as respostas informadas). Antes, ela parava com erro.
- Bots do **blipflow-simulador** aparecem como **SIMULADO** na lista, na barra de status e nas confirmações. A chave deles não sai da máquina, e guardar uma chave do Blip para um endereço local pede confirmação. Com o simulador desligado, o erro diz como ligar.
- Com o **Formatar ao salvar** ligado (o padrão no Antigravity), o editor reformatava o fluxo, o subbot e os scripts salvos. Agora a extensão avisa ao abrir um deles e oferece desligar a formatação só naquele projeto, para JSON e JavaScript.

## 0.11.0 (28/12/2026)

**Enviar as ações globais.** O **push** da extensão agora aceita um arquivo de ações globais, além do fluxo: simula, mostra o que entra, sai e muda, pede confirmação, faz backup, grava no rascunho e confere. A base é o último **Pull → Ações globais** do bot. Se o rascunho mudou depois do pull, ou tem alterações não publicadas, há uma confirmação para cada caso. **Conferir** e **Desfazer o último push** valem também para elas. Nada é publicado, e PRD continua recusado.

## 0.10.0 (27/12/2026)

**Procurar em todos os bots.** No título da visão Bots, a lupa procura um Recurso, uma variável, uma URL ou qualquer texto no fluxo e nas ações globais de todos os bots, para saber o que uma mudança afeta. Os segredos saem ocultos, e a cópia baixada em `busca-local/` permite repetir sem baixar de novo. Só lê. No CLI, `procurar <termo>`.

**Comparar dois bots.** Na visão Bots, **Comparar com outro bot** mostra o que falta ou difere no destino em relação ao bot escolhido (DEV × HMG × PRD): fluxo, ações globais e nomes dos Recursos, com o relatório em Markdown para o card. O que muda por ambiente vai no `equivalencias.json` da pasta. Só lê, também em PRD. No CLI, `comparar-bots <origem> <destino>`.

## 0.9.0 (27/12/2026)

**Segredo escrito direto no fluxo.** O `validar` e o painel Problemas apontam senha, token ou chave no fluxo e nas ações globais, sem mostrar o valor. O **push** recusa um segredo que a base não tinha, como já faz com erros novos, e as diferenças (`diff`, `diff --md` e a simulação) mostram `(oculto)` no lugar. Falsos positivos vão no `segredos-permitidos.json`.

## 0.8.1 (25/12/2026)

A 0.8.0 não chegou a sair na página Releases: esta versão traz também tudo o que está na seção dela.

**Corrigido: o Preparar conversa podia falhar no Windows.** Quando o antivírus ou o editor segurava por instantes a pasta recém-gravada, o comando parava com um erro de permissão e nada era gravado; era preciso clicar de novo. Agora ele insiste por até 2 segundos e, se a pasta continuar presa, diz que outro programa a está usando.

**Conversa simulada: preencher o que não se baixa do bot.** O **Preparar conversa** agora monta também o `respostas-http.json`, com cada requisição do fluxo e os campos do corpo que ele lê, e o `valores.json`, com as variáveis que vêm de fora, os dados do contato, `config.*` e `secret.*`. **Preencher**, em cada item da lista, abre o arquivo no lugar certo, e a conversa recomeça quando ele é salvo. Preparar de novo só acrescenta o que falta: o que você escreveu nunca muda. Um CPF, um e-mail ou um token nesses arquivos ganha um aviso.

**Responder agora e Simular falha.** Numa requisição sem resposta, o painel abre ali mesmo o status e o corpo; e um clique faz a API falhar, para ver o caminho de erro, sem perder a resposta. Duas requisições de mesmo título agora podem ter respostas diferentes, pelo endereço.

**Mais variáveis do Blip na conversa simulada.** `{{contact.name}}` e os outros dados do contato, `{{config.*}}`, `{{secret.*}}`, `{{calendar.*}}` (em Greenwich, como a ajuda do Blip diz), `{{state.*}}`, `{{random.*}}` e `{{application.*}}` deixam de sair vazios. Os roteiros aceitam `contato`, `config` e `segredos`.

**Conferir com o bot: o que mudou depois do preparo.** A conversa simulada usa o que foi baixado, e não dava para saber se o bot já era outro. O botão relê o bot e o roteador e marca com `⟳` o fluxo, as ações globais, a configuração e os Recursos que mudaram, surgiram ou saíram. **Atualizar o que mudou** troca só essas partes, sem tocar no que você preencheu ou editou. Quando a barra de status vê o rascunho mudar no Builder depois do preparo, o quadro da conversa avisa. No CLI, `preparar-conversa <bot> --atualizar`.

**Conversar com o destino.** Quando a conversa simulada termina num redirecionamento, um botão abre uma conversa nova com o outro bot, com a mensagem de contexto e, se o contexto do roteador estiver ligado, com as variáveis e o contato. Se o bot ainda não foi preparado, o botão prepara antes. Para isso, diga de que bot é cada serviço, no campo `"bot"` do `servicos-roteador.json`. A lista do que falta passou a mostrar se cada destino existe e está preparado, e **Preparar os destinos** baixa todos. No CLI, `preparar-conversa <bot> --com-destinos`.

**Corrigido: aviso errado ao preparar de novo.** Se o Windows não deixava apagar a cópia antiga da pasta, o erro dizia que nada tinha mudado, mas a pasta nova já estava valendo. Agora ele diz isso, e a sobra é apagada no preparo seguinte.

**Salvar cenário leva os Recursos junto.** Quando o cenário usa a pasta preparada, que fica fora do Git, a extensão oferece copiar os Recursos e as ações globais que ele usa, sem senhas e tokens, para o lado do roteiro. Assim ele roda no CI e na máquina dos colegas.

## 0.8.0 (25/12/2026)

**Escolher o lado de cada conflito do merge.** **Juntar cópias do fluxo (merge)** abre os conflitos num painel, com o valor da base e o de cada cópia lado a lado. Dá para usar um dos lados, comparar no editor de diferenças ou juntar os dois à mão. As escolhas ficam num `*.escolhas.json` ao lado do fluxo juntado, e um merge repetido as reaplica. Se uma cópia mudar depois, o conflito volta a pedir escolha. **Escolher nos conflitos do merge**, no botão direito desse arquivo, reabre o painel. No CLI, `merge --escolhas <arq.json> --escolher <n>=<lado>`.

**Corrigido: o merge perdia mudanças no mesmo bloco.** Se duas pessoas mudavam mensagens diferentes de um bloco, a mudança da segunda era descartada com um aviso de conflito. Agora as mensagens são comparadas uma a uma, e as duas mudanças ficam. Também passaram a aparecer, em vez de se perder sem aviso, a troca de ordem dos itens feita só na segunda cópia e a remoção de uma ação ou saída que outra pessoa mudou.

**Conversa simulada: por que falta um Recurso, e o botão que resolve.** O erro dizia só o nome do Recurso e uma dica da linha de comando. Agora o painel mostra o bloco e o script, onde procurou, todos os Recursos que faltam para o fluxo e a causa: sem pasta, nome com outra grafia ou parecido, arquivo com extensão errada (`token.json.txt`), pasta de outro bot. Os botões usam uma pasta do projeto que já os tem, como a de **Baixar Recursos** (que fica em `recursos-baixados/`, onde a conversa não procurava), ou baixam do bot do fluxo ou do roteador, e a conversa continua com as mesmas respostas. Nunca aparece o valor de um Recurso. Num subbot, a pasta do bot e a do roteador valem juntas, também no `recursos` do roteiro, que aceita uma lista. No CLI, o `conversa` diz o mesmo.

**Corrigido: Recurso dado como ausente sem estar.** `{{resource.nome@campo}}`, um nome com ponto e um Recurso citado só num comentário de script paravam a conversa simulada.

**Comparar conversas: o que muda para quem conversa com o bot.** O botão **Comparar conversas** do painel do diff (também no menu do Explorer, com dois fluxos selecionados, e na paleta) roda os mesmos roteiros no fluxo de antes e no de depois e mostra as duas conversas de cada cenário lado a lado: mensagens, caminho, variáveis e fim. Aparece também o que o `esperado` do roteiro não confere, como duas mensagens trocadas uma pela outra, e a lista dos blocos que mudaram e nenhum cenário percorre. **Gerar Markdown** grava o resultado para colar no card. No CLI, `comparar-conversas <antes> <depois> --roteiro <roteiro>`, com `--md`.

**Preparar conversa: tudo o que o fluxo usa, em um clique.** Na linha do bot DEV ou HMG, na visão Bots, e no painel de conversa. Baixa do bot, e do roteador dele, só os Recursos que o fluxo usa e as ações globais, para uma pasta fixa por bot (`conversa-preparada/`, fora do Git), e a conversa acha essa pasta sozinha. Antes da primeira mensagem, o painel lista o que falta e o que cada item causa: para a conversa, deixa um valor vazio ou a simulação não faz. Só lê do Blip; PRD é recusado. Nessa pasta, senhas e tokens ficam ocultos, e por isso **Gravar Recursos** a recusa. No CLI, `preparar-conversa <bot>` e `preparar-conversa --conferir <fluxo.json>`.

**A conversa simulada usa as ações globais.** Antes, só as do arquivo do botão **Baixar fluxo** entravam; as que o pull e o backup gravam num arquivo ao lado eram ignoradas sem aviso. Uma caixa no painel as desliga. Elas rodam em todo bloco, e a frequência no Blip ainda precisa ser confirmada num bot DEV: o painel avisa. Um roteiro só as usa se declarar `"acoesGlobais"`, e o **Salvar cenário** escreve essa chave; os roteiros que já existem dão o mesmo resultado. No CLI, `conversa --acoes-globais <arquivo>` e `--sem-acoes-globais`.

**Corrigido: senhas e tokens à mostra na conversa.** O valor de um Recurso ou de uma resposta que parece senha ou token aparecia nas ações, nas variáveis, na URL de uma requisição e no `--json`. Agora sai como `(oculto)`, também no Test Explorer, no painel Saída e na comparação de conversas. Um código curto com nome neutro ainda pode passar.

**Corrigido: `{{context.nome}}` saía vazio** mesmo com a variável preenchida. É a mesma variável que `{{nome}}`.

**Corrigido: o Recurso do roteador perdia para o do bot** quando os dois têm o mesmo nome. Na pasta preparada vale a regra do Blip: com o contexto do roteador ligado, o do roteador; desligado (`"contextoDoRoteador": false` no `bots.json`), o do bot.

## 0.7.1 (24/12/2026)

**Corrigido: botão direito no Explorer.** **Aplicar operações**, **Gerar subbot** e **Nova função da Biblioteca** falhavam quando chamados pelo menu do botão direito num arquivo ou numa pasta; só funcionavam pela paleta. Agora perguntam o resto (fluxo, destino, dados da função) do mesmo jeito nos dois lugares.

**Corrigido: erro no `jsconfig.json` dos scripts.** Nas versões recentes do VS Code, o painel Problemas marcava como erro o `jsconfig.json` que a extensão cria para o Executar script e para a Biblioteca de funções (`target=ES5 is deprecated`). O autocompletar continua no ES5. O dos scripts é refeito ao abrir o script; o de uma Biblioteca que já existe, ao criar a próxima função nela, se ninguém mudou o arquivo.

**Corrigido: barra de status depois de "Conferir o último push".** Quando o comando avisava que o push foi desfeito, a barra continuava em "rascunho igual" até a próxima leitura dela, em até 5 minutos. Agora ela mostra na hora o que o comando leu.

## 0.7.0 (24/12/2026)

**Cobertura dos roteiros no desenho do fluxo.** O botão **Cobertura** roda os roteiros do fluxo no simulador e marca em laranja os blocos e as saídas que nenhum cenário percorre, com o percentual na barra. Mede de novo quando o fluxo ou um roteiro é salvo. Ficam esmaecidos, fora da conta, os trechos aonde o simulador não chega: as saídas depois de um redirecionamento e os blocos sem caminho até eles. No CLI, `conversa --roteiro` mostra a linha da cobertura, e com `--cobertura` a lista do que falta; `--roteiro` pode se repetir, para somar vários roteiros do mesmo fluxo.

**Desfazer o último push.** Um botão na linha do bot, na visão Bots, põe o rascunho de volta ao que era antes do último push, sem pull novo nem procura do backup certo. Mostra o que volta, pede confirmação, guarda o rascunho de agora e relê para conferir. Recusa se alguém mexeu no rascunho depois do push. No CLI, `desfazer-push <bot> [--parte acoes-globais]`, que só grava com `--confirmar`.

**Salvar cenário: a conversa simulada vira um cenário de roteiro.** O botão **Salvar cenário…** do painel de conversa grava a conversa num `*.roteiro.json`, novo ou que já existe, pronto para rodar no Test Explorer. Entram as respostas, o caminho exato, o fim, as variáveis que dá para conferir e as respostas HTTP simuladas que valeram. A prévia mostra o arquivo no editor de diferenças, e nada é gravado sem **Gravar**. Antes disso, o cenário roda e tem de passar. Num roteiro que já existe, o cenário entra no fim e o resto do arquivo não muda. O que parece senha ou token nunca vai em claro; CPF, e-mail, telefone e outros dados pessoais reconhecidos são trocados por fictícios, se você quiser. Variável que muda com a data, a hora ou um sorteio fica fora da conferência.

**Variáveis na árvore do fluxo, e renomear em todos os usos.** O grupo novo **Variáveis** mostra quem grava e quem lê cada variável: mensagens, condições, scripts, chamadas HTTP e ações globais. **Renomear variável em todos os usos** (botão direito na variável, paleta ou menu do editor) troca o nome no fluxo e nos roteiros que apontam para ele, ou numa especificação de subbot com os scripts que ela cita. Mostra o diff, confere que os roteiros dão o mesmo resultado e só grava com **Gravar**, em arquivos locais. Avisa de nome montado dentro de script e pede uma confirmação à parte se o nome novo já existe. No CLI, `variaveis` e `renomear-variavel`.

**Aviso de variável e de Recurso que ninguém define.** Um nome errado em `{{...}}`, numa condição ou na entrada de um script passava sem aviso e só aparecia quando o bot falhava. Agora o painel Problemas marca o nome, com o mais parecido (`a variável "numeroPedid" é lida, mas nada no fluxo a grava; a mais parecida é "numeroPedido"`). A simulação do push compara os Recursos com os do bot e, com o campo `roteador` no `bots.json`, com os do roteador. É só aviso: não impede o envio. As variáveis que vêm de fora, como as do roteador, vão num `variaveis-externas.json` na pasta do projeto. No CLI, o `validar` (com `--recursos <pasta>`) e o `push` (com `--roteador <bot>`).

**Página própria para as lojas de extensões.** O texto que aparece na página da extensão, na IDE, ficou mais curto e sem links para o repositório.

**Licença MIT.** A extensão passa a ter licença, e o texto vai no `LICENSE.txt` do pacote.

**Corrigido: chave antiga por um instante.** Quando a chave do mesmo bot era gravada duas vezes em menos de meio segundo, o VS Code podia devolver a antiga por alguns décimos de segundo. A extensão agora usa sempre a última chave que gravou.

**Corrigido: rascunho na barra de status.** Com duas atualizações quase ao mesmo tempo, "Conferir agora" podia terminar com o texto anterior ainda na barra, e a volta para a janela podia não reler o rascunho.

## 0.6.0 (23/12/2026)

**Uso sem nenhuma pasta aberta.** A visão Bots parava em "abra uma pasta antes": agora **Importar bots de um arquivo .env**, adicionar chave, doctor e **Baixar do bot (pull)** funcionam numa janela sem pasta. O `bots.json` dessas janelas fica na pasta de dados da extensão, só com id, ambiente e nome da variável; as chaves continuam só no cofre do sistema. O backup e os Recursos perguntam onde guardar. **Abrir fluxo** passa a abrir outro arquivo quando o fluxo do editor já está na árvore (antes não fazia nada). Gravar no bot, conferir o último push e o roteiro do bot DEV continuam pedindo uma pasta, agora com o botão **Abrir pasta…**. A confiança do VS Code vale como antes, e o aviso do modo restrito ganhou o botão **Gerenciar confiança**.

**Atualizar para o formato novo (migrar)**: põe no formato de hoje uma especificação de subbot e o roteiro dela escritos antes da 0.4.1, para os avisos de compatibilidade sumirem. A especificação ganha o bloco inicial "Abertura" (o mesmo que o gerador criava sozinho) e os cenários que rodavam com o "oi" acrescentado ganham o "oi" escrito (e a "Abertura" no começo do `caminho`). Só o trecho que muda é reescrito. Antes de gravar, confere que o fluxo gerado é igual e que cada cenário tem o mesmo resultado; mostra o diff de cada arquivo e só grava com **Gravar**. No CLI, `migrar <spec.json | roteiro.json>`, que só grava com `--confirmar`.

**Aviso quando uma aba antiga do Builder desfaz o push.** Visto no Blip real em 22/12: uma aba do Builder aberta antes do push, ao salvar, grava o fluxo antigo por cima, sem aviso, minutos depois da releitura do push. A confirmação do push agora pede para fechar ou recarregar essas abas; depois de gravar, a extensão relê o rascunho a cada 30 s por 10 minutos (`blipflow.push.vigiarMinutos`) e avisa se alguma mudança do push voltou ao que era antes, com **Ver diferenças** e **Reenviar**. Comando novo: **Conferir o último push**. No CLI, `conferir-push <bot> [--vigiar]`, o aviso no fim do `push` e no `pull` do rascunho; o `push` do fluxo e o das ações globais guardam em `backups/` o que foi enviado e o registro do último push.

**Confirmação a mais em bot que não parece DEV nem HMG.** A recusa de PRD depende do `ambiente` escrito no `bots.json`; um bot de produção cadastrado como `dev` passava. Agora, antes de gravar o fluxo ou os Recursos, se nem o nome do bot no `bots.json` nem o id têm DEV ou HMG, ou se um deles parece de produção, a confirmação avisa e você digita o nome do bot, como já era em HMG. No CLI, `push`, `push --parte acoes-globais` e `recursos push` com `--confirmar` pedem o nome no terminal; em script, CI ou com `--json`, só avisam e seguem. `--aceitar-bot <nome>` responde antes.

**Rascunho do bot na barra de status, a qualquer hora.** Um indicador mostra se o rascunho do bot no Builder ainda é o do último pull ou push (o mais novo dos dois): igual, mudou (com o número de blocos), push desfeito, não deu para ler, sem chave ou sem pull. O clique oferece ver as diferenças, conferir agora, reenviar, baixar de novo ou acompanhar outro bot. Lê um bot por vez, a cada 5 minutos (`blipflow.rascunho.conferirMinutos`; 0 desliga) e só com a janela do VS Code em uso. O Builder salvar sozinho sem mudar nada não conta como mudança. Para isso, o `pull` do rascunho do fluxo, na extensão e no CLI, passa a guardar em `backups/` uma cópia do que baixou e o registro do último pull.

**Importar um .env sempre atualiza o `bots.json`**, e os bots que já existem só mudam com confirmação. Antes, só os bots novos entravam: num bot já cadastrado a importação trocava a chave no cofre e não mexia no `bots.json`, e uma variável que passou a ter a chave de outro bot ficava de fora. Agora a caixa mostra o que muda em cada bot que já existe, com **Importar e atualizar**, **Escolher um a um** e **Só os novos**; se o `.env` traz outro bot (outro id) com a variável ou o nome de um cadastro, a pergunta é à parte: **Trocar**, **Manter como está** ou, quando só o nome coincide, cadastrar com outro nome. Quem fica como estava não muda nem no cofre. O ambiente de um bot que já existe e os outros campos do cadastro não mudam. Num bot novo, se o nome diz um ambiente e o id diz outro, a extensão pergunta. Corrigido: um cadastro incompleto (sem id ou com ambiente inválido) com o mesmo nome de um bot do `.env` era substituído sem aviso.

**Preparar release da extensão**, para quem mantém o blipflow: com o repositório aberto, põe a versão nova no `package.json` e no `package-lock.json` da extensão e troca `## Não lançada` do `CHANGELOG.md` pela versão com a data. Mostra o diff de cada arquivo, passa o resultado pela conferência da release e só grava com **Gravar**; commit, push e tag continuam à mão. O workflow da release confere o mesmo e recusa a tag se a versão ou o `CHANGELOG.md` estiverem fora de ordem. No CLI, `preparar-release <X.Y.Z | patch | minor | major>`, que só grava com `--confirmar`.

## 0.5.0 (23/12/2026)

**Biblioteca de funções guardada no projeto**, a parte que não depende de um bot DEV: uma pasta com `biblioteca.json` e um `.js` por função. Comando para criar uma função (com o `jsconfig.json` da pasta, ES5 ou Script 2.0), as regras do `lint-script` no painel Problemas enquanto se digita, achados e esquema JSON no `biblioteca.json`, e "Conferir Biblioteca de funções". No CLI, `biblioteca conferir` e `biblioteca nova`. Nada lê nem grava a Biblioteca do contrato: a API dela não é documentada.

## 0.4.2 (23/12/2026)

Compatibilidade com o que foi escrito antes da 0.4.1. Uma especificação de subbot com `mensagens` ou `menu` no bloco inicial não dá mais erro: o gerador cria o bloco inicial "Abertura", que só espera a primeira mensagem e segue para o bloco antigo, com aviso. Um roteiro sem o "oi" no começo, num fluxo cujo bloco inicial só espera a primeira mensagem, ganha o "oi" sozinho, com aviso; a chave `abertura` no roteiro ou no cenário diz qual mensagem usar (ou `false`, para não acrescentar). O cenário aberto no painel de conversa usa as mesmas respostas do roteiro.

**Importar bots de um arquivo .env**: o comando que importava as chaves do `.env` agora lê o `.env` da pasta ou outro que você escolher (também pelo botão direito num `.env`), e reconhece os bots pelas próprias chaves, mesmo sem `bots.json`. Mostra a lista, avisa de nomes repetidos e pede confirmação; as chaves vão só para o cofre do sistema, e os bots novos entram no `bots.json` sem a chave.

**Roteiro do bot DEV** (painel novo): segue o `docs/teste-no-dev.md` passo a passo, manda os comandos a um terminal PowerShell (os que gravam pedem confirmação), marca cada passo e monta a tabela de resultados para copiar ou salvar. Só abre com bot DEV.

Documentação: passo a passo curto do primeiro push pela extensão no bot de teste (`docs/parte-8-push-pela-extensao.md`).

## 0.4.1 (22/12/2026)

Correções vistas no Blip real: listar os Recursos de um bot sem nenhum não dá mais erro; as marcas `$invalid…: false` que o Builder deixa ao publicar não contam mais como "rascunho diferente do publicado".

Como o Blip exige: o bloco inicial dos fluxos gerados só espera a primeira mensagem (subbots com `mensagens` ou `menu` nele agora dão erro), o bloco "Exceções" é criado quando há saída para `fallback` (embaixo do bloco inicial no desenho do Builder), o `validar` acusa os dois casos e a conversa simulada não envia a mensagem do bloco inicial a um usuário novo (os roteiros começam com um "oi").

**Atenção, quebra de compatibilidade:** um `subbot.json` com `mensagens` ou `menu` no bloco inicial agora dá erro; mova-os para o bloco de `proximo`. Roteiros antigos precisam de um "oi" como primeira resposta.

## 0.4.0 (22/12/2026)

Fase 4 do plano, parte offline: **desenho do fluxo** (blocos nas posições do Builder, saídas como setas com a condição, destinos fora do fluxo e ids que não existem marcados, blocos com achados em vermelho ou amarelo, zoom, busca, ir para o JSON e para a árvore, conversar a partir de um bloco), que segue o editor sem salvar; e **editor do subbot**, um formulário sobre o `*.subbot.json` (editor personalizado do VS Code: salvar, desfazer e refazer são os do arquivo) com a pré-visualização do fluxo que o `subbot gerar` monta, os erros e avisos do gerador, renomear bloco levando as ligações junto e "Gerar fluxo…". As funções da Biblioteca no IntelliSense continuam pendentes (precisam de um bot DEV para confirmar a API).

## 0.3.0 (22/12/2026)

Fase 3 do plano, conexão com o Blip: visão **Bots** com o `bots.json` da pasta (ambiente em cor e texto; PRD com cadeado e sem os comandos de gravação); chaves no cofre de senhas do sistema (SecretStorage), com o endereço da API guardado junto da chave; importação das chaves do `.env`; doctor; pull do rascunho ou do publicado (fluxo, ações globais e configuração); backup completo e verificação do backup; recursos pull; push do fluxo e recursos push sempre com simulação, relatório no painel Saída e confirmação na tela (em HMG, digitando o nome do bot), com backup antes de gravar e releitura depois. Nada é publicado. Em pasta não confiável a extensão não fala com o Blip.

Esquemas JSON: o subbot.json aceita `destinos` (serviço do roteador ou atendimento humano por fila) e `redirecionar` com o nome de um destino ou um destino escrito no bloco; o roteiro aceita `redirecionaPara` e `contato` em `esperado`.

## 0.2.0 (21/12/2026)

Fase 2 do plano, offline: painel de conversa passo a passo (com as respostas, variáveis, avisos e os pontos "a confirmar no Blip real"); roteiros (`*.roteiro.json`) no Test Explorer, um teste por cenário, e cenário aberto no painel de conversa; diff visual de dois fluxos, com lado a lado no editor de diferenças, e o `diff --md`; apply, merge, subbot gerar, menu e demanda check pela paleta e pelo Explorer; correção rápida do `.match()` (por `RegExp.exec()` ou `RegExp.test()`) nos scripts abertos à parte. Em pasta não confiável, conversa, roteiros e demanda check não rodam.

## 0.1.0 (21/12/2026)

Fase 1 do plano, offline: árvore do bot (blocos, ações, scripts, saídas e Recursos); scripts das ações Executar script e Executar script 2.0 como arquivos `.js`, gravados no fluxo com o `setScript` do blipflow; IntelliSense ES5 para o V1 e com as APIs do Script 2.0 para o V2; autocompletar e hover de `{{...}}`; achados do `validar`, do `lint-fluxo` e do `lint-script` no painel Problemas; esquemas JSON de subbot, roteiro, menu, demanda e operações.
