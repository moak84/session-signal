# session-signal

*[English below](#english)*

Um mod para o Claude Code que responde, de longe, uma pergunta: o Claude está
trabalhando ou está esperando por mim?

Uma faixa colorida acima do prompt, com três linhas de altura quando o terminal tem espaço:

| Cor | Texto | Quando |
| --- | --- | --- |
| verde | `TRABALHANDO` | o Claude está trabalhando (uma barra corre embaixo do texto) |
| azul | `TRABALHANDO EM SEGUNDO PLANO` | o turno acabou, mas subagentes ou workflows ainda rodam; a sessão volta sozinha quando terminarem |
| vermelho | `PRECISA DE VOCÊ` | uma pergunta, um plano para aprovar ou um pedido de permissão espera você |
| amarelo | `ESPERANDO VOCÊ` | nada rodando: é a sua vez |

E uma linha de status embaixo do prompt com modelo, effort, contexto e uso do plano, por exemplo:

```
Opus 5.5 · high · ctx 12% · semana 24% · Fable 32% · renova em 6d 4h
```

O uso vem da mesma fonte que o app do Claude mostra, lido a cada dois minutos e
depois de cada turno, com o login da própria pessoa. Sem login (usando chave de API),
mostra os números da última resposta, marcados com `~` porque ficam um pouco atrasados.

## Instalar

No prompt do Claude Code, no terminal:

```
/plugin install session-signal --marketplace moak84/session-signal
```

Responda `y` para adicionar o marketplace e escolha o escopo **user** (o primeiro, com Enter).
A faixa aparece na hora, e em toda sessão nova daí em diante.

Ou, de um shell:

```
claude plugin install session-signal --marketplace moak84/session-signal
```

No app desktop, onde `/plugin` não roda: clique no **+** ao lado da caixa do prompt,
depois **Plugins**, **Add marketplace** com `moak84/session-signal` e **Add plugin**.

## Comandos

- `/sinal grande`: faixa de três linhas (padrão)
- `/sinal compacto`: uma linha só
- `/sinal desligado`: sem faixa
- `/sinal uso`: atualiza o uso agora

O tamanho escolhido fica guardado entre sessões.

## Desinstalar

De um shell:

```
claude plugin uninstall session-signal@session-signal
```

---

## English

A Claude Code mod that answers, from across the room, one question: is Claude
working, or is it waiting for me?

A solid band above the prompt, three rows tall when the terminal has room (the
labels are in Portuguese):

| Color | Label | When |
| --- | --- | --- |
| green | `TRABALHANDO` (working) | a turn is running (a bar sweeps under the label) |
| blue | `TRABALHANDO EM SEGUNDO PLANO` (working in the background) | no turn, but subagents, workflows or background shell commands still run; the session resumes on its own when they end |
| red | `PRECISA DE VOCÊ` (needs you) | a question, a plan to approve or a permission dialog waits on you |
| amber | `ESPERANDO VOCÊ` (waiting for you) | nothing runs: your turn |

It also writes one status line: model, effort, context and the plan's usage
(`semana` = week, `renova em` = resets in). The usage comes from the account's
usage endpoint, the same figure the Claude app shows, read every two minutes and
after each turn with the user's own login. Without a login it falls back to the
last response's figures, marked with `~` because they lag.

### Install

At the prompt of a Claude Code terminal session:

```
/plugin install session-signal --marketplace moak84/session-signal
```

Answer `y` to add the marketplace, then pick the **user** scope (the first one, Enter).

From a shell:

```
claude plugin install session-signal --marketplace moak84/session-signal
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box,
then **Plugins**, **Add marketplace** with `moak84/session-signal`, then **Add plugin**.

### Commands

- `/sinal grande` three-row band (default)
- `/sinal compacto` one row
- `/sinal desligado` no band
- `/sinal uso` refresh the usage now

The size is remembered across sessions.

## Licença / License

MIT
