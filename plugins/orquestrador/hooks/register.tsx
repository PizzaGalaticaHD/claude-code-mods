import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Delegada, Esforco, Nivel, Revisao } from '../types'
import {
  acharCompanion,
  diffParaRevisar,
  ehRepoRevisado,
  gravarConfig,
  lerConfig,
  MARCA_REVISAO,
  MAX_RODADAS,
  PADRAO_INICIAL,
  pastaDaSessao,
  promptRevisao,
  rodarRevisao,
  ehNotificacaoCodex,
  varrerSegredos,
} from './revisao-codex'

const modo = atom(
  { plugin: 'orquestrador', key: 'modo' } as const,
  'auto' as 'auto' | 'ligado' | 'desligado',
)
const executor = atom({ plugin: 'orquestrador', key: 'executor' } as const, false)
const classificou = atom({ plugin: 'orquestrador', key: 'classificou' } as const, false)
// A última resposta do orquestrador terminou numa pergunta? (ideia do effortless:
// um "ok" que responde a uma pergunta é um pedido novo, não um simples "continue").
const perguntou = atom({ plugin: 'orquestrador', key: 'perguntou' } as const, false)
// O último pedido era curto (até 160 caracteres, uma linha)? Então não há trava de edição.
const pedidoCurto = atom({ plugin: 'orquestrador', key: 'pedidoCurto' } as const, false)
const delegadas = atom(
  { plugin: 'orquestrador', key: 'delegadas' } as const,
  [] as Delegada[],
  { shape: 'delegadas-1' },
)
// Revisões do Codex (uma entrada por rodada).
const revisoes = atom(
  { plugin: 'orquestrador', key: 'revisoes' } as const,
  [] as Revisao[],
  { shape: 'revisoes-1' },
)
const REVISAR = 'mcp__orquestrador__revisar_codex'

const START = 'mcp__ccd_session__start_session'
const MARCA = '[AGENTE-EXECUTOR]'
// A marca só vale com o token de uso único que o orquestrador grava em $.store ao
// delegar: texto colado, citado ou repassado com a marca (sem token válido) não muda nada.
const MARCA_TOKEN = /^\[AGENTE-EXECUTOR\] \(token ([a-z0-9-]{16,64})\) Você é um agente executor \(/m
const CHAVE_TOKENS = 'executores'
const TOKEN_VALIDADE_MS = 24 * 60 * 60 * 1000
// Origens que nunca vêm do fluxo de delegação: nem ligam o executor, nem registram desfecho.
// O usuário (composer/bridge) cola texto; plugins, notificações e canais repassam texto.
const ORIGEM_NAO_FLUXO = new Set([
  'plugin',
  'task-notification',
  'scheduled-trigger',
  'channel',
  'observer',
  'observer-activity',
])
const ORIGEM_USUARIO = new Set(['composer', 'bridge'])
const ORIGEM_REPASSE = new Set(['peer', 'peer-send-message', 'projects-relay'])

type Origem = { kind?: string } | undefined

/** Relatório de delegada só conta vindo do fluxo: nunca do teclado do usuário nem de plugin. */
function origemAceitaRelatorio(o: Origem): boolean {
  const k = o?.kind
  return !(k && (ORIGEM_USUARIO.has(k) || ORIGEM_NAO_FLUXO.has(k)))
}

/** O prompt inicial da delegada chega pelo app, nunca repassado por outra sessão ou plugin. */
function origemAceitaExecutor(o: Origem): boolean {
  const k = o?.kind
  return !(k && (ORIGEM_NAO_FLUXO.has(k) || ORIGEM_REPASSE.has(k)))
}

type Tokens = Record<string, number>

async function lerTokens($: EngineInterface): Promise<Tokens> {
  const v = (await $.store.get(CHAVE_TOKENS)) as unknown
  if (!v || typeof v !== 'object') return {}
  const out: Tokens = {}
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) if (typeof t === 'number') out[k] = t
  return out
}

function novoToken(): string {
  return crypto.randomUUID().toLowerCase()
}

/** Grava o token antes de delegar; erro aqui sobe e a delegação é recusada (falha fechada). */
async function gravarToken($: EngineInterface, token: string): Promise<void> {
  const agora = await $.clock.now()
  const atuais = await lerTokens($)
  const vivos = Object.entries(atuais)
    .filter(([, t]) => agora - t < TOKEN_VALIDADE_MS)
    .slice(-49)
  await $.store.set(CHAVE_TOKENS, Object.fromEntries([...vivos, [token, agora]]))
}

/** Confere e consome o token: vale uma vez, dentro da validade. Erro de leitura = não vale. */
async function consumirToken($: EngineInterface, token: string): Promise<boolean> {
  try {
    const agora = await $.clock.now()
    const atuais = await lerTokens($)
    const t = atuais[token]
    if (t === undefined || agora - t >= TOKEN_VALIDADE_MS) return false
    delete atuais[token]
    await $.store.set(CHAVE_TOKENS, atuais)
    return true
  } catch {
    return false
  }
}

// Teto de delegadas em andamento ao mesmo tempo (/orquestrar paralelas <n>).
const PARALELAS_PADRAO = 3
const PARALELAS_MAX = 10
// Uma delegada "em andamento" sem relatório há mais que isso não conta para o teto.
const ANDAMENTO_VELHO_MS = 12 * 60 * 60 * 1000
let PARALELAS = PARALELAS_PADRAO
// Delegações aceitas pelo hook e ainda não registradas (start_session em curso).
const PENDENTES = new Set<string>()

async function carregarParalelas($: EngineInterface): Promise<void> {
  try {
    const v = await $.store.get('paralelas')
    PARALELAS = typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= PARALELAS_MAX ? v : PARALELAS_PADRAO
  } catch {
    PARALELAS = PARALELAS_PADRAO
  }
}

/** Impressão do pedido inteiro (sem cortar), para deduplicar delegações idênticas. */
function chavePedido(titulo: string, prompt: string, model: string | undefined): string {
  const t = `${model ?? 'opus'}\u0000${titulo}\u0000${prompt}`.toLowerCase().replace(/\s+/g, ' ').trim()
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
  }
  return `${t.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`
}
const SET_EFFORT = 'mcp__ccd_session_mgmt__set_session_effort'
const STOP = 'mcp__ccd_session_mgmt__stop_session'
const PAINEL = 'delegadas'

const MODELOS: Record<Nivel, { id: string; nome: string; esforco: Esforco }> = {
  simples: { id: 'claude-haiku-5-5', nome: 'Haiku 5.5', esforco: 'low' },
  media: { id: 'claude-sonnet-5-6', nome: 'Sonnet 5.6', esforco: 'medium' },
  complexa: { id: 'claude-opus-5-6', nome: 'Opus 5.6', esforco: 'medium' },
}

// Escala de esforço e regras inspiradas no effortless (github.com/HeyCubit/effortless, MIT).
const ESFORCOS: readonly Esforco[] = ['low', 'medium', 'high', 'xhigh', 'max']

function eEsforco(v: unknown): v is Esforco {
  return typeof v === 'string' && (ESFORCOS as readonly string[]).includes(v)
}

// Faixa de esforço que faz sentido para cada nível: fora dela, o par está errado.
// O piso é fixo; o teto é configurável por modelo (/orquestrar teto) e fica guardado
// em $.store. Padrão do Opus: medium (subagente Opus não passa disso).
const PISO: Record<Nivel, Esforco> = { simples: 'low', media: 'medium', complexa: 'medium' }
const TETO_PADRAO: Record<Nivel, Esforco> = { simples: 'medium', media: 'high', complexa: 'medium' }
let TETO: Record<Nivel, Esforco> = { ...TETO_PADRAO }

const NIVEL_DO_NOME: Record<string, Nivel> = {
  haiku: 'simples',
  sonnet: 'media',
  opus: 'complexa',
}

async function carregarTetos($: EngineInterface): Promise<void> {
  try {
    const v = (await $.store.get('tetos')) as Partial<Record<Nivel, unknown>> | null | undefined
    const novo = { ...TETO_PADRAO }
    for (const n of ['simples', 'media', 'complexa'] as const) {
      const t = v?.[n]
      if (eEsforco(t) && ESFORCOS.indexOf(t) >= ESFORCOS.indexOf(PISO[n])) novo[n] = t
    }
    TETO = novo
  } catch {
    TETO = { ...TETO_PADRAO }
  }
}

function textoTetos(): string {
  return (['simples', 'media', 'complexa'] as const)
    .map(n => `${MODELOS[n].nome.split(' ')[0]} ${TETO[n]}${TETO[n] === TETO_PADRAO[n] ? '' : ' (alterado)'}`)
    .join(', ')
}

function limitar(nivel: Nivel, esforco: Esforco): Esforco {
  const lo = PISO[nivel]
  const hi = TETO[nivel]
  const i = Math.min(
    Math.max(ESFORCOS.indexOf(esforco), ESFORCOS.indexOf(lo)),
    ESFORCOS.indexOf(hi),
  )
  return ESFORCOS[i] ?? MODELOS[nivel].esforco
}

// Esforço pedido em palavras ("esforço máximo", "max effort", "effort: high"),
// ignorando negações ("não use max").
const NOMEADO =
  /(?:\b(n[ãa]o|nada de|sem|not|don'?t|no)\s+(?:\S+\s+){0,2})?(?:esfor[çc]o\s*[:=]?\s*(baixo|m[ée]dio|alto|alt[íi]ssimo|m[áa]ximo|low|medium|high|xhigh|max)|\b(low|medium|high|xhigh|max)\s+effort|effort\s*[:=]?\s*(low|medium|high|xhigh|max)\b)/gi

const PALAVRA: Record<string, Esforco> = {
  baixo: 'low',
  medio: 'medium',
  médio: 'medium',
  alto: 'high',
  altissimo: 'xhigh',
  altíssimo: 'xhigh',
  maximo: 'max',
  máximo: 'max',
}

function esforcoNomeado(texto: string): Esforco | undefined {
  let achado: Esforco | undefined
  for (const m of texto.matchAll(NOMEADO)) {
    if (m[1]) continue
    const w = (m[2] ?? m[3] ?? m[4] ?? '').toLowerCase()
    const e = eEsforco(w) ? w : PALAVRA[w]
    if (e) achado = e
  }
  return achado
}

// Follow-up curto ("ok", "vai", "pode seguir"): até 12 caracteres e 2 palavras,
// a mesma régua do effortless. Só conta como "continue" se a última resposta não
// terminou numa pergunta.
function ehFollowUp(texto: string): boolean {
  const t = texto.trim()
  return t.length > 0 && t.length <= 12 && t.split(/\s+/).length <= 2
}

const COMPLEXA =
  /arquitet|refator|migra[çc]|seguran|autentic|autoriza|\brls\b|rbac|schema|banco de dados|concorr|race condition|deadlock|investig|depura|debug|causa raiz|release|promo[çc]|produ[çc][ãa]o|desempenho|performance|otimiz|algoritmo|integra[çc]|criptograf|assinatura|reescrev|redesenh|v[áa]rios m[óo]dulos|decis[ãa]o|rollback|publicar/gi
const SIMPLES =
  /renome|\blistar\b|\bler\b|buscar|procurar|localizar|contar|formatar|\blint\b|typo|ortograf|coment[áa]rio|docstring|traduz|resum|changelog|readme|mover arquivo|rodar (os )?testes|executar (os )?testes|conferir|verificar vers|atualizar (o )?texto|copiar|levantar|inventariar|gerar relat/gi

type Classificacao = { nivel: Nivel; esforco: Esforco; motivo: string }

// Cache das respostas do Haiku (esforço bruto, antes do teto): a mesma tarefa
// repetida não gasta outra chamada. Some quando a sessão recarrega.
// A chave é o texto inteiro, nunca cortado: duas tarefas com o mesmo começo não
// dividem resultado. Texto acima do limite não entra nem sai do cache.
const CACHE = new Map<string, Classificacao>()
const CACHE_MAX_CHAVE = 20000
const chaveCache = (t: string): string | undefined => {
  const k = t.toLowerCase().replace(/\s+/g, ' ').trim()
  return k.length <= CACHE_MAX_CHAVE ? k : undefined
}
function guardarCache(k: string | undefined, c: Classificacao): void {
  if (k === undefined) return
  if (CACHE.size >= 100) CACHE.delete(CACHE.keys().next().value as string)
  CACHE.set(k, c)
}

function classificarHeuristica(texto: string): Classificacao {
  const complexos = (texto.match(COMPLEXA) ?? []).length
  const simples = (texto.match(SIMPLES) ?? []).length
  let pontos = complexos * 2 - simples
  if (texto.length > 1200) pontos += 1
  const nivel: Nivel = pontos >= 2 ? 'complexa' : pontos <= -1 ? 'simples' : 'media'
  // Dentro do nível, mais sinais de complexidade sobem um degrau de esforço.
  const base = MODELOS[nivel].esforco
  let esforco: Esforco = base
  if (nivel === 'complexa' && pontos >= 6) esforco = 'xhigh'
  else if (nivel !== 'complexa' && complexos > 0) esforco = ESFORCOS[ESFORCOS.indexOf(base) + 1] ?? base
  esforco = limitar(nivel, esforco)
  return {
    nivel,
    esforco,
    motivo: `heurística: ${complexos} sinal(is) de complexidade, ${simples} de tarefa simples`,
  }
}

function nivelDoModelo(id: string | undefined): Nivel {
  if (!id) return 'complexa'
  if (/haiku/i.test(id)) return 'simples'
  if (/sonnet/i.test(id)) return 'media'
  return 'complexa'
}

const classificador = (): string =>
  'Você escolhe o par modelo + esforço de raciocínio que vai executar uma tarefa de engenharia de software. ' +
  'Escolha o par mais barato que ainda faça o trabalho bem. Julgue o ESCOPO e a quantidade de trabalho, não se é código. ' +
  'Nível — simples (Haiku): mecânica, bem especificada, pouco risco (ler, buscar, renomear, formatar, documentar, rodar testes, editar um ponto já conhecido). ' +
  'media (Sonnet): implementação delimitada em poucos arquivos, escrever testes, corrigir bug de causa conhecida. ' +
  'complexa (Opus): arquitetura, segurança, dados de produção, migrações, depuração de causa desconhecida, regras de negócio, muitos módulos, alto risco de regressão. ' +
  'Release, publicação, segredos, rollback e produção são sempre complexa; levantamento, inventário e relatório só de leitura são simples. ' +
  'Esforço — low: só quando não há planejamento nem passos encadeados; medium: trabalho comum de poucos passos; high: vários passos, planejamento ou verificação cuidadosa; xhigh/max: só para o que é realmente difícil (causa desconhecida, raciocínio longo, alto risco). ' +
  `Faixas válidas (o teto é regra do usuário e nunca pode ser passado): simples low–${TETO.simples}; media medium–${TETO.media}; complexa (Opus) medium–${TETO.complexa}. ` +
  'Se a tarefa pede pensar a fundo, no mínimo high; se pede algo rápido, o mais baixo da faixa. ' +
  'Na dúvida entre dois níveis, escolha o mais alto. ' +
  'Responda só com JSON: {"nivel":"simples|media|complexa","esforco":"low|medium|high|xhigh|max","motivo":"<uma frase em pt-BR>"}'

async function classificar($: EngineInterface, tarefa: string): Promise<Classificacao> {
  const base = classificarHeuristica(tarefa)
  const pedido = esforcoNomeado(tarefa)
  const comPedido = (c: Classificacao): Classificacao =>
    pedido
      ? { ...c, esforco: limitar(c.nivel, pedido), motivo: `${c.motivo} · esforço pedido no texto: ${pedido}` }
      : c
  const chave = chaveCache(tarefa)
  const emCache = chave === undefined ? undefined : CACHE.get(chave)
  if (emCache) {
    return comPedido({
      nivel: emCache.nivel,
      esforco: limitar(emCache.nivel, emCache.esforco),
      motivo: `${emCache.motivo} (em cache)`,
    })
  }
  let r: Awaited<ReturnType<EngineInterface['model']['complete']>>
  try {
    r = await $.model.complete({
      model: 'haiku',
      effort: 'low',
      maxTokens: 300,
      timeoutMs: 20000,
      system: classificador(),
      prompt: `<tarefa>\n${tarefa}\n</tarefa>`,
    })
  } catch {
    // Erro do classificador: reclassifica pela heurística desta mesma entrada,
    // sem cache (nada de reaproveitar o resultado de outra tarefa).
    return comPedido({ ...base, motivo: `${base.motivo} (classificador indisponível)` })
  }
  if (r.isAnswered) {
    const m = r.text.match(/\{[\s\S]*\}/)
    if (m) {
      try {
        const j = JSON.parse(m[0]) as { nivel?: string; esforco?: string; motivo?: string }
        if (j.nivel === 'simples' || j.nivel === 'media' || j.nivel === 'complexa') {
          const bruto = eEsforco(j.esforco) ? j.esforco : MODELOS[j.nivel].esforco
          const motivo = `Haiku: ${j.motivo ?? ''}`.trim()
          guardarCache(chave, { nivel: j.nivel, esforco: bruto, motivo })
          return comPedido({ nivel: j.nivel, esforco: limitar(j.nivel, bruto), motivo })
        }
      } catch {
        // resposta fora do formato: fica a heurística
      }
    }
  }
  return comPedido(base)
}

async function estaAtivo($: EngineInterface, modelo?: string): Promise<boolean> {
  if (await read($, executor)) return false
  const m = await read($, modo)
  if (m === 'ligado') return true
  if (m === 'desligado') return false
  return /opus/i.test(modelo ?? (await $.session.model()))
}

const REGRAS = [
  '## Modo orquestrador (mod "orquestrador")',
  'O usuário ativou o modo orquestrador nesta sessão: você coordena e delega, e agentes mais baratos executam e reportam a você. Ter este modo ligado equivale a o usuário ter pedido, em palavras, que cada subtarefa delegável rode na sua própria sessão.',
  '1. Divida o pedido em subtarefas, cada uma com arquivos/área e critério de pronto.',
  '2. Para cada subtarefa, chame a ferramenta mcp__orquestrador__recomendar_modelo e siga o par modelo + esforço que ela indicar: simples → Haiku; media → Sonnet; complexa → fica com o Opus (faça você mesmo nesta sessão, ou delegue a uma sessão Opus só quando for grande e independente). O esforço (low, medium, high, xhigh, max) vem junto: o par mais barato que ainda faz o trabalho bem.',
  '3. Delegue com mcp__ccd_session__start_session: initiation "user_asked", context "fresh", model = o id recomendado (informe sempre, inclusive para Opus), effort = o esforço recomendado, title e name curtos, prompt = o comando completo que o agente deve executar (tarefa, arquivos, restrições, critério de pronto) e background com pelo menos 80 caracteres. O mod anexa sozinho ao prompt o protocolo de retorno do agente e, se você esquecer o effort, põe o da classificação.',
  '4. Duas sessões que editam os mesmos arquivos não rodam ao mesmo tempo; use use_worktree true quando houver risco de sobreposição.',
  '5. Ficam com você: decisões de arquitetura, segurança e regra de negócio, integração final e revisão. Não delegue o que depende de contexto que só esta conversa tem.',
  '6. Ao citar uma sessão delegada para o usuário, diga o modelo dela (Haiku, Sonnet ou Opus); o mod já põe o modelo no início do título.',
  '7. Não faça polling: termine o turno e aguarde. Quando um agente termina, o app traz o relatório dele para você; confira o resultado (diff, arquivos, testes) antes de dar a tarefa como concluída, integre e delegue a próxima etapa, se houver.',
  '',
  '### Claude escreve, Codex revisa',
  `Nos repositórios escolhidos com /orquestrar codex padrao, quando uma delegada reporta TAREFA CONCLUÍDA com alterações, o mod roda sozinho a revisão do Codex (somente leitura) na pasta dela e traz o resultado numa mensagem que começa com ${MARCA_REVISAO}. Não rode a revisão de novo nem peça ao usuário para rodar.`,
  `- Ao receber ${MARCA_REVISAO}: siga as instruções da própria mensagem (classificar cada achado, corrigir só os confirmados, rodar testes). Até ${MAX_RODADAS} rodadas por ciclo.`,
  `- Código desses repositórios que você mesmo (Opus) escreveu nesta sessão: antes de dar como pronto, chame ${REVISAR} com pasta e nova true.`,
  '- O Codex nunca edita arquivos: não use /codex:rescue, /codex:transfer nem "task --write".',
].join('\n')

const REGRAS_EXECUTOR = [
  '## Agente executor (mod "orquestrador")',
  'Esta sessão é um agente executor subordinado a uma sessão orquestradora. Execute só a tarefa recebida; não inicie outras sessões nem delegue. Se ficar bloqueado por uma decisão que só o orquestrador ou o usuário pode tomar, envie UMA pergunta curta ao orquestrador com SendMessage e encerre o turno. A mensagem final começa com "TAREFA CONCLUÍDA: <título>" ou "TAREFA BLOQUEADA: <motivo>".',
].join('\n')

function protocolo(titulo: string, modelo: string, token: string): string {
  return [
    '',
    '',
    '---',
    `${MARCA} (token ${token}) Você é um agente executor (${modelo}) subordinado a uma sessão orquestradora (Opus), que lhe delegou a tarefa "${titulo}".`,
    '- Execute só esta tarefa; não inicie outras sessões nem delegue.',
    '- Se ficar bloqueado por uma decisão que só o orquestrador ou o usuário pode tomar, envie UMA pergunta curta ao orquestrador com SendMessage e encerre o turno.',
    `- Ao terminar, sua mensagem final DEVE começar com "TAREFA CONCLUÍDA: ${titulo}" (ou "TAREFA BLOQUEADA: <motivo>"), seguida de: arquivos alterados, testes executados e resultado, pendências. Os primeiros 400 caracteres chegam ao orquestrador automaticamente, então o essencial vem primeiro.`,
  ].join('\n')
}

const LEMBRETE = [
  '[Modo orquestrador ligado pelo usuário: isto é um pedido explícito dele.]',
  'Antes de executar qualquer coisa: divida este pedido em subtarefas e chame mcp__orquestrador__recomendar_modelo para cada uma.',
  'Subtarefas "simples" e "media" DEVEM ir para sessões próprias via mcp__ccd_session__start_session (initiation "user_asked", com o model recomendado), mesmo que sejam partes da mesma entrega: o usuário pediu essa divisão ao ligar o modo, e isso prevalece sobre a orientação geral de manter partes da tarefa nesta sessão ou em subagentes.',
  'Só as "complexas", a integração e a revisão ficam com você.',
].join(' ')

const EDICAO = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])
const SHELL = new Set(['Bash', 'PowerShell'])

// Comandos de shell que escrevem em arquivo ou no repositório. Na dúvida (sem comando
// legível), conta como escrita: a trava falha fechada.
const ESCRITA_SHELL = new RegExp(
  [
    String.raw`\btee\b`,
    String.raw`\bsed\s+(?:-[^\s]*\s+)*-[a-z]*i`,
    String.raw`\bperl\s+-[a-z]*[pi]`,
    String.raw`(?:^|[\s;&|(])(?:rm|rmdir|mv|cp|mkdir|touch|chmod|chown|ln|truncate|dd|install|patch|unzip|tar)\s`,
    String.raw`\bgit\s+(?:-C\s+\S+\s+)?(?:commit|apply|am|checkout|switch|restore|reset|merge|rebase|cherry-pick|revert|stash|push|rm|mv|clean|add|tag|init|clone|pull|worktree)\b`,
    String.raw`\b(?:npm|pnpm|yarn|bun|pip3?|uv|cargo|go|dotnet|gem)\s+(?:install|i|add|remove|rm|uninstall|update|upgrade|publish|init|new)\b`,
    String.raw`\b(?:python3?|py|node|deno|ruby)\s+(?:-\w+\s+)*-[ce]\b`,
    String.raw`\b(?:Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|Set-ItemProperty|Expand-Archive|Compress-Archive|Export-Csv)\b`,
    String.raw`(?:^|[\s;&|(])(?:ni|ri|del|erase|move|copy|ren|sc|ac)\s`,
    String.raw`WriteAll(?:Text|Bytes|Lines)|AppendAll(?:Text|Lines)|\[IO\.File\]`,
  ].join('|'),
  'i',
)

function semRedirecaoInofensiva(cmd: string): string {
  return cmd
    .replace(/\d*>&\d/g, ' ')
    .replace(/\d*>>?\s*(?:\/dev\/null|\$null|nul)\b/gi, ' ')
    .replace(/[=-]>/g, ' ')
}

/** O comando de shell escreve? Sem comando em texto, responde que sim (falha fechada). */
function shellEscreve(comando: unknown): boolean {
  if (typeof comando !== 'string' || !comando.trim()) return true
  const c = semRedirecaoInofensiva(comando)
  return /(?:^|[^<])>/.test(c) || ESCRITA_SHELL.test(c)
}

const TRAVA_EDICAO =
  'Modo orquestrador: antes da primeira edição deste pedido, divida-o em subtarefas, chame mcp__orquestrador__recomendar_modelo para cada uma e delegue as "simples" e "media" com mcp__ccd_session__start_session. Se esta edição pertence a uma subtarefa "complexa" que fica com você, repita a chamada: a trava vale uma vez por pedido.'

// Próximo nível numa escalada: Haiku → Sonnet → Opus.
const SUBIR: Record<Nivel, Nivel | undefined> = { simples: 'media', media: 'complexa', complexa: undefined }

function duracao(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}min`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

// Relatório final do agente executor (o protocolo manda começar por estas frases).
const RELATORIO = /TAREFA (CONCLU[ÍI]DA|BLOQUEADA):[ \t]*([^\n]*)/gi

type Relato = { tipo: 'concluida' | 'bloqueada'; texto: string }

function relatos(t: string): Relato[] {
  return [...t.matchAll(RELATORIO)].map(m => ({
    tipo: /BLOQ/i.test(m[1] ?? '') ? ('bloqueada' as const) : ('concluida' as const),
    texto: (m[2] ?? '').trim(),
  }))
}

// Qual delegada em andamento é a dona do relatório: pelo id da sessão, pelo título,
// ou, se só há uma em andamento, ela.
function achar(lista: readonly Delegada[], t: string): number {
  const ab = lista.map((d, i) => ({ d, i })).filter(x => x.d.estado === 'andamento')
  const porId = ab.find(x => x.d.id && t.includes(x.d.id))
  if (porId) return porId.i
  const porTitulo = ab.find(x => t.includes(x.d.titulo))
  if (porTitulo) return porTitulo.i
  return ab.length === 1 ? (ab[0]?.i ?? -1) : -1
}

function dicaEscalonar(d: Delegada, motivo: string): string {
  const prox = SUBIR[d.nivel]
  const quem = `A delegada "${d.titulo}" (${d.modelo}) reportou TAREFA BLOQUEADA: ${motivo || 'sem motivo informado'}.`
  if (!prox || d.escalada) {
    return `[orquestrador] ${quem} ${prox ? 'Esta já era uma reexecução escalada' : 'Ela já estava no Opus'}: não escale de novo. Resolva você mesmo ou pergunte ao usuário.`
  }
  const m = MODELOS[prox]
  return [
    `[orquestrador] ${quem}`,
    `Se o bloqueio não for uma decisão que cabe a você ou ao usuário, escalone UMA vez: mcp__ccd_session__start_session (initiation "user_asked", context "fresh") model "${m.id}", effort "${m.esforco}", title "${d.titulo} (escalada)", com a tarefa original abaixo mais o aviso "A tentativa anterior (${d.modelo}) bloqueou: ${motivo || 'sem motivo informado'}".`,
    `Tarefa original:\n${d.prompt ?? '(prompt não registrado: reescreva a partir do título)'}`,
  ].join('\n')
}

// Grava o desfecho das delegadas e devolve as dicas de escalada (uma por bloqueio)
// e as delegadas que acabaram de concluir (candidatas à revisão do Codex).
async function registrarRelatos(
  $: EngineInterface,
  t: string,
  rs: Relato[],
): Promise<{ dicas: string[]; concluidas: Delegada[] }> {
  const lista = await read($, delegadas)
  const nova = [...lista]
  const fim = await $.clock.now()
  const dicas: string[] = []
  const concluidas: Delegada[] = []
  for (const r of rs) {
    const i = achar(nova, t)
    const d = i >= 0 ? nova[i] : undefined
    if (!d) continue
    nova[i] = { ...d, estado: r.tipo, fim, detalhe: r.texto.slice(0, 200) }
    if (r.tipo === 'bloqueada') dicas.push(dicaEscalonar(d, r.texto))
    else concluidas.push(nova[i] as Delegada)
  }
  await update($, delegadas, () => nova)
  return { dicas, concluidas }
}

function normalizarPasta(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

// Roda fn fora do dispatch atual; sem relógio (testes, host sem timers), na próxima volta.
function depois($: EngineInterface, fn: () => void): void {
  try {
    $.clock.after(0, fn)
  } catch {
    void Promise.resolve().then(fn)
  }
}

type PedidoRevisao = { titulo: string; pasta?: string; sessaoId?: string; nova: boolean }

// Decide a rodada e registra a revisão; devolve o motivo da recusa, se houver.
async function reservarRodada($: EngineInterface, pasta: string, titulo: string, nova: boolean): Promise<number | string> {
  const chave = normalizarPasta(pasta)
  const lista = await read($, revisoes)
  const daPasta = lista.filter(r => normalizarPasta(r.pasta) === chave)
  if (daPasta.some(r => r.estado === 'rodando')) return 'já há uma revisão do Codex rodando nesta pasta'
  const ultima = daPasta[daPasta.length - 1]
  const rodada = nova || !ultima ? 1 : ultima.rodada + 1
  if (rodada > MAX_RODADAS) return `limite de ${MAX_RODADAS} rodadas atingido neste ciclo; outra revisão só se o usuário pedir (nova true)`
  const r: Revisao = { titulo, pasta, rodada, estado: 'rodando', inicio: await $.clock.now() }
  await update($, revisoes, l => [...l, r].slice(-50))
  return rodada
}

async function fecharRodada($: EngineInterface, pasta: string, estado: Revisao['estado'], motivo?: string): Promise<void> {
  const chave = normalizarPasta(pasta)
  const fim = await $.clock.now()
  await update($, revisoes, l => {
    const n = [...l]
    for (let i = n.length - 1; i >= 0; i--) {
      const r = n[i]
      if (r && r.estado === 'rodando' && normalizarPasta(r.pasta) === chave) {
        n[i] = { ...r, estado, fim, ...(motivo ? { motivo: motivo.slice(0, 200) } : {}) }
        break
      }
    }
    return n
  })
}

// Revisão do Codex fora do dispatch: o resultado acorda o orquestrador com $.prompt.submit.
// Devolve o motivo quando não vai rodar (fora dos repositórios escolhidos, sem alterações etc.).
async function revisarCodex($: EngineInterface, p: PedidoRevisao, avisarPulo: boolean): Promise<string | undefined> {
  const cfg = await lerConfig($)
  if (!cfg.ativo) return 'revisão do Codex desligada (/orquestrar codex liga)'
  const pasta = p.pasta ?? (p.sessaoId ? await pastaDaSessao($, p.sessaoId) : undefined)
  if (!pasta) return 'não consegui descobrir a pasta da sessão'
  if (!(await ehRepoRevisado($, pasta, cfg.padrao))) return `pasta fora dos repositórios revisados (${pasta}); escolha com /orquestrar codex padrao <regex>`
  const alvo = await diffParaRevisar($, pasta)
  if (!alvo || (!alvo.diff.trim() && !alvo.novos.length)) return 'sem alterações para revisar'
  const segredo = await varrerSegredos($, pasta, alvo)
  const pulo = async (motivo: string): Promise<string> => {
    if (avisarPulo) {
      void $.prompt.submit({
        text: `${MARCA_REVISAO} Revisão do Codex NÃO enviada para "${p.titulo}" (${pasta}): ${motivo}. Confira o diff, remova o dado sensível ou peça ao usuário para decidir; não envie esse diff ao Codex.`,
      })
    }
    return motivo
  }
  if (segredo) return pulo(segredo)
  const companion = await acharCompanion($)
  if (!companion) return pulo('plugin openai-codex não encontrado; rode /codex:setup')
  const rodada = await reservarRodada($, pasta, p.titulo, p.nova)
  if (typeof rodada === 'string') return rodada
  try {
    $.ui.toast(`Codex revisando "${p.titulo}" (rodada ${rodada})…`)
  } catch {
    // sem superfície para o aviso
  }
  depois($, () => {
    void (async () => {
      let estado: Revisao['estado'] = 'falhou'
      try {
        const r = await rodarRevisao($, companion, pasta, alvo.base, p.titulo)
        estado = r.ok ? 'pronta' : 'falhou'
        await fecharRodada($, pasta, estado, r.ok ? undefined : r.saida.slice(0, 200))
        await $.prompt.submit({
          text: promptRevisao({ titulo: p.titulo, pasta, rodada, ok: r.ok, saida: r.saida, base: alvo.base }),
        })
      } catch (err) {
        await fecharRodada($, pasta, 'falhou', String(err)).catch(() => undefined)
        await $.prompt.submit({
          text: `${MARCA_REVISAO} A revisão do Codex de "${p.titulo}" falhou ao executar: ${String(err).slice(0, 300)}`,
        }).catch(() => undefined)
      }
    })()
  })
  return undefined
}

const ARQUIVO = /[\w./\\-]+\.(?:py|tsx?|jsx?|mjs|json|md|rs|sql|ya?ml|html?|css|toml|ps1|bat|kt|java)\b/gi

function arquivosDe(t: string): string[] {
  const todos = (t.match(ARQUIVO) ?? []).map(a => a.replace(/\\/g, '/').toLowerCase())
  return [...new Set(todos)].slice(0, 30)
}

function texto(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await carregarTetos($)
    await carregarParalelas($)
    await $.command.register({
      name: 'orquestrar',
      description: 'Modo orquestrador: liga, desliga, auto ou status',
      argumentHint:
        'liga | desliga | auto | status | painel | teto <haiku|sonnet|opus> <esforço> | teto reset | paralelas <n> | sair-executor | codex [liga|desliga|padrao <regex>]',
    })
    await $.tool.register({
      name: 'recomendar_modelo',
      description:
        'Classifica uma tarefa como simples, media ou complexa e devolve o modelo recomendado (Haiku, Sonnet ou Opus) e o esforço, para decidir a quem delegá-la. Use antes de cada delegação.',
      inputSchema: {
        type: 'object',
        properties: {
          tarefa: {
            type: 'string',
            description:
              'A tarefa completa: o que fazer, arquivos/área, restrições e critério de pronto.',
          },
        },
        required: ['tarefa'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'revisar_codex',
      description:
        'Pede ao Codex uma revisão somente leitura das alterações de uma pasta. Roda em segundo plano; o resultado chega numa mensagem [REVISÃO-CODEX]. Use nova true para trabalho novo e nova false para a rodada seguinte depois de corrigir (no máximo 2 por ciclo).',
      inputSchema: {
        type: 'object',
        properties: {
          pasta: { type: 'string', description: 'Caminho absoluto do repositório (ou worktree).' },
          titulo: { type: 'string', description: 'O que foi feito, em poucas palavras.' },
          nova: { type: 'boolean', description: 'true: novo ciclo (rodada 1); false: rodada seguinte após correções.' },
        },
        required: ['pasta', 'nova'],
      },
      isDeferred: false,
    })
    return r
  })

  on('tool.call', { tool: REVISAR }, async ($, e) => {
    const ent = e as Record<string, unknown>
    const pasta = texto(ent.pasta).trim()
    if (!pasta) return { deny: 'Informe a pasta do repositório em "pasta".' }
    const titulo = texto(ent.titulo).trim() || 'revisão pedida pelo orquestrador'
    const motivo = await revisarCodex($, { titulo, pasta, nova: ent.nova !== false }, false)
    return {
      result: motivo
        ? `Revisão do Codex não iniciada: ${motivo}.`
        : `Revisão do Codex iniciada em segundo plano para "${titulo}". O resultado chega numa mensagem ${MARCA_REVISAO}; termine o turno e aguarde, sem polling.`,
    }
  })

  on('tool.call', { tool: 'mcp__orquestrador__recomendar_modelo' }, async ($, e) => {
    const tarefa = texto((e as Record<string, unknown>).tarefa)
    if (!tarefa.trim()) return { deny: 'Informe a tarefa em "tarefa".' }
    const { nivel, esforco, motivo } = await classificar($, tarefa)
    // A trava de edição só abre depois de uma classificação que deu certo.
    await update($, classificou, () => true).catch(() => undefined)
    const m = MODELOS[nivel]
    const resultado = {
      nivel,
      modelo_recomendado: m.nome,
      model_id: m.id,
      effort: esforco,
      decisao:
        nivel === 'complexa'
          ? `Mantenha com o Opus: faça nesta sessão, ou delegue a uma sessão com model "${m.id}" e effort "${esforco}" se for grande e independente.`
          : `Delegue com start_session usando model "${m.id}" e effort "${esforco}".`,
      motivo,
    }
    return { result: JSON.stringify(resultado, null, 2) }
  })

  on('tool.call', { tool: START }, async ($, e, next) => {
    if (await read($, executor)) {
      return {
        deny: 'Esta é uma sessão executora do orquestrador: ela não delega. Reporte ao orquestrador.',
      }
    }
    if (!(await estaAtivo($))) return next(e)
    const ent = e as Record<string, unknown>
    const prompt = texto(ent.prompt)
    // Sem desvio pela marca no prompt: o teto, a deduplicação e o token valem sempre.
    if (!prompt) return next(e)
    const titulo = texto(ent.title) || 'tarefa delegada'
    const pedido = texto(ent.model) || undefined
    const heur = classificarHeuristica(`${titulo}\n${prompt}`)
    // Sempre com model, também nas complexas: sem ele a filha herda o modelo da mãe,
    // que a proteção do Claude Code pode ter trocado (ex.: Opus 4.8). Em fork e na
    // nuvem a ferramenta não aceita model, então o mod não põe um por conta própria.
    const model = pedido ?? MODELOS[heur.nivel].id
    const enviaModel = !!pedido || (ent.context !== 'fork' && ent.target !== 'cloud')
    const nivel = nivelDoModelo(model)
    // Esforço: o que o orquestrador passou; senão o pedido no texto; senão a heurística.
    // Sempre dentro da faixa do modelo escolhido.
    const dado = eEsforco(ent.effort) ? ent.effort : undefined
    const nomeado = esforcoNomeado(prompt)
    const esforco: Esforco = limitar(
      nivel,
      dado ?? nomeado ?? (heur.nivel === nivel ? heur.esforco : MODELOS[nivel].esforco),
    )
    const curto = MODELOS[nivel].nome.split(' ')[0]
    const rotulo = `[${curto}] `
    const tituloFinal = titulo.startsWith(rotulo) ? titulo : (rotulo + titulo).slice(0, 59)
    const arquivos = arquivosDe(prompt)
    const agoraInicio = await $.clock.now()
    const emAndamento = (await read($, delegadas)).filter(d => d.estado === 'andamento')
    // Deduplicação: o mesmo pedido (texto inteiro) já em andamento ou sendo criado não dispara outra.
    const chave = chavePedido(titulo, prompt, model)
    const igual = emAndamento.find(d => d.chave === chave)
    if (igual || PENDENTES.has(chave)) {
      return {
        deny: `[orquestrador] Já há uma delegada idêntica em andamento${igual ? `: "${igual.titulo}"${igual.id ? ` (${igual.id})` : ''}` : ''}. Aguarde o relatório dela em vez de delegar de novo.`,
      }
    }
    // Teto de paralelas: conta as em andamento (recentes) e as que estão sendo criadas.
    const ativas = emAndamento.filter(d => d.inicio === undefined || agoraInicio - d.inicio < ANDAMENTO_VELHO_MS).length
    if (ativas + PENDENTES.size >= PARALELAS) {
      return {
        deny: `[orquestrador] Teto de ${PARALELAS} delegada(s) em paralelo atingido (${ativas + PENDENTES.size} em andamento). Aguarde um relatório antes de delegar outra; o usuário pode mudar o teto com /orquestrar paralelas <n>.`,
      }
    }
    // Reserva a vaga no mesmo passo síncrono da conferência: duas chamadas simultâneas
    // não passam juntas pelo teto nem pela deduplicação.
    PENDENTES.add(chave)
    try {
      const choques = emAndamento.flatMap(d => {
        const comuns = (d.arquivos ?? []).filter(a => arquivos.includes(a))
        return comuns.length ? [`"${d.titulo}" (${comuns.slice(0, 3).join(', ')})`] : []
      })
      // Token de uso único da marca de executor: sem gravar, não delega (falha fechada).
      const token = novoToken()
      try {
        await gravarToken($, token)
      } catch {
        return {
          deny: '[orquestrador] Não consegui registrar o token do agente executor; a delegação não foi criada. Tente de novo.',
        }
      }
      const r = await next({
        ...e,
        ...(enviaModel ? { model } : {}),
        effort: esforco,
        title: tituloFinal,
        prompt: prompt + protocolo(titulo, MODELOS[nivel].nome, token),
      })
      if (!r.deny && !r.isError) {
        // O start_session limita o effort da filha ao da sessão orquestradora
        // (em geral medium): high/xhigh/max chegavam como medium. Depois de criada,
        // a sessão filha recebe o esforço certo por set_session_effort; o app pede
        // confirmação ao usuário quando o nível passa do desta sessão.
        const aviso =
          choques.length && ent.use_worktree !== true
            ? `[orquestrador] Atenção: "${titulo}" cita arquivos que já estão em ${choques.join('; ')}. Duas sessões não devem editar os mesmos arquivos ao mesmo tempo: aguarde a outra terminar, ou reenvie esta com use_worktree true se ainda não terminou.`
            : undefined
        let nota: string | undefined
        const id = `${r.text ?? ''} ${typeof r.result === 'string' ? r.result : JSON.stringify(r.result ?? '')}`.match(
          /\blocal_[\w-]+/,
        )?.[0]
        if (ESFORCOS.indexOf(esforco) > ESFORCOS.indexOf('medium')) {
          if (id) {
            try {
              const s = await $.tool.call({ tool: SET_EFFORT, session_id: id, effort: esforco })
              nota = s.deny
                ? `[orquestrador] Não consegui subir o esforço de ${id} para "${esforco}" (${s.deny}). Se fizer sentido, chame ${SET_EFFORT} com session_id "${id}" e effort "${esforco}".`
                : `[orquestrador] Esforço de ${id} ajustado para "${esforco}" (o start_session limita ao esforço desta sessão).`
            } catch {
              nota = `[orquestrador] Chame ${SET_EFFORT} com session_id "${id}" e effort "${esforco}": o start_session limita o esforço ao desta sessão.`
            }
          }
        }
        const d: Delegada = {
          titulo,
          nome: texto(ent.name),
          nivel,
          modelo: MODELOS[nivel].nome,
          esforco,
          prompt: prompt.slice(0, 2000),
          inicio: await $.clock.now(),
          estado: 'andamento',
          chave,
          ...(arquivos.length ? { arquivos } : {}),
          ...(id ? { id } : {}),
          ...(titulo.endsWith(' (escalada)') ? { escalada: true } : {}),
        }
        await update($, delegadas, l => [...l, d].slice(-50)).catch(() => undefined)
        const avisos = [nota, aviso].filter((x): x is string => x !== undefined)
        if (avisos.length) return { ...r, context: [...(r.context ?? []), ...avisos] }
      }
      return r
    } finally {
      // Só sai das pendentes depois de registrada (ou recusada): sem janela para duplicar.
      PENDENTES.delete(chave)
    }
  }).catch(() => ({
    // Erro no próprio hook: não delega sem teto, deduplicação e token (falha fechada).
    deny: '[orquestrador] Erro interno ao preparar a delegação; nada foi criado. Tente de novo ou use /orquestrar desliga.',
  }))

  on('prompt.submit', async ($, e, next) => {
    // Fim do Bash em segundo plano da revisão do Codex: o mod entrega o resultado
    // formatado como [REVISÃO-CODEX], então a notificação crua não acorda o modelo.
    if (e.origin?.kind === 'task-notification' && ehNotificacaoCodex(e.text)) {
      return { drop: 'revisão do Codex concluída; o resultado chega como [REVISÃO-CODEX]' }
    }
    // Marca de executor: só com o token de uso único gravado pelo orquestrador ao delegar,
    // e nunca vinda de plugin, notificação ou repasse de outra sessão. Texto colado ou
    // citado com a marca segue como texto comum.
    const mt = e.text.match(MARCA_TOKEN)
    if (mt?.[1] && origemAceitaExecutor(e.origin) && !(await read($, executor))) {
      if (await consumirToken($, mt[1])) {
        await update($, executor, () => true)
        return next(e)
      }
    }
    // Resultado da revisão do Codex (enviado pelo próprio mod): as correções são um
    // pedido novo, então vale a classificação; o texto já traz as instruções.
    if (e.text.startsWith(MARCA_REVISAO) && !e.command && (await estaAtivo($))) {
      await update($, classificou, () => false)
      await update($, pedidoCurto, () => false)
      return next({ ...e, context: [...(e.context ?? []), LEMBRETE] })
    }
    // Relatório de um agente executor: registra o desfecho e, se bloqueou, sugere escalar.
    // Se concluiu num repositório escolhido, agenda a revisão do Codex.
    // Não é um pedido novo: sem lembrete e sem nova trava de edição.
    // Só conta vindo do fluxo: texto digitado/colado pelo usuário ou enviado por plugin
    // (inclusive uma citação de relatório) não registra desfecho nem dispara revisão.
    const rs = origemAceitaRelatorio(e.origin) ? relatos(e.text) : []
    if (rs.length && !e.command && (await estaAtivo($))) {
      const { dicas, concluidas } = await registrarRelatos($, e.text, rs).catch(() => ({
        dicas: [] as string[],
        concluidas: [] as Delegada[],
      }))
      const extra = [...dicas]
      const cfg = await lerConfig($)
      const doRepo: { d: Delegada; pasta: string }[] = []
      if (cfg.ativo) {
        for (const d of concluidas) {
          if (!d.id) continue
          const pasta = await pastaDaSessao($, d.id)
          if (pasta && (await ehRepoRevisado($, pasta, cfg.padrao))) doRepo.push({ d, pasta })
        }
      }
      for (const { d, pasta } of doRepo) {
        depois($, () => {
          void revisarCodex($, { titulo: d.titulo, pasta, nova: true }, true).catch(() => undefined)
        })
      }
      if (doRepo.length) {
        extra.push(
          `[orquestrador] A revisão do Codex de ${doRepo.map(x => `"${x.d.titulo}"`).join(', ')} foi agendada (se houver alterações) e chega numa mensagem ${MARCA_REVISAO}. Confira o resultado da delegada como de costume, mas não dê a tarefa por pronta antes da revisão.`,
        )
      }
      return next(extra.length ? { ...e, context: [...(e.context ?? []), ...extra] } : e)
    }
    if (e.command || e.isMeta || !(await estaAtivo($))) return next(e)
    // "ok", "vai", "pode seguir" depois de um trabalho em andamento: continua o mesmo
    // pedido, então nem lembrete nem nova trava de edição. Se a última resposta fez
    // uma pergunta, o "ok" a responde e é tratado como pedido novo.
    if (ehFollowUp(e.text) && !(await read($, perguntou))) return next(e)
    await update($, classificou, () => false)
    await update($, pedidoCurto, () => e.text.trim().length <= 160 && !e.text.includes('\n'))
    return next({ ...e, context: [...(e.context ?? []), LEMBRETE] })
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && e.reason === 'answer') {
      const fim = (r.text ?? '').slice(-400)
      await update($, perguntou, () => fim.includes('?')).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  // Trava de edição: vale para Edit/Write e para escrita por Bash/PowerShell. Falha
  // fechada: erro ao ler o estado ou ao classificar o comando bloqueia, nunca libera.
  on('tool.call', async ($, e, next) => {
    const ehEdicao = EDICAO.has(e.tool)
    if (!ehEdicao && !SHELL.has(e.tool)) return next(e)
    let liberado: boolean
    try {
      const escreve = ehEdicao || shellEscreve((e as Record<string, unknown>).command)
      liberado = !escreve || !(await estaAtivo($)) || (await read($, classificou)) || (await read($, pedidoCurto))
    } catch {
      return { deny: `${TRAVA_EDICAO} (Não consegui conferir o estado da trava; por segurança a escrita foi bloqueada.)` }
    }
    if (liberado) return next(e)
    await update($, classificou, () => true).catch(() => undefined)
    return { deny: TRAVA_EDICAO }
  })

  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (await read($, executor)) {
      return {
        sections: [
          ...r.sections,
          { id: 'orquestrador:executor', text: REGRAS_EXECUTOR, scope: 'session' as const },
        ],
      }
    }
    if (await estaAtivo($, e.model)) {
      return {
        sections: [
          ...r.sections,
          { id: 'orquestrador:regras', text: REGRAS, scope: 'session' as const },
        ],
      }
    }
    return r
  })

  on('command.run', { command: 'orquestrar' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    let avisoTeto = ''
    if (/^teto\b/.test(arg)) {
      const [, quem, valor] = arg.split(/\s+/)
      if (quem === 'reset') {
        TETO = { ...TETO_PADRAO }
        await $.store.set('tetos', TETO).catch(() => undefined)
        avisoTeto = `Tetos de esforço restaurados: ${textoTetos()}.\n`
      } else if (quem && NIVEL_DO_NOME[quem] && eEsforco(valor)) {
        const n = NIVEL_DO_NOME[quem]
        if (ESFORCOS.indexOf(valor) < ESFORCOS.indexOf(PISO[n])) {
          avisoTeto = `Teto recusado: o piso do ${MODELOS[n].nome.split(' ')[0]} é ${PISO[n]}.\n`
        } else {
          TETO = { ...TETO, [n]: valor }
          await $.store.set('tetos', TETO).catch(() => undefined)
          avisoTeto = `Teto do ${MODELOS[n].nome.split(' ')[0]} agora é ${valor}.\n`
        }
      } else {
        avisoTeto = 'Uso: /orquestrar teto <haiku|sonnet|opus> <low|medium|high|xhigh|max> ou /orquestrar teto reset\n'
      }
    }
    if (/^codex\b/.test(arg)) {
      const resto = e.args.trim().replace(/^codex\s*/i, '')
      const [sub, ...valor] = resto.split(/\s+/)
      const cfg = await lerConfig($)
      if (sub === 'liga' || sub === 'desliga') {
        await gravarConfig($, { ...cfg, ativo: sub === 'liga' })
        avisoTeto = `Revisão automática do Codex: ${sub === 'liga' ? 'ligada' : 'desligada'}.\n`
      } else if (sub === 'padrao' && valor.length) {
        const p = valor.join(' ')
        try {
          new RegExp(p, 'i')
          await gravarConfig($, { ...cfg, padrao: p })
          avisoTeto = `Repositórios revisados agora casam com /${p}/i (remote ou nome da pasta).\n`
        } catch {
          avisoTeto = `Padrão inválido: ${p}\n`
        }
      } else if (sub === 'padrao') {
        await gravarConfig($, { ...cfg, padrao: PADRAO_INICIAL })
        avisoTeto = 'Padrão apagado: nenhum repositório recebe revisão automática.\n'
      }
      const atual = await lerConfig($)
      const revs = (await read($, revisoes)).slice(-10).map(r => {
        const est = r.estado === 'pronta' ? '✓' : r.estado === 'rodando' ? '…' : r.estado === 'falhou' ? '⚠' : '·'
        const dur = r.fim !== undefined ? ` · ${duracao(r.fim - r.inicio)}` : ''
        return `- ${est} rodada ${r.rodada} · ${r.titulo} · ${r.pasta}${dur}${r.motivo ? ` · ${r.motivo}` : ''}`
      })
      return {
        text:
          avisoTeto +
          `Revisão do Codex: ${atual.ativo ? 'ligada' : 'desligada'} · ${atual.padrao ? `padrão /${atual.padrao}/i` : 'nenhum repositório escolhido (use /orquestrar codex padrao <regex>)'} · até ${MAX_RODADAS} rodadas por ciclo · somente leitura.\n` +
          (revs.length ? `Últimas revisões:\n${revs.join('\n')}` : 'Nenhuma revisão do Codex ainda.') +
          '\nUso: /orquestrar codex [liga | desliga | padrao <regex> | padrao]',
      }
    }
    if (arg === 'painel') {
      const aberto = await $.ui.open({ id: PAINEL, title: 'Delegadas' })
      avisoTeto = aberto.isPlaced ? 'Painel das delegadas aberto.\n' : 'Esta tela não mostra painéis; use /orquestrar status.\n'
    }
    // Desfazer o estado executor sem reiniciar: só por comando da pessoa, nunca de plugin.
    // O modo (auto/ligado/desligado) não muda, então a sessão volta ao estado anterior.
    if (arg === 'sair-executor' || arg === 'executor sair') {
      if (e.origin?.kind === 'plugin') {
        return { text: 'Só a pessoa pode tirar a sessão do estado executor (/orquestrar sair-executor).' }
      }
      const era = await read($, executor)
      await update($, executor, () => false)
      const m = await read($, modo)
      return {
        text: era
          ? `Estado executor desfeito. Modo orquestrador: ${(await estaAtivo($)) ? 'ATIVO' : 'inativo'} (configuração: ${m}).`
          : 'Esta sessão não estava no estado executor; nada mudou.',
      }
    }
    if (/^paralelas\b/.test(arg)) {
      const n = Number(arg.split(/\s+/)[1])
      if (Number.isInteger(n) && n >= 1 && n <= PARALELAS_MAX) {
        PARALELAS = n
        await $.store.set('paralelas', n).catch(() => undefined)
        avisoTeto = `Teto de delegadas em paralelo agora é ${n}.\n`
      } else {
        avisoTeto = `Uso: /orquestrar paralelas <1-${PARALELAS_MAX}> (atual: ${PARALELAS}; padrão ${PARALELAS_PADRAO}).\n`
      }
    }
    if (arg === 'liga' || arg === 'ligar' || arg === 'on') await update($, modo, () => 'ligado')
    else if (arg === 'desliga' || arg === 'desligar' || arg === 'off')
      await update($, modo, () => 'desligado')
    else if (arg === 'auto') await update($, modo, () => 'auto')
    if (await read($, executor)) {
      return {
        text: 'Esta sessão é um agente executor: ela não orquestra nem delega. Se isso foi engano, use /orquestrar sair-executor.',
      }
    }
    const ativo = await estaAtivo($)
    const m = await read($, modo)
    const lista = await read($, delegadas)
    const linhas = lista.map(d => {
      const est =
        d.estado === 'concluida' ? ' · ✓ concluída' : d.estado === 'bloqueada' ? ' · ⚠ bloqueada' : d.estado === 'andamento' ? ' · … em andamento' : ''
      const dur = d.inicio !== undefined && d.fim !== undefined ? ` · ${duracao(d.fim - d.inicio)}` : ''
      return `- ${d.titulo} → ${d.modelo}${d.esforco ? ` · ${d.esforco}` : ''} (${d.nivel})${est}${dur}${d.escalada ? ' · escalada' : ''}${d.nome ? ` [${d.nome}]` : ''}`
    })
    const porModelo = (['simples', 'media', 'complexa'] as const)
      .map(n => {
        const ds = lista.filter(d => d.nivel === n)
        if (!ds.length) return undefined
        const ok = ds.filter(d => d.estado === 'concluida')
        const bl = ds.filter(d => d.estado === 'bloqueada').length
        const andamento = ds.filter(d => d.estado === 'andamento').length
        const tempos = ok.flatMap(d => (d.inicio !== undefined && d.fim !== undefined ? [d.fim - d.inicio] : []))
        const medio = tempos.length ? `, média ${duracao(tempos.reduce((a, b) => a + b, 0) / tempos.length)}` : ''
        return `  ${MODELOS[n].nome}: ${ds.length} delegada(s) — ${ok.length} concluída(s), ${bl} bloqueada(s), ${andamento} em andamento${medio}`
      })
      .filter((x): x is string => x !== undefined)
    return {
      text:
        avisoTeto +
        `Tetos de esforço: ${textoTetos()}. Delegadas em paralelo: até ${PARALELAS}.
` +
        `Modo orquestrador: ${ativo ? 'ATIVO' : 'inativo'} (configuração: ${m}; "auto" liga em sessões Opus).\n` +
        (linhas.length
          ? `Tarefas delegadas nesta sessão:\n${linhas.join('\n')}\nPor modelo:\n${porModelo.join('\n')}`
          : 'Nenhuma tarefa delegada ainda.'),
    }
  })

  on('ui.render', { component: 'Pane', requestId: PAINEL }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const lista = await read($, delegadas)
    const agora = await $.clock.now()
    const sala = Math.max(1, (e.viewport?.rows ?? 24) - 4)
    return (
      <Box flexDirection="column">
        {lista.length === 0 && <Text dimColor>Nenhuma tarefa delegada ainda.</Text>}
        {lista.slice(-sala).map((d, i) => {
          const marca = d.estado === 'concluida' ? '✓' : d.estado === 'bloqueada' ? '⚠' : '…'
          const dur = d.inicio !== undefined ? ` · ${duracao((d.fim ?? agora) - d.inicio)}` : ''
          return (
            <Box key={`${d.id ?? d.titulo}-${i}`} flexDirection="column">
              <Text dimColor={d.estado === 'concluida'}>
                {marca} {d.modelo.split(' ')[0]} {d.esforco ?? ''} · {d.titulo}{dur}{d.escalada ? ' · escalada' : ''}
              </Text>
              {d.estado === 'andamento' && d.id && (
                <Button
                  key={`parar-${d.id}`}
                  onPress={() => {
                    void $.tool.call({ tool: STOP, session_id: d.id })
                  }}
                >
                  Parar {d.id}
                </Button>
              )}
              {d.estado === 'bloqueada' && d.detalhe && <Text dimColor>{d.detalhe}</Text>}
            </Box>
          )
        })}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // next(e) vai junto na árvore para não esconder o que outros mods desenham na faixa.
    if (await read($, executor)) {
      return (
        <Box flexDirection="column">
          <Text dimColor>🔧 Agente executor · reporta ao orquestrador</Text>
          {await next(e)}
        </Box>
      )
    }
    if (!(await estaAtivo($))) return next(e)
    const lista = await read($, delegadas)
    const cont = { simples: 0, media: 0, complexa: 0 }
    for (const d of lista) cont[d.nivel] += 1
    const resumo = lista.length
      ? ` · ${lista.length} delegada(s): Haiku ${cont.simples}, Sonnet ${cont.media}, Opus ${cont.complexa} · ✓ ${lista.filter(d => d.estado === 'concluida').length} ⚠ ${lista.filter(d => d.estado === 'bloqueada').length} …${lista.filter(d => d.estado === 'andamento').length}`
      : ' · nenhuma tarefa delegada ainda'
    return (
      <Box flexDirection="column">
        <Text dimColor>🧭 Orquestrador ativo{resumo}</Text>
        {await next(e)}
      </Box>
    )
  })
}
