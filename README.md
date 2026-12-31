# Blipflow: cópia pública da extensão

Código da extensão [Blipflow](https://marketplace.visualstudio.com/items?itemName=gersonfreire.blipflow) para VS Code e Antigravity, também no [Open VSX](https://open-vsx.org/extension/gersonfreire/blipflow). O que ela faz está em [vscode/README-loja.md](vscode/README-loja.md).

O desenvolvimento acontece em outro repositório. Este recebe cópias do código e roda os testes, no Windows e no Linux. Nada é publicado nas lojas daqui.

## Rodar os testes

Com Node 20 ou mais novo:

```bash
cd vscode
npm ci
npm run verificar
npm test
npm run teste:integracao
npm run pacote
```

O `teste:integracao` baixa e abre um VS Code. O `pacote` gera o `blipflow.vsix`.

| Pasta | O que tem |
|---|---|
| `vscode/` | a extensão e os testes dela |
| `src/`, `bin/` | o motor: leitura, validação e conversa simulada dos fluxos |
| `examples/` | fluxos fictícios, usados nos testes |
| `docs/`, `test/` | só os arquivos que os testes da extensão leem |

Projeto independente, sem vínculo com o Blip nem com o WhatsApp. Licença [MIT](LICENSE).
