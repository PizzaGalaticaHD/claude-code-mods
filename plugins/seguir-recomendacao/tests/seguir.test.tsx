import { expect, test } from 'claude-code/testing'

const SITE = { plugin: 'seguir-recomendacao', component: 'AbovePrompt', props: { hasSurvey: false } } as const

test('Seguir Recomendação escreve na caixa o próximo passo da última resposta, sem enviar', async ($, on) => {
  let draft = ''
  const enviados: string[] = []
  const pedidos: string[] = []
  let resposta = 'Sim, pode fazer o commit.'
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('turn.complete', () => ({ text: 'Pronto, testes passaram. Quer que eu faça o commit?' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    draft = e.text
    return { isFilled: true }
  })
  on('prompt.submit', (_, e) => {
    enviados.push(e.text)
    return e
  })
  on('model.complete', (_, e) => {
    pedidos.push(e.prompt)
    return { value: { isAnswered: true, text: resposta, usage: {} } }
  })
  const avisos: string[] = []
  on('ui.toast', (_, e) => {
    avisos.push(String(e.text))
    return { value: undefined }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    draft = ''
    resposta = 'Sim, pode fazer o commit.'
    const ui = await $.ui.mount({ ...SITE, surface })
    expect(await ui.find({ key: 'seguir' })).toBeTruthy()
    await $.turn.complete({
      reason: 'answer',
      answer: 'Pronto, testes passaram. Quer que eu faça o commit?',
      durationMs: 1,
      isAborted: false,
      turnId: 't1',
    } as never)
    await ui.press({ key: 'seguir' })
    expect(draft).toBe('Sim, pode fazer o commit.')
    expect(pedidos.at(-1)).toContain('Quer que eu faça o commit?')
    expect(enviados.length).toBe(0)
    // Caixa com texto: não sobrescreve nem chama o modelo.
    const n = pedidos.length
    draft = 'meu texto'
    await ui.press({ key: 'seguir' })
    expect(draft).toBe('meu texto')
    expect(pedidos.length).toBe(n)
    // Sem próximo passo: só avisa.
    draft = ''
    resposta = 'NENHUMA'
    await ui.press({ key: 'seguir' })
    expect(draft).toBe('')
    expect(avisos.at(-1)).toContain('não propõe')
    await ui.unmount()
  }
})
