import { useState } from 'react'

import { sessionShouldHaveTranscript } from '@/app/session/hooks/use-session-actions/transcript-expectation'
import { sessionMatchesStoredId } from '@/store/session'
import type { SessionInfo } from '@/types/hermes'

import { routedSessionIsLoading } from './thread-loading'

type Options = Omit<Parameters<typeof routedSessionIsLoading>[0], 'knownHistory' | 'routedSessionView' | 'runtimeSettled'> & {
  contextSwitching: boolean
  routedSessionId: string | null
  sessions: readonly SessionInfo[]
}

function routeHasHistory(sessions: readonly SessionInfo[], routeId: string | null): boolean {
  return Boolean(routeId && sessions.some(session => sessionMatchesStoredId(session, routeId) && sessionShouldHaveTranscript(session)))
}

/** A refreshed row count must not turn a settled empty draft back into a pending transcript read. */
export function useRoutedThreadLoading({ contextSwitching, routedSessionId, sessions, ...options }: Options): boolean {
  const { activeSessionId, messagesEmpty, resumeExhausted, routeSessionMismatch } = options
  const [settled, setSettled] = useState<{ routeId: string; runtimeId: string } | null>(null)
  const canSettle = Boolean(
    messagesEmpty &&
    activeSessionId &&
    routedSessionId &&
    !contextSwitching &&
    !resumeExhausted &&
    !routeSessionMismatch
  )
  const sameBinding = settled !== null && settled.routeId === routedSessionId && settled.runtimeId === activeSessionId
  const loading = routedSessionIsLoading({
    ...options,
    knownHistory: routeHasHistory(sessions, routedSessionId),
    routedSessionView: Boolean(routedSessionId),
    runtimeSettled: canSettle && sameBinding
  })

  // Adjust only on a binding transition. React discards this render and
  // retries it before committing; abandoned renders cannot write a ref latch.
  if (canSettle && !loading && routedSessionId && activeSessionId) {
    if (!sameBinding) {
      setSettled({ routeId: routedSessionId, runtimeId: activeSessionId })
    }
  } else if (settled !== null) {
    setSettled(null)
  }

  return loading
}
