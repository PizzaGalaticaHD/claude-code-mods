# Histórico de versões

Versões publicadas dos mods, reconstruídas do histórico do repositório
(commits e `plugin.json` de cada plugin; ainda não há tags nem releases no
GitHub). As datas são as da publicação na `main`, no fuso de Brasília.

## Melhorar Prompt

### 0.4.1 — 22/12/2026

- Primeira publicação do mod: botão **✨ Melhorar prompt** acima da caixa de
  mensagem reescreve o rascunho de forma mais clara e estruturada antes do
  envio, mantendo intenção, nomes de arquivos, comandos e restrições.
- **↺ Desfazer** devolve o texto original até o próximo envio; se a caixa
  for editada durante a reescrita, nada é substituído.
- Inclui catálogo no marketplace, documentação e testes (terminal e desktop
  simulados).

## Orquestrador

### 0.7.1 — 22/12/2026

- Delegadas passam a usar Sonnet 5.6 e Opus 5.6 (Haiku segue no 5.5), com o
  `model` sempre informado ao delegar, inclusive em tarefas complexas, para
  a sessão filha não herdar o modelo da mãe.
- A faixa acima da caixa de mensagem compõe com o conteúdo dos outros mods.
- O mod Seguir Recomendação, descontinuado, sai do catálogo e da
  documentação.

### 0.7.0 — 09/12/2026

- Primeira publicação do mod: em sessão Opus, o modo `auto` orienta dividir
  o pedido, escolher o par modelo + esforço por subtarefa (ideias do
  effortless) e delegar o que puder rodar de forma independente, com
  relatório de cada delegada e integração na sessão principal.
- Revisão automática opcional pelo Codex, somente leitura, ao concluir cada
  delegada, nos repositórios escolhidos pelo usuário.
- Travas da Fase 1 (ainda na 0.7.0, no mesmo dia): marca de executor exige
  token de uso único gravado pelo próprio mod; trava de edição cobre
  escrita por Bash/PowerShell e falha fechada; teto de 3 delegadas em
  paralelo, deduplicação pelo texto inteiro e cache de classificação sem
  corte de tamanho.

## Seguir Recomendação (descontinuado)

### 0.2.0 — 09/12/2026

- Primeira e única publicação: botão que escrevia na caixa de mensagem o
  próximo passo recomendado pela última resposta, sem enviar.
- Removido do catálogo em 22/12/2026, junto da publicação do Orquestrador
  0.7.1.
