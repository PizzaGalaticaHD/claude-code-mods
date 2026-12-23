import { expect, test } from 'claude-code/testing'

const SITE = {
  plugin: 'melhorar-prompt',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

test('o botão reescreve o rascunho e o ↺ desfaz, em terminal e desktop', async ($, on) => {
  let draft = 'oi, arruma o bug do login q ta quebrando'
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>outro mod</Text>
  })
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    draft = e.text
    return { isFilled: true }
  })
  on('model.complete', () => ({
    value: { isAnswered: true, text: 'Corrija o bug que quebra o login.', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  }))
  on('ui.toast', () => ({ value: undefined }))

  for (const surface of ['terminal', 'desktop'] as const) {
    draft = 'oi, arruma o bug do login q ta quebrando'
    const ui = await $.ui.mount({ ...SITE, surface })
    expect(await ui.find({ type: 'Text', text: /outro mod/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: /✨ Melhorar prompt/ })).toBeDefined()
    expect(await ui.find({ key: 'desfazer' })).toBeUndefined()
    await ui.press({ key: 'melhorar' })
    expect(draft).toBe('Corrija o bug que quebra o login.')
    expect(await ui.find({ type: 'Button', text: /↺ Desfazer/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /outro mod/ })).toBeDefined()
    await ui.press({ key: 'desfazer' })
    expect(draft).toBe('oi, arruma o bug do login q ta quebrando')
    await ui.unmount()
  }
})

test('com pesquisa na faixa, não acrescenta botões', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>outro mod</Text>
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...SITE, props: { ...SITE.props, hasSurvey: true }, surface })
    expect(await ui.find({ type: 'Text', text: /outro mod/ })).toBeDefined()
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  }
})

test('o rodapé (SessionMode) não é mais alterado', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'melhorar-prompt',
      component: 'SessionMode',
      props: { modes: [] },
      surface,
    })
    expect(await ui.find({ type: 'Text', text: /engine/ })).toBeDefined()
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  }
})
