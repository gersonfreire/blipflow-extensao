# Roteiro: primeiro teste num bot [DEV]

**Objetivo:** confirmar no Blip real o que até agora só rodou no simulador: as gravações (`push` do fluxo, `recursos push`, `push --parte acoes-globais`), o `setScript` numa ação `ExecuteScriptV2`, o fim de linha dos Recursos de texto salvos no Windows e os pontos "a confirmar" dos documentos. No fim, o bot volta a ser o que era.

**Para quem:** quem tem as chaves de um bot `[DEV]` e roda o `blipflow` na própria máquina (Windows, PowerShell). Os comandos também valem no Linux e no Git Bash, trocando a sintaxe das variáveis.

> **Nunca rode este roteiro num bot PRD.** O `push` recusa bots com `"ambiente": "prd"`, mas confira você também, no Passo 1.2.

O roteiro foi ensaiado inteiro contra o simulador de `examples/simulador/`, com os mesmos comandos e os arquivos de [`examples/teste-dev/`](../examples/teste-dev/). O ensaio é o teste automático `test/teste-no-dev.test.js`. Nele, a ação "Validar pedido" do fluxo de exemplo é do tipo `ExecuteScriptV2` (no `examples/fluxo-loja.json` ela é `ExecuteScript`), para o Passo 2.5 ter um script V2. As saídas mostradas aqui são as do simulador; no Blip real, os números e os nomes serão outros.

## O que você vai mexer

Cinco envios pequenos, todos só no **rascunho** ou em itens **novos**, e todos desfeitos no fim:

| Parte | Mudança | Quem vê |
|---|---|---|
| fluxo | o título de **um** bloco ganha ` [teste blipflow]` no fim | só quem abre o Builder (o título não é mostrado na conversa) |
| fluxo | o código de **uma** ação `ExecuteScriptV2` ganha uma linha de comentário no fim; o que o script faz não muda | só quem abre o script no Builder |
| Recursos | dois Recursos **novos**, `blipflowTesteTexto` e `blipflowTesteJson`, que nenhum bloco usa | só quem abre os Recursos no portal |
| Recursos | mais um Recurso **novo**, `blipflowTesteLinhas`, de três linhas, salvo com o fim de linha do Windows | só quem abre os Recursos no portal |
| ações globais | uma ação de entrada nova, `[teste blipflow] não publicar`, que guarda `blipflowTeste = 1` | só quem abre o Builder, enquanto não publicar |

O `blipflow` nunca publica. Publicar faz parte só do teste opcional C.

## Antes de começar

- Combine com a equipe: ninguém edita o bot `[DEV]` no Builder enquanto o teste roda (o Builder trabalha com um editor por vez).
- Atualize o repositório na branch `dev` e confira que os testes passam:

  ```powershell
  cd C:\caminho\do\blipflow
  git checkout dev
  git pull
  node --test
  ```

- Abra o PowerShell na pasta onde ficam o seu `.env` e o seu `bots.json` (os comandos leem os dois da pasta atual) e defina três atalhos. Troque os dois caminhos e o nome do bot pelo nome do bot `[DEV]` em `bots.json`:

  ```powershell
  $repo = "C:\caminho\do\blipflow"
  $bot  = "nome-do-bot-dev"
  function bf { node "$repo\bin\blipflow.js" @args; Write-Host "[código $LASTEXITCODE]" }
  mkdir teste-dev
  ```

  O `bf` roda o `blipflow` e mostra o código de saída (0 ok, 1 achou algo, 2 erro). Os atalhos valem só nessa janela do PowerShell; se fechar, defina de novo.

- A pasta `teste-dev` vai guardar o fluxo e os Recursos do bot. Não faça commit dela nem a mande a ninguém fora da equipe.
- Tenha à mão a tabela de [resultados](#resultados), no fim, para anotar o que viu em cada passo.

> **Pela extensão do VS Code:** o comando **Roteiro do bot DEV**, na visão Bots, mostra este roteiro passo a passo, manda os comandos a um terminal com os atalhos já definidos (as linhas com `--confirmar` vão sem Enter, para você conferir e apertar) e monta a tabela de resultados com o que você marcar. Os comandos e as chaves são os mesmos do CLI. Veja o [README da extensão](../vscode/README.md#roteiro-do-bot-dev-passo-a-passo).

## Parte 1: conferir e guardar

### 1.1 doctor

```powershell
bf doctor $bot
```

Esperado: `✓ ambiente dev`, a chave do bot certo, `✓ leu o rascunho do fluxo` e `✓ leu o publicado`. **Pare** se aparecer qualquer `✗`.

Olhe a última linha do bot. Se for `! o rascunho tem alterações não publicadas`, alguém deixou trabalho sem publicar no `[DEV]`. **Pare** e fale com a equipe: o roteiro supõe que o rascunho é igual ao publicado.

### 1.2 Chave inválida (resultado 1)

Ainda nessa janela, troque a chave do bot por uma errada (só nesta janela; o `.env` não muda), rode o `doctor` e volte a chave:

```powershell
$cad = (Get-Content bots.json -Raw | ConvertFrom-Json).bots.$bot
$cad.ambiente    # tem de ser dev
Set-Item "Env:$($cad.authEnv)" ("Key " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$($cad.id):chave-errada")))
bf doctor $bot
Remove-Item "Env:$($cad.authEnv)"
bf doctor $bot
```

Anote a linha de leitura do primeiro `doctor`: o código HTTP (o `blipflow` supõe `HTTP 401` ou `HTTP 403`) e a mensagem do Blip. O segundo `doctor` tem de voltar a ler normalmente. Se o seu `.env` já define essa variável, o primeiro `doctor` também mostra `! … está definida no sistema e vale mais que o valor do .env`: é o esperado.

### 1.3 Backup de tudo

```powershell
bf backup $bot --out teste-dev\backup-antes
bf backup --verificar teste-dev\backup-antes
```

Esperado no simulador:

```text
  ✓ fluxo_rascunho.json  10 blocos, 23724 bytes, sha256 18db2c058648…
  ✓ fluxo_publicado.json  10 blocos, 23724 bytes, sha256 18db2c058648…
  ✓ acoes-globais_rascunho.json  9 itens, 562 bytes, sha256 25cf413f4bdc…
  …
  = fluxo: rascunho igual ao publicado
  = acoes-globais: rascunho igual ao publicado
```

Anote (resultados 2 e 3):

- cada parte marcada `! … ausente (…)`: copie a mensagem inteira, é a resposta do Blip a uma parte que não existe;
- o formato das ações globais e da configuração. Para ver as chaves do primeiro nível:

  ```powershell
  (Get-Content teste-dev\backup-antes\acoes-globais_rascunho.json -Raw | ConvertFrom-Json).PSObject.Properties.Name
  (Get-Content teste-dev\backup-antes\configuracao_rascunho.json -Raw | ConvertFrom-Json).PSObject.Properties.Name
  ```

  Os exemplos do repositório supõem que as ações globais têm a forma de um bloco do Builder, com `$enteringCustomActions` e `$leavingCustomActions`.

- se o backup listou os Recursos (`✓ recursos/  <n> Recurso(s)`) ou `! recursos: ausentes (…)`.

**Pare** se o fluxo ou as ações globais aparecerem com `≠ … rascunho diferente do publicado`. Guarde a pasta `teste-dev\backup-antes` até o fim: é dela que vem o desfazer.

## Parte 2: fluxo

### 2.1 Escolher o bloco e preparar a mudança

Escolha um bloco de mensagem simples, que não seja o bloco inicial, e copie o título exato dele (no Builder, ou procurando no arquivo com `bf buscar teste-dev\backup-antes\fluxo_rascunho.json "parte do título"`).

```powershell
bf pull $bot --out teste-dev\fluxo-base.json
Copy-Item "$repo\examples\teste-dev\renomear-bloco.ops.json" teste-dev\
notepad teste-dev\renomear-bloco.ops.json
```

No arquivo, troque `TÍTULO DO BLOCO` pelo título exato, **nos dois lugares**, e salve. Depois:

```powershell
bf apply teste-dev\fluxo-base.json teste-dev\renomear-bloco.ops.json --out teste-dev\fluxo-teste.json
bf validar teste-dev\fluxo-teste.json
bf diff teste-dev\fluxo-base.json teste-dev\fluxo-teste.json --md --out teste-dev\revisao-fluxo.md --titulo "Teste no DEV: fluxo"
```

O `apply` tem de mostrar exatamente uma linha `~ renomeado "<título>" → "<título> [teste blipflow]"` e `Alterados: 1`. Se aparecer `esperava 1 bloco(s) … e achou 0` (título errado ou não trocado) ou `achou 2` (título repetido), escolha outro bloco e refaça o arquivo. O `validar` não pode ter erro novo; avisos que já existiam no bot podem aparecer. O `push` do Passo 2.3 repete essa conferência, com o `lint-fluxo`, e compara com a base. O `diff --md` sai com código 1 (há diferença) e grava o relatório usado no teste opcional E.

### 2.2 Abrir o Builder antes de enviar (resultados 5 e 6)

Abra o bot `[DEV]` no Builder, numa aba do navegador, e deixe a aba aberta **sem editar nada**. Ela serve para ver o que o Builder faz com uma tela aberta quando o rascunho é gravado por fora. Se for fazer o teste opcional B, abra o bot também numa **segunda** aba, que fica sem recarregar até lá.

### 2.3 Simular e enviar

**Antes de gravar, feche ou recarregue as abas do Builder deste bot.** Uma aba aberta antes do `push` não avisa, e salvar nela (basta arrastar um bloco) desfaz o envio, inclusive as ações globais.

```powershell
bf push $bot teste-dev\fluxo-teste.json --base teste-dev\fluxo-base.json
```

```text
Adicionados: 0 · Removidos: 0 · Alterados: 1
  ~ <título> [teste blipflow]  [$title]

Conferência (validar e lint-fluxo, comparando com o --base): 0 erro(s) novo(s), <n> que já existia(m), 0 corrigido(s)

Simulação: nada foi gravado. Use --confirmar para gravar no rascunho.
```

O `<n>` é quantos erros de `validar` e `lint-fluxo` o fluxo do bot já tem; anote no resultado 26. O primeiro número tem de ser 0. Se a lista tiver qualquer outra linha, ou se aparecer uma linha com `✗` (erro novo; a simulação então sai com código 1), **pare**. Se estiver certa, grave:

```powershell
bf push $bot teste-dev\fluxo-teste.json --base teste-dev\fluxo-base.json --confirmar
```

Esperado (resultado 4): a mesma lista, a mesma linha `Conferência` e `Rascunho gravado e conferido. Backup: backups\<id>_rascunho_<data>.json`. Qualquer erro aqui, copie a saída inteira para a tabela e vá direto à Parte 6.

Confira lendo de novo:

```powershell
bf pull $bot --out teste-dev\fluxo-depois.json
bf diff teste-dev\fluxo-teste.json teste-dev\fluxo-depois.json
bf pull $bot --tipo publicado --out teste-dev\fluxo-publicado-depois.json
bf diff teste-dev\fluxo-base.json teste-dev\fluxo-publicado-depois.json
```

Os dois `diff` têm de dar `Adicionados: 0 · Removidos: 0 · Alterados: 0`: o rascunho é o que você mandou e o publicado não mudou.

### 2.4 No Builder

Na aba aberta no Passo 2.2, **sem recarregar**: a tela mudou sozinha? Apareceu algum aviso (de outra pessoa editando, de versão nova)? Anote no resultado 6. Não salve nada nessa aba.

Agora recarregue a página (F5). O bloco aparece com ` [teste blipflow]` no título? Os outros blocos, as ligações e as posições estão como antes? Anote no resultado 5.

### 2.5 Script ExecuteScriptV2 (resultados 21 e 22)

Perguntas: o `setScript` altera um script `ExecuteScriptV2` de um jeito que o Builder aceita? E o V2 real guarda as variáveis com os mesmos nomes do V1 (`inputVariables` e `outputVariable`)? Até agora o `setScript` no V2 só rodou em fluxos sintéticos.

Leia o rascunho de agora (ele já tem o título do Passo 2.3) e liste os scripts V2:

```powershell
bf pull $bot --out teste-dev\fluxo-v2-base.json
node "$repo\examples\teste-dev\script-v2.js" teste-dev\fluxo-v2-base.json
```

Esperado no simulador:

```text
Ações ExecuteScriptV2: 1
  "[INPUT] Número do pedido" / "Validar pedido"  (ação de saída)
      settings: LocalTimeZoneEnabled, function, inputVariables, outputVariable, source
      entrada: numeroPedido · saída: pedidoValido
Ações ExecuteScript (V1): 1; campos de settings: LocalTimeZoneEnabled, function, inputVariables, outputVariable, source
```

O `script-v2.js` só lê o arquivo; não fala com o Blip. Anote no resultado 21 a linha `settings:` de uma ação V2 e a linha do V1. O `blipflow` supõe que as duas têm `function`, `inputVariables`, `outputVariable` e `source`. Se aparecer `(sem inputVariables)` ou `(sem outputVariable)`, o V2 guarda as variáveis com outro nome: anote os nomes da linha `settings:`. Se a lista disser `Ações ExecuteScriptV2: 0`, anote isso e pule para a Parte 3.

Escolha uma ação V2 da lista e copie os dois títulos exatos, sem as aspas. A mudança é só uma linha de comentário no fim do código, então o script continua fazendo o mesmo. Prepare e aplique:

```powershell
node "$repo\examples\teste-dev\script-v2.js" teste-dev\fluxo-v2-base.json "TÍTULO DO BLOCO" "TÍTULO DA AÇÃO" --out teste-dev
bf apply teste-dev\fluxo-v2-base.json teste-dev\script-v2.ops.json --out teste-dev\fluxo-v2-teste.json
```

O primeiro comando grava em `teste-dev` o `script-v2.js` (o código atual da ação mais a linha `// teste blipflow: pode apagar esta linha`) e o `script-v2.ops.json`, um `setScript` com `"actionType": "ExecuteScriptV2"` que repete as variáveis de entrada e de saída que a ação já tem. O `actionType` faz o `setScript` procurar só ações V2, mesmo que o bloco tenha um script V1 com o mesmo título. Esperado no `apply`:

```text
~ [INPUT] Número do pedido: script "Validar pedido" (ExecuteScriptV2) atualizado
Adicionados: 0 · Removidos: 0 · Alterados: 1
  ~ [INPUT] Número do pedido  [$leavingCustomActions.0.settings.source]
```

O relatório tem de dizer `(ExecuteScriptV2)` e a lista entre colchetes tem de ter um campo só, terminado em `.settings.source`. Se aparecer outro campo, **pare** e anote no resultado 22. Se estiver certo, simule e envie. O `--aceitar-rascunho` é preciso porque o rascunho tem o título do Passo 2.3, ainda não publicado:

```powershell
bf push $bot teste-dev\fluxo-v2-teste.json --base teste-dev\fluxo-v2-base.json --aceitar-rascunho
```

```text
Adicionados: 0 · Removidos: 0 · Alterados: 1
  ~ [INPUT] Número do pedido  [$leavingCustomActions.0.settings.source]

Conferência (validar e lint-fluxo, comparando com o --base): 0 erro(s) novo(s), <n> que já existia(m), 0 corrigido(s)

Simulação: nada foi gravado. Use --confirmar para gravar no rascunho.
```

O `<n>` tem de ser o mesmo do Passo 2.3, e o primeiro número, 0: a linha de comentário não cria erro de `lint-fluxo`. Se a lista tiver qualquer outra linha, ou aparecer uma linha com `✗`, **pare**. Senão:

```powershell
bf push $bot teste-dev\fluxo-v2-teste.json --base teste-dev\fluxo-v2-base.json --aceitar-rascunho --confirmar
bf pull $bot --out teste-dev\fluxo-v2-depois.json
bf diff teste-dev\fluxo-v2-teste.json teste-dev\fluxo-v2-depois.json
node "$repo\examples\teste-dev\script-v2.js" teste-dev\fluxo-v2-depois.json
```

Esperado (resultado 22): `Rascunho gravado e conferido.`, o `diff` com `Adicionados: 0 · Removidos: 0 · Alterados: 0` e a mesma lista de antes: a ação continua `ExecuteScriptV2`, com os mesmos campos em `settings:` e as mesmas variáveis.

### 2.6 O script V2 no Builder (resultado 23)

Na aba do Passo 2.2 (não na segunda, a do teste opcional B), recarregue o Builder e abra o bloco e a ação de script do Passo 2.5. Confira e anote no resultado 23:

- a ação abre sem mensagem de erro;
- o código termina com `// teste blipflow: pode apagar esta linha`;
- a ação continua do mesmo tipo de antes (V2);
- as variáveis de entrada e a de saída são as da linha `entrada: … · saída: …` da lista.

Não salve nada no Builder. A linha de teste sai no desfazer da Parte 6.

## Parte 3: Recursos

### 3.1 Listar

```powershell
bf recursos listar $bot --detalhes
```

Anote (resultados 8 e 9) se a lista veio, quantos Recursos o bot tem e o tipo mostrado em cada um (`text/plain`, `application/json` ou outro). Se o bot já tiver um Recurso chamado `blipflowTesteTexto`, `blipflowTesteJson` ou `blipflowTesteLinhas`, **pare** esta parte.

Em bots com roteador, os Recursos costumam ficar no roteador. Se o seu `[DEV]` usa roteador e você quer testar os Recursos dele, cadastre o roteador `[DEV]` em `bots.json` e use o nome dele nesta parte.

### 3.2 Enviar dois Recursos novos

```powershell
bf recursos push $bot "$repo\examples\teste-dev\recursos"
```

```text
! a pasta não tem manifesto de pull deste bot: Recursos alterados não são conferidos contra uma base.
  + blipflowTesteJson (blipflowTesteJson.json): novo, 66 bytes, application/json
  + blipflowTesteTexto (blipflowTesteTexto.txt): novo, 30 bytes, text/plain

2 novo(s) · 0 alterado(s) · 0 igual(is). Recursos do bot que não estão na pasta não são tocados.

Simulação: nada foi gravado. Use --confirmar para gravar.
```

O aviso do manifesto é esperado: a pasta foi escrita à mão. Se aparecer qualquer linha com `~`, **pare**. Senão:

```powershell
bf recursos push $bot "$repo\examples\teste-dev\recursos" --confirmar
```

Esperado (resultado 10): `Recursos gravados e conferidos.`

### 3.3 Reler

```powershell
bf recursos listar $bot --detalhes
bf recursos pull $bot blipflowTesteTexto blipflowTesteJson --out teste-dev\recursos-relidos
bf recursos push $bot "$repo\examples\teste-dev\recursos"
```

- O `listar` tem de mostrar os dois novos, com `text/plain` e `application/json` (resultado 9).
- Em `teste-dev\recursos-relidos`, o `blipflowTesteJson.json` tem de ser um objeto JSON (não um texto entre aspas) e o `blipflowTesteTexto.txt` tem de ser igual ao do repositório (resultado 10).
- O último comando tem de terminar com `Nada a enviar: a pasta é igual ao bot.`

### 3.4 No portal

Abra os Recursos do bot no portal (anote onde ficam, no resultado 12). Confira os dois novos: o de texto tem de ser `teste do blipflow: pode apagar`, **sem** linha em branco no fim (resultado 11); o JSON tem de aparecer com `origem`, `podeApagar` e `numeros`.

### 3.5 Recurso de texto salvo no Windows (resultados 24 e 25)

Pergunta: um Recurso de várias linhas salvo no Windows, com o fim de linha CRLF, chega ao bot com LF e não aparece como "alterado" no envio seguinte? O `recursos push` troca CRLF por LF ao ler a pasta, mas isso só foi testado no simulador.

Crie o arquivo com o `Set-Content`, que grava CRLF no Windows, e confira que ele tem CRLF:

```powershell
mkdir teste-dev\recursos-crlf
"teste do blipflow: linha 1", "teste do blipflow: linha 2", "teste do blipflow: linha 3" | Set-Content teste-dev\recursos-crlf\blipflowTesteLinhas.txt
(Get-Content teste-dev\recursos-crlf\blipflowTesteLinhas.txt -Raw).Contains("`r`n")
```

O último comando tem de mostrar `True`. O texto não tem acento de propósito: o `Set-Content` do PowerShell 5.1 não grava em UTF-8. Simule:

```powershell
bf recursos push $bot teste-dev\recursos-crlf
```

```text
! a pasta não tem manifesto de pull deste bot: Recursos alterados não são conferidos contra uma base.
  + blipflowTesteLinhas (blipflowTesteLinhas.txt): novo, 80 bytes, text/plain

1 novo(s) · 0 alterado(s) · 0 igual(is). Recursos do bot que não estão na pasta não são tocados.

Simulação: nada foi gravado. Use --confirmar para gravar.
```

O arquivo tem 84 bytes; vão 80 porque as três quebras CRLF viram duas LF (a do fim sai). Se aparecer outro número, ou qualquer linha com `~`, **pare**. Senão, grave e confira:

```powershell
bf recursos push $bot teste-dev\recursos-crlf --confirmar
bf recursos listar $bot --detalhes
bf recursos pull $bot blipflowTesteLinhas --out teste-dev\recursos-crlf-relido
(Get-Content teste-dev\recursos-crlf-relido\blipflowTesteLinhas.txt -Raw).Contains("`r")
bf recursos push $bot teste-dev\recursos-crlf
```

Esperado:

- `Recursos gravados e conferidos.`;
- no `listar`, `blipflowTesteLinhas  text/plain  80 bytes` (82 seria o texto com CRLF);
- o `Contains` mostra `False`: o texto relido do bot não tem CR (resultado 24);
- o último comando, que manda de novo o mesmo arquivo com CRLF, termina com `Nada a enviar: a pasta é igual ao bot.` (resultado 25). Se mostrar `~ blipflowTesteLinhas`, copie a linha inteira para a tabela.

No portal, na tela da Parte 3.4, o `blipflowTesteLinhas` tem de mostrar as três linhas, sem linha em branco entre elas nem no fim (resultado 24).

## Parte 4: ações globais

Faça esta parte só se o backup da Parte 1.3 salvou `acoes-globais_rascunho.json` **e** as chaves dele incluem `$enteringCustomActions`. Se não, anote no resultado 13 o que viu e pule para a Parte 5: o formato é desconhecido e o roteiro não cria ações globais do zero.

### 4.1 Preparar

```powershell
bf pull $bot --parte acoes-globais --out teste-dev\acoes-globais-base.json
Copy-Item teste-dev\acoes-globais-base.json teste-dev\acoes-globais-teste.json
notepad teste-dev\acoes-globais-teste.json
```

No arquivo `acoes-globais-teste.json`, ache a lista `"$enteringCustomActions": [ … ]` e acrescente, como **último** item da lista, o conteúdo de `examples\teste-dev\acao-global-teste.json` (ponha uma vírgula depois do item anterior; se a lista estiver vazia, `[]`, cole entre os colchetes). Salve.

### 4.2 Simular e enviar

```powershell
bf push $bot teste-dev\acoes-globais-teste.json --parte acoes-globais --base teste-dev\acoes-globais-base.json
```

```text
~ ações globais: 1 campo(s) diferentes do rascunho do bot
    + entrada: [teste blipflow] não publicar
    campos: $enteringCustomActions.1

Simulação: nada foi gravado. Use --confirmar para gravar no rascunho.
```

(o número depois de `$enteringCustomActions.` é a posição da ação nova; no seu bot, outro). Erro de JSON: abra o arquivo de novo e confira as vírgulas. Linha com `!`, ou qualquer outra ação na lista: **pare**. Se estiver certo:

```powershell
bf push $bot teste-dev\acoes-globais-teste.json --parte acoes-globais --base teste-dev\acoes-globais-base.json --confirmar
bf pull $bot --parte acoes-globais --out teste-dev\acoes-globais-depois.json
bf push $bot teste-dev\acoes-globais-teste.json --parte acoes-globais --base teste-dev\acoes-globais-depois.json
```

Esperado: `Ações globais gravadas no rascunho e conferidas.` e, no último comando, `Nada a enviar`. A saída do `--confirmar` também mostra um comando `Para desfazer`; aqui o desfazer é o da Parte 6, a partir do backup.

### 4.3 No Builder

Recarregue o Builder e abra as ações globais. A ação `[teste blipflow] não publicar` aparece, com a variável `blipflowTeste` e o valor `1`? Anote no resultado 13 (é o que diz se gravar o bucket do rascunho basta para o Builder).

## Parte 5: testes opcionais

Cada um responde a uma pergunta dos documentos. Faça os que fizerem sentido; os que não fizer, marque "não feito" na tabela.

**A. Histórico de versões (resultado 16).** Procure no Builder um histórico de versões ou de publicações. Só olhe; não volte nada.

**B. Tela antiga salva por cima (resultado 7).** Pergunta: se alguém está com o Builder aberto desde antes do `push` e salva, o envio se perde? Use a segunda aba do Passo 2.2, aberta antes do envio e ainda sem recarregar. Nela, mova um bloco um pouco e salve (ou espere o Builder salvar sozinho). Depois:

```powershell
bf pull $bot --out teste-dev\depois-tela-antiga.json
bf diff teste-dev\fluxo-teste.json teste-dev\depois-tela-antiga.json
```

Se você fez o Passo 2.5, use `teste-dev\fluxo-v2-depois.json` no lugar de `teste-dev\fluxo-teste.json`. Se o bloco voltou ao título antigo (ou o script V2 perdeu a linha de teste), a tela antiga apagou o envio. Anote o que o `diff` mostrou. O desfazer da Parte 6 funciona do mesmo jeito.

**C. Publicar fluxo e ações globais (resultado 14).** Só se o bot `[DEV]` não atende ninguém: publicar põe as mudanças no ar. Publique pelo Builder e rode:

```powershell
bf backup $bot --out teste-dev\backup-publicado
```

Se aparecerem `= fluxo: rascunho igual ao publicado` **e** `= acoes-globais: rascunho igual ao publicado`, o Builder publica os dois juntos. Se só o fluxo ficar igual, não. Quem fizer este teste precisa **publicar de novo** no fim da Parte 6.

**D. Acentos nas opções do menu (resultado 17).** Só se o bot `[DEV]` tem um menu com uma opção acentuada (por exemplo, "Opção 2" ou "Promoção"). Numa conversa com o bot `[DEV]`, responda essa opção com o acento e, de novo, sem o acento. Anote se as duas formas foram aceitas. Isso diz se o fluxo tira os acentos antes das regex do menu (o `demanda check` testa as respostas como estão escritas). Não depende de nenhum envio.

**E. Relatório no card (resultado 19).** Cole o conteúdo de `teste-dev\revisao-fluxo.md` num card **de teste** do Azure DevOps (num comentário ou na descrição) e veja se as tabelas aparecem como tabelas. Não cole num card de cliente: o relatório traz o título real do bloco.

**F. Subbot montado do zero (resultados 27 a 30).** Só se você tem um **segundo** bot `[DEV]` **vazio**, que não atende ninguém e que ninguém usa: o envio troca o fluxo inteiro dele. Pergunta: o Builder abre um fluxo montado pelo [`subbot gerar`](referencia/comandos.md#subbot-gerar), com lista do WhatsApp, script de menu, script próprio, entrada com regex e volta ao roteador? Ponha o bot vazio no `bots.json` (com `"ambiente": "dev"`) e defina `$vazio` com o nome dele:

```powershell
$vazio = "nome-do-bot-dev-vazio"
bf backup $vazio --out teste-dev\backup-vazio
bf pull $vazio --out teste-dev\vazio-base.json
bf subbot gerar "$repo\examples\teste-dev\subbot-teste.subbot.json" --out teste-dev\subbot-teste.json --modelo teste-dev\fluxo-base.json
bf push $vazio teste-dev\subbot-teste.json --base teste-dev\vazio-base.json
```

O `--modelo` usa o fluxo do primeiro bot, lido no Passo 2.1, para copiar o formato das mensagens e das ações; nada dele vai para o bot vazio além do formato. O `subbot gerar` tem de terminar com `4 de 4 cenário(s) ok` e as linhas `✓ no formato do modelo` e `! montados do zero` (anote as duas no resultado 27). A simulação do `push` mostra os 10 blocos novos, o "Exceções" alterado e os outros blocos do bot vazio saindo:

```text
Adicionados: 10 · Removidos: <n> · Alterados: 1
  + Início [teste blipflow]
  + [INPUT] Menu em lista
  …
  + Opção inválida
  - <blocos do bot vazio>
Conferência (validar e lint-fluxo, comparando com o --base): 0 erro(s) novo(s), <n> que já existia(m), 0 corrigido(s)
```

O alterado é o bloco "Exceções" (num bot sem ele, aparecem 11 adicionados e nenhum alterado). Se aparecer outro bloco alterado ou uma linha com `✗`, **pare**. Se estiver certo, grave e abra no Builder:

```powershell
bf push $vazio teste-dev\subbot-teste.json --base teste-dev\vazio-base.json --confirmar
```

No Builder do bot vazio (recarregue a página): os blocos abrem sem erro? As ligações e as posições fazem sentido? Abra o bloco `[INPUT] Menu em lista` e confira a mensagem de lista e o script "Normalizar opção"; abra o bloco `[INPUT] Número do pedido` e confira o script "Normalizar pedido" nas ações de saída (resultado 28). Na conversa de teste do Builder (se houver), mande `oi` e responda escolhendo a primeira linha da lista, depois `Acompanhar pedido`, depois `ped12345` (em minúsculas: o script "Normalizar pedido" responde `Seu pedido PED12345`); e, numa conversa nova, `oi` e `9`. Anote se o caminho foi o mesmo do roteiro `examples\teste-dev\subbot-teste.roteiro.json` (resultado 29). **Não escolha** "Falar com atendente": o bot vazio não tem roteador para onde voltar. Só abra o bloco e veja se a ação de redirecionar aparece (resultado 30). Não publique.

Para desfazer, com uma base lida agora:

```powershell
bf pull $vazio --out teste-dev\vazio-agora.json
bf push $vazio teste-dev\backup-vazio\fluxo_rascunho.json --base teste-dev\vazio-agora.json --aceitar-rascunho --confirmar
bf backup $vazio --out teste-dev\backup-vazio-depois
bf diff teste-dev\backup-vazio\fluxo_rascunho.json teste-dev\backup-vazio-depois\fluxo_rascunho.json
```

O último `diff` tem de dar `Alterados: 0` e nenhum bloco adicionado ou removido.

## Parte 6: desfazer

Use sempre bases lidas **agora**, não as de antes. O `--aceitar-rascunho` é preciso porque o rascunho tem as suas mudanças, ainda não publicadas.

### 6.1 Fluxo

```powershell
bf pull $bot --out teste-dev\fluxo-agora.json
bf push $bot teste-dev\backup-antes\fluxo_rascunho.json --base teste-dev\fluxo-agora.json --aceitar-rascunho
```

A simulação tem de mostrar só o título voltando (`~ <título>  [$title]`) e, se você fez o Passo 2.5, o código do script V2 voltando (`~ <bloco do script>  [….settings.source]`); se os dois forem o mesmo bloco, os dois campos aparecem na mesma linha. A linha `Conferência` tem de começar com `0 erro(s) novo(s)`. Se mostrar mais coisa ou uma linha com `✗`, alguém mexeu no bot durante o teste: **pare** e fale com a equipe antes de gravar. Se estiver certo:

```powershell
bf push $bot teste-dev\backup-antes\fluxo_rascunho.json --base teste-dev\fluxo-agora.json --aceitar-rascunho --confirmar
```

### 6.2 Ações globais (se fez a Parte 4)

```powershell
bf pull $bot --parte acoes-globais --out teste-dev\acoes-globais-agora.json
bf push $bot teste-dev\backup-antes\acoes-globais_rascunho.json --parte acoes-globais --base teste-dev\acoes-globais-agora.json --aceitar-rascunho
```

Tem de mostrar só `- entrada: [teste blipflow] não publicar` e o aviso `! o rascunho das ações globais tem alterações não publicadas`, que é a sua própria mudança. Se estiver certo, rode o mesmo comando com `--confirmar` no fim.

### 6.3 Recursos

O `blipflow` não apaga Recursos. Apague `blipflowTesteTexto`, `blipflowTesteJson` e `blipflowTesteLinhas` no portal, na tela da Parte 3.4 (resultado 20).

### 6.4 Se fez o teste C

Publique de novo pelo Builder, para o publicado voltar ao que era.

## Parte 7: conferir que voltou tudo

```powershell
bf backup $bot --out teste-dev\backup-depois
bf diff teste-dev\backup-antes\fluxo_rascunho.json teste-dev\backup-depois\fluxo_rascunho.json
bf push $bot teste-dev\backup-antes\acoes-globais_rascunho.json --parte acoes-globais --base teste-dev\backup-depois\acoes-globais_rascunho.json
bf recursos listar $bot
```

Esperado (resultado 15):

- o backup mostra `= fluxo: rascunho igual ao publicado` e `= acoes-globais: rascunho igual ao publicado`;
- o `diff` dá `Adicionados: 0 · Removidos: 0 · Alterados: 0`;
- o `push` de simulação diz `Nada a enviar` (pule se não fez a Parte 4);
- a lista de Recursos é a mesma da Parte 3.1.

Como o rascunho já era igual ao publicado na Parte 1.3, isso quer dizer que o bot voltou ao que era. Recarregue o Builder uma última vez e confira o título do bloco.

Depois, apague a pasta `teste-dev` e os arquivos do teste em `backups\`, ou guarde-os num lugar só da equipe.

## Parte 8: pela extensão do VS Code (depois das Partes 1 a 7)

Só depois que as Partes 1 a 7 passaram pelo CLI. É o portão da fase 4 do [plano da extensão](plano-extensao-vscode.md): o primeiro `push` pela extensão, conferido no Builder. Use a extensão 0.3.0 ou mais nova, com a mesma pasta do `.env` e do `bots.json` aberta no VS Code (e marcada como confiável).

Com a extensão 0.4.2 e o bot de teste da rodada de 22/12/2026, siga o passo a passo curto em [Parte 8: primeiro push pela extensão](parte-8-push-pela-extensao.md), que desfaz pela própria extensão. Os passos abaixo são a versão original.

1. Na visão **Bots**, use **Importar bots de um arquivo .env** (menu `…` da visão) ou **Adicionar chave do bot** no bot `[DEV]`. Confira que o bot passa a mostrar o ícone de chave e que o PRD, se estiver no `bots.json`, aparece com o cadeado e sem **Gravar fluxo no rascunho** no menu.
2. **Conferir conexão (doctor)** no bot `[DEV]`: o mesmo resultado do Passo 1.1, com a linha da chave dizendo `chave no cofre do VS Code`.
3. **Baixar do bot (pull)**, Rascunho, Fluxo. O arquivo abre na árvore.
4. Renomeie o mesmo bloco do Passo 2.1 no JSON (acrescente ` [teste extensão]` ao `$title`), salve com outro nome e use **Gravar fluxo ou ações globais no rascunho (push)** com esse arquivo e, como base, o pull do passo 3.
5. O painel Saída tem de mostrar só esse bloco alterado e `0 erro(s) novo(s)`. Na caixa de confirmação, clique em **Gravar no rascunho**. Esperado: `Rascunho gravado e conferido. Backup: …` no painel Saída.
6. No Builder, recarregue e confira o título, como no Passo 2.4.
7. Desfaça como na Parte 6.1, pelo CLI, e confira como na Parte 7.

Anote o que viu em cada passo junto da tabela de resultados, numa linha "Parte 8".

## O que fica de fora

Estes pontos "a confirmar" precisam de uma mudança na conversa do bot, então não cabem num teste que não mexe no que o cliente vê:

- como o Blip troca `{{resource.nome}}` dentro de um script, com espaços e quebras de linha no fim do valor;
- se um Recurso alterado vale na hora para quem conversa (o Recurso não tem rascunho);
- o que acontece quando um script lê um Recurso que não existe;
- comparações de saída além de `equals` e os campos de outros tipos de ação;
- blocos montados do zero com `src/blocos.js` no bot principal (o roteiro só renomeia um bloco existente; o teste opcional F monta um fluxo do zero, mas num bot vazio);
- uma conversa real pelo WhatsApp com a lista do subbot do teste F (a conversa de teste do Builder pode mostrar a lista de outro jeito).

## Resultados

Copie esta tabela, preencha e mande para quem cuida do `blipflow`: cada linha vira uma correção nos documentos ou no código.

| # | Ponto | Onde | O `blipflow` supõe | O que você viu |
|---|---|---|---|---|
| 1 | Código HTTP de uma chave inválida | 1.2 | `HTTP 401` ou `HTTP 403` | HTTP 401 (22/12/2026) |
| 2 | Resposta do Blip a uma parte que não existe | 1.3 | qualquer recusa não temporária = parte ausente | visto nos Recursos: bot sem nenhum responde falha 67 "No keys has been found"; o `blipflow` parava com erro (corrigido) |
| 3 | Formato das ações globais e da configuração | 1.3 | ações globais com a forma de um bloco (`$enteringCustomActions`, `$leavingCustomActions`) | como suposto; configuração: `builder:minimumIntentScore`, `builder:stateTrack`, `builder:#localTimeZone` |
| 4 | `push --confirmar` do fluxo grava e confere | 2.3 | `Rascunho gravado e conferido` | `Rascunho gravado e conferido` |
| 5 | O Builder mostra o rascunho gravado pela API? Precisa recarregar? | 2.4 | mostra depois de recarregar | mostra o rascunho ao carregar a página |
| 6 | Builder aberto durante o `push`: avisa? muda sozinho? | 2.4 | não sabe | não muda nem avisa |
| 7 | (B) Tela antiga salva por cima apaga o envio? | 5 | não sabe | **sim**: arrastar um bloco na tela antiga desfez o título, o script e as ações globais enviados |
| 8 | Lista de Recursos (`get /resources?$skip=&$take=`) | 3.1 | coleção `{ total, items: [nomes] }` | como suposto; bot sem Recursos: ver linha 2 |
| 9 | Campo `type` de cada Recurso | 3.1 e 3.3 | `text/plain` e `application/json` | `text/plain` e `application/json` |
| 10 | `recursos push --confirmar`; Recurso JSON volta como objeto | 3.2 e 3.3 | grava, relê igual, JSON como objeto | como suposto; o envio seguinte deu `Nada a enviar` |
| 11 | Recurso de texto sem quebra de linha no fim, no portal | 3.4 | sem quebra (o `push` tira a do arquivo) | sem quebra |
| 12 | Onde ficam os Recursos no portal | 3.4 | | bot → Conteúdos → Recursos (`/contents/resources`) |
| 13 | Ações globais: o Builder mostra a ação gravada no bucket do rascunho? | 4.3 | sim, depois de recarregar | sim, em Configurações → Ações globais |
| 14 | (C) O Builder publica fluxo e ações globais juntos? | 5 | não sabe | sim, publica os dois juntos |
| 15 | Desfazer: bot igual ao de antes | 7 | rascunho = publicado = backup-antes | fluxo igual ao backup-antes; nas ações globais só mudaram as marcas `$invalid…` do Builder (o `blipflow` acusava diferença; corrigido) |
| 16 | (A) O Builder tem histórico de versões? | 5 | não sabe | sim: aba Versões (Restaurar versão, Versões publicadas, Carregar/Baixar fluxo) |
| 17 | (D) O fluxo aceita a opção do menu com e sem acento? | 5 | não sabe (o `demanda check` testa como está escrito) | não testado |
| 18 | Onde você achou `BLIP_COMMANDS_URL` e a chave do bot no portal | antes de começar | não documentado | URL em Informações de conexão ("Url para enviar comandos"); chave em Chaves de acesso → Nova chave |
| 19 | (E) O card do Azure DevOps mostra as tabelas do `diff --md`? | 5 | depende de o campo aceitar Markdown | não testado |
| 20 | Apagar os Recursos de teste no portal | 6.3 | à mão, no portal | não apagados: o bot de teste será apagado |
| 21 | Campos de `settings` de uma ação `ExecuteScriptV2` (e do V1, para comparar) | 2.5 | os mesmos nos dois: `function`, `inputVariables`, `outputVariable`, `source` | os mesmos nos dois, mais `LocalTimeZoneEnabled` |
| 22 | `setScript` num V2: `apply`, `push --confirmar` e releitura | 2.5 | só `….settings.source` muda; a ação continua `ExecuteScriptV2`, com as mesmas variáveis | só `settings.source` mudou |
| 23 | O Builder abre o script V2 alterado sem erro, com as mesmas variáveis | 2.6 | abre, com a linha de teste no fim do código | abre com a linha de teste e a variável `pedidoValido` |
| 24 | Recurso de texto com CRLF: o bot recebe LF | 3.5 | 80 bytes, relido sem CR; no portal, três linhas sem linha em branco | 80 bytes, sem CR |
| 25 | `recursos push` seguinte do mesmo arquivo com CRLF | 3.5 | `Nada a enviar: a pasta é igual ao bot.` | `Nada a enviar` |
| 26 | Conferência do `push` no fluxo real: quantos erros o bot já tem | 2.3 e 2.5 | `0 erro(s) novo(s)`; o número de erros que já existiam é o mesmo nos dois passos | 0 novos e 0 já existentes (bot novo com o fluxo de exemplo) |
| 27 | (F) `subbot gerar` com `--modelo` do fluxo real: o que veio do modelo e o que foi montado do zero | 5 | lista do WhatsApp, `TrackEvent` e `Redirect` montados do zero (o fluxo real pode não ter lista) | do modelo: texto, bloco sem entrada, entrada do usuário, `ExecuteScript`, `SetVariable`; do zero: `TrackEvent`, lista do WhatsApp, `Redirect` |
| 28 | (F) O Builder abre os 9 blocos do subbot, a mensagem de lista e os scripts "Normalizar opção" e "Normalizar pedido" | 5 | abre, depois de recarregar | abre e a lista funciona na conversa publicada. Para publicar, a cópia de teste precisou de dois ajustes (ver notas) |
| 29 | (F) Na conversa de teste, o caminho é o do roteiro `subbot-teste.roteiro.json` | 5 | o mesmo caminho | o mesmo caminho na conversa publicada, depois dos ajustes |
| 30 | (F) A ação de voltar ao roteador aparece no bloco "Falar com atendente" | 5 | aparece, com `{{objRoteador@destination}}` | publicação aceita com o `Redirect`; a tela dessa ação não foi aberta neste teste (conferida no H, linha 36) |

**Notas da rodada de 22/12/2026** (bot novo "Blipflow Teste [DEV]"; os testes F, G e H rodaram nele, publicados, em vez de no bot vazio). A Parte 8 ficou para depois (veja a situação em [Parte 8](parte-8-push-pela-extensao.md)).

- O Builder recusa publicar (código 64) um fluxo cujo bloco inicial não espera entrada: `The root state must expect an input`.
- O Builder recusa publicar (código 64) uma saída para `fallback` sem o bloco "Exceções": `The output state id 'fallback' is invalid`.
- Corrigido depois da rodada: o bloco inicial do `subbot gerar` e do `examples/fluxo-loja.json` espera a resposta, o gerador cria o bloco "Exceções" e o `validar` acusa os dois casos. O subbot gerado depois da correção foi publicado no bot de teste sem ajuste à mão e conversou como esperado.
- A mensagem do bloco inicial não saiu para um usuário novo; saiu quando a conversa voltou ao Início. O simulador do `conversa` passou a fazer o mesmo.

Copie também as saídas inteiras de qualquer comando que deu erro (código 2). Nelas não aparece o valor de nenhuma chave, mas aparecem nomes e ids do bot: mande só para a equipe.
