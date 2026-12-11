/** Where the main loop stands: working on a turn, stopped on a question to the person, or done. */
export type Phase = {
  kind: 'idle' | 'working' | 'asking'
  /** When it got there, in milliseconds since the epoch; 0 when unknown. */
  since: number
  /** What the session asks, while asking. */
  reason?: string
}

/** How big the band is drawn. */
export type BandSize = 'grande' | 'compacto' | 'desligado'

/** The plan's usage, as the account's usage endpoint (or, failing that, the session) reports it. */
export type Usage = {
  /** The weekly window, all models, 0 to 100. */
  week?: number
  /** The busiest model-scoped weekly window, when the plan has one (Fable, ...). */
  scoped?: { name: string; percent: number }
  /** The five-hour window, when the plan has one. */
  fiveHour?: number
  /** When the weekly window resets, ISO 8601. */
  resetsAt?: string
  /** When this was read, in milliseconds since the epoch. */
  at: number
  /** `api`: the account's own figure, as the app shows it; `sessao`: the last response's, which lags. */
  source: 'api' | 'sessao'
}

declare module 'claude-code' {
  interface PluginState {
    'session-signal': {
      phase: Shaped<Phase>
      /** Bumped by the clock so the band redraws (elapsed time, the sweep). */
      tick: number
      size: BandSize
      /** Background tasks still running other than subagents (shells, workflows, monitors), by task id. */
      workflows: string[]
      usage: Shaped<Usage | null>
      /** The level the main loop's last request was sent with. */
      effort: string | null
    }
  }
}
