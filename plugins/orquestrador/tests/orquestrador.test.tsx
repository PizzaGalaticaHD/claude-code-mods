// @ts-nocheck -- os stubs do motor aqui são parciais de propósito
import { expect, test } from 'claude-code/testing'

const START = 'mcp__ccd_session__start_session'

// $.store sintético (o mesmo para "as duas sessões" do teste: orquestrador e delegada).
function engine(on: any, modelo: string, enviados: Record<string, unknown>[], guardado: Record<string, unknown> = {}) {
  on('store.get', (_: unknown, e: { key: string }) => ({ value: guardado[e.key] ?? null }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    guardado[e.key] = e.value
    return { value: { isSet: true } }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'orquestrar' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__orquestrador__recomendar_modelo' } }))
  on('session.model', () => ({ value: modelo }))
  let t = 1000
  on('clock.now', () => ({ value: (t += 5000) }))
  on('model.complete', () => ({
    value: {
      isAnswered: true,
      text: '{"nivel":"simples","motivo":"tarefa mecânica"}',
      usage: {},
    },
  }))
  on('tool.call', { tool: START }, (_: unknown, e: Record<string, unknown>) => {
    enviados.push(e)
    return { result: 'started local_abc' }
  })
  return guardado
}

test('sessão Opus: recomenda modelo e delega com protocolo de retorno', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const rec = await $.tool.call({
    tool: 'mcp__orquestrador__recomendar_modelo',
    tarefa: 'Listar os arquivos de teste do módulo X',
  })
  expect(String(rec.result)).toContain('claude-haiku-5-5')

  await $.tool.call({
    tool: START,
    initiation: 'user_asked',
    title: 'Renomear variável',
    name: 'renomear',
    prompt: 'Renomear a variável foo para bar em `a.py` e rodar os testes.',
    background: 'x'.repeat(90),
  })
  expect(enviados.length).toBe(1)
  expect(enviados[0]?.model).toBe('claude-haiku-5-5')
  expect(enviados[0]?.title).toBe('[Haiku] Renomear variável')
  expect(String(enviados[0]?.prompt)).toContain('[AGENTE-EXECUTOR]')
  expect(String(enviados[0]?.prompt)).toContain('TAREFA CONCLUÍDA: Renomear variável')

  const cmd = await $.command.run({ command: 'orquestrar', args: 'status' })
  expect(String((cmd as { text?: string }).text)).toContain('ATIVO')
})

test('tarefa complexa sem model recebe o id do Opus', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: START,
    initiation: 'user_asked',
    title: 'Migração do banco',
    prompt: 'Planejar a migração do schema do banco de dados com segurança e RLS.',
    background: 'x'.repeat(90),
  })
  expect(enviados[0]?.model).toBe('claude-opus-5-6')
  expect(String(enviados[0]?.prompt)).toContain('Opus 5.6')
  expect(enviados[0]?.title).toBe('[Opus] Migração do banco')
})

const COMPLEXA = 'Planejar a migração do schema do banco de dados com segurança e RLS.'

test('mãe em claude-opus-4-8: a filha complexa recebe claude-opus-5-6', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-4-8', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Migração do banco', prompt: COMPLEXA })
  expect(enviados[0]?.model).toBe('claude-opus-5-6')
})

test('model explícito é respeitado, também em tarefa complexa', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: START, initiation: 'user_asked', title: 'Migração do banco', prompt: COMPLEXA, model: 'claude-sonnet-5-6',
  })
  expect(enviados[0]?.model).toBe('claude-sonnet-5-6')
  expect(enviados[0]?.title).toBe('[Sonnet] Migração do banco')
})

test('fork e nuvem: o mod não acrescenta model', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'a', context: 'fork', prompt: COMPLEXA })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'b', context: 'fork', prompt: 'Renomear foo em a.py' })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'c', target: 'cloud', prompt: COMPLEXA })
  expect(enviados.length).toBe(3)
  expect(enviados.map(e => 'model' in e)).toEqual([false, false, false])
})

test('sessão Sonnet em modo auto não altera a delegação', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-sonnet-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 't', prompt: 'p' })
  expect(String(enviados[0]?.prompt)).toBe('p')
})

test('sessão executora não pode delegar', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  on('prompt.submit', (_: unknown, e: unknown) => e)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // O orquestrador delega; a delegada recebe o prompt com o token de uso único.
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'X', prompt: 'Renomear foo em a.py' })
  await $.prompt.submit({ text: String(enviados[0]?.prompt) })
  const r = await $.tool.call({ tool: START, initiation: 'user_asked', title: 't', prompt: 'p' })
  expect(String(r.deny)).toContain('não delega')
  expect(enviados.length).toBe(1)
})

test('lembrete no pedido e trava única de edição antes de classificar', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  let ctx: readonly string[] = []
  on('prompt.submit', (_: unknown, e: { context?: readonly string[] }) => {
    ctx = e.context ?? []
    return e
  })
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Implemente as melhorias do lote 1: ' + 'detalhe '.repeat(30) })
  expect(ctx.join(' ')).toContain('recomendar_modelo')
  const a = await $.tool.call({ tool: 'Edit', file_path: 'a.py', old_string: 'a', new_string: 'b' })
  expect(String(a.deny)).toContain('Modo orquestrador')
  const b = await $.tool.call({ tool: 'Edit', file_path: 'a.py', old_string: 'a', new_string: 'b' })
  expect(b.deny).toBe(undefined)
})

test('sessão Sonnet: sem lembrete e sem trava', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-sonnet-5-6', enviados)
  let ctx: readonly string[] = []
  on('prompt.submit', (_: unknown, e: { context?: readonly string[] }) => {
    ctx = e.context ?? []
    return e
  })
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'oi' })
  expect(ctx.length).toBe(0)
  const a = await $.tool.call({ tool: 'Edit', file_path: 'a.py', old_string: 'a', new_string: 'b' })
  expect(a.deny).toBe(undefined)
})

test('recomendar_modelo devolve o par modelo + esforço e respeita esforço pedido', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const rec = await $.tool.call({
    tool: 'mcp__orquestrador__recomendar_modelo',
    tarefa: 'Listar os arquivos de teste do módulo X',
  })
  expect(String(rec.result)).toContain('"effort": "low"')
  const pedido = await $.tool.call({
    tool: 'mcp__orquestrador__recomendar_modelo',
    tarefa: 'Listar os arquivos, esforço máximo',
  })
  // simples vai no máximo a medium: o pedido é limitado à faixa do Haiku
  expect(String(pedido.result)).toContain('"effort": "medium"')
})

test('delegação sem effort recebe o da classificação; effort dado é mantido', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'a', prompt: 'Renomear foo em a.py' })
  expect(enviados[0]?.effort).toBe('low')
  await $.tool.call({
    tool: START, initiation: 'user_asked', title: 'b', prompt: 'Migração do schema', effort: 'xhigh',
  })
  // Opus (sem model) é limitado a medium, mesmo com xhigh pedido
  expect(enviados[1]?.effort).toBe('medium')
  const cmd = await $.command.run({ command: 'orquestrar', args: 'status' })
  expect(String((cmd as { text?: string }).text)).toContain('· low')
})

test('follow-up curto não traz lembrete nem trava; após pergunta, traz', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  let ctx: readonly string[] = []
  on('prompt.submit', (_: unknown, e: { context?: readonly string[] }) => {
    ctx = e.context ?? []
    return e
  })
  on('turn.complete', () => ({ text: 'Quer que eu siga com o lote 2?' }))
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Implemente o lote 1' })
  await $.tool.call({ tool: 'Edit', file_path: 'a', old_string: 'a', new_string: 'b' })
  await $.prompt.submit({ text: 'ok' })
  expect(ctx.length).toBe(0)
  const a = await $.tool.call({ tool: 'Edit', file_path: 'a', old_string: 'a', new_string: 'b' })
  expect(a.deny).toBe(undefined)
  await $.turn.complete({ answer: 'x', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  await $.prompt.submit({ text: 'sim' })
  expect(ctx.join(' ')).toContain('recomendar_modelo')
})

test('esforço acima de medium: sobe a sessão filha com set_session_effort', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  const ajustes: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  on('tool.call', { tool: 'mcp__ccd_session_mgmt__set_session_effort' }, (_: unknown, e: Record<string, unknown>) => {
    ajustes.push(e)
    return { result: 'ok' }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({
    tool: START,
    initiation: 'user_asked',
    title: 'Corrigir bug do parser',
    model: 'claude-sonnet-5-6',
    effort: 'high',
    prompt: 'Corrigir o bug do parser em `p.ts` e escrever o teste.',
    background: 'x'.repeat(90),
  })
  expect(ajustes.length).toBe(1)
  expect(ajustes[0]?.session_id).toBe('local_abc')
  expect(ajustes[0]?.effort).toBe('high')
  expect(String((r as { context?: string[] }).context?.join(' '))).toContain('ajustado para "high"')
})

test('esforço low/medium: não chama set_session_effort', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  const ajustes: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  on('tool.call', { tool: 'mcp__ccd_session_mgmt__set_session_effort' }, (_: unknown, e: Record<string, unknown>) => {
    ajustes.push(e)
    return { result: 'ok' }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: START,
    initiation: 'user_asked',
    title: 'Listar arquivos',
    model: 'claude-haiku-5-5',
    effort: 'low',
    prompt: 'Listar os arquivos de `src`.',
    background: 'x'.repeat(90),
  })
  expect(ajustes.length).toBe(0)
})

test('relatório concluído/bloqueado atualiza o estado e o status mostra totais', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  let ctx: readonly string[] = []
  on('prompt.submit', (_: unknown, e: { context?: readonly string[] }) => {
    ctx = e.context ?? []
    return e
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Renomear foo', prompt: 'Renomear foo para bar em a.py' })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Listar testes', prompt: 'Listar os testes de b.py' })
  await $.prompt.submit({ text: 'TAREFA CONCLUÍDA: Renomear foo\narquivos: a.py' })
  expect(ctx.length).toBe(0)
  await $.prompt.submit({ text: 'TAREFA BLOQUEADA: Listar testes precisa de decisão sobre b.py' })
  const dica = ctx.join(' ')
  expect(dica).toContain('escalone UMA vez')
  expect(dica).toContain('claude-sonnet-5-6')
  expect(dica).toContain('Listar os testes de b.py')
  const cmd = await $.command.run({ command: 'orquestrar', args: 'status' })
  const t = String((cmd as { text?: string }).text)
  expect(t).toContain('✓ concluída')
  expect(t).toContain('⚠ bloqueada')
  expect(t).toContain('Por modelo')
})

test('bloqueio de delegada já escalada ou no Opus não sugere nova escalada', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  let ctx: readonly string[] = []
  on('prompt.submit', (_: unknown, e: { context?: readonly string[] }) => {
    ctx = e.context ?? []
    return e
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: START, initiation: 'user_asked', title: 'Listar testes (escalada)', prompt: 'Listar os testes de b.py',
  })
  await $.prompt.submit({ text: 'TAREFA BLOQUEADA: ainda não deu' })
  expect(ctx.join(' ')).toContain('não escale de novo')
})

test('/orquestrar teto muda o teto, persiste no store e vale na delegação', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  const guardado = engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const padrao = await $.command.run({ command: 'orquestrar', args: 'status' })
  expect(String((padrao as { text?: string }).text)).toContain('Opus medium')
  const r = await $.command.run({ command: 'orquestrar', args: 'teto opus high' })
  expect(String((r as { text?: string }).text)).toContain('Teto do Opus agora é high')
  expect((guardado.tetos as { complexa?: string })?.complexa).toBe('high')
  await $.tool.call({
    tool: START, initiation: 'user_asked', title: 'b', prompt: 'Migração do schema', effort: 'xhigh',
  })
  expect(enviados[0]?.effort).toBe('high')
  const baixo = await $.command.run({ command: 'orquestrar', args: 'teto haiku nada' })
  expect(String((baixo as { text?: string }).text)).toContain('Uso:')
  const reset = await $.command.run({ command: 'orquestrar', args: 'teto reset' })
  expect(String((reset as { text?: string }).text)).toContain('Opus medium')
})

test('pedido curto não leva trava de edição', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  on('prompt.submit', (_: unknown, e: unknown) => e)
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Corrige o typo em a.py' })
  const a = await $.tool.call({ tool: 'Edit', file_path: 'a.py', old_string: 'a', new_string: 'b' })
  expect(a.deny).toBe(undefined)
})

test('conflito de arquivos entre delegadas em andamento gera aviso', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Um', prompt: 'Renomear foo em src/a.py' })
  const r = await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Dois', prompt: 'Ajustar SRC/A.py e rodar testes' })
  expect(String((r as { context?: string[] }).context?.join(' '))).toContain('use_worktree')
  const livre = await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Tres', prompt: 'Listar testes de z.py' })
  expect((livre as { context?: string[] }).context).toBe(undefined)
})

test('cache de classificação: dez pedidos distintos fazem dez chamadas; dez equivalentes fazem uma', async ($, on) => {
  let chamadas = 0
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'orquestrar' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__orquestrador__recomendar_modelo' } }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('model.complete', () => {
    chamadas += 1
    return { value: { isAnswered: true, text: '{"nivel":"simples","motivo":"x"}', usage: {} } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const classificar = (tarefa: string) =>
    $.tool.call({ tool: 'mcp__orquestrador__recomendar_modelo', tarefa })
  for (let i = 1; i <= 10; i++) {
    const resultado = await classificar(`Listar os arquivos de teste do módulo ${i}`)
    expect(String(resultado.result)).not.toContain('em cache')
  }
  expect(chamadas).toBe(10)

  const tarefa = 'Listar os arquivos de teste do módulo compartilhado'
  const inicial = await classificar(tarefa)
  const recomendacao = JSON.parse(String(inicial.result))
  expect(recomendacao.motivo).not.toContain('em cache')
  for (let i = 1; i < 10; i++) {
    const repeticao = await classificar(`  ${tarefa.toUpperCase()}  `)
    expect(JSON.parse(String(repeticao.result))).toEqual({
      ...recomendacao,
      motivo: `${recomendacao.motivo} (em cache)`,
    })
  }
  expect(chamadas - 10).toBe(1)
})

test('painel das delegadas lista estado e botão parar', async ($, on) => {
  const enviados: Record<string, unknown>[] = []
  engine(on, 'claude-opus-5-6', enviados)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: START, initiation: 'user_asked', title: 'Renomear foo', prompt: 'Renomear foo em a.py' })
  const ui = await $.ui.mount({
    plugin: 'orquestrador',
    component: 'Pane',
    requestId: 'delegadas',
    surface: 'desktop',
    props: { title: 'Delegadas', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect((await ui.find({ type: 'Text', text: /Renomear foo/ }))?.text).toContain('Haiku')
  expect(await ui.find({ type: 'Button' })).toBeDefined()
  await ui.unmount()
})

const FAIXA = {
  plugin: 'orquestrador',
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
}

function outroMod(on: any) {
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>outro mod</Text>
  })
}

test('faixa com o modo ativo mostra o texto e o conteúdo de next', async ($, on) => {
  engine(on, 'claude-opus-5-6', [])
  outroMod(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...FAIXA, surface })
    expect(await ui.find({ type: 'Text', text: /Orquestrador ativo/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /outro mod/ })).toBeDefined()
    await ui.unmount()
  }
})

test('faixa na sessão executora mostra o texto e o conteúdo de next', async ($, on) => {
  const token = 'a1b2c3d4-0000-4000-8000-000000000000'
  engine(on, 'claude-sonnet-5-6', [], { executores: { [token]: 1000 } })
  outroMod(on)
  on('prompt.submit', (_: unknown, e: unknown) => e)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: `faça X\n---\n[AGENTE-EXECUTOR] (token ${token}) Você é um agente executor (Sonnet 5.6)` })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...FAIXA, surface })
    expect(await ui.find({ type: 'Text', text: /Agente executor/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /outro mod/ })).toBeDefined()
    await ui.unmount()
  }
})
