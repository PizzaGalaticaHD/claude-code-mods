// @ts-nocheck -- os stubs do motor aqui são parciais de propósito
import { expect, test } from 'claude-code/testing'

const START = 'mcp__ccd_session__start_session'
const REVISAR = 'mcp__orquestrador__revisar_codex'
const GET = 'mcp__ccd_session_mgmt__get_session'

type Mundo = {
  remote: string
  status: string
  diff: string
  novos: string
  grep: string
  submetidos: string[]
  spawns: string[][]
  timers: (() => void)[]
  saida?: string
  esperaJa?: boolean
}

function engine(on: any, w: Mundo) {
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'orquestrar' } }))
  on('tool.register', (_: unknown, e: { name: string }) => ({ value: { tool: `mcp__orquestrador__${e.name}` } }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  let t = 1000
  on('clock.now', () => ({ value: (t += 5000) }))
  // O fn roda quando o evento resolve: 0 ms resolve já; o limite de 20 min nunca.
  on('clock.after', (_: unknown, e: { ms?: number }) =>
    (e.ms ?? 0) > 0 && !(w.esperaJa && e.ms === 4000) ? new Promise(() => undefined) : { value: undefined },
  )
  const store = new Map<string, unknown>([['codex', { ativo: true, padrao: 'meu[-_ ]?projeto' }]])
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) ?? null }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', { tool: START }, () => ({ result: 'Started session (session_id: local_proj1)' }))
  on('tool.call', { tool: GET }, () => ({
    result: JSON.stringify({ sessionId: 'local_proj1', cwd: 'C:\\dev\\meu-projeto' }),
  }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    const a = e.argv.join(' ')
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } })
    if (a.includes('homedir')) return ok('C:\\Users\\teste')
    if (a.includes('rev-parse --show-toplevel')) return ok('C:/dev/repo\n')
    if (a.includes('remote -v')) return ok(w.remote)
    if (a.includes('status --porcelain')) return ok(w.status)
    if (a.includes('diff HEAD')) return ok(w.diff)
    if (a.includes('ls-files --others')) return ok(w.novos)
    if (a.includes(' grep ')) return { value: { exitCode: w.grep ? 0 : 1, stdout: w.grep, stderr: '' } }
    return { value: { exitCode: 1, stdout: '', stderr: '' } }
  })
  on('fs.list', () => ({ value: [{ name: '1.0.6', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }))
  on('fs.exists', () => ({ value: true }))
  on('process.spawn', async function* (_: unknown, e: { argv: string[] }) {
    w.spawns.push([...e.argv])
    yield { stream: 'stdout', text: w.saida ?? 'Achado: calc.js:7 lê além do fim do array.' }
    return { value: { code: 0, signal: null } }
  })
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    w.submetidos.push(e.text)
    return e
  })
}

function mundo(over: Partial<Mundo> = {}): Mundo {
  return {
    remote: 'origin\thttps://github.com/exemplo/meu-projeto.git (fetch)\n',
    status: ' M calc.js\n',
    diff: 'diff --git a/calc.js b/calc.js\n+++ b/calc.js\n+function media(l) { return 0 }\n',
    novos: '',
    grep: '',
    submetidos: [],
    spawns: [],
    timers: [],
    ...over,
  }
}

async function delegarEConcluir($: any) {
  await $.tool.call({
    tool: START,
    initiation: 'user_asked',
    title: 'Função media',
    prompt: 'Implementar media em `calc.js` com testes.',
    background: 'x'.repeat(90),
    model: 'claude-sonnet-5-5',
  })
  await $.prompt.submit({ text: 'O agente reportou: TAREFA CONCLUÍDA: Função media\narquivos: calc.js' })
}

// O trabalho agendado roda fora do dispatch: dá um tempo para ele terminar.
async function rodarTimers(_w: Mundo) {
  await new Promise(r => setTimeout(r, 400))
}

test('delegada concluída num repositório escolhido dispara revisão do Codex só leitura e acorda o orquestrador', async ($, on) => {
  const w = mundo()
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await delegarEConcluir($)
  await rodarTimers(w)
  expect(w.spawns.length).toBe(1)
  const argv = w.spawns[0]!.join(' ')
  expect(argv).toContain('codex-companion.mjs review')
  expect(argv).not.toContain('--write')
  expect(argv).not.toContain(' task')
  const final = w.submetidos.find(s => s.startsWith('[REVISÃO-CODEX]') && s.includes('rodada 1'))
  expect(final).toBeTruthy()
  expect(String(final)).toContain('calc.js:7')
  expect(String(final)).toContain('confirmado, refutado ou incerto')
})

test('revisão roda como Bash em segundo plano (painel de tarefas) e a notificação crua é descartada', async ($, on) => {
  // O laço de espera pede 4 s: aqui resolve já.
  const w = mundo({ esperaJa: true })
  engine(on, w)
  const bash: { command: string; description: string; run_in_background: boolean }[] = []
  on('tool.call', { tool: 'Bash' }, (_: unknown, e: any) => {
    bash.push(e)
    return { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bgcodex42' } }
  })
  on('fs.read', (_: unknown, e: { path: string }) => ({
    value: e.path.endsWith('fim.txt') ? '0\n' : e.path.endsWith('saida.txt') ? 'Achado: calc.js:9 divide por zero.' : '',
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await delegarEConcluir($)
  await rodarTimers(w)
  expect(bash.length).toBe(1)
  expect(bash[0]!.run_in_background).toBe(true)
  expect(bash[0]!.description).toContain('Função media')
  expect(bash[0]!.command).toContain('codex-companion.mjs')
  expect(bash[0]!.command).toContain("'review'")
  expect(bash[0]!.command).not.toContain('--write')
  expect(w.spawns.length).toBe(0)
  const final = String(w.submetidos.find(s => s.startsWith('[REVISÃO-CODEX]') && s.includes('rodada 1')))
  expect(final).toContain('calc.js:9')
  const antes = w.submetidos.length
  const r = await $.prompt.submit({
    text: '<task-notification><task-id>bgcodex42</task-id><status>completed</status></task-notification>',
    origin: { kind: 'task-notification' },
  })
  expect(r.drop).toBeTruthy()
  expect(w.submetidos.length).toBe(antes)
})

test('saída do Codex sai sem ANSI e sem log do codex_app_server, mantendo o achado', async ($, on) => {
  const e = '\x1b'
  const w = mundo({
    saida:
      `${e}[2mReview${e}[0m ${e}[31mAchado: calc.js:7 lê além do fim do array.${e}[0m\n\n` +
      'stderr:\n\n```text\n' +
      '2026-12-07T16:02:04Z ERROR codex_app_server: `[features].multi_agent` is deprecated...\n' +
      '2026-12-07T16:02:04Z ERROR codex_app_server: Codex is ignoring 1 unrecognized configuration setting...\n' +
      '  user (C:\\x\\.codex\\config.toml): `computer_use...` is ignored.\n' +
      '```\n',
  })
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await delegarEConcluir($)
  await rodarTimers(w)
  const final = String(w.submetidos.find(s => s.startsWith('[REVISÃO-CODEX]')))
  expect(final).toContain('calc.js:7')
  expect(final).not.toContain('\x1b[')
  expect(final).not.toContain('codex_app_server')
  expect(final).not.toContain('stderr:')
})

test('fora dos repositórios escolhidos não roda revisão', async ($, on) => {
  const w = mundo({ remote: 'origin\thttps://github.com/exemplo/outro.git (fetch)\n' })
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await delegarEConcluir($)
  await rodarTimers(w)
  expect(w.spawns.length).toBe(0)
  expect(w.submetidos.some(s => s.startsWith('[REVISÃO-CODEX]'))).toBe(false)
})

test('segredo no diff bloqueia o envio ao Codex', async ($, on) => {
  const w = mundo({ diff: '+++ b/config.js\n+const k = "sk-abcdefghijklmnopqrstuvwxyz123456"\n' })
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await delegarEConcluir($)
  await rodarTimers(w)
  expect(w.spawns.length).toBe(0)
  expect(w.submetidos.some(s => s.includes('NÃO enviada'))).toBe(true)
})

test('arquivo .env no diff bloqueia o envio', async ($, on) => {
  const w = mundo({ diff: '+++ b/.env\n+X=1\n' })
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: REVISAR, pasta: 'C:\\dev\\meu-projeto', nova: true })
  expect(String(r.result)).toContain('arquivo sensível')
  expect(w.spawns.length).toBe(0)
})

test('ferramenta: no máximo 2 rodadas por ciclo', async ($, on) => {
  const w = mundo()
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pasta = 'C:\\dev\\meu-projeto'
  const r1 = await $.tool.call({ tool: REVISAR, pasta, nova: true, titulo: 'x' })
  expect(String(r1.result)).toContain('iniciada')
  await rodarTimers(w)
  const r2 = await $.tool.call({ tool: REVISAR, pasta, nova: false, titulo: 'x' })
  expect(String(r2.result)).toContain('iniciada')
  await rodarTimers(w)
  const r3 = await $.tool.call({ tool: REVISAR, pasta, nova: false, titulo: 'x' })
  expect(String(r3.result)).toContain('limite de 2 rodadas')
  expect(w.spawns.length).toBe(2)
})

test('/orquestrar codex desliga impede a revisão', async ($, on) => {
  const w = mundo()
  engine(on, w)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const c = await $.command.run({ command: 'orquestrar', args: 'codex desliga' })
  expect(String(c.text)).toContain('desligada')
  const r = await $.tool.call({ tool: REVISAR, pasta: 'C:\\dev\\meu-projeto', nova: true })
  expect(String(r.result)).toContain('desligada')
  expect(w.spawns.length).toBe(0)
})
