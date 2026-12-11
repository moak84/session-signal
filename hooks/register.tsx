// session-signal: a band above the prompt, in one solid color, that says from
// across the room what the session is doing.
//
//   green  TRABALHANDO                   a turn runs (a sweep moves under it)
//   blue   TRABALHANDO EM SEGUNDO PLANO  no turn, but subagents or workflows run
//                                        and the session resumes when they end
//   red    PRECISA DE VOCÊ               a turn stopped on a question or a
//                                        permission the person has to answer
//   amber  ESPERANDO VOCÊ                nothing runs: the session waits
//
// And one status line under the prompt: model, effort, context and the plan's
// real usage, read from the account's usage endpoint (the figure the Claude app
// shows) every two minutes and after each turn, not from the last response's
// headers, which lag. `/sinal grande|compacto|desligado` sizes the band.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BandSize, Phase, Usage } from '../types'

const phase = atom({ plugin: 'session-signal', key: 'phase' } as const, { kind: 'idle', since: 0 }, { shape: 'phase-1' })
const tick = atom({ plugin: 'session-signal', key: 'tick' } as const, 0)
const size = atom({ plugin: 'session-signal', key: 'size' } as const, 'grande')
const workflows = atom({ plugin: 'session-signal', key: 'workflows' } as const, [])
const usage = atom({ plugin: 'session-signal', key: 'usage' } as const, null, { shape: 'usage-1' })
const effort = atom({ plugin: 'session-signal', key: 'effort' } as const, null)

const COMMAND = 'sinal'
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const USAGE_EVERY_MS = 120_000
const USAGE_AFTER_TURN_MS = 60_000
const SIZES: readonly BandSize[] = ['grande', 'compacto', 'desligado']
/** The notices that mean a turn waits on the person. */
const ASKING_NOTICES = /permission_prompt|agent_needs_input|elicitation_dialog/

const COLORS = {
  working: { bg: '#15803d', fg: '#ffffff', sweep: '#86efac' },
  background: { bg: '#1d4ed8', fg: '#ffffff', sweep: '#93c5fd' },
  asking: { bg: '#b91c1c', fg: '#ffffff', sweep: '#fecaca' },
  idle: { bg: '#f59e0b', fg: '#111111', sweep: '#f59e0b' },
} as const

type Look = keyof typeof COLORS

export type View = { look: Look; label: string; detail: string }

const isSize = (v: unknown): v is BandSize => typeof v === 'string' && (SIZES as readonly string[]).includes(v)

/** "agora", "40 s", "12 min", "2h05". */
export const ago = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 10) return 'agora'
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return `${h}h${String(m % 60).padStart(2, '0')}`
}

/** What the band says, from the phase, the engine's own word on a running turn, and the work in the background. */
export const viewFor = (p: Phase, isWorking: boolean, background: number, now: number): View => {
  const since = p.since > 0 ? now - p.since : null
  const extra = background === 1 ? '1 tarefa em segundo plano' : `${background} tarefas em segundo plano`
  if (p.kind === 'asking') {
    return {
      look: 'asking',
      label: 'PRECISA DE VOCÊ',
      detail: [p.reason ?? 'responda no terminal', since === null ? '' : `há ${ago(since)}`].filter(Boolean).join(' · '),
    }
  }
  if (isWorking) {
    const parts = [p.kind === 'working' && since !== null ? `há ${ago(since)}` : '', background > 0 ? extra : '']
    return { look: 'working', label: 'TRABALHANDO', detail: parts.filter(Boolean).join(' · ') }
  }
  if (background > 0) {
    return { look: 'background', label: 'TRABALHANDO EM SEGUNDO PLANO', detail: `${extra} · volta sozinho quando terminar` }
  }
  return {
    look: 'idle',
    label: 'ESPERANDO VOCÊ',
    detail: p.kind !== 'idle' || since === null ? '' : since < 10_000 ? 'terminou agora' : `terminou há ${ago(since)}`,
  }
}

/** "T R A B A L H A N D O" when it fits: wider letters read from farther away. */
export const spaced = (label: string, room: number): string => {
  const wide = label.split(' ').map(w => [...w].join(' ')).join('   ')
  return wide.length <= room ? wide : label
}

const fit = (text: string, width: number): string => {
  const chars = [...text]
  return chars.length >= width ? chars.slice(0, width).join('') : text + ' '.repeat(width - chars.length)
}

/** The middle row: the label left, the detail right, the row filled to `width`. */
export const middleRow = (view: View, width: number, icon: string): string => {
  const detail = view.detail === '' ? '' : `${view.detail}  `
  const room = width - 4 - icon.length - 1 - [...detail].length
  const left = `  ${icon} ${spaced(view.label, room)}`
  const gap = width - [...left].length - [...detail].length
  return gap >= 1 ? fit(`${left}${' '.repeat(gap)}${detail}`, width) : fit(left, width)
}

/** The bottom row while working: a short bar that moves one step a tick. */
export const sweepRow = (width: number, step: number): string => {
  const bar = Math.max(4, Math.min(16, Math.floor(width / 8)))
  const span = Math.max(1, width - bar)
  const at = (step * 3) % (2 * span)
  const pos = at <= span ? at : 2 * span - at
  return `${' '.repeat(pos)}${'━'.repeat(bar)}${' '.repeat(Math.max(0, width - pos - bar))}`
}

const ICONS: Record<Look, string> = { working: '●', background: '◆', asking: '▲', idle: '■' }

/** "Opus 5.5" from "claude-opus-5-5". */
export const modelName = (id: string): string => {
  const m = id.match(/claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|\b|$)/i)
  if (m === null) return id
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1)
  return m[3] === undefined ? `${family} ${m[2]}` : `${family} ${m[2]}.${m[3]}`
}

/** "6d 3h" until the reset. */
export const until = (iso: string, now: number): string | undefined => {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return undefined
  const h = Math.max(0, Math.round((at - now) / 3_600_000))
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h`
}

const pct = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : undefined)

/** Reads the usage endpoint's answer: the weekly window, the busiest model-scoped one, the five-hour one. */
export const parseUsage = (text: string, now: number): Usage | null => {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  type Limit = { kind?: string; percent?: number; resets_at?: string; scope?: { model?: { display_name?: string } } | null }
  type Window = { utilization?: number; resets_at?: string } | null | undefined
  const limits = Array.isArray(o.limits) ? (o.limits as Limit[]) : []
  const all = limits.find(l => l.kind === 'weekly_all')
  const scoped = limits
    .filter(l => l.kind === 'weekly_scoped' && typeof l.percent === 'number')
    .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0]
  const sevenDay = o.seven_day as Window
  const fiveHour = o.five_hour as Window
  const week = pct(all?.percent) ?? pct(sevenDay?.utilization)
  if (week === undefined && scoped === undefined && pct(fiveHour?.utilization) === undefined) return null
  const name = scoped?.scope?.model?.display_name
  return {
    week,
    scoped: scoped !== undefined && name ? { name, percent: pct(scoped.percent)! } : undefined,
    fiveHour: pct(fiveHour?.utilization),
    resetsAt: all?.resets_at ?? sevenDay?.resets_at ?? undefined,
    at: now,
    source: 'api',
  }
}

/** The status line: model, effort, context, usage. */
export const statusLine = (
  model: string,
  level: string | null,
  ctx: number | undefined,
  u: Usage | null,
  now: number,
): string => {
  const mark = u?.source === 'sessao' ? '~' : ''
  const parts = [modelName(model)]
  if (level !== null) parts.push(level)
  if (ctx !== undefined) parts.push(`ctx ${Math.round(ctx)}%`)
  if (u !== null) {
    if (u.fiveHour !== undefined) parts.push(`5h ${mark}${u.fiveHour}%`)
    if (u.week !== undefined) parts.push(`semana ${mark}${u.week}%`)
    if (u.scoped !== undefined) parts.push(`${u.scoped.name} ${mark}${u.scoped.percent}%`)
    const left = u.resetsAt === undefined ? undefined : until(u.resetsAt, now)
    if (left !== undefined) parts.push(`renova em ${left}`)
  }
  return parts.join(' · ')
}

let lastFetch = 0

/** The account's usage, as the app shows it; else the last response's figures, marked "~". */
const readUsage = async ($: EngineInterface): Promise<Usage | null> => {
  const now = await $.clock.now()
  try {
    const auth = await $.session.authorize()
    if (auth !== null) {
      const r = await $.http.fetch(USAGE_URL, {
        auth: auth.handle,
        headers: { 'anthropic-beta': 'oauth-2025-04-20' },
      })
      if (r.ok) {
        const u = parseUsage(r.text, now)
        if (u !== null) return u
      }
    }
  } catch {
    // Offline, a key instead of a login, or the endpoint changed: the session's figures.
  }
  try {
    const { rateLimits } = await $.session.usage()
    const week = rateLimits.find(l => l.kind === 'seven_day')
    const five = rateLimits.find(l => l.kind === 'five_hour')
    if (week === undefined && five === undefined) return null
    return {
      week: pct(week?.percentUsed),
      fiveHour: pct(five?.percentUsed),
      resetsAt: week?.resetsAt,
      at: now,
      source: 'sessao',
    }
  } catch {
    return null
  }
}

const refreshStatus = async ($: EngineInterface): Promise<void> => {
  try {
    const [model, used, level, u, now] = await Promise.all([
      $.session.model(),
      $.session.usage(),
      read($, effort),
      read($, usage),
      $.clock.now(),
    ])
    $.ui.status(statusLine(model, level, used.context.percent ?? undefined, u, now))
  } catch {
    // The last line stays.
  }
}

const refreshUsage = async ($: EngineInterface): Promise<void> => {
  lastFetch = await $.clock.now()
  const u = await readUsage($)
  if (u !== null) await update($, usage, () => u)
  await refreshStatus($)
}

const setPhase = async ($: EngineInterface, kind: Phase['kind'], reason?: string): Promise<void> => {
  const now = await $.clock.now()
  await update($, phase, p => (p.kind === kind && p.reason === reason ? p : { kind, since: now, reason }))
}

/** Subagents still running, and the other background tasks (shells, workflows, monitors) not yet reported done. */
const backgroundCount = async ($: EngineInterface): Promise<number> => {
  let agents = 0
  try {
    agents = (await $.agent.list()).filter(
      a => a.teammateId === undefined && (a.status === 'running' || a.status === 'pending'),
    ).length
  } catch {
    // No list: the workflows alone.
  }
  return agents + (await read($, workflows)).length
}

const endedTaskIds = (text: string): string[] =>
  [...text.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map(m => m[1]!.trim())

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const saved = await $.store.get('size')
    if (isSize(saved)) await update($, size, () => saved)
    // A start (or a reload) counts as the moment the session began to wait.
    const started = await $.clock.now()
    await update($, phase, p => (p.kind === 'idle' && p.since > 0 ? p : { kind: 'idle' as const, since: started }))
    await $.command.register({
      name: COMMAND,
      description: 'Sinal da sessão: /sinal grande | compacto | desligado; /sinal uso atualiza o uso',
      argumentHint: '[grande|compacto|desligado|uso]',
    })
    // The clock redraws the band: every second while something moves, else every 15.
    let lastBump = 0
    $.clock.every(1000, () => {
      void (async () => {
        const now = await $.clock.now()
        const p = await read($, phase)
        if (p.kind !== 'idle' || now - lastBump >= 15_000) {
          lastBump = now
          await update($, tick, n => n + 1)
        }
      })().catch(() => {})
    })
    $.clock.every(USAGE_EVERY_MS, () => {
      void refreshUsage($).catch(() => {})
    })
    void refreshUsage($).catch(() => {})
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await setPhase($, 'working')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await setPhase($, 'idle')
      const now = await $.clock.now()
      if (now - lastFetch >= USAGE_AFTER_TURN_MS) void refreshUsage($).catch(() => {})
      else void refreshStatus($)
    }
    return next(e)
  })

  // A new request of the main loop: whatever it waited on was answered.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      if ((await read($, phase)).kind === 'asking') await setPhase($, 'working')
      if (typeof e.effort === 'string' && (await read($, effort)) !== e.effort) {
        const level = e.effort
        await update($, effort, () => level)
        void refreshStatus($)
      }
    }
    return yield* next(e)
  })

  // A question or a plan to approve holds the turn on the person.
  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const asks =
      e.tool === 'AskUserQuestion' ? 'Claude te fez uma pergunta' : e.tool === 'ExitPlanMode' ? 'plano pronto para você aprovar' : null
    if (asks !== null) await setPhase($, 'asking', asks).catch(() => {})
    const ran = await next(e)
    // Nothing below may throw: the tool has run, and a failed hook is skipped.
    try {
      if (ran.deny === undefined && ran.isError !== true) {
        // A workflow, or a shell command sent to the background (by Claude, or by the person with Ctrl+B).
        const r = ran.result as { taskId?: string; backgroundTaskId?: string } | undefined
        const taskId =
          e.tool === 'Workflow' ? r?.taskId : e.tool === 'Bash' || e.tool === 'PowerShell' ? r?.backgroundTaskId : undefined
        if (taskId !== undefined) await update($, workflows, list => [...list.filter(id => id !== taskId), taskId])
      }
      if (e.tool === 'TaskStop') {
        const id = e.task_id ?? e.shell_id
        if (id !== undefined) await update($, workflows, list => list.filter(x => x !== id))
      }
      if ((await read($, phase)).kind === 'asking') await setPhase($, 'working')
    } catch {
      // The band catches up at the next step.
    }
    return ran
  })

  // A permission dialog, or a subagent waiting on the person.
  on('classic.Notification', async ($, e, next) => {
    if (ASKING_NOTICES.test(e.notification_type) && (await read($, phase)).kind !== 'idle') {
      await setPhase($, 'asking', e.notification_type.includes('permission') ? 'pedindo sua permissão' : 'esperando sua resposta')
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The engine's own list of what still runs, as the main loop stops: it
  // replaces the count, so a shell started any way at all is seen, and one
  // whose end was missed leaves. Subagents stay with the live agent list.
  on('classic.Stop', async ($, e, next) => {
    const inFlight = e.background_tasks
    if (Array.isArray(inFlight)) {
      const ids = inFlight.filter(t => t.type !== 'subagent').map(t => t.id)
      await update($, workflows, () => ids)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A background task ended: a shell or a workflow leaves the count.
  on('prompt.submit', async ($, e, next) => {
    if (e.text.includes('<task-notification>')) {
      const ended = endedTaskIds(e.text)
      if (ended.length > 0) await update($, workflows, list => list.filter(id => !ended.includes(id)))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // /clear: nothing of the old conversation runs on the band.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, workflows, () => [])
      await setPhase($, 'idle')
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (isSize(arg)) {
      await update($, size, () => arg)
      await $.store.set('size', arg)
      return { text: arg === 'desligado' ? 'Sinal desligado. Volte com /sinal grande.' : `Sinal: ${arg}.` }
    }
    if (arg === 'uso' || arg === '') {
      await refreshUsage($)
      const u = await read($, usage)
      const current = await read($, size)
      const line = statusLine(await $.session.model(), await read($, effort), undefined, u, await $.clock.now())
      return { text: `Sinal: ${current}. ${line}${u?.source === 'sessao' ? ' (~ = estimado pela sessão)' : ''}` }
    }
    return { text: 'Use /sinal grande, /sinal compacto, /sinal desligado ou /sinal uso.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const chosen = await read($, size)
    if (e.props.hasSurvey || chosen === 'desligado') return next(e)

    const step = await read($, tick)
    const view = viewFor(await read($, phase), e.props.isWorking, await backgroundCount($), await $.clock.now())
    const colors = COLORS[view.look]
    const width = Math.max(20, e.props.bodyColumns)
    const isBig = chosen === 'grande' && e.props.maxRows >= 6
    const middle = middleRow(view, width, ICONS[view.look])
    const moving = view.look === 'working' || view.look === 'background'
    const bottom = moving ? sweepRow(width, step) : ' '.repeat(width)
    const { Box, Text } = $.ui.resolve(e)
    const below = await next(e)

    return (
      <Box flexDirection="column">
        {isBig ? (
          <Text backgroundColor={colors.bg} color={colors.fg}>
            {' '.repeat(width)}
          </Text>
        ) : null}
        <Text backgroundColor={colors.bg} color={colors.fg} bold>
          {middle}
        </Text>
        {isBig ? (
          <Text backgroundColor={colors.bg} color={colors.sweep}>
            {bottom}
          </Text>
        ) : null}
        {below}
      </Box>
    )
  })
}
