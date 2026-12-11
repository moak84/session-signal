import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { ago, middleRow, modelName, parseUsage, spaced, statusLine, sweepRow, viewFor } from '../hooks/register'

const BAND = (isWorking: boolean, bodyColumns = 100) =>
  ({
    plugin: 'session-signal',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking,
      maxRows: 12,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 11 },
      view: {},
    },
  }) as const

const USAGE_BODY = JSON.stringify({
  five_hour: null,
  seven_day: { utilization: 24.0, resets_at: '2026-11-17T15:59:59.936582+00:00' },
  limits: [
    { kind: 'weekly_all', percent: 24, resets_at: '2026-11-17T15:59:59.936582+00:00', scope: null },
    { kind: 'weekly_scoped', percent: 32, resets_at: '2026-11-17T15:59:59.936739+00:00', scope: { model: { display_name: 'Fable' } } },
  ],
})

const NOW = Date.parse('2026-11-11T12:00:00Z')

type World = { statuses: Array<string | undefined>; fetched: string[]; agents: Array<{ id: string; status: string }> }

// Nothing sits beneath the plugin: each hook here stands for the engine.
const boot = (on: On, body: string | null = USAGE_BODY, saved: Record<string, unknown> = {}): World & { clock: ReturnType<typeof mock.clock> } => {
  const w: World = { statuses: [], fetched: [], agents: [] }
  const clock = mock.clock(on, { now: NOW } as never)
  mock.store(on, saved)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'sinal' } }))
  on('ui.status', (_, e) => {
    w.statuses.push(e.text)
    return { value: undefined }
  })
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { percent: 12, window: 1_000_000 },
      rateLimits: [{ kind: 'seven_day', percentUsed: 23, resetsAt: '2026-11-17T16:00:00.000Z' }],
    } as never,
  }))
  on('session.authorize', () => ({ value: body === null ? null : { handle: 'h1', kind: 'bearer' } }))
  on('http.fetch', (_, e) => {
    w.fetched.push(e.url)
    return { value: { status: 200, ok: true, headers: {}, text: body ?? '' } as never }
  })
  on('agent.list', () => ({ value: w.agents as never }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', { tool: 'Workflow' }, () => ({ result: { status: 'async_launched', taskId: 'wf1' } as never }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return Object.assign(w, { clock })
}

const words = async (ui: { find: (q: { type: 'Text'; text: RegExp }) => Promise<{ text: string } | undefined> }, re: RegExp) =>
  (await ui.find({ type: 'Text', text: re }))?.text

test('idle, the band says it waits for you, and keeps the engine band below it', async ($, on) => {
  boot(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /E S P E R A N D O/)).toContain('terminou agora')
  expect(await words(ui, /engine/)).toBe('engine')
  await ui.unmount()
})

test('a running turn is green and says for how long', async ($, on) => {
  const w = boot(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'faz isso', turnId: 't1' } as never)
  await w.clock.advance(125_000)
  const ui = await $.ui.mount(BAND(true))
  const row = await words(ui, /T R A B A L H A N D O/)
  expect(row).toContain('há 2 min')
  await ui.unmount()
})

test('a question holds the band on red until it is answered', async ($, on) => {
  boot(on)
  let seen = ''
  on('tool.call', { tool: 'AskUserQuestion' }, async () => {
    // While the dialog is open the band asks for the person.
    const ui = await $.ui.mount(BAND(true))
    seen = (await words(ui, /P R E C I S A/)) ?? ''
    await ui.unmount()
    return { result: { answers: {} } as never }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
  expect(seen).toContain('Claude te fez uma pergunta')
  const after = await $.ui.mount(BAND(true))
  expect(await words(after, /T R A B A L H A N D O/)).toBeTruthy()
  await after.unmount()
})

test('a permission notice turns the band red mid-turn', async ($, on) => {
  boot(on)
  on('classic.Notification', (_, e) => ({}) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.classic.Notification({ message: 'Claude needs your permission', notification_type: 'permission_prompt' } as never)
  const ui = await $.ui.mount(BAND(true))
  expect(await words(ui, /P R E C I S A/)).toContain('pedindo sua permissão')
  await ui.unmount()
})

test('after the turn, background work keeps it blue until its notification', async ($, on) => {
  const w = boot(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Workflow', script: 's' } as never)
  w.agents.push({ id: 'a1', status: 'running' })
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)

  let ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /SEGUNDO PLANO|S E G U N D O/)).toContain('2 tarefas em segundo plano')
  await ui.unmount()

  w.agents.length = 0
  await $.prompt.submit({
    text: '<task-notification>\n<task-id>wf1</task-id>\n<status>completed</status>\n</task-notification>',
    wait: false,
    origin: { kind: 'task-notification' },
  })
  ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /E S P E R A N D O/)).toBeTruthy()
  await ui.unmount()
})

test('a shell sent to the background keeps it blue until its notification', async ($, on) => {
  boot(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', backgroundTaskId: 'b1' } as never }))
  on('tool.call', { tool: 'PowerShell' }, () => ({ result: { stdout: '', stderr: '', backgroundTaskId: 'p1' } as never }))
  on('tool.call', { tool: 'TaskStop' }, () => ({ result: { message: 'stopped' } as never }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true } as never)
  await $.tool.call({ tool: 'PowerShell', command: 'npm test', run_in_background: true } as never)
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)

  let ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /SEGUNDO PLANO|S E G U N D O/)).toContain('2 tarefas em segundo plano')
  await ui.unmount()

  await $.prompt.submit({
    text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>',
    wait: false,
    origin: { kind: 'task-notification' },
  })
  ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /SEGUNDO PLANO|S E G U N D O/)).toContain('1 tarefa em segundo plano')
  await ui.unmount()

  await $.tool.call({ tool: 'TaskStop', task_id: 'p1' } as never)
  ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /E S P E R A N D O/)).toBeTruthy()
  await ui.unmount()
})

test("the engine's list at the turn's end is the truth: shells counted, subagents left to the agent list", async ($, on) => {
  const w = boot(on)
  on('classic.Stop', () => ({}) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'x', turnId: 't1' } as never)
  w.agents.push({ id: 'a1', status: 'running' })
  await $.classic.Stop({
    hook_event_name: 'Stop',
    stop_hook_active: false,
    background_tasks: [
      { id: 'b7', type: 'shell', status: 'running', description: 'dev server', command: 'npm run dev' },
      { id: 'b8', type: 'shell', status: 'running', description: 'bateria', command: 'node x' },
      { id: 'a1', type: 'subagent', status: 'running', description: 'agente' },
    ],
  } as never)
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)

  let ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /SEGUNDO PLANO|S E G U N D O/)).toContain('3 tarefas em segundo plano')
  await ui.unmount()

  // A later turn ends with nothing in flight: amber, whatever was counted before.
  w.agents.length = 0
  await $.turn.start({ text: 'y', turnId: 't2' } as never)
  await $.classic.Stop({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [] } as never)
  await $.turn.complete({ turnId: 't2', reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
  ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /E S P E R A N D O/)).toBeTruthy()
  await ui.unmount()
})

test('the status line carries the account usage, not the lagging session figure', async ($, on) => {
  const w = boot(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await w.clock.settle()
  expect(w.fetched).toEqual(['https://api.anthropic.com/api/oauth/usage'])
  expect(w.statuses.at(-1)).toBe('Opus 5.5 · ctx 12% · semana 24% · Fable 32% · renova em 6d 4h')
})

test('without a login the session figure is shown, marked as estimated', async ($, on) => {
  const w = boot(on, null)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await w.clock.settle()
  expect(w.statuses.at(-1)).toBe('Opus 5.5 · ctx 12% · semana ~23% · renova em 6d 4h')
})

const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const

test('/sinal turns the band off', async ($, on) => {
  boot(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const r = await $.command.run({ command: 'sinal', args: 'desligado', ...RUN } as never)
  expect(r.text).toContain('desligado')
  const ui = await $.ui.mount(BAND(false))
  expect(await words(ui, /E S P E R A N D O/)).toBeUndefined()
  expect(await words(ui, /engine/)).toBe('engine')
  await ui.unmount()
})

test('a size chosen in an earlier session is kept', async ($, on) => {
  boot(on, USAGE_BODY, { size: 'compacto' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(BAND(false))
  // Compact: the label row alone, no padding rows above or below it.
  expect(await words(ui, /E S P E R A N D O/)).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^ +$/ })).toBeUndefined()
  await ui.unmount()
})

test('the pieces', () => {
  expect(ago(5_000)).toBe('agora')
  expect(ago(45_000)).toBe('45 s')
  expect(ago(12 * 60_000)).toBe('12 min')
  expect(ago(125 * 60_000)).toBe('2h05')
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelName('claude-fable-5-2')).toBe('Fable 5.2')
  expect(spaced('ESPERANDO VOCÊ', 40)).toBe('E S P E R A N D O   V O C Ê')
  expect(spaced('ESPERANDO VOCÊ', 10)).toBe('ESPERANDO VOCÊ')
  expect([...middleRow(viewFor({ kind: 'idle', since: 0 }, false, 0, NOW), 60, '■')].length).toBe(60)
  expect([...sweepRow(60, 7)].length).toBe(60)
  expect(viewFor({ kind: 'working', since: NOW - 1000 }, false, 0, NOW).look).toBe('idle')
  expect(parseUsage('not json', NOW)).toBeNull()
  expect(parseUsage(USAGE_BODY, NOW)?.scoped).toEqual({ name: 'Fable', percent: 32 })
  expect(statusLine('claude-opus-5-5', 'high', undefined, null, NOW)).toBe('Opus 5.5 · high')
})
