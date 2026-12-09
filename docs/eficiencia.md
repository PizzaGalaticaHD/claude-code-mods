# Eficiência e verificação

Os testes exercitam os hooks dos mods no executor nativo do Claude Code. A resposta do modelo, os eventos de interface e as operações externas são simulados onde os cenários precisam de resultados controlados.

## Orquestrador

O [teste de cache de classificação](../plugins/orquestrador/tests/orquestrador.test.tsx) usa a ferramenta de recomendação do mod e conta os eventos `model.complete`. O classificador recebe a mesma resposta simulada nos dois cenários.

| Cenário | Pedidos | Chamadas ao modelo | Respostas do cache |
| --- | ---: | ---: | ---: |
| Tarefas com identificadores distintos | 10 | 10 | 0 |
| Uma tarefa nova seguida de nove repetições, com variações de caixa e espaços | 10 | 1 | 9 |

A redução observada foi de **9 chamadas em 10**, ou **90%** nesse cenário. O teste também confere que o cache conserva a recomendação de modelo e esforço. O cache depende do texto normalizado e de uma classificação válida. Ao recarregar o mod, o cache em memória é descartado. Pedidos distintos continuam podendo acionar o classificador.

A mesma suíte verifica o encaminhamento para Haiku, o comportamento de tarefas complexas, os tetos de esforço, o painel e o fluxo de revisão opcional pelo Codex.

## Seguir Recomendação

O [teste do botão](../plugins/seguir-recomendacao/tests/seguir.test.tsx) simula as interfaces de terminal e desktop com o mesmo próximo passo. Após um clique, o texto esperado aparece na caixa e a contagem de `prompt.submit` fica em zero. Ao repetir com a caixa preenchida, o texto permanece e a contagem de `model.complete` fica igual. O teste também verifica o aviso e a caixa vazia quando o modelo retorna `NENHUMA`.

O clique reduz a digitação manual no exemplo. O teste mede o preenchimento e as chamadas adicionais ao modelo. O tempo de leitura, revisão e edição humana está fora do escopo.

## Reprodução

Execute na raiz do checkout com uma versão do Claude Code que ofereça `claude plugin test`.

```bash
claude --version
claude plugin test ./plugins/orquestrador
claude plugin test ./plugins/seguir-recomendacao
```

| Suíte | Testes aprovados |
| --- | ---: |
| Orquestrador, incluindo revisão Codex | 26 |
| Seguir Recomendação, incluindo terminal e desktop simulados | 1 |

Execução local em **9 de dezembro de 2026**, no **Windows**, com **Claude Code 2.1.333**. O código dos mods corresponde ao commit [`a5c8ae6`](https://github.com/PizzaGalaticaHD/claude-code-mods/commit/a5c8ae62f1127bb09d160394463db63a7ea29fea).

Para extrapolar para um projeto real, a comparação precisaria usar tarefas e critérios de aceitação equivalentes e registrar os tokens de toda a sessão, incluindo classificação, delegação, revisões e retrabalho. A suíte mede comportamentos sob condições controladas. O custo, a latência e a qualidade das respostas em sessões reais ficam em aberto.
