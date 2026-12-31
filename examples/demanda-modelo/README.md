# Chamado 000000 — título do chamado

> Pasta criada a partir do modelo `examples/demanda-modelo/` pelo comando `node bin/blipflow.js demanda novo <número>`. Troque os exemplos (`opcao_a`, `exemploLista`, `exemplo.js`) pelos artefatos do chamado. Roteiro: [tutorial 08](../../docs/tutoriais/08-atender-um-chamado.md). Formato do `demanda.json`: [referência](../../docs/referencia/demanda-json.md).

## Identificação

| Campo | Valor |
|---|---|
| Chamado | 000000 |
| Card | (número do card no quadro) |
| Bot(s) | nomes como estão em `bots.json` (nunca as chaves) |
| Especificação | onde está o documento |

## O que o cliente pediu

Resumo em poucas linhas, com o código de cada requisito (RF, RN, RNF) da especificação.

## Artefatos desta pasta

| Arquivo | Requisito | Situação |
|---|---|---|
| `demanda.json` | o que o `demanda check` confere: Recursos × requisitos, casos de teste dos scripts, menus, pendências | a preencher |
| `requisitos.json` | valores tirados da especificação, separados dos Recursos | a preencher |
| `menu.json` | menu novo ou alterado | a preencher |
| `recursos/` | um arquivo por Recurso do roteador (`.json` ou `.txt`) | a preencher |
| `scripts/` | um `.js` por script do Builder | a preencher |
| `ops/` | um `.ops.json` por fase ou por pessoa | a preencher |

## Conferências

```bash
node bin/blipflow.js demanda check demandas/000000
node bin/blipflow.js demanda check demandas/000000 --estrito   # pendência também falha
node bin/blipflow.js lint-script demandas/000000/scripts/*.js
node bin/blipflow.js menu demandas/000000/menu.json
node bin/blipflow.js apply base-publicado.json demandas/000000/ops/fase1.ops.json --out dev-fase1.json --relatorio fase1.md
node bin/blipflow.js validar dev-fase1.json
node bin/blipflow.js lint-fluxo dev-fase1.json
```

## Decisões pendentes

| # | Pergunta | Para quem | Resposta |
|---|---|---|---|
| D1 | | | |

## O que fica fora do blipflow

Cadastros em outros sistemas, alterações de APIs, publicação no Builder.
