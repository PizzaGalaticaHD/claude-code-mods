import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const busy = atom({ plugin: 'melhorar-prompt', key: 'busy' } as const, false)
const previous = atom({ plugin: 'melhorar-prompt', key: 'previous' } as const, null as string | null)

const SYSTEM = [
  'Você reescreve prompts que uma pessoa vai enviar a um assistente de programação (Claude Code).',
  'Torne o texto mais claro, objetivo e bem estruturado, mantendo exatamente a intenção, os fatos,',
  'nomes de arquivos, comandos, números, caminhos e restrições do original. Não invente requisitos,',
  'não responda ao pedido e não acrescente comentários sobre a reescrita.',
  'Mantenha o idioma do original (normalmente português do Brasil).',
  'Use estrutura (objetivo, contexto, passos, critérios de pronto) só quando ajudar; prompts curtos ficam curtos.',
  'Preserve blocos de código e trechos colados como estão.',
  'Responda SOMENTE com o prompt reescrito, sem aspas, sem prefácio.',
].join(' ')

async function improve($: EngineInterface) {
  if (await read($, busy)) return
  const { text } = await $.prompt.read()
  const original = text.trim()
  if (!original) {
    $.ui.toast('Escreva algo na caixa de mensagem antes de melhorar.')
    return
  }
  await update($, busy, () => true)
  try {
    const r = await $.model.complete({
      model: 'sonnet',
      system: SYSTEM,
      prompt: `<prompt_original>\n${original}\n</prompt_original>`,
      maxTokens: 4096,
      effort: 'low',
      timeoutMs: 90000,
    })
    if (!r.isAnswered) {
      $.ui.toast(`Não consegui melhorar o prompt (${r.reason}). O texto ficou como estava.`)
      return
    }
    const better = r.text.trim()
    if (!better) {
      $.ui.toast('A reescrita veio vazia. O texto ficou como estava.')
      return
    }
    const now = await $.prompt.read()
    if (now.text.trim() !== original) {
      $.ui.toast('O texto mudou enquanto eu reescrevia; não substituí nada.')
      return
    }
    const filled = await $.prompt.fill({ text: better, mode: 'replace' })
    if (filled.isFilled) {
      await update($, previous, () => text)
      $.ui.toast('Prompt melhorado. Revise antes de enviar (↺ desfaz).')
    } else {
      $.ui.toast('Não consegui escrever na caixa de mensagem agora.')
    }
  } finally {
    await update($, busy, () => false)
  }
}

async function undo($: EngineInterface) {
  const old = await read($, previous)
  if (old === null) return
  const filled = await $.prompt.fill({ text: old, mode: 'replace' })
  if (filled.isFilled) await update($, previous, () => null)
}


export const register: Register = on => {
  // Na faixa acima da caixa de mensagem: no rodapé do app desktop o rótulo era cortado.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const isBusy = await read($, busy)
    const canUndo = (await read($, previous)) !== null
    const abaixo = await next(e)
    return (
      <Box flexDirection="row" flexWrap="wrap" gap={1}>
        {abaixo}
        <Box flexDirection="row" flexWrap="wrap" flexGrow={1} justifyContent="flex-end" gap={1}>
          <Button
            key="melhorar"
            label={isBusy ? '✨ Melhorando…' : '✨ Melhorar prompt'}
            onPress={() => improve($)}
          />
          {canUndo && !isBusy ? (
            <Button key="desfazer" label="↺ Desfazer" onPress={() => undo($)} />
          ) : null}
        </Box>
      </Box>
    )
  })

  on('prompt.submit', ($, e, next) => {
    void update($, previous, () => null).catch(() => undefined)
    return next(e)
  })
}
