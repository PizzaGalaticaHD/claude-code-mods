# Claude Code Mods

![Claude Code Mods, com um fluxo de trabalho que se divide em três caminhos e volta a uma única seta](docs/capa.jpg)

Dois mods para o Claude Code. O **Orquestrador** distribui subtarefas por modelo e esforço. O **Melhorar Prompt** reescreve o texto da caixa de mensagem antes do envio.

[Instalação](#instalação) · [Orquestrador](#orquestrador) · [Melhorar Prompt](#melhorar-prompt) · [Resultados dos testes](#resultados-dos-testes)

## Instalação

### Pelo terminal

Execute o comando do mod que você quer instalar. O Claude Code adiciona o marketplace quando necessário. Se a interface pedir confirmação, revise a origem e escolha o escopo.

```bash
claude plugin install orquestrador --marketplace PizzaGalaticaHD/claude-code-mods
claude plugin install melhorar-prompt --marketplace PizzaGalaticaHD/claude-code-mods
```

Dentro de uma sessão interativa no terminal, os mesmos comandos estão disponíveis com `/plugin install` no lugar de `claude plugin install`.

### Pelo app desktop

Abra a aba **Code**. No menu **+** ao lado da caixa de mensagem, abra **Plugins → Add marketplace**, informe `PizzaGalaticaHD/claude-code-mods` e use **Add plugin** para instalar o mod desejado.

Os mods usam hooks de módulo do Claude Code. O Orquestrador também depende das ferramentas de sessão para iniciar delegadas. A seção de [verificação](docs/eficiencia.md) registra a versão testada e o alcance dos testes.

## Orquestrador

Em uma sessão Opus, o modo `auto` orienta o Claude a dividir o pedido, escolher o par modelo + esforço e delegar o que puder ser executado de forma independente. Cada delegada reporta o resultado. A sessão principal toma as decisões que exigem o contexto completo, revisa o trabalho e integra as mudanças.

| Tipo de tarefa | Modelo recomendado | Exemplo |
| --- | --- | --- |
| Simples | Haiku | Inventariar testes ou atualizar uma seção do README |
| Média | Sonnet | Implementar uma alteração delimitada e escrever seus testes |
| Complexa | Opus | Planejar uma migração ou investigar uma regressão de causa desconhecida |

Experimente em uma sessão com acesso às ferramentas de delegação.

```text
/orquestrar auto

Liste os testes existentes e implemente um teste para a validação de entrada.
Execute os testes relevantes e informe os resultados e os arquivos alterados.

/orquestrar status
```

| Comando | O que faz |
| --- | --- |
| `/orquestrar liga`, `/orquestrar desliga`, `/orquestrar auto` | Controla o modo na sessão. Em `auto`, ele é ativado em sessões Opus. |
| `/orquestrar status` | Mostra o modo e o andamento das delegadas. |
| `/orquestrar painel` | Abre o painel nas interfaces que oferecem esse recurso. |
| `/orquestrar teto sonnet high` | Ajusta o teto de esforço do Sonnet. Também aceita `haiku` e `opus`. |
| `/orquestrar teto reset` | Restaura os tetos de esforço padrão. |

<details>
<summary>Configurar a revisão opcional pelo Codex</summary>

Com o plugin oficial `openai-codex` instalado, o Orquestrador pode solicitar uma revisão somente leitura ao terminar uma delegada que alterou um repositório selecionado. A revisão aparece em **Tarefas em segundo plano** e retorna à sessão principal como `[REVISÃO-CODEX]`. O mod procura possíveis segredos antes de encaminhar o diff.

A seleção automática começa vazia. Substitua `meu-repositorio` por uma expressão regular que corresponda ao nome da pasta ou ao remote escolhido.

```text
/orquestrar codex padrao meu-repositorio
/orquestrar codex liga
```

Use `/orquestrar codex` para conferir a configuração ou `/orquestrar codex desliga` para desativar a revisão automática.

</details>

## Melhorar Prompt

Escreva seu pedido e clique em **✨ Melhorar prompt**, acima da caixa de mensagem. O Sonnet reescreve o texto de forma mais clara e estruturada, com a instrução de manter a intenção, os nomes de arquivos, os comandos e as restrições do original. O resultado fica na caixa para você revisar, e nada é enviado à conversa automaticamente.

> **Antes.** oi, arruma o bug do login q ta quebrando
>
> **Depois.** Corrija o bug que quebra o login.

**↺ Desfazer** traz o texto original de volta até o próximo envio. Se você editar a caixa durante a reescrita, o mod não substitui nada. Cada clique faz uma chamada ao modelo.

## Resultados dos testes

| Cenário controlado | Resultado |
| --- | --- |
| Orquestrador, 10 classificações com texto distinto | **10 chamadas** ao classificador |
| Orquestrador, 10 classificações com o mesmo texto, variando caixa e espaços | **1 chamada** ao classificador e 9 resultados vindos do cache |

São **90% menos chamadas ao classificador** no cenário de repetição, comparado às dez classificações sem reaproveitamento. O teste simula a resposta do modelo. A medição conta chamadas e ações na interface de teste. Latência, tokens e custo de sessões reais ficam fora do escopo.

[Ver o método, as limitações e os comandos para reproduzir](docs/eficiencia.md).

---

As regras de esforço do Orquestrador foram inspiradas no [effortless, de HeyCubit](https://github.com/HeyCubit/effortless).
