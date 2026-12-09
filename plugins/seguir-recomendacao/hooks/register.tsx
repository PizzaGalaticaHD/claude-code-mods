import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const sugestao = atom({ plugin: 'seguir-recomendacao', key: 'sugestao' } as const, null as string | null)
const ultimaResposta = atom({ plugin: 'seguir-recomendacao', key: 'ultimaResposta' } as const, null as string | null)
const seguindo = atom({ plugin: 'seguir-recomendacao', key: 'seguindo' } as const, false)

const SYSTEM_SEGUIR = [
  'Você lê a última resposta de um assistente de programação (Claude Code) e escreve a próxima mensagem',
  'que o usuário enviaria para SEGUIR a recomendação ou o próximo passo que a resposta propõe.',
  'Se a resposta termina com uma pergunta de sim/não sobre uma ação, a mensagem aceita e nomeia a ação',
  '(ex.: "Sim, pode fazer o commit."). Se ela pede um teste ou verificação do usuário, escreva o que ele',
  'diria depois de fazer (ex.: "Reiniciei, pode conferir."). Seja curto: uma ou duas frases, em português',
  'do Brasil, na voz do usuário, sem aspas e sem prefácio. Não invente passos que a resposta não propõe.',
  'Se a resposta não propõe nenhum próximo passo, responda exatamente: NENHUMA',
].join(' ')

/** Escreve na caixa a mensagem que segue o próximo passo recomendado, sem enviar. */
async function seguirRecomendacao($: EngineInterface) {
  if (await read($, seguindo)) return
  const { text } = await $.prompt.read()
  if (text.trim()) {
    $.ui.toast('A caixa já tem texto; apague-o para seguir a recomendação.')
    return
  }
  // Sugestão do próprio motor (terminal), quando houver: usa direto.
  const pronta = await read($, sugestao)
  if (pronta) {
    const f = await $.prompt.fill({ text: pronta, mode: 'replace' })
    if (f.isFilled) await update($, sugestao, () => null)
    return
  }
  const resposta = await read($, ultimaResposta)
  if (!resposta) {
    $.ui.toast('Ainda não há resposta com recomendação nesta sessão.')
    return
  }
  await update($, seguindo, () => true)
  try {
    const r = await $.model.complete({
      model: 'haiku',
      system: SYSTEM_SEGUIR,
      prompt: `<ultima_resposta>\n${resposta.slice(-6000)}\n</ultima_resposta>`,
      maxTokens: 300,
      effort: 'low',
      timeoutMs: 60000,
    })
    if (!r.isAnswered) {
      $.ui.toast(`Não consegui ler a recomendação (${r.reason}).`)
      return
    }
    const msg = r.text.trim().replace(/^["“]|["”]$/g, '')
    if (!msg || /^NENHUMA\b/i.test(msg)) {
      $.ui.toast('A última resposta não propõe um próximo passo.')
      return
    }
    if ((await $.prompt.read()).text.trim()) {
      $.ui.toast('Você escreveu na caixa enquanto eu preparava; não substituí nada.')
      return
    }
    const f = await $.prompt.fill({ text: msg, mode: 'replace' })
    if (!f.isFilled) $.ui.toast('Não consegui escrever na caixa de mensagem agora.')
  } finally {
    await update($, seguindo, () => false)
  }
}

export const register: Register = on => {
  // Faixa acima da caixa de mensagem: no app desktop, os botões de mods embaixo da
  // caixa viram um menu só; aqui o botão fica numa caixa própria.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const isSeguindo = await read($, seguindo)
    return (
      <Box>
        <Button
          key="seguir"
          label={isSeguindo ? '➜ Preparando…' : '➜ Seguir Recomendação'}
          onPress={() => seguirRecomendacao($)}
        />
      </Box>
    )
  })

  // Sugestão do motor (terminal); no app desktop ela é do app e não passa por aqui.
  on('prompt.suggest', async ($, e, next) => {
    const r = await next(e)
    const t = e.text.trim()
    if (r.isShown && t) await update($, sugestao, () => t)
    return r
  })

  // Guarda a última resposta do agente principal: é dela que sai a recomendação.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const texto = (e.answer || r.text || '').trim()
    if (!e.agentId && e.reason === 'answer' && texto) {
      await update($, ultimaResposta, () => texto)
      await update($, sugestao, () => null)
    }
    return r
  })

  on('prompt.submit', ($, e, next) => {
    void update($, sugestao, () => null).catch(() => undefined)
    return next(e)
  })
}
