# claude-code-mods

Mods para o Claude Code.

## orquestrador

Modo orquestrador: uma sessão Opus divide o pedido em subtarefas e delega cada uma a uma sessão com o modelo mais adequado (Haiku, Sonnet ou Opus) e o esforço de raciocínio certo. As sessões delegadas reportam de volta ao orquestrador, que confere e integra.

- `/orquestrar liga | desliga | auto`: liga ou desliga o modo.
- `/orquestrar status` e `/orquestrar painel`: estado das tarefas delegadas.
- `/orquestrar teto <haiku|sonnet|opus> <esforço>`: limita o esforço por modelo.

**Revisão do Codex (opcional).** Com o plugin oficial `openai-codex` instalado, quando uma delegada conclui alterações num repositório escolhido, o mod pede ao Codex uma revisão somente leitura. Ela aparece em "Tarefas em segundo plano", e o resultado volta ao orquestrador numa mensagem `[REVISÃO-CODEX]`. Antes do envio, o diff é varrido atrás de segredos. Nenhum repositório é revisado até você escolher:

```
/orquestrar codex padrao <regex do nome da pasta ou do remote>
/orquestrar codex liga | desliga
```

## seguir-recomendacao

Botão **➜ Seguir Recomendação** na faixa acima da caixa de mensagem. Ao clicar, um modelo rápido lê a última resposta do assistente e escreve na caixa a mensagem que segue o próximo passo recomendado, sem enviar.

## Instalação

Num terminal com o Claude Code:

```
/plugin install orquestrador --marketplace PizzaGalaticaHD/claude-code-mods
/plugin install seguir-recomendacao --marketplace PizzaGalaticaHD/claude-code-mods
```

Responda `y` para adicionar o marketplace e escolha o escopo.

Pelo shell:

```
claude plugin install orquestrador --marketplace PizzaGalaticaHD/claude-code-mods
claude plugin install seguir-recomendacao --marketplace PizzaGalaticaHD/claude-code-mods
```

No app desktop, onde `/plugin` não roda: clique em **+** ao lado da caixa de mensagem, depois **Plugins**, **Add marketplace** com `PizzaGalaticaHD/claude-code-mods` e **Add plugin**.
